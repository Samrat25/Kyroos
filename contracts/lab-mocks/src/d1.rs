use super::*;
use kyroos_policy::{PolicyStorageKey, POLICY_EXTEND_AMOUNT};
use kyroos_protector::{ProtectResult, ProtectorError};

const BALANCE: i128 = 30_000_000_000;
const PAYMENT: i128 = 1_000_000_000;
fn fixture(minimum: i128) -> TestFixture<'static> {
    setup_with_limits(true, minimum, 50_000_000_000, 100_000_000_000)
}
fn balance(f: &TestFixture) -> i128 {
    TokenClient::new(&f.e, &f.usdc).balance(&f.smart_account)
}
fn request(f: &TestFixture, amount: i128, id: u8) -> ProtectParams {
    let p = ProtectParams {
        context_rule_id: f.rule_protector,
        action_id: BytesN::from_array(&f.e, &[id; 32]),
        max_rounds: 8,
        est_cost_bps: 50,
        stage1_hint_7: amount + 1,
        stage2_sell_hint_7: 1_000_000,
        swap_deadline: f.e.ledger().timestamp() + 300,
    };
    authorize_payment(f, &p, amount, i64::from(id));
    p
}
fn pay(f: &TestFixture, amount: i128, id: u8) -> ProtectResult {
    let before = balance(f);
    let p = request(f, amount, id);
    let result = KyroosProtectorClient::new(&f.e, &f.protector).protect(&f.smart_account, &p);
    assert_eq!(result.stage1_repaid, amount);
    assert_eq!(balance(f), before - amount);
    assert!(result.hf_after_7 > result.hf_before_7);
    result
}
#[test]
fn d1_01_only_uses_surplus() {
    let f = fixture(PAYMENT);
    let r = pay(&f, 23_564_307_693, 1);
    assert!(!r.partial);
    assert!(balance(&f) > PAYMENT);
}
#[test]
fn d1_02_stops_exactly_at_minimum() {
    let f = fixture(BALANCE - PAYMENT);
    pay(&f, PAYMENT, 2);
    assert_eq!(balance(&f), BALANCE - PAYMENT);
}
fn assert_minimum(minimum: i128) {
    let f = fixture(minimum);
    let p = request(&f, 0, 3);
    assert_eq!(
        KyroosProtectorClient::new(&f.e, &f.protector).try_protect(&f.smart_account, &p),
        Err(Ok(ProtectorError::MinimumBalance))
    );
    assert_eq!(balance(&f), BALANCE);
}
#[test]
fn d1_03_equal_rejected() {
    assert_minimum(BALANCE);
}
#[test]
fn d1_04_below_rejected() {
    assert_minimum(BALANCE + 1);
}
#[test]
fn d1_05_shortfall_is_partial() {
    let f = fixture(BALANCE - PAYMENT);
    let r = pay(&f, PAYMENT, 5);
    assert!(r.partial && !r.refused && r.hf_after_7 < 13_000_000);
}
#[test]
fn d1_06_no_collateral_withdrawal() {
    let f = fixture(BALANCE - PAYMENT);
    let pool = crate::MockBlendPoolClient::new(&f.e, &f.pool);
    let before = pool.get_positions(&f.smart_account);
    pay(&f, PAYMENT, 6);
    assert_eq!(
        before.collateral,
        pool.get_positions(&f.smart_account).collateral
    );
}
#[test]
fn d1_07_no_swap_even_when_target_unmet() {
    let f = fixture(BALANCE - PAYMENT);
    let token = TokenClient::new(&f.e, &f.xlm);
    let before = token.balance(&f.amm);
    let r = pay(&f, PAYMENT, 7);
    assert_eq!((r.stage2_repaid, r.stage2_swapped_col), (0, 0));
    assert_eq!(token.balance(&f.amm), before);
}
#[test]
fn d1_08_action_cap() {
    let f = setup_with_limits(true, PAYMENT, PAYMENT, 5 * PAYMENT);
    assert!(pay(&f, PAYMENT, 8).partial);
    assert_eq!(balance(&f), BALANCE - PAYMENT);
}
#[test]
fn d1_09_daily_remaining_and_reset() {
    let f = setup_with_limits(true, PAYMENT, PAYMENT, PAYMENT + PAYMENT / 2);
    pay(&f, PAYMENT, 9);
    f.e.ledger().with_mut(|l| l.sequence_number += 12);
    pay(&f, PAYMENT / 2, 10);
    f.e.ledger().with_mut(|l| l.sequence_number += 12);
    let p = request(&f, 0, 11);
    assert_eq!(
        KyroosProtectorClient::new(&f.e, &f.protector).try_protect(&f.smart_account, &p),
        Err(Ok(ProtectorError::DailyCapExhausted))
    );
    f.e.ledger().with_mut(|l| l.sequence_number += 17_280);
    pay(&f, PAYMENT, 12);
}
#[test]
fn d1_14_stale_or_divergent_prices_halt() {
    for stale in [true, false] {
        let f = fixture(BALANCE - PAYMENT);
        if stale {
            f.e.ledger().with_mut(|l| l.timestamp += 601);
        } else {
            set_dual_prices(
                &f.e,
                &f.reflector,
                &f.redstone_raw,
                &f.xlm,
                &f.usdc,
                13_800_000_000_000,
                106_000_000,
            );
        }
        let guard = DualOracleGuardClient::new(&f.e, &f.oracle_guard);
        assert!(guard
            .try_validate_price(&Asset::Stellar(f.xlm.clone()))
            .is_err());
        let p = request(&f, PAYMENT, 14);
        assert!(KyroosProtectorClient::new(&f.e, &f.protector)
            .try_protect(&f.smart_account, &p)
            .is_err());
        assert_eq!(balance(&f), BALANCE);
    }
}
#[test]
fn d1_16_cooldown_after_partial_payment() {
    let f = setup_with_limits(true, PAYMENT, PAYMENT, 5 * PAYMENT);
    pay(&f, PAYMENT, 16);
    f.e.ledger().with_mut(|l| l.sequence_number += 11);
    let p = request(&f, PAYMENT, 17);
    assert!(KyroosProtectorClient::new(&f.e, &f.protector)
        .try_protect(&f.smart_account, &p)
        .is_err());
    assert_eq!(balance(&f), BALANCE - PAYMENT);
    f.e.ledger().with_mut(|l| l.sequence_number += 1);
    pay(&f, PAYMENT, 18);
}
#[test]
fn d1_17_refreshes_all_rule_bindings() {
    let f = fixture(BALANCE - PAYMENT);
    let e = &f.e;
    e.ledger().with_mut(|l| l.sequence_number += 20_000);
    let sa = &f.smart_account;
    let ttl = POLICY_EXTEND_AMOUNT - 1;
    e.as_contract(&f.policy, || {
        assert!(
            e.storage()
                .persistent()
                .get_ttl(&PolicyStorageKey::InstalledRules(sa.clone()))
                < ttl
        )
    });
    pay(&f, PAYMENT, 19);
    e.as_contract(&f.policy, || {
        let store = e.storage().persistent();
        for key in [
            PolicyStorageKey::AccountParams(sa.clone()),
            PolicyStorageKey::Runtime(sa.clone()),
            PolicyStorageKey::InstalledRules(sa.clone()),
        ] {
            assert!(store.get_ttl(&key) >= ttl);
        }
        for id in [
            f.rule_protector,
            f.rule_pool,
            f.rule_usdc,
            f.rule_xlm,
            f.rule_swap,
        ] {
            assert!(store.get_ttl(&PolicyStorageKey::RuleBound(sa.clone(), id)) >= ttl);
        }
    });
    e.as_contract(&f.protector, || {
        assert!(
            e.storage()
                .persistent()
                .get_ttl(&kyroos_protector::ProtectorKey::AccountRule(sa.clone()))
                >= ttl
        )
    });
}

#[test]
fn status_query_reads_actual_rule_without_authorization_or_spending() {
    use kyroos_protector::StopReason;
    let f = fixture(BALANCE - PAYMENT);
    f.e.set_auths(&[]);
    let c = KyroosProtectorClient::new(&f.e, &f.protector);
    let before = c.rule_status(&f.smart_account);
    assert_eq!(before.spendable_7, PAYMENT);
    assert_eq!(before.reason, StopReason::Ready);
    assert_eq!(balance(&f), BALANCE);
    pay(&f, PAYMENT, 53);
    f.e.set_auths(&[]);
    assert_eq!(c.rule_status(&f.smart_account).reason, StopReason::Cooldown);
    f.e.ledger().with_mut(|l| l.sequence_number += 12);
    assert_eq!(c.rule_status(&f.smart_account).reason, StopReason::Minimum);
    f.e.ledger().with_mut(|l| l.timestamp += 601);
    assert_eq!(
        c.rule_status(&f.smart_account).reason,
        StopReason::PriceUnavailable
    );
}

#[test]
fn status_shared_post_action_cases() {
    use kyroos_policy::PolicyRuntime;
    let cases = include_str!("../../../packages/math-vectors/rule-status.csv");
    let mut counts = [0; 4];
    for line in cases.lines().skip(1) {
        let fields: std::vec::Vec<_> = line.split(',').collect();
        let number = |i: usize| fields[i].parse::<i128>().unwrap() * 10_000_000;
        let amount = number(1);
        let mut col = 1_600_000_000_000i128;
        let mut debt = 140_000_000_000i128;
        let mut wallet = BALANCE;
        let action = match fields[0] {
            "supply" => {
                col += amount * 100 / 102;
                0
            }
            "borrow" => {
                debt += amount * 100 / 105;
                wallet += amount;
                1
            }
            "repay" => {
                debt -= amount * 100 / 105;
                wallet -= amount;
                2
            }
            "withdraw" => {
                col -= amount * 100 / 102;
                3
            }
            _ => panic!("unknown action"),
        };
        counts[action] += 1;
        let f = setup_with_limits(true, number(2), number(3), number(4));
        let e = &f.e;
        let mut c = Map::new(e);
        c.set(0u32, col);
        let mut d = Map::new(e);
        d.set(1u32, debt);
        crate::MockBlendPoolClient::new(e, &f.pool).seed_positions(
            &f.smart_account,
            &Positions {
                collateral: c,
                liabilities: d,
                supply: Map::new(e),
            },
        );
        if wallet > BALANCE {
            StellarAssetClient::new(e, &f.usdc).mint(&f.smart_account, &(wallet - BALANCE));
        } else if wallet < BALANCE {
            TokenClient::new(e, &f.usdc).transfer(&f.smart_account, &f.pool, &(BALANCE - wallet));
        }
        e.as_contract(&f.policy, || {
            let key = PolicyStorageKey::Runtime(f.smart_account.clone());
            let mut r: PolicyRuntime = e.storage().persistent().get(&key).unwrap();
            r.daily_repaid = number(5);
            r.paused = fields[6] == "1";
            if fields[7] == "1" {
                r.last_action_ledger = e.ledger().sequence();
            }
            e.storage().persistent().set(&key, &r);
        });
        match fields[8] {
            "stale" => e.ledger().with_mut(|l| l.timestamp += 601),
            "divergent" => set_dual_prices(
                e,
                &f.reflector,
                &f.redstone_raw,
                &f.xlm,
                &f.usdc,
                13_800_000_000_000,
                106_000_000,
            ),
            "valid" => (),
            _ => panic!("unknown price state"),
        }
        e.set_auths(&[]);
        let actual = KyroosProtectorClient::new(e, &f.protector).rule_status(&f.smart_account);
        assert_eq!(col * 102 / 100, fields[11].parse::<i128>().unwrap());
        assert_eq!(debt * 105 / 100, fields[12].parse::<i128>().unwrap());
        assert_eq!(wallet, fields[13].parse::<i128>().unwrap());
        std::println!(
            "D3 {} {} spendable7={} reason={:?}",
            fields[0],
            fields[1],
            actual.spendable_7,
            actual.reason
        );
        assert_eq!(actual.spendable_7, number(9), "{line}");
        assert_eq!(std::format!("{:?}", actual.reason), fields[10], "{line}");
        assert_eq!(balance(&f), wallet);
    }
    assert_eq!(counts, [3, 3, 3, 3]);
}
