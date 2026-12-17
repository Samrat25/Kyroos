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
- **Deployed Pool ID:** `CBAIM3BJ5YTCZ3TBJC3MVKMAJ6FSKLSZ5OM6GQ5G7KN2MKIU5VEA64JR` *(PARKED — "created, not active", status `6`; no more BLND / Blend USDC work; not added to `networks.json`)*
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
- **Stopped cleanly:** Pool `CBAIM3...` and `CCZCS...` are parked as **`"created, not active"`**; no more BLND or Blend USDC work.

---

## 5. Demo Token Track (`kUSDC`, `XLM/kUSDC`, Controlled Demo Guard & Blend-Compatible `KyroosDemoPool`)

### 5a. Contract Oracle Price Trace & Controlled Demo Guard Design
- **Where Protector, Policy, and SwapAdapter read prices:**
  - `KyroosProtector::protect()` (`contracts/kyroos-protector/src/lib.rs:207,370-379,542-550,674-685`) calls `DualOracleGuard::validate_price(Asset::Stellar(addr))` on every active/target reserve in `pool.get_reserve_list()` for trigger check (`hf_before_7 <= trigger_hf_7`), `hf_before_7`/`hf_after_7` calculation, Stage 1/2 sizing, and swap `min_out` floor. It never reads `pool.get_config().oracle`.
  - `KyroosPolicy::enforce()` (`contracts/kyroos-policy/src/lib.rs:292-315,409-448`) calls `DualOracleGuard::validate_price` (and receives `p_min_14`/`p_max_14` from `set_execution_oracle_bounds`) to enforce swap `min_out >= oracle_floor`.
  - `SwapAdapter::swap_exact_in()` (`contracts/swap-adapter/src/lib.rs:149-173`) calls `DualOracleGuard::validate_price` to enforce `min_out >= oracle_floor`.
- **Two-Guard Separation:**
  - **Real Guard (`CCHRNP3KGTZGB2VPRXXI6NJ2M2PVBDIYAYTL6J5DCE5D4JLHGPFFSXER`):** Stays strictly on live **Reflector CEX/DEX** + **RedStone SEP-40 Adapter** (`CCV3CLXAT5KMKXWNCETEA3ISTLS7Y32PODDZUJ4L3O7HOUXM4VBOQBEF`). `kUSDC` is aliased to `Asset::Other("USDC")` (`"USDC"` RedStone feed) so it tracks 1:1 USD (`~$0.9998`).
  - **Demo Guard — `"demo guard, controlled prices"` (`CBLYJ36IKBXJYMXBORAOAEJCJJED6V2ESP4OUZJ473MK3DLT7GZDLELK`):** A second instance of the exact same `dual_oracle_guard.wasm` (`sha256 = b53d80bc...`), fed by two controlled `kyroos-demo-oracle` instances (**DemoOracleA** `CBOLL...` and **DemoOracleB** `CB2RL...`). Both store 7-decimal ticks keyed directly by `Asset::Stellar(xlmSac)` and `Asset::Stellar(kUSDC)` (6 initial spaced ticks via `seed_ticks`, matching `min_ticks = 6`). Paired with `demoSwapAdapter`, `demoKyroosPolicy`, and `demoKyroosProtector`.
- **Crash Modes & Keeper Sync Pause:**
  - **Keeper pause:** `KEEPER_DEMO_CRASH_PAUSED=true` (or `POST /api/demo-oracle/pause` behind Bearer auth) pauses `syncTestnetDemoOracle` so the keeper does not overwrite crashed prices back to live Reflector/RedStone.
  - **Gradual crash (protect demo):** Stepping `DemoOracleA` and `DemoOracleB` down together over 4–6 sequential ticks (`<= 300 bps` spread per step) shifts the 6-tick trimmed TWAP (`compute_trimmed_twap_14` trims top 2 and bottom 2, averages middle 2) cleanly without tripping `OracleDivergence (#1105)`, letting `demoKyroosProtector::protect()` rescue on-chain.
  - **Sudden drop ("guard halts" demo):** Dropping only `DemoOracleA` (or a single sharp `lastprice` drop diverging `> 600 bps` / `2 * max_dev_bps`) fails closed in `DualOracleGuard` with `OracleDivergence (#1105)`.
- **`KyroosPolicy` Timelock Check:**
  - `contracts/kyroos-policy/src/lib.rs:26,654-690` enforces `ALLOWLIST_TIMELOCK_SECS = 86_400` (24 hours) on `propose_pool`/`execute_pool`, whereas `__constructor` populates `initial_pools` immediately — so deploying updated `KyroosPolicy` instances with `KyroosDemoPool` in `initial_pools` avoided a 24h wait and updated all 5 contracts past Part A fixes (`5f1ad01`).

### 5b. Deployed Testnet Demo Token Track & 5-Contract Redeploy (`scripts/deploy-demo-track.mjs`)

| Component | Contract ID | Primary Deploy / Seed TX Hash | Role / Label |
| --- | --- | --- | --- |
| `KusdcToken (kUSDC)` | `CBDHYNSQHFACGJTZAVO3JVKSWQB6D2MOWNTD6H3TKUQOMVSSOAXVKHMP` | [`5512fa0041c0a32fa9a664a76fedb08fe8f47457a4dbc60eb38eac0f8c57408c`](https://stellar.expert/explorer/testnet/tx/5512fa0041c0a32fa9a664a76fedb08fe8f47457a4dbc60eb38eac0f8c57408c) | SEP-41 Demo USD + bounded faucet (`<= 10,000 kUSDC`); minted `60,000 kUSDC` (`49929a25...`) |
| Soroswap `XLM/kUSDC` Pair | `CCWRXWGGEXWIWNJDFV4FDIUQLCM3RKBPOQNLXBOZFC3VRON5R2YPX72P` | [`deda4cab39f2d6681a385b44e2a254f224ef485fb20978f2ef5047a237a6328d`](https://stellar.expert/explorer/testnet/tx/deda4cab39f2d6681a385b44e2a254f224ef485fb20978f2ef5047a237a6328d) | Seeded `2,000 XLM + 242.8940 kUSDC` at live `$0.1214285` (`5d7a2f2c...`) |
| `DemoOracleA` | `CBOLLTK3Y4NGWSOXHZI6UD5UD32N44KJWQA3Z5RLMTTL22NWF4YN3SFD` | [`9498e876c692cd6520756fbfcee404d7ca1712383f3c9ac1201afdf68716a109`](https://stellar.expert/explorer/testnet/tx/9498e876c692cd6520756fbfcee404d7ca1712383f3c9ac1201afdf68716a109) | `Testnet demo oracle (Kyroos-controlled)` A (6 ticks seeded `f311c397...`) |
| `DemoOracleB` | `CB2RLYLC7OEJJ6SOKFDWOIIFJ4O42EV3SKYDUWD7FFIEIAT5XJA35R36` | [`4a533660822eadaeef24d1196bb38e64ff4be9fd979444adfddc06e7e6f74347`](https://stellar.expert/explorer/testnet/tx/4a533660822eadaeef24d1196bb38e64ff4be9fd979444adfddc06e7e6f74347) | `Testnet demo oracle (Kyroos-controlled)` B (6 ticks seeded `8818095a...`) |
| `DemoDualOracleGuard` | `CBLYJ36IKBXJYMXBORAOAEJCJJED6V2ESP4OUZJ473MK3DLT7GZDLELK` | [`023fa9ba452f9ad70f69209e25b05121f44eb6a25aedf4d8f3b7f403b236ea2c`](https://stellar.expert/explorer/testnet/tx/023fa9ba452f9ad70f69209e25b05121f44eb6a25aedf4d8f3b7f403b236ea2c) | **`demo guard, controlled prices`** (same `dual_oracle_guard.wasm`) |
| `KyroosDemoPool` | `CCSPLVYGT57Y7BCNXXXBG4TRPXS73DC4AMUKNXGYT62KWSBWUWLRLCAG` | [`684a3a708b5707bd222fe5826899cb507cf6ff4e66d5ea6960dda6fc466afba5`](https://stellar.expert/explorer/testnet/tx/684a3a708b5707bd222fe5826899cb507cf6ff4e66d5ea6960dda6fc466afba5) | Blend-compatible Testnet demo pool; seeded `50,000 kUSDC` (`fed271a5...`) |
| `RedStoneSep40Adapter` | `CCV3CLXAT5KMKXWNCETEA3ISTLS7Y32PODDZUJ4L3O7HOUXM4VBOQBEF` | [`6e0f40a7ff800d0c54ed7f1bbdc058fbd2ede54507c3c75ffbd4f09bb3099d19`](https://stellar.expert/explorer/testnet/tx/6e0f40a7ff800d0c54ed7f1bbdc058fbd2ede54507c3c75ffbd4f09bb3099d19) | Core (real stack, includes `kUSDC -> "USDC"`) |
| `DualOracleGuard` (real) | `CCHRNP3KGTZGB2VPRXXI6NJ2M2PVBDIYAYTL6J5DCE5D4JLHGPFFSXER` | [`461dd2bbb52433ce57dde1b22ede3625b76afde9232dea2b92a2f2311f2b7d40`](https://stellar.expert/explorer/testnet/tx/461dd2bbb52433ce57dde1b22ede3625b76afde9232dea2b92a2f2311f2b7d40) | Core real guard (Reflector CEX/DEX + RedStone SEP-40 Adapter) |
| `SwapAdapter` (real) | `CBOVU5ALIS6MDILSQVOYQ2VHAE5VJANOGQ6CMT5VMF3RYDGWKPZXQGGF` | [`801df3d503f10fdf441b1a853c7b860bbdfe13f9d8b4170af465657e561279c9`](https://stellar.expert/explorer/testnet/tx/801df3d503f10fdf441b1a853c7b860bbdfe13f9d8b4170af465657e561279c9) | Core real swap adapter |
| `KyroosPolicy` (real) | `CADNNOFQE7JD5FQIIUGPB22S4ASTUAAVAAN7BACT7K5JUBMQH57YFAGK` | [`352c0a908dc33eb01a8759d451f229511a44cca91bc8d26da9e7bbef97b67cc3`](https://stellar.expert/explorer/testnet/tx/352c0a908dc33eb01a8759d451f229511a44cca91bc8d26da9e7bbef97b67cc3) | Core real policy (`initial_pools = [CCSPLV..., CCEBVD...]`) |
| `KyroosProtector` (real) | `CAP3XIOGXY7ZIWRZARXGTOXPS7YRDOEVUM4ISWKCRVQY4XJA5X6QG3YG` | [`1842f2379cf5313296afc21ede252ddd1172d9954f6c096d1dfc059b8f23a7f0`](https://stellar.expert/explorer/testnet/tx/1842f2379cf5313296afc21ede252ddd1172d9954f6c096d1dfc059b8f23a7f0) | Core real protector |
| `SwapAdapter` (demo) | `CCTSGAMJOYUSBQY22SFV6WU2UWF2HPVQFQBX7MHAVGID7ZWSIUQGC2LU` | [`64ca4cc3ed64dcd4b3d85b643e2fa463a1d2eb2c34a30cab16cfd29b8f70e652`](https://stellar.expert/explorer/testnet/tx/64ca4cc3ed64dcd4b3d85b643e2fa463a1d2eb2c34a30cab16cfd29b8f70e652) | Demo stack swap adapter (reads `DemoDualOracleGuard`) |
| `KyroosPolicy` (demo) | `CBN2SORHZVUCL4VSBPIRHDBUV2TJH7LGRBCXRZOWIX52GM4MT63VQ7QC` | [`68339a4ffdfc30106c0f6913f44dc67c10fafdd2afd61ed94d1d9dcd92c97374`](https://stellar.expert/explorer/testnet/tx/68339a4ffdfc30106c0f6913f44dc67c10fafdd2afd61ed94d1d9dcd92c97374) | Demo stack policy (`initial_pools = [CCSPLV...]`) |
| `KyroosProtector` (demo) | `CCCDBVARNEERLTGJAU6YVAX35WFSNVWXOF65GTOXKEHZMMH7PIK7P7L2` | [`98cbf78bbb011e500542fad409eb51551ef5ce2f8cb7cd198b7af5ce9f37becf`](https://stellar.expert/explorer/testnet/tx/98cbf78bbb011e500542fad409eb51551ef5ce2f8cb7cd198b7af5ce9f37becf) | Demo stack protector (reads `DemoDualOracleGuard`) |

- **E2E execution status:** Held pending explicit owner approval.
