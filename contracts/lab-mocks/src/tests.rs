extern crate std;

use crate::{
    MockAmm, MockBlendPool, MockRedStoneMultiFeed, MockRedStoneMultiFeedClient, MockSep40Oracle,
    MockSep40OracleClient, TestSmartAccount, TestSmartAccountClient,
};
use dual_oracle_guard::{DualOracleGuard, DualOracleGuardClient};
use kyroos_common::{
    blend::{Positions, Request, RequestType, Reserve, ReserveConfig, ReserveData},
    math::{SCALAR_12, SCALAR_14, SCALAR_7},
    sep40::{Asset, PriceData},
};
use kyroos_policy::{KyroosAccountParams, KyroosPolicy};
use kyroos_protector::{KyroosProtector, KyroosProtectorClient, ProtectParams};
use redstone_sep40_adapter::RedStoneSep40Adapter;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events, Ledger,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::{
        InvokeContractArgs, Limits, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, ToXdr, VecM,
        WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, Map, String, TryFromVal, Val, Vec,
};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, ContextRuleType, Signer};
use swap_adapter::{SwapAdapter, SwapAdapterClient, SwapBackend};

#[allow(dead_code)]
struct TestFixture<'a> {
    e: Env,
    xlm: Address,
    usdc: Address,
    reflector: Address,
    redstone_raw: Address,
    redstone_sep40: Address,
    oracle_guard: Address,
    pool: Address,
    amm: Address,
    swap_adapter: Address,
    policy: Address,
    protector: Address,
    smart_account: Address,
    rule_protector: u32,
    rule_pool: u32,
    rule_swap: u32,
    rule_xlm: u32,
    rule_usdc: u32,
    _marker: core::marker::PhantomData<&'a ()>,
}

fn setup_fixture<'a>() -> TestFixture<'a> {
    setup_with_limits(false, 0, 50_000_000_000, 100_000_000_000)
}

fn setup_with_limits<'a>(
    reserve_only: bool,
    min_usdc_balance: i128,
    max_repay_per_action: i128,
    daily_cap: i128,
) -> TestFixture<'a> {
    let e = Env::default();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.sequence_number = 1000;
        l.timestamp = 1_796_995_500;
    });

    let admin = Address::generate(&e);
    let xlm = e
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let usdc = e
        .register_stellar_asset_contract_v2(admin.clone())
        .address();

    let reflector = e.register(
        MockSep40Oracle,
        (Asset::Other(soroban_sdk::symbol_short!("USD")),),
    );
    let redstone_raw = e.register(MockRedStoneMultiFeed, ());

    let mut feeds: Map<Address, String> = Map::new(&e);
    feeds.set(xlm.clone(), String::from_str(&e, "XLM"));
    feeds.set(usdc.clone(), String::from_str(&e, "USDC"));
    let redstone_sep40 = e.register(RedStoneSep40Adapter, (redstone_raw.clone(), 8u32, feeds));

    let aliases: Map<Address, Asset> = Map::new(&e);
    let oracle_guard = e.register(
        DualOracleGuard,
        (
            reflector.clone(),
            redstone_sep40.clone(),
            600u64,
            200i128,
            6u32,
            aliases,
        ),
    );

    let pool = e.register(MockBlendPool, (reflector.clone(),));

    // Seed deep AMM: 100,000,000 XLM and 13,800,000 USDC (~$0.138/XLM, 0 fee for deterministic testing)
    let amm = e.register(
        MockAmm,
        (
            xlm.clone(),
            usdc.clone(),
            1_000_000_000_000_000i128,
            138_000_000_000_000i128,
            30i128,
        ),
    );
    let swap_adapter = e.register(
        SwapAdapter,
        (
            SwapBackend::SoroswapRouterDirect,
            amm.clone(),
            oracle_guard.clone(),
            500i128,
        ),
    );
    let policy = e.register(
        KyroosPolicy,
        (
            oracle_guard.clone(),
            admin.clone(),
            Vec::from_array(&e, [pool.clone()]),
            Vec::from_array(&e, [swap_adapter.clone()]),
        ),
    );
    let protector = e.register(KyroosProtector, (policy.clone(), oracle_guard.clone()));
    let smart_account = e.register(TestSmartAccount, ());

    // Mint initial tokens to pool, AMM, and smart account
    e.mock_all_auths();
    StellarAssetClient::new(&e, &xlm).mint(&pool, &10_000_000_000_000i128);
    StellarAssetClient::new(&e, &usdc).mint(&pool, &10_000_000_000_000i128);
    StellarAssetClient::new(&e, &xlm).mint(&amm, &1_000_000_000_000_000i128);
    StellarAssetClient::new(&e, &usdc).mint(&amm, &138_000_000_000_000i128);
    // $3,000 USDC idle reserve in SmartAccount
    StellarAssetClient::new(&e, &usdc).mint(&smart_account, &30_000_000_000i128);

    // Configure Blend pool reserves (XLM idx 0, USDC idx 1)
    let pool_client = crate::MockBlendPoolClient::new(&e, &pool);
    pool_client.add_reserve(&Reserve {
        asset: xlm.clone(),
        config: ReserveConfig {
            c_factor: 7_500_000,
            decimals: 7,
            enabled: true,
            index: 0,
            l_factor: 9_500_000,
            max_util: 9_500_000,
            r_base: 0,
            r_one: 0,
            r_three: 0,
            r_two: 0,
            reactivity: 0,
            supply_cap: i128::MAX,
            util: 0,
        },
        data: ReserveData {
            b_rate: 1_020_000_000_000,
            b_supply: 0,
            backstop_credit: 0,
            d_rate: 1_000_000_000_000,
            d_supply: 0,
            ir_mod: 0,
            last_time: 0,
        },
        scalar: SCALAR_7,
    });
    pool_client.add_reserve(&Reserve {
        asset: usdc.clone(),
        config: ReserveConfig {
            c_factor: 9_000_000,
            decimals: 7,
            enabled: true,
            index: 1,
            l_factor: 9_500_000,
            max_util: 9_500_000,
            r_base: 0,
            r_one: 0,
            r_three: 0,
            r_two: 0,
            reactivity: 0,
            supply_cap: i128::MAX,
            util: 0,
        },
        data: ReserveData {
            b_rate: SCALAR_12,
            b_supply: 0,
            backstop_credit: 0,
            d_rate: 1_050_000_000_000,
            d_supply: 0,
            ir_mod: 0,
            last_time: 0,
        },
        scalar: SCALAR_7,
    });

    // Seed SmartAccount position matching Golden Vector V2/V3: 160,000 bTokens XLM, 14,000 dTokens USDC
    let mut col_map = Map::new(&e);
    col_map.set(0u32, 1_600_000_000_000i128);
    let mut liab_map = Map::new(&e);
    liab_map.set(1u32, 140_000_000_000i128);
    pool_client.seed_positions(
        &smart_account,
        &Positions {
            collateral: col_map,
            liabilities: liab_map,
            supply: Map::new(&e),
        },
    );

    // Seed both oracles at $0.138 XLM / $1.00 USDC
    set_dual_prices(
        &e,
        &reflector,
        &redstone_raw,
        &xlm,
        &usdc,
        13_800_000_000_000,
        13_800_000,
    );

    // Install KyroosPolicy on zero-signer CallContract context rules atomically via KyroosProtector::activate_policy
    let k_params = KyroosAccountParams {
        protector: protector.clone(),
        blend_pool: pool.clone(),
        swap_adapter: swap_adapter.clone(),
        collateral_asset: xlm.clone(),
        debt_asset: usdc.clone(),
        trigger_hf_7: 11_500_000,
        target_hf_7: 13_000_000,
        max_cost_bps: 200,
        max_repay_per_action,
        daily_cap,
        min_usdc_balance,
        reserve_only,
        cooldown_ledgers: 12,
    };
    let r_prot = KyroosProtectorClient::new(&e, &protector).activate_policy(
        &smart_account,
        &kyroos_protector::KyroosAccountParams {
            protector: k_params.protector.clone(),
            blend_pool: k_params.blend_pool.clone(),
            swap_adapter: k_params.swap_adapter.clone(),
            collateral_asset: k_params.collateral_asset.clone(),
            debt_asset: k_params.debt_asset.clone(),
            trigger_hf_7: k_params.trigger_hf_7,
            target_hf_7: k_params.target_hf_7,
            max_cost_bps: k_params.max_cost_bps,
            max_repay_per_action: k_params.max_repay_per_action,
            daily_cap: k_params.daily_cap,
            min_usdc_balance: k_params.min_usdc_balance,
            reserve_only: k_params.reserve_only,
            cooldown_ledgers: k_params.cooldown_ledgers,
        },
    );
    let r_pool = r_prot + 1;
    let r_swap = r_prot + 2;
    let r_xlm = r_prot + 3;
    let r_usdc = r_prot + 4;

    TestFixture {
        e,
        xlm,
        usdc,
        reflector,
        redstone_raw,
        redstone_sep40,
        oracle_guard,
        pool,
        amm,
        swap_adapter,
        policy,
        protector,
        smart_account,
        rule_protector: r_prot,
        rule_pool: r_pool,
        rule_swap: r_swap,
        rule_xlm: r_xlm,
        rule_usdc: r_usdc,
        _marker: core::marker::PhantomData,
    }
}

fn set_dual_prices(
    e: &Env,
    reflector: &Address,
    redstone_raw: &Address,
    xlm: &Address,
    usdc: &Address,
    xlm_14: i128,
    xlm_8: u128,
) {
    let now = e.ledger().timestamp();
    let ref_client = MockSep40OracleClient::new(e, reflector);
    let mut xlm_ticks = Vec::new(e);
    let mut usdc_ticks = Vec::new(e);
    for i in 0..6u64 {
        let ts = now - (5 - i) * 300;
        xlm_ticks.push_back(PriceData {
            price: xlm_14,
            timestamp: ts,
        });
        usdc_ticks.push_back(PriceData {
            price: SCALAR_14,
            timestamp: ts,
        });
    }
    ref_client.set_prices(&Asset::Stellar(xlm.clone()), &xlm_ticks);
    ref_client.set_prices(&Asset::Stellar(usdc.clone()), &usdc_ticks);

    let rs_client = MockRedStoneMultiFeedClient::new(e, redstone_raw);
    rs_client.set_feed(&String::from_str(e, "XLM"), &xlm_8, &(now * 1000));
    rs_client.set_feed(
        &String::from_str(e, "USDC"),
        &100_000_000u128,
        &(now * 1000),
    );
}

fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
    ScVal::try_from_val(e, &v.into_val(e)).unwrap()
}

fn fn_inv(
    contract: &Address,
    name: &str,
    args: std::vec::Vec<ScVal>,
    subs: std::vec::Vec<SorobanAuthorizedInvocation>,
) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: name.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: subs.try_into().unwrap_or_else(|_| VecM::default()),
    }
}

#[test]
fn real_auth_stage1_reserve_first_zero_signer_policy_succeeds() {
    let f = setup_fixture();
    let e = &f.e;

    // Clear mock_all_auths and construct REAL SorobanAuthorizationEntry with empty signer map!
    e.set_auths(&[]);

    let action_id = BytesN::from_array(e, &[1u8; 32]);
    let protect_params = ProtectParams {
        action_id: action_id.clone(),
        context_rule_id: f.rule_protector,
        max_rounds: 5,
        est_cost_bps: 50,
        stage1_hint_7: 0,
        stage2_sell_hint_7: 0,
        swap_deadline: e.ledger().timestamp() + 300,
    };

    authorize_payment(&f, &protect_params, 23_564_307_693, 42);

    // Advance ledger timestamp by 15s between auth signing/simulation and execution:
    // proves Stage 2 SorobanAuthorizedInvocation does not drift on ledger close.
    e.ledger().with_mut(|l| {
        l.sequence_number += 3;
        l.timestamp += 15;
    });
    let client = KyroosProtectorClient::new(e, &f.protector);
    let res = client.protect(&f.smart_account, &protect_params);

    assert_eq!(res.hf_before_7, 10_916_081);
    assert_eq!(res.stage1_repaid, 23_564_307_693);
    assert_eq!(res.stage2_swapped_col, 0);
    assert_eq!(res.stage2_repaid, 0);
    assert_eq!(res.hf_after_7, 12_999_999);
    assert!(!res.partial);
}

#[test]
fn regression_blend_on_ice_status3_mode_b_succeeds_while_flash_loan_reverts() {
    let f = setup_fixture();
    let e = &f.e;

    // Reduce USDC reserve to $1,000 so Stage 2 Mode B swap is required
    let usdc_client = TokenClient::new(e, &f.usdc);
    let burn_target = Address::generate(e);
    usdc_client.transfer(&f.smart_account, &burn_target, &20_000_000_000i128);

    // Freeze Blend pool to Status 3 ("On Ice")
    let pool_client = crate::MockBlendPoolClient::new(e, &f.pool);
    pool_client.set_status(&3u32);

    // Verify flash_loan is blocked under Status 3 ("On Ice")
    let fl_res = pool_client.try_flash_loan(
        &f.smart_account,
        &kyroos_common::blend::FlashLoan {
            amount: 100,
            asset: f.usdc.clone(),
            contract: f.protector.clone(),
        },
        &Vec::new(e),
    );
    assert!(fl_res.is_err());

    // Now run KyroosProtector: Stage 1 + Stage 2 Mode B Iterative Unwind succeeds cleanly!
    let client = KyroosProtectorClient::new(e, &f.protector);
    let res = client.protect(
        &f.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(e, &[2u8; 32]),
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    assert!(res.stage1_repaid == 10_000_000_000);
    assert!(res.stage2_swapped_col > 0);
    assert!(res.stage2_repaid > 0);
    assert!(res.hf_after_7 >= 12_999_990);
}

#[test]
fn regression_yieldblox_2tick_100x_spike_and_staleness_fail_closed() {
    let f = setup_fixture();
    let e = &f.e;
    let guard = DualOracleGuardClient::new(e, &f.oracle_guard);
    let now = e.ledger().timestamp();

    // Case A: 2 historical middle outliers out of 6 on Reflector are trimmed by median/TWAP while live spot matches -> passes!
    let ref_client = MockSep40OracleClient::new(e, &f.reflector);
    let mut ticks = Vec::new(e);
    ticks.push_back(PriceData {
        price: 13_800_000_000_000,
        timestamp: now - 1500,
    });
    ticks.push_back(PriceData {
        price: 1_380_000_000_000_000, // historical 100x spike tick 2
        timestamp: now - 1200,
    });
    ticks.push_back(PriceData {
        price: 1_380_000_000_000_000, // historical 100x spike tick 3
        timestamp: now - 900,
    });
    for i in 0..3u64 {
        ticks.push_back(PriceData {
            price: 13_800_000_000_000,
            timestamp: now - (2 - i) * 300,
        });
    }
    ref_client.set_prices(&Asset::Stellar(f.xlm.clone()), &ticks);

    let vp = guard.validate_price(&Asset::Stellar(f.xlm.clone()));
    assert_eq!(vp.p_ref_14, 13_800_000_000_000);

    // Case B: Active 2 latest poisoned ticks ($106.74 vs $1.06 RedStone) -> fails closed with OracleDivergence (#1105)
    let mut poisoned = Vec::new(e);
    for i in 0..4u64 {
        poisoned.push_back(PriceData {
            price: 106_000_000_000_000,
            timestamp: now - (5 - i) * 300,
        });
    }
    poisoned.push_back(PriceData {
        price: 10_674_000_000_000_000,
        timestamp: now - 300,
    });
    poisoned.push_back(PriceData {
        price: 10_674_000_000_000_000,
        timestamp: now,
    });
    ref_client.set_prices(&Asset::Stellar(f.xlm.clone()), &poisoned);
    let rs_client = MockRedStoneMultiFeedClient::new(e, &f.redstone_raw);
    rs_client.set_feed(&String::from_str(e, "XLM"), &106_000_000, &(now * 1000));
    let div_res = guard.try_validate_price(&Asset::Stellar(f.xlm.clone()));
    assert!(div_res.is_err());

    // Case C: Stale 601s -> ReflectorStale (#1101)
    set_dual_prices(
        e,
        &f.reflector,
        &f.redstone_raw,
        &f.xlm,
        &f.usdc,
        13_800_000_000_000,
        13_800_000,
    );
    e.ledger().with_mut(|l| l.timestamp = now + 601);
    let stale_res = guard.try_validate_price(&Asset::Stellar(f.xlm.clone()));
    assert!(stale_res.is_err());
}

#[test]
fn regression_comet_same_asset_swap_reverts() {
    let f = setup_fixture();
    let swap = SwapAdapterClient::new(&f.e, &f.swap_adapter);
    let res = swap.try_swap_exact_in(
        &f.smart_account,
        &f.xlm,
        &f.xlm,
        &1_000_000,
        &1,
        &9999999999,
    );
    assert!(res.is_err());
}

#[test]
fn regression_ghsa_jpg9_m7w4_c7wc_delegated_context_contract_rejected() {
    let e = Env::default();
    let sa = e.register(TestSmartAccount, ());
    let probe = e.register(MockAmm, (sa.clone(), sa.clone(), 100i128, 100i128, 0i128));
    e.mock_all_auths();

    let sa_client = TestSmartAccountClient::new(&e, &sa);
    let rule = sa_client.add_context_rule(
        &ContextRuleType::CallContract(probe.clone()),
        &String::from_str(&e, "bad_delegated"),
        &None,
        &Vec::from_array(&e, [Signer::Delegated(probe.clone())]),
        &Map::new(&e),
    );

    e.set_auths(&[]);
    let inv = fn_inv(
        &probe,
        "set_reserves",
        std::vec![to_scval(&e, 1i128), to_scval(&e, 1i128)],
        std::vec![],
    );
    let payload = AuthPayload {
        signers: Map::from_array(&e, [(Signer::Delegated(probe.clone()), Bytes::new(&e))]),
        context_rule_ids: Vec::from_array(&e, [rule.id]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&sa).into(),
            nonce: 1,
            signature_expiration_ledger: 1000,
            signature: to_scval(&e, payload.clone()),
        }),
        root_invocation: inv,
    };
    e.set_auths(&[entry]);

    // Invoke __check_auth directly on SmartAccount: rejects #3017 DelegatedSignerIsContextContract
    let ctx = soroban_sdk::auth::Context::Contract(soroban_sdk::auth::ContractContext {
        contract: probe,
        fn_name: soroban_sdk::symbol_short!("set_res"),
        args: Vec::new(&e),
    });
    let res = e.try_invoke_contract::<(), stellar_accounts::smart_account::SmartAccountError>(
        &sa,
        &soroban_sdk::Symbol::new(&e, "__check_auth"),
        Vec::from_array(
            &e,
            [
                BytesN::from_array(&e, &[7u8; 32]).into_val(&e),
                payload.into_val(&e),
                Vec::from_array(&e, [ctx]).into_val(&e),
            ],
        ),
    );
    assert!(res.is_err());
}

#[test]
fn regression_duplicate_action_id_and_cooldown_blocked() {
    let f = setup_fixture();
    let e = &f.e;
    let client = KyroosProtectorClient::new(e, &f.protector);

    let aid = BytesN::from_array(e, &[9u8; 32]);
    let _ = client.protect(
        &f.smart_account,
        &ProtectParams {
            action_id: aid.clone(),
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );

    // Same action_id rejected
    let dup = client.try_protect(
        &f.smart_account,
        &ProtectParams {
            action_id: aid,
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    assert!(dup.is_err());

    // Different action_id inside cooldown window rejected
    let cool = client.try_protect(
        &f.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(e, &[10u8; 32]),
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    assert!(cool.is_err());
}

#[test]
fn regression_standalone_transfer_without_protector_blocked() {
    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    let attacker = Address::generate(e);
    let inv = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &attacker),
            to_scval(e, 1_000_000i128)
        ],
        std::vec![],
    );
    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [f.rule_usdc]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 77,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv,
    };
    e.set_auths(&[entry]);

    let usdc_client = TokenClient::new(e, &f.usdc);
    let res = usdc_client.try_transfer(&f.smart_account, &attacker, &1_000_000i128);
    assert!(res.is_err());
}

#[test]
fn verify_auth_digest_preimage_determinism() {
    let e = Env::default();
    let sa = e.register(TestSmartAccount, ());
    let sa_client = TestSmartAccountClient::new(&e, &sa);
    let preimage = AuthDigestPreimage {
        account: sa.clone(),
        signature_payload: BytesN::from_array(&e, &[3u8; 32]),
        context_rule_ids: Vec::from_array(&e, [1u32, 2u32]),
    };
    let on_chain = sa_client.auth_digest(&preimage);
    let xdr_bytes = preimage.to_xdr(&e);
    let local = e.crypto().sha256(&xdr_bytes).to_bytes();
    assert_eq!(on_chain, local);
    let _ = WriteXdr::to_xdr(&soroban_sdk::xdr::ScVal::Void, Limits::none());
}

#[test]
fn activate_policy_installs_all_5_rules_atomically() {
    let f = setup_fixture();
    let e = &f.e;
    e.mock_all_auths();
    let fresh_sa = e.register(TestSmartAccount, ());
    let client = KyroosProtectorClient::new(e, &f.protector);
    let params = kyroos_protector::KyroosAccountParams {
        protector: f.protector.clone(),
        blend_pool: f.pool.clone(),
        swap_adapter: f.swap_adapter.clone(),
        collateral_asset: f.xlm.clone(),
        debt_asset: f.usdc.clone(),
        trigger_hf_7: 11_500_000,
        target_hf_7: 13_000_000,
        max_cost_bps: 200,
        max_repay_per_action: 50_000_000_000,
        daily_cap: 100_000_000_000,
        min_usdc_balance: 0,
        reserve_only: false,
        cooldown_ledgers: 12,
    };
    let rule_id = client.activate_policy(&fresh_sa, &params);
    assert_eq!(client.get_protector_rule(&fresh_sa), Some(rule_id));
}

#[test]
fn oracle_floor_toplevel_swap_usdc_zero_min_out_rejected() {
    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    let full_idle_usdc = 30_000_000_000i128; // $3,000 idle USDC reserve
    let inv_usdc_xfer = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.swap_adapter),
            to_scval(e, full_idle_usdc),
        ],
        std::vec![],
    );
    let inv_swap = fn_inv(
        &f.swap_adapter,
        "swap_exact_in",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.usdc),
            to_scval(e, &f.xlm),
            to_scval(e, full_idle_usdc),
            to_scval(e, 0i128),
            to_scval(e, 9_999_999_999u64),
        ],
        std::vec![inv_usdc_xfer],
    );
    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [f.rule_swap, f.rule_usdc]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 101,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv_swap,
    };
    e.set_auths(&[entry]);

    let swap = SwapAdapterClient::new(e, &f.swap_adapter);
    let res = swap.try_swap_exact_in(
        &f.smart_account,
        &f.usdc,
        &f.xlm,
        &full_idle_usdc,
        &0i128,
        &9_999_999_999u64,
    );
    assert!(
        res.is_err(),
        "Oracle floor defense-in-depth should reject min_out=0 swap even without ActiveExecution"
    );
}

#[test]
fn k01_exploit1_toplevel_swap_passing_oracle_floor_outside_protect_rejected() {
    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    // Drain $3,000 USDC via swap with min_out >= oracle_floor (~21,304 XLM) OUTSIDE protect().
    // Isolates K-01 ActiveExecution check specifically (oracle floor alone allows this min_out).
    let full_idle_usdc = 30_000_000_000i128;
    let valid_min_out = 213_500_000_000i128;
    let inv_usdc_xfer = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.swap_adapter),
            to_scval(e, full_idle_usdc),
        ],
        std::vec![],
    );
    let inv_swap = fn_inv(
        &f.swap_adapter,
        "swap_exact_in",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.usdc),
            to_scval(e, &f.xlm),
            to_scval(e, full_idle_usdc),
            to_scval(e, valid_min_out),
            to_scval(e, 9_999_999_999u64),
        ],
        std::vec![inv_usdc_xfer],
    );
    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [f.rule_swap, f.rule_usdc]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 1011,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv_swap,
    };
    e.set_auths(&[entry]);

    let swap = SwapAdapterClient::new(e, &f.swap_adapter);
    let res = swap.try_swap_exact_in(
        &f.smart_account,
        &f.usdc,
        &f.xlm,
        &full_idle_usdc,
        &valid_min_out,
        &9_999_999_999u64,
    );
    assert!(
        res.is_err(),
        "K-01 exploit 1 succeeded: top-level zero-signer swap_exact_in outside protect() must be rejected by ActiveExecution"
    );
}

#[test]
fn k01_exploit2_toplevel_transfer_to_swap_adapter_rejected() {
    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    let amount = 30_000_000_000i128;
    let inv = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.swap_adapter),
            to_scval(e, amount),
        ],
        std::vec![],
    );
    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [f.rule_usdc]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 102,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv,
    };
    e.set_auths(&[entry]);

    let usdc_client = TokenClient::new(e, &f.usdc);
    let res = usdc_client.try_transfer(&f.smart_account, &f.swap_adapter, &amount);
    assert!(
        res.is_err(),
        "K-01 exploit 2 succeeded: top-level zero-signer usdc.transfer(sa, swap_adapter) should be rejected"
    );
}

#[test]
fn k01_exploit3_toplevel_withdraw_all_collateral_rejected() {
    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    // Withdraw free collateral margin (~10,000 XLM, still >= 1.0 HF) top-level without protector
    let withdraw_amt = 100_000_000_000i128;
    let mut reqs = Vec::new(e);
    reqs.push_back(Request {
        address: f.xlm.clone(),
        amount: withdraw_amt,
        request_type: RequestType::WithdrawCollateral as u32,
    });
    let inv = fn_inv(
        &f.pool,
        "submit",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, reqs.clone()),
        ],
        std::vec![],
    );
    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [f.rule_pool]),
    };
    let entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 103,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv,
    };
    e.set_auths(&[entry]);

    let pool_client = crate::MockBlendPoolClient::new(e, &f.pool);
    let res = pool_client.try_submit(&f.smart_account, &f.smart_account, &f.smart_account, &reqs);
    assert!(
        res.is_err(),
        "K-01 exploit 3 succeeded: top-level zero-signer pool.submit(WithdrawCollateral) should be rejected"
    );
}

#[test]
fn k02_thin_pool_refusal_keeps_balances_and_persists_event() {
    let f = setup_fixture();
    let e = &f.e;
    e.mock_all_auths();

    // Drain idle USDC so Stage 1 = 0 and Stage 2 MUST run
    let usdc_client = TokenClient::new(e, &f.usdc);
    let xlm_client = TokenClient::new(e, &f.xlm);
    let sink = Address::generate(e);
    usdc_client.transfer(&f.smart_account, &sink, &30_000_000_000i128);

    // Make AMM severely thin/expensive so Stage 2 swap fails slippage cap (InsufficientOutput #7)
    let amm_client = crate::MockAmmClient::new(e, &f.amm);
    amm_client.set_reserves(&10_000_000_000i128, &1_380_000_000i128);

    let pool_client = crate::MockBlendPoolClient::new(e, &f.pool);
    let pos_before = pool_client.get_positions(&f.smart_account);
    let col_before = pos_before.collateral.get(0).unwrap();
    let debt_before = pos_before.liabilities.get(1).unwrap();

    let client = KyroosProtectorClient::new(e, &f.protector);
    let res = client.protect(
        &f.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(e, &[21u8; 32]),
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    let protect_events = e.events().all();

    assert!(
        res.refused,
        "Expected structured refused=true non-error result"
    );
    assert!(!res.partial);
    assert_eq!(res.stage1_repaid, 0);
    assert_eq!(res.stage2_swapped_col, 0);
    assert_eq!(res.stage2_repaid, 0);
    assert_eq!(res.hf_after_7, res.hf_before_7);

    // Verify Blend collateral & debt remained intact and no withdrawn XLM stayed idle in smart account
    let pos_after = pool_client.get_positions(&f.smart_account);
    let col_after = pos_after.collateral.get(0).unwrap();
    let debt_after = pos_after.liabilities.get(1).unwrap();
    assert!(
        (col_before - col_after).abs() <= 1,
        "Collateral bTokens altered unexpectedly: before={col_before}, after={col_after}"
    );
    assert_eq!(debt_after, debt_before);
    assert_eq!(xlm_client.balance(&f.smart_account), 0);

    // Confirm ProtectionRefused event persisted cleanly (non-empty contract events from this tx)
    assert!(
        !protect_events.events().is_empty(),
        "Expected ProtectionRefused event to persist"
    );
}

#[test]
fn k02_forced_round2_swap_failure_rolls_back_withdrawn_collateral() {
    let f = setup_fixture();
    let e = &f.e;
    e.mock_all_auths();

    // Drain idle USDC so Stage 2 executes multiple rounds
    let usdc_client = TokenClient::new(e, &f.usdc);
    let xlm_client = TokenClient::new(e, &f.xlm);
    let sink = Address::generate(e);
    usdc_client.transfer(&f.smart_account, &sink, &30_000_000_000i128);

    // Seed AMM big enough for Round 1 (~11,960 XLM) at <2% cost, shifting pool spot so Round 2 fails slippage!
    let amm_client = crate::MockAmmClient::new(e, &f.amm);
    amm_client.set_reserves(&8_500_000_000_000i128, &1_173_000_000_000i128);

    let pool_client = crate::MockBlendPoolClient::new(e, &f.pool);
    let client = KyroosProtectorClient::new(e, &f.protector);
    let res = client.protect(
        &f.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(e, &[22u8; 32]),
            context_rule_id: f.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    let protect_events = e.events().all();

    assert!(res.refused, "Expected Round-2 thin-pool refusal flag");
    assert!(
        res.partial,
        "Expected Round-1 partial protection + Round-2 rollback"
    );
    assert!(res.stage2_repaid > 0);
    assert!(!protect_events.events().is_empty());
    // Crucial K-02 invariant: zero withdrawn Round-2 XLM stuck outside Blend Pool
    assert_eq!(xlm_client.balance(&f.smart_account), 0);
    // Collateral still inside Blend > 0 and HF strictly improved from Round 1
    assert!(res.hf_after_7 > res.hf_before_7);
    assert!(
        pool_client
            .get_positions(&f.smart_account)
            .collateral
            .get(0)
            .unwrap()
            > 0
    );
}

#[test]
fn real_auth_stage2_mode_b_swap_and_repay_zero_signer_policy_succeeds() {
    let f = setup_fixture();
    let e = &f.e;

    // Drain USDC so Stage 2 executes immediately under real auth, and deploy RouterDirect SwapAdapter (matching Testnet)
    let usdc_client = TokenClient::new(e, &f.usdc);
    let sink = Address::generate(e);
    usdc_client.transfer(&f.smart_account, &sink, &30_000_000_000i128);

    let router_adapter = e.register(
        SwapAdapter,
        (
            SwapBackend::SoroswapRouterDirect,
            f.amm.clone(),
            f.oracle_guard.clone(),
            500i128,
        ),
    );
    let policy_client = kyroos_policy::KyroosPolicyClient::new(e, &f.policy);
    policy_client.propose_adapter(&router_adapter, &true);
    e.ledger()
        .with_mut(|l| l.timestamp += kyroos_policy::ALLOWLIST_TIMELOCK_SECS);
    policy_client.execute_adapter(&router_adapter);
    set_dual_prices(
        e,
        &f.reflector,
        &f.redstone_raw,
        &f.xlm,
        &f.usdc,
        13_800_000_000_000,
        13_800_000,
    );

    let sa_client = TestSmartAccountClient::new(e, &f.smart_account);
    for old_id in [
        f.rule_protector,
        f.rule_pool,
        f.rule_swap,
        f.rule_xlm,
        f.rule_usdc,
    ] {
        sa_client.remove_context_rule(&old_id);
    }
    let params = kyroos_protector::KyroosAccountParams {
        protector: f.protector.clone(),
        blend_pool: f.pool.clone(),
        swap_adapter: router_adapter.clone(),
        collateral_asset: f.xlm.clone(),
        debt_asset: f.usdc.clone(),
        trigger_hf_7: 11_500_000,
        target_hf_7: 13_000_000,
        max_cost_bps: 200,
        max_repay_per_action: 50_000_000_000,
        daily_cap: 100_000_000_000,
        min_usdc_balance: 0,
        reserve_only: false,
        cooldown_ledgers: 12,
    };
    let r2_prot =
        KyroosProtectorClient::new(e, &f.protector).activate_policy(&f.smart_account, &params);
    let r2_pool = r2_prot + 1;
    let r2_swap = r2_prot + 2;
    let r2_xlm = r2_prot + 3;
    let r2_usdc = r2_prot + 4;

    // Now clear mock_all_auths and run REAL zero-signer auth across all 5 rules!
    e.set_auths(&[]);
    let sell_amt: i128 = 120_000_000_000;
    let min_out: i128 = 16_228_800_000;
    let deadline: u64 = e.ledger().timestamp() + 300;
    let amt_in_fee = sell_amt * 9_970;
    let repay_amt: i128 =
        (amt_in_fee * 138_000_000_000_000) / (1_000_000_000_000_000 * 10_000 + amt_in_fee);

    let protect_params = ProtectParams {
        action_id: BytesN::from_array(e, &[33u8; 32]),
        context_rule_id: r2_prot,
        max_rounds: 1,
        est_cost_bps: 50,
        stage1_hint_7: 0,
        stage2_sell_hint_7: sell_amt,
        swap_deadline: deadline,
    };

    let mut w_reqs = Vec::new(e);
    w_reqs.push_back(Request {
        address: f.xlm.clone(),
        amount: sell_amt,
        request_type: RequestType::WithdrawCollateral as u32,
    });
    let mut r_reqs = Vec::new(e);
    r_reqs.push_back(Request {
        address: f.usdc.clone(),
        amount: repay_amt,
        request_type: RequestType::Repay as u32,
    });

    let inv_withdraw = fn_inv(
        &f.pool,
        "submit",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, w_reqs),
        ],
        std::vec![],
    );
    let inv_xlm_xfer = fn_inv(
        &f.xlm,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &router_adapter),
            to_scval(e, sell_amt),
        ],
        std::vec![],
    );
    let inv_swap = fn_inv(
        &router_adapter,
        "swap_exact_in",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.xlm),
            to_scval(e, &f.usdc),
            to_scval(e, sell_amt),
            to_scval(e, min_out),
            to_scval(e, deadline),
        ],
        std::vec![inv_xlm_xfer],
    );
    let inv_usdc_xfer = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.pool),
            to_scval(e, repay_amt),
        ],
        std::vec![],
    );
    let inv_repay = fn_inv(
        &f.pool,
        "submit",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, r_reqs),
        ],
        std::vec![inv_usdc_xfer],
    );
    let inv_protect = fn_inv(
        &f.protector,
        "protect",
        std::vec![to_scval(e, &f.smart_account), to_scval(e, &protect_params)],
        std::vec![inv_withdraw, inv_swap, inv_repay],
    );

    let payload = AuthPayload {
        signers: Map::new(e),
        context_rule_ids: Vec::from_array(e, [r2_prot, r2_pool, r2_swap, r2_xlm, r2_pool, r2_usdc]),
    };
    let auth_entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 555,
            signature_expiration_ledger: 2000,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv_protect,
    };
    e.set_auths(&[auth_entry]);

    let client = KyroosProtectorClient::new(e, &f.protector);
    let res = client.protect(&f.smart_account, &protect_params);
    assert_eq!(res.stage1_repaid, 0);
    assert_eq!(res.stage2_swapped_col, sell_amt);
    assert_eq!(res.stage2_repaid, repay_amt);
    assert!(res.hf_after_7 > res.hf_before_7);
    assert!(!res.refused);
}

#[test]
fn security_k2_44452_oracle_getters_never_extend_persistent_ttl() {
    let f = setup_fixture();
    let e = &f.e;
    let xlm_asset = Asset::Stellar(f.xlm.clone());

    let guard = DualOracleGuardClient::new(e, &f.oracle_guard);
    let _ = guard.validate_price(&xlm_asset);

    let rs_client = redstone_sep40_adapter::RedStoneSep40AdapterClient::new(e, &f.redstone_sep40);
    let p = rs_client.lastprice(&xlm_asset).unwrap();
    assert!(p.price > 0);

    e.as_contract(&f.oracle_guard, || {
        let initial_ttl = e.storage().instance().get_ttl();
        e.ledger().with_mut(|l| l.sequence_number += 50);
        let _ = DualOracleGuard::validate_price(e.clone(), xlm_asset.clone());
        let after_ttl = e.storage().instance().get_ttl();
        assert!(
            after_ttl <= initial_ttl,
            "K2 #44452 violation: validate_price getter extended TTL (before={initial_ttl}, after={after_ttl})"
        );
    });
}

#[test]
fn security_persistent_policy_ttl_extended_30_days() {
    let f = setup_fixture();
    let e = &f.e;
    let runtime_ttl = e.as_contract(&f.policy, || {
        e.storage()
            .persistent()
            .get_ttl(&kyroos_policy::PolicyStorageKey::Runtime(
                f.smart_account.clone(),
            ))
    });
    assert!(
        runtime_ttl >= kyroos_policy::POLICY_EXTEND_AMOUNT - 1,
        "Expected >= 30d persistent TTL ({}), got {runtime_ttl}",
        kyroos_policy::POLICY_EXTEND_AMOUNT
    );
}

#[test]
fn security_ttl_extended_for_params_rule_and_protector_after_protect() {
    let f = setup_fixture();
    let e = &f.e;

    // Advance ledger by > 1 day so persistent entries drop below POLICY_TTL_THRESHOLD
    e.ledger().with_mut(|l| {
        l.sequence_number += 20_000;
        l.timestamp += 100_000;
    });
    set_dual_prices(
        e,
        &f.reflector,
        &f.redstone_raw,
        &f.xlm,
        &f.usdc,
        13_800_000_000_000,
        13_800_000,
    );

    let client = KyroosProtectorClient::new(e, &f.protector);
    let _ = client.protect(
        &f.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(e, &[88u8; 32]),
            context_rule_id: f.rule_protector,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );

    let min_expected = kyroos_policy::POLICY_EXTEND_AMOUNT - 1;
    let (params_ttl, rule_ttl, runtime_ttl) = e.as_contract(&f.policy, || {
        (
            e.storage()
                .persistent()
                .get_ttl(&kyroos_policy::PolicyStorageKey::AccountParams(
                    f.smart_account.clone(),
                )),
            e.storage()
                .persistent()
                .get_ttl(&kyroos_policy::PolicyStorageKey::RuleBound(
                    f.smart_account.clone(),
                    f.rule_protector,
                )),
            e.storage()
                .persistent()
                .get_ttl(&kyroos_policy::PolicyStorageKey::Runtime(
                    f.smart_account.clone(),
                )),
        )
    });
    assert!(
        params_ttl >= min_expected,
        "AccountParams TTL stale: {params_ttl}"
    );
    assert!(rule_ttl >= min_expected, "RuleBound TTL stale: {rule_ttl}");
    assert!(
        runtime_ttl >= min_expected,
        "Runtime TTL stale: {runtime_ttl}"
    );

    let protector_rule_ttl = e.as_contract(&f.protector, || {
        e.storage()
            .persistent()
            .get_ttl(&kyroos_protector::ProtectorKey::AccountRule(
                f.smart_account.clone(),
            ))
    });
    assert!(
        protector_rule_ttl >= min_expected,
        "Protector AccountRule TTL stale: {protector_rule_ttl}"
    );
}

#[test]
fn measure_protect_soroban_cpu_memory_and_footprint() {
    extern crate std;

    // 1. Measure Stage 1 Reserve-First protect()
    let f1 = setup_fixture();
    f1.e.cost_estimate().budget().reset_default();
    f1.e.cost_estimate().budget().reset_unlimited();
    let c1 = KyroosProtectorClient::new(&f1.e, &f1.protector);
    let cpu_before_1 = f1.e.cost_estimate().budget().cpu_instruction_cost();
    let mem_before_1 = f1.e.cost_estimate().budget().memory_bytes_cost();
    let res1 = c1.protect(
        &f1.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(&f1.e, &[71u8; 32]),
            context_rule_id: f1.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: f1.e.ledger().timestamp() + 300,
        },
    );
    let cpu_stage1 = f1.e.cost_estimate().budget().cpu_instruction_cost() - cpu_before_1;
    let mem_stage1 = f1.e.cost_estimate().budget().memory_bytes_cost() - mem_before_1;
    let res_s1 = f1.e.cost_estimate().resources();
    assert!(res1.stage1_repaid > 0);
    std::println!(
        "[RESOURCE-STAGE1] cpu_insns={cpu_stage1} mem_bytes={mem_stage1} instructions={} read_entries={} write_entries={} read_bytes={} write_bytes={}",
        res_s1.instructions,
        res_s1.disk_read_entries,
        res_s1.write_entries,
        res_s1.disk_read_bytes,
        res_s1.write_bytes
    );

    // 2. Measure Stage 2 Mode B Withdraw-Swap-Repay protect()
    let f2 = setup_fixture();
    let usdc_client = TokenClient::new(&f2.e, &f2.usdc);
    let sink = Address::generate(&f2.e);
    usdc_client.transfer(&f2.smart_account, &sink, &30_000_000_000i128);
    f2.e.cost_estimate().budget().reset_unlimited();
    let c2 = KyroosProtectorClient::new(&f2.e, &f2.protector);
    let cpu_before_2 = f2.e.cost_estimate().budget().cpu_instruction_cost();
    let mem_before_2 = f2.e.cost_estimate().budget().memory_bytes_cost();
    let res2 = c2.protect(
        &f2.smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(&f2.e, &[72u8; 32]),
            context_rule_id: f2.rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: f2.e.ledger().timestamp() + 300,
        },
    );
    let cpu_stage2 = f2.e.cost_estimate().budget().cpu_instruction_cost() - cpu_before_2;
    let mem_stage2 = f2.e.cost_estimate().budget().memory_bytes_cost() - mem_before_2;
    let res_s2 = f2.e.cost_estimate().resources();
    assert!(res2.stage2_repaid > 0);
    std::println!(
        "[RESOURCE-STAGE2] cpu_insns={cpu_stage2} mem_bytes={mem_stage2} instructions={} read_entries={} write_entries={} read_bytes={} write_bytes={}",
        res_s2.instructions,
        res_s2.disk_read_entries,
        res_s2.write_entries,
        res_s2.disk_read_bytes,
        res_s2.write_bytes
    );

    assert!(cpu_stage1 < 100_000_000, "Stage 1 exceeded 100M CPU limit");
    assert!(cpu_stage2 < 100_000_000, "Stage 2 exceeded 100M CPU limit");
}

#[test]
fn protect_stage1_and_stage2_against_kyroos_demo_pool_succeeds() {
    use kusdc_token::{KusdcToken, KusdcTokenClient};
    use kyroos_demo_oracle::{KyroosDemoOracle, KyroosDemoOracleClient};
    use kyroos_demo_pool::{KyroosDemoPool, KyroosDemoPoolClient};
    use soroban_sdk::token::StellarAssetClient;

    let e = Env::default();
    e.mock_all_auths();
    e.cost_estimate().budget().reset_unlimited();
    e.ledger().with_mut(|l| {
        l.sequence_number = 1000;
        l.timestamp = 1_750_000_000;
    });

    let admin = Address::generate(&e);
    let lender = Address::generate(&e);
    let borrow_sink = Address::generate(&e);

    let xlm_sac = e.register_stellar_asset_contract_v2(admin.clone());
    let xlm = xlm_sac.address();
    let kusdc = e.register(
        KusdcToken,
        (
            admin.clone(),
            String::from_str(&e, "Kyroos Demo USD"),
            String::from_str(&e, "kUSDC"),
            7u32,
        ),
    );

    let demo_oracle_a = e.register(
        KyroosDemoOracle,
        (admin.clone(), xlm.clone(), kusdc.clone()),
    );
    let demo_oracle_b = e.register(
        KyroosDemoOracle,
        (admin.clone(), xlm.clone(), kusdc.clone()),
    );

    let oracle_a_client = KyroosDemoOracleClient::new(&e, &demo_oracle_a);
    let oracle_b_client = KyroosDemoOracleClient::new(&e, &demo_oracle_b);
    // Start safe at $0.20 XLM / $1.00 kUSDC with 6 staggered ticks on both demo oracles
    oracle_a_client.seed_ticks(&2_000_000, &10_000_000, &6);
    oracle_b_client.seed_ticks(&2_000_000, &10_000_000, &6);

    let demo_guard = e.register(
        DualOracleGuard,
        (
            demo_oracle_a.clone(),
            demo_oracle_b.clone(),
            21_600u64,
            300i128,
            6u32,
            Map::<Address, Asset>::new(&e),
        ),
    );

    let demo_pool = e.register(
        KyroosDemoPool,
        (
            admin.clone(),
            demo_oracle_a.clone(),
            xlm.clone(),
            kusdc.clone(),
        ),
    );
    let amm = e.register(
        MockAmm,
        (
            xlm.clone(),
            kusdc.clone(),
            10_000_000_000_000i128,
            2_000_000_000_000i128,
            30i128,
        ),
    );
    let swap_adapter = e.register(
        SwapAdapter,
        (
            SwapBackend::SoroswapRouterDirect,
            amm.clone(),
            demo_guard.clone(),
            200i128,
        ),
    );
    let policy = e.register(
        KyroosPolicy,
        (
            demo_guard.clone(),
            admin.clone(),
            Vec::from_array(&e, [demo_pool.clone()]),
            Vec::from_array(&e, [swap_adapter.clone()]),
        ),
    );
    let protector = e.register(KyroosProtector, (policy.clone(), demo_guard.clone()));
    let smart_account = e.register(TestSmartAccount, ());

    // Fund XLM + kUSDC balances cleanly
    let xlm_admin = StellarAssetClient::new(&e, &xlm);
    xlm_admin.mint(&smart_account, &2_000_000_000_000); // 200,000 XLM
    xlm_admin.mint(&amm, &10_000_000_000_000);

    let kusdc_client = KusdcTokenClient::new(&e, &kusdc);
    kusdc_client.mint(&lender, &500_000_000_000); // $50,000 pool liquidity
    kusdc_client.mint(&amm, &5_000_000_000_000);
    // Reserve buffer obtained via KusdcToken::faucet ($1,000 = 10_000_000_000 stroops)
    kusdc_client.faucet(&smart_account, &10_000_000_000);

    // Seed KyroosDemoPool kUSDC lending liquidity
    let demo_pool_client = KyroosDemoPoolClient::new(&e, &demo_pool);
    demo_pool_client.submit(
        &lender,
        &lender,
        &lender,
        &Vec::from_array(
            &e,
            [Request {
                address: kusdc.clone(),
                amount: 500_000_000_000,
                request_type: RequestType::Supply as u32,
            }],
        ),
    );

    // User supplies 160,000 XLM collateral and borrows 14,000 kUSDC at $0.20/XLM
    demo_pool_client.submit(
        &smart_account,
        &smart_account,
        &smart_account,
        &Vec::from_array(
            &e,
            [
                Request {
                    address: xlm.clone(),
                    amount: 1_600_000_000_000,
                    request_type: RequestType::SupplyCollateral as u32,
                },
                Request {
                    address: kusdc.clone(),
                    amount: 140_000_000_000,
                    request_type: RequestType::Borrow as u32,
                },
            ],
        ),
    );
    // Spend borrowed proceeds so only the $1,000 faucet reserve stays in SmartAccount
    TokenClient::new(&e, &kusdc).transfer(&smart_account, &borrow_sink, &140_000_000_000);

    // Arm Kavach protection policy via activate_policy
    let protector_client = KyroosProtectorClient::new(&e, &protector);
    let rule_protector = protector_client.activate_policy(
        &smart_account,
        &kyroos_protector::KyroosAccountParams {
            protector: protector.clone(),
            blend_pool: demo_pool.clone(),
            swap_adapter: swap_adapter.clone(),
            collateral_asset: xlm.clone(),
            debt_asset: kusdc.clone(),
            trigger_hf_7: 11_500_000,
            target_hf_7: 13_000_000,
            max_cost_bps: 200,
            max_repay_per_action: 50_000_000_000,
            daily_cap: 100_000_000_000,
            min_usdc_balance: 0,
            reserve_only: false,
            cooldown_ledgers: 12,
        },
    );

    // Gradual crash on BOTH demo oracles (16 steps total -> trims top 2 outliers -> exact $0.138 TWAP)
    let steps = [
        1_750_000i128,
        1_550_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
        1_380_000,
    ];
    for p in steps {
        e.ledger().with_mut(|l| {
            l.sequence_number += 60;
            l.timestamp += 300;
        });
        oracle_a_client.set_prices(&p, &10_000_000);
        oracle_b_client.set_prices(&p, &10_000_000);
    }
    // Reflect crashed price in MockAmm reserves ($0.138/XLM, deep enough for <200 bps Stage 2 unwind)
    crate::MockAmmClient::new(&e, &amm).set_reserves(&100_000_000_000_000, &13_800_000_000_000);

    let cpu_before = e.cost_estimate().budget().cpu_instruction_cost();
    let mem_before = e.cost_estimate().budget().memory_bytes_cost();

    // Execute protect() against KyroosDemoPool: Stage 1 (Reserve-First) + Stage 2 (Mode B Swap)
    let res = protector_client.protect(
        &smart_account,
        &ProtectParams {
            action_id: BytesN::from_array(&e, &[44u8; 32]),
            context_rule_id: rule_protector,
            max_rounds: 5,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        },
    );
    let cpu_delta = e.cost_estimate().budget().cpu_instruction_cost() - cpu_before;
    let mem_delta = e.cost_estimate().budget().memory_bytes_cost() - mem_before;
    std::println!("[DEMO-POOL-PROTECT] cpu_delta={cpu_delta} mem_delta={mem_delta} res={res:?}");
    assert!(
        cpu_delta < 100_000_000,
        "DemoPool protect exceeded 100M CPU limit"
    );

    assert!(res.hf_before_7 < 11_500_000);
    assert_eq!(res.stage1_repaid, 10_000_000_000); // $1,000 reserve fully used first
    assert!(res.stage2_swapped_col > 0);
    assert!(res.stage2_repaid > 0);
    assert!(res.hf_after_7 >= 12_999_990);
    assert!(!res.partial);

    let final_pos = demo_pool_client.get_positions(&smart_account);
    assert_eq!(
        final_pos.collateral.get(0).unwrap(),
        1_600_000_000_000 - res.stage2_swapped_col
    );
    assert!(final_pos.liabilities.get(1).unwrap() < 140_000_000_000);
}

#[test]
fn real_auth_zero_signer_distant_expiration_ledger_accepted_by_sa_while_swap_deadline_enforced() {
    use kyroos_protector::ProtectorError;

    let f = setup_fixture();
    let e = &f.e;
    e.set_auths(&[]);

    let now = e.ledger().timestamp();
    let aid_far = BytesN::from_array(e, &[77u8; 32]);
    let p_too_far = ProtectParams {
        action_id: aid_far,
        context_rule_id: f.rule_protector,
        max_rounds: 3,
        est_cost_bps: 50,
        stage1_hint_7: 0,
        stage2_sell_hint_7: 0,
        swap_deadline: now + 900, // > MAX_SWAP_DEADLINE_WINDOW_SECS (600)
    };
    let inv = fn_inv(
        &f.protector,
        "protect",
        std::vec![to_scval(e, &f.smart_account), to_scval(e, &p_too_far)],
        std::vec![],
    );
    let payload = AuthPayload {
        signers: Map::new(e), // ZERO signers: caller chooses signature_expiration_ledger freely
        context_rule_ids: Vec::from_array(e, [f.rule_protector]),
    };
    // Prove SmartAccount zero-signer auth accepts an arbitrary distant signature_expiration_ledger
    // (+500_000 ledgers / ~29 days within Soroban max_live_until_ledger), so protect() must enforce
    // params.swap_deadline on-chain instead.
    let distant_exp = e.ledger().sequence() + 500_000;
    let auth_entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce: 9001,
            signature_expiration_ledger: distant_exp,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv,
    };
    e.set_auths(&[auth_entry]);
    let client = KyroosProtectorClient::new(e, &f.protector);
    assert_eq!(
        client.try_protect(&f.smart_account, &p_too_far),
        Err(Ok(ProtectorError::SwapDeadlineTooFar))
    );
}

// Authorize precisely one repayment, or only the root invocation on a refusal.
fn authorize_payment(f: &TestFixture, protect_params: &ProtectParams, repay_amt: i128, nonce: i64) {
    let e = &f.e;
    let mut repay_reqs = Vec::new(e);
    repay_reqs.push_back(Request {
        address: f.usdc.clone(),
        amount: repay_amt,
        request_type: RequestType::Repay as u32,
    });

    let inv_usdc = fn_inv(
        &f.usdc,
        "transfer",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.pool),
            to_scval(e, repay_amt)
        ],
        std::vec![],
    );
    let inv_pool = fn_inv(
        &f.pool,
        "submit",
        std::vec![
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, &f.smart_account),
            to_scval(e, repay_reqs),
        ],
        std::vec![inv_usdc],
    );
    let inv_protect = fn_inv(
        &f.protector,
        "protect",
        std::vec![to_scval(e, &f.smart_account), to_scval(e, protect_params)],
        if repay_amt > 0 {
            std::vec![inv_pool]
        } else {
            std::vec![]
        },
    );

    let payload = AuthPayload {
        signers: Map::new(e), // ZERO signers: permissionless keeper trigger enforced solely by KyroosPolicy!
        context_rule_ids: if repay_amt > 0 {
            Vec::from_array(e, [f.rule_protector, f.rule_pool, f.rule_usdc])
        } else {
            Vec::from_array(e, [f.rule_protector])
        },
    };

    let auth_entry = SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.smart_account).into(),
            nonce,
            signature_expiration_ledger: e.ledger().sequence() + 500,
            signature: to_scval(e, payload),
        }),
        root_invocation: inv_protect,
    };

    e.set_auths(&[auth_entry]);
}

#[path = "d1.rs"]
mod d1;
