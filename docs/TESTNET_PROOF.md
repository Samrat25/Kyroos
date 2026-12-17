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
- **Halted per rule 2d:** B2 redeploy and B3 E2E were NOT executed against `CCEBVD...`/`CAZOKR...`.

---

## 4. B1 Revised — Kyroos-Controlled Testnet Demo Oracle & New Pool (`CBAIM3...`)

> **Demo Infrastructure Notice:** `contracts/kyroos-demo-oracle` is **`Testnet demo oracle (Kyroos-controlled)`** — **demo infrastructure, not a product**. Kyroos never writes to the shared Blend `mockOracle` (`CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`).

### 4a. Pool Config & Oracle Immutability Verification (`CCZCS...` & `PoolFactory`)
- **`CCZCSAVBDFGVWHF577HINE5XC7SUUO5UA3ZNN5SRWVQLVWSIPZ7ZHG22.get_config()`:**
  - `oracle`: `CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`
  - `bstop_rate`: `2000000` (`0.20`)
  - `status`: `6`
  - `max_positions`: `4`
  - `min_collateral`: `50000000`
- **`PoolFactory::deploy` (`CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6`):**
  - Signature from `stellar contract info interface`: `deploy(env, admin, name, salt, oracle, backstop_take_rate, max_positions, min_collateral) -> Address`.
  - `oracle` is a **deploy-time argument**, and the Blend `Pool` ABI only exposes `update_pool(backstop_take_rate, max_positions, min_collateral)` with **no setter to change `oracle` after deployment**.

### 4b. Testnet Demo Oracle (Kyroos-controlled) Deployment (`contracts/kyroos-demo-oracle`)
- **Release WASM:** `target/wasm32v1-none/release/kyroos_demo_oracle.wasm` (`7,931` bytes, `sha256` = `6aafa8534861b181d7c2d6d1d4f41e5f1b3a838ae89c15efd631a0bc755aae3a`, `decimals = 7`, `resolution = 300`, `admin = GDEUWH5KSWBPO5SEEBUX4XUJUAQ5EA76LJZFWRL7T4RGO6FSCJ6MUBSW`)
- **Deployed Contract ID:** `CBUSTX5FFSAXWJC7YKWTAFLMFILTB3U7CVLTA5XMTEHU7BXNKRHTCXGH` *(not added to `networks.json` while new pool is inactive)*

| Step | Target | TX Hash | Result |
| --- | --- | --- | --- |
| Upload `kyroos_demo_oracle.wasm` | Ledger | [`e1a22672baa8894a8c13265bd9588f4b1ee9fb07502e91082483b5dac53f9e48`](https://stellar.expert/explorer/testnet/tx/e1a22672baa8894a8c13265bd9588f4b1ee9fb07502e91082483b5dac53f9e48) | Confirmed |
| Deploy `KyroosDemoOracle` | `CBUSTX5FFSAXWJC7YKWTAFLMFILTB3U7CVLTA5XMTEHU7BXNKRHTCXGH` | [`44ef91206d236d3fc0165bc4561d13ec68acae10896900eb41890b3f2a24a03a`](https://stellar.expert/explorer/testnet/tx/44ef91206d236d3fc0165bc4561d13ec68acae10896900eb41890b3f2a24a03a) | Confirmed |
| Initial `syncTestnetDemoOracle` (`xlm7=1170760`, `usdc7=9997882`) | `CBUSTX5FFSAXWJC7YKWTAFLMFILTB3U7CVLTA5XMTEHU7BXNKRHTCXGH` | [`afc886c7f77df4451501bc49492e4740dc155fa112452f82dd45e2d71fa670d5`](https://stellar.expert/explorer/testnet/tx/afc886c7f77df4451501bc49492e4740dc155fa112452f82dd45e2d71fa670d5) | Confirmed |

### 4c. New Isolated Demo Pool (`CBAIM3...`) Using `CBUSTX...`
- **Deployed Pool ID:** `CBAIM3BJ5YTCZ3TBJC3MVKMAJ6FSKLSZ5OM6GQ5G7KN2MKIU5VEA64JR` *(status `6` / inactive; not added to `networks.json`)*
- **Proposed Safe Reserve Factors (rationale vs. shared pool's `0.90/0.95`):**
  - **XLM (`index = 0`):** `c_factor = 7_500_000` (`0.75`), `l_factor = 8_500_000` (`0.85`). Against USDC's `l_factor = 0.95`, effective max borrow LTV at `HF = 1.00` is `0.75 * 0.95 = 71.25%` (vs. `0.90 * 0.95 = 85.5%` on `CCEBVD...`), preserving ~`28.75%` collateral buffer for volatile XLM drops and Testnet Soroswap slippage between Kyroos `trigger_hf = 1.15` (LTV `~62.0%`) and Blend liquidation (`HF = 1.00`).
  - **USDC (`index = 1`):** `c_factor = 9_000_000` (`0.90`), `l_factor = 9_500_000` (`0.95`). Applies a `5.26%` (`1 / 0.95`) tail depeg margin on stablecoin liabilities while bounding recursive stablecoin collateralization at `0.90`.

| Step | Contract / Target | TX Hash | Status |
| --- | --- | --- | --- |
| `PoolFactory::deploy("Kyroos Testnet Demo Pool")` | `CBAIM3BJ5YTCZ3TBJC3MVKMAJ6FSKLSZ5OM6GQ5G7KN2MKIU5VEA64JR` (`oracle = CBUSTX...`) | [`a8dbe9a1c425b65b1c0b6d025831d46b29b5b5ed82df5885155273d16579e6b1`](https://stellar.expert/explorer/testnet/tx/a8dbe9a1c425b65b1c0b6d025831d46b29b5b5ed82df5885155273d16579e6b1) | Confirmed |
| `queue_set_reserve(XLM)` (`c=0.75, l=0.85`) | `CBAIM3...` | [`f4f1defd94919c04aa3d7910d1f0861e2334b191860e37b4b190ee2a3cee7607`](https://stellar.expert/explorer/testnet/tx/f4f1defd94919c04aa3d7910d1f0861e2334b191860e37b4b190ee2a3cee7607) | Confirmed |
| `set_reserve(XLM)` | `CBAIM3...` | [`2cf58ad732ead7fa5f9d807a23e09dd602e14cea06db852525794b216e6a5b9c`](https://stellar.expert/explorer/testnet/tx/2cf58ad732ead7fa5f9d807a23e09dd602e14cea06db852525794b216e6a5b9c) | Confirmed |
| `queue_set_reserve(USDC)` (`c=0.90, l=0.95`) | `CBAIM3...` | [`0102724080867fcec239b851a8616de6697acf0015110be25059c5990b4e8f93`](https://stellar.expert/explorer/testnet/tx/0102724080867fcec239b851a8616de6697acf0015110be25059c5990b4e8f93) | Confirmed |
| `set_reserve(USDC)` | `CBAIM3...` | [`bdd356219219964f06afbac9b7be423b012ec281c40b11253c5548b930e58aaf`](https://stellar.expert/explorer/testnet/tx/bdd356219219964f06afbac9b7be423b012ec281c40b11253c5548b930e58aaf) | Confirmed |
| `set_status(0)` | `CBAIM3...` | — | **FAILED** (`HostError: Error(Contract, #1204)`) |

### 4d. Activation & Backstop Funding Block (Stopped after 2 focused attempts)
- **Backstop token (`CBDVWXT...backstop_token()`):** `CA5UTUUPHYL5K22UBRUVC37EARZUGYOSGK3IKIXG2JLCC5ZZLI4BDWDM` (80:20 `BLND:USDC` Comet LP; on-chain pool totals `totalSupply = 1,360,306.76` LP, `BLND = 10,957,454.04`, `USDC = 811,530.88`).
- **Missing to reach Blend activation threshold (`PC = BLND^0.8 * USDC^0.2 >= 200,000`):**
  - **~`41,826` Comet LP tokens (`CA5UT...`)**, i.e., **~`336,913` BLND** + **~`24,953` Blend USDC** at current Comet pool ratio (for comparison, active shared pool `CCEBVD...` holds `55,922.95` LP = `450,466.86` BLND + `33,362.47` USDC).
  - Deployer (`GDEUWH...`) holds `0` BLND, `0` Blend USDC (error `#13` missing trustlines), and `~9,921` XLM; Soroswap Testnet pair `CBR76WMT...` holds only `10,754.05` Blend USDC total reserves.
- **Who can mint / why no automated route exists:**
  - `blendUsdc` (`CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU`): SAC `admin = GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` (private Blend Testnet admin; no public mint/faucet entrypoint).
  - `BLND` (`CB22KRA3YZVCNCQI64JQ5WE7UY2VAV7WFLK6A2JN3HEX56T2EDAFO7QF`): SAC `admin = CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6` (Blend Emitter contract, distributes only to existing reward-zone pools; no public faucet entrypoint).
  - Comet LP (`CA5UT...`): mints only via `join_pool` / `dep_tokn_amt_in_get_lp_tokns_out` backed by real `BLND` and/or `USDC`.
- **Stopped cleanly:** Pool `CBAIM3...` and demo oracle `CBUSTX...` were NOT added to `packages/math-vectors/networks.json`. Waiting on user decision before proceeding.
