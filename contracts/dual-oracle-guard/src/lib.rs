#![no_std]

use kyroos_common::{
    math::check_oracle_band,
    sep40::{Asset, PriceData, Sep40Client},
};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Map, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DualOracleError {
    ReflectorStale = 1101,
    SecondaryStale = 1102,
    InsufficientTicks = 1103,
    InvalidPrice = 1104,
    OracleDivergence = 1105,
    NotInitialized = 1106,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleConfig {
    pub reflector: Address,
    pub secondary: Address,
    pub max_age_secs: u64,
    pub max_dev_bps: i128,
    pub min_ticks: u32,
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
#[derive(Clone)]
enum GuardKey {
    Config,
    Aliases,
}

const TARGET_DECIMALS: u32 = 14;
const REFLECTOR_RECORDS: u32 = 6;
const MIN_REQUIRED_TICKS: u32 = 6;

fn normalize_ts_secs(raw_ts: u64) -> u64 {
    if raw_ts > 10_000_000_000 {
        raw_ts / 1000
    } else {
        raw_ts
    }
}

fn rescale_to_14(price: i128, decimals: u32) -> Result<i128, DualOracleError> {
    if price <= 0 {
        return Err(DualOracleError::InvalidPrice);
    }
    if decimals == TARGET_DECIMALS {
        return Ok(price);
    }
    if decimals < TARGET_DECIMALS {
        let factor = 10_i128
            .checked_pow(TARGET_DECIMALS - decimals)
            .ok_or(DualOracleError::InvalidPrice)?;
        price
            .checked_mul(factor)
            .ok_or(DualOracleError::InvalidPrice)
    } else {
        let factor = 10_i128
            .checked_pow(decimals - TARGET_DECIMALS)
            .ok_or(DualOracleError::InvalidPrice)?;
        let scaled = price / factor;
        if scaled <= 0 {
            return Err(DualOracleError::InvalidPrice);
        }
        Ok(scaled)
    }
}

/// Computes trimmed median/mean over SEP-40 tick history so 1-2 historical outliers cannot skew valuation.
/// Pure function: no storage writes, no TTL extensions (K2 #44452 anti-TTL-griefing rule).
fn compute_trimmed_twap_14(
    e: &Env,
    ticks: &Vec<PriceData>,
    decimals: u32,
    now_secs: u64,
    max_age_secs: u64,
    min_ticks: u32,
    stale_err: DualOracleError,
) -> Result<(i128, u64), DualOracleError> {
    let n = ticks.len();
    if n < min_ticks || min_ticks < MIN_REQUIRED_TICKS || n == 0 {
        return Err(DualOracleError::InsufficientTicks);
    }

    let mut latest_ts: u64 = 0;
    let mut vals: [i128; 16] = [0; 16];
    let count = (n as usize).min(16);

    for (i, slot) in vals.iter_mut().enumerate().take(count) {
        let tick = ticks
            .get(i as u32)
            .ok_or(DualOracleError::InsufficientTicks)?;
        let scaled = rescale_to_14(tick.price, decimals)?;
        let ts = normalize_ts_secs(tick.timestamp);
        if ts == 0 || ts > now_secs || now_secs - ts > 21_600 {
            return Err(stale_err);
        }
        *slot = scaled;
        if ts > latest_ts {
            latest_ts = ts;
        }
    }

    if now_secs.saturating_sub(latest_ts) > max_age_secs {
        return Err(stale_err);
    }

    // Insertion sort on small fixed slice (count <= 16)
    for i in 1..count {
        let key = vals[i];
        let mut j = i;
        while j > 0 && vals[j - 1] > key {
            vals[j] = vals[j - 1];
            j -= 1;
        }
        vals[j] = key;
    }

    // Trim top and bottom 2 outliers when count >= 6
    let trim = if count >= 6 { 2 } else { 0 };
    let start = trim;
    let end = count - trim;
    let kept = (end - start) as i128;
    let mut sum: i128 = 0;
    for &v in &vals[start..end] {
        sum = sum.checked_add(v).ok_or(DualOracleError::InvalidPrice)?;
    }
    let _ = e;
    Ok((sum / kept, latest_ts))
}

#[contract]
pub struct DualOracleGuard;

#[contractimpl]
impl DualOracleGuard {
    pub fn __constructor(
        e: Env,
        reflector: Address,
        secondary: Address,
        max_age_secs: u64,
        max_dev_bps: i128,
        min_ticks: u32,
        aliases: Map<Address, Asset>,
    ) {
        if !(MIN_REQUIRED_TICKS..=REFLECTOR_RECORDS).contains(&min_ticks) {
            panic!("min_ticks must be in 6..=REFLECTOR_RECORDS");
        }
        if cfg!(any(
            target_family = "wasm",
            test,
            not(feature = "native-fixtures")
        )) {
            use kyroos_common::market as pin;
            use soroban_sdk::symbol_short;
            assert!(
                reflector == pin::reflector(&e) && secondary == pin::adapter(&e),
                "unlisted oracle"
            );
            assert!(
                aliases.len() == 2
                    && aliases.get(pin::xlm(&e)) == Some(Asset::Other(symbol_short!("XLM")))
                    && aliases.get(pin::usdc(&e)) == Some(Asset::Other(symbol_short!("USDC"))),
                "invalid asset map"
            );
            assert!(
                (1..=21600).contains(&max_age_secs) && (1..=300).contains(&max_dev_bps),
                "unsafe guard limits"
            );
        }
        let cfg = OracleConfig {
            reflector,
            secondary,
            max_age_secs,
            max_dev_bps,
            min_ticks,
        };
        e.storage().instance().set(&GuardKey::Config, &cfg);
        e.storage().instance().set(&GuardKey::Aliases, &aliases);
    }

    pub fn get_config(e: Env) -> Result<OracleConfig, DualOracleError> {
        e.storage()
            .instance()
            .get(&GuardKey::Config)
            .ok_or(DualOracleError::NotInitialized)
    }

    pub fn get_aliases(e: Env) -> Map<Address, Asset> {
        e.storage()
            .instance()
            .get(&GuardKey::Aliases)
            .unwrap_or_else(|| Map::new(&e))
    }

    /// Pure fail-closed dual-oracle validation (K-06):
    /// 1. Compare Reflector trimmed TWAP vs RedStone trimmed TWAP via `prices(REFLECTOR_RECORDS)`.
    /// 2. Run a separate wider spot-vs-spot check (`lastprice` vs `lastprice`, 2x `max_dev_bps` band).
    /// NEVER mutates persistent storage or extends TTL (anti-TTL-griefing K2 #44452).
    pub fn validate_price(e: Env, asset: Asset) -> Result<ValidatedPrice, DualOracleError> {
        let cfg = Self::get_config(e.clone())?;
        if !(MIN_REQUIRED_TICKS..=REFLECTOR_RECORDS).contains(&cfg.min_ticks) {
            return Err(DualOracleError::InsufficientTicks);
        }
        let now_secs = e.ledger().timestamp();

        if cfg!(any(
            target_family = "wasm",
            test,
            not(feature = "native-fixtures")
        )) {
            match &asset {
                Asset::Stellar(id) if Self::get_aliases(e.clone()).contains_key(id.clone()) => (),
                _ => return Err(DualOracleError::InvalidPrice),
            }
        }
        let ref_asset = match &asset {
            Asset::Stellar(addr) => Self::get_aliases(e.clone())
                .get(addr.clone())
                .unwrap_or_else(|| asset.clone()),
            Asset::Other(_) => asset.clone(),
        };

        let ref_client = Sep40Client::new(&e, &cfg.reflector);
        let ref_decimals = ref_client.decimals();
        let ref_ticks = ref_client
            .prices(&ref_asset, &REFLECTOR_RECORDS)
            .ok_or(DualOracleError::InsufficientTicks)?;
        let (p_ref_14, ts_ref) = compute_trimmed_twap_14(
            &e,
            &ref_ticks,
            ref_decimals,
            now_secs,
            cfg.max_age_secs,
            cfg.min_ticks,
            DualOracleError::ReflectorStale,
        )?;

        let sec_client = Sep40Client::new(&e, &cfg.secondary);
        let sec_decimals = sec_client.decimals();
        let sec_ticks = sec_client
            .prices(&asset, &REFLECTOR_RECORDS)
            .ok_or(DualOracleError::SecondaryStale)?;
        let (p_sec_14, ts_sec) = compute_trimmed_twap_14(
            &e,
            &sec_ticks,
            sec_decimals,
            now_secs,
            cfg.max_age_secs,
            cfg.min_ticks,
            DualOracleError::SecondaryStale,
        )?;

        if !check_oracle_band(p_ref_14, p_sec_14, cfg.max_dev_bps) {
            return Err(DualOracleError::OracleDivergence);
        }

        // Separate wider spot-vs-spot check (lastprice vs lastprice within 2x max_dev_bps)
        let ref_spot = ref_client
            .lastprice(&ref_asset)
            .ok_or(DualOracleError::ReflectorStale)?;
        let ref_spot_ts = normalize_ts_secs(ref_spot.timestamp);
        if ref_spot_ts == 0
            || ref_spot_ts > now_secs
            || now_secs.saturating_sub(ref_spot_ts) > cfg.max_age_secs
        {
            return Err(DualOracleError::ReflectorStale);
        }
        let p_ref_spot_14 = rescale_to_14(ref_spot.price, ref_decimals)?;

        let sec_spot = sec_client
            .lastprice(&asset)
            .ok_or(DualOracleError::SecondaryStale)?;
        let sec_spot_ts = normalize_ts_secs(sec_spot.timestamp);
        if sec_spot_ts == 0
            || sec_spot_ts > now_secs
            || now_secs.saturating_sub(sec_spot_ts) > cfg.max_age_secs
        {
            return Err(DualOracleError::SecondaryStale);
        }
        let p_sec_spot_14 = rescale_to_14(sec_spot.price, sec_decimals)?;

        let max_spot_dev_bps = cfg.max_dev_bps.saturating_mul(2);
        if !check_oracle_band(p_ref_spot_14, p_sec_spot_14, max_spot_dev_bps) {
            return Err(DualOracleError::OracleDivergence);
        }

        Ok(ValidatedPrice {
            p_ref_14,
            p_sec_14,
            p_min_14: p_ref_14.min(p_sec_14),
            p_max_14: p_ref_14.max(p_sec_14),
            ts_ref,
            ts_sec,
        })
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{
            storage::{Instance as _, Persistent as _},
            Address as _, Ledger as _,
        },
        Symbol,
    };

    #[contracttype]
    enum StubKey {
        Decimals,
        Ticks(Asset),
        Missing,
    }

    #[contract]
    pub struct StubSep40Oracle;

    #[contractimpl]
    impl StubSep40Oracle {
        pub fn __constructor(e: Env, decimals: u32) {
            e.storage().instance().set(&StubKey::Decimals, &decimals);
        }

        pub fn set_ticks(e: Env, asset: Asset, ticks: Vec<PriceData>) {
            e.storage().instance().set(&StubKey::Missing, &false);
            e.storage().persistent().set(&StubKey::Ticks(asset), &ticks);
        }

        pub fn set_missing(e: Env, missing: bool) {
            e.storage().instance().set(&StubKey::Missing, &missing);
        }

        pub fn decimals(e: Env) -> u32 {
            e.storage().instance().get(&StubKey::Decimals).unwrap_or(14)
        }

        pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
            if e.storage()
                .instance()
                .get(&StubKey::Missing)
                .unwrap_or(false)
            {
                return None;
            }
            let ticks: Vec<PriceData> = e.storage().persistent().get(&StubKey::Ticks(asset))?;
            if ticks.is_empty() || records == 0 {
                return None;
            }
            let n = ticks.len();
            let take = records.min(n);
            let mut out = Vec::new(&e);
            for i in (n - take)..n {
                out.push_back(ticks.get_unchecked(i));
            }
            Some(out)
        }

        pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
            if e.storage()
                .instance()
                .get(&StubKey::Missing)
                .unwrap_or(false)
            {
                return None;
            }
            let ticks: Vec<PriceData> = e.storage().persistent().get(&StubKey::Ticks(asset))?;
            if ticks.is_empty() {
                return None;
            }
            ticks.get(ticks.len() - 1)
        }
    }

    fn make_6_ticks(e: &Env, price: i128, latest_ts: u64, step_secs: u64) -> Vec<PriceData> {
        let mut out = Vec::new(e);
        for i in 0..6u64 {
            out.push_back(PriceData {
                price,
                timestamp: latest_ts - (5 - i) * step_secs,
            });
        }
        out
    }

    struct GuardFixture {
        e: Env,
        xlm: Address,
        ref_addr: Address,
        sec_addr: Address,
        guard_addr: Address,
    }

    fn setup_guard(
        ref_dec: u32,
        sec_dec: u32,
        max_age_secs: u64,
        max_dev_bps: i128,
    ) -> GuardFixture {
        let e = Env::default();
        e.ledger().with_mut(|l| {
            l.sequence_number = 500;
            l.timestamp = 1_797_500_000;
        });
        use kyroos_common::market as pin;
        let xlm = pin::xlm(&e);
        let ref_addr = e.register_at(&pin::reflector(&e), StubSep40Oracle, (ref_dec,));
        let sec_addr = e.register_at(&pin::adapter(&e), StubSep40Oracle, (sec_dec,));
        let mut aliases: Map<Address, Asset> = Map::new(&e);
        aliases.set(xlm.clone(), Asset::Other(symbol_short!("XLM")));
        aliases.set(pin::usdc(&e), Asset::Other(symbol_short!("USDC")));
        let guard_addr = e.register(
            DualOracleGuard,
            (
                ref_addr.clone(),
                sec_addr.clone(),
                max_age_secs,
                max_dev_bps,
                6u32,
                aliases,
            ),
        );
        GuardFixture {
            e,
            xlm,
            ref_addr,
            sec_addr,
            guard_addr,
        }
    }

    #[test]
    fn test_14dec_vs_8dec_and_ms_vs_s_normalize_equal() {
        let f = setup_guard(14, 8, 600, 300);
        let now = f.e.ledger().timestamp();
        let ref_oracle = StubSep40OracleClient::new(&f.e, &f.ref_addr);
        let sec_oracle = StubSep40OracleClient::new(&f.e, &f.sec_addr);
        ref_oracle.set_ticks(
            &Asset::Other(symbol_short!("XLM")),
            &make_6_ticks(&f.e, 11_810_000_000_000, now, 300),
        );
        // Secondary uses 8 decimals AND millisecond timestamps
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 11_810_000, now * 1000, 300_000),
        );

        f.e.set_auths(&[]);
        let guard = DualOracleGuardClient::new(&f.e, &f.guard_addr);
        let vp = guard.validate_price(&Asset::Stellar(f.xlm.clone()));
        assert_eq!(vp.p_ref_14, 11_810_000_000_000);
        assert_eq!(vp.p_sec_14, 11_810_000_000_000);
        assert_eq!(vp.ts_ref, now);
        assert_eq!(vp.ts_sec, now);
    }

    #[test]
    fn test_stale_reflector_and_stale_redstone_and_missing_redstone() {
        let f = setup_guard(14, 8, 600, 300);
        let now = f.e.ledger().timestamp();
        let ref_oracle = StubSep40OracleClient::new(&f.e, &f.ref_addr);
        let sec_oracle = StubSep40OracleClient::new(&f.e, &f.sec_addr);

        // Stale Reflector (601s old)
        ref_oracle.set_ticks(
            &Asset::Other(symbol_short!("XLM")),
            &make_6_ticks(&f.e, 12_000_000_000_000, now - 601, 300),
        );
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 12_000_000, now, 300),
        );
        f.e.set_auths(&[]);
        let guard = DualOracleGuardClient::new(&f.e, &f.guard_addr);
        let res_ref_stale = guard.try_validate_price(&Asset::Stellar(f.xlm.clone()));
        assert!(res_ref_stale.is_err());

        // Fresh Reflector, stale RedStone (601s old in ms)
        ref_oracle.set_ticks(
            &Asset::Other(symbol_short!("XLM")),
            &make_6_ticks(&f.e, 12_000_000_000_000, now, 300),
        );
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 12_000_000, (now - 601) * 1000, 300_000),
        );
        let res_sec_stale = guard.try_validate_price(&Asset::Stellar(f.xlm.clone()));
        assert!(res_sec_stale.is_err());

        // Missing RedStone returns error (never OK)
        sec_oracle.set_missing(&true);
        let res_missing = guard.try_validate_price(&Asset::Stellar(f.xlm.clone()));
        assert!(res_missing.is_err());
    }

    #[test]
    fn test_band_edge_passes_and_plus_one_bps_fails() {
        let f = setup_guard(14, 14, 600, 300);
        let now = f.e.ledger().timestamp();
        let ref_oracle = StubSep40OracleClient::new(&f.e, &f.ref_addr);
        let sec_oracle = StubSep40OracleClient::new(&f.e, &f.sec_addr);
        ref_oracle.set_ticks(
            &Asset::Other(symbol_short!("XLM")),
            &make_6_ticks(&f.e, 10_000_000_000_000, now, 300),
        );
        // Exact +300 bps passes
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 10_300_000_000_000, now, 300),
        );
        f.e.set_auths(&[]);
        let guard = DualOracleGuardClient::new(&f.e, &f.guard_addr);
        assert!(guard
            .try_validate_price(&Asset::Stellar(f.xlm.clone()))
            .is_ok());

        // +301 bps fails closed with OracleDivergence
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 10_301_000_000_000, now, 300),
        );
        assert!(guard
            .try_validate_price(&Asset::Stellar(f.xlm.clone()))
            .is_err());
    }

    #[test]
    fn test_yieldblox_two_poisoned_ticks_fails_closed() {
        let f = setup_guard(14, 8, 600, 300);
        let now = f.e.ledger().timestamp();
        let ref_oracle = StubSep40OracleClient::new(&f.e, &f.ref_addr);
        let sec_oracle = StubSep40OracleClient::new(&f.e, &f.sec_addr);

        let mut ticks = Vec::new(&f.e);
        for i in 0..4u64 {
            ticks.push_back(PriceData {
                price: 106_000_000_000_000, // $1.06
                timestamp: now - (5 - i) * 300,
            });
        }
        // Two poisoned ticks at $106.74 on Reflector
        ticks.push_back(PriceData {
            price: 10_674_000_000_000_000,
            timestamp: now - 300,
        });
        ticks.push_back(PriceData {
            price: 10_674_000_000_000_000,
            timestamp: now,
        });
        ref_oracle.set_ticks(&Asset::Other(symbol_short!("XLM")), &ticks);
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 106_000_000, now * 1000, 300_000), // $1.06
        );

        f.e.set_auths(&[]);
        let guard = DualOracleGuardClient::new(&f.e, &f.guard_addr);
        assert!(guard
            .try_validate_price(&Asset::Stellar(f.xlm.clone()))
            .is_err());
    }

    #[test]
    #[should_panic]
    fn test_min_ticks_below_6_rejected() {
        let e = Env::default();
        let ref_addr = Address::generate(&e);
        let sec_addr = Address::generate(&e);
        e.register(
            DualOracleGuard,
            (
                ref_addr,
                sec_addr,
                600u64,
                300i128,
                5u32,
                Map::<Address, Asset>::new(&e),
            ),
        );
    }

    #[test]
    #[should_panic]
    fn test_min_ticks_above_records_rejected() {
        let e = Env::default();
        let ref_addr = Address::generate(&e);
        let sec_addr = Address::generate(&e);
        e.register(
            DualOracleGuard,
            (
                ref_addr,
                sec_addr,
                600u64,
                300i128,
                7u32,
                Map::<Address, Asset>::new(&e),
            ),
        );
    }

    #[test]
    fn test_getter_never_extends_persistent_or_instance_ttl() {
        let f = setup_guard(14, 8, 600, 300);
        let now = f.e.ledger().timestamp();
        let ref_oracle = StubSep40OracleClient::new(&f.e, &f.ref_addr);
        let sec_oracle = StubSep40OracleClient::new(&f.e, &f.sec_addr);
        ref_oracle.set_ticks(
            &Asset::Other(symbol_short!("XLM")),
            &make_6_ticks(&f.e, 12_000_000_000_000, now, 300),
        );
        sec_oracle.set_ticks(
            &Asset::Stellar(f.xlm.clone()),
            &make_6_ticks(&f.e, 12_000_000, now * 1000, 300_000),
        );

        let dummy_key = Symbol::new(&f.e, "k2_probe");
        let (initial_inst_ttl, initial_pers_ttl) = f.e.as_contract(&f.guard_addr, || {
            f.e.storage().persistent().set(&dummy_key, &1u32);
            (
                f.e.storage().instance().get_ttl(),
                f.e.storage().persistent().get_ttl(&dummy_key),
            )
        });

        f.e.ledger().with_mut(|l| l.sequence_number += 50);
        f.e.set_auths(&[]);
        let guard = DualOracleGuardClient::new(&f.e, &f.guard_addr);
        let _ = guard.validate_price(&Asset::Stellar(f.xlm.clone()));

        let (after_inst_ttl, after_pers_ttl) = f.e.as_contract(&f.guard_addr, || {
            (
                f.e.storage().instance().get_ttl(),
                f.e.storage().persistent().get_ttl(&dummy_key),
            )
        });
        assert!(after_inst_ttl <= initial_inst_ttl);
        assert!(after_pers_ttl <= initial_pers_ttl);
    }

    #[test]
    #[should_panic]
    fn real_guard_rejects_unlisted_oracle() {
        let e = Env::default();
        e.set_auths(&[]);
        e.register(
            DualOracleGuard,
            (
                Address::generate(&e),
                Address::generate(&e),
                600u64,
                300i128,
                6u32,
                Map::<Address, Asset>::new(&e),
            ),
        );
    }

    #[test]
    #[should_panic]
    fn real_guard_rejects_alias_to_peg() {
        let f = setup_guard(14, 14, 600, 300);
        let e = &f.e;
        e.set_auths(&[]);
        let mut aliases = DualOracleGuardClient::new(e, &f.guard_addr).get_aliases();
        aliases.set(Address::generate(e), Asset::Other(symbol_short!("USDC")));
        e.register(
            DualOracleGuard,
            (f.ref_addr, f.sec_addr, 600u64, 300i128, 6u32, aliases),
        );
    }

    #[test]
    fn unknown_asset_future_timestamp_and_short_history_fail_closed() {
        let f = setup_guard(14, 14, 600, 300);
        let e = &f.e;
        e.set_auths(&[]);
        let c = DualOracleGuardClient::new(e, &f.guard_addr);
        assert_eq!(
            c.try_validate_price(&Asset::Stellar(Address::generate(e))),
            Err(Ok(DualOracleError::InvalidPrice))
        );
        let src = StubSep40OracleClient::new(e, &f.ref_addr);
        let mut ticks = make_6_ticks(e, 100, e.ledger().timestamp() + 1, 60);
        let sym = Asset::Other(symbol_short!("XLM"));
        src.set_ticks(&sym, &ticks);
        assert_eq!(
            c.try_validate_price(&Asset::Stellar(f.xlm.clone())),
            Err(Ok(DualOracleError::ReflectorStale))
        );
        ticks.pop_back();
        src.set_ticks(&sym, &ticks);
        assert_eq!(
            c.try_validate_price(&Asset::Stellar(f.xlm)),
            Err(Ok(DualOracleError::InsufficientTicks))
        );
    }
}
