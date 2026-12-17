#![no_std]

use kyroos_common::{
    blend::{
        FlashLoan, PoolConfig, Positions, Request, RequestType, Reserve, ReserveConfig, ReserveData,
    },
    math::{compute_pool_hf_7, SCALAR_12, SCALAR_7},
    sep40::{Asset, Sep40Client},
};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env, Map, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 15 * DAY_IN_LEDGERS;
const TTL_BUMP: u32 = 30 * DAY_IN_LEDGERS;

const STATUS_ACTIVE: u32 = 0;
const STATUS_ON_ICE: u32 = 3;
const ONE_HF_7: i128 = 10_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DemoPoolError {
    NotInitialized = 1601,
    UnauthorizedCaller = 1602,
    InvalidAmount = 1603,
    ReserveNotFound = 1604,
    StatusNotAllowed = 1204,
    InsufficientCollateralOrBalance = 1205,
    InvalidPrice = 1210,
}

#[contracttype]
#[derive(Clone)]
pub enum DemoPoolKey {
    Admin,
    Config,
    ReserveList,
    Reserve(Address),
    Positions(Address),
}

fn default_reserve_config(index: u32, c_factor: u32, l_factor: u32) -> ReserveConfig {
    ReserveConfig {
        c_factor,
        decimals: 7,
        enabled: true,
        index,
        l_factor,
        max_util: 9_500_000,
        r_base: 100_000,
        r_one: 400_000,
        r_three: 1_500_000,
        r_two: 600_000,
        reactivity: 20,
        supply_cap: 1_000_000_000_000_000,
        util: 8_000_000,
    }
}

fn default_reserve_data(now: u64) -> ReserveData {
    ReserveData {
        b_rate: SCALAR_12,
        b_supply: 0,
        backstop_credit: 0,
        d_rate: SCALAR_12,
        d_supply: 0,
        ir_mod: SCALAR_7,
        last_time: now,
    }
}

fn load_positions(e: &Env, addr: &Address) -> Positions {
    let key = DemoPoolKey::Positions(addr.clone());
    e.storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Positions {
            collateral: Map::new(e),
            liabilities: Map::new(e),
            supply: Map::new(e),
        })
}

fn save_positions(e: &Env, addr: &Address, pos: &Positions) {
    let key = DemoPoolKey::Positions(addr.clone());
    e.storage().persistent().set(&key, pos);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
}

fn load_reserve(e: &Env, asset: &Address) -> Reserve {
    e.storage()
        .persistent()
        .get(&DemoPoolKey::Reserve(asset.clone()))
        .unwrap_or_else(|| panic_with_error!(e, DemoPoolError::ReserveNotFound))
}

fn save_reserve(e: &Env, asset: &Address, res: &Reserve) {
    let key = DemoPoolKey::Reserve(asset.clone());
    e.storage().persistent().set(&key, res);
    e.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
}

fn scale_to_14(price: i128, decimals: u32) -> i128 {
    if decimals == 14 {
        price
    } else if decimals < 14 {
        price.saturating_mul(10_i128.pow(14 - decimals))
    } else {
        price / 10_i128.pow(decimals - 14)
    }
}

fn check_borrow_hf(e: &Env, cfg: &PoolConfig, pos: &Positions) {
    let reserves: Vec<Address> = e
        .storage()
        .instance()
        .get(&DemoPoolKey::ReserveList)
        .unwrap_or_else(|| Vec::new(e));
    let oracle = Sep40Client::new(e, &cfg.oracle);
    let dec = oracle.decimals();

    let mut col_terms: [(i128, i128, i128); 8] = [(0, 1, 0); 8];
    let mut debt_terms: [(i128, i128, i128); 8] = [(0, 1, 1); 8];
    let mut col_len = 0usize;
    let mut debt_len = 0usize;

    for addr in reserves.iter() {
        let r = load_reserve(e, &addr);
        let c = pos.collateral.get(r.config.index).unwrap_or(0);
        let d = pos.liabilities.get(r.config.index).unwrap_or(0);
        if c > 0 || d > 0 {
            let p_raw = oracle
                .lastprice(&Asset::Stellar(addr.clone()))
                .unwrap_or_else(|| panic_with_error!(e, DemoPoolError::InvalidPrice));
            let p_14 = scale_to_14(p_raw.price, dec);
            if p_14 <= 0 {
                panic_with_error!(e, DemoPoolError::InvalidPrice);
            }
            if c > 0 {
                col_terms[col_len] = (c, p_14, r.config.c_factor as i128);
                col_len += 1;
            }
            if d > 0 {
                debt_terms[debt_len] = (d, p_14, r.config.l_factor as i128);
                debt_len += 1;
            }
        }
    }

    if debt_len > 0 {
        let hf_7 = compute_pool_hf_7(&col_terms[..col_len], &debt_terms[..debt_len])
            .unwrap_or_else(|| {
                panic_with_error!(e, DemoPoolError::InsufficientCollateralOrBalance)
            });
        if hf_7 < ONE_HF_7 {
            panic_with_error!(e, DemoPoolError::InsufficientCollateralOrBalance);
        }
    }
}

/// Blend V2-compatible Testnet Demo Pool supporting Supply/Withdraw/SupplyCollateral/
/// WithdrawCollateral/Borrow/Repay + Status 3 ("On Ice") with exact `kyroos_common::blend` ABI.
/// Strictly Testnet demo infrastructure — never deploy on Mainnet.
#[contract]
pub struct KyroosDemoPool;

#[contractimpl]
impl KyroosDemoPool {
    pub fn __constructor(
        e: Env,
        admin: Address,
        oracle: Address,
        xlm_asset: Address,
        kusdc_asset: Address,
    ) {
        let now = e.ledger().timestamp();
        let cfg = PoolConfig {
            bstop_rate: 1_000_000,
            max_positions: 4,
            min_collateral: 0,
            oracle,
            status: STATUS_ACTIVE,
        };
        e.storage().instance().set(&DemoPoolKey::Admin, &admin);
        e.storage().instance().set(&DemoPoolKey::Config, &cfg);

        let mut list = Vec::new(&e);
        list.push_back(xlm_asset.clone());
        list.push_back(kusdc_asset.clone());
        e.storage().instance().set(&DemoPoolKey::ReserveList, &list);

        // XLM (index 0): 0.75 collateral factor, 0.85 liability factor (headroom for volatile collateral)
        let xlm_res = Reserve {
            asset: xlm_asset.clone(),
            config: default_reserve_config(0, 7_500_000, 8_500_000),
            data: default_reserve_data(now),
            scalar: SCALAR_7,
        };
        // kUSDC (index 1): 0.90 collateral factor, 0.95 liability factor (5.26% stablecoin depeg buffer)
        let usdc_res = Reserve {
            asset: kusdc_asset.clone(),
            config: default_reserve_config(1, 9_000_000, 9_500_000),
            data: default_reserve_data(now),
            scalar: SCALAR_7,
        };
        save_reserve(&e, &xlm_asset, &xlm_res);
        save_reserve(&e, &kusdc_asset, &usdc_res);
        e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
    }

    pub fn get_config(e: Env) -> PoolConfig {
        e.storage()
            .instance()
            .get(&DemoPoolKey::Config)
            .unwrap_or_else(|| panic_with_error!(&e, DemoPoolError::NotInitialized))
    }

    pub fn get_admin(e: Env) -> Address {
        e.storage()
            .instance()
            .get(&DemoPoolKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&e, DemoPoolError::NotInitialized))
    }

    pub fn get_reserve_list(e: Env) -> Vec<Address> {
        e.storage()
            .instance()
            .get(&DemoPoolKey::ReserveList)
            .unwrap_or_else(|| Vec::new(&e))
    }

    pub fn get_reserve(e: Env, asset: Address) -> Reserve {
        load_reserve(&e, &asset)
    }

    pub fn get_positions(e: Env, address: Address) -> Positions {
        load_positions(&e, &address)
    }

    /// Toggles pool status (e.g. `0` Active vs `3` On Ice); callable only by admin.
    pub fn set_status(e: Env, pool_status: u32) {
        let admin = Self::get_admin(e.clone());
        admin.require_auth();
        let mut cfg = Self::get_config(e.clone());
        cfg.status = pool_status;
        e.storage().instance().set(&DemoPoolKey::Config, &cfg);
        e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
    }

    pub fn submit(
        e: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        from.require_auth();
        if spender != from {
            spender.require_auth();
        }
        e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);

        let cfg = Self::get_config(e.clone());
        let self_addr = e.current_contract_address();
        let mut from_pos = load_positions(&e, &from);
        let same_target = from == to;
        let mut to_pos = if same_target {
            from_pos.clone()
        } else {
            load_positions(&e, &to)
        };
        let mut borrowed = false;

        for req in requests.iter() {
            if req.amount <= 0 {
                panic_with_error!(&e, DemoPoolError::InvalidAmount);
            }
            let mut res = load_reserve(&e, &req.address);
            let idx = res.config.index;
            let tok = TokenClient::new(&e, &req.address);

            if req.request_type == RequestType::Supply as u32 {
                tok.transfer(&spender, &self_addr, &req.amount);
                let prev = to_pos.supply.get(idx).unwrap_or(0);
                to_pos.supply.set(idx, prev + req.amount);
                res.data.b_supply += req.amount;
            } else if req.request_type == RequestType::SupplyCollateral as u32 {
                if cfg.status == STATUS_ON_ICE {
                    panic_with_error!(&e, DemoPoolError::StatusNotAllowed);
                }
                tok.transfer(&spender, &self_addr, &req.amount);
                let prev = to_pos.collateral.get(idx).unwrap_or(0);
                to_pos.collateral.set(idx, prev + req.amount);
                res.data.b_supply += req.amount;
            } else if req.request_type == RequestType::Withdraw as u32 {
                let prev = from_pos.supply.get(idx).unwrap_or(0);
                if prev < req.amount || res.data.b_supply < req.amount {
                    panic_with_error!(&e, DemoPoolError::InsufficientCollateralOrBalance);
                }
                from_pos.supply.set(idx, prev - req.amount);
                res.data.b_supply -= req.amount;
                tok.transfer(&self_addr, &to, &req.amount);
            } else if req.request_type == RequestType::WithdrawCollateral as u32 {
                // Allowed even in Status 3 ("On Ice") for Mode B protective unwind.
                let prev = from_pos.collateral.get(idx).unwrap_or(0);
                if prev < req.amount || res.data.b_supply < req.amount {
                    panic_with_error!(&e, DemoPoolError::InsufficientCollateralOrBalance);
                }
                from_pos.collateral.set(idx, prev - req.amount);
                res.data.b_supply -= req.amount;
                tok.transfer(&self_addr, &to, &req.amount);
            } else if req.request_type == RequestType::Borrow as u32 {
                if cfg.status == STATUS_ON_ICE {
                    panic_with_error!(&e, DemoPoolError::StatusNotAllowed);
                }
                borrowed = true;
                let prev = from_pos.liabilities.get(idx).unwrap_or(0);
                from_pos.liabilities.set(idx, prev + req.amount);
                res.data.d_supply += req.amount;
                tok.transfer(&self_addr, &to, &req.amount);
            } else if req.request_type == RequestType::Repay as u32 {
                // Allowed even in Status 3 ("On Ice").
                let prev = to_pos.liabilities.get(idx).unwrap_or(0);
                let repay = req.amount.min(prev);
                if repay > 0 {
                    tok.transfer(&spender, &self_addr, &repay);
                    to_pos.liabilities.set(idx, prev - repay);
                    res.data.d_supply -= repay;
                }
            } else {
                panic_with_error!(&e, DemoPoolError::StatusNotAllowed);
            }

            if same_target {
                if req.request_type == RequestType::Supply as u32
                    || req.request_type == RequestType::SupplyCollateral as u32
                    || req.request_type == RequestType::Repay as u32
                {
                    from_pos = to_pos.clone();
                } else {
                    to_pos = from_pos.clone();
                }
            }
            save_reserve(&e, &req.address, &res);
        }

        if borrowed {
            check_borrow_hf(&e, &cfg, &from_pos);
        }

        save_positions(&e, &from, &from_pos);
        if !same_target {
            save_positions(&e, &to, &to_pos);
        }
        from_pos
    }

    pub fn flash_loan(
        e: Env,
        _from: Address,
        _flash_loan: FlashLoan,
        _requests: Vec<Request>,
    ) -> Positions {
        let cfg = Self::get_config(e.clone());
        if cfg.status == STATUS_ON_ICE {
            panic_with_error!(&e, DemoPoolError::StatusNotAllowed);
        }
        panic_with_error!(&e, DemoPoolError::StatusNotAllowed);
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use kyroos_common::blend::BlendPoolClient;
    use soroban_sdk::{
        auth::{Context as AuthContext, CustomAccountInterface},
        crypto::Hash,
        testutils::Address as _,
        token::StellarAssetClient,
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        Address, Env, IntoVal, String, TryFromVal, Val, Vec,
    };

    #[contract]
    struct RealAuthAcct;

    #[contractimpl]
    impl CustomAccountInterface for RealAuthAcct {
        type Signature = ();
        type Error = DemoPoolError;
        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<AuthContext>,
        ) -> Result<(), DemoPoolError> {
            Ok(())
        }
    }

    #[contract]
    struct StubPoolOracle;

    #[contractimpl]
    impl StubPoolOracle {
        pub fn decimals(_e: Env) -> u32 {
            7
        }
        pub fn lastprice(e: Env, asset: Asset) -> Option<kyroos_common::sep40::PriceData> {
            let _ = asset;
            Some(kyroos_common::sep40::PriceData {
                price: 10_000_000, // $1.00 for deterministic test convenience; overridable per reserve below
                timestamp: e.ledger().timestamp(),
            })
        }
    }

    #[test]
    fn kyroos_demo_pool_matches_blend_pool_client_interface_and_types() {
        let e = Env::default();
        e.mock_all_auths();

        let admin = Address::generate(&e);
        let user = Address::generate(&e);
        let xlm_sac = e.register_stellar_asset_contract_v2(admin.clone());
        let kusdc_sac = e.register_stellar_asset_contract_v2(admin.clone());
        let xlm = xlm_sac.address();
        let kusdc = kusdc_sac.address();
        let oracle = e.register(StubPoolOracle, ());

        StellarAssetClient::new(&e, &xlm).mint(&user, &10_000_000_000);
        StellarAssetClient::new(&e, &kusdc).mint(&admin, &100_000_000_000);

        let pool = e.register(
            KyroosDemoPool,
            (admin.clone(), oracle, xlm.clone(), kusdc.clone()),
        );

        // Exercise through `kyroos_common::blend::BlendPoolClient` — exact ABI used by KyroosProtector
        let blend = BlendPoolClient::new(&e, &pool);
        let cfg = blend.get_config();
        assert_eq!(cfg.status, 0);
        let list = blend.get_reserve_list();
        assert_eq!(list.len(), 2);

        let r_xlm = blend.get_reserve(&xlm);
        let r_usdc = blend.get_reserve(&kusdc);
        assert_eq!(r_xlm.config.c_factor, 7_500_000);
        assert_eq!(r_xlm.config.l_factor, 8_500_000);
        assert_eq!(r_usdc.config.c_factor, 9_000_000);
        assert_eq!(r_usdc.config.l_factor, 9_500_000);

        // Admin seeds kUSDC supply
        let mut s_reqs = Vec::new(&e);
        s_reqs.push_back(Request {
            address: kusdc.clone(),
            amount: 50_000_000_000,
            request_type: RequestType::Supply as u32,
        });
        blend.submit(&admin, &admin, &admin, &s_reqs);

        // User supplies collateral & borrows
        let mut b_reqs = Vec::new(&e);
        b_reqs.push_back(Request {
            address: xlm.clone(),
            amount: 5_000_000_000,
            request_type: RequestType::SupplyCollateral as u32,
        });
        b_reqs.push_back(Request {
            address: kusdc.clone(),
            amount: 1_000_000_000,
            request_type: RequestType::Borrow as u32,
        });
        let pos = blend.submit(&user, &user, &user, &b_reqs);
        assert_eq!(pos.collateral.get(0).unwrap(), 5_000_000_000);
        assert_eq!(pos.liabilities.get(1).unwrap(), 1_000_000_000);

        // Toggle Status 3 ("On Ice"): borrow reverts while WithdrawCollateral + Repay succeed
        KyroosDemoPoolClient::new(&e, &pool).set_status(&3);
        let mut blocked = Vec::new(&e);
        blocked.push_back(Request {
            address: kusdc.clone(),
            amount: 100_000_000,
            request_type: RequestType::Borrow as u32,
        });
        assert!(blend.try_submit(&user, &user, &user, &blocked).is_err());

        let mut unwind = Vec::new(&e);
        unwind.push_back(Request {
            address: xlm.clone(),
            amount: 500_000_000,
            request_type: RequestType::WithdrawCollateral as u32,
        });
        unwind.push_back(Request {
            address: kusdc.clone(),
            amount: 500_000_000,
            request_type: RequestType::Repay as u32,
        });
        let after = blend.submit(&user, &user, &user, &unwind);
        assert_eq!(after.collateral.get(0).unwrap(), 4_500_000_000);
        assert_eq!(after.liabilities.get(1).unwrap(), 500_000_000);
        let _ = String::from_str(&e, "ok");
    }

    #[test]
    fn set_status_and_submit_reject_unauthorized_callers_with_real_auth() {
        let e = Env::default();
        let admin = e.register(RealAuthAcct, ());
        let attacker = e.register(RealAuthAcct, ());
        let user = e.register(RealAuthAcct, ());
        let xlm = Address::generate(&e);
        let kusdc = Address::generate(&e);
        let oracle = e.register(StubPoolOracle, ());
        let pool = e.register(KyroosDemoPool, (admin.clone(), oracle, xlm, kusdc.clone()));
        let client = KyroosDemoPoolClient::new(&e, &pool);

        let val_3: Val = 3u32.into_val(&e);
        let arg_3 = ScVal::try_from_val(&e, &val_3).unwrap();
        let bad_auth = SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: attacker.into(),
                nonce: 1,
                signature_expiration_ledger: 2_000,
                signature: ScVal::Void,
            }),
            root_invocation: SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                    contract_address: pool.clone().into(),
                    function_name: "set_status".try_into().unwrap(),
                    args: std::vec![arg_3.clone()].try_into().unwrap(),
                }),
                sub_invocations: VecM::default(),
            },
        };
        e.set_auths(&[bad_auth]);
        assert!(client.try_set_status(&3).is_err());

        let good_auth = SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: admin.into(),
                nonce: 2,
                signature_expiration_ledger: 2_000,
                signature: ScVal::Void,
            }),
            root_invocation: SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                    contract_address: pool.into(),
                    function_name: "set_status".try_into().unwrap(),
                    args: std::vec![arg_3].try_into().unwrap(),
                }),
                sub_invocations: VecM::default(),
            },
        };
        e.set_auths(&[good_auth]);
        client.set_status(&3);
        assert_eq!(client.get_config().status, 3);

        // Unauthorized submit with empty auth fails
        e.set_auths(&[]);
        let mut reqs = Vec::new(&e);
        reqs.push_back(Request {
            address: kusdc,
            amount: 100,
            request_type: RequestType::Supply as u32,
        });
        assert!(client.try_submit(&user, &user, &user, &reqs).is_err());
    }
}
