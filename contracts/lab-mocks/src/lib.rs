#![no_std]

use kyroos_common::{
    blend::{FlashLoan, PoolConfig, Positions, Request, RequestType, Reserve},
    math::{
        b_tokens_burned_ceil, compute_pool_hf_7, d_tokens_burned_floor,
        underlying_collateral_floor, underlying_debt_ceil, SCALAR_12, SCALAR_7,
    },
    sep40::{Asset, PriceData, Sep40Client},
};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    panic_with_error, symbol_short,
    token::TokenClient,
    Address, BytesN, Env, Map, String, Val, Vec, U256,
};
use stellar_accounts::smart_account::{
    do_check_auth, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer,
    SmartAccount, SmartAccountError,
};

// ============================================================
// 1. MockSep40Oracle (Programmable, pure getters)
// ============================================================
#[contracttype]
enum OracleKey {
    Base,
    Prices(Asset),
}

#[contract]
pub struct MockSep40Oracle;

#[contractimpl]
impl MockSep40Oracle {
    pub fn __constructor(e: Env, base: Asset) {
        e.storage().instance().set(&OracleKey::Base, &base);
    }

    pub fn set_prices(e: Env, asset: Asset, ticks: Vec<PriceData>) {
        e.storage()
            .persistent()
            .set(&OracleKey::Prices(asset), &ticks);
    }

    pub fn base(e: Env) -> Asset {
        e.storage()
            .instance()
            .get(&OracleKey::Base)
            .unwrap_or_else(|| Asset::Other(symbol_short!("USD")))
    }

    pub fn assets(e: Env) -> Vec<Asset> {
        Vec::new(&e)
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }

    pub fn resolution(_e: Env) -> u32 {
        300
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let ticks: Vec<PriceData> = e.storage().persistent().get(&OracleKey::Prices(asset))?;
        if ticks.is_empty() {
            return None;
        }
        ticks.get(ticks.len() - 1)
    }

    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let ticks: Vec<PriceData> = e.storage().persistent().get(&OracleKey::Prices(asset))?;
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

    pub fn price(e: Env, asset: Asset, _timestamp: u64) -> Option<PriceData> {
        Self::lastprice(e, asset)
    }
}

// ============================================================
// 2. MockRedStoneMultiFeed (8-decimal ms-timestamp Testnet mock)
// ============================================================
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contracttype]
enum RedStoneKey {
    Feed(soroban_sdk::String),
    History(soroban_sdk::String),
}

#[contract]
pub struct MockRedStoneMultiFeed;

#[contractimpl]
impl MockRedStoneMultiFeed {
    pub fn set_feed(e: Env, feed_id: soroban_sdk::String, price_8: u128, ts_ms: u64) {
        let data = RedStonePriceData {
            package_timestamp: ts_ms,
            price: U256::from_u128(&e, price_8),
            write_timestamp: ts_ms,
        };
        e.storage()
            .persistent()
            .set(&RedStoneKey::Feed(feed_id.clone()), &data);

        let mut hist = Vec::new(&e);
        for i in 0..6u64 {
            let offset_ms = (5 - i) * 300_000;
            let t = ts_ms.saturating_sub(offset_ms);
            hist.push_back(RedStonePriceData {
                package_timestamp: t,
                price: U256::from_u128(&e, price_8),
                write_timestamp: t,
            });
        }
        e.storage()
            .persistent()
            .set(&RedStoneKey::History(feed_id), &hist);
    }

    pub fn set_feed_history(e: Env, feed_id: soroban_sdk::String, ticks: Vec<RedStonePriceData>) {
        if let Some(last) = ticks.last() {
            e.storage()
                .persistent()
                .set(&RedStoneKey::Feed(feed_id.clone()), &last);
        }
        e.storage()
            .persistent()
            .set(&RedStoneKey::History(feed_id), &ticks);
    }

    pub fn read_price_data_for_feed(e: Env, feed_id: soroban_sdk::String) -> RedStonePriceData {
        e.storage()
            .persistent()
            .get(&RedStoneKey::Feed(feed_id))
            .unwrap()
    }

    pub fn read_price_history(
        e: Env,
        feed_id: soroban_sdk::String,
        limit: u32,
    ) -> Vec<RedStonePriceData> {
        if limit == 0 {
            return Vec::new(&e);
        }
        if let Some(hist) = e
            .storage()
            .persistent()
            .get::<RedStoneKey, Vec<RedStonePriceData>>(&RedStoneKey::History(feed_id.clone()))
        {
            let n = hist.len();
            let take = limit.min(n);
            let mut out = Vec::new(&e);
            for i in (n - take)..n {
                out.push_back(hist.get_unchecked(i));
            }
            return out;
        }
        let mut out = Vec::new(&e);
        if let Some(d) = e.storage().persistent().get(&RedStoneKey::Feed(feed_id)) {
            out.push_back(d);
        }
        out
    }
}

// ============================================================
// 3. MockAmm (Constant-Product x*y=k with adjustable liquidity)
// ============================================================
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MockAmmError {
    InsufficientOutput = 7,
    InvalidPair = 1401,
}

#[contracttype]
enum AmmKey {
    TokenA,
    TokenB,
    ResA,
    ResB,
    FeeBps,
}

#[contract]
pub struct MockAmm;

#[contractimpl]
impl MockAmm {
    pub fn __constructor(
        e: Env,
        token_a: Address,
        token_b: Address,
        res_a: i128,
        res_b: i128,
        fee_bps: i128,
    ) {
        e.storage().instance().set(&AmmKey::TokenA, &token_a);
        e.storage().instance().set(&AmmKey::TokenB, &token_b);
        e.storage().instance().set(&AmmKey::ResA, &res_a);
        e.storage().instance().set(&AmmKey::ResB, &res_b);
        e.storage().instance().set(&AmmKey::FeeBps, &fee_bps);
    }

    pub fn set_reserves(e: Env, res_a: i128, res_b: i128) {
        e.storage().instance().set(&AmmKey::ResA, &res_a);
        e.storage().instance().set(&AmmKey::ResB, &res_b);
    }

    pub fn swap_exact_in(
        e: Env,
        user: Address,
        token_in: Address,
        token_out: Address,
        amount_in: i128,
        min_out: i128,
    ) -> Result<i128, MockAmmError> {
        user.require_auth();
        Self::execute_swap(&e, &user, &user, &token_in, &token_out, amount_in, min_out)
    }

    pub fn router_pair_for(e: Env, token_a: Address, token_b: Address) -> Address {
        let a: Address = e.storage().instance().get(&AmmKey::TokenA).unwrap();
        let b: Address = e.storage().instance().get(&AmmKey::TokenB).unwrap();
        if (token_a == a && token_b == b) || (token_a == b && token_b == a) {
            e.current_contract_address()
        } else {
            panic_with_error!(&e, MockAmmError::InvalidPair);
        }
    }

    pub fn swap_exact_tokens_for_tokens(
        e: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        _deadline: u64,
    ) -> Result<Vec<i128>, MockAmmError> {
        if path.len() < 2 {
            return Err(MockAmmError::InvalidPair);
        }
        let token_in = path.get_unchecked(0);
        let token_out = path.get_unchecked(1);
        let amount_out = Self::execute_swap(
            &e,
            &to,
            &to,
            &token_in,
            &token_out,
            amount_in,
            amount_out_min,
        )?;
        Ok(Vec::from_array(&e, [amount_in, amount_out]))
    }

    fn execute_swap(
        e: &Env,
        payer: &Address,
        recipient: &Address,
        token_in: &Address,
        token_out: &Address,
        amount_in: i128,
        min_out: i128,
    ) -> Result<i128, MockAmmError> {
        let token_a: Address = e.storage().instance().get(&AmmKey::TokenA).unwrap();
        let token_b: Address = e.storage().instance().get(&AmmKey::TokenB).unwrap();
        let mut res_a: i128 = e.storage().instance().get(&AmmKey::ResA).unwrap();
        let mut res_b: i128 = e.storage().instance().get(&AmmKey::ResB).unwrap();
        let fee_bps: i128 = e.storage().instance().get(&AmmKey::FeeBps).unwrap();

        let (res_in, res_out, a_to_b) = if *token_in == token_a && *token_out == token_b {
            (res_a, res_b, true)
        } else if *token_in == token_b && *token_out == token_a {
            (res_b, res_a, false)
        } else {
            return Err(MockAmmError::InvalidPair);
        };

        let amt_in_with_fee = amount_in * (10_000 - fee_bps);
        let num = amt_in_with_fee * res_out;
        let den = res_in * 10_000 + amt_in_with_fee;
        let amount_out = num / den;
        if amount_out < min_out || amount_out <= 0 {
            return Err(MockAmmError::InsufficientOutput);
        }

        let in_client = TokenClient::new(e, token_in);
        let out_client = TokenClient::new(e, token_out);
        let me = e.current_contract_address();
        in_client.transfer(payer, &me, &amount_in);
        out_client.transfer(&me, recipient, &amount_out);

        if a_to_b {
            res_a += amount_in;
            res_b -= amount_out;
        } else {
            res_b += amount_in;
            res_a -= amount_out;
        }
        e.storage().instance().set(&AmmKey::ResA, &res_a);
        e.storage().instance().set(&AmmKey::ResB, &res_b);
        Ok(amount_out)
    }
}

// ============================================================
// 4. MockBlendPool (Blend V2 compatible + Status 3 On Ice)
// ============================================================
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MockPoolError {
    StatusNotAllowed = 1204,
    InvalidHf = 1205,
    ReserveNotFound = 1209,
}

#[contracttype]
enum PoolKey {
    Config,
    ReserveList,
    Reserve(Address),
    Positions(Address),
}

#[contract]
pub struct MockBlendPool;

#[contractimpl]
impl MockBlendPool {
    pub fn __constructor(e: Env, oracle: Address) {
        let cfg = PoolConfig {
            bstop_rate: 2_000_000,
            max_positions: 4,
            min_collateral: 1_000_000,
            oracle,
            status: 0,
        };
        e.storage().instance().set(&PoolKey::Config, &cfg);
        e.storage()
            .instance()
            .set(&PoolKey::ReserveList, &Vec::<Address>::new(&e));
    }

    pub fn set_status(e: Env, status: u32) {
        let mut cfg: PoolConfig = e.storage().instance().get(&PoolKey::Config).unwrap();
        cfg.status = status;
        e.storage().instance().set(&PoolKey::Config, &cfg);
    }

    pub fn add_reserve(e: Env, reserve: Reserve) {
        let mut list: Vec<Address> = e.storage().instance().get(&PoolKey::ReserveList).unwrap();
        list.push_back(reserve.asset.clone());
        e.storage().instance().set(&PoolKey::ReserveList, &list);
        e.storage()
            .persistent()
            .set(&PoolKey::Reserve(reserve.asset.clone()), &reserve);
    }

    pub fn seed_positions(e: Env, user: Address, pos: Positions) {
        e.storage()
            .persistent()
            .set(&PoolKey::Positions(user), &pos);
    }

    pub fn get_config(e: Env) -> PoolConfig {
        e.storage().instance().get(&PoolKey::Config).unwrap()
    }

    pub fn get_reserve_list(e: Env) -> Vec<Address> {
        e.storage().instance().get(&PoolKey::ReserveList).unwrap()
    }

    pub fn get_reserve(e: Env, asset: Address) -> Reserve {
        e.storage()
            .persistent()
            .get(&PoolKey::Reserve(asset))
            .unwrap()
    }

    pub fn get_positions(e: Env, address: Address) -> Positions {
        e.storage()
            .persistent()
            .get(&PoolKey::Positions(address))
            .unwrap_or_else(|| Positions {
                collateral: Map::new(&e),
                liabilities: Map::new(&e),
                supply: Map::new(&e),
            })
    }

    pub fn flash_loan(
        e: Env,
        _from: Address,
        _flash_loan: FlashLoan,
        _requests: Vec<Request>,
    ) -> Positions {
        let cfg = Self::get_config(e.clone());
        if cfg.status >= 2 {
            panic_with_error!(&e, MockPoolError::StatusNotAllowed);
        }
        Self::get_positions(e, _from)
    }

    pub fn submit(
        e: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        from.require_auth();
        let cfg = Self::get_config(e.clone());
        let mut pos = Self::get_positions(e.clone(), from.clone());
        let me = e.current_contract_address();

        for req in requests.iter() {
            let res = Self::get_reserve(e.clone(), req.address.clone());
            let idx = res.config.index;
            let token = TokenClient::new(&e, &req.address);

            if req.request_type == RequestType::Borrow as u32 {
                if cfg.status >= 2 {
                    panic_with_error!(&e, MockPoolError::StatusNotAllowed);
                }
                let cur = pos.liabilities.get(idx).unwrap_or(0);
                let dt = d_tokens_burned_floor(req.amount, res.data.d_rate).unwrap_or(0);
                pos.liabilities.set(idx, cur + dt);
                token.transfer(&me, &to, &req.amount);
            } else if req.request_type == RequestType::SupplyCollateral as u32 {
                let cur = pos.collateral.get(idx).unwrap_or(0);
                let bt = req.amount * SCALAR_12 / res.data.b_rate;
                pos.collateral.set(idx, cur + bt);
                token.transfer(&spender, &me, &req.amount);
            } else if req.request_type == RequestType::WithdrawCollateral as u32 {
                let cur = pos.collateral.get(idx).unwrap_or(0);
                let bt = b_tokens_burned_ceil(req.amount, res.data.b_rate).unwrap();
                let next = (cur - bt).max(0);
                pos.collateral.set(idx, next);
                token.transfer(&me, &to, &req.amount);
            } else if req.request_type == RequestType::Repay as u32 {
                let cur = pos.liabilities.get(idx).unwrap_or(0);
                let dt = d_tokens_burned_floor(req.amount, res.data.d_rate).unwrap();
                let actual_dt = dt.min(cur);
                pos.liabilities.set(idx, cur - actual_dt);
                token.transfer(&spender, &me, &req.amount);
            } else {
                panic_with_error!(&e, MockPoolError::StatusNotAllowed);
            }
        }

        // Health check on WithdrawCollateral / Borrow using pool's oracle
        let oracle = Sep40Client::new(&e, &cfg.oracle);
        let list = Self::get_reserve_list(e.clone());
        let mut col_terms: [(i128, i128, i128); 8] = [(0, 1, 0); 8];
        let mut debt_terms: [(i128, i128, i128); 8] = [(0, 1, 1); 8];
        let mut cl = 0usize;
        let mut dl = 0usize;
        for addr in list.iter() {
            let res = Self::get_reserve(e.clone(), addr.clone());
            let bt = pos.collateral.get(res.config.index).unwrap_or(0);
            let dt = pos.liabilities.get(res.config.index).unwrap_or(0);
            if bt > 0 || dt > 0 {
                let p = oracle.lastprice(&Asset::Stellar(addr)).unwrap().price;
                if bt > 0 && cl < 8 {
                    let cu = underlying_collateral_floor(bt, res.data.b_rate).unwrap();
                    col_terms[cl] = (cu, p, res.config.c_factor as i128);
                    cl += 1;
                }
                if dt > 0 && dl < 8 {
                    let du = underlying_debt_ceil(dt, res.data.d_rate).unwrap();
                    debt_terms[dl] = (du, p, res.config.l_factor as i128);
                    dl += 1;
                }
            }
        }
        let hf = compute_pool_hf_7(&col_terms[..cl], &debt_terms[..dl]).unwrap_or(0);
        if dl > 0 && hf < SCALAR_7 {
            panic_with_error!(&e, MockPoolError::InvalidHf);
        }

        e.storage()
            .persistent()
            .set(&PoolKey::Positions(from), &pos);
        pos
    }
}

// ============================================================
// 5. TestSmartAccount (OZ v0.8.0 SmartAccount for real auth tests)
// ============================================================
#[contract]
pub struct TestSmartAccount;

#[contractimpl]
impl CustomAccountInterface for TestSmartAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        e: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for TestSmartAccount {}

#[cfg(test)]
mod tests;
