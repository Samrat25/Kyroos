#![no_std]

use kyroos_common::sep40::{Asset, PriceData as Sep40PriceData};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Env, Map, String,
    Vec, U256,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contractclient(name = "RedStoneMultiFeedClient")]
pub trait RedStoneMultiFeedInterface {
    fn read_price_data_for_feed(env: &Env, feed_id: String) -> RedStonePriceData;
    fn read_price_history(env: &Env, feed_id: String, limit: u32) -> Vec<RedStonePriceData>;
}

#[contracttype]
#[derive(Clone)]
pub enum AdapterKey {
    RedStone,
    SourceDecimals,
    Feeds,
    FeedList,
}

const TARGET_DECIMALS: u32 = 14;
const DEFAULT_RESOLUTION_SECS: u32 = 300;

#[contract]
pub struct RedStoneSep40Adapter;

fn convert_price_data(
    _e: &Env,
    raw: &RedStonePriceData,
    source_decimals: u32,
) -> Option<Sep40PriceData> {
    let raw_u128 = raw.price.to_u128()?;
    let raw_i128 = i128::try_from(raw_u128).ok()?;
    if raw_i128 <= 0 {
        return None;
    }
    let scaled = if source_decimals < TARGET_DECIMALS {
        let factor = 10_i128.checked_pow(TARGET_DECIMALS - source_decimals)?;
        raw_i128.checked_mul(factor)?
    } else if source_decimals > TARGET_DECIMALS {
        let factor = 10_i128.checked_pow(source_decimals - TARGET_DECIMALS)?;
        raw_i128 / factor
    } else {
        raw_i128
    };
    // RedStone Testnet Multi-Feed timestamps are in milliseconds; SEP-40 uses seconds.
    let ts_secs = if raw.package_timestamp > 10_000_000_000 {
        raw.package_timestamp / 1000
    } else {
        raw.package_timestamp
    };
    Some(Sep40PriceData {
        price: scaled,
        timestamp: ts_secs,
    })
}

fn lookup_feed_id(e: &Env, asset: &Asset) -> Option<String> {
    let feeds: Map<Address, String> = e.storage().instance().get(&AdapterKey::Feeds)?;
    match asset {
        Asset::Stellar(addr) => feeds.get(addr.clone()),
        Asset::Other(sym) => {
            let sym_feeds: Option<Map<soroban_sdk::Symbol, String>> =
                e.storage().instance().get(&AdapterKey::FeedList);
            sym_feeds.and_then(|m| m.get(sym.clone()))
        }
    }
}

#[contractimpl]
impl RedStoneSep40Adapter {
    pub fn __constructor(
        e: Env,
        redstone: Address,
        source_decimals: u32,
        feeds: Map<Address, String>,
    ) {
        if cfg!(any(
            target_family = "wasm",
            not(any(test, feature = "native-fixtures"))
        )) {
            use kyroos_common::market as pin;
            assert!(
                redstone == pin::redstone(&e)
                    && source_decimals == 8
                    && feeds.len() == 2
                    && feeds.get(pin::xlm(&e)) == Some(String::from_str(&e, "XLM"))
                    && feeds.get(pin::usdc(&e)) == Some(String::from_str(&e, "USDC")),
                "invalid source or asset"
            );
        }
        e.storage().instance().set(&AdapterKey::RedStone, &redstone);
        e.storage()
            .instance()
            .set(&AdapterKey::SourceDecimals, &source_decimals);
        e.storage().instance().set(&AdapterKey::Feeds, &feeds);
    }

    pub fn base(_e: Env) -> Asset {
        Asset::Other(symbol_short!("USD"))
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        let feeds: Map<Address, String> = e
            .storage()
            .instance()
            .get(&AdapterKey::Feeds)
            .unwrap_or_else(|| Map::new(&e));
        let mut out = Vec::new(&e);
        for addr in feeds.keys() {
            out.push_back(Asset::Stellar(addr));
        }
        out
    }

    pub fn decimals(_e: Env) -> u32 {
        TARGET_DECIMALS
    }

    pub fn resolution(_e: Env) -> u32 {
        DEFAULT_RESOLUTION_SECS
    }

    /// Pure SEP-40 `lastprice` facade over RedStone Multi-Feed Adapter.
    pub fn lastprice(e: Env, asset: Asset) -> Option<Sep40PriceData> {
        let feed_id = lookup_feed_id(&e, &asset)?;
        let redstone: Address = e.storage().instance().get(&AdapterKey::RedStone)?;
        let source_decimals: u32 = e.storage().instance().get(&AdapterKey::SourceDecimals)?;
        let client = RedStoneMultiFeedClient::new(&e, &redstone);
        let raw = client
            .try_read_price_data_for_feed(&feed_id)
            .ok()
            .and_then(|r| r.ok())?;
        convert_price_data(&e, &raw, source_decimals)
    }

    /// Pure SEP-40 `prices` facade returning recent RedStone history.
    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<Sep40PriceData>> {
        if records == 0 {
            return None;
        }
        let feed_id = lookup_feed_id(&e, &asset)?;
        let redstone: Address = e.storage().instance().get(&AdapterKey::RedStone)?;
        let source_decimals: u32 = e.storage().instance().get(&AdapterKey::SourceDecimals)?;
        let client = RedStoneMultiFeedClient::new(&e, &redstone);
        let hist = client
            .try_read_price_history(&feed_id, &records)
            .ok()
            .and_then(|r| r.ok())?;
        if hist.is_empty() {
            return None;
        }
        let mut out = Vec::new(&e);
        for item in hist.iter() {
            out.push_back(convert_price_data(&e, &item, source_decimals)?);
        }
        Some(out)
    }

    pub fn price(e: Env, asset: Asset, _timestamp: u64) -> Option<Sep40PriceData> {
        Self::lastprice(e, asset)
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{testutils::Address as _, Env};

    #[contract]
    struct FailingRedStoneFeed;

    #[contractimpl]
    impl FailingRedStoneFeed {
        pub fn read_price_data_for_feed(_e: Env, _feed_id: String) -> RedStonePriceData {
            panic!("upstream redstone unavailable");
        }

        pub fn read_price_history(
            _e: Env,
            _feed_id: String,
            _limit: u32,
        ) -> Vec<RedStonePriceData> {
            panic!("upstream redstone history unavailable");
        }
    }

    #[test]
    fn redstone_adapter_returns_none_cleanly_when_upstream_reverts() {
        let e = Env::default();
        let xlm = Address::generate(&e);
        let rs = e.register(FailingRedStoneFeed, ());
        let mut feeds = Map::new(&e);
        feeds.set(xlm.clone(), String::from_str(&e, "XLM"));
        let adapter = e.register(RedStoneSep40Adapter, (rs, 8u32, feeds));
        let client = RedStoneSep40AdapterClient::new(&e, &adapter);

        assert_eq!(client.lastprice(&Asset::Stellar(xlm.clone())), None);
        assert_eq!(client.prices(&Asset::Stellar(xlm), &6), None);
    }
}
