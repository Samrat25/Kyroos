use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "Sep40Client")]
pub trait PriceFeedTrait {
    fn base(e: &Env) -> Asset;
    fn assets(e: &Env) -> Vec<Asset>;
    fn decimals(e: &Env) -> u32;
    fn resolution(e: &Env) -> u32;
    fn price(e: &Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn prices(e: &Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
    fn lastprice(e: &Env, asset: Asset) -> Option<PriceData>;
}
