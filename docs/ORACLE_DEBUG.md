# D2 oracle recheck · 23 December 2026

**Halted before borrowing.** At [ledger 6396712](d2/feeds-6396712.json), 06:26:58 UTC, the live guard accepted XLM and rejected USDC with 1102. The oldest two RedStone USDC records were 23,718 and 23,408 seconds old. The maximum is 21,600 seconds. A current spot quote does not clear stale history. Only Reflector had sufficient fresh USDC history. There is no second eligible provider among those tested.

## Comparison

[Raw histories and contract interfaces](d2/oracle-review-6396705.json) · [Latest prices, units and timestamps](d2/oracle-prices.csv) · [Guard sample](d2/feeds-6396705.json)

The following observations use the close of ledger 6396706 at 06:26:28 UTC for age. The guard was sampled at ledger 6396705. Price integers are divided by ten raised to the stated decimal count. RedStone spot age uses the original package timestamp in milliseconds. The RedStone adapter exposes history in seconds with 14 decimals. Reflector returned seven samples when asked for six. All seven were checked. Chainlink returned six rounds per asset. Its latest round at eight decimals agreed with truncation of the 18-decimal answer.

| Asset | Provider | Raw price | Decimals | Timestamp | Age (s) | Fresh / returned |
| --- | --- | ---: | ---: | --- | ---: | ---: |
| XLM | Reflector | 11270561847780 | 14 | 1798007100 s | 88 | 7/7 |
| XLM | RedStone | 11228125 | 8 | 1798003590000 ms | 3,598 | 6/6 |
| XLM | Chainlink | 112781667207447900 | 18 | 1798007144 s | 44 | 6/6 |
| USDC | Reflector | 99974484258251 | 14 | 1798007100 s | 88 | 7/7 |
| USDC | RedStone | 99977887 | 8 | 1797998660000 ms | 8,528 | 4/6 |
| USDC | Chainlink | 999793480000000000 | 18 | 1797969674 s | 37,514 | 0/6 |

The XLM spot spread was 37 bps between Reflector and RedStone. Chainlink differed by 6 bps from Reflector and 44 bps from RedStone. All three USDC spot spreads were below one basis point. Agreement does not override the age check.

[Stellar's Testnet provider directory](https://developers.stellar.org/docs/data/oracles/oracle-providers) lists Band and DIA. Neither address returned an active contract instance on the checked Testnet RPC. The Pyth contract exports update verification and signer management. It supplied no stored prices. Reflector's SDEX and FX lookups returned no usable pair and would not add a separate provider. The [Chainlink proxy](https://docs.chain.link/data-feeds/stellar) returned zero fresh USDC rounds out of six.

The diagnostic command is `node scripts/check-oracles.mjs --history`. It does not sign or choose prices for the keeper. The two additional Testnet addresses are for inspection only. No third provider, new deployment, price writer or relaxed guard was used. Even a two-of-three rule would fail the USDC check at this observation. The SOW requires the existing two feeds and guard for D2.

---

## Oracle evaluation · Stellar Testnet · 22 December 2026

**Keep both required sources.** A read-only probe at ledger 6388120 (18:30:57 UTC, Unix 1797964257) found Chainlink USDC older than the 21,600 second guard limit. The Pyth contract did not supply a readable pair. No third source or fallback was enabled.

## Market observations

`node scripts/check-oracles.mjs --candidates` reads the [Testnet registry](../packages/math-vectors/networks.json) and uses SDK normalization. These are spot samples, separate from the guard’s six-record calculation. Age is measured against ledger close time. RedStone age uses package time, never the later time of writing to Stellar.

| Asset | Source | Raw price | Decimals | Source timestamp | Age in seconds | Price scaled to 14 decimals |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| XLM | Reflector External | 11073316272407 | 14 | 1797964200 s | 57 | 11073316272407 |
| XLM | RedStone upstream | 11085126 | 8 | 1797964220000 ms | 37 | 11085126000000 |
| XLM | Chainlink round 4662 | 110271665045062400 | 18 | 1797957088 s | 7169 | 11027166504506 |
| USDC | Reflector External | 99985673932493 | 14 | 1797964200 s | 57 | 99985673932493 |
| USDC | RedStone upstream | 99982366 | 8 | 1797961490000 ms | 2767 | 99982366000000 |
| USDC | Chainlink round 97 | 999767330000000000 | 18 | 1797883319 s | **80938** | 99976733000000 |

| Absolute spread in basis points | Reflector vs RedStone | Chainlink vs Reflector | Chainlink vs RedStone |
| --- | ---: | ---: | ---: |
| XLM | 10 | 41 | 52 |
| USDC | <1 | <1 | <1 |

The probe divides by the smaller positive value and rounds down to whole basis points. All three USDC spreads truncate to zero. Close agreement cannot replace freshness.

## Candidate checks

- **Chainlink** returned data for both [Stellar feed IDs](https://docs.chain.link/data-feeds/price-feeds/addresses?network=stellar) through [latest_round](https://docs.chain.link/data-feeds/stellar/using-data-feeds-off-chain). The eight-decimal cross-check returned 11027166 and 99976733 respectively. USDC was over 22 hours old. A daily heartbeat is incompatible with a six-hour freshness requirement. No reliable six-tick history was established for both assets.
- **Pyth** at the [listed Testnet address](https://docs.pyth.network/pro/contract-addresses) exposed update verification and signer management, without a stored price getter in the inspected interface. Calling SEP-40 `lastprice` yielded no usable XLM or USDC result. No age, decimals or spread can be reported. An update verifier alone cannot replace a price history.
- **Reflector SDEX and FX** returned no usable pair for the tested Stellar token and symbol queries respectively. Neither adds a separate provider. These observations cover the endpoints checked and do not exclude other future feeds.

## Deployment check

Preflight at ledger 6388719 reported both guard reads OK, XLM age 3,034 seconds and 40 bps, USDC age 5,764 seconds and 0 bps. The [Stage 1 record](TESTNET_PROOF.md) distinguishes the shared pool’s own skewed mock from the independent Kyroos inputs. No price was published to any oracle.

## Archived diagnostic sample from a prior release

The original observations below predate the release. The current calibration and input restrictions are in [Architecture](ARCHITECTURE.md). Obsolete remediation instructions have been retired.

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
