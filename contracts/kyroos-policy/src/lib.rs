#![no_std]

use kyroos_common::{
    blend::{Request, RequestType},
    math::{mul_div_floor, BPS_DENOM},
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

// K-04 hard on-chain bounds
pub const MIN_TRIGGER_HF_7: i128 = 11_000_000; // 1.10
pub const MAX_TARGET_HF_7: i128 = 20_000_000; // 2.00
pub const MAX_COST_BPS: i128 = 500; // 5.00%
pub const ALLOWLIST_TIMELOCK_SECS: u64 = 86_400; // 24h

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
    TimelockActive = 1011,
    MinimumBalance = 1012,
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
pub struct ExecutionBudget {
    pub ledger: u32,
    pub remaining_debt_cap: i128,
    pub max_col_cap: i128,
    pub remaining_submit_debt: i128,
    pub remaining_xfer_debt: i128,
    pub remaining_withdraw_col: i128,
    pub remaining_xfer_col: i128,
    pub remaining_swap_col: i128,
    pub remaining_swap_debt: i128,
    pub col_p_min_14: i128,
    pub debt_p_max_14: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingAllowlistChange {
    pub allowed: bool,
    pub execute_after: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum PolicyStorageKey {
    OracleGuard,
    Admin,
    AccountParams(Address),
    RuleBound(Address, u32),
    InstalledRules(Address),
    Runtime(Address),
    ActiveExecution(Address),
    AllowedPool(Address),
    AllowedAdapter(Address),
    PendingPool(Address),
    PendingAdapter(Address),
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
    if cfg!(any(
        target_family = "wasm",
        not(any(test, feature = "native-fixtures"))
    )) {
        use kyroos_common::market as pin;
        if p.protector != pin::protector(e)
            || p.blend_pool != pin::pool(e)
            || p.swap_adapter != pin::swap(e)
            || p.collateral_asset != pin::xlm(e)
            || p.debt_asset != pin::usdc(e)
        {
            panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
        }
    }
    if p.min_usdc_balance < 0
        || (!p.reserve_only && p.min_usdc_balance != 0)
        || p.trigger_hf_7 < MIN_TRIGGER_HF_7
        || p.target_hf_7 <= p.trigger_hf_7
        || p.target_hf_7 > MAX_TARGET_HF_7
        || p.max_cost_bps <= 0
        || p.max_cost_bps > MAX_COST_BPS
        || p.max_repay_per_action <= 0
        || p.daily_cap < p.max_repay_per_action
        || p.cooldown_ledgers == 0
    {
        panic_with_error!(e, KyroosPolicyError::InvalidConfig);
    }
    let pool_ok: bool = e
        .storage()
        .instance()
        .get(&PolicyStorageKey::AllowedPool(p.blend_pool.clone()))
        .unwrap_or(false);
    let adapter_ok: bool = e
        .storage()
        .instance()
        .get(&PolicyStorageKey::AllowedAdapter(p.swap_adapter.clone()))
        .unwrap_or(false);
    if !pool_ok || !adapter_ok {
        panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
    }
}

// Both the smart-account auth walk and the execution session must start
// from the signed limits. Reserve-only never spends expected swap proceeds.
fn payment_budget(e: &Env, account: &Address, p: &KyroosAccountParams, r: &PolicyRuntime) -> i128 {
    let used = if e.ledger().sequence().saturating_sub(r.window_start_ledger) >= DAY_IN_LEDGERS {
        0
    } else {
        r.daily_repaid
    };
    let cap = p
        .max_repay_per_action
        .min(p.daily_cap.saturating_sub(used))
        .max(0);
    if !p.reserve_only {
        return cap;
    }
    let balance = soroban_sdk::token::TokenClient::new(e, &p.debt_asset).balance(account);
    cap.min(balance.saturating_sub(p.min_usdc_balance).max(0))
}

fn require_bound_rule(e: &Env, smart_account: &Address, context_rule_id: u32) {
    let bound_key = PolicyStorageKey::RuleBound(smart_account.clone(), context_rule_id);
    if !e
        .storage()
        .persistent()
        .get::<PolicyStorageKey, bool>(&bound_key)
        .unwrap_or(false)
    {
        panic_with_error!(e, KyroosPolicyError::NotInstalled);
    }
}

fn load_params(e: &Env, smart_account: &Address, context_rule_id: u32) -> KyroosAccountParams {
    require_bound_rule(e, smart_account, context_rule_id);
    let key = PolicyStorageKey::AccountParams(smart_account.clone());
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
            let remaining_debt_cap = payment_budget(e, &smart_account, &params, &runtime);
            let mut budget = ExecutionBudget {
                ledger: current_ledger,
                remaining_debt_cap,
                max_col_cap: 0,
                remaining_submit_debt: remaining_debt_cap,
                remaining_xfer_debt: remaining_debt_cap,
                remaining_withdraw_col: 0,
                remaining_xfer_col: 0,
                remaining_swap_col: 0,
                remaining_swap_debt: remaining_debt_cap,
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
                        budget.remaining_withdraw_col = budget.max_col_cap;
                        budget.remaining_xfer_col = budget.max_col_cap;
                        budget.remaining_swap_col = budget.max_col_cap;
                    }
                }
            }
            if budget.col_p_min_14 <= 0 || budget.debt_p_max_14 <= 0 {
                panic_with_error!(e, KyroosPolicyError::InvalidConfig);
            }
            let active_key = PolicyStorageKey::ActiveExecution(smart_account);
            e.storage().temporary().set(&active_key, &budget);
            return;
        }

        // K-01: Every sub-call under CallContract policy MUST execute inside an active protector session
        let active_key = PolicyStorageKey::ActiveExecution(smart_account.clone());
        let mut budget: ExecutionBudget = e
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
                if params.reserve_only && req.request_type != RequestType::Repay as u32 {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                }
                if req.amount <= 0 {
                    panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                }
                if req.request_type == RequestType::Repay as u32 {
                    if req.address != params.debt_asset || req.amount > budget.remaining_submit_debt
                    {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                    budget.remaining_submit_debt -= req.amount;
                } else if req.request_type == RequestType::WithdrawCollateral as u32 {
                    if req.address != params.collateral_asset
                        || req.amount > budget.remaining_withdraw_col
                    {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                    budget.remaining_withdraw_col -= req.amount;
                } else if req.request_type == RequestType::SupplyCollateral as u32 {
                    if req.address != params.collateral_asset || req.amount > budget.max_col_cap {
                        panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                    }
                } else {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                }
            }
            e.storage().temporary().set(&active_key, &budget);
            return;
        }

        if contract == params.swap_adapter {
            if params.reserve_only || fn_name != Symbol::new(e, "swap_exact_in") || args.len() < 6 {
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
                || token_in == token_out
                || budget.col_p_min_14 <= 0
                || budget.debt_p_max_14 <= 0
            {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }

            let oracle_floor =
                if token_in == params.collateral_asset && token_out == params.debt_asset {
                    if amount_in > budget.remaining_swap_col {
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
                    let floor = mul_div_floor(amount_in, price_num, price_den)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    budget.remaining_swap_col -= amount_in;
                    floor
                } else if token_in == params.debt_asset && token_out == params.collateral_asset {
                    if amount_in > budget.remaining_swap_debt {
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
                    let floor = mul_div_floor(amount_in, price_num, price_den)
                        .unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig));
                    budget.remaining_swap_debt -= amount_in;
                    floor
                } else {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                };

            if min_out < oracle_floor {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            e.storage().temporary().set(&active_key, &budget);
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
            if params.reserve_only && (contract != params.debt_asset || to != params.blend_pool) {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            if to != params.blend_pool && to != params.swap_adapter {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            if contract == params.debt_asset {
                if amount > budget.remaining_xfer_debt {
                    panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                }
                budget.remaining_xfer_debt -= amount;
            } else {
                if amount > budget.remaining_xfer_col {
                    panic_with_error!(e, KyroosPolicyError::DailyCapExceeded);
                }
                budget.remaining_xfer_col -= amount;
            }
            e.storage().temporary().set(&active_key, &budget);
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

        // K-12: bind rule id to this smart_account
        let bound_key = PolicyStorageKey::RuleBound(smart_account.clone(), context_rule.id);
        if e.storage()
            .persistent()
            .get::<PolicyStorageKey, bool>(&bound_key)
            .unwrap_or(false)
        {
            panic_with_error!(e, KyroosPolicyError::AlreadyInstalled);
        }

        // K-03: enforce ONE canonical AccountParams per account
        let params_key = PolicyStorageKey::AccountParams(smart_account.clone());
        if let Some(existing) = e
            .storage()
            .persistent()
            .get::<PolicyStorageKey, KyroosAccountParams>(&params_key)
        {
            if existing != install_params {
                panic_with_error!(e, KyroosPolicyError::AlreadyInstalled);
            }
        } else {
            e.storage().persistent().set(&params_key, &install_params);
        }
        e.storage().persistent().extend_ttl(
            &params_key,
            POLICY_TTL_THRESHOLD,
            POLICY_EXTEND_AMOUNT,
        );

        e.storage().persistent().set(&bound_key, &true);
        e.storage()
            .persistent()
            .extend_ttl(&bound_key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);

        let rules_key = PolicyStorageKey::InstalledRules(smart_account.clone());
        let mut rules: Vec<u32> = e
            .storage()
            .persistent()
            .get(&rules_key)
            .unwrap_or_else(|| Vec::new(e));
        rules.push_back(context_rule.id);
        e.storage().persistent().set(&rules_key, &rules);
        e.storage()
            .persistent()
            .extend_ttl(&rules_key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);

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
        let bound_key = PolicyStorageKey::RuleBound(smart_account.clone(), context_rule.id);
        if !e
            .storage()
            .persistent()
            .get::<PolicyStorageKey, bool>(&bound_key)
            .unwrap_or(false)
        {
            panic_with_error!(e, KyroosPolicyError::NotInstalled);
        }
        e.storage().persistent().remove(&bound_key);

        let rules_key = PolicyStorageKey::InstalledRules(smart_account.clone());
        let rules: Vec<u32> = e
            .storage()
            .persistent()
            .get(&rules_key)
            .unwrap_or_else(|| Vec::new(e));
        let mut next_rules = Vec::new(e);
        for id in rules.iter() {
            if id != context_rule.id {
                next_rules.push_back(id);
            }
        }
        if next_rules.is_empty() {
            e.storage().persistent().remove(&rules_key);
            e.storage()
                .persistent()
                .remove(&PolicyStorageKey::AccountParams(smart_account.clone()));
        } else {
            e.storage().persistent().set(&rules_key, &next_rules);
            e.storage().persistent().extend_ttl(
                &rules_key,
                POLICY_TTL_THRESHOLD,
                POLICY_EXTEND_AMOUNT,
            );
        }

        PolicyUninstalled {
            smart_account,
            context_rule_id: context_rule.id,
        }
        .publish(e);
    }
}

#[contractimpl]
impl KyroosPolicy {
    pub fn __constructor(
        e: Env,
        oracle_guard: Address,
        admin: Address,
        initial_pools: Vec<Address>,
        initial_adapters: Vec<Address>,
    ) {
        if cfg!(any(
            target_family = "wasm",
            not(any(test, feature = "native-fixtures"))
        )) {
            use kyroos_common::market as pin;
            assert!(
                oracle_guard == pin::guard(&e)
                    && initial_pools.len() == 1
                    && initial_pools.get(0) == Some(pin::pool(&e))
                    && initial_adapters.len() == 1
                    && initial_adapters.get(0) == Some(pin::swap(&e)),
                "invalid market configuration"
            );
        }
        e.storage()
            .instance()
            .set(&PolicyStorageKey::OracleGuard, &oracle_guard);
        e.storage().instance().set(&PolicyStorageKey::Admin, &admin);
        for pool in initial_pools.iter() {
            e.storage()
                .instance()
                .set(&PolicyStorageKey::AllowedPool(pool), &true);
        }
        for adapter in initial_adapters.iter() {
            e.storage()
                .instance()
                .set(&PolicyStorageKey::AllowedAdapter(adapter), &true);
        }
    }

    pub fn is_pool_allowed(e: Env, pool: Address) -> bool {
        e.storage()
            .instance()
            .get(&PolicyStorageKey::AllowedPool(pool))
            .unwrap_or(false)
    }

    pub fn is_adapter_allowed(e: Env, adapter: Address) -> bool {
        e.storage()
            .instance()
            .get(&PolicyStorageKey::AllowedAdapter(adapter))
            .unwrap_or(false)
    }

    pub fn propose_pool(e: Env, pool: Address, allowed: bool) {
        let admin: Address = e
            .storage()
            .instance()
            .get(&PolicyStorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::UnauthorizedCaller));
        admin.require_auth();
        let change = PendingAllowlistChange {
            allowed,
            execute_after: e.ledger().timestamp() + ALLOWLIST_TIMELOCK_SECS,
        };
        e.storage()
            .instance()
            .set(&PolicyStorageKey::PendingPool(pool), &change);
    }

    pub fn execute_pool(e: Env, pool: Address) {
        let admin: Address = e
            .storage()
            .instance()
            .get(&PolicyStorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::UnauthorizedCaller));
        admin.require_auth();
        let key = PolicyStorageKey::PendingPool(pool.clone());
        let change: PendingAllowlistChange = e
            .storage()
            .instance()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::NotInstalled));
        if e.ledger().timestamp() < change.execute_after {
            panic_with_error!(&e, KyroosPolicyError::TimelockActive);
        }
        e.storage()
            .instance()
            .set(&PolicyStorageKey::AllowedPool(pool), &change.allowed);
        e.storage().instance().remove(&key);
    }

    pub fn propose_adapter(e: Env, adapter: Address, allowed: bool) {
        let admin: Address = e
            .storage()
            .instance()
            .get(&PolicyStorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::UnauthorizedCaller));
        admin.require_auth();
        let change = PendingAllowlistChange {
            allowed,
            execute_after: e.ledger().timestamp() + ALLOWLIST_TIMELOCK_SECS,
        };
        e.storage()
            .instance()
            .set(&PolicyStorageKey::PendingAdapter(adapter), &change);
    }

    pub fn execute_adapter(e: Env, adapter: Address) {
        let admin: Address = e
            .storage()
            .instance()
            .get(&PolicyStorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::UnauthorizedCaller));
        admin.require_auth();
        let key = PolicyStorageKey::PendingAdapter(adapter.clone());
        let change: PendingAllowlistChange = e
            .storage()
            .instance()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::NotInstalled));
        if e.ledger().timestamp() < change.execute_after {
            panic_with_error!(&e, KyroosPolicyError::TimelockActive);
        }
        e.storage()
            .instance()
            .set(&PolicyStorageKey::AllowedAdapter(adapter), &change.allowed);
        e.storage().instance().remove(&key);
    }

    pub fn get_policy_state(e: Env, smart_account: Address, context_rule_id: u32) -> PolicyState {
        PolicyState {
            params: load_params(&e, &smart_account, context_rule_id),
            runtime: load_runtime(&e, &smart_account),
        }
    }

    pub fn get_canonical_params(e: Env, smart_account: Address) -> Option<KyroosAccountParams> {
        e.storage()
            .persistent()
            .get(&PolicyStorageKey::AccountParams(smart_account))
    }

    pub fn is_rule_bound(e: Env, smart_account: Address, context_rule_id: u32) -> bool {
        e.storage()
            .persistent()
            .get(&PolicyStorageKey::RuleBound(smart_account, context_rule_id))
            .unwrap_or(false)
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
        require_bound_rule(&e, &smart_account, context_rule_id);
        let key = PolicyStorageKey::AccountParams(smart_account);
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
        let remaining_debt_cap = payment_budget(&e, &smart_account, &params, &runtime);
        let budget = ExecutionBudget {
            ledger: current_ledger,
            remaining_debt_cap,
            max_col_cap: 0,
            remaining_submit_debt: remaining_debt_cap,
            remaining_xfer_debt: remaining_debt_cap,
            remaining_withdraw_col: 0,
            remaining_xfer_col: 0,
            remaining_swap_col: 0,
            remaining_swap_debt: remaining_debt_cap,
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
        budget.remaining_withdraw_col = max_col_cap;
        budget.remaining_xfer_col = max_col_cap;
        budget.remaining_swap_col = max_col_cap;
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

        if params.reserve_only
            && soroban_sdk::token::TokenClient::new(&e, &params.debt_asset).balance(&smart_account)
                < params.min_usdc_balance
        {
            panic_with_error!(&e, KyroosPolicyError::MinimumBalance);
        }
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
        let params_key = PolicyStorageKey::AccountParams(smart_account.clone());
        e.storage().persistent().extend_ttl(
            &params_key,
            POLICY_TTL_THRESHOLD,
            POLICY_EXTEND_AMOUNT,
        );
        // Activation installs multiple context rules. Refresh all bindings,
        // including those not exercised by this particular repayment.
        let rules_key = PolicyStorageKey::InstalledRules(smart_account.clone());
        let store = e.storage().persistent();
        let rules: Vec<u32> = store
            .get(&rules_key)
            .unwrap_or_else(|| panic_with_error!(&e, KyroosPolicyError::NotInstalled));
        store.extend_ttl(&rules_key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);
        for id in rules.iter() {
            let key = PolicyStorageKey::RuleBound(smart_account.clone(), id);
            store.extend_ttl(&key, POLICY_TTL_THRESHOLD, POLICY_EXTEND_AMOUNT);
        }

        PolicyActionCommitted {
            smart_account,
            ledger: current_ledger,
            repaid_amount,
            daily_repaid: new_daily,
        }
        .publish(&e);
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        auth::{Context as AuthContext, CustomAccountInterface},
        crypto::Hash,
        symbol_short,
        testutils::{Address as _, Ledger as _},
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        IntoVal, String, TryFromVal, Val,
    };

    #[contract]
    struct TestAuthAccount;

    #[contractimpl]
    impl CustomAccountInterface for TestAuthAccount {
        type Signature = ();
        type Error = KyroosPolicyError;

        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<AuthContext>,
        ) -> Result<(), KyroosPolicyError> {
            Ok(())
        }
    }

    #[contract]
    pub struct StubOracleGuard;

    #[contractimpl]
    impl StubOracleGuard {
        pub fn validate_price(e: Env, _asset: Asset) -> PolicyOraclePrice {
            let now = e.ledger().timestamp();
            PolicyOraclePrice {
                p_ref_14: 10_000_000_000_000,
                p_sec_14: 10_000_000_000_000,
                p_min_14: 10_000_000_000_000,
                p_max_14: 10_000_000_000_000,
                ts_ref: now,
                ts_sec: now,
            }
        }
    }

    fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        ScVal::try_from_val(e, &v.into_val(e)).unwrap()
    }

    fn auth_for(
        e: &Env,
        signer: &Address,
        contract: &Address,
        fn_name: &str,
        args: std::vec::Vec<ScVal>,
        nonce: i64,
    ) {
        let entry = SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: signer.into(),
                nonce,
                signature_expiration_ledger: 2_000,
                signature: to_scval(e, ()),
            }),
            root_invocation: SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                    contract_address: contract.into(),
                    function_name: fn_name.try_into().unwrap(),
                    args: args.try_into().unwrap_or_else(|_| VecM::default()),
                }),
                sub_invocations: VecM::default(),
            },
        };
        e.set_auths(&[entry]);
    }

    struct PolicyFixture {
        e: Env,
        admin: Address,
        sa: Address,
        protector: Address,
        pool: Address,
        adapter: Address,
        xlm: Address,
        usdc: Address,
        policy_addr: Address,
        params: KyroosAccountParams,
    }

    fn dummy_rule(e: &Env, id: u32, target: &Address) -> ContextRule {
        ContextRule {
            id,
            context_type: ContextRuleType::CallContract(target.clone()),
            name: String::from_str(e, "rule"),
            signers: Vec::new(e),
            policies: Vec::new(e),
            signer_ids: Vec::new(e),
            policy_ids: Vec::new(e),
            valid_until: None,
        }
    }

    fn setup_policy() -> PolicyFixture {
        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = 1000;
            l.timestamp = 1_797_500_000;
        });
        let admin = e.register(TestAuthAccount, ());
        let sa = e.register(TestAuthAccount, ());
        let protector = e.register(TestAuthAccount, ());
        let pool = Address::generate(&e);
        let adapter = Address::generate(&e);
        let xlm = Address::generate(&e);
        let usdc = Address::generate(&e);
        let oracle = e.register(StubOracleGuard, ());

        let policy_addr = e.register(
            KyroosPolicy,
            (
                oracle,
                admin.clone(),
                Vec::from_array(&e, [pool.clone()]),
                Vec::from_array(&e, [adapter.clone()]),
            ),
        );
        let params = KyroosAccountParams {
            protector: protector.clone(),
            blend_pool: pool.clone(),
            swap_adapter: adapter.clone(),
            collateral_asset: xlm.clone(),
            debt_asset: usdc.clone(),
            trigger_hf_7: 11_500_000,
            target_hf_7: 13_000_000,
            max_cost_bps: 200,
            max_repay_per_action: 50_000_000_000,
            daily_cap: 100_000_000_000,
            min_usdc_balance: 0,
            reserve_only: false,
            cooldown_ledgers: 12,
        };
        PolicyFixture {
            e,
            admin,
            sa,
            protector,
            pool,
            adapter,
            xlm,
            usdc,
            policy_addr,
            params,
        }
    }

    fn install_rule(
        f: &PolicyFixture,
        rule_id: u32,
        target: &Address,
        p: &KyroosAccountParams,
        nonce: i64,
    ) {
        let rule = dummy_rule(&f.e, rule_id, target);
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, p.clone()),
                to_scval(&f.e, rule.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            nonce,
        );
        client.install(p, &rule, &f.sa);
    }

    fn setup_active_enforce_fixture() -> PolicyFixture {
        let f = setup_policy();
        install_rule(&f, 0, &f.protector, &f.params, 1);
        install_rule(&f, 1, &f.pool, &f.params, 2);
        install_rule(&f, 2, &f.adapter, &f.params, 3);
        install_rule(&f, 3, &f.usdc, &f.params, 4);

        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        auth_for(
            &f.e,
            &f.protector,
            &f.policy_addr,
            "begin_execution",
            std::vec![to_scval(&f.e, f.sa.clone()), to_scval(&f.e, 0u32)],
            5,
        );
        client.begin_execution(&f.sa, &0u32);
        auth_for(
            &f.e,
            &f.protector,
            &f.policy_addr,
            "set_execution_oracle_bounds",
            std::vec![
                to_scval(&f.e, f.sa.clone()),
                to_scval(&f.e, 0u32),
                to_scval(&f.e, 10_000_000_000_000i128),
                to_scval(&f.e, 100_000_000_000_000i128),
            ],
            6,
        );
        client.set_execution_oracle_bounds(&f.sa, &0u32, &10_000_000_000_000, &100_000_000_000_000);
        f
    }

    #[test]
    fn k03_k12_canonical_params_and_bound_rule_enforced() {
        let f = setup_policy();
        install_rule(&f, 0, &f.protector, &f.params, 1);
        install_rule(&f, 1, &f.pool, &f.params, 2);
        install_rule(&f, 2, &f.adapter, &f.params, 3);

        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        assert_eq!(client.get_canonical_params(&f.sa), Some(f.params.clone()));
        assert!(client.is_rule_bound(&f.sa, &0));
        assert!(client.is_rule_bound(&f.sa, &1));
        assert!(!client.is_rule_bound(&f.sa, &99));

        // Conflicting second AccountParams on the same account fails
        let mut conflicting = f.params.clone();
        conflicting.trigger_hf_7 = 12_500_000;
        let bad_rule = dummy_rule(&f.e, 3, &f.xlm);
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, conflicting.clone()),
                to_scval(&f.e, bad_rule.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            4,
        );
        assert!(client.try_install(&conflicting, &bad_rule, &f.sa).is_err());

        // Unbound rule_id 99 fails begin_execution (K-12)
        auth_for(
            &f.e,
            &f.protector,
            &f.policy_addr,
            "begin_execution",
            std::vec![to_scval(&f.e, f.sa.clone()), to_scval(&f.e, 99u32)],
            5,
        );
        assert!(client.try_begin_execution(&f.sa, &99u32).is_err());

        // update_params updates single canonical params visible via every bound rule
        let mut updated = f.params.clone();
        updated.target_hf_7 = 14_000_000;
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "update_params",
            std::vec![
                to_scval(&f.e, f.sa.clone()),
                to_scval(&f.e, 0u32),
                to_scval(&f.e, updated.clone()),
            ],
            6,
        );
        client.update_params(&f.sa, &0u32, &updated);
        assert_eq!(
            client.get_policy_state(&f.sa, &1u32).params.target_hf_7,
            14_000_000
        );
    }

    #[test]
    fn k04_bounds_and_timelocked_allowlist_enforced() {
        let f = setup_policy();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);

        let mut bad_trigger = f.params.clone();
        bad_trigger.trigger_hf_7 = 10_999_999; // < 1.10
        let r = dummy_rule(&f.e, 0, &f.protector);
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, bad_trigger.clone()),
                to_scval(&f.e, r.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            1,
        );
        assert!(client.try_install(&bad_trigger, &r, &f.sa).is_err());

        let mut bad_target = f.params.clone();
        bad_target.target_hf_7 = 20_000_001; // > 2.00
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, bad_target.clone()),
                to_scval(&f.e, r.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            2,
        );
        assert!(client.try_install(&bad_target, &r, &f.sa).is_err());

        let mut bad_cost = f.params.clone();
        bad_cost.max_cost_bps = 501; // > 500 bps
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, bad_cost.clone()),
                to_scval(&f.e, r.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            3,
        );
        assert!(client.try_install(&bad_cost, &r, &f.sa).is_err());

        // Non-allowlisted pool rejected immediately
        let new_pool = Address::generate(&f.e);
        let mut bad_pool = f.params.clone();
        bad_pool.blend_pool = new_pool.clone();
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "install",
            std::vec![
                to_scval(&f.e, bad_pool.clone()),
                to_scval(&f.e, r.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            4,
        );
        assert!(client.try_install(&bad_pool, &r, &f.sa).is_err());

        // Admin proposes new pool; execute blocked before 86,400s, succeeds after
        auth_for(
            &f.e,
            &f.admin,
            &f.policy_addr,
            "propose_pool",
            std::vec![to_scval(&f.e, new_pool.clone()), to_scval(&f.e, true)],
            5,
        );
        client.propose_pool(&new_pool, &true);

        f.e.ledger()
            .with_mut(|l| l.timestamp += ALLOWLIST_TIMELOCK_SECS - 1);
        auth_for(
            &f.e,
            &f.admin,
            &f.policy_addr,
            "execute_pool",
            std::vec![to_scval(&f.e, new_pool.clone())],
            6,
        );
        assert!(client.try_execute_pool(&new_pool).is_err());

        f.e.ledger().with_mut(|l| l.timestamp += 1);
        auth_for(
            &f.e,
            &f.admin,
            &f.policy_addr,
            "execute_pool",
            std::vec![to_scval(&f.e, new_pool.clone())],
            7,
        );
        client.execute_pool(&new_pool);
        assert!(client.is_pool_allowed(&new_pool));
    }

    #[test]
    fn policy_enforce_rejects_without_active_execution() {
        let f = setup_policy();
        install_rule(&f, 3, &f.usdc, &f.params, 1);

        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let transfer_ctx = Context::Contract(ContractContext {
            contract: f.usdc.clone(),
            fn_name: symbol_short!("transfer"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.adapter.clone().into_val(&f.e),
                    1_000_000i128.into_val(&f.e),
                ],
            ),
        });
        let rule_usdc = dummy_rule(&f.e, 3, &f.usdc);

        // Negative auth check
        f.e.set_auths(&[]);
        assert!(client
            .try_enforce(&transfer_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa)
            .is_err());

        // Real smart-account auth without ActiveExecution must reject (K-01)
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, transfer_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_usdc.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            2,
        );
        assert_eq!(
            client.try_enforce(&transfer_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::ExecutionNotActive as u32
            )))
        );
    }

    #[test]
    fn policy_enforce_rejects_min_out_below_oracle_floor() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_swap = dummy_rule(&f.e, 2, &f.adapter);

        // 1000 XLM at $0.10 w/ 2% max cost -> min_out floor 98 USDC = 980_000_000; pass 900_000_000
        let low_min_ctx = Context::Contract(ContractContext {
            contract: f.adapter.clone(),
            fn_name: Symbol::new(&f.e, "swap_exact_in"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.xlm.clone().into_val(&f.e),
                    f.usdc.clone().into_val(&f.e),
                    10_000_000_000i128.into_val(&f.e),
                    900_000_000i128.into_val(&f.e),
                    9_999_999_999u64.into_val(&f.e),
                ],
            ),
        });
        f.e.set_auths(&[]);
        assert!(client
            .try_enforce(&low_min_ctx, &Vec::new(&f.e), &rule_swap, &f.sa)
            .is_err());

        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, low_min_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_swap.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            10,
        );
        assert_eq!(
            client.try_enforce(&low_min_ctx, &Vec::new(&f.e), &rule_swap, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::UnauthorizedDestination as u32
            )))
        );
    }

    #[test]
    fn policy_enforce_rejects_wrong_swap_pair() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_swap = dummy_rule(&f.e, 2, &f.adapter);
        let rogue_tok = Address::generate(&f.e);

        let wrong_pair_ctx = Context::Contract(ContractContext {
            contract: f.adapter.clone(),
            fn_name: Symbol::new(&f.e, "swap_exact_in"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.xlm.clone().into_val(&f.e),
                    rogue_tok.into_val(&f.e),
                    10_000_000_000i128.into_val(&f.e),
                    980_000_000i128.into_val(&f.e),
                    9_999_999_999u64.into_val(&f.e),
                ],
            ),
        });
        f.e.set_auths(&[]);
        assert!(client
            .try_enforce(&wrong_pair_ctx, &Vec::new(&f.e), &rule_swap, &f.sa)
            .is_err());

        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, wrong_pair_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_swap.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            11,
        );
        assert_eq!(
            client.try_enforce(&wrong_pair_ctx, &Vec::new(&f.e), &rule_swap, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::UnauthorizedDestination as u32
            )))
        );
    }

    #[test]
    fn policy_enforce_rejects_transfer_to_non_allowed_address() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_usdc = dummy_rule(&f.e, 3, &f.usdc);
        let attacker = Address::generate(&f.e);

        let bad_xfer_ctx = Context::Contract(ContractContext {
            contract: f.usdc.clone(),
            fn_name: symbol_short!("transfer"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    attacker.into_val(&f.e),
                    1_000_000i128.into_val(&f.e),
                ],
            ),
        });
        f.e.set_auths(&[]);
        assert!(client
            .try_enforce(&bad_xfer_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa)
            .is_err());

        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, bad_xfer_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_usdc.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            12,
        );
        assert_eq!(
            client.try_enforce(&bad_xfer_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::UnauthorizedDestination as u32
            )))
        );
    }

    #[test]
    fn policy_enforce_rejects_amount_over_cap() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_usdc = dummy_rule(&f.e, 3, &f.usdc);

        let over_cap_ctx = Context::Contract(ContractContext {
            contract: f.usdc.clone(),
            fn_name: symbol_short!("transfer"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.pool.clone().into_val(&f.e),
                    (f.params.max_repay_per_action + 1).into_val(&f.e),
                ],
            ),
        });
        f.e.set_auths(&[]);
        assert!(client
            .try_enforce(&over_cap_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa)
            .is_err());

        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, over_cap_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_usdc.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            13,
        );
        assert_eq!(
            client.try_enforce(&over_cap_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::DailyCapExceeded as u32
            )))
        );
    }

    #[test]
    fn enforce_rejects_cumulative_transfers_exceeding_per_action_cap() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_usdc = dummy_rule(&f.e, 3, &f.usdc);

        let full_cap_ctx = Context::Contract(ContractContext {
            contract: f.usdc.clone(),
            fn_name: symbol_short!("transfer"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.pool.clone().into_val(&f.e),
                    f.params.max_repay_per_action.into_val(&f.e),
                ],
            ),
        });
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, full_cap_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_usdc.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            20,
        );
        client.enforce(&full_cap_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa);

        // Second full-cap transfer in same tx must fail cumulative remaining_debt_cap
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, full_cap_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_usdc.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            21,
        );
        assert_eq!(
            client.try_enforce(&full_cap_ctx, &Vec::new(&f.e), &rule_usdc, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::DailyCapExceeded as u32
            )))
        );
    }

    #[test]
    fn enforce_rejects_oracle_floor_overflow_instead_of_zero() {
        let f = setup_active_enforce_fixture();
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let rule_swap = dummy_rule(&f.e, 2, &f.adapter);

        // Choose debt_p_max_14 * 9800 < i128::MAX while amount_in * price_num / 10_000 > i128::MAX
        let extreme_debt_p = i128::MAX / 20_000;
        auth_for(
            &f.e,
            &f.protector,
            &f.policy_addr,
            "set_execution_oracle_bounds",
            std::vec![
                to_scval(&f.e, f.sa.clone()),
                to_scval(&f.e, 0u32),
                to_scval(&f.e, 1i128),
                to_scval(&f.e, extreme_debt_p),
            ],
            22,
        );
        client.set_execution_oracle_bounds(&f.sa, &0u32, &1, &extreme_debt_p);

        let swap_ctx = Context::Contract(ContractContext {
            contract: f.adapter.clone(),
            fn_name: Symbol::new(&f.e, "swap_exact_in"),
            args: Vec::from_array(
                &f.e,
                [
                    f.sa.clone().into_val(&f.e),
                    f.usdc.clone().into_val(&f.e),
                    f.xlm.clone().into_val(&f.e),
                    100_000i128.into_val(&f.e),
                    0i128.into_val(&f.e),
                    9_999_999_999u64.into_val(&f.e),
                ],
            ),
        });
        auth_for(
            &f.e,
            &f.sa,
            &f.policy_addr,
            "enforce",
            std::vec![
                to_scval(&f.e, swap_ctx.clone()),
                to_scval(&f.e, Vec::<Signer>::new(&f.e)),
                to_scval(&f.e, rule_swap.clone()),
                to_scval(&f.e, f.sa.clone()),
            ],
            23,
        );
        assert_eq!(
            client.try_enforce(&swap_ctx, &Vec::new(&f.e), &rule_swap, &f.sa),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::InvalidConfig as u32
            )))
        );
    }

    #[contract]
    struct TestReserve;
    #[contractimpl]
    impl TestReserve {
        pub fn balance(_e: Env, _owner: Address) -> i128 {
            1_000
        }
    }

    fn signed_change(f: &PolicyFixture, p: &KyroosAccountParams, signer: &Address, nonce: i64) {
        let e = &f.e;
        auth_for(
            e,
            signer,
            &f.policy_addr,
            "update_params",
            std::vec![
                to_scval(e, f.sa.clone()),
                to_scval(e, 0u32),
                to_scval(e, p.clone())
            ],
            nonce,
        );
    }

    #[test]
    fn d1_10_keeper_cannot_edit_rule() {
        let f = setup_policy();
        install_rule(&f, 0, &f.protector, &f.params, 1);
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let mut p = f.params.clone();
        p.reserve_only = true;
        p.min_usdc_balance = 950;
        let keeper = f.e.register(TestAuthAccount, ());
        signed_change(&f, &p, &keeper, 2);
        assert!(client.try_update_params(&f.sa, &0, &p).is_err());
        assert_eq!(client.get_canonical_params(&f.sa), Some(f.params));
    }

    #[test]
    fn d1_11_owner_can_change_minimum_and_mode() {
        let f = setup_policy();
        install_rule(&f, 0, &f.protector, &f.params, 1);
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        let mut p = f.params.clone();
        for (nonce, min, mode) in [(2, 950, true), (3, 850, true), (4, 0, false)] {
            p.reserve_only = mode;
            p.min_usdc_balance = min;
            signed_change(&f, &p, &f.sa, nonce);
            client.update_params(&f.sa, &0, &p);
            assert_eq!(client.get_canonical_params(&f.sa), Some(p.clone()));
        }
    }

    #[test]
    fn d1_12_rejects_invalid_settings() {
        let f = setup_policy();
        install_rule(&f, 0, &f.protector, &f.params, 1);
        let client = KyroosPolicyClient::new(&f.e, &f.policy_addr);
        for (nonce, min, mode) in [(2, -1, true), (3, 1, false)] {
            let mut p = f.params.clone();
            p.reserve_only = mode;
            p.min_usdc_balance = min;
            signed_change(&f, &p, &f.sa, nonce);
            assert_eq!(
                client.try_update_params(&f.sa, &0, &p),
                Err(Ok(soroban_sdk::Error::from_contract_error(
                    KyroosPolicyError::InvalidConfig as u32
                )))
            );
            assert_eq!(client.get_canonical_params(&f.sa), Some(f.params.clone()));
        }
    }

    fn reserve_fixture() -> PolicyFixture {
        let mut f = setup_policy();
        f.usdc = f.e.register(TestReserve, ());
        f.params.debt_asset = f.usdc.clone();
        f.params.min_usdc_balance = 950;
        f.params.reserve_only = true;
        install_rule(&f, 0, &f.protector, &f.params, 1);
        install_rule(&f, 1, &f.pool, &f.params, 2);
        install_rule(&f, 2, &f.adapter, &f.params, 3);
        install_rule(&f, 3, &f.usdc, &f.params, 4);
        install_rule(&f, 4, &f.xlm, &f.params, 5);
        f
    }
    fn sign_begin(f: &PolicyFixture) {
        auth_for(
            &f.e,
            &f.protector,
            &f.policy_addr,
            "begin_execution",
            std::vec![to_scval(&f.e, f.sa.clone()), to_scval(&f.e, 0u32)],
            7,
        );
    }
    #[test]
    fn d1_13_paused_rule_rejects() {
        let f = reserve_fixture();
        let e = &f.e;
        let client = KyroosPolicyClient::new(e, &f.policy_addr);
        auth_for(
            e,
            &f.sa,
            &f.policy_addr,
            "set_paused",
            std::vec![to_scval(e, f.sa.clone()), to_scval(e, true)],
            6,
        );
        client.set_paused(&f.sa, &true);
        sign_begin(&f);
        assert_eq!(
            client.try_begin_execution(&f.sa, &0),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                KyroosPolicyError::Paused as u32
            )))
        );
    }

    #[test]
    fn d1_15_policy_alone_guards_every_transfer() {
        let f = reserve_fixture();
        let e = &f.e;
        let client = KyroosPolicyClient::new(e, &f.policy_addr);
        sign_begin(&f);
        client.begin_execution(&f.sa, &0);
        auth_for(
            e,
            &f.protector,
            &f.policy_addr,
            "set_execution_oracle_bounds",
            std::vec![
                to_scval(e, f.sa.clone()),
                to_scval(e, 0u32),
                to_scval(e, 10i128),
                to_scval(e, 100i128)
            ],
            8,
        );
        client.set_execution_oracle_bounds(&f.sa, &0, &10, &100);
        let check = |id: u32,
                     target: &Address,
                     name: &str,
                     args: Vec<Val>,
                     nonce: i64,
                     expected: Option<KyroosPolicyError>| {
            let rule = dummy_rule(e, id, target);
            let ctx = Context::Contract(ContractContext {
                contract: target.clone(),
                fn_name: Symbol::new(e, name),
                args,
            });
            let signers = Vec::<Signer>::new(e);
            auth_for(
                e,
                &f.sa,
                &f.policy_addr,
                "enforce",
                std::vec![
                    to_scval(e, ctx.clone()),
                    to_scval(e, signers.clone()),
                    to_scval(e, rule.clone()),
                    to_scval(e, f.sa.clone())
                ],
                nonce,
            );
            let result = client.try_enforce(&ctx, &signers, &rule, &f.sa);
            if let Some(err) = expected {
                assert_eq!(
                    result,
                    Err(Ok(soroban_sdk::Error::from_contract_error(err as u32)))
                );
            } else {
                assert_eq!(result, Ok(Ok(())));
            }
        };
        let transfer = |to: &Address, amount: i128| {
            Vec::from_array(
                e,
                [
                    f.sa.clone().into_val(e),
                    to.clone().into_val(e),
                    amount.into_val(e),
                ],
            )
        };
        let denied = Some(KyroosPolicyError::UnauthorizedDestination);
        let excess = Some(KyroosPolicyError::DailyCapExceeded);
        check(
            2,
            &f.adapter,
            "swap_exact_in",
            Vec::from_array(
                e,
                [
                    f.sa.clone().into_val(e),
                    f.xlm.clone().into_val(e),
                    f.usdc.clone().into_val(e),
                    10i128.into_val(e),
                    1i128.into_val(e),
                    9_999_999_999u64.into_val(e),
                ],
            ),
            9,
            denied,
        );
        check(3, &f.usdc, "transfer", transfer(&f.adapter, 1), 10, denied);
        check(
            3,
            &f.usdc,
            "transfer",
            transfer(&Address::generate(e), 1),
            11,
            denied,
        );
        check(4, &f.xlm, "transfer", transfer(&f.pool, 1), 12, denied);
        check(3, &f.usdc, "transfer", transfer(&f.pool, 51), 13, excess);
        let submit = |asset: &Address, kind: RequestType, amount: i128| {
            let reqs = Vec::from_array(
                e,
                [Request {
                    address: asset.clone(),
                    request_type: kind as u32,
                    amount,
                }],
            );
            Vec::from_array(
                e,
                [
                    f.sa.clone().into_val(e),
                    f.sa.clone().into_val(e),
                    f.sa.clone().into_val(e),
                    reqs.into_val(e),
                ],
            )
        };
        check(
            1,
            &f.pool,
            "submit",
            submit(&f.xlm, RequestType::WithdrawCollateral, 1),
            14,
            denied,
        );
        check(
            1,
            &f.pool,
            "submit",
            submit(&f.usdc, RequestType::Repay, 51),
            15,
            excess,
        );
        check(
            1,
            &f.pool,
            "submit",
            submit(&f.usdc, RequestType::Repay, 50),
            16,
            None,
        );
        check(3, &f.usdc, "transfer", transfer(&f.pool, 50), 17, None);
        check(3, &f.usdc, "transfer", transfer(&f.pool, 1), 18, excess);
    }
}
