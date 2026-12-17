# Page 1 Baseline Report (`docs/BASELINE_REPORT.md`)

**Branch / Commit:** `develop` @ `242bc50` (reconciled branch before Page 2+ changes)  
**Environment:** Windows (`x86_64`), active default `rustup` toolchain `stable-x86_64-pc-windows-msvc` (no `link.exe`), GNU toolchain `stable-x86_64-pc-windows-gnu` installed with `wasm32v1-none`, `stellar 26.0.0`, `pnpm 12.29.0`.

---

## 1. Full Page 0 Gate Results

### Exact Gate Commands (Default Environment)

| Command | Result | Exact Outcome & Notes |
| --- | --- | --- |
| `cargo fmt --check` | **PASS** (`0`) | Clean formatting across Rust workspace. |
| `cargo clippy --workspace --all-targets -- -D warnings` | **FAIL** (`101`) | Default `stable-x86_64-pc-windows-msvc` fails compiling build scripts (`linker link.exe not found`). See GNU toolchain run below. |
| `cargo test --workspace` | **FAIL** (`101`) | Fails on MSVC (`link.exe not found`). Also see GNU `cdylib` ordinal note below. |
| `cargo build --workspace --release --target wasm32v1-none` | **FAIL** (`101`) | Default MSVC lacks `link.exe` for proc-macro/build-scripts, and `soroban-sdk 28.0.0` requires `stellar contract build` (`SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2=1`). |
| `pnpm install` | **FAIL** (`1`) | Downloaded and linked all 96 workspace packages (`node_modules` populated), then exited `1` with `ERR_PNPM_IGNORED_BUILDS` (`@reown/appkit@1.8.21`, `bufferutil@4.2.0`, `secp256k1@5.0.1`, `utf-8-validate@6.1.0`). |
| `pnpm typecheck` | **PASS** (`0`) | All 4 TS packages (`packages/sdk`, `apps/keeper`, `apps/web`, `lab`) passed `tsc --noEmit`. |
| `pnpm test` | **PASS** (`0`) | **16 tests passed, 0 failed** (see package breakdown below). |
| `pnpm build` | **PASS** (`0`) | `packages/sdk`, `apps/keeper`, `lab`, and `apps/web` Vite production bundle built cleanly. |
| `pnpm lab:run-all` | **PASS** (`0`) | **7/7 scenarios passed** (Scenarios A–G). |

### Windows GNU Toolchain Equivalent Runs

| Command | Result | Exact Outcome & Notes |
| --- | --- | --- |
| `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings` | **PASS** (`0`) | Zero clippy warnings/errors across workspace. |
| `cargo +stable-x86_64-pc-windows-gnu test --workspace --offline` | **FAIL** (`101`) | MinGW `ld` fails linking `cdylib` host artifacts (`ld: error: export ordinal too large: 75085` on `redstone_sep40_adapter.dll` / `76117` on `stellar_accounts.dll`). |
| `RUSTFLAGS='-C link-arg=-Wl,--exclude-all-symbols' cargo +stable-x86_64-pc-windows-gnu test --workspace --offline` | **PASS** (`0`) | **18 Rust tests passed, 0 failed.** |
| `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu stellar contract build` | **PASS** (`0`) | Built all 5 `.wasm` artifacts (`kyroos_policy.wasm`, `dual_oracle_guard.wasm`, `redstone_sep40_adapter.wasm`, `swap_adapter.wasm`, `kyroos_protector.wasm`). |

### Test Counts per Crate & Package

**Rust Workspace (`18 passed, 0 failed`):**
- `contracts/common`: `0` unit + `1` integration (`golden_vectors.rs`) = **1**
- `contracts/lab-mocks`: **17**
- `contracts/kyroos-policy`: **0** (in-crate; tested via `lab-mocks`)
- `contracts/kyroos-protector`: **0** (in-crate; tested via `lab-mocks`)
- `contracts/dual-oracle-guard`: **0** (in-crate; tested via `lab-mocks`)
- `contracts/redstone-sep40-adapter`: **0** (in-crate; tested via `lab-mocks`)
- `contracts/swap-adapter`: **0** (in-crate; tested via `lab-mocks`)

**TypeScript Workspace (`16 passed, 0 failed` + `7 lab scenarios`):**
- `packages/sdk`: **11**
- `apps/keeper`: **3**
- `apps/web`: **1**
- `lab` (`test/scenarios.test.ts`): **1** (runs deterministic Scenarios A–G = **7** scenarios via `pnpm lab:run-all`)

---

## 2. Oracle Read Audit (Contracts, SDK, Keeper, Web, Lab)

| Component / File | Source Called | Decimals Assumed / Read | Timestamp Unit Assumed | Fallback / Failure Behaviour |
| --- | --- | --- | --- | --- |
| `contracts/dual-oracle-guard/src/lib.rs` (`validate_price`) | Reflector SEP-40 `prices(ref_asset, 6)` + RedStone SEP-40 adapter `lastprice(asset)` | Calls `ref_client.decimals()` and `sec_client.decimals()`, rescales both to `14` via `rescale_to_14`. | Seconds (`u64`), compared with `e.ledger().timestamp()`. | Fail-closed (`InsufficientTicks`, `ReflectorStale`, `SecondaryStale`, `InvalidPrice`, `OracleDivergence`); pure getter (zero persistent TTL writes). **Window mismatch:** compares Reflector 6-tick trimmed TWAP against RedStone `lastprice()` single spot. |
| `contracts/redstone-sep40-adapter/src/lib.rs` (`lastprice`, `prices`, `decimals`) | RedStone Multi-Feed `read_price_data_for_feed` / `read_price_history` | Reads stored `SourceDecimals` (default `8`), rescales to `14`; exposes `decimals() -> 14`. | `if package_timestamp > 10_000_000_000 { ts / 1000 } else { ts }` (ms -> s heuristic). | Returns `None` if feed missing or `price <= 0`. Lookups map `Asset::Stellar` via `Feeds` and `Asset::Other` via `FeedList`. |
| `contracts/kyroos-protector/src/lib.rs` | `DualOracleGuardClient::validate_price(Stellar(addr))` | Uses guard's `14`-decimal `ValidatedPrice` (`p_min_14`, `p_max_14`). | Seconds (`ts_ref`, `ts_sec`) inside guard. | Reverts transaction if guard errors. |
| `contracts/kyroos-policy/src/lib.rs` (`enforce`) | `OracleGuardViewClient::validate_price(Stellar(addr))` | Uses guard's `14`-decimal `p_min_14` / `p_max_14` for swap floor check. | Validated inside guard. | Rejects `swap_exact_in` auth if guard returns `Err` (fail-closed). |
| `packages/sdk/src/testnet.ts` (`fetchLiveTestnetSnapshot`, `fetchFallbackOraclePair`) | First calls `dualOracleGuard.validate_price(Stellar(asset))`; on error calls `reflector.lastprice(Other(symbol))` + `redstoneSep40Adapter.lastprice(Stellar(assetId))` | Assumes both fallback `lastprice` calls return `14` decimals (`decimals()` is never queried in TS). | Stored raw (`BigInt(rObj.timestamp ?? 0n)` / `sObj.timestamp ?? 0n`), no normalization or staleness check in fallback. | **Fabricated fallback:** sets `pRef14 = BigInt(rObj.price ?? 12_000_000_000_000n)` ($0.12 default) and `pSec14 = BigInt(sObj.price ?? pRef14)` when RedStone returns `null`. Blend pool HF still reads pool's `blendV2.mockOracle` separately. |
| `apps/keeper/src/oracleFeed.ts` (`fetchLiveTestnetOraclePrices`) | Raw `redstoneMultiFeedAdapter.read_price_data_for_feed("XLM"/"USDC")` + `reflector.lastprice(Stellar(xlmSac))` | Hardcodes RedStone scale `* 1_000_000n` (assumes `8` dec -> `14`), assumes Reflector is `14` dec; never calls `decimals()`. | Divides `package_timestamp` unconditionally by `1000` (`Math.floor(Number(...) / 1000)`), assumes Reflector `timestamp` is seconds. | **Fabricated agreement:** sets `xlmReflector14 = refXlm ? BigInt(refXlm.price) : xlmRedstone14` and `reflectorTsSecs = refXlm ? ... : redstoneTsSecs`; does not read Reflector for USDC. |
| `apps/keeper/src/index.ts` (startup init + loop) | Uses `lastOracle` state initialized at lines 64–67, overwritten by `fetchLiveTestnetSnapshot` / `fetchLiveTestnetOraclePrices` | `14` decimals. | Mixes `Date.now()` (ms) in DB writes with seconds in `lastOracle`. | **Hardcoded initial fallback:** initializes `xlmRedstone14: 12_000_000_000_000n`, `xlmReflector14: 12_000_000_000_000n`, `usdcRedstone14: 100_000_000_000_000n` ($0.12 / $1.00) and falls back to `lastOracle` on RPC error. |
| `apps/web/src/components/PriceBar.tsx`, `ShieldCommandCenter.tsx`, `TopBar.tsx`, `RightRail.tsx` | Consumes `snapshot.xlmPrice.pRef14` & `pSec14` (`LiveTestnetSnapshot`) | Assumes `14` decimals (`Number(...) / 1e14`). | Timestamps not displayed in `PriceBar` (only spread bps). | `ShieldCommandCenter` defaults missing `snapshot` to `12_000_000_000_000n`; `TopBar` and `RightRail` show `"0.1200"` when `!snapshot`. |
| `lab/src/scenarios.ts` | Deterministic synthetic fixtures passed to `stepStateMachine` | `14` decimals explicit fixtures. | Seconds (`tsRefSecs`, `tsSecSecs`). | No fallback; Scenario E passes explicit 100x spike (`$106.74` vs `$1.06`) and stale `tsRef` (>600s). |

---

## 3. `docs/SECURITY.md` Section 1 Test Coverage Audit

| # | `SECURITY.md` Requirement | Current Passing Test Status | Notes / Gaps |
| --- | --- | --- | --- |
| 1 | **OpenZeppelin GHSA-jpg9-m7w4-c7wc (`#3017`)** (`DelegatedSignerIsContextContract` rejected) | **PASSING** (`lab-mocks`: `regression_ghsa_jpg9_m7w4_c7wc_delegated_context_contract_rejected`) | Tested in `contracts/lab-mocks/src/tests.rs` using `env.set_auths(&[])`. |
| 2 | **YieldBlox Feb 2026 2-Tick 100x Oracle Spike** (fails closed with `OracleDivergence`, zero funds moved) | **PASSING** (`lab-mocks`: `regression_yieldblox_2tick_100x_spike_and_staleness_fail_closed`) | Also verified in TypeScript (`lab`: `Scenario E`). **Gap:** `dual-oracle-guard` currently tests Reflector TWAP vs RedStone single spot (`lastprice`) rather than RedStone TWAP + spot-vs-spot. |
| 3 | **Blend Status 3 ("On Ice") Pool Freeze** (`flash_loan` blocked; Stage 1 + Stage 2 Mode B unwind succeed) | **PASSING** (`lab-mocks`: `regression_blend_on_ice_status3_mode_b_succeeds_while_flash_loan_reverts`) | Also covered in `lab` (`Scenario G`). |
| 4 | **Comet-Style Same-Asset Swap (`SameToken`)** (`token_in == token_out` reverts) | **PASSING** (`lab-mocks`: `regression_comet_same_asset_swap_reverts`) | Located in `lab-mocks/src/tests.rs` (0 tests inside `contracts/swap-adapter/` itself). |
| 5 | **K2 `#44452` Public-Getter TTL Griefing** (oracle getters never extend persistent TTL) | **PASSING** (`lab-mocks`: `security_k2_44452_oracle_getters_never_extend_persistent_ttl`) | **Gap:** verifies `instance().get_ttl()` inside `DualOracleGuard` rather than a `persistent()` storage entry TTL, and checks `DualOracleGuard` + `RedStoneSep40Adapter::lastprice` only. |
| 6 | **Soroban Persistent Entry Archival Recovery** (expired persistent entries surfaced and recovered via `RestoreFootprintOp`) | **PARTIAL** (`lab-mocks`: `security_persistent_policy_ttl_extended_30_days`; `packages/sdk`: helper check on `buildRestoreFootprintXdr`) | **Gap:** existing Rust test asserts `>= 30d` TTL extension on install/run (`runtime_ttl >= POLICY_EXTEND_AMOUNT - 1`), and TS test checks `typeof buildRestoreFootprintXdr === "function"`, without simulating an actual expired entry archival + `RestoreFootprintOp` recovery cycle. |
