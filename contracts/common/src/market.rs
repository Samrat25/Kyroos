//! Compile in the Testnet registry, never a caller-provided oracle list.
use soroban_sdk::{Address, BytesN, Env};
include!(concat!(env!("OUT_DIR"), "/pins.rs"));

// Stellar contract IDs are determined by the network, publisher and salt.
// Slots 71–73 retain their original deployments. 74 and 75 remain the legacy pair.
fn release(e: &Env, slot: u8) -> Address {
    e.deployer()
        .with_address(publisher(e), BytesN::from_array(e, &[slot; 32]))
        .deployed_address()
}
pub fn adapter(e: &Env) -> Address {
    release(e, 71)
}
pub fn guard(e: &Env) -> Address {
    release(e, 72)
}
pub fn swap(e: &Env) -> Address {
    release(e, 73)
}
pub fn policy(e: &Env) -> Address {
    release(e, 76)
}
pub fn protector(e: &Env) -> Address {
    release(e, 77)
}
