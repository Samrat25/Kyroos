#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short,
    token::TokenClient,
    Address, Env, IntoVal, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SwapAdapterError {
    SameToken = 3,
    BadRoute = 5,
    InsufficientOutput = 7,
    InvalidAmount = 1301,
    NotInitialized = 1302,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SwapBackend {
    SoroswapRouterDirect = 0,
    SoroswapAggregatorV3 = 1,
    MockAmm = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdapterConfig {
    pub backend: SwapBackend,
    pub venue: Address,
}

#[contracttype]
#[derive(Clone)]
enum SwapKey {
    Config,
}

#[contractclient(name = "SoroswapRouterClient")]
pub trait SoroswapRouterInterface {
    fn router_pair_for(e: &Env, token_a: Address, token_b: Address) -> Address;
    fn swap_exact_tokens_for_tokens(
        e: &Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128>;
}

#[contractclient(name = "MockAmmClient")]
pub trait MockAmmInterface {
    fn swap_exact_in(
        e: &Env,
        user: Address,
        token_in: Address,
        token_out: Address,
        amount_in: i128,
        min_out: i128,
    ) -> i128;
}

#[contract]
pub struct SwapAdapter;

#[contractimpl]
impl SwapAdapter {
    pub fn __constructor(e: Env, backend: SwapBackend, venue: Address) {
        let cfg = AdapterConfig { backend, venue };
        e.storage().instance().set(&SwapKey::Config, &cfg);
    }

    pub fn get_config(e: Env) -> Result<AdapterConfig, SwapAdapterError> {
        e.storage()
            .instance()
            .get(&SwapKey::Config)
            .ok_or(SwapAdapterError::NotInitialized)
    }

    /// Executes an atomic exact-in swap back to `recipient`, enforcing:
    /// - `token_in != token_out` (Comet SameToken guard)
    /// - `amount_in > 0`
    /// - strict balance-delta check `>= min_out` (InsufficientOutput #7)
    pub fn swap_exact_in(
        e: Env,
        user: Address,
        token_in: Address,
        token_out: Address,
        amount_in: i128,
        min_out: i128,
        deadline: u64,
    ) -> Result<i128, SwapAdapterError> {
        user.require_auth();

        if token_in == token_out {
            return Err(SwapAdapterError::SameToken);
        }
        if amount_in <= 0 || min_out < 0 {
            return Err(SwapAdapterError::InvalidAmount);
        }

        let cfg = Self::get_config(e.clone())?;
        let out_token = TokenClient::new(&e, &token_out);
        let before_bal = out_token.balance(&user);

        match cfg.backend {
            SwapBackend::SoroswapRouterDirect => {
                let self_addr = e.current_contract_address();
                let in_token = TokenClient::new(&e, &token_in);
                let out_before = out_token.balance(&self_addr);
                in_token.transfer(&user, &self_addr, &amount_in);
                let mut path = Vec::new(&e);
                path.push_back(token_in.clone());
                path.push_back(token_out.clone());
                let router = SoroswapRouterClient::new(&e, &cfg.venue);
                let pair_addr = router
                    .try_router_pair_for(&token_in, &token_out)
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or_else(|| cfg.venue.clone());
                let transfer_auth = InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: token_in.clone(),
                        fn_name: symbol_short!("transfer"),
                        args: (self_addr.clone(), pair_addr, amount_in).into_val(&e),
                    },
                    sub_invocations: Vec::new(&e),
                });
                e.authorize_as_current_contract(Vec::from_array(&e, [transfer_auth]));
                let _ = router.swap_exact_tokens_for_tokens(
                    &amount_in, &min_out, &path, &self_addr, &deadline,
                );
                let out_received = out_token.balance(&self_addr) - out_before;
                if out_received > 0 {
                    out_token.transfer(&self_addr, &user, &out_received);
                }
            }
            SwapBackend::SoroswapAggregatorV3 | SwapBackend::MockAmm => {
                let amm = MockAmmClient::new(&e, &cfg.venue);
                let _ = amm.swap_exact_in(&user, &token_in, &token_out, &amount_in, &min_out);
            }
        }

        let after_bal = out_token.balance(&user);
        let delta = after_bal - before_bal;
        if delta < min_out {
            return Err(SwapAdapterError::InsufficientOutput);
        }
        Ok(delta)
    }
}
