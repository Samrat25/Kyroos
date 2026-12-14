#![no_std]

use kyroos_common::{
    blend::{Request, RequestType},
    math::{mul_div_floor, BPS_DENOM, SCALAR_7},
    sep40::Asset,
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, Address, Env, Symbol, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

const DAY_IN_LEDGERS: u32 = 17280;
pub const POLICY_EXTEND_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;
pub const POLICY_TTL_THRESHOLD: u32 = POLICY_EXTEND_AMOUNT - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum KyroosPolicyError {
    NotInstalled = 1001,
    Paused = 1002,
    CooldownActive = 1003,
    DailyCapExceeded = 1004,
    InvalidConfig = 1005,
    UnauthorizedDestination = 1006,
    HealthNotImproved = 1007,
    AlreadyInstalled = 1008,
    UnauthorizedCaller = 1009,
    ExecutionNotActive = 1010,
}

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
pub struct ExecutionBudget {
    pub ledger: u32,
    pub remaining_debt_cap: i128,
    pub max_col_cap: i128,
    pub col_p_min_14: i128,
    pub debt_p_max_14: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum PolicyStorageKey {
    OracleGuard,
    RuleParams(Address, u32),
    Runtime(Address),
    ActiveExecution(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub trigger_hf_7: i128,
    pub target_hf_7: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyActionCommitted {
    #[topic]
    pub smart_account: Address,
    pub ledger: u32,
    pub repaid_amount: i128,
    pub daily_repaid: i128,
}

fn validate_params(e: &Env, p: &KyroosAccountParams) {
    if p.trigger_hf_7 <= SCALAR_7
        || p.target_hf_7 <= p.trigger_hf_7
        || p.max_cost_bps <= 0
        || p.max_cost_bps >= BPS_DENOM
        || p.max_repay_per_action <= 0
        || p.daily_cap < p.max_repay_per_action
        || p.cooldown_ledgers == 0
    {
        panic_with_error!(e, KyroosPolicyError::InvalidConfig);
    }
}

fn load_params(e: &Env, smart_account: &Address, context_rule_id: u32) -> KyroosAccountParams {
    let key = PolicyStorageKey::RuleParams(smart_account.clone(), context_rule_id);
    e.storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::NotInstalled))
}

fn load_runtime(e: &Env, smart_account: &Address) -> PolicyRuntime {
    let key = PolicyStorageKey::Runtime(smart_account.clone());
    e.storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::NotInstalled))
}

fn save_runtime(e: &Env, smart_account: &Address, runtime: &PolicyRuntime) {
    let key = PolicyStorageKey::Runtime(smart_account.clone());
    e.storage().persistent().set(&key, runtime);
    e.storage()
        .persistent()
        .extend_ttl(&key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyOraclePrice {
    pub p_ref_14: i128,
    pub p_sec_14: i128,
    pub p_min_14: i128,
    pub p_max_14: i128,
    pub ts_ref: u64,
    pub ts_sec: u64,
}

#[contractclient(name = "OracleGuardViewClient")]
pub trait OracleGuardViewInterface {
    fn validate_price(e: &Env, asset: Asset) -> PolicyOraclePrice;
}

#[contract]
pub struct KyroosPolicy;

#[contractimpl]
impl Policy for KyroosPolicy {
    type AccountParams = KyroosAccountParams;

    fn enforce(
        e: &Env,
        context: Context,
        _authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();

        let params = load_params(e, &smart_account, context_rule.id);
        let runtime = load_runtime(e, &smart_account);
        if !runtime.enabled || runtime.paused {
            panic_with_error!(e, KyroosPolicyError::Paused);
        }

        let current_ledger = e.ledger().sequence();
        if runtime.last_action_ledger > 0
            && current_ledger
                < runtime
                    .last_action_ledger
                    .saturating_add(params.cooldown_ledgers)
        {
            panic_with_error!(e, KyroosPolicyError::CooldownActive);
        }

        let Context::Contract(ContractContext {
            contract,
            fn_name,
            args,
        }) = context
        else {
            panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
        };

        if context_rule.context_type != ContextRuleType::CallContract(contract.clone()) {
            panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
        }

        if contract == params.protector && fn_name == symbol_short!("protect") {
            let daily_repaid_eff =
                if current_ledger.saturating_sub(runtime.window_start_ledger) >= DAY_IN_LEDGERS {
                    0
                } else {
                    runtime.daily_repaid
                };
            let remaining_daily = params.daily_cap.saturating_sub(daily_repaid_eff);
            let remaining_debt_cap = params.max_repay_per_action.min(remaining_daily).max(0);
            let mut budget = ExecutionBudget {
                ledger: current_ledger,
                remaining_debt_cap,
                max_col_cap: 0,
                col_p_min_14: 0,
                debt_p_max_14: 0,
            };
            if let Some(oracle_addr) = e
                .storage()
                .instance()
                .get::<PolicyStorageKey, Address>(&PolicyStorageKey::OracleGuard)
            {
                let oracle_client = OracleGuardViewClient::new(e, &oracle_addr);
                if let (Ok(Ok(cp)), Ok(Ok(dp))) = (
                    oracle_client
                        .try_validate_price(&Asset::Stellar(params.collateral_asset.clone())),
                    oracle_client.try_validate_price(&Asset::Stellar(params.debt_asset.clone())),
                ) {
                    if cp.p_min_14 > 0 && dp.p_max_14 > 0 {
                        budget.col_p_min_14 = cp.p_min_14;
                        budget.debt_p_max_14 = dp.p_max_14;
                        budget.max_col_cap =
                            mul_div_floor(remaining_debt_cap, dp.p_max_14, cp.p_min_14)
                                .unwrap_or(0)
                                .saturating_add(1);
                    }
                }
            }
            let active_key = PolicyStorageKey::ActiveExecution(smart_account);
            e.storage().temporary().set(&active_key, &budget);
            return;
        }

        // K-01: Every sub-call under CallContract policy MUST execute inside an active protector session
        let active_key = PolicyStorageKey::ActiveExecution(smart_account.clone());
        let budget: ExecutionBudget = e
            .storage()
            .temporary()
            .get(&active_key)
            .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::ExecutionNotActive));
        if budget.ledger != current_ledger {
            panic_with_error!(e, KyroosPolicyError::ExecutionNotActive);
        }

        if contract == params.blend_pool && fn_name == symbol_short!("submit") {
            if args.len() < 4 {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            let from = Address::try_from_val(e, &args.get_unchecked(0)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let spender = Address::try_from_val(e, &args.get_unchecked(1)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let to = Address::try_from_val(e, &args.get_unchecked(2)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let requests =
                Vec::<Request>::try_from_val(e, &args.get_unchecked(3)).unwrap_or_else(|_| {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
                });

            if from != smart_account || spender != smart_account || to != smart_account {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            for req in requests.iter() {
                if req.amount <= 0 {
                    panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                }
                if req.request_type == RequestType::Repay as u32 {
                    if req.address != params.debt_asset || req.amount > budget.remaining_debt_cap {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                } else if req.request_type == RequestType::WithdrawCollateral as u32
                    || req.request_type == RequestType::SupplyCollateral as u32
                {
                    if req.address != params.collateral_asset || req.amount > budget.max_col_cap {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                } else {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                }
            }
            return;
        }

        if contract == params.swap_adapter {
            if fn_name != Symbol::new(e, "swap_exact_in") || args.len() < 6 {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            let user = Address::try_from_val(e, &args.get_unchecked(0)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let token_in = Address::try_from_val(e, &args.get_unchecked(1)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let token_out = Address::try_from_val(e, &args.get_unchecked(2)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let amount_in = i128::try_from_val(e, &args.get_unchecked(3))
                .unwrap_or_else(|_| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
            let min_out = i128::try_from_val(e, &args.get_unchecked(4))
                .unwrap_or_else(|_| panic_with_error!(e, KyroosPolicyError::InvalidConfig));

            if user != smart_account
                || amount_in <= 0
                || budget.col_p_min_14 <= 0
                || budget.debt_p_max_14 <= 0
            {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }

            let oracle_floor =
                if token_in == params.collateral_asset && token_out == params.debt_asset {
                    if amount_in > budget.max_col_cap {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                    let price_num = budget
                        .col_p_min_14
                        .checked_mul(BPS_DENOM - params.max_cost_bps)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    let price_den = budget
                        .debt_p_max_14
                        .checked_mul(BPS_DENOM)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    mul_div_floor(amount_in, price_num, price_den).unwrap_or(0)
                } else if token_in == params.debt_asset && token_out == params.collateral_asset {
                    if amount_in > budget.remaining_debt_cap {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                    let price_num = budget
                        .debt_p_max_14
                        .checked_mul(BPS_DENOM - params.max_cost_bps)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    let price_den = budget
                        .col_p_min_14
                        .checked_mul(BPS_DENOM)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    mul_div_floor(amount_in, price_num, price_den).unwrap_or(0)
                } else {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                };

            if min_out < oracle_floor {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            return;
        }

        if (contract == params.collateral_asset || contract == params.debt_asset)
            && fn_name == symbol_short!("transfer")
        {
            if args.len() < 3 {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            let from = Address::try_from_val(e, &args.get_unchecked(0)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let to = Address::try_from_val(e, &args.get_unchecked(1)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            let amount = i128::try_from_val(e, &args.get_unchecked(2))
                .unwrap_or_else(|_| panic_with_error!(e, KyroosPolicyError::InvalidConfig));

            if from != smart_account || amount <= 0 {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            if to != params.blend_pool && to != params.swap_adapter {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            let cap = if contract == params.debt_asset {
                budget.remaining_debt_cap
            } else {
                budget.max_col_cap
            };
            if amount > cap {
                panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
            }
            return;
        }

        panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
    }

    fn install(
        e: &Env,
        install_params: Self::AccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        validate_params(e, &install_params);

        let key = PolicyStorageKey::RuleParams(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, KyroosPolicyError::AlreadyInstalled);
        }
        e.storage().persistent().set(&key, &install_params);
        e.storage()
            .persistent()
            .extend_ttl(&key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);

        let runtime_key = PolicyStorageKey::Runtime(smart_account.clone());
        if !e.storage().persistent().has(&runtime_key) {
            let runtime = PolicyRuntime {
                enabled: true,
                paused: false,
                last_action_ledger: 0,
                window_start_ledger: e.ledger().sequence(),
                daily_repaid: 0,
            };
            save_runtime(e, &smart_account, &runtime);
        }

        PolicyInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            trigger_hf_7: install_params.trigger_hf_7,
            target_hf_7: install_params.target_hf_7,
        }
        .publish(e);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = PolicyStorageKey::RuleParams(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, KyroosPolicyError::NotInstalled);
        }
        e.storage().persistent().remove(&key);
        PolicyUninstalled {
            smart_account,
            context_rule_id: context_rule.id,
        }
        .publish(e);
    }
}

#[contractimpl]
impl KyroosPolicy {
    pub fn __constructor(e: Env, oracle_guard: Address) {
        e.storage()
            .instance()
            .set(&PolicyStorageKey::OracleGuard, &oracle_guard);
    }

    pub fn get_policy_state(e: Env, smart_account: Address, context_rule_id: u32) -> PolicyState {
        PolicyState {
            params: load_params(&e, &smart_account, context_rule_id),
            runtime: load_runtime(&e, &smart_account),
        }
    }

    pub fn set_paused(e: Env, smart_account: Address, paused: bool) {
        smart_account.require_auth();
        let mut runtime = load_runtime(&e, &smart_account);
        runtime.paused = paused;
        save_runtime(&e, &smart_account, &runtime);
    }

    pub fn update_params(
        e: Env,
        smart_account: Address,
        context_rule_id: u32,
        new_params: KyroosAccountParams,
    ) {
        smart_account.require_auth();
        validate_params(&e, &new_params);
        let key = PolicyStorageKey::RuleParams(smart_account.clone(), context_rule_id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(&e, KyroosPolicyError::NotInstalled);
        }
        e.storage().persistent().set(&key, &new_params);
        e.storage()
            .persistent()
            .extend_ttl(&key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);
    }

    pub fn begin_execution(e: Env, smart_account: Address, context_rule_id: u32) -> PolicyState {
        let params = load_params(&e, &smart_account, context_rule_id);
        params.protector.require_auth();
        let runtime = load_runtime(&e, &smart_account);
        if !runtime.enabled || runtime.paused {
            panic_with_error!(&e, KyroosPolicyError::Paused);
        }
        let current_ledger = e.ledger().sequence();
        if runtime.last_action_ledger > 0
            && current_ledger
                < runtime
                    .last_action_ledger
                    .saturating_add(params.cooldown_ledgers)
        {
            panic_with_error!(&e, KyroosPolicyError::CooldownActive);
        }
        let daily_repaid_eff =
            if current_ledger.saturating_sub(runtime.window_start_ledger) >= DAY_IN_LEDGERS {
                0
            } else {
                runtime.daily_repaid
            };
        let remaining_daily = params.daily_cap.saturating_sub(daily_repaid_eff);
        let remaining_debt_cap = params.max_repay_per_action.min(remaining_daily).max(0);
        let budget = ExecutionBudget {
            ledger: current_ledger,
            remaining_debt_cap,
            max_col_cap: 0,
            col_p_min_14: 0,
            debt_p_max_14: 0,
        };
        let active_key = PolicyStorageKey::ActiveExecution(smart_account);
        e.storage().temporary().set(&active_key, &budget);
        PolicyState { params, runtime }
    }

    pub fn set_execution_oracle_bounds(
        e: Env,
        smart_account: Address,
        context_rule_id: u32,
        col_p_min_14: i128,
        debt_p_max_14: i128,
    ) {
        let params = load_params(&e, &smart_account, context_rule_id);
        params.protector.require_auth();
        if col_p_min_14 <= 0 || debt_p_max_14 <= 0 {
            panic_with_error!(&e, KyroosPolicyError::InvalidConfig);
        }
        let active_key = PolicyStorageKey::ActiveExecution(smart_account);
        let mut budget: ExecutionBudget = e
            .storage()
            .temporary()
            .get(&active_key)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::ExecutionNotActive));
        let max_col_cap = mul_div_floor(budget.remaining_debt_cap, debt_p_max_14, col_p_min_14)
            .unwrap_or(0)
            .saturating_add(1);
        budget.max_col_cap = max_col_cap;
        budget.col_p_min_14 = col_p_min_14;
        budget.debt_p_max_14 = debt_p_max_14;
        e.storage().temporary().set(&active_key, &budget);
    }

    pub fn abort_execution(e: Env, smart_account: Address, context_rule_id: u32) {
        let params = load_params(&e, &smart_account, context_rule_id);
        params.protector.require_auth();
        let active_key = PolicyStorageKey::ActiveExecution(smart_account);
        e.storage().temporary().remove(&active_key);
    }

    pub fn commit_execution(
        e: Env,
        smart_account: Address,
        context_rule_id: u32,
        repaid_amount: i128,
    ) {
        let params = load_params(&e, &smart_account, context_rule_id);
        params.protector.require_auth();

        let active_key = PolicyStorageKey::ActiveExecution(smart_account.clone());
        e.storage().temporary().remove(&active_key);

        if repaid_amount <= 0 || repaid_amount > params.max_repay_per_action {
            panic_with_error!(&e, KyroosPolicyError::DailyCapExceeded);
        }

        let mut runtime = load_runtime(&e, &smart_account);
        let current_ledger = e.ledger().sequence();
        if current_ledger.saturating_sub(runtime.window_start_ledger) >= DAY_IN_LEDGERS {
            runtime.window_start_ledger = current_ledger;
            runtime.daily_repaid = 0;
        }
        let new_daily = runtime
            .daily_repaid
            .checked_add(repaid_amount)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::DailyCapExceeded));
        if new_daily > params.daily_cap {
            panic_with_error!(&e, KyroosPolicyError::DailyCapExceeded);
        }

        runtime.daily_repaid = new_daily;
        runtime.last_action_ledger = current_ledger;
        save_runtime(&e, &smart_account, &runtime);

        PolicyActionCommitted {
            smart_account,
            ledger: current_ledger,
            repaid_amount,
            daily_repaid: new_daily,
        }
        .publish(&e);
    }
}
