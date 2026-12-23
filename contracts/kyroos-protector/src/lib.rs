#![no_std]

use kyroos_common::{
    blend::{BlendPoolClient, Positions, Request, RequestType, Reserve},
    math::{
        compute_health_factor_7, compute_pool_hf_7, compute_stage1_repay, compute_stage2_swap,
        mul_div_floor, underlying_collateral_floor, underlying_debt_ceil, BPS_DENOM,
    },
    sep40::Asset,
};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token::TokenClient, Address, BytesN, Env, IntoVal, Map, String, Val, Vec,
};
use stellar_accounts::smart_account::{ContextRuleType, Signer, SmartAccountClient};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ProtectorError {
    SlippageExceeded = 1201,
    ThinPoolRefusal = 1202,
    UnsupportedAsset = 1203,
    ZeroAction = 1204,
    HealthyPosition = 1205,
    HealthNotImproved = 1206,
    DuplicateActionId = 1207,
    NotInitialized = 1208,
    RuleNotBound = 1209,
    SwapDeadlineExpired = 1210,
    SwapDeadlineTooFar = 1211,
    MinimumBalance = 1212,
    DailyCapExhausted = 1213,
}

/// Maximum allowed keeper-supplied swap deadline horizon (10 minutes ahead of ledger timestamp).
pub const MAX_SWAP_DEADLINE_WINDOW_SECS: u64 = 600;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct KyroosAccountParams {
    pub protector: Address,
    pub blend_pool: Address,
    pub swap_adapter: Address,
    pub collateral_asset: Address,
    pub debt_asset: Address,
    pub trigger_hf_7: i128,
    pub target_hf_7: i128,
    pub max_cost_bps: i128,
    pub max_repay_per_action: i128,
    pub daily_cap: i128,
    pub min_usdc_balance: i128,
    pub reserve_only: bool,
    pub cooldown_ledgers: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyRuntime {
    pub enabled: bool,
    pub paused: bool,
    pub last_action_ledger: u32,
    pub window_start_ledger: u32,
    pub daily_repaid: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyState {
    pub params: KyroosAccountParams,
    pub runtime: PolicyRuntime,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ValidatedPrice {
    pub p_ref_14: i128,
    pub p_sec_14: i128,
    pub p_min_14: i128,
    pub p_max_14: i128,
    pub ts_ref: u64,
    pub ts_sec: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectParams {
    pub action_id: BytesN<32>,
    pub context_rule_id: u32,
    pub max_rounds: u32,
    pub est_cost_bps: i128,
    pub stage1_hint_7: i128,
    pub stage2_sell_hint_7: i128,
    pub swap_deadline: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectResult {
    pub hf_before_7: i128,
    pub hf_after_7: i128,
    pub stage1_repaid: i128,
    pub stage2_swapped_col: i128,
    pub stage2_repaid: i128,
    pub partial: bool,
    pub refused: bool,
}

#[contracttype]
#[derive(Clone)]
pub enum ProtectorKey {
    PolicyContract,
    OracleGuard,
    UsedAction(Address, BytesN<32>),
    AccountRule(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectionExecuted {
    #[topic]
    pub smart_account: Address,
    pub action_id: BytesN<32>,
    pub hf_before_7: i128,
    pub hf_after_7: i128,
    pub stage1_repaid: i128,
    pub stage2_swapped_col: i128,
    pub stage2_repaid: i128,
    pub partial: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectionRefused {
    #[topic]
    pub smart_account: Address,
    pub action_id: BytesN<32>,
    pub hf_before_7: i128,
    pub reason_code: u32,
}

#[contractclient(name = "KyroosPolicyClient")]
pub trait KyroosPolicyInterface {
    fn get_policy_state(e: &Env, smart_account: Address, context_rule_id: u32) -> PolicyState;
    fn begin_execution(e: &Env, smart_account: Address, context_rule_id: u32) -> PolicyState;
    fn set_execution_oracle_bounds(
        e: &Env,
        smart_account: Address,
        context_rule_id: u32,
        col_p_min_14: i128,
        debt_p_max_14: i128,
    );
    fn abort_execution(e: &Env, smart_account: Address, context_rule_id: u32);
    fn commit_execution(e: &Env, smart_account: Address, context_rule_id: u32, repaid_amount: i128);
}

#[contractclient(name = "DualOracleGuardClient")]
pub trait DualOracleGuardInterface {
    fn validate_price(e: &Env, asset: Asset) -> ValidatedPrice;
}

#[contractclient(name = "SwapAdapterClient")]
pub trait SwapAdapterInterface {
    fn swap_exact_in(
        e: &Env,
        user: Address,
        token_in: Address,
        token_out: Address,
        amount_in: i128,
        min_out: i128,
        deadline: u64,
    ) -> i128;
}

const INTERIM_FLOOR_HF_7: i128 = 10_100_000;
const DAY_IN_LEDGERS: u32 = 17280;
const ACTION_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
const ACTION_TTL_THRESHOLD: u32 = ACTION_EXTEND_AMOUNT - DAY_IN_LEDGERS;

fn evaluate_pool_hf(
    e: &Env,
    pool: &BlendPoolClient,
    oracle: &DualOracleGuardClient,
    smart_account: &Address,
    col_asset: &Address,
    debt_asset: &Address,
) -> (
    i128,
    Positions,
    Reserve,
    Reserve,
    ValidatedPrice,
    ValidatedPrice,
) {
    let positions = pool.get_positions(smart_account);
    let reserves_list = pool.get_reserve_list();

    let mut col_terms: [(i128, i128, i128); 8] = [(0, 1, 0); 8];
    let mut debt_terms: [(i128, i128, i128); 8] = [(0, 1, 1); 8];
    let mut col_len = 0usize;
    let mut debt_len = 0usize;

    let mut target_col_res: Option<Reserve> = None;
    let mut target_debt_res: Option<Reserve> = None;
    let mut target_col_price: Option<ValidatedPrice> = None;
    let mut target_debt_price: Option<ValidatedPrice> = None;

    for addr in reserves_list.iter() {
        let res = pool.get_reserve(&addr);
        let idx = res.config.index;
        let b_tokens = positions.collateral.get(idx).unwrap_or(0);
        let d_tokens = positions.liabilities.get(idx).unwrap_or(0);

        let is_col = addr == *col_asset;
        let is_debt = addr == *debt_asset;

        if b_tokens > 0 || d_tokens > 0 || is_col || is_debt {
            let vp = oracle.validate_price(&Asset::Stellar(addr.clone()));
            if b_tokens > 0 {
                if col_len >= 8 {
                    panic_with_error!(e, ProtectorError::UnsupportedAsset);
                }
                let col_u = underlying_collateral_floor(b_tokens, res.data.b_rate)
                    .unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset));
                col_terms[col_len] = (col_u, vp.p_min_14, res.config.c_factor as i128);
                col_len += 1;
            }
            if d_tokens > 0 {
                if debt_len >= 8 {
                    panic_with_error!(e, ProtectorError::UnsupportedAsset);
                }
                let debt_u = underlying_debt_ceil(d_tokens, res.data.d_rate)
                    .unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset));
                debt_terms[debt_len] = (debt_u, vp.p_max_14, res.config.l_factor as i128);
                debt_len += 1;
            }
            if is_col {
                target_col_res = Some(res.clone());
                target_col_price = Some(vp.clone());
            }
            if is_debt {
                target_debt_res = Some(res);
                target_debt_price = Some(vp);
            }
        }
    }

    let hf_7 = compute_pool_hf_7(&col_terms[..col_len], &debt_terms[..debt_len])
        .unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset));

    (
        hf_7,
        positions,
        target_col_res.unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset)),
        target_debt_res.unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset)),
        target_col_price.unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset)),
        target_debt_price.unwrap_or_else(|| panic_with_error!(e, ProtectorError::UnsupportedAsset)),
    )
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum StopReason {
    Paused,
    Cooldown,
    PriceUnavailable,
    Divergent,
    Healthy,
    Minimum,
    DailyCap,
    Ready,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RuleStatus {
    pub spendable_7: i128,
    pub reason: StopReason,
}

#[contract]
pub struct KyroosProtector;

#[contractimpl]
impl KyroosProtector {
    pub fn __constructor(e: Env, policy_contract: Address, oracle_guard: Address) {
        if cfg!(any(
            target_family = "wasm",
            not(any(test, feature = "native-fixtures"))
        )) {
            use kyroos_common::market as pin;
            assert!(
                policy_contract == pin::policy(&e) && oracle_guard == pin::guard(&e),
                "invalid policy or guard"
            );
        }
        e.storage()
            .instance()
            .set(&ProtectorKey::PolicyContract, &policy_contract);
        e.storage()
            .instance()
            .set(&ProtectorKey::OracleGuard, &oracle_guard);
    }

    pub fn get_protector_rule(e: Env, smart_account: Address) -> Option<u32> {
        e.storage()
            .persistent()
            .get(&ProtectorKey::AccountRule(smart_account))
    }

    pub fn get_oracle_guard(e: Env) -> Result<Address, ProtectorError> {
        e.storage()
            .instance()
            .get(&ProtectorKey::OracleGuard)
            .ok_or(ProtectorError::NotInitialized)
    }

    /// Atomically installs all 5 CallContract KyroosPolicy context rules onto an OpenZeppelin
    /// v0.8.0 Smart Account in one transaction (one user signature).
    pub fn activate_policy(
        e: Env,
        smart_account: Address,
        params: KyroosAccountParams,
    ) -> Result<u32, ProtectorError> {
        smart_account.require_auth();
        let self_addr = e.current_contract_address();
        if params.protector != self_addr {
            return Err(ProtectorError::UnsupportedAsset);
        }
        let policy_addr: Address = e
            .storage()
            .instance()
            .get(&ProtectorKey::PolicyContract)
            .ok_or(ProtectorError::NotInitialized)?;

        let val_params: Val = params.clone().into_val(&e);
        let mut policies: Map<Address, Val> = Map::new(&e);
        policies.set(policy_addr, val_params);
        let empty_signers: Vec<Signer> = Vec::new(&e);
        let sa = SmartAccountClient::new(&e, &smart_account);

        let targets = [
            (self_addr, String::from_str(&e, "kyroos_prot")),
            (params.blend_pool, String::from_str(&e, "kyroos_pool")),
            (params.swap_adapter, String::from_str(&e, "kyroos_swap")),
            (params.collateral_asset, String::from_str(&e, "kyroos_col")),
            (params.debt_asset, String::from_str(&e, "kyroos_debt")),
        ];
        let mut protector_rule_id = 0u32;
        for (idx, (target, label)) in targets.iter().enumerate() {
            let rule = sa.add_context_rule(
                &ContextRuleType::CallContract(target.clone()),
                label,
                &None,
                &empty_signers,
                &policies,
            );
            if idx == 0 {
                protector_rule_id = rule.id;
            }
        }
        let rule_key = ProtectorKey::AccountRule(smart_account);
        e.storage().persistent().set(&rule_key, &protector_rule_id);
        e.storage()
            .persistent()
            .extend_ttl(&rule_key, ACTION_TTL_THRESHOLD, ACTION_EXTEND_AMOUNT);
        Ok(protector_rule_id)
    }

    /// Spending room before sizing to the target. A stop reason prevents execution.
    /// Priority matches protect: pause, cooldown, guard, health, minimum, daily cap.
    pub fn rule_status(e: Env, smart_account: Address) -> Result<RuleStatus, ProtectorError> {
        let id = Self::get_protector_rule(e.clone(), smart_account.clone())
            .ok_or(ProtectorError::RuleNotBound)?;
        let policy: Address = e
            .storage()
            .instance()
            .get(&ProtectorKey::PolicyContract)
            .ok_or(ProtectorError::NotInitialized)?;
        let state = KyroosPolicyClient::new(&e, &policy).get_policy_state(&smart_account, &id);
        let p = state.params;
        let r = state.runtime;
        let now = e.ledger().sequence();
        let balance = TokenClient::new(&e, &p.debt_asset).balance(&smart_account);
        let available = balance.saturating_sub(p.min_usdc_balance).max(0);
        let used = if now.saturating_sub(r.window_start_ledger) >= DAY_IN_LEDGERS {
            0
        } else {
            r.daily_repaid
        };
        let remaining = p.daily_cap.saturating_sub(used).max(0);
        let room = available.min(p.max_repay_per_action).min(remaining);
        let status = |reason| {
            Ok(RuleStatus {
                spendable_7: room,
                reason,
            })
        };
        if !r.enabled || r.paused {
            return status(StopReason::Paused);
        }
        if r.last_action_ledger > 0 && now < r.last_action_ledger.saturating_add(p.cooldown_ledgers)
        {
            return status(StopReason::Cooldown);
        }
        let guard = Self::get_oracle_guard(e.clone())?;
        let oracle = DualOracleGuardClient::new(&e, &guard);
        let pool = BlendPoolClient::new(&e, &p.blend_pool);
        let positions = pool.get_positions(&smart_account);
        let mut divergent = false;
        // Never substitute a zero or pegged asset when validation fails.
        for asset in pool.get_reserve_list().iter() {
            let index = pool.get_reserve(&asset).config.index;
            if asset != p.collateral_asset
                && asset != p.debt_asset
                && positions.collateral.get(index).unwrap_or(0) == 0
                && positions.liabilities.get(index).unwrap_or(0) == 0
            {
                continue;
            }
            match oracle.try_validate_price(&Asset::Stellar(asset)) {
                Ok(Ok(_)) => (),
                Err(Ok(error)) if error == soroban_sdk::Error::from_contract_error(1105) => {
                    divergent = true
                }
                _ => return status(StopReason::PriceUnavailable),
            }
        }
        if divergent {
            return status(StopReason::Divergent);
        }
        let (health, ..) = evaluate_pool_hf(
            &e,
            &pool,
            &oracle,
            &smart_account,
            &p.collateral_asset,
            &p.debt_asset,
        );
        if health > p.trigger_hf_7 {
            return status(StopReason::Healthy);
        }
        if p.reserve_only && available == 0 {
            return status(StopReason::Minimum);
        }
        if remaining == 0 {
            return status(StopReason::DailyCap);
        }
        status(StopReason::Ready)
    }

    pub fn protect(
        e: Env,
        smart_account: Address,
        params: ProtectParams,
    ) -> Result<ProtectResult, ProtectorError> {
        smart_account.require_auth();

        // K-12: Require stored rule id bound to this smart_account
        let bound_rule_id: u32 = e
            .storage()
            .persistent()
            .get(&ProtectorKey::AccountRule(smart_account.clone()))
            .ok_or(ProtectorError::RuleNotBound)?;
        if bound_rule_id != params.context_rule_id {
            return Err(ProtectorError::RuleNotBound);
        }

        // Enforce keeper-provided swap_deadline on-chain because zero-signer CallContract auth
        // lets any permissionless submitter pick signature_expiration_ledger without user signing.
        let now_secs = e.ledger().timestamp();
        if params.swap_deadline < now_secs {
            return Err(ProtectorError::SwapDeadlineExpired);
        }
        if params.swap_deadline > now_secs.saturating_add(MAX_SWAP_DEADLINE_WINDOW_SECS) {
            return Err(ProtectorError::SwapDeadlineTooFar);
        }

        let action_key = ProtectorKey::UsedAction(smart_account.clone(), params.action_id.clone());
        if e.storage().persistent().has(&action_key) {
            return Err(ProtectorError::DuplicateActionId);
        }

        let policy_addr: Address = e
            .storage()
            .instance()
            .get(&ProtectorKey::PolicyContract)
            .ok_or(ProtectorError::NotInitialized)?;
        let oracle_addr: Address = e
            .storage()
            .instance()
            .get(&ProtectorKey::OracleGuard)
            .ok_or(ProtectorError::NotInitialized)?;

        let policy_client = KyroosPolicyClient::new(&e, &policy_addr);
        let state = policy_client.begin_execution(&smart_account, &params.context_rule_id);
        let cfg = state.params;

        let oracle_client = DualOracleGuardClient::new(&e, &oracle_addr);
        let pool_client = BlendPoolClient::new(&e, &cfg.blend_pool);
        let swap_client = SwapAdapterClient::new(&e, &cfg.swap_adapter);

        let (hf_before_7, positions, col_res, debt_res, col_price, debt_price) = evaluate_pool_hf(
            &e,
            &pool_client,
            &oracle_client,
            &smart_account,
            &cfg.collateral_asset,
            &cfg.debt_asset,
        );

        if hf_before_7 > cfg.trigger_hf_7 {
            policy_client.abort_execution(&smart_account, &params.context_rule_id);
            return Err(ProtectorError::HealthyPosition);
        }

        policy_client.set_execution_oracle_bounds(
            &smart_account,
            &params.context_rule_id,
            &col_price.p_min_14,
            &debt_price.p_max_14,
        );

        let col_bt = positions.collateral.get(col_res.config.index).unwrap_or(0);
        let debt_dt = positions
            .liabilities
            .get(debt_res.config.index)
            .unwrap_or(0);
        let mut col_u = underlying_collateral_floor(col_bt, col_res.data.b_rate).unwrap_or(0);
        let mut debt_u = underlying_debt_ceil(debt_dt, debt_res.data.d_rate).unwrap_or(0);

        let mut remaining_cap = cfg.max_repay_per_action;
        let mut stage1_repaid: i128 = 0;

        // Stage 1: Reserve-First USDC Repayment (Zero Swap, Zero Flash Loan)
        let usdc_token = TokenClient::new(&e, &cfg.debt_asset);
        let balance = usdc_token.balance(&smart_account);
        let reserve_usdc = if cfg.reserve_only {
            let surplus = balance.saturating_sub(cfg.min_usdc_balance);
            if surplus <= 0 {
                return Err(ProtectorError::MinimumBalance);
            }
            let used = if e
                .ledger()
                .sequence()
                .saturating_sub(state.runtime.window_start_ledger)
                >= DAY_IN_LEDGERS
            {
                0
            } else {
                state.runtime.daily_repaid
            };
            remaining_cap = remaining_cap.min(cfg.daily_cap.saturating_sub(used));
            if remaining_cap <= 0 {
                return Err(ProtectorError::DailyCapExhausted);
            }
            surplus
        } else {
            balance
        };
        if reserve_usdc > 0 && debt_u > 0 {
            let exact_needed_1 = compute_stage1_repay(
                col_u,
                col_price.p_min_14,
                col_res.config.c_factor as i128,
                debt_u,
                debt_price.p_max_14,
                debt_res.config.l_factor as i128,
                cfg.target_hf_7,
                reserve_usdc.min(remaining_cap),
            )
            .unwrap_or(0);
            let max_hint_1 = exact_needed_1
                .saturating_add(20_000_000)
                .min(reserve_usdc)
                .min(remaining_cap)
                .min(debt_u);
            let min_hint_1 = (exact_needed_1 / 2).min(max_hint_1);
            // A keeper hint must never change a signed reserve-only payment.
            let needed_1 = if !cfg.reserve_only
                && params.stage1_hint_7 > 0
                && params.stage1_hint_7 >= min_hint_1
                && params.stage1_hint_7 <= max_hint_1
            {
                params.stage1_hint_7
            } else {
                exact_needed_1
            };

            if needed_1 > 0 {
                let mut reqs = Vec::new(&e);
                reqs.push_back(Request {
                    address: cfg.debt_asset.clone(),
                    amount: needed_1,
                    request_type: RequestType::Repay as u32,
                });
                let new_pos =
                    pool_client.submit(&smart_account, &smart_account, &smart_account, &reqs);
                stage1_repaid = needed_1;
                remaining_cap = remaining_cap
                    .checked_sub(needed_1)
                    .ok_or(ProtectorError::ZeroAction)?;
                let new_dt = new_pos.liabilities.get(debt_res.config.index).unwrap_or(0);
                debt_u = underlying_debt_ceil(new_dt, debt_res.data.d_rate).unwrap_or(0);
            }
        }

        let mut stage2_swapped_col: i128 = 0;
        let mut stage2_repaid: i128 = 0;
        let mut partial = false;
        let mut refused = false;

        // Stage 2: Mode B Iterative Withdraw-Swap-Repay (Survives Blend Status 3 "On Ice")
        let max_rounds = if params.max_rounds == 0 {
            5
        } else {
            params.max_rounds.min(8)
        };
        let mut curr_hf = compute_health_factor_7(
            col_u,
            col_price.p_min_14,
            col_res.config.c_factor as i128,
            debt_u,
            debt_price.p_max_14,
            debt_res.config.l_factor as i128,
        )
        .unwrap_or(0);

        // Option A pre-check: if estimated Stage 2 swap cost exceeds cap before withdrawing collateral,
        // emit persistent ProtectionRefused without touching Blend collateral.
        if !cfg.reserve_only
            && curr_hf.saturating_add(1) < cfg.target_hf_7
            && params.est_cost_bps > cfg.max_cost_bps
            && remaining_cap > 0
            && col_u > 0
        {
            refused = true;
            ProtectionRefused {
                smart_account: smart_account.clone(),
                action_id: params.action_id.clone(),
                hf_before_7,
                reason_code: ProtectorError::ThinPoolRefusal as u32,
            }
            .publish(&e);
            if stage1_repaid > 0 {
                partial = true;
            }
        }

        let mut round = 0u32;
        // Permit 1-unit (1e-7) HF rounding tolerance from Blend's floor d_token burn.
        while !cfg.reserve_only
            && !refused
            && curr_hf.saturating_add(1) < cfg.target_hf_7
            && round < max_rounds
            && remaining_cap > 0
            && col_u > 0
        {
            round += 1;
            let Some((target_sell_col, _, _)) = compute_stage2_swap(
                col_u,
                col_price.p_min_14,
                col_res.config.c_factor as i128,
                debt_u,
                debt_price.p_max_14,
                debt_res.config.l_factor as i128,
                cfg.target_hf_7,
                params.est_cost_bps,
                cfg.max_cost_bps,
            ) else {
                break;
            };
            if target_sell_col <= 0 {
                break;
            }

            // Cap single-round withdrawal to preserve interim HF >= INTERIM_FLOOR_HF_7 (1.01)
            // Safe headroom = (col_eff - INTERIM_FLOOR_HF_7 * debt_eff) / (c_factor * l_factor)
            // If curr_hf <= INTERIM_FLOOR_HF_7, allow small chunk (10% of col_u) within Blend tolerances.
            let round_sell = target_sell_col.min(col_u);
            let max_col_for_cap =
                mul_div_floor(remaining_cap, debt_price.p_max_14, col_price.p_min_14)
                    .unwrap_or(round_sell);
            let mut bounded_sell = round_sell.min(max_col_for_cap.max(1));

            if curr_hf > INTERIM_FLOOR_HF_7 {
                // Keep post-withdraw interim HF >= 1.01 before swap+repay completes
                let max_withdraw_safe = mul_div_floor(col_u, curr_hf - INTERIM_FLOOR_HF_7, curr_hf)
                    .unwrap_or(bounded_sell);
                if max_withdraw_safe > 0 && bounded_sell > max_withdraw_safe {
                    bounded_sell = max_withdraw_safe;
                }
            }
            if round == 1 && params.stage2_sell_hint_7 > 0 {
                let min_sell = bounded_sell / 2;
                let max_sell = (bounded_sell.saturating_mul(105) / 100).min(col_u);
                if params.stage2_sell_hint_7 >= min_sell && params.stage2_sell_hint_7 <= max_sell {
                    bounded_sell = params.stage2_sell_hint_7;
                }
            }

            let price_num = col_price
                .p_min_14
                .checked_mul(BPS_DENOM - cfg.max_cost_bps)
                .ok_or(ProtectorError::SlippageExceeded)?;
            let price_den = debt_price
                .p_max_14
                .checked_mul(BPS_DENOM)
                .ok_or(ProtectorError::SlippageExceeded)?;
            let min_out = mul_div_floor(bounded_sell, price_num, price_den).unwrap_or(0);

            let mut w_reqs = Vec::new(&e);
            w_reqs.push_back(Request {
                address: cfg.collateral_asset.clone(),
                amount: bounded_sell,
                request_type: RequestType::WithdrawCollateral as u32,
            });
            let _after_w =
                pool_client.submit(&smart_account, &smart_account, &smart_account, &w_reqs);

            let swap_res = swap_client.try_swap_exact_in(
                &smart_account,
                &cfg.collateral_asset,
                &cfg.debt_asset,
                &bounded_sell,
                &min_out,
                &params.swap_deadline,
            );

            let swapped_out = match swap_res {
                Ok(Ok(out)) => out,
                _ => {
                    // K-02 Option B rollback: immediately re-supply the withdrawn collateral to Blend
                    // so collateral & debt balances never remain exposed when a swap fails.
                    let mut rollback_reqs = Vec::new(&e);
                    rollback_reqs.push_back(Request {
                        address: cfg.collateral_asset.clone(),
                        amount: bounded_sell,
                        request_type: RequestType::SupplyCollateral as u32,
                    });
                    let _ = pool_client.submit(
                        &smart_account,
                        &smart_account,
                        &smart_account,
                        &rollback_reqs,
                    );

                    refused = true;
                    ProtectionRefused {
                        smart_account: smart_account.clone(),
                        action_id: params.action_id.clone(),
                        hf_before_7,
                        reason_code: ProtectorError::ThinPoolRefusal as u32,
                    }
                    .publish(&e);
                    if stage1_repaid > 0 || stage2_repaid > 0 {
                        partial = true;
                    }
                    break;
                }
            };

            let repay_amt = swapped_out.min(remaining_cap).min(debt_u);
            if repay_amt > 0 {
                let mut r_reqs = Vec::new(&e);
                r_reqs.push_back(Request {
                    address: cfg.debt_asset.clone(),
                    amount: repay_amt,
                    request_type: RequestType::Repay as u32,
                });
                let after_r =
                    pool_client.submit(&smart_account, &smart_account, &smart_account, &r_reqs);
                stage2_swapped_col = stage2_swapped_col
                    .checked_add(bounded_sell)
                    .ok_or(ProtectorError::ZeroAction)?;
                stage2_repaid = stage2_repaid
                    .checked_add(repay_amt)
                    .ok_or(ProtectorError::ZeroAction)?;
                remaining_cap = remaining_cap
                    .checked_sub(repay_amt)
                    .ok_or(ProtectorError::ZeroAction)?;

                let new_bt = after_r.collateral.get(col_res.config.index).unwrap_or(0);
                let new_dt = after_r.liabilities.get(debt_res.config.index).unwrap_or(0);
                col_u = underlying_collateral_floor(new_bt, col_res.data.b_rate).unwrap_or(0);
                debt_u = underlying_debt_ceil(new_dt, debt_res.data.d_rate).unwrap_or(0);
            } else {
                break;
            }

            curr_hf = compute_health_factor_7(
                col_u,
                col_price.p_min_14,
                col_res.config.c_factor as i128,
                debt_u,
                debt_price.p_max_14,
                debt_res.config.l_factor as i128,
            )
            .unwrap_or(0);
        }

        let total_repaid = stage1_repaid
            .checked_add(stage2_repaid)
            .ok_or(ProtectorError::ZeroAction)?;
        if total_repaid <= 0 {
            policy_client.abort_execution(&smart_account, &params.context_rule_id);
            if refused {
                let rule_key = ProtectorKey::AccountRule(smart_account.clone());
                e.storage().persistent().extend_ttl(
                    &rule_key,
                    ACTION_TTL_THRESHOLD,
                    ACTION_EXTEND_AMOUNT,
                );
                e.storage().persistent().set(&action_key, &true);
                e.storage().persistent().extend_ttl(
                    &action_key,
                    ACTION_TTL_THRESHOLD,
                    ACTION_EXTEND_AMOUNT,
                );
                return Ok(ProtectResult {
                    hf_before_7,
                    hf_after_7: hf_before_7,
                    stage1_repaid: 0,
                    stage2_swapped_col: 0,
                    stage2_repaid: 0,
                    partial: false,
                    refused: true,
                });
            }
            return Err(ProtectorError::ZeroAction);
        }

        let (hf_after_7, _, _, _, _, _) = evaluate_pool_hf(
            &e,
            &pool_client,
            &oracle_client,
            &smart_account,
            &cfg.collateral_asset,
            &cfg.debt_asset,
        );
        if cfg.reserve_only {
            if usdc_token.balance(&smart_account) < cfg.min_usdc_balance {
                return Err(ProtectorError::MinimumBalance);
            }
            partial = hf_after_7.saturating_add(1) < cfg.target_hf_7;
        }
        if hf_after_7 <= hf_before_7 {
            policy_client.abort_execution(&smart_account, &params.context_rule_id);
            return Err(ProtectorError::HealthNotImproved);
        }

        let rule_key = ProtectorKey::AccountRule(smart_account.clone());
        e.storage()
            .persistent()
            .extend_ttl(&rule_key, ACTION_TTL_THRESHOLD, ACTION_EXTEND_AMOUNT);
        e.storage().persistent().set(&action_key, &true);
        e.storage().persistent().extend_ttl(
            &action_key,
            ACTION_TTL_THRESHOLD,
            ACTION_EXTEND_AMOUNT,
        );

        policy_client.commit_execution(&smart_account, &params.context_rule_id, &total_repaid);

        ProtectionExecuted {
            smart_account,
            action_id: params.action_id,
            hf_before_7,
            hf_after_7,
            stage1_repaid,
            stage2_swapped_col,
            stage2_repaid,
            partial,
        }
        .publish(&e);

        Ok(ProtectResult {
            hf_before_7,
            hf_after_7,
            stage1_repaid,
            stage2_swapped_col,
            stage2_repaid,
            partial,
            refused,
        })
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use kyroos_common::{
        blend::{ReserveConfig, ReserveData},
        math::SCALAR_12,
    };
    use soroban_sdk::{
        auth::{Context as AuthContext, CustomAccountInterface},
        crypto::Hash,
        testutils::Address as _,
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        Map, TryFromVal,
    };

    #[contract]
    pub struct TestAuthAccount;

    #[contractimpl]
    impl CustomAccountInterface for TestAuthAccount {
        type Signature = ();
        type Error = ProtectorError;

        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<AuthContext>,
        ) -> Result<(), ProtectorError> {
            Ok(())
        }
    }

    fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        ScVal::try_from_val(e, &v.into_val(e)).unwrap()
    }

    fn set_protect_auth(e: &Env, sa: &Address, prot_addr: &Address, p: &ProtectParams, nonce: i64) {
        let entry = SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: sa.into(),
                nonce,
                signature_expiration_ledger: 2_000,
                signature: to_scval(e, ()),
            }),
            root_invocation: SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                    contract_address: prot_addr.into(),
                    function_name: "protect".try_into().unwrap(),
                    args: std::vec![to_scval(e, sa.clone()), to_scval(e, p.clone())]
                        .try_into()
                        .unwrap_or_else(|_| VecM::default()),
                }),
                sub_invocations: VecM::default(),
            },
        };
        e.set_auths(&[entry]);
    }

    #[contracttype]
    enum StubProtKey {
        Reserves,
        Positions(Address),
        OraclePrice,
        DuplicateRule,
        RuleBound,
    }

    #[contract]
    pub struct StubPool9Reserves;

    #[contractimpl]
    impl StubPool9Reserves {
        pub fn seed(e: Env, reserves: Vec<Address>, pos: Positions, sa: Address) {
            e.storage()
                .instance()
                .set(&StubProtKey::Reserves, &reserves);
            e.storage()
                .persistent()
                .set(&StubProtKey::Positions(sa), &pos);
        }

        pub fn get_reserve_list(e: Env) -> Vec<Address> {
            e.storage()
                .instance()
                .get(&StubProtKey::Reserves)
                .unwrap_or_else(|| Vec::new(&e))
        }

        pub fn get_positions(e: Env, sa: Address) -> Positions {
            e.storage()
                .persistent()
                .get(&StubProtKey::Positions(sa))
                .unwrap_or(Positions {
                    collateral: Map::new(&e),
                    liabilities: Map::new(&e),
                    supply: Map::new(&e),
                })
        }

        pub fn get_reserve(e: Env, asset: Address) -> Reserve {
            let list = Self::get_reserve_list(e.clone());
            let mut idx = 0u32;
            for (i, a) in list.iter().enumerate() {
                if a == asset {
                    idx = i as u32;
                    break;
                }
            }
            Reserve {
                asset,
                config: ReserveConfig {
                    c_factor: 7_500_000,
                    decimals: 7,
                    enabled: true,
                    index: idx,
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
                    d_rate: SCALAR_12,
                    d_supply: 0,
                    ir_mod: 0,
                    last_time: 0,
                },
                scalar: 10_000_000,
            }
        }
    }

    #[contract]
    pub struct StubOracle;

    #[contractimpl]
    impl StubOracle {
        pub fn validate_price(e: Env, _asset: Asset) -> ValidatedPrice {
            let now = e.ledger().timestamp();
            ValidatedPrice {
                p_ref_14: 10_000_000_000_000,
                p_sec_14: 10_000_000_000_000,
                p_min_14: 10_000_000_000_000,
                p_max_14: 10_000_000_000_000,
                ts_ref: now,
                ts_sec: now,
            }
        }
    }

    #[contract]
    pub struct StubPolicy;

    #[contractimpl]
    impl StubPolicy {
        pub fn begin_execution(
            e: Env,
            _smart_account: Address,
            _context_rule_id: u32,
        ) -> PolicyState {
            let dummy = e.current_contract_address();
            let list: Vec<Address> = e
                .storage()
                .instance()
                .get(&StubProtKey::Reserves)
                .unwrap_or_else(|| Vec::new(&e));
            let pool = list.get(0).unwrap_or_else(|| dummy.clone());
            let col = list.get(1).unwrap_or_else(|| dummy.clone());
            let debt = list.get(2).unwrap_or_else(|| dummy.clone());
            PolicyState {
                params: KyroosAccountParams {
                    protector: dummy.clone(),
                    blend_pool: pool,
                    swap_adapter: dummy,
                    collateral_asset: col,
                    debt_asset: debt,
                    trigger_hf_7: 11_500_000,
                    target_hf_7: 13_000_000,
                    max_cost_bps: 200,
                    max_repay_per_action: 50_000_000_000,
                    daily_cap: 100_000_000_000,
                    min_usdc_balance: 0,
                    reserve_only: false,
                    cooldown_ledgers: 12,
                },
                runtime: PolicyRuntime {
                    enabled: true,
                    paused: false,
                    last_action_ledger: 0,
                    window_start_ledger: 100,
                    daily_repaid: 0,
                },
            }
        }

        pub fn configure_targets(e: Env, pool: Address, col: Address, debt: Address) {
            e.storage().instance().set(
                &StubProtKey::Reserves,
                &Vec::from_array(&e, [pool, col, debt]),
            );
        }
    }

    #[test]
    fn k12_wrong_or_unbound_rule_id_rejected() {
        let e = Env::default();
        let sa = e.register(TestAuthAccount, ());
        let policy = Address::generate(&e);
        let oracle = Address::generate(&e);
        let prot_addr = e.register(KyroosProtector, (policy, oracle));

        let p = ProtectParams {
            action_id: BytesN::from_array(&e, &[1u8; 32]),
            context_rule_id: 0,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        };
        let client = KyroosProtectorClient::new(&e, &prot_addr);

        // Negative auth check: missing auth must fail before contract error
        e.set_auths(&[]);
        assert!(client.try_protect(&sa, &p).is_err());

        // 1. Unbound account cannot execute protect()
        set_protect_auth(&e, &sa, &prot_addr, &p, 1);
        assert_eq!(
            client.try_protect(&sa, &p),
            Err(Ok(ProtectorError::RuleNotBound))
        );

        // 2. Bind rule id 4 and confirm wrong rule_id (0) rejected with RuleNotBound
        e.as_contract(&prot_addr, || {
            e.storage()
                .persistent()
                .set(&ProtectorKey::AccountRule(sa.clone()), &4u32);
        });
        assert_eq!(client.get_protector_rule(&sa), Some(4u32));
        set_protect_auth(&e, &sa, &prot_addr, &p, 2);
        assert_eq!(
            client.try_protect(&sa, &p),
            Err(Ok(ProtectorError::RuleNotBound))
        );
    }

    #[test]
    fn protector_rejects_duplicate_action_id() {
        let e = Env::default();
        let sa = e.register(TestAuthAccount, ());
        let policy = Address::generate(&e);
        let oracle = Address::generate(&e);
        let prot_addr = e.register(KyroosProtector, (policy, oracle));

        e.as_contract(&prot_addr, || {
            e.storage()
                .persistent()
                .set(&ProtectorKey::AccountRule(sa.clone()), &4u32);
            e.storage().persistent().set(
                &ProtectorKey::UsedAction(sa.clone(), BytesN::from_array(&e, &[1u8; 32])),
                &true,
            );
        });

        let p = ProtectParams {
            action_id: BytesN::from_array(&e, &[1u8; 32]),
            context_rule_id: 4,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        };
        let client = KyroosProtectorClient::new(&e, &prot_addr);

        e.set_auths(&[]);
        assert!(client.try_protect(&sa, &p).is_err());

        set_protect_auth(&e, &sa, &prot_addr, &p, 1);
        assert_eq!(
            client.try_protect(&sa, &p),
            Err(Ok(ProtectorError::DuplicateActionId))
        );
    }

    #[test]
    fn k07_more_than_8_positions_returns_unsupported_asset() {
        let e = Env::default();
        let sa = e.register(TestAuthAccount, ());
        let pool_addr = e.register(StubPool9Reserves, ());
        let oracle_addr = e.register(StubOracle, ());
        let policy_addr = e.register(StubPolicy, ());
        let prot_addr = e.register(KyroosProtector, (policy_addr.clone(), oracle_addr));

        let mut reserves = Vec::new(&e);
        let mut col_map = Map::new(&e);
        for i in 0..9u32 {
            let asset = Address::generate(&e);
            reserves.push_back(asset);
            col_map.set(i, 1_000_000_000i128);
        }
        let debt_asset = reserves.get_unchecked(8);
        let mut liab_map = Map::new(&e);
        liab_map.set(8u32, 500_000_000i128);

        StubPool9ReservesClient::new(&e, &pool_addr).seed(
            &reserves,
            &Positions {
                collateral: col_map,
                liabilities: liab_map,
                supply: Map::new(&e),
            },
            &sa,
        );
        StubPolicyClient::new(&e, &policy_addr).configure_targets(
            &pool_addr,
            &reserves.get_unchecked(0),
            &debt_asset,
        );
        e.as_contract(&prot_addr, || {
            e.storage()
                .persistent()
                .set(&ProtectorKey::AccountRule(sa.clone()), &0u32);
        });

        let p = ProtectParams {
            action_id: BytesN::from_array(&e, &[9u8; 32]),
            context_rule_id: 0,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: e.ledger().timestamp() + 300,
        };
        set_protect_auth(&e, &sa, &prot_addr, &p, 1);
        let res = KyroosProtectorClient::new(&e, &prot_addr).try_protect(&sa, &p);
        assert_eq!(res, Err(Ok(ProtectorError::UnsupportedAsset)));
    }

    #[test]
    fn protect_enforces_swap_deadline_expired_too_far_and_valid() {
        use soroban_sdk::testutils::Ledger as _;

        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = 1000;
            l.timestamp = 1_750_000_000;
        });
        let sa = e.register(TestAuthAccount, ());
        let policy = Address::generate(&e);
        let oracle = Address::generate(&e);
        let prot_addr = e.register(KyroosProtector, (policy, oracle));
        e.as_contract(&prot_addr, || {
            e.storage()
                .persistent()
                .set(&ProtectorKey::AccountRule(sa.clone()), &4u32);
        });
        let client = KyroosProtectorClient::new(&e, &prot_addr);

        // 1. Expired deadline (< now) -> SwapDeadlineExpired (#1210)
        let expired = ProtectParams {
            action_id: BytesN::from_array(&e, &[11u8; 32]),
            context_rule_id: 4,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: 1_749_999_999,
        };
        set_protect_auth(&e, &sa, &prot_addr, &expired, 1);
        assert_eq!(
            client.try_protect(&sa, &expired),
            Err(Ok(ProtectorError::SwapDeadlineExpired))
        );

        // 2. Too far ahead (> now + 600s) -> SwapDeadlineTooFar (#1211)
        let too_far = ProtectParams {
            action_id: BytesN::from_array(&e, &[12u8; 32]),
            context_rule_id: 4,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: 1_750_000_601,
        };
        set_protect_auth(&e, &sa, &prot_addr, &too_far, 2);
        assert_eq!(
            client.try_protect(&sa, &too_far),
            Err(Ok(ProtectorError::SwapDeadlineTooFar))
        );

        // 3. Valid deadline (now + 300s) clears deadline guard cleanly (reaches UsedAction check)
        e.as_contract(&prot_addr, || {
            e.storage().persistent().set(
                &ProtectorKey::UsedAction(sa.clone(), BytesN::from_array(&e, &[13u8; 32])),
                &true,
            );
        });
        let valid = ProtectParams {
            action_id: BytesN::from_array(&e, &[13u8; 32]),
            context_rule_id: 4,
            max_rounds: 3,
            est_cost_bps: 50,
            stage1_hint_7: 0,
            stage2_sell_hint_7: 0,
            swap_deadline: 1_750_000_300,
        };
        set_protect_auth(&e, &sa, &prot_addr, &valid, 3);
        assert_eq!(
            client.try_protect(&sa, &valid),
            Err(Ok(ProtectorError::DuplicateActionId))
        );
    }
}
