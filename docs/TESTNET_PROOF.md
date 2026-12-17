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

## 2. Abandoned attempt: pool created but not activated (set_status returned PoolError #1204, StatusNotAllowed)

Deployed isolated pool `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` through Blend `PoolFactory` (`CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6`). Not added to `packages/math-vectors/networks.json`.

| Step | Contract / Target | TX Hash | Status |
| --- | --- | --- | --- |
| `PoolFactory::deploy("Kyroos Testnet Demo Pool")` | `CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6` -> `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`28db3b81067ee9d2d41ead6b71fdc635d733829a1371845be4c3e8799cc45265`](https://stellar.expert/explorer/testnet/tx/28db3b81067ee9d2d41ead6b71fdc635d733829a1371845be4c3e8799cc45265) | Confirmed |
| `queue_set_reserve(XLM)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`21806b90e70bca5b94f7c12b88a220709fa657ed41ad084360f2bef0869cdaed`](https://stellar.expert/explorer/testnet/tx/21806b90e70bca5b94f7c12b88a220709fa657ed41ad084360f2bef0869cdaed) | Confirmed |
| `set_reserve(XLM)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`0343794ee2be9e545c5889fd6d3f2a47ff629e0f906a3e437a7c40705a5b6e1b`](https://stellar.expert/explorer/testnet/tx/0343794ee2be9e545c5889fd6d3f2a47ff629e0f906a3e437a7c40705a5b6e1b) | Confirmed |
| `queue_set_reserve(USDC)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`5d148528c614fb4d1fcc355b6b52bf92f939185da7f590b4d80f3a441724bed3`](https://stellar.expert/explorer/testnet/tx/5d148528c614fb4d1fcc355b6b52bf92f939185da7f590b4d80f3a441724bed3) | Confirmed |
| `set_reserve(USDC)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | [`dae8ca2062a2d5acbade306279c51d6e9e638528cb11aa54dd823d047c80e4d0`](https://stellar.expert/explorer/testnet/tx/dae8ca2062a2d5acbade306279c51d6e9e638528cb11aa54dd823d047c80e4d0) | Confirmed |
| `set_status(0)` | `CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22` | — | **FAILED** (`HostError: Error(Contract, #1204)` = `PoolError::StatusNotAllowed`) |

**Meaning of `#1204` & activation requirements (verified from contract interfaces):** From `stellar contract info interface` on `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`, `PoolError #1204` maps to `StatusNotAllowed` in the Blend pool contract (`set_status(pool_status: u32)` / `update_status() -> u32`). On the Blend backstop contract (`CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA`), `pool_data(CCZCS...)` currently shows `tokens = 0`, `shares = 0`, `blnd = 0`, `usdc = 0` (compared to active pool `CCEBVD...` with `tokens = 559229465935`, `usdc = 333624723326`, `blnd = 4504668564469`), and anyone with Blend backstop LP tokens can call `backstop.deposit(from, pool_address, amount)`. **Not verifiable from ABI alone:** the exact numeric backstop threshold, exact state-machine preconditions between `set_status` and `update_status`, and whether `set_status(0)` is restricted to `admin` or requires prior backstop deposit are internal to the Blend pool Rust implementation (not present in the WASM spec). **Note:** Per B1 instructions, no backstop was funded, and `packages/math-vectors/networks.json` still targets `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`.

---

## 3. Existing Testnet Pool (`CCEBVD...`) Config & Oracle Sync Check (Pre-B2 Stop)

> **Shared Infrastructure Notice (Testnet Only):** The existing pool `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` is shared Blend Testnet infrastructure (`get_admin` = `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`), not owned by Kyroos. Any price write / sync on its oracle (`CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`) alters the oracle price for everyone using that pool on Testnet.

### 3a. Live Pool Config (`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`)
- `status`: `0` (active)
- `admin`: `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`
- `oracle`: `CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI` (`decimals = 7`, `res = 300`, `base = Other("USD")`)
- `get_reserve_list()`:
  1. `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` (XLM SAC)
  2. `CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE` (wETH)
  3. `CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI` (wBTC)
  4. `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` (Blend USDC)
- XLM reserve (`index = 0`, `enabled = true`, `decimals = 7`): `c_factor = 9000000` (`0.90`), `l_factor = 9000000` (`0.90`)
- USDC reserve (`index = 3`, `enabled = true`, `decimals = 7`): `c_factor = 9500000` (`0.95`), `l_factor = 9500000` (`0.95`)

### 3b. Oracle Sync Simulation (`CAZOKR...set_price_stable`, no submit)
- `mockOracle` (`CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`) instance storage `admin`: `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`
- `DEPLOYER_SECRET` public key: `GDEUWH5KSWBPO5SEEBUX4XUJUAQ5EA76LJZFWRL7T4RGO6FSCJ6MUBSW`
- Simulation result for `set_price_stable([10000000, 1200000, 20000000000, 600000000000])`: RPC `simulateTransaction` returned `auth` requiring signature from `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` (`CAZOKR...set_price_stable`). **`DEPLOYER_SECRET` does NOT match the required signer (`false`)**, so submitting `--sync-only` against `CAZOKR...` would fail authorization.
- Current live prices (`scripts/check-oracles.mjs`): Blend MockOracle XLM = `$0.420000` (`4200000`, 7 dec) vs RedStone `$0.117235` / Reflector `$0.117403` (`DualOracleGuard` spot spread `14 bps`, MockOracle vs RedStone spread `25825 bps`).
- **Halted per rule 2d:** B2 redeploy and B3 E2E were NOT executed; awaiting decision between two options.
