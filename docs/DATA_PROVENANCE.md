# Dashboard data and verification

This inventory groups controls that use the same source. It covers the landing page and the active app routes on Stellar Testnet. The 52 groups below consist of 30 real or local controls, 4 simulations, 4 unavailable values and 14 unverified flows. “Real” describes the source, not an assurance that every state has been tested. The keeper ran in dry run. The browser test did not sign. See the [separate Testnet receipts](UI_CLICKTHROUGH.md) for the authorized account run.

| UI element | Data source | Pool or classification | How verified |
|---|---|---|---|
| 01 Home, About us, Contact, Docs, Launch App | LandingPage anchors, configured email and route | Real · local | Checked links in source and opened /app in Chromium. No message sent |
| 02 Sidebar, mobile menu, position tabs, setup links | AppNavigation, URL view, setupState | Real · local | Navigated desktop and mobile |
| 03 Theme, language, settings | Theme state, en/bn/hi dictionaries | Real · local | Both themes in English. Other dictionaries reviewed in source |
| 04 Addresses, copy and explorer controls | Session, delegated account discovery, Stellar Expert Testnet helpers | Real · Stellar | Matched public account pair. Clipboard and external destination reviewed in source |
| 05 Smart account XLM | XLM SAC balance | Real · Stellar | Exact independent RPC comparison |
| 06 Reserve USDC | Blend USDC balance | Real · Blend | Exact independent RPC comparison |
| 07 Wallet XLM, USDC, trustline | Horizon accounts, issuer matched by asset contract ID | Real · Stellar | Exact Horizon comparison |
| 08 Minimum reserve, headroom | Latest Horizon base reserve × (2 + subentries + sponsoring − sponsored), subtract selling liabilities from free XLM | Real · Stellar | Independent Horizon calculation. Excludes future fees |
| 09 Supplied XLM | get_positions collateral shares × get_reserve b_rate, rounded down | Real · Blend | Exact at the observed rate |
| 10 Debt USDC | get_positions liability shares × d_rate, rounded up | Real · Blend | Exact at the observed rate |
| 11 HF, needle, zone | computeHealthFactor7 with conservative guard prices and Blend factors | Real · Blend | Independent ratio within 0.01. No score |
| 12 Liquidation and borrow marks | HF 1.0 and configured borrow minimum, default 1.25 | Real · app limits | Boundary and tick tests. Borrow minimum is an app check |
| 13 Signed trigger and target | get_protector_rule and get_policy_state | Real · Blend | Exact RPC comparison and matching-rule test |
| 14 Per-action and daily limits, cooldown, cost ceiling | Signed policy parameters | Real · Blend | Matched all four inputs to RPC |
| 15 Presets, timing, limits, review navigation | Editable draft, parseFixed7, validatePolicyDraft | Real · local | Opened and canceled review. Presets are choices |
| 16 Protection shield | Policy binding, pause, keeper mode and watched account, price health, TTL, debt and pool status | Real · Blend | Dry run halted. Unit checks for stale, missing TTL and dry run |
| 17 Readiness and its five links | Guard OK, funded smart account, matching enabled unpaused rule, running real-pool keeper and storage check | Real · Blend | Inspected five checks and captured ring. Online does not imply execution |
| 18 Storage lifetime | getLedgerEntries on smart account, guard, policy, protector, swap adapter and applicable policy keys | Real · Stellar | Minimum remaining ledgers compared with 15 × 17,280. Smart account instance extended. No archival restore |
| 19 Latest action and history | RPC getEvents restricted to real policy and protector, filtered to this account | Real · Blend | Checked query scope, activity page and empty/error paths in source |
| 20 Skips and reasons | /api/shadow-logs?pool=testnet, testnetShadowLogs filtered by smart account | Real · keeper | Read live rows and checked advancing ledger |
| 21 Historical HF, tx link and chart | Event HF fields and tx hash | Real · Blend | Reviewed optional fields. No new execution event generated |
| 22 Price pills and guard decision | DualOracleGuard validate_price for XLM and USDC, get_config | Real · Blend | RPC comparison within signed-off contract band when valid. Stale state unit tested |
| 23 Feed ages, spread, chart and XLM/USDC switch | Reflector and RedStone SEP-40 data, guard timestamps and deviation limit | Real · Stellar | Verified reports and source-specific age derivation. Older reads expire |
| 24 Chainlink USDC reference | Informational round and timestamp in fetchOracleTickHistory | Real · Stellar | Checked read-only wiring. Excluded from repayment decisions |
| 25 Blend Testnet pool reference | Shared pool mock oracle lastprice, read only | Real · Blend pool diagnostic | Compared source and preflight. Synthetic pool value, never a substitute for a guard price |
| 26 Borrow limits, projected HF, liquidation estimate | computeMaxAdditionalBorrow7, computed post-action balances, computePositionThresholds | Real · Blend | Traced factors, prices and blocked states. Estimates only |
| 27 Amount inputs, shortcuts and review gates | parseFixed7, selected account, limits and price checks | Real · local | Seven blank amounts blocked. Three policy previews canceled |
| 28 Offline banner and refresh | Snapshot fetch, 30-second cutoff, account identity | Real · local | Inspected expiry and rejection of superseded reads |
| 29 Keeper round, diagnostics, errors and registry | /api/status, /api/diagnostics and networks.json | Real · Testnet | HTTP checks and contract presence preflight |
| 30 Portfolio CSV and event export | Account snapshot and buildScheduleVdaCsv | Real · local | Source traced. Event export uses current price, not historical valuation. Files not reconciled |
| 31 Price-drop slider, resulting HF, repayment and sale amounts | scenario, computeStage1Repay and computeStage2Swap on the verified account | Simulation · Blend inputs | Exercised slider and tested bounds. One pass at cost ceiling, no execution |
| 32 Buffer coverage | Binary search over one-basis-point price drops until a swap, restriction or liquidation | Simulation · Blend inputs | Tested threshold. Cannot forecast liquidity or execution |
| 33 Extra price-only scenario | computeHealthFactor7 at a user-selected XLM shock without repayment | Simulation · Blend inputs | Reviewed guard gating and signed rule lookup |
| 34 Advanced Crash Lab, presets, kUSDC, controlled balances | Isolated simulation contracts, simulateCrashTrajectory and preset inputs | Simulation · Advanced | Source reviewed. Unavailable simulation oracle retained. Presets never establish real execution |
| 35 Liquidation penalty | Liquidated debt × verified penalty rate | Unavailable | Neither input confirmed |
| 36 Actual Stage 2 execution cost and liquidity | Would require a valid quote and receipt | Unavailable | Shows the signed ceiling only |
| 37 Historical action cost when missing | No verified cost field in the displayed event | Unavailable | No estimate substituted |
| 38 Protocol fee | Owner decision pending | Unavailable | fee: TODO (owner decides) |
| 39 Wallet connection and passkey provisioning | Wallet provider or WebAuthn | Unverified · Stellar | Existing public session used. No provisioning |
| 40 Supply | Blend submit | Unverified · Blend | Empty amount blocked |
| 41 Borrow | Blend submit | Unverified · Blend | Empty amount blocked |
| 42 Repay | Blend submit | Unverified · Blend | Empty amount blocked |
| 43 Withdraw | Blend submit | Unverified · Blend | Empty amount blocked |
| 44 Vault deposit | depositAssetToVaultWithWallet | Unverified · Stellar | Empty amount blocked |
| 45 Vault withdrawal | withdrawTokenFromVault | Unverified · Stellar | Empty amount blocked |
| 46 Repay from vault | Smart account Blend submit | Unverified · Blend | Empty amount blocked |
| 47 Arm or change rule and register | activate_policy and /api/accounts | Unverified · Blend | Canceled preview. Unauthenticated registration returned 401 |
| 48 Pause or resume | set_paused | Unverified · Blend | Requires owner signature |
| 49 Disarm | remove_context_rule | Unverified · Blend | Canceled preview |
| 50 Refresh simulation prices | /api/simulation/refresh-oracles | Unverified · simulation | Unauthenticated 401. No controlled price update |
| 51 Faucet | Friendbot funding | Unverified · Stellar | Excluded by no-mint instruction |
| 52 Repayment preview, signed confirmation, TxToast and receipt links | simulateProtectPermissionlessClient, wallet submission, Stellar Expert | Unverified · Blend | Reviewed read-only preview and hash validation. No signed success tested |

### Market workspace

Launch App opens Lend & Borrow. The asset and provider buttons change the historical series only. Each point comes from the selected SEP-40 feed in fetchOracleTickHistory. High and low span the returned ticks. The guard readout uses the validated lower price and is unavailable on a guard halt. The chart does not set repayment or borrowing terms. Position, vault, protection, activity and portfolio controls reuse the existing Testnet flows.

## Reproduce the checks

Build the SDK, start the Testnet app on port 5174 and the dry-run keeper on 8787. With Chrome and Playwright available to Node, run `node scripts/dashboard-check.mjs --screens` from the repository root. The script derives the public identity locally from the existing demo configuration. Chromium receives only public addresses. It neither signs nor provisions accounts. Screenshots are under [screens/workspace](screens/workspace).

The independent reader queries pool shares, rates, balances, guard and rule state. Two initial accrued amounts differed across reads. A repeat matched, and the script now also decodes actual reserve responses during the check to compare the same shares at the rates the browser received. This is exact to seven decimals, with no monetary tolerance. Prices and HF have separate tolerances. No independent assertion is claimed for every text label, chart point or historical action.

The keeper returned HTTP 200 for health, status, events, diagnostics and shadow logs. The status response exposed two recent actions and both XLM feed fields during inspection. The shadow endpoint returned 500 Testnet rows. Standalone /api/actions and /api/oracles returned 404. Use recentActions and xlmPrice on /api/status. All four POST routes rejected missing Bearer credentials with 401. Authenticated writes were not attempted.

## Static review

Searched production TypeScript in the web, keeper and SDK trees for mock, fixture, faker, random, sample, placeholder, fixed addresses, prices and percentages. Active input hints, unit conversions, policy choices, CSS dimensions and simulation presets are distinct from observed balances. Removed randomized skeleton sizing and fixed outcome messages. The existing SDK token identifiers and null simulation caller are not portfolio balances. Parked code and unused earlier screens were excluded from the active-route inventory. The CI test scans all three source trees for production imports from test and fixture modules. It does not detect every possible hardcoded literal.

The separate [signature checklist](UI_CLICKTHROUGH.md) records what remains. No Rust files changed.
