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
        Ok(price / factor)
    }
}

/// Computes trimmed median/mean over SEP-40 tick history so 1-2 poisoned ticks cannot skew valuation.
/// Pure function: no storage writes, no TTL extensions (K2 #44452 anti-TTL-griefing rule).
fn compute_trimmed_twap_14(
    e: &Env,
    ticks: &Vec<PriceData>,
    decimals: u32,
    now_secs: u64,
    max_age_secs: u64,
    min_ticks: u32,
) -> Result<(i128, u64), DualOracleError> {
    let n = ticks.len();
    if n < min_ticks || n == 0 {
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
        *slot = scaled;
        if tick.timestamp > latest_ts {
            latest_ts = tick.timestamp;
        }
    }

    if now_secs.saturating_sub(latest_ts) > max_age_secs {
        return Err(DualOracleError::ReflectorStale);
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

    // Trim top and bottom 1 (or 2 when count >= 6) outliers so 1-2 YieldBlox-style spikes are discarded.
    let trim = if count >= 6 {
        2
    } else if count >= 4 {
        1
    } else {
        0
    };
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

    /// Pure fail-closed dual-oracle validation.
    /// NEVER mutates persistent storage or extends TTL (anti-TTL-griefing K2 #44452).
    pub fn validate_price(e: Env, asset: Asset) -> Result<ValidatedPrice, DualOracleError> {
        let cfg = Self::get_config(e.clone())?;
        let now_secs = e.ledger().timestamp();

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
        )?;

        let sec_client = Sep40Client::new(&e, &cfg.secondary);
        let sec_decimals = sec_client.decimals();
        let sec_last = sec_client
            .lastprice(&asset)
            .ok_or(DualOracleError::SecondaryStale)?;
        if now_secs.saturating_sub(sec_last.timestamp) > cfg.max_age_secs {
            return Err(DualOracleError::SecondaryStale);
        }
        let p_sec_14 = rescale_to_14(sec_last.price, sec_decimals)?;

        if !check_oracle_band(p_ref_14, p_sec_14, cfg.max_dev_bps) {
            return Err(DualOracleError::OracleDivergence);
        }

        Ok(ValidatedPrice {
            p_ref_14,
            p_sec_14,
            p_min_14: p_ref_14.min(p_sec_14),
            p_max_14: p_ref_14.max(p_sec_14),
            ts_ref,
            ts_sec: sec_last.timestamp,
        })
    }
}
