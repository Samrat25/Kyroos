#![no_std]

use kyroos_common::{
    blend::{Request, RequestType},
    math::{BPS_DENOM, SCALAR_7},
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, TryFromVal, Vec,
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
#[derive(Clone)]
pub enum PolicyStorageKey {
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
            return;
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
                if req.request_type != RequestType::WithdrawCollateral as u32
                    && req.request_type != RequestType::Repay as u32
                {
                    panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
                }
            }
            return;
        }

        if contract == params.swap_adapter {
            if args.is_empty() {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
            }
            let user = Address::try_from_val(e, &args.get_unchecked(0)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            if user != smart_account {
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
            let to = Address::try_from_val(e, &args.get_unchecked(1)).unwrap_or_else(|_| {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination)
            });
            if to != params.blend_pool && to != params.swap_adapter && to != smart_account {
                panic_with_error!(e, KyroosPolicyError::UnauthorizedDestination);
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
        let active_key = PolicyStorageKey::ActiveExecution(smart_account);
        e.storage().temporary().set(&active_key, &current_ledger);
        PolicyState { params, runtime }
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
