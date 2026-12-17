# TESTNET_PROOF.md — Stellar Testnet Deployment & End-to-End Verification Proof

**Scope:** Stellar Testnet only (`KEEPER_EXECUTE=false` default for daemon). All addresses, WASM hashes, transaction hashes, resource measurements, and network limits below are recorded directly from live toolchain/RPC outputs.

---

## 1. Release WASM Artifacts (`stellar contract build`)

| Contract Crate | Binary | Size (bytes) | Verified WASM Hash (`sha256`) |
| --- | --- | ---: | --- |
| `redstone-sep40-adapter` | `target/wasm32v1-none/release/redstone_sep40_adapter.wasm` | 8,848 | `853ce82943e40a6080f2aa2a96695aae6cdeea6f20c60beb54b4c3ae9b7e0295` |
| `dual-oracle-guard` | `target/wasm32v1-none/release/dual_oracle_guard.wasm` | 11,665 | `b53d80bca0d779f40c54ddf97743c884a3545d0faec83aec28a205604c40b536` |
| `swap-adapter` | `target/wasm32v1-none/release/swap_adapter.wasm` | 10,015 | `1e33e98442cb56218d01b0b338715326e5e6bf411c65a63d4384030506e3e0dd` |
| `kyroos-policy` | `target/wasm32v1-none/release/kyroos_policy.wasm` | 34,571 | `8d5ef618cfbd59738f07ba138411a9b369ce98afd9d60614d43fc9c86ea74e33` |
| `kyroos-protector` | `target/wasm32v1-none/release/kyroos_protector.wasm` | 30,989 | `dba6b6a6b956ea736bb6429af7a94de07afa71cf2f2b2720a9d6774f00ff8767` |

---

## 2. Part B1 — Testnet Demo Pool Deployment (`scripts/deploy-demo-pool.mjs --deploy`) — HALTED ON `#1204`

Deployed isolated pool `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` through Blend `PoolFactory` (`CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6`):

| Step | Contract / Target | TX Hash | Status |
| --- | --- | --- | --- |
| `PoolFactory::deploy("Kyroos Testnet Demo Pool")` | `CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6` -> `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`28db3b81067ee9d2d41ead6b71fdc635d733829a1371845be4c3e8799cc45265`](https://stellar.expert/explorer/testnet/tx/28db3b81067ee9d2d41ead6b71fdc635d733829a1371845be4c3e8799cc45265) | Confirmed |
| `queue_set_reserve(XLM)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`21806b90e70bca5b94f7c12b88a220709fa657ed41ad084360f2bef0869cdaed`](https://stellar.expert/explorer/testnet/tx/21806b90e70bca5b94f7c12b88a220709fa657ed41ad084360f2bef0869cdaed) | Confirmed |
| `set_reserve(XLM)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`0343794ee2be9e545c5889fd6d3f2a47ff629e0f906a3e437a7c40705a5b6e1b`](https://stellar.expert/explorer/testnet/tx/0343794ee2be9e545c5889fd6d3f2a47ff629e0f906a3e437a7c40705a5b6e1b) | Confirmed |
| `queue_set_reserve(USDC)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`5d148528c614fb4d1fcc355b6b52bf92f939185da7f590b4d80f3a441724bed3`](https://stellar.expert/explorer/testnet/tx/5d148528c614fb4d1fcc355b6b52bf92f939185da7f590b4d80f3a441724bed3) | Confirmed |
| `set_reserve(USDC)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`dae8ca2062a2d5acbade306279c51d6e9e638528cb11aa54dd823d047c80e4d0`](https://stellar.expert/explorer/testnet/tx/dae8ca2062a2d5acbade306279c51d6e9e638528cb11aa54dd823d047c80e4d0) | Confirmed |
| `set_status(0)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | — | **FAILED** (`HostError: Error(Contract, #1204)` = `PoolError::StatusNotAllowed`) |

**Stop Reason (per B1 rule):** Stopped immediately upon `HostError: Error(Contract, #1204)` during `prepareTransaction` for `set_status(0)` (Blend V2 pool transition to active status `0` disallowed before backstop deposit/activation). `packages/math-vectors/networks.json` was left untouched.
