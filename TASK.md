# KYROOS: FINAL TASK FILE FOR THE SUB-AGENT

Repo: Samrat25/Kyroos. Read `AGENTS.md` first and obey its hard invariants (no floats, real `env.set_auths()` tests, no unverified addresses, no secrets).
Paste ONE page at a time. Start the next page only when the current page's "Done when" is green.

What the reviewer saw (from `kyroos-main.zip`, not built or run, no cargo/pnpm/network available):
- New UI exists: shadcn/ui + sidebar layout, views `shield`, `position`, `arm`, `activity`, `lab`, `registry` (`AppSidebar.tsx`, `TopBar.tsx`, `RightRail.tsx`, `HeroBanner.tsx`, `ContractRegistry.tsx`). `PolicyWizard`, `HealthMeter`, `CostOfSafety` were deleted.
- Oracle bugs are STILL in the code: `packages/sdk/src/testnet.ts` lines ~429-430 default Reflector to `12_000_000_000_000n` ($0.12) and set `pSec14 = pRef14` when RedStone is missing; `apps/keeper/src/oracleFeed.ts` is unchanged (hardcoded decimals, silent fallback); `PriceBar.tsx` still compares one Reflector TWAP to one RedStone spot.
- Contracts differ from the `develop` zip reviewed earlier. In `main`, `swap-adapter` no longer has the `authorize_as_current_contract` / `router_pair_for` block that the owner said was fixed in `2c14a38`, and `kyroos-policy` reads the oracle guard from the protector (`get_oracle_guard`) instead of storing it in its own constructor. The two branches have diverged.
- Only 14 Rust tests exist, all in `contracts/lab-mocks`. Policy, protector, dual-oracle-guard and swap-adapter have 0 in-crate tests.

---

## PAGE 0: Rules (paste with every page)

1. Run `git branch -a`, `git log --oneline -20 --all --graph`, `git diff develop..main --stat`. Decide which branch is the source of truth for CONTRACTS (must contain the swap-adapter router auth fix and the K-01 re-entry fix) and which for the UI (`main`). Merge so one branch has both. Do not drop either side silently; write the decision in `docs/BRANCH_RECONCILIATION.md`.
2. Scope: the GUARD only (policy, protector, dual-oracle, swap adapter, keeper, web, SDK). Do NOT build the lending pool, RWA pool, buffer vaults, token or marketing.
3. Testnet only. No mainnet config, no secrets. `KEEPER_EXECUTE=false` unless the owner says otherwise.
4. Repo stays PRIVATE. Do not add or change LICENSE files and do not publish packages.
5. Never invent numbers, addresses or tx hashes. Unverified items go under "Not verified" in the final report.
6. Two-attempt rule: same fix fails twice, stop and re-read logs.
7. Gate at the end of every page: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `cargo build --workspace --release --target wasm32v1-none`, `pnpm install`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm lab:run-all`. Report failures first.

---

## PAGE 1: Reconcile branches and baseline

1. Do the Page 0 step 1 reconciliation.
2. Run the full gate. Save results to `docs/BASELINE_REPORT.md` (pass/fail per command, test counts per crate and package).
3. Table of every oracle read in contracts, SDK, keeper, web, lab: file, source, decimals assumed, timestamp unit assumed, fallback behaviour.
4. List which of the 6 SECURITY.md section 1 items have a passing test.

Done when: one branch has UI + contract fixes, gate results are recorded, no behaviour changes yet.

---

## PAGE 2: Oracle disagreement (highest priority)


Verified causes (confirm each, then fix):
A. Window mismatch: guard compares Reflector 6-tick trimmed TWAP (~30 min) with a RedStone single spot price.
B. TS code hardcodes decimals (RedStone x 1_000_000n, Reflector assumed 14) and never calls `decimals()`.
C. Fake agreement: `fetchFallbackOraclePair` default $0.12 and `pSec14 = pRef14`; `oracleFeed.ts` sets Reflector = RedStone when Reflector is null.
D. Timestamp units differ: adapter converts ms only above 10_000_000_000, keeper always divides by 1000.
E. Asset lookup differs between guard (alias map to `Other(symbol)`), fallback (`Other("XLM")`) and keeper (RedStone feed id string).
F. Third price: Blend testnet pool uses `networks.json -> blendV2.mockOracle`, so pool HF and guard decision disagree.

Tasks
1. `scripts/check-oracles.mjs`: for XLM and USDC print Reflector raw, decimals, timestamp; RedStone raw, decimals, timestamp; both normalized to 14 decimals; age in seconds; spread in bps; Blend mock oracle price. Run on testnet and put the output and root cause in `docs/ORACLE_DEBUG.md`. If no network, leave the script ready and say so.
2. SDK helpers `normalizePrice(raw, decimals)` and `normalizeTimestamp(ts)` (ms or s). Keeper and web use only these. Read `decimals()` from each oracle.
3. Contract (K-06): compare like with like (Reflector TWAP vs RedStone TWAP using the adapter's `prices()`), plus a separate wider spot-vs-spot check. Require `min_ticks >= 6` and reject `min_ticks > REFLECTOR_RECORDS`. Getter stays pure (no storage writes, no TTL extension).
4. Delete every fabricated fallback. Missing source returns `null` and status `UNAVAILABLE`; guard and UI stay halted. No default prices anywhere.
5. Testnet demo only: keeper/script step that writes the guard's validated `p_min` into the pool mock oracle each cycle so pool HF and guard HF match. Label it in the UI "Testnet pool oracle (synced)".
6. Rust tests with real auth: 14-dec vs 8-dec normalize equal; ms and s timestamps; stale Reflector; stale RedStone; missing RedStone; band edge passes and +1 bps fails; YieldBlox two-poisoned-ticks ($106.74 vs $1.06) fails closed; getter does not extend TTL. TS tests: `normalizePrice`, `normalizeTimestamp`, "missing source is UNAVAILABLE, never OK".
7. Lab Scenario H: fast crash where TWAP lags spot. Expected: guard halts, alert fires, no funds move.

Done when: `check-oracles.mjs` shows both feeds inside the configured band in normal conditions; no code path can show OK with a missing source; new tests pass; `docs/ORACLE_DEBUG.md` names the root cause with evidence.

---

## PAGE 3: Contract security (K-01, K-02, K-03, K-04, K-07, K-12)

1. K-01: three negative tests that fail on unpatched code and pass with the fix: top-level `swap_exact_in(min_out=0)`, top-level `usdc.transfer`, top-level `WithdrawCollateral`, all outside `protect()`. Confirm `ActiveExecution` is written AND read in `enforce()`.
2. K-02: failing test first (swap fails after `WithdrawCollateral`). Required: quote before withdraw or atomic re-supply, and a structured `ProtectionRefused` returned as a non-error so the event is not dropped.
3. K-03: one canonical `AccountParams` per account.
4. K-04: on-chain bounds (trigger >= 1.10, target <= 2.0, max_cost <= 500 bps) and a timelocked allowlist for pools and adapters.
5. K-07: more than 8 positions returns `UnsupportedAsset`.
6. K-12: rule id stored and bound to the account.
7. In-crate tests for policy and protector: `min_out` below oracle floor rejected; wrong pair rejected; transfer to non-allowed address rejected; amount over cap rejected; same-token swap reverts; duplicate `action_id` rejected.
8. Map each of the 6 SECURITY.md section 1 items to one named passing test.

Done when: gate green, SECURITY.md lists test names, K-01 and K-02 tests were shown failing before the fix (paste the output in the PR).

---

## PAGE 4: Swap adapter (K-05)

1. Keep only what is verified on testnet: `SoroswapRouterDirect` with its `authorize_as_current_contract` transfer auth (restore it if the merge dropped it; test with the 10 XLM to Blend USDC path).
2. `SoroswapAggregatorV3` must not share a branch with `MockAmm`. Return `Unsupported` or remove it, and fix the README.
3. `MockAmm` only under `#[cfg(test)]` or in `lab-mocks`, unreachable in the deployed adapter.
4. Enforce direct pair only, `min_out` vs oracle floor, `token_in != token_out`. Do not guess the mainnet aggregator interface.

Done when: deployed adapter has no mock branch and tests cover router-direct success and failure.

---

## PAGE 5: Keeper

1. K-09: read rule ids from chain/events, paginate `getEvents`, registry in SQLite WAL.
2. K-10: Bearer auth and CORS allowlist on the API; unauthenticated POST rejected (test).
3. K-11: `.env.example` default `KEEPER_EXECUTE=false`; startup log prints the mode.
4. Detect live Blend auctions (400-ledger window): log, alert, skip Stage 2.
5. Telegram alerts (token from env): oracle halt, thin-pool refusal, keeper down, HF below alert threshold.
6. Shadow mode: every cycle logs what the keeper WOULD do (action, cost, HF before/after) to SQLite with JSON/CSV export. This is the grant evidence.
7. `deploy/keeper` (Dockerfile, Caddyfile, compose) must start from a clean clone following `docs/DEPLOYMENT.md`; fix any step that does not work.

Done when: 24h dry-run on testnet without crash, shadow log has entries, tests for each item pass.

---

## PAGE 6: Web UI (build on the NEW shadcn UI, do not redo the design)

Current views: Shield, Position & Buffer, Arm Rule, Activity, Crash Lab, Contract Registry. Keep them. Add or fix:
1. Oracle strip (`PriceBar`): show Reflector TWAP, RedStone TWAP, Reflector spot, RedStone spot, Blend pool oracle, each with age in seconds, spread in bps, configured band, and status OK / DIVERGENCE / STALE / UNAVAILABLE. Never render `$0.0000` or a guessed price; show "unavailable".
2. Health meter: `HealthMeter.tsx` was deleted. Confirm HF, liquidation price and a risk band (green/yellow/orange/red) still appear on Shield; restore if missing.
3. Policy wizard: `PolicyWizard.tsx` was deleted. Confirm Arm Rule still sets trigger, target, daily cap and max cost, and shows the decoded permission before signing (`TxPreviewModal`).
4. Cost of safety: confirm the action log shows cost per action; restore if missing.
5. Add a Risk "what-if" slider (price change to HF and liquidation price) and "days to liquidation" from the live borrow rate, using BigInt math from the SDK.
6. Add Markets / Lend-Borrow view for the real testnet Blend pool if `BlendPositionPanel` does not already cover supply, borrow, repay, withdraw. Add Portfolio with history and CSV export.
7. Demo preset in Crash Lab: Scenarios B, C, D, E, G only. No whipsaw/re-lever.
8. Landing page separate from `/app` (static, "Launch App" button). Do not claim anything unsourced (wallet names, versions, savings figures like the "64.4%" in `i18n.ts` unless a test or doc backs it).
9. No mock data in the UI: loading and unavailable states only. Grep for placeholder numbers and remove.
10. Bundle: code-split routes (K-16). Mobile layout checked (`use-mobile`, mobile tabs).
11. i18n: English, Bengali, Hindi must cover every new label.
12. Run the app on testnet, capture one screenshot per view into `docs/screens/`.

Done when: a fresh wallet can connect, open a position, arm Kavach and see an action log entry on testnet; screenshots exist; web tests cover oracle UNAVAILABLE rendering.

---

## PAGE 7: Proof and docs

1. Run `scripts/verify-live-testnet-e2e.mjs` on testnet; save tx hashes and Stellar.Expert links for the 5 deployed contracts and the E2E run in `docs/TESTNET_PROOF.md`. Do not hand-edit hashes.
2. Verify every address in `packages/math-vectors/networks.json` exists on testnet; list any that do not.
3. README: add "What is tested / what is simulated". Lab Scenarios are TypeScript simulations unless an on-chain runner (K-15) exists.
4. Remove the "15% Blend pool reserve share" claim from docs and UI.
5. Align `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/DEPLOYMENT.md` with the code.

Done when: every README claim maps to a test, a tx hash, or a "simulated" label.

---

## PAGE 8: Final report (agent must output)

1. What changed per page, with commit hashes and the branch decision.
2. Gate results with counts (Rust tests per crate, TS tests, lab scenarios).
3. Oracle root cause(s), one paragraph.
4. K-01 and K-02 tests shown failing before the fix.
5. Not verified: anything needing network, wallet or toolchain you lacked.
6. Open risks before mainnet: no external audit, pool depth unknown, flash-loan behaviour unconfirmed.
