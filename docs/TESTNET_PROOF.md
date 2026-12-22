# Stellar Testnet evidence · 22 December 2026

**Stage 1 executed on the shared Blend V2 pool.** The [protector receipt](https://stellar.expert/explorer/testnet/tx/b2e926104eafba3cbb7ba4ad5d36bef3ebc3df4c79e7152d7d2694513dd3a0c5) records **55.3194901 USDC repaid, 0 XLM sold** and a guard health factor of **1.1900011 → 1.6500005**. A second RPC check found all 20 transactions successful, all five deployed Wasm hashes matching the release, and zero remaining debt, collateral, XLM and USDC at ledger 6388650.

The trigger was deliberate. Blend’s shared Testnet oracle (`CAZOKR…`) is a skewed mock outside our control. The pool used $0.4200 per XLM while the Kyroos guard reported $0.1105. The pool still applies its own rules. Kyroos used only Reflector and RedStone for protection. The proof script made no oracle writes. This demonstrates a signed repayment on a real Testnet pool. It does not demonstrate an actual price crash, imminent liquidation, a Stage 2 sale or a guaranteed outcome.

## Deployment

[Release manifest](market-release.json) · [Pinned registry](../packages/math-vectors/networks.json) · [Oracle evaluation](ORACLE_DEBUG.md)

| Contract | Testnet ID | Wasm SHA-256 |
| --- | --- | --- |
| RedStoneSep40Adapter | `CAATMMHWJK25OXJ4DB7MY5Q77DBEMTZS5A3KMLH7Q5YJTZMKTOHG7QGT` | `889b754aae5c3652cc233ea511c730bc10229dbf6d668912eb8f8a1eac82bc2d` |
| DualOracleGuard | `CDJ5RBBR4UDRBCD3ZNP56S3W2JMBTEPBFFMIT473OYRU4M4DMCGA5NL3` | `3861051740a07c844ac584ee93f59072bfb945aef7282e885de97f417c3f1815` |
| SwapAdapter | `CCX252QHM5OJKGXQXMQAQRSJZN4C2HEOLJJ3CVAANYDRT4CNUY4QKR27` | `b6b4e1262bcafce8c909fa829c3bd987901efc2c3b413b7953d8166e00a09445` |
| KyroosPolicy | `CDSJJQXBDRGR66AN7MKZWAIF6Z45H37Z5ER2FPJSMGJQLMDYHAYM5NLM` | `a90d3196c052d021b468bdea54552ff2a90884d72f7ffd6ee1578c915630f583` |
| KyroosProtector | `CBBBTQAFGCNRDAJZVJTRYRL76A4IAJA6DDZZ7OUQW7W7AOOJGWG5OL6H` | `78ce6b12740cb6a5a4795b1c280c9ed006fb3b045ff27d0ad52ebe9815fb494f` |

| Ledger | Operation | Testnet transaction |
| --- | --- | --- |
| 6388240 | Upload redstone_sep40_adapter.wasm | [`01abb81aed5879d62a5375ea04aa36f84560e6ca50950e1c2ee5fc1913820583`](https://stellar.expert/explorer/testnet/tx/01abb81aed5879d62a5375ea04aa36f84560e6ca50950e1c2ee5fc1913820583) |
| 6388241 | Deploy RedStoneSep40Adapter | [`5bbc1f83c7752a7ddf3ed105d0fc861a322bb8a7f43e8abfd66ff53a4cc4e018`](https://stellar.expert/explorer/testnet/tx/5bbc1f83c7752a7ddf3ed105d0fc861a322bb8a7f43e8abfd66ff53a4cc4e018) |
| 6388242 | Upload dual_oracle_guard.wasm | [`aeac011efe45e79890d7585e97cfe95f36876ea3fc8b131d3daf37c6e285f9a9`](https://stellar.expert/explorer/testnet/tx/aeac011efe45e79890d7585e97cfe95f36876ea3fc8b131d3daf37c6e285f9a9) |
| 6388243 | Deploy DualOracleGuard | [`b1fea42226a13edfa04d934a92cbe500d1f289c466b101ecc3ea22d8bcfec550`](https://stellar.expert/explorer/testnet/tx/b1fea42226a13edfa04d934a92cbe500d1f289c466b101ecc3ea22d8bcfec550) |
| 6388244 | Upload swap_adapter.wasm | [`397528c9eb55f11f4e522a51e47baecfb0fc8460aec44da445ff079d261d281d`](https://stellar.expert/explorer/testnet/tx/397528c9eb55f11f4e522a51e47baecfb0fc8460aec44da445ff079d261d281d) |
| 6388245 | Deploy SwapAdapter | [`a92b6bc33ba38aada0fa52a2e688b3e2a06e85765ffce2ec68ef4d43fbe69638`](https://stellar.expert/explorer/testnet/tx/a92b6bc33ba38aada0fa52a2e688b3e2a06e85765ffce2ec68ef4d43fbe69638) |
| 6388246 | Upload kyroos_policy.wasm | [`bd1b9d3e9c97ff0a2ab6d89a44ceed08c6de183736dc5a5068e824bcffcdfd2e`](https://stellar.expert/explorer/testnet/tx/bd1b9d3e9c97ff0a2ab6d89a44ceed08c6de183736dc5a5068e824bcffcdfd2e) |
| 6388247 | Deploy KyroosPolicy | [`d1369ea4b1ca23b476a833a3acd957b5e4842a687fbf911ff23ecbcad4cf90b7`](https://stellar.expert/explorer/testnet/tx/d1369ea4b1ca23b476a833a3acd957b5e4842a687fbf911ff23ecbcad4cf90b7) |
| 6388248 | Upload kyroos_protector.wasm | [`4bb8b0c2ae6de8040cb644cb9f4d9bb8e67576180203065f515aac099c59c130`](https://stellar.expert/explorer/testnet/tx/4bb8b0c2ae6de8040cb644cb9f4d9bb8e67576180203065f515aac099c59c130) |
| 6388249 | Deploy KyroosProtector | [`dc8236956d1a919460cd8b5b751327770f226b59954f2899ba446a3afcfec8b2`](https://stellar.expert/explorer/testnet/tx/dc8236956d1a919460cd8b5b751327770f226b59954f2899ba446a3afcfec8b2) |

## Position and cleanup

- Pool `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` and temporary smart account `CDNIOCUYIRSOIHJBTQIXGRMV7KZFNKU4UHEBRMZUBDQNRRJ76E73AYBH`.
- A scripted software passkey authorized account setup. The sponsor funded 2,600 XLM. The account supplied 2,500 XLM and borrowed 198.4289280 Blend USDC, held as the repayment reserve. The signed rule used a 1.35 trigger, 1.65 target and 198.4289280 USDC cap.
- [Before and after snapshots](market-stage1.json) give a guard estimate of 1.1899 → 1.6500 and a separate pool-price estimate of **4.5242 → 6.2731**. These are displayed at four decimal places at different reads. The execution receipt above is authoritative for the guard during repayment.
- Execution was enabled only within the proof process for one protect call. Cleanup used a small existing USDC balance for accrued interest, repaid the balance, withdrew collateral, returned residual USDC and swept 2,600.0076 XLM. The sponsor’s displayed XLM change over this proof was −1.1744. Nothing was minted. The keeper was verified in dry-run mode afterward. No existing borrower rule was migrated.

| Ledger | Operation | Testnet transaction |
| --- | --- | --- |
| 6388259 | deploySmartAccount | [`efd0f933756eca1fff66d6fa31017a132d8b1ae440d94169e839f4928c477260`](https://stellar.expert/explorer/testnet/tx/efd0f933756eca1fff66d6fa31017a132d8b1ae440d94169e839f4928c477260) |
| 6388260 | fundSmartAccount | [`b803208d8113cd9bc018d8078342710575dadf3feb010855e4ea4c9a30365e41`](https://stellar.expert/explorer/testnet/tx/b803208d8113cd9bc018d8078342710575dadf3feb010855e4ea4c9a30365e41) |
| 6388262 | supplyAndBorrow | [`10345a092e3aaf07629b5df37278e6f528c1c519304ab8c2426220d835675042`](https://stellar.expert/explorer/testnet/tx/10345a092e3aaf07629b5df37278e6f528c1c519304ab8c2426220d835675042) |
| 6388264 | armPolicy | [`3a6a24d013679ed5a39502c7647a8ebd52aa09a3b48338806d3456e741774fea`](https://stellar.expert/explorer/testnet/tx/3a6a24d013679ed5a39502c7647a8ebd52aa09a3b48338806d3456e741774fea) |
| 6388265 | stage1Protect | [`b2e926104eafba3cbb7ba4ad5d36bef3ebc3df4c79e7152d7d2694513dd3a0c5`](https://stellar.expert/explorer/testnet/tx/b2e926104eafba3cbb7ba4ad5d36bef3ebc3df4c79e7152d7d2694513dd3a0c5) |
| 6388267 | usdcInterestDustTopup | [`73f4fd27afc2025b0427bbbe40da3dec7105a780e39f7db716a0be5aaccc3ee9`](https://stellar.expert/explorer/testnet/tx/73f4fd27afc2025b0427bbbe40da3dec7105a780e39f7db716a0be5aaccc3ee9) |
| 6388268 | repayDebt | [`d9fb2777d81c1ace9c913673a51e2e5ac20be9aeb3dbc7b777c40aa9083092a4`](https://stellar.expert/explorer/testnet/tx/d9fb2777d81c1ace9c913673a51e2e5ac20be9aeb3dbc7b777c40aa9083092a4) |
| 6388270 | withdrawCollateral | [`dd74e078ba95e43cf8e773edc515eea539994ecf30497233a4fe2b9f7000ce09`](https://stellar.expert/explorer/testnet/tx/dd74e078ba95e43cf8e773edc515eea539994ecf30497233a4fe2b9f7000ce09) |
| 6388271 | returnResidualUsdc | [`bef25f2c437c5155c02e56b63ba8add6f6f10537098ad7dcb124e999e20b3ff9`](https://stellar.expert/explorer/testnet/tx/bef25f2c437c5155c02e56b63ba8add6f6f10537098ad7dcb124e999e20b3ff9) |
| 6388272 | sweepXlm | [`87e3f12dc080a5bdeab30a6a55967c5fd74090ac968206b146b6424df4963fd6`](https://stellar.expert/explorer/testnet/tx/87e3f12dc080a5bdeab30a6a55967c5fd74090ac968206b146b6424df4963fd6) |

## Read-only verification

Run `node scripts/verify-market-release.mjs` and `node scripts/verify-blend-receipt.mjs` after building. RPC receipt history is finite. An expired receipt cannot be reproduced by re-running a deployment. See [the market boundary review](NO_MOCK_AUDIT.md) for scope and remaining checks.

---

## Archived releases prior to the market-only build

Older commands, environment variables and results below are historical. Simulation results use controlled prices. Retired market IDs are abbreviated here and in the handoff. See commit `03e3f9a` for the originals. Use only the release manifest above for the current configuration.

# TESTNET_PROOF.md — Stellar Testnet Deployment & End-to-End Verification Proof

**Scope:** Stellar Testnet only (`KEEPER_EXECUTE=false` default for daemon). All addresses, WASM hashes, transaction hashes, resource measurements, and network limits below are recorded directly from live toolchain/RPC outputs.

---

## 1. Release WASM Artifacts (`stellar contract build`)

| Contract Crate | Binary | Size (bytes) | Verified WASM Hash (`sha256`) | Notes |
| --- | --- | ---: | --- | --- |
| --- | --- | ---: | --- |
| `redstone-sep40-adapter` | `target/wasm32v1-none/release/redstone_sep40_adapter.wasm` | 8,848 | `853ce82943e40a6080f2aa2a96695aae6cdeea6f20c60beb54b4c3ae9b7e0295` | Unchanged |
| `dual-oracle-guard` | `target/wasm32v1-none/release/dual_oracle_guard.wasm` | 11,665 | `b53d80bca0d779f40c54ddf97743c884a3545d0faec83aec28a205604c40b536` | Unchanged |
| `swap-adapter` | `target/wasm32v1-none/release/swap_adapter.wasm` | 10,015 | `1e33e98442cb56218d01b0b338715326e5e6bf411c65a63d4384030506e3e0dd` | Unchanged |
| `kyroos-policy` | `target/wasm32v1-none/release/kyroos_policy.wasm` | 34,571 | `8d5ef618cfbd59738f07ba138411a9b369ce98afd9d60614d43fc9c86ea74e33` | Unchanged |
| `kyroos-protector` | `target/wasm32v1-none/release/kyroos_protector.wasm` | 31,178 | `d24a5abb3280ad519f04af0f1f25838296afc20e30740e1f12860a4ece04a1e1` | Enforces on-chain `ProtectParams::swap_deadline` (`now <= swap_deadline <= now + 600`) for zero-signer safety |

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

### 4e. Measured Public Liquidity vs. Backstop Gap (`CBAIM3...`) & Message for Blend Team
Re-verified on-chain against `CBDVWXT...` (backstop), `CA5UT...` (Comet 80:20 `BLND:USDC`), and Soroswap Testnet pairs:
- **Comet `CA5UT...` Live State:** `totalSupply = 1,404,827.20 LP`, `BLND = 11,336,291.15`, `blendUsdc = 832,145.50` (`1 LP = 8.0695 BLND + 0.5923 Blend USDC`; `Comet spot = 0.2945 Blend USDC/BLND`).
- **Required for Blend Activation (`PC = BLND^0.8 * USDC^0.2 >= 200,000`):** **~`41,786.53` Comet LP** = **`337,197.50 BLND` + `24,752.13 Blend USDC`** (vs. `0` currently deposited on `CBAIM3...`, and `55,922.95 LP` on active shared pool `CCEBVD...`).
- **Available Public Testnet Liquidity:**
  - `Soroswap XLM/BLND`: **does not exist (`null`)** on factory `CDP3HM...`.
  - `Soroswap blendUsdc/BLND` (`CCLDDDTH2CWR32CMZVFNVW5W5CKDI3M5VN4XRF7IEQZUSMQOS7CA3Q2K`): total reserves = **`2,261.00 BLND`** + **`221.74 Blend USDC`** (< 0.7% of BLND needed).
  - `Soroswap xlmBlendUsdc` (`CBR76WMT6J733CCVBP23M2EL5QGP5HXLPEFNFZGZ7IB6QHOJAHP7YM3V`): total reserves = **`14,984.85 Blend USDC`** + **`67,905.89 XLM`** (`1,000 XLM` quotes `216.83 Blend USDC`; `5,000 XLM` quotes `1,024.81 Blend USDC`).
- **Conclusion:** Activation cannot be reached with public swaps or small Testnet env spend caps; `CBAIM3...` stays parked (not added to `networks.json` under `ownPool`).

> **Message for Blend Team (Testnet Pool Activation Request):**
> Hi Blend team — we are building Kyroos Finance, an open-source non-custodial liquidation protection layer on Stellar Smart Accounts (`v0.8.0`). We deployed an isolated Testnet demo pool (`CBAIM3BJ5YTCZ3TBJC3MVKMAJ6FSKLSZ5OM6GQ5G7KN2MKIU5VEA64JR`) paired with a Reflector/RedStone-synced SEP-40 oracle (`CBUSTX5FFSAXWJC7YKWTAFLMFILTB3U7CVLTA5XMTEHU7BXNKRHTCXGH`, avoiding writes to the shared `CAZOKR...` mock oracle), with XLM/USDC reserves queued and set. Activating `set_status(0)` currently returns `#1204 StatusNotAllowed` because `CBAIM3...` has `0` backstop LP (`41,786.53` Comet LP = `~337,198 BLND + ~24,752 Blend USDC` required, far exceeding public Testnet AMM liquidity where `blendUsdc/BLND` holds only `2,261 BLND`). Could you please grant or seed the backstop LP deposit for `CBAIM3BJ5YTCZ3TBJC3MVKMAJ6FSKLSZ5OM6GQ5G7KN2MKIU5VEA64JR` (and/or seed `blendUsdc` reserve liquidity) so we can verify Stage 2 Mode B swaps against a real Blend factory pool on Testnet? Thank you!

---

## 5. Demo Token Track (`kUSDC`, `XLM/kUSDC`, Controlled Demo Guard & Blend-Compatible `KyroosDemoPool`)

### 5a. Contract Oracle Price Trace & Controlled Demo Guard Design
- **Where Protector, Policy, and SwapAdapter read prices:**
  - `KyroosProtector::protect()` (`contracts/kyroos-protector/src/lib.rs:207,370-379,542-550,674-685`) calls `DualOracleGuard::validate_price(Asset::Stellar(addr))` on every active/target reserve in `pool.get_reserve_list()` for trigger check (`hf_before_7 <= trigger_hf_7`), `hf_before_7`/`hf_after_7` calculation, Stage 1/2 sizing, and swap `min_out` floor. It never reads `pool.get_config().oracle`.
  - `KyroosPolicy::enforce()` (`contracts/kyroos-policy/src/lib.rs:292-315,409-448`) calls `DualOracleGuard::validate_price` (and receives `p_min_14`/`p_max_14` from `set_execution_oracle_bounds`) to enforce swap `min_out >= oracle_floor`.
  - `SwapAdapter::swap_exact_in()` (`contracts/swap-adapter/src/lib.rs:149-173`) calls `DualOracleGuard::validate_price` to enforce `min_out >= oracle_floor`.
- **Two-Guard Separation:**
  - **Real Guard (`CCHRNP3K…`):** Stays strictly on live **Reflector CEX/DEX** + **RedStone SEP-40 Adapter** (`CCV3CLXA…`). `kUSDC` is aliased to `Asset::Other("USDC")` (`"USDC"` RedStone feed) so it tracks 1:1 USD (`~$0.9998`).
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
| `RedStoneSep40Adapter` | `CCV3CLXA…` | [`6e0f40a7ff800d0c54ed7f1bbdc058fbd2ede54507c3c75ffbd4f09bb3099d19`](https://stellar.expert/explorer/testnet/tx/6e0f40a7ff800d0c54ed7f1bbdc058fbd2ede54507c3c75ffbd4f09bb3099d19) | Core (real stack, includes `kUSDC -> "USDC"`) |
| `DualOracleGuard` (real) | `CCHRNP3K…` | [`461dd2bbb52433ce57dde1b22ede3625b76afde9232dea2b92a2f2311f2b7d40`](https://stellar.expert/explorer/testnet/tx/461dd2bbb52433ce57dde1b22ede3625b76afde9232dea2b92a2f2311f2b7d40) | Core real guard (Reflector CEX/DEX + RedStone SEP-40 Adapter) |
| `SwapAdapter` (real) | `CBOVU5AL…` | [`801df3d503f10fdf441b1a853c7b860bbdfe13f9d8b4170af465657e561279c9`](https://stellar.expert/explorer/testnet/tx/801df3d503f10fdf441b1a853c7b860bbdfe13f9d8b4170af465657e561279c9) | Core real swap adapter |
| `KyroosPolicy` (real) | `CADNNOFQ…` | [`352c0a908dc33eb01a8759d451f229511a44cca91bc8d26da9e7bbef97b67cc3`](https://stellar.expert/explorer/testnet/tx/352c0a908dc33eb01a8759d451f229511a44cca91bc8d26da9e7bbef97b67cc3) | Core real policy (`initial_pools = [CCSPLV..., CCEBVD...]`) |
| `KyroosProtector` (real) | `CBFCPY3D…` | [`8d9f61851afc46f4a97381feb4c4d8af8d0dab3ba236f0e4523723a4462d907e`](https://stellar.expert/explorer/testnet/tx/8d9f61851afc46f4a97381feb4c4d8af8d0dab3ba236f0e4523723a4462d907e) | Core real protector (`kyroos_protector.wasm` upload [`a258f66d...`](https://stellar.expert/explorer/testnet/tx/a258f66d109371ae82af3ba13c556a3e806a46a23148069788c5d288c18b44d9)) |
| `SwapAdapter` (simulation) | `CCTSGAMJOYUSBQY22SFV6WU2UWF2HPVQFQBX7MHAVGID7ZWSIUQGC2LU` | [`64ca4cc3ed64dcd4b3d85b643e2fa463a1d2eb2c34a30cab16cfd29b8f70e652`](https://stellar.expert/explorer/testnet/tx/64ca4cc3ed64dcd4b3d85b643e2fa463a1d2eb2c34a30cab16cfd29b8f70e652) | Simulation stack swap adapter (reads `SimulationDualOracleGuard`) |
| `KyroosPolicy` (simulation) | `CBN2SORHZVUCL4VSBPIRHDBUV2TJH7LGRBCXRZOWIX52GM4MT63VQ7QC` | [`68339a4ffdfc30106c0f6913f44dc67c10fafdd2afd61ed94d1d9dcd92c97374`](https://stellar.expert/explorer/testnet/tx/68339a4ffdfc30106c0f6913f44dc67c10fafdd2afd61ed94d1d9dcd92c97374) | Simulation stack policy (`initial_pools = [CCSPLV...]`) |
| `KyroosProtector` (simulation) | `CCBCBX7HWLXK73PIZZBA22HL4GNEZKL4NHDEGRUTNC72JOLNVHIET6KA` | [`f95e84fa948469f65fc8bb2bc6ea51298e0afa293a6706e06a620f826f63d61c`](https://stellar.expert/explorer/testnet/tx/f95e84fa948469f65fc8bb2bc6ea51298e0afa293a6706e06a620f826f63d61c) | Simulation stack protector (reads `SimulationDualOracleGuard` & enforces bounded `swap_deadline`) |

- **E2E execution status:** Executed cleanly below against `SimulationPool` (`CCSPLVYGT57Y7BCNXXXBG4TRPXS73DC4AMUKNXGYT62KWSBWUWLRLCAG`).

---

## 6. Simulation pool E2E (Blend-compatible mock pool, controlled prices)

> **Scope & Infrastructure Notice:** Strictly Stellar Testnet Crash Lab simulation infrastructure (`SimulationPool`, `KusdcToken`, `SimOracleA`, `SimOracleB`, `SimulationDualOracleGuard` = `"simulation guard, controlled prices"`). For this live E2E run only, the keeper daemon ran temporarily with `KEEPER_EXECUTE=true KEEPER_SIMULATION_MODE=true KEEPER_CRASH_LAB_PAUSED=true`, then was immediately stopped and restarted in its safe default **`KEEPER_EXECUTE=false`** mode.

### 6a. Soroswap `XLM/kUSDC` Stage 2 Swap Size & Price-Impact Simulation (`scripts/crash-lab-driver.mjs --simulate-swaps`)
- **Liquidity deepening TXs:** Minted `607.2349 kUSDC` ([`fdde2bd3ac1b7a4dc63a1073659a7e615aace9c38cf903e57ef77bdc16cd87cc`](https://stellar.expert/explorer/testnet/tx/fdde2bd3ac1b7a4dc63a1073659a7e615aace9c38cf903e57ef77bdc16cd87cc)) and added `5,000 XLM` LP to `CCWRXWGGEXWIWNJDFV4FDIUQLCM3RKBPOQNLXBOZFC3VRON5R2YPX72P` ([`4db6463344b1a6b32150148be4013a68a537b69c5734be6b5cd91bbd8e6907eb`](https://stellar.expert/explorer/testnet/tx/4db6463344b1a6b32150148be4013a68a537b69c5734be6b5cd91bbd8e6907eb)).
- **Post-reset pair state:** `7,040.55 XLM / 847.9474 kUSDC` (`AMM marginal spot = $0.120438/XLM`, `SimulationDualOracleGuard p_min = $0.120391/XLM`).

| Swap Size (`XLM`) | Simulated Out (`kUSDC`) | Effective Price | AMM Price Impact | Cost vs Oracle Guard | Fits `200 bps` Cap | Fits `500 bps` Cap |
| ---: | ---: | ---: | ---: | ---: | --- | --- |
| `25` | `2.9913` | `$0.119653` | `65 bps` | `61 bps` | Yes | Yes |
| `50` | `5.9616` | `$0.119232` | `100 bps` | `96 bps` | Yes | Yes |
| `100` | `11.8400` | `$0.118400` | `169 bps` | `165 bps` | Yes | Yes |
| `200` | `23.3539` | `$0.116769` | `305 bps` | `301 bps` | No | Yes |
| `400` | `45.4558` | `$0.113639` | `564 bps` | `561 bps` | No | No |
| `800` | `86.2861` | `$0.107858` | `1,045 bps` | `1,041 bps` | No | No |
| `1,600` | `156.6333` | `$0.097896` | `1,872 bps` | `1,869 bps` | No | No |

### 6b. End-to-End Lifecycle, Health Factors & Transaction Hashes (Latest Run Post-`swap_deadline` Redeploy)
- **Smart Account (`v0.8.0`):** `CBWK6TOGQLPFJW2WFMYYQMZIAEZOPG36ULM254ULAD66PBMDIJZ4AJHQ` (deploy `tx`: [`8904eaf59668d7829b28159cd8c318254cf1afbce0f63a41f1a44226cc322030`](https://stellar.expert/explorer/testnet/tx/8904eaf59668d7829b28159cd8c318254cf1afbce0f63a41f1a44226cc322030); `context_rule_id = 1`, `trigger_hf = 1.15`, `target_hf = 1.30`, `max_cost_bps = 350`, `cooldown = 15 ledgers`, `swap_deadline` window `<= 600s`).

| Lifecycle Step | TX Hash / Explorer Link | Measured State / Amounts |
| --- | --- | --- |
| `KusdcToken::faucet(17.00 kUSDC)` | [`91005f3692fbd89723506ed36825c0f7b5de40d66dc0a2b26c13031e4281ce66`](https://stellar.expert/explorer/testnet/tx/91005f3692fbd89723506ed36825c0f7b5de40d66dc0a2b26c13031e4281ce66) | Reserve buffer seeded `17.00 kUSDC` (`170,000,000` stroops) |
| `SimulationPool::submit` (`1,200 XLM` + `86 kUSDC`) | [`c110e6c68b9e0fff8becef58a853fd1cce4c5c203716fa1630e12f3fc8a39663`](https://stellar.expert/explorer/testnet/tx/c110e6c68b9e0fff8becef58a853fd1cce4c5c203716fa1630e12f3fc8a39663) | `HF = 1.1969115` at `$0.1203911/XLM` |
| `SimulationKyroosProtector::activate_policy` | [`4a4fd4cc15a25efd351599ba1c281d6acafee2c9a050e5a17e655da2c0636e36`](https://stellar.expert/explorer/testnet/tx/4a4fd4cc15a25efd351599ba1c281d6acafee2c9a050e5a17e655da2c0636e36) | Installed 5 zero-signer `CallContract` rules atomically (`ruleId = 1`) |
| Gradual crash Phase A (`$0.12039 -> $0.11000`, 3 steps + settle) | Settle A [`81753cdd...`](https://stellar.expert/explorer/testnet/tx/81753cdd04fd29619464d3ad7c2f658f6797e105358c0eaf34005f8e87f73cce), Settle B [`5f2b4444...`](https://stellar.expert/explorer/testnet/tx/5f2b44445706ae7e7a55acdf1e412d37f54bb82b400e52e5fd7de9ea63776ff9), AMM [`684be30c...`](https://stellar.expert/explorer/testnet/tx/684be30c83b3981f08a1ac0be86a5a4e934c72049bed0333e694a83155ce064d) | Guard `p_min_14 = 11,000,000,000,000`, `HF = 1.0936046` |
| **Stage 1 Reserve-First `protect()`** *(ledger 6302311)* | [`21682dc9acf18d974f09101e5ccc1c19d28b18fb8cb332addfd20549f07711b8`](https://stellar.expert/explorer/testnet/tx/21682dc9acf18d974f09101e5ccc1c19d28b18fb8cb332addfd20549f07711b8) | `hf_before = 1.0936046` -> **`hf_after = 1.3000000`**; repaid **`13.6538462 kUSDC`** from reserve; **`0 XLM`** sold |
| Gradual crash Phase B (`$0.11000 -> $0.09500`, 4 steps + settle) | Settle A [`ad937535...`](https://stellar.expert/explorer/testnet/tx/ad9375351fbc66d0966cae23e08098ec18c7a1c5657c29de89d24c896ecc6aa0), Settle B [`b41c19b5...`](https://stellar.expert/explorer/testnet/tx/b41c19b5196a3f1489d40cc67ca64b7054dd639bdc5537ccaa4e1a6a6e7aa47b), AMM [`8355eef2...`](https://stellar.expert/explorer/testnet/tx/8355eef2ebb89f0a7ce3e2190498fa371ea3e2202f5eaf0f1f9153ac9731730f) | Guard `p_min_14 = 9,500,000,000,000`, `HF = 1.1227272` |
| **Stage 2 Mode B Swap+Repay `protect()`** *(autonomous keeper, ledger 6302331)* | [`aa4bee3e86f3ab2005aa0098fe779ca435f9387beeca7f18a9c521d2c5d354ca`](https://stellar.expert/explorer/testnet/tx/aa4bee3e86f3ab2005aa0098fe779ca435f9387beeca7f18a9c521d2c5d354ca) | `hf_before = 1.1227272` -> **`hf_after = 1.2941305`**; remaining reserve repaid **`3.3461538 kUSDC`** + swapped **`153.5465169 XLM`** -> repaid **`14.2668669 kUSDC`** *(Round 2 refused thin-pool slippage safely, ending `1,046.4534831 XLM` / `54.7331331 kUSDC` debt)* |
| **Sudden Drop `-35%` Shock (`SimOracleB -> $0.06175`)** | [`229604a92f0aa941500f5c9c21dfd269b6887d34cad784c5692a0abb23a8fb4f`](https://stellar.expert/explorer/testnet/tx/229604a92f0aa941500f5c9c21dfd269b6887d34cad784c5692a0abb23a8fb4f) | `SimulationDualOracleGuard::validate_price` halted with **`HostError: Error(Contract, #1105)`** (`5,384 bps` spread); keeper transitioned vault to **`PAUSED_ORACLE_HALT`** (ledger `6302335`) with `0` transactions |
| Post-E2E Reset (`SimOracleA/B` + `XLM/kUSDC` AMM) | OracleA [`02901874...`](https://stellar.expert/explorer/testnet/tx/02901874e0bb45939efd353fefc940b9293eeef403a7b9ecd619f5360f34c609), OracleB [`440d4247...`](https://stellar.expert/explorer/testnet/tx/440d4247057f73be9d064ba497879db6ae6f85a93550773f4d48c71b3e71db18), AMM [`5ab1e7db...`](https://stellar.expert/explorer/testnet/tx/5ab1e7db7c81170d027a163dc3f20428d13f47bca7eb8f0a49ccb38dd7d9ed38) | Restored live spot (`$0.120391/XLM` guard, `$0.12044/XLM` AMM) |

### 6c. Live Testnet `simulateTransaction` vs Network Per-Tx Limits & Rust Test-Host Resource Usage

Soroban Testnet per-transaction limits queried directly from RPC `getLedgerEntries` (`ConfigSetting` ledger keys):
- **`configSettingContractComputeV0`:** `txMaxInstructions = 400,000,000`, `ledgerMaxInstructions = 580,000,000`, `txMemoryLimit = 41,943,040 B` (`40 MiB`)
- **`configSettingContractLedgerCostV0`:** `txMaxDiskReadEntries = 200`, `txMaxWriteLedgerEntries = 200`, `txMaxDiskReadBytes = 200,000 B`, `txMaxWriteBytes = 132,096 B`
- **`configSettingContractBandwidthV0`:** `txMaxSizeBytes = 132,096 B`, `ledgerMaxTxsSizeBytes = 864,000 B`

| Resource Metric | Testnet Per-Tx Limit | Test-Host (`lab-mocks`) Stage 1 / Stage 2 | Live Stage 1 (`21682dc9...`) | Stage 1 % of Limit | Live Stage 2 (`aa4bee3e...`) | Stage 2 % of Limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **CPU Instructions** | `400,000,000` | `3,414,090` / `16,932,986` | **`45,172,274`** | **11.29%** | **`83,083,224`** | **20.77%** |
| **Disk Read Entries** | `200` | `—` | `25` | **12.50%** | `34` | **17.00%** |
| **Write Ledger Entries** | `200` | `—` | `8` | **4.00%** | `16` | **8.00%** |
| **Disk Read Bytes** | `200,000 B` | `—` | `0 B` | **0.00%** | `0 B` | **0.00%** |
| **Write Bytes** | `132,096 B` | `—` | `1,984 B` | **1.50%** | `4,544 B` | **3.44%** |
| **`minResourceFee`** | `—` | `—` | `3,064,385` stroops | `—` | `1,989,344` stroops | `—` |

*Note: Live Stage 2 reached `83,083,224` CPU instructions (`20.77%` of Testnet's `400,000,000` per-transaction compute cap, and within the `100,000,000` test-host cap asserted in `lab-mocks`), covering nested `SmartAccount::__check_auth`, `KyroosPolicy::enforce`, `SwapAdapter::swap_exact_in`, `SoroswapRouterDirect`, and Round 2 thin-pool rollback. `txMemoryLimit` (`41,943,040 B`) and `txMaxSizeBytes` (`132,096 B`) are enforced by Soroban validators and not emitted per-resource in `simulateTransaction` JSON.*

---

## 7. Real Blend Pool (`CCEBVD...`) Live Stage 1 Execution (Real Guard, Zero Oracle Writes)

Opened a real position on `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` (`1,000 XLM` supplied, `95 Blend USDC` borrowed and kept in the Smart Account as the emergency reserve) using the real-guard contracts (`CBFCPY3D…`, `CADNNOFQ…`, `CCHRNP3K…`) with zero oracle writes. Because the real guard prices XLM at `~$0.1206` while Blend's external `mockOracle` prices XLM at `$0.4200`, the position starts below the `1.15` trigger in guard units (`1.0858`) while remaining healthy (`3.7800`) on the pool oracle.

| Step | TX Hash / Explorer Link | Guard HF (`$0.1206/XLM`) | Pool-Oracle HF (`$0.42/XLM`) | Notes |
| --- | --- | ---: | ---: | --- |
| Smart Account (`CCO2CSTI...`) Deploy | [`44ec1b0d1ef8f722d498e577fa5f6e580ee500ea7669ebfcc80c91c3eec30b13`](https://stellar.expert/explorer/testnet/tx/44ec1b0d1ef8f722d498e577fa5f6e580ee500ea7669ebfcc80c91c3eec30b13) | `—` | `—` | `v0.8.0` WebAuthn Smart Account |
| `CCEBVD::submit` (`1,000 XLM` + `95 USDC`) | [`76e5b5cc751a1ce71c03b104599684be9b4443b3dda5ae8bafbac5a0bc17650d`](https://stellar.expert/explorer/testnet/tx/76e5b5cc751a1ce71c03b104599684be9b4443b3dda5ae8bafbac5a0bc17650d) | **`1.0857659`** | **`3.7799999`** | `95.00 USDC` kept as reserve (`oracleSpread = 20 bps`) |
| `KyroosProtector::activate_policy` (`ruleId = 1`) | [`e7a2b8a8efc78210b1631c4b485169e42c962c505a1740f7d12bf82898935c7f`](https://stellar.expert/explorer/testnet/tx/e7a2b8a8efc78210b1631c4b485169e42c962c505a1740f7d12bf82898935c7f) | `1.0857659` | `3.7799999` | `trigger = 1.15`, `target = 1.30`, `maxCost = 200 bps` |
| **Stage 1 `KyroosProtector::protect()`** *(ledger 6302507)* | [`1ee1d5431f3609c36ee180f32b0812fef5fb0668930be4ff1babcff52a6e8f95`](https://stellar.expert/explorer/testnet/tx/1ee1d5431f3609c36ee180f32b0812fef5fb0668930be4ff1babcff52a6e8f95) | **`1.3000009`** | **`4.5258403`** | Repaid **`15.6555072 USDC`** (`0 XLM` sold); `cpu = 63,928,101` (`15.98%`), `readEntries = 46`, `writeEntries = 8`, `writeBytes = 1,672 B` |

### 7b. Follow-Up Run: Real Blend USDC Swap (`DEMO_USER_SECRET`) & `CCEBVD...` Trigger-Test Stage 1 Run
> **Scope Note:** The run below demonstrates Kyroos's guard + Stage 1 Reserve-First execution on the real Blend Testnet pool `CCEBVD...` using a Trigger-test policy threshold (`1.35` vs guard `HF = 1.1942`) due to the skewed `$0.42` pool oracle — **it does NOT simulate or prove a live XLM price crash.**

| Step | Account / Target | Tx Hash | Result / Observed State |
| :--- | :--- | :--- | :--- |
| `tokens.blendUsdc::trust` | `GBDU4OAZ...` | [`d3e3a6d94eea2174e3c5054c3f42e1f45afbfe8a0dc83f5fb6a696bbd3935c25`](https://stellar.expert/explorer/testnet/tx/d3e3a6d94eea2174e3c5054c3f42e1f45afbfe8a0dc83f5fb6a696bbd3935c25) | Established SAC trustline for `CAQCFV...` |
| Soroswap `50 XLM -> tokens.blendUsdc` (`CBR76WMT...`) | `GBDU4OAZ...` | [`50b1b84568205eca9345a1c42d96eb322af0a20c91165e7525b66d52ef36f4d2`](https://stellar.expert/explorer/testnet/tx/50b1b84568205eca9345a1c42d96eb322af0a20c91165e7525b66d52ef36f4d2) | Confirmed **`+11.0085496` Blend USDC** (`tokens.blendUsdc` `CAQCFV...`) received (`contract_debited` effect) |
| Deploy Smart Account v0.8.0 | `CDBXOIXF3AMACREEBC3TP33QKIPFT76FJJGWIEU5HJP2TPBGVL54LTBO` | [`ec5d1adf223d2509747a7562459ffafcd321a322aee5c53a3427fbc54e44664d`](https://stellar.expert/explorer/testnet/tx/ec5d1adf223d2509747a7562459ffafcd321a322aee5c53a3427fbc54e44664d) | WebAuthn v0.8.0 vault deployed via `TEST_USER_SECRET` (`GDD353RW...`) |
| Fund SA (`3,000 XLM`) | `CDBXOIXF...` | [`b891684d49bbf662af5835479260d2219cd6640f7aa47d7683f0298b543bed44`](https://stellar.expert/explorer/testnet/tx/b891684d49bbf662af5835479260d2219cd6640f7aa47d7683f0298b543bed44) | `3,000 XLM` moved to SA |
| Supply `2,500 XLM` + Borrow `210 USDC` (`CCEBVD...`) | `CDBXOIXF...` | [`b572976838b45e6d18dba7c7bf3ada72b162daa6a552be42277e38df420d8bb0`](https://stellar.expert/explorer/testnet/tx/b572976838b45e6d18dba7c7bf3ada72b162daa6a552be42277e38df420d8bb0) | **Before:** Guard HF **`1.1942`** (`$0.1173`), Pool Oracle HF **`4.2749`** (`$0.4200`) |
| Arm `KyroosPolicy` (`ruleId = 1`) | `CDBXOIXF...` | [`92018c81acb90f04dd52f83dc399f04ea1a88be640cfcb0e671938465941c860`](https://stellar.expert/explorer/testnet/tx/92018c81acb90f04dd52f83dc399f04ea1a88be640cfcb0e671938465941c860) | Trigger `1.35`, Target `1.65`, Max Cost `200 bps` |
| Live Stage 1 `protect()` (single run) | `CDBXOIXF...` | [`652d5376a134c44a26c2effd0d9dab6b238e1e6d08cd7eae63053f2ff893b0b2`](https://stellar.expert/explorer/testnet/tx/652d5376a134c44a26c2effd0d9dab6b238e1e6d08cd7eae63053f2ff893b0b2) | **After:** Guard HF **`1.6485`**, Pool Oracle HF **`5.9066`**; Debt `$210.00 -> $151.99` (`0 XLM` sold) |

---

## 8. `networks.json` On-Chain Testnet Address Audit (`43 / 43` Active After Cleanup)

Queried every Testnet `C...` contract (`getLedgerEntries` persistent contract instance), `wasmHash` (`getLedgerEntries` contract code), and `G...` account (Horizon `/accounts/`) listed in `packages/math-vectors/networks.json`:
- **Verified Existing (`43 / 43` remaining in `networks.json`):** `ozSmartAccountV080` (wasmHash + verifiers + 3 reference policies), `blendV2` (`pool`, `factory`, `backstop`, `mockOracle`, `blndToken`), `tokens` (`xlmSac`, `blendUsdc`, `circleUsdc`, `circleUsdcIssuer`, `weth`, `wbtc`, `kusdc`), `oracles` (`reflectorExternalCexDex`, `reflectorSdex`, `reflectorFx`, `redstoneMultiFeedAdapter`, `chainlinkProxy`, `pyth`), `soroswap` (`router`, `factory`, `aggregatorV3`, `xlmBlendUsdc`, `xlmCircleUsdc`, `xlmKusdc`), `kyroos` (all 5 core + 7 simulation contracts + `keeperPublicKey`).
- **Removed (`NOT_FOUND`):** `testnet.oracles.band` (`CBRV5ZEQSSCQ4FFO64OF46I3UASBVEJNE5C2MCFWVIXL4Z7DMD7PJJMF`) returned `NOT_FOUND` on Testnet `getLedgerEntries`, had zero code references, and was removed from `packages/math-vectors/networks.json`.

---

## 9. Verification Scope Matrix (Tested vs. Simulated vs. Not Verified)

- **Tested (Unit + Integration + Host Regressions):**
  - `contracts/` workspace: Rust host tests (`cargo test --workspace`) across `kyroos-common`, `dual-oracle-guard`, `redstone-sep40-adapter`, `kyroos-policy`, `kyroos-protector`, `swap-adapter`, `kusdc-token`, `kyroos-demo-oracle`, `kyroos-demo-pool`, and `lab-mocks` using real `env.set_auths()`, including zero-signer `signature_expiration_ledger` decoupling & bounded `swap_deadline` (`<= 600s`).
  - TypeScript packages (`@kyroos/sdk`, `@kyroos/keeper`, `apps/web`, `lab/` Scenarios A–H): golden vector bit-parity, `BigInt` rounding, `Bearer` auth / CORS tests, paginated `getEvents` discovery, and UI sanity tests.
  - Real Blend Testnet pool `CCEBVD...` Stage 1 Reserve-First `protect()` (`1ee1d543...`, real guard, zero oracle writes).
- **Simulated / Controlled Testnet Infrastructure:**
  - `lab/` Scenarios A–H run deterministic TypeScript/SQLite simulations (not on-chain txs).
  - Live Simulation E2E (`scripts/verify-simulation-e2e.mjs`) executes real Stellar Testnet transactions (Stage 1, Stage 2 Mode B unwind, and `#1105` sudden-drop halt) against Kyroos-controlled simulation infrastructure: `SimulationPool` (`CCSPLV...`), `KusdcToken`, `SimOracleA`/`B` (**Testnet simulation oracle (Kyroos-controlled)**), and `SimulationDualOracleGuard` (**simulation guard, controlled prices**).
- **Not Verified:**
  - **Stage 2 (Mode B swap+repay) on the real Blend Testnet pool (`CCEBVD...`) & `xlmBlendUsdc` depth:** Not executed because `CCEBVD...` `mockOracle` is externally fixed at `$0.42/XLM` (vs guard `$0.1206/XLM`) and would not clear min-out against real prices, while factory clones (`CCZCSAV...`/`CBAIM3...`) remain unactivated (`PoolError #1204`).
  - **Soroban persistent storage archival expiration + `RestoreFootprintOp` recovery:** Contract 30-day TTL extension and SDK `RestoreFootprintOp` builder are verified, while true archival-and-restore on expired persistent state remains `PARTIAL` (`docs/SECURITY.md` §1.6).
  - **`deploy/keeper` Docker runtime & Caddy TLS termination:** Verified clean-clone `pnpm install --frozen-lockfile --ignore-scripts --filter @kyroos/keeper...`, `@kyroos/sdk` + `@kyroos/keeper` build, and standalone live execution on port `18787`; Docker image/compose execution was not run because Docker Desktop Linux Engine was stopped on this host.
  - **Mainnet execution & Mainnet `SoroswapAggregatorV3`:** Disabled (`KEEPER_EXECUTE=false`; `SoroswapAggregatorV3` returns `Unsupported` `#1303`; Mainnet runner is read-only shadow only).
