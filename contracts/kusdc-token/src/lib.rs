#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::TokenInterface, Address, Env,
    MuxedAddress, String,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_TTL_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const BALANCE_TTL_THRESHOLD: u32 = 15 * DAY_IN_LEDGERS;
const BALANCE_TTL_BUMP: u32 = 30 * DAY_IN_LEDGERS;

/// Max 10,000 kUSDC per single Testnet faucet request (7 decimals).
pub const MAX_FAUCET_AMOUNT: i128 = 100_000_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum KusdcError {
    NotInitialized = 1501,
    InvalidAmount = 1502,
    InsufficientBalance = 1503,
    InsufficientAllowance = 1504,
    FaucetCapExceeded = 1505,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowanceDataKey {
    pub from: Address,
    pub spender: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowanceValue {
    pub amount: i128,
    pub expiration_ledger: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum KusdcKey {
    Admin,
    Name,
    Symbol,
    Decimals,
    Balance(Address),
    Allowance(AllowanceDataKey),
}

fn bump_instance(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

fn read_balance(e: &Env, addr: &Address) -> i128 {
    let key = KusdcKey::Balance(addr.clone());
    e.storage().persistent().get(&key).unwrap_or(0)
}

fn write_balance(e: &Env, addr: &Address, amount: i128) {
    let key = KusdcKey::Balance(addr.clone());
    e.storage().persistent().set(&key, &amount);
    e.storage()
        .persistent()
        .extend_ttl(&key, BALANCE_TTL_THRESHOLD, BALANCE_TTL_BUMP);
}

fn spend_balance(e: &Env, from: &Address, amount: i128) -> Result<(), KusdcError> {
    let bal = read_balance(e, from);
    if bal < amount {
        return Err(KusdcError::InsufficientBalance);
    }
    write_balance(e, from, bal - amount);
    Ok(())
}

fn receive_balance(e: &Env, to: &Address, amount: i128) -> Result<(), KusdcError> {
    let bal = read_balance(e, to);
    let next = bal.checked_add(amount).ok_or(KusdcError::InvalidAmount)?;
    write_balance(e, to, next);
    Ok(())
}

fn read_allowance(e: &Env, from: &Address, spender: &Address) -> i128 {
    let key = KusdcKey::Allowance(AllowanceDataKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    if let Some(val) = e.storage().temporary().get::<_, AllowanceValue>(&key) {
        if val.expiration_ledger >= e.ledger().sequence() {
            return val.amount;
        }
    }
    0
}

fn write_allowance(
    e: &Env,
    from: &Address,
    spender: &Address,
    amount: i128,
    expiration_ledger: u32,
) -> Result<(), KusdcError> {
    if amount < 0 {
        return Err(KusdcError::InvalidAmount);
    }
    let cur = e.ledger().sequence();
    if amount > 0 && expiration_ledger < cur {
        return Err(KusdcError::InvalidAmount);
    }
    let key = KusdcKey::Allowance(AllowanceDataKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    if amount == 0 {
        e.storage().temporary().remove(&key);
        return Ok(());
    }
    let val = AllowanceValue {
        amount,
        expiration_ledger,
    };
    e.storage().temporary().set(&key, &val);
    let live_for = expiration_ledger.saturating_sub(cur).saturating_add(1);
    e.storage().temporary().extend_ttl(&key, live_for, live_for);
    Ok(())
}

fn spend_allowance(
    e: &Env,
    from: &Address,
    spender: &Address,
    amount: i128,
) -> Result<(), KusdcError> {
    let key = KusdcKey::Allowance(AllowanceDataKey {
        from: from.clone(),
        spender: spender.clone(),
    });
    let val: AllowanceValue = e
        .storage()
        .temporary()
        .get(&key)
        .ok_or(KusdcError::InsufficientAllowance)?;
    if val.expiration_ledger < e.ledger().sequence() || val.amount < amount {
        return Err(KusdcError::InsufficientAllowance);
    }
    write_allowance(e, from, spender, val.amount - amount, val.expiration_ledger)
}

/// SEP-41 Kyroos Demo USD (`kUSDC`) token with bounded Testnet faucet.
/// Strictly Testnet demo infrastructure — never deploy on Mainnet.
#[contract]
pub struct KusdcToken;

#[contractimpl]
impl KusdcToken {
    pub fn __constructor(e: Env, admin: Address, name: String, symbol: String, decimals: u32) {
        e.storage().instance().set(&KusdcKey::Admin, &admin);
        e.storage().instance().set(&KusdcKey::Name, &name);
        e.storage().instance().set(&KusdcKey::Symbol, &symbol);
        e.storage().instance().set(&KusdcKey::Decimals, &decimals);
        bump_instance(&e);
    }

    pub fn admin(e: Env) -> Address {
        e.storage()
            .instance()
            .get(&KusdcKey::Admin)
            .expect("not initialized")
    }

    /// Admin-only mint for seeding Testnet Soroswap pairs and Kyroos demo pool liquidity.
    pub fn mint(e: Env, to: Address, amount: i128) -> Result<(), KusdcError> {
        if amount <= 0 {
            return Err(KusdcError::InvalidAmount);
        }
        let admin: Address = e
            .storage()
            .instance()
            .get(&KusdcKey::Admin)
            .ok_or(KusdcError::NotInitialized)?;
        admin.require_auth();
        bump_instance(&e);
        receive_balance(&e, &to, amount)
    }

    /// Bounded Testnet demo faucet callable by any Testnet account (`to.require_auth()`).
    pub fn faucet(e: Env, to: Address, amount: i128) -> Result<(), KusdcError> {
        to.require_auth();
        if amount <= 0 {
            return Err(KusdcError::InvalidAmount);
        }
        if amount > MAX_FAUCET_AMOUNT {
            return Err(KusdcError::FaucetCapExceeded);
        }
        bump_instance(&e);
        receive_balance(&e, &to, amount)
    }
}

#[contractimpl]
impl TokenInterface for KusdcToken {
    fn allowance(e: Env, from: Address, spender: Address) -> i128 {
        read_allowance(&e, &from, &spender)
    }

    fn approve(e: Env, from: Address, spender: Address, amount: i128, expiration_ledger: u32) {
        from.require_auth();
        if write_allowance(&e, &from, &spender, amount, expiration_ledger).is_err() {
            panic!("invalid approve arguments");
        }
        bump_instance(&e);
    }

    fn balance(e: Env, id: Address) -> i128 {
        read_balance(&e, &id)
    }

    fn transfer(e: Env, from: Address, to_muxed: MuxedAddress, amount: i128) {
        from.require_auth();
        if amount < 0 {
            panic!("negative transfer amount");
        }
        let to = to_muxed.address();
        if amount > 0
            && (spend_balance(&e, &from, amount).is_err()
                || receive_balance(&e, &to, amount).is_err())
        {
            panic!("transfer failed");
        }
        bump_instance(&e);
    }

    fn transfer_from(e: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        if amount < 0 {
            panic!("negative transfer amount");
        }
        if amount > 0
            && (spend_allowance(&e, &from, &spender, amount).is_err()
                || spend_balance(&e, &from, amount).is_err()
                || receive_balance(&e, &to, amount).is_err())
        {
            panic!("transfer_from failed");
        }
        bump_instance(&e);
    }

    fn burn(e: Env, from: Address, amount: i128) {
        from.require_auth();
        if amount < 0 || (amount > 0 && spend_balance(&e, &from, amount).is_err()) {
            panic!("burn failed");
        }
        bump_instance(&e);
    }

    fn burn_from(e: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        if amount < 0
            || (amount > 0
                && (spend_allowance(&e, &from, &spender, amount).is_err()
                    || spend_balance(&e, &from, amount).is_err()))
        {
            panic!("burn_from failed");
        }
        bump_instance(&e);
    }

    fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&KusdcKey::Decimals).unwrap_or(7)
    }

    fn name(e: Env) -> String {
        e.storage()
            .instance()
            .get(&KusdcKey::Name)
            .unwrap_or_else(|| String::from_str(&e, "Kyroos Demo USD"))
    }

    fn symbol(e: Env) -> String {
        e.storage()
            .instance()
            .get(&KusdcKey::Symbol)
            .unwrap_or_else(|| String::from_str(&e, "kUSDC"))
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use soroban_sdk::{
        auth::{Context as AuthContext, CustomAccountInterface},
        crypto::Hash,
        testutils::Ledger,
        xdr::{
            InvokeContractArgs, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
            SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM,
        },
        IntoVal, TryFromVal, Val, Vec,
    };

    #[contract]
    struct TestAuthAccount;

    #[contractimpl]
    impl CustomAccountInterface for TestAuthAccount {
        type Signature = ();
        type Error = KusdcError;

        fn __check_auth(
            _env: Env,
            _signature_payload: Hash<32>,
            _signatures: (),
            _auth_contexts: Vec<AuthContext>,
        ) -> Result<(), KusdcError> {
            Ok(())
        }
    }

    fn to_scval<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        let val: Val = v.into_val(e);
        ScVal::try_from_val(e, &val).unwrap()
    }

    fn set_auth(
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
                signature_expiration_ledger: 5_000,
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

    #[test]
    fn faucet_and_admin_mint_enforce_real_auth_and_caps() {
        let e = Env::default();
        e.ledger().set_sequence_number(100);
        let admin = e.register(TestAuthAccount, ());
        let user = e.register(TestAuthAccount, ());
        let token = e.register(
            KusdcToken,
            (
                admin.clone(),
                String::from_str(&e, "Kyroos Demo USD"),
                String::from_str(&e, "kUSDC"),
                7u32,
            ),
        );
        let client = KusdcTokenClient::new(&e, &token);

        assert_eq!(client.decimals(), 7);
        assert_eq!(client.symbol(), String::from_str(&e, "kUSDC"));
        assert_eq!(client.balance(&user), 0);

        // User calls faucet cleanly with real auth
        let faucet_amt = 50_000_000_000_i128;
        set_auth(
            &e,
            &user,
            &token,
            "faucet",
            std::vec![to_scval(&e, &user), to_scval(&e, faucet_amt)],
            1,
        );
        client.faucet(&user, &faucet_amt);
        assert_eq!(client.balance(&user), faucet_amt);

        // Faucet over cap fails
        set_auth(
            &e,
            &user,
            &token,
            "faucet",
            std::vec![to_scval(&e, &user), to_scval(&e, MAX_FAUCET_AMOUNT + 1)],
            2,
        );
        assert_eq!(
            client.try_faucet(&user, &(MAX_FAUCET_AMOUNT + 1)),
            Err(Ok(KusdcError::FaucetCapExceeded))
        );

        // Missing auth fails faucet
        e.set_auths(&[]);
        assert!(client.try_faucet(&user, &1_000_000_000_i128).is_err());

        // Non-admin cannot mint; admin can mint uncapped demo liquidity
        set_auth(
            &e,
            &user,
            &token,
            "mint",
            std::vec![to_scval(&e, &user), to_scval(&e, 2_000_000_000_000_i128)],
            3,
        );
        assert!(client.try_mint(&user, &2_000_000_000_000_i128).is_err());

        set_auth(
            &e,
            &admin,
            &token,
            "mint",
            std::vec![to_scval(&e, &admin), to_scval(&e, 2_000_000_000_000_i128)],
            4,
        );
        client.mint(&admin, &2_000_000_000_000_i128);
        assert_eq!(client.balance(&admin), 2_000_000_000_000_i128);
    }

    #[test]
    fn transfer_and_transfer_from_work_with_real_auth() {
        let e = Env::default();
        e.ledger().set_sequence_number(100);
        let admin = e.register(TestAuthAccount, ());
        let user = e.register(TestAuthAccount, ());
        let spender = e.register(TestAuthAccount, ());
        let recv = e.register(TestAuthAccount, ());
        let token = e.register(
            KusdcToken,
            (
                admin.clone(),
                String::from_str(&e, "Kyroos Demo USD"),
                String::from_str(&e, "kUSDC"),
                7u32,
            ),
        );
        let client = KusdcTokenClient::new(&e, &token);

        set_auth(
            &e,
            &admin,
            &token,
            "mint",
            std::vec![to_scval(&e, &user), to_scval(&e, 10_000_000_000_i128)],
            1,
        );
        client.mint(&user, &10_000_000_000_i128);

        set_auth(
            &e,
            &user,
            &token,
            "approve",
            std::vec![
                to_scval(&e, &user),
                to_scval(&e, &spender),
                to_scval(&e, 4_000_000_000_i128),
                to_scval(&e, 500u32),
            ],
            2,
        );
        client.approve(&user, &spender, &4_000_000_000_i128, &500u32);
        assert_eq!(client.allowance(&user, &spender), 4_000_000_000_i128);

        set_auth(
            &e,
            &spender,
            &token,
            "transfer_from",
            std::vec![
                to_scval(&e, &spender),
                to_scval(&e, &user),
                to_scval(&e, &recv),
                to_scval(&e, 2_500_000_000_i128),
            ],
            3,
        );
        client.transfer_from(&spender, &user, &recv, &2_500_000_000_i128);
        assert_eq!(client.balance(&user), 7_500_000_000_i128);
        assert_eq!(client.balance(&recv), 2_500_000_000_i128);
        assert_eq!(client.allowance(&user, &spender), 1_500_000_000_i128);
    }
}
