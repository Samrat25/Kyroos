#![no_std]

use kyroos_common::{
    math::{mul_div_floor, BPS_DENOM},
    sep40::Asset,
};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    symbol_short,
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
    Unsupported = 1303,
    OracleUnavailable = 1304,
    OracleFloorViolation = 1305,
}

/// Verified swap backends for `SwapAdapter`.
///
/// - `SoroswapRouterDirect` (`0`): Verified on Stellar Testnet via Soroswap router direct pair
///   (`router_pair_for` + `swap_exact_tokens_for_tokens`) with `authorize_as_current_contract`.
/// - `SoroswapAggregatorV3` (`1`): Reserved Mainnet backend; unverified on Testnet and returns
///   `SwapAdapterError::Unsupported` (`1303`) until the Mainnet aggregator interface is verified.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SwapBackend {
    SoroswapRouterDirect = 0,
    SoroswapAggregatorV3 = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdapterConfig {
    pub backend: SwapBackend,
    pub venue: Address,
    pub oracle_guard: Address,
    pub max_cost_bps: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdapterOraclePrice {
    pub p_ref_14: i128,
    pub p_sec_14: i128,
    pub p_min_14: i128,
    pub p_max_14: i128,
    pub ts_ref: u64,
    pub ts_sec: u64,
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

#[contractclient(name = "OracleGuardViewClient")]
pub trait OracleGuardViewInterface {
    fn validate_price(e: &Env, asset: Asset) -> AdapterOraclePrice;
}

#[contract]
pub struct SwapAdapter;

#[contractimpl]
impl SwapAdapter {
    pub fn __constructor(
        e: Env,
        backend: SwapBackend,
        venue: Address,
        oracle_guard: Address,
        max_cost_bps: i128,
    ) {
        if max_cost_bps <= 0 || max_cost_bps > 500 {
            panic_with_error!(&e, SwapAdapterError::InvalidAmount);
        }
        if cfg!(any(
            target_family = "wasm",
            not(any(test, feature = "native-fixtures"))
        )) {
            use kyroos_common::market as pin;
            assert!(
                oracle_guard == pin::guard(&e)
                    && venue == pin::router(&e)
                    && backend == SwapBackend::SoroswapRouterDirect,
                "invalid swap route"
            );
        }
        let cfg = AdapterConfig {
            backend,
            venue,
            oracle_guard,
            max_cost_bps,
        };
        e.storage().instance().set(&SwapKey::Config, &cfg);
    }

    pub fn get_config(e: Env) -> Result<AdapterConfig, SwapAdapterError> {
        e.storage()
            .instance()
            .get(&SwapKey::Config)
            .ok_or(SwapAdapterError::NotInitialized)
    }

    /// Executes an atomic direct-pair exact-in swap back to `user`, enforcing:
    /// - `token_in != token_out` (`SameToken`)
    /// - `amount_in > 0` and `min_out >= 0` (`InvalidAmount`)
    /// - supported backend (`SoroswapAggregatorV3` returns `Unsupported`)
    /// - `min_out >= oracle_floor` derived from `DualOracleGuard` (`OracleFloorViolation`)
    /// - direct-pair route resolution via `router_pair_for` (`BadRoute`)
    /// - strict balance-delta check `>= min_out` (`InsufficientOutput`)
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
        if cfg.backend == SwapBackend::SoroswapAggregatorV3 {
            return Err(SwapAdapterError::Unsupported);
        }

        // Enforce min_out against DualOracleGuard worst-case floor
        let oracle = OracleGuardViewClient::new(&e, &cfg.oracle_guard);
        let p_in = oracle
            .try_validate_price(&Asset::Stellar(token_in.clone()))
            .map_err(|_| SwapAdapterError::OracleUnavailable)?
            .map_err(|_| SwapAdapterError::OracleUnavailable)?;
        let p_out = oracle
            .try_validate_price(&Asset::Stellar(token_out.clone()))
            .map_err(|_| SwapAdapterError::OracleUnavailable)?
            .map_err(|_| SwapAdapterError::OracleUnavailable)?;
        if p_in.p_min_14 <= 0 || p_out.p_max_14 <= 0 {
            return Err(SwapAdapterError::OracleUnavailable);
        }
        let price_num = p_in
            .p_min_14
            .checked_mul(BPS_DENOM - cfg.max_cost_bps)
            .ok_or(SwapAdapterError::InvalidAmount)?;
        let price_den = p_out
            .p_max_14
            .checked_mul(BPS_DENOM)
            .ok_or(SwapAdapterError::InvalidAmount)?;
        let oracle_floor = mul_div_floor(amount_in, price_num, price_den)
            .ok_or(SwapAdapterError::InvalidAmount)?;
        if min_out < oracle_floor {
            return Err(SwapAdapterError::OracleFloorViolation);
        }

        // Direct pair only: require router_pair_for to resolve cleanly
        let router = SoroswapRouterClient::new(&e, &cfg.venue);
        let pair_addr = router
            .try_router_pair_for(&token_in, &token_out)
            .map_err(|_| SwapAdapterError::BadRoute)?
            .map_err(|_| SwapAdapterError::BadRoute)?;
        let mut path = Vec::new(&e);
        path.push_back(token_in.clone());
        path.push_back(token_out.clone());
        if path.len() != 2 {
            return Err(SwapAdapterError::BadRoute);
        }

        let self_addr = e.current_contract_address();
        let in_token = TokenClient::new(&e, &token_in);
        let out_token = TokenClient::new(&e, &token_out);
        let before_bal = out_token.balance(&user);
        let out_before = out_token.balance(&self_addr);

        in_token.transfer(&user, &self_addr, &amount_in);

        let transfer_auth = InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token_in.clone(),
                fn_name: symbol_short!("transfer"),
                args: (self_addr.clone(), pair_addr, amount_in).into_val(&e),
            },
            sub_invocations: Vec::new(&e),
        });
        e.authorize_as_current_contract(Vec::from_array(&e, [transfer_auth]));

        let _ = router
            .try_swap_exact_tokens_for_tokens(&amount_in, &min_out, &path, &self_addr, &deadline)
            .map_err(|_| SwapAdapterError::InsufficientOutput)?
            .map_err(|_| SwapAdapterError::InsufficientOutput)?;

        let out_received = out_token
            .balance(&self_addr)
            .checked_sub(out_before)
            .ok_or(SwapAdapterError::InsufficientOutput)?;
        if out_received <= 0 {
            return Err(SwapAdapterError::InsufficientOutput);
        }
        out_token.transfer(&self_addr, &user, &out_received);

        let after_bal = out_token.balance(&user);
        let delta = after_bal
            .checked_sub(before_bal)
            .ok_or(SwapAdapterError::InsufficientOutput)?;
        if delta < min_out {
            return Err(SwapAdapterError::InsufficientOutput);
        }
        Ok(delta)
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        auth::{Context, CustomAccountInterface},
        crypto::Hash,
        testutils::Address as _,
        token::{StellarAssetClient, TokenClient},
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        TryFromVal, Val,
    };

    #[contract]
    struct TestAuthUser;

    #[contractimpl]
    impl CustomAccountInterface for TestAuthUser {
        type Signature = ();
        type Error = SwapAdapterError;

        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<Context>,
        ) -> Result<(), SwapAdapterError> {
            Ok(())
        }
    }

    #[contracterror]
    #[derive(Copy, Clone, Debug, Eq, PartialEq)]
    #[repr(u32)]
    enum TestRouterError {
        InvalidPair = 1401,
        InsufficientOutput = 7,
    }

    #[contracttype]
    enum RouterKey {
        TokenA,
        TokenB,
        ResA,
        ResB,
    }

    #[contract]
    struct TestDirectRouter;

    #[contractimpl]
    impl TestDirectRouter {
        pub fn __constructor(e: Env, token_a: Address, token_b: Address, res_a: i128, res_b: i128) {
            e.storage().instance().set(&RouterKey::TokenA, &token_a);
            e.storage().instance().set(&RouterKey::TokenB, &token_b);
            e.storage().instance().set(&RouterKey::ResA, &res_a);
            e.storage().instance().set(&RouterKey::ResB, &res_b);
        }

        pub fn set_reserves(e: Env, res_a: i128, res_b: i128) {
            e.storage().instance().set(&RouterKey::ResA, &res_a);
            e.storage().instance().set(&RouterKey::ResB, &res_b);
        }

        pub fn router_pair_for(e: Env, token_a: Address, token_b: Address) -> Address {
            let a: Address = e.storage().instance().get(&RouterKey::TokenA).unwrap();
            let b: Address = e.storage().instance().get(&RouterKey::TokenB).unwrap();
            if (token_a == a && token_b == b) || (token_a == b && token_b == a) {
                e.current_contract_address()
            } else {
                panic_with_error!(&e, TestRouterError::InvalidPair);
            }
        }

        pub fn swap_exact_tokens_for_tokens(
            e: Env,
            amount_in: i128,
            amount_out_min: i128,
            path: Vec<Address>,
            to: Address,
            _deadline: u64,
        ) -> Result<Vec<i128>, TestRouterError> {
            if path.len() != 2 {
                return Err(TestRouterError::InvalidPair);
            }
            let token_in = path.get_unchecked(0);
            let token_out = path.get_unchecked(1);
            let a: Address = e.storage().instance().get(&RouterKey::TokenA).unwrap();
            let b: Address = e.storage().instance().get(&RouterKey::TokenB).unwrap();
            let mut res_a: i128 = e.storage().instance().get(&RouterKey::ResA).unwrap();
            let mut res_b: i128 = e.storage().instance().get(&RouterKey::ResB).unwrap();

            let (res_in, res_out, a_to_b) = if token_in == a && token_out == b {
                (res_a, res_b, true)
            } else if token_in == b && token_out == a {
                (res_b, res_a, false)
            } else {
                return Err(TestRouterError::InvalidPair);
            };

            let amt_in_with_fee = amount_in * 9_970;
            let num = amt_in_with_fee * res_out;
            let den = res_in * 10_000 + amt_in_with_fee;
            let amount_out = num / den;
            if amount_out < amount_out_min || amount_out <= 0 {
                return Err(TestRouterError::InsufficientOutput);
            }

            let me = e.current_contract_address();
            TokenClient::new(&e, &token_in).transfer(&to, &me, &amount_in);
            TokenClient::new(&e, &token_out).transfer(&me, &to, &amount_out);

            if a_to_b {
                res_a += amount_in;
                res_b -= amount_out;
            } else {
                res_b += amount_in;
                res_a -= amount_out;
            }
            e.storage().instance().set(&RouterKey::ResA, &res_a);
            e.storage().instance().set(&RouterKey::ResB, &res_b);
            Ok(Vec::from_array(&e, [amount_in, amount_out]))
        }
    }

    #[contracttype]
    enum TestGuardKey {
        Prices(Address),
    }

    #[contract]
    struct TestOracleGuard;

    #[contractimpl]
    impl TestOracleGuard {
        pub fn set_price(e: Env, asset: Address, p_14: i128) {
            let p = AdapterOraclePrice {
                p_ref_14: p_14,
                p_sec_14: p_14,
                p_min_14: p_14,
                p_max_14: p_14,
                ts_ref: 1_000,
                ts_sec: 1_000,
            };
            e.storage().instance().set(&TestGuardKey::Prices(asset), &p);
        }

        pub fn validate_price(e: Env, asset: Asset) -> AdapterOraclePrice {
            match asset {
                Asset::Stellar(addr) => e
                    .storage()
                    .instance()
                    .get(&TestGuardKey::Prices(addr))
                    .expect("missing test price"),
                Asset::Other(_) => panic!("unsupported asset"),
            }
        }
    }

    fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        ScVal::try_from_val(e, &v.into_val(e)).unwrap()
    }

    fn fn_inv(
        contract: &Address,
        fn_name: &str,
        args: std::vec::Vec<ScVal>,
        sub: std::vec::Vec<SorobanAuthorizedInvocation>,
    ) -> SorobanAuthorizedInvocation {
        SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: contract.into(),
                function_name: fn_name.try_into().unwrap(),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: sub.try_into().unwrap_or_else(|_| VecM::default()),
        }
    }

    fn auth_entry(
        user: &Address,
        nonce: i64,
        root_invocation: SorobanAuthorizedInvocation,
    ) -> SorobanAuthorizationEntry {
        let e = user.env();
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: user.into(),
                nonce,
                signature_expiration_ledger: 2_000,
                signature: to_scval(e, ()),
            }),
            root_invocation,
        }
    }

    struct Fixture {
        e: Env,
        user: Address,
        xlm: Address,
        usdc: Address,
        other: Address,
        router: Address,
        guard: Address,
        adapter: Address,
    }

    fn setup_fixture(backend: SwapBackend) -> Fixture {
        let e = Env::default();
        let admin = Address::generate(&e);
        let user = e.register(TestAuthUser, ());
        let xlm = e
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let usdc = e
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let other = e.register_stellar_asset_contract_v2(admin).address();

        let guard = e.register(TestOracleGuard, ());
        // Seed $0.138/XLM and $1.00/USDC
        let guard_client = TestOracleGuardClient::new(&e, &guard);
        guard_client.set_price(&xlm, &13_800_000_000_000i128);
        guard_client.set_price(&usdc, &100_000_000_000_000i128);

        // Deep router pool: 100,000,000 XLM and 13,800,000 USDC
        let res_xlm = 1_000_000_000_000_000i128;
        let res_usdc = 138_000_000_000_000i128;
        let router = e.register(
            TestDirectRouter,
            (xlm.clone(), usdc.clone(), res_xlm, res_usdc),
        );
        let adapter = e.register(
            SwapAdapter,
            (backend, router.clone(), guard.clone(), 500i128),
        );

        e.mock_all_auths();
        StellarAssetClient::new(&e, &xlm).mint(&router, &res_xlm);
        StellarAssetClient::new(&e, &usdc).mint(&router, &res_usdc);
        StellarAssetClient::new(&e, &xlm).mint(&user, &1_000_000_000_000i128);
        e.set_auths(&[]);

        Fixture {
            e,
            user,
            xlm,
            usdc,
            other,
            router,
            guard,
            adapter,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn build_swap_auth(
        f: &Fixture,
        token_in: &Address,
        token_out: &Address,
        amount_in: i128,
        min_out: i128,
        deadline: u64,
        nonce: i64,
        with_transfer_sub: bool,
    ) -> SorobanAuthorizationEntry {
        let e = &f.e;
        let subs = if with_transfer_sub {
            std::vec![fn_inv(
                token_in,
                "transfer",
                std::vec![
                    to_scval(e, f.user.clone()),
                    to_scval(e, f.adapter.clone()),
                    to_scval(e, amount_in),
                ],
                std::vec![],
            )]
        } else {
            std::vec![]
        };
        let inv = fn_inv(
            &f.adapter,
            "swap_exact_in",
            std::vec![
                to_scval(e, f.user.clone()),
                to_scval(e, token_in.clone()),
                to_scval(e, token_out.clone()),
                to_scval(e, amount_in),
                to_scval(e, min_out),
                to_scval(e, deadline),
            ],
            subs,
        );
        auth_entry(&f.user, nonce, inv)
    }

    #[test]
    fn swap_adapter_same_token_reverts() {
        let f = setup_fixture(SwapBackend::SoroswapRouterDirect);
        let e = &f.e;
        let client = SwapAdapterClient::new(e, &f.adapter);

        // Negative auth check: missing auth must fail before contract error
        e.set_auths(&[]);
        assert!(client
            .try_swap_exact_in(&f.user, &f.xlm, &f.xlm, &100_000_000, &0, &9_999)
            .is_err());

        // Real auth: same token reverts with SameToken (#3)
        let entry = build_swap_auth(&f, &f.xlm, &f.xlm, 100_000_000, 0, 9_999, 1, false);
        e.set_auths(&[entry]);
        let res = client.try_swap_exact_in(&f.user, &f.xlm, &f.xlm, &100_000_000, &0, &9_999);
        assert_eq!(res, Err(Ok(SwapAdapterError::SameToken)));
    }

    #[test]
    fn swap_adapter_router_direct_succeeds_with_10_xlm_to_usdc() {
        let f = setup_fixture(SwapBackend::SoroswapRouterDirect);
        let e = &f.e;
        let client = SwapAdapterClient::new(e, &f.adapter);
        let amount_in = 100_000_000i128; // 10 XLM
        let min_out = 13_110_000i128; // >= oracle floor ($1.38 * 0.95 = 1.311 USDC)

        // Negative auth check: missing auth must fail
        e.set_auths(&[]);
        assert!(client
            .try_swap_exact_in(&f.user, &f.xlm, &f.usdc, &amount_in, &min_out, &9_999)
            .is_err());

        let usdc_token = TokenClient::new(e, &f.usdc);
        let xlm_token = TokenClient::new(e, &f.xlm);
        let xlm_before = xlm_token.balance(&f.user);

        let entry = build_swap_auth(&f, &f.xlm, &f.usdc, amount_in, min_out, 9_999, 2, true);
        e.set_auths(&[entry]);
        let out = client.swap_exact_in(&f.user, &f.xlm, &f.usdc, &amount_in, &min_out, &9_999);
        assert!(out >= min_out, "expected out >= {min_out}, got {out}");
        assert_eq!(usdc_token.balance(&f.user), out);
        assert_eq!(xlm_token.balance(&f.user), xlm_before - amount_in);
    }

    #[test]
    fn swap_adapter_router_direct_thin_pool_insufficient_output_fails() {
        let f = setup_fixture(SwapBackend::SoroswapRouterDirect);
        let e = &f.e;

        // Shrink router reserves so 10 XLM experiences heavy slippage below min_out
        e.mock_all_auths();
        TestDirectRouterClient::new(e, &f.router).set_reserves(&200_000_000, &27_600_000);
        e.set_auths(&[]);

        let amount_in = 100_000_000i128;
        let min_out = 13_110_000i128;
        let client = SwapAdapterClient::new(e, &f.adapter);
        let xlm_token = TokenClient::new(e, &f.xlm);
        let xlm_before = xlm_token.balance(&f.user);

        let entry = build_swap_auth(&f, &f.xlm, &f.usdc, amount_in, min_out, 9_999, 3, true);
        e.set_auths(&[entry]);
        let res = client.try_swap_exact_in(&f.user, &f.xlm, &f.usdc, &amount_in, &min_out, &9_999);
        assert_eq!(res, Err(Ok(SwapAdapterError::InsufficientOutput)));
        assert_eq!(xlm_token.balance(&f.user), xlm_before);
    }

    #[test]
    fn swap_adapter_rejects_min_out_below_oracle_floor() {
        let f = setup_fixture(SwapBackend::SoroswapRouterDirect);
        let e = &f.e;
        let client = SwapAdapterClient::new(e, &f.adapter);

        let entry = build_swap_auth(&f, &f.xlm, &f.usdc, 100_000_000, 0, 9_999, 4, false);
        e.set_auths(&[entry]);
        let res = client.try_swap_exact_in(&f.user, &f.xlm, &f.usdc, &100_000_000, &0, &9_999);
        assert_eq!(res, Err(Ok(SwapAdapterError::OracleFloorViolation)));
    }

    #[test]
    fn swap_adapter_rejects_missing_direct_pair_bad_route() {
        let f = setup_fixture(SwapBackend::SoroswapRouterDirect);
        let e = &f.e;
        TestOracleGuardClient::new(e, &f.guard).set_price(&f.other, &100_000_000_000_000i128);
        let client = SwapAdapterClient::new(e, &f.adapter);

        let entry = build_swap_auth(
            &f,
            &f.xlm,
            &f.other,
            100_000_000,
            13_110_000,
            9_999,
            5,
            false,
        );
        e.set_auths(&[entry]);
        let res =
            client.try_swap_exact_in(&f.user, &f.xlm, &f.other, &100_000_000, &13_110_000, &9_999);
        assert_eq!(res, Err(Ok(SwapAdapterError::BadRoute)));
    }

    #[test]
    fn swap_adapter_aggregator_v3_returns_unsupported() {
        let f = setup_fixture(SwapBackend::SoroswapAggregatorV3);
        let e = &f.e;
        let client = SwapAdapterClient::new(e, &f.adapter);

        let entry = build_swap_auth(
            &f,
            &f.xlm,
            &f.usdc,
            100_000_000,
            13_110_000,
            9_999,
            6,
            false,
        );
        e.set_auths(&[entry]);
        let res =
            client.try_swap_exact_in(&f.user, &f.xlm, &f.usdc, &100_000_000, &13_110_000, &9_999);
        assert_eq!(res, Err(Ok(SwapAdapterError::Unsupported)));
    }
}
