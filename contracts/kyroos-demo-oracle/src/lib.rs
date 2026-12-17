#![no_std]

use kyroos_common::sep40::{Asset, PriceData};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env, Vec,
};

const DEMO_DECIMALS: u32 = 7;
const DEMO_RESOLUTION_SECS: u32 = 300;
const MAX_HISTORY_LEN: u32 = 16;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DemoOracleError {
    UnsupportedAsset = 1401,
    InvalidPrice = 1402,
    NotInitialized = 1403,
}

#[contracttype]
#[derive(Clone)]
pub enum DemoOracleKey {
    Admin,
    XlmAsset,
    UsdcAsset,
    Latest(Address),
    History(Address),
}

/// Kyroos-controlled Testnet Demo Oracle implementing Soroban SEP-40 (`decimals = 7`).
/// Testnet demo infrastructure only — never deploy on Mainnet.
#[contract]
pub struct KyroosDemoOracle;

fn require_admin(e: &Env) -> Result<(), DemoOracleError> {
    let admin: Address = e
        .storage()
        .instance()
        .get(&DemoOracleKey::Admin)
        .ok_or(DemoOracleError::NotInitialized)?;
    admin.require_auth();
    Ok(())
}

fn is_supported_addr(e: &Env, addr: &Address) -> Result<bool, DemoOracleError> {
    let xlm: Address = e
        .storage()
        .instance()
        .get(&DemoOracleKey::XlmAsset)
        .ok_or(DemoOracleError::NotInitialized)?;
    let usdc: Address = e
        .storage()
        .instance()
        .get(&DemoOracleKey::UsdcAsset)
        .ok_or(DemoOracleError::NotInitialized)?;
    Ok(*addr == xlm || *addr == usdc)
}

fn resolve_asset_addr(e: &Env, asset: &Asset) -> Option<Address> {
    match asset {
        Asset::Stellar(addr) => {
            if is_supported_addr(e, addr).unwrap_or(false) {
                Some(addr.clone())
            } else {
                None
            }
        }
        Asset::Other(sym) => {
            if *sym == symbol_short!("XLM") {
                e.storage().instance().get(&DemoOracleKey::XlmAsset)
            } else if *sym == symbol_short!("USDC") {
                e.storage().instance().get(&DemoOracleKey::UsdcAsset)
            } else {
                None
            }
        }
    }
}

fn write_asset_price(e: &Env, addr: &Address, price: i128) -> Result<(), DemoOracleError> {
    if !is_supported_addr(e, addr)? {
        return Err(DemoOracleError::UnsupportedAsset);
    }
    if price <= 0 {
        return Err(DemoOracleError::InvalidPrice);
    }
    let entry = PriceData {
        price,
        timestamp: e.ledger().timestamp(),
    };
    e.storage()
        .instance()
        .set(&DemoOracleKey::Latest(addr.clone()), &entry);

    let mut hist: Vec<PriceData> = e
        .storage()
        .instance()
        .get(&DemoOracleKey::History(addr.clone()))
        .unwrap_or_else(|| Vec::new(e));
    let mut updated = Vec::new(e);
    updated.push_back(entry);
    let keep = if hist.len() >= MAX_HISTORY_LEN {
        MAX_HISTORY_LEN - 1
    } else {
        hist.len()
    };
    for i in 0..keep {
        updated.push_back(hist.get(i).unwrap());
    }
    let _ = &mut hist;
    e.storage()
        .instance()
        .set(&DemoOracleKey::History(addr.clone()), &updated);
    Ok(())
}

#[contractimpl]
impl KyroosDemoOracle {
    /// Initializes the Testnet demo oracle with the admin and supported XLM / USDC asset addresses.
    pub fn __constructor(e: Env, admin: Address, xlm_asset: Address, usdc_asset: Address) {
        e.storage().instance().set(&DemoOracleKey::Admin, &admin);
        e.storage()
            .instance()
            .set(&DemoOracleKey::XlmAsset, &xlm_asset);
        e.storage()
            .instance()
            .set(&DemoOracleKey::UsdcAsset, &usdc_asset);
    }

    pub fn base(_e: Env) -> Asset {
        Asset::Other(symbol_short!("USD"))
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        let mut out = Vec::new(&e);
        if let Some(xlm) = e
            .storage()
            .instance()
            .get::<_, Address>(&DemoOracleKey::XlmAsset)
        {
            out.push_back(Asset::Stellar(xlm));
        }
        if let Some(usdc) = e
            .storage()
            .instance()
            .get::<_, Address>(&DemoOracleKey::UsdcAsset)
        {
            out.push_back(Asset::Stellar(usdc));
        }
        out
    }

    pub fn decimals(_e: Env) -> u32 {
        DEMO_DECIMALS
    }

    pub fn resolution(_e: Env) -> u32 {
        DEMO_RESOLUTION_SECS
    }

    pub fn admin(e: Env) -> Option<Address> {
        e.storage().instance().get(&DemoOracleKey::Admin)
    }

    /// Updates a single asset's 7-decimal USD price; callable only by `admin`.
    pub fn set_price(e: Env, asset: Address, price: i128) -> Result<(), DemoOracleError> {
        require_admin(&e)?;
        write_asset_price(&e, &asset, price)
    }

    /// Atomically updates both XLM and USDC 7-decimal USD prices; callable only by `admin`.
    pub fn set_prices(e: Env, xlm_price: i128, usdc_price: i128) -> Result<(), DemoOracleError> {
        require_admin(&e)?;
        let xlm: Address = e
            .storage()
            .instance()
            .get(&DemoOracleKey::XlmAsset)
            .ok_or(DemoOracleError::NotInitialized)?;
        let usdc: Address = e
            .storage()
            .instance()
            .get(&DemoOracleKey::UsdcAsset)
            .ok_or(DemoOracleError::NotInitialized)?;
        write_asset_price(&e, &xlm, xlm_price)?;
        write_asset_price(&e, &usdc, usdc_price)
    }

    /// Seeds `count` staggered historical ticks (`<= 16`, spaced by `resolution = 300s`)
    /// so `DualOracleGuard::validate_price` (`min_ticks = 6`) has valid history immediately.
    pub fn seed_ticks(
        e: Env,
        xlm_price: i128,
        usdc_price: i128,
        count: u32,
    ) -> Result<(), DemoOracleError> {
        require_admin(&e)?;
        if count == 0 || count > MAX_HISTORY_LEN || xlm_price <= 0 || usdc_price <= 0 {
            return Err(DemoOracleError::InvalidPrice);
        }
        let xlm: Address = e
            .storage()
            .instance()
            .get(&DemoOracleKey::XlmAsset)
            .ok_or(DemoOracleError::NotInitialized)?;
        let usdc: Address = e
            .storage()
            .instance()
            .get(&DemoOracleKey::UsdcAsset)
            .ok_or(DemoOracleError::NotInitialized)?;
        let now = e.ledger().timestamp();
        let step = DEMO_RESOLUTION_SECS as u64;
        for (addr, price) in [(xlm, xlm_price), (usdc, usdc_price)] {
            let mut hist = Vec::new(&e);
            for i in 0..count {
                let offset = (i as u64).saturating_mul(step);
                hist.push_back(PriceData {
                    price,
                    timestamp: now.saturating_sub(offset),
                });
            }
            let latest = PriceData {
                price,
                timestamp: now,
            };
            e.storage()
                .instance()
                .set(&DemoOracleKey::Latest(addr.clone()), &latest);
            e.storage()
                .instance()
                .set(&DemoOracleKey::History(addr), &hist);
        }
        Ok(())
    }

    /// Pure SEP-40 `lastprice` getter (no storage writes or TTL extension).
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let addr = resolve_asset_addr(&e, &asset)?;
        e.storage().instance().get(&DemoOracleKey::Latest(addr))
    }

    /// Pure SEP-40 `prices` getter returning newest-first ticks (up to `records`).
    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let addr = resolve_asset_addr(&e, &asset)?;
        let hist: Vec<PriceData> = e.storage().instance().get(&DemoOracleKey::History(addr))?;
        if hist.is_empty() {
            return None;
        }
        let count = if records < hist.len() {
            records
        } else {
            hist.len()
        };
        let mut out = Vec::new(&e);
        for i in 0..count {
            out.push_back(hist.get(i).unwrap());
        }
        Some(out)
    }

    /// Pure SEP-40 `price` getter returning the latest recorded tick at or before `timestamp`.
    pub fn price(e: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let addr = resolve_asset_addr(&e, &asset)?;
        let hist: Vec<PriceData> = e.storage().instance().get(&DemoOracleKey::History(addr))?;
        hist.iter().find(|item| item.timestamp <= timestamp)
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        auth::{Context as AuthContext, CustomAccountInterface},
        crypto::Hash,
        testutils::{Address as _, Ledger},
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        Env, IntoVal, TryFromVal, Val,
    };

    #[contract]
    struct TestAuthAccount;

    #[contractimpl]
    impl CustomAccountInterface for TestAuthAccount {
        type Signature = ();
        type Error = DemoOracleError;

        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<AuthContext>,
        ) -> Result<(), DemoOracleError> {
            Ok(())
        }
    }

    fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        let val: Val = v.into_val(e);
        ScVal::try_from_val(e, &val).unwrap()
    }

    fn set_contract_auth(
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

    struct OracleFixture {
        e: Env,
        admin: Address,
        xlm: Address,
        usdc: Address,
        oracle: Address,
    }

    impl OracleFixture {
        fn setup() -> Self {
            let e = Env::default();
            e.ledger().set_timestamp(1_797_500_000);
            let admin = e.register(TestAuthAccount, ());
            let xlm = Address::generate(&e);
            let usdc = Address::generate(&e);
            let oracle = e.register(KyroosDemoOracle, (admin.clone(), xlm.clone(), usdc.clone()));
            Self {
                e,
                admin,
                xlm,
                usdc,
                oracle,
            }
        }
    }

    #[test]
    fn admin_can_set_price_and_lastprice_returns_price_with_timestamp_and_7_decimals() {
        let f = OracleFixture::setup();
        let client = KyroosDemoOracleClient::new(&f.e, &f.oracle);

        assert_eq!(client.decimals(), 7);
        assert_eq!(client.resolution(), 300);
        assert_eq!(client.base(), Asset::Other(symbol_short!("USD")));
        assert_eq!(client.assets().len(), 2);

        let xlm_p1 = 1_172_351_i128; // $0.1172351 at 7 decimals
        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "set_price",
            std::vec![to_scval(&f.e, &f.xlm), to_scval(&f.e, xlm_p1)],
            1,
        );
        client.set_price(&f.xlm, &xlm_p1);

        let lp_stellar = client
            .lastprice(&Asset::Stellar(f.xlm.clone()))
            .expect("xlm lastprice");
        assert_eq!(
            lp_stellar,
            PriceData {
                price: xlm_p1,
                timestamp: 1_797_500_000
            }
        );
        assert_eq!(
            client.lastprice(&Asset::Other(symbol_short!("XLM"))),
            Some(lp_stellar)
        );

        // Advance ledger time and record a second price tick to verify history + timestamp query
        f.e.ledger().set_timestamp(1_797_500_300);
        let xlm_p2 = 1_180_000_i128;
        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "set_price",
            std::vec![to_scval(&f.e, &f.xlm), to_scval(&f.e, xlm_p2)],
            2,
        );
        client.set_price(&f.xlm, &xlm_p2);

        let hist = client
            .prices(&Asset::Stellar(f.xlm.clone()), &2)
            .expect("prices history");
        assert_eq!(hist.len(), 2);
        assert_eq!(hist.get(0).unwrap().price, xlm_p2);
        assert_eq!(hist.get(1).unwrap().price, xlm_p1);
        assert_eq!(
            client
                .price(&Asset::Stellar(f.xlm.clone()), &1_797_500_100)
                .unwrap()
                .price,
            xlm_p1
        );
    }

    #[test]
    fn non_admin_cannot_set_price() {
        let f = OracleFixture::setup();
        let client = KyroosDemoOracleClient::new(&f.e, &f.oracle);
        let attacker = f.e.register(TestAuthAccount, ());

        set_contract_auth(
            &f.e,
            &attacker,
            &f.oracle,
            "set_price",
            std::vec![to_scval(&f.e, &f.xlm), to_scval(&f.e, 1_000_000_i128)],
            1,
        );
        assert!(client.try_set_price(&f.xlm, &1_000_000_i128).is_err());

        f.e.set_auths(&[]);
        assert!(client.try_set_price(&f.xlm, &1_000_000_i128).is_err());
        assert_eq!(client.lastprice(&Asset::Stellar(f.xlm.clone())), None);
    }

    #[test]
    fn admin_can_set_prices_atomically_and_invalid_inputs_fail() {
        let f = OracleFixture::setup();
        let client = KyroosDemoOracleClient::new(&f.e, &f.oracle);
        let bogus = Address::generate(&f.e);

        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "set_prices",
            std::vec![
                to_scval(&f.e, 1_172_351_i128),
                to_scval(&f.e, 9_998_000_i128)
            ],
            1,
        );
        client.set_prices(&1_172_351_i128, &9_998_000_i128);
        assert_eq!(
            client
                .lastprice(&Asset::Stellar(f.xlm.clone()))
                .unwrap()
                .price,
            1_172_351
        );
        assert_eq!(
            client
                .lastprice(&Asset::Stellar(f.usdc.clone()))
                .unwrap()
                .price,
            9_998_000
        );

        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "set_price",
            std::vec![to_scval(&f.e, &bogus), to_scval(&f.e, 1_000_000_i128)],
            2,
        );
        assert_eq!(
            client.try_set_price(&bogus, &1_000_000_i128),
            Err(Ok(DemoOracleError::UnsupportedAsset))
        );

        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "set_price",
            std::vec![to_scval(&f.e, &f.xlm), to_scval(&f.e, 0_i128)],
            3,
        );
        assert_eq!(
            client.try_set_price(&f.xlm, &0_i128),
            Err(Ok(DemoOracleError::InvalidPrice))
        );
    }

    #[test]
    fn seed_ticks_populates_six_history_ticks_for_dual_oracle_guard_with_real_auth() {
        let f = OracleFixture::setup();
        let client = KyroosDemoOracleClient::new(&f.e, &f.oracle);

        set_contract_auth(
            &f.e,
            &f.admin,
            &f.oracle,
            "seed_ticks",
            std::vec![
                to_scval(&f.e, 1_200_000_i128),
                to_scval(&f.e, 10_000_000_i128),
                to_scval(&f.e, 6u32),
            ],
            1,
        );
        client.seed_ticks(&1_200_000_i128, &10_000_000_i128, &6u32);

        let xlm_hist = client
            .prices(&Asset::Stellar(f.xlm.clone()), &6)
            .expect("6 xlm ticks");
        assert_eq!(xlm_hist.len(), 6);
        assert_eq!(xlm_hist.get(0).unwrap().timestamp, 1_797_500_000);
        assert_eq!(xlm_hist.get(5).unwrap().timestamp, 1_797_500_000 - 5 * 300);

        let usdc_hist = client
            .prices(&Asset::Stellar(f.usdc.clone()), &6)
            .expect("6 usdc ticks");
        assert_eq!(usdc_hist.len(), 6);
    }
}
