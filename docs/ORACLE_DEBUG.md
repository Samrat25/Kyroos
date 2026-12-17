# Oracle Disagreement Debug & Root Cause Report (`docs/ORACLE_DEBUG.md`)

**Script:** `scripts/check-oracles.mjs`  
**Target Network:** Stellar Testnet (`https://soroban-testnet.stellar.org`, Ledger `6293770` at `2026-12-17T07:28:24Z`)

---

## 1. Root Cause Summary (Causes A–F Confirmed on Testnet)

Live inspection via `scripts/check-oracles.mjs` confirmed all six causes behind Kyroos vs. Blend Testnet oracle disagreements and silent masked failures:

1. **A — Window Mismatch & Loose Tick Floor:** Deployed `DualOracleGuard` (`CD434NPDRTW5FIYNSRB4KOL3W7O6Y34N3KJ3CERFYU4FBBSGJ4VGP7RW`) ran with `min_ticks = 3` and compared Reflector's 6-tick trimmed TWAP against RedStone Adapter's single spot `lastprice()`, even though `RedStoneSep40Adapter.prices(..., 6)` already returns `6` live ticks on Testnet.
2. **B — Hardcoded Decimals in TypeScript:** `apps/keeper/src/oracleFeed.ts` multiplied RedStone prices by `1_000_000n` and assumed Reflector was 14 decimals without ever calling `decimals()`. Blend Testnet MockOracle actually uses **`7` decimals** (`raw=4200000`), RedStone raw MultiFeed uses **`8` decimals** (`raw=11804634`), and Reflector / `RedStoneSep40Adapter` use **`14` decimals**.
3. **C — Fabricated Fallbacks Masking Missing Sources:** `packages/sdk/src/testnet.ts` defaulted Reflector to `12_000_000_000_000n` (`$0.12`) and set `pSec14 = pRef14` on missing RedStone reads; `apps/keeper/src/oracleFeed.ts` set `xlmReflector14 = xlmRedstone14` whenever `Reflector` returned `null`; Web components defaulted to `$0.1200` / `0 bps`.
4. **D — Mixed Timestamp Units:** RedStone raw MultiFeed emits millisecond `package_timestamp` (`1797491200000`), whereas Reflector emits seconds (`1797492300`). Keeper unconditionally divided by `1000` assuming ms, while `RedStoneSep40Adapter` converted above `10_000_000_000`.
5. **E — Asset Lookup Divergence:** Reflector CEX/DEX (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`) returns **`null`** for `Asset::Stellar(contractAddr)` and only resolves `Asset::Other("XLM")` / `Asset::Other("USDC")`. `apps/keeper/src/oracleFeed.ts` queried `lastprice(Stellar(xlmSac))`, which returned `null` on every round and triggered Cause C (`xlmReflector14 = xlmRedstone14`, masking real divergence as `0 bps`).
6. **F — Blend Testnet MockOracle Skew (`25,579 bps`):** Blend TestnetV2's pool oracle (`CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`) priced **XLM at `$0.420000`** (`raw=4200000`, `7` decimals), while live Reflector (`$0.118144`) and RedStone (`$0.118046`) agreed within **`8 bps` spot / `11 bps` TWAP** — a **3.55x (`25,579 bps`) mismatch** that caused newly created Blend borrows to start underwater (`HF ~ 0.64`) in Kyroos.

---

## 2. Live Testnet Output (`node scripts/check-oracles.mjs`)

```text
Kyroos Testnet Oracle Diagnostics
RPC: https://soroban-testnet.stellar.org
Latest Ledger: 6293770 (2026-12-17T07:28:24Z, nowSecs=1797492504)
DualOracleGuard: CD434NPDRTW5FIYNSRB4KOL3W7O6Y34N3KJ3CERFYU4FBBSGJ4VGP7RW
Reflector CEX/DEX: CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63
RedStone MultiFeed: CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3
RedStone SEP-40 Adapter: CAPVV4QCZ4QW7CXU5AFOWKR7UG7O4QV7UCJ6OVZT4ETANF7SDVAISD7M
Blend MockOracle: CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI
DualOracleGuard.get_config(): {"max_age_secs":"604800","max_dev_bps":"300","min_ticks":3,"reflector":"CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63","secondary":"CAPVV4QCZ4QW7CXU5AFOWKR7UG7O4QV7UCJ6OVZT4ETANF7SDVAISD7M"}

==================== XLM (CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) ====================
[Reflector lastprice(Other("XLM"))] raw=11814481928284 decimals=14 ts=1797492300 (1797492300s, age=204s) -> 14dec=11814481928284 ($0.118144)
[Reflector lastprice(Stellar)] null/err (null)
[Reflector prices(Other("XLM"), 6)] count=7
[RedStone MultiFeed read_price_data_for_feed("XLM")] raw=11804634 decimals=8 (on-chain decimals()=absent) pkg_ts=1797491200000 (1797491200s, age=1304s) write_ts=1797491209000 -> 14dec=11804634000000 ($0.118046)
[RedStone MultiFeed read_price_history("XLM", 6)] count=6
[RedStone SEP-40 Adapter lastprice(Stellar)] raw=11804634000000 decimals=14 ts=1797491200s (age=1304s) -> 14dec=11804634000000 ($0.118046)
[RedStone SEP-40 Adapter prices(Stellar, 6)] count=6
[Spot Spread Reflector vs RedStone] 8 bps
[DualOracleGuard validate_price] OK p_ref_14=11790669504085 ($0.117906) ts_ref=1797492300 (age=204s) | p_sec_14=11804634000000 ($0.118046) ts_sec=1797491200 (age=1304s) | spread=11 bps
[Blend MockOracle lastprice(Stellar)] raw=4200000 decimals=7 ts=1797492504s (age=0s) -> 14dec=42000000000000 ($0.420000)
[Spread Blend MockOracle vs RedStone] 25579 bps

==================== USDC (CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU) ====================
[Reflector lastprice(Other("USDC"))] raw=99979558643032 decimals=14 ts=1797492300 (1797492300s, age=204s) -> 14dec=99979558643032 ($0.999795)
[Reflector lastprice(Stellar)] null/err (null)
[Reflector prices(Other("USDC"), 6)] count=7
[RedStone MultiFeed read_price_data_for_feed("USDC")] raw=99980427 decimals=8 (on-chain decimals()=absent) pkg_ts=1797488940000 (1797488940s, age=3564s) write_ts=1797488954000 -> 14dec=99980427000000 ($0.999804)
[RedStone MultiFeed read_price_history("USDC", 6)] count=6
[RedStone SEP-40 Adapter lastprice(Stellar)] raw=99980427000000 decimals=14 ts=1797488940s (age=3564s) -> 14dec=99980427000000 ($0.999804)
[RedStone SEP-40 Adapter prices(Stellar, 6)] count=6
[Spot Spread Reflector vs RedStone] 0 bps
[DualOracleGuard validate_price] OK p_ref_14=99979697948142 ($0.999796) ts_ref=1797492300 (age=204s) | p_sec_14=99980427000000 ($0.999804) ts_sec=1797488940 (age=3564s) | spread=0 bps
[Blend MockOracle lastprice(Stellar)] raw=10000000 decimals=7 ts=1797492504s (age=0s) -> 14dec=100000000000000 ($1.000000)
[Spread Blend MockOracle vs RedStone] 1 bps
```

---

## 3. Fixes Applied in Page 2

1. **Diagnostics & Band Check (`scripts/check-oracles.mjs`):** Confirmed live XLM feeds agree within `8–11 bps` and USDC feeds within `0 bps` (`< 300 bps` configured band).
2. **SDK Normalizers & Zero-Fallback Reader (`packages/sdk/src/math.ts`, `testnet.ts`):** Added `normalizePrice(raw, decimals)` and `normalizeTimestamp(ts)` (ms or s), dynamically queried `decimals()` on Reflector, RedStone Adapter, and Blend MockOracle, fixed `Other(symbol)` lookup, removed all `$0.12` / `pSec14 = pRef14` fabricated fallbacks, and added `UNAVAILABLE` status plus `syncTestnetBlendMockOracle()`.
3. **DualOracleGuard K-06 (`contracts/dual-oracle-guard/src/lib.rs`):** Enforced `min_ticks` within `6..=REFLECTOR_RECORDS`, compared Reflector trimmed TWAP vs RedStone Adapter trimmed TWAP (`prices(..., 6)`) within `max_dev_bps`, added separate wider `lastprice()` spot-vs-spot check (`2 * max_dev_bps`), kept getter strictly pure (zero TTL extension), and added 7 in-crate Rust tests with `env.set_auths(&[])`. *(Note: the updated WASM binary compiles cleanly; on-chain Testnet redeployment of `DualOracleGuard` will be recorded in `docs/TESTNET_PROOF.md` in Page 7.)*
4. **Keeper & Web UI (`apps/keeper/`, `apps/web/`):** Removed all hardcoded `$0.12` / `0.1200` / `xlmReflector = xlmRedstone` fallbacks; missing sources propagate `null` / `UNAVAILABLE` / `"OracleUnavailable"` and halt actions; `PriceBar` and `RightRail` display TWAPs, spots, ages, spread, band, and `"Testnet pool oracle (synced)"` status cleanly; `KEEPER_SYNC_MOCK_ORACLE=true` syncs Blend's Testnet MockOracle when configured.
5. **Lab Scenario H (`lab/src/scenarios.ts`):** Added deterministic fast-crash scenario where TWAP lags spot (`PAUSED_ORACLE_HALT`, alert logged, zero funds moved).

---

## 4. Testnet `max_age_secs` Calibration Decision

Live cadence sampling across two Testnet blocks (`Ledger 6293770` at `nowSecs=1797492504` and `Ledger 6293916` at `nowSecs=1797493234`) measured the inter-tick update gaps on both sources:

- **Reflector CEX/DEX (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`):**
  - Observed cadence: strictly every **`300s`** (5 minutes) for both `XLM` and `USDC`.
  - Observed latest tick age across checks: **`34s` – `204s`**.
  - Observed max update gap: **`300s`**.
- **RedStone MultiFeed (`CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3`) / `RedStoneSep40Adapter`:**
  - `XLM` 6-tick history timestamps (`s`): `1797488940`, `1797489960` (`+1,020s`), `1797490080` (`+120s`), `1797490590` (`+510s`), `1797491200` (`+610s`), `1797492710` (`+1,510s`).
    - Observed max update gap (`XLM`): **`1,510s`** (~25.2 min); observed latest tick age: **`524s` – `1,304s`**.
  - `USDC` 6-tick history timestamps (`s`): `1797474670`, `1797475000` (`+330s`), `1797487470` (`+12,470s`), `1797487770` (`+300s`), `1797488630` (`+860s`), `1797488940` (`+310s`).
    - Observed max update gap (`USDC`): **`12,470s`** (~3.46 hours); observed latest tick age: **`3,564s` – `4,294s`** (~1.0 – 1.2 hours).

**Decision (`max_age_secs`):**
- **Stellar Testnet (`scripts/deploy-testnet.mjs`, `apps/keeper/src/index.ts`):** Set `max_age_secs = 21_600` (**6 hours**). The initial `604,800s` (7d) / `86,400s` (24h) values were overly permissive; conversely, `600s` rejects healthy Testnet RedStone pushes because RedStone Testnet pushes infrequently (`1,510s` max gap on `XLM`, `12,470s` max gap + up to `4,294s` age on `USDC`). `21,600s` clears `12,470s + 4,294s = 16,764s` with margin while still halting if Testnet feeds go stale for >6h.
- **Mainnet & Lab Default (`lab/src/scenarios.ts`, `lab-mocks` unit tests):** Keep strict **`600s` (10 minutes)** where production RedStone heartbeats / deterministic feeds update on tight cadences.
