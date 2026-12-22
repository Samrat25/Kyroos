use std::{env, fs, path::PathBuf};

fn main() {
    let file = "../../packages/math-vectors/networks.json";
    println!("cargo:rerun-if-changed={file}");
    let registry: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
    let t = &registry["testnet"];
    let mut src = String::new();
    for (name, section, field) in [
        ("xlm", "tokens", "xlmSac"),
        ("usdc", "tokens", "blendUsdc"),
        ("reflector", "oracles", "reflectorExternalCexDex"),
        ("redstone", "oracles", "redstoneMultiFeedAdapter"),
        ("publisher", "kyroos", "keeperPublicKey"),
        ("router", "soroswap", "router"),
        ("pool", "blendV2", "pool"),
    ] {
        let id = t[section][field].as_str().unwrap();
        assert_eq!(id.len(), 56);
        src.push_str(&format!("pub fn {name}(e:&Env)->Address {{ Address::from_string(&soroban_sdk::String::from_str(e, {id:?})) }}\n"));
    }
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("pins.rs"),
        src,
    )
    .unwrap();
}
