# Rule 69 | Market data boundary

Read-only review of develop at 03e3f9a, 22 December 2026. Line numbers below refer to that immutable baseline. No keys, private configuration values or mainnet endpoints are needed to reproduce the source review. Rule 69 prohibits representing mocked core functionality as working delivery. Kyroos additionally requires two independently sourced market prices for each protection decision. A feed outage is a halt. Controlled prices cannot stand in for grant evidence.

## Price paths before remediation

| Class | File and baseline lines | Finding |
|---|---|---|
| REAL PATH | contracts/dual-oracle-guard/src/lib.rs:94–121,152–247 | Constructor accepts arbitrary sources, bounds and aliases. Stellar addresses can be relabelled as another symbol. Unmapped assets pass through. No fixed USD return was found. Six observations are required but only the newest age is checked, future times saturate to age zero. |
| REAL PATH | contracts/redstone-sep40-adapter/src/lib.rs:38–96,120–155 and scripts/deploy-testnet.mjs:233–250,279–310 | Configurable upstream, asset strings and precision. Real deployment maps XLM and both USDC tokens plus ETH/BTC. No actual kUSDC mapping here. An arbitrary deployment could relabel a test token or a controlled feed. Missing precision defaults to eight. |
| REAL PATH | contracts/kyroos-policy/src/lib.rs:145–184,270–318,409–448,617–650,815–856 | Guard and initial allowlists come from constructor arguments. Failed price reads leave a zero collateral budget but open a session. Protector supplies price bounds. Restrict the entire call chain and require successful reads. |
| REAL PATH | contracts/kyroos-protector/src/lib.rs:178–215,261–277,372–405,685–700 and contracts/swap-adapter/src/lib.rs:92–109,149–173 | Health before and after and swap floor depend on injected guard. No independent peg found. Protect against alternate policy, guard, router and adapter instances. |
| REAL PATH | packages/sdk/src/testnet.ts:555–617,620–776,823–843,879–897 | Shared mode flag selects each ID separately with real fallbacks. Diagnostic spot replaces missing history and can populate the displayed HF after guard error. Pool mock comparison sets a sync indicator. Never compute a decision HF from diagnostics. |
| REAL PATH | packages/sdk/src/testnet.ts:1073–1384,1391–1556 | Oracle page queries both stacks and the mock. Chainlink USDC is informational. SDK exposes controlled writes with a caller-selected destination and decimal fallback. |
| REAL PATH | apps/keeper/src/index.ts:49–68,115–165,186–213,273–343,378–449,493,544 and server.ts:325–395 | Mode switch, manual pause/refresh and automatic sync. Sync checks signer and a pool comparison independently of simulation mode. Legacy demo flag not found, reject it too. Zero values in logs are not executable prices. |
| REAL PATH | apps/keeper/src/executor.ts:55–57,82–109,320–325, oracleFeed.ts:78–119 and ttlJob.ts:45–56,86–166 | Arbitrary target overrides, fallback discovery, conditional raw source selection and shared lifetime targets. Unsigned RPC simulation of real contracts is distinct from a controlled-price lab. |
| REAL PATH | apps/web/src/App.tsx:110–147,312–314, components/OraclePanel.tsx:81–144, BlendPositionPanel.tsx:349, PriceBar.tsx:116–127, RightRail.tsx:74, DiagnosticsPanel.tsx:157–160 | Default oracle history mixes market, pool and lab data. Pool price appears on lending panel. Guard and keeper status must remain separate from lab status. |
| REAL PATH | apps/web/src/components/ActivityFeed.tsx:128 and PortfolioPanel.tsx:46–63,248–257 | Export substitutes zero for missing XLM. What-if slider changes display only. No hardcoded 0.12 market fallback found in the active panels. |
| REAL PATH | scripts/verify-real-pool-stage1.mjs:176–190,377–403,464–490,539–550 and scripts/check-oracles.mjs:110 onward | Pool comparison uses an assumed dollar if debt feed is missing. Remove this assumption. Shared Blend internally uses a test oracle for pool rules. It is outside Kyroos control. Its quoted prices belong in read-only diagnostics only. |
| REAL PATH | scripts/preflight.mjs:301–328, scripts/mentor-session.ps1:83–99,153–232, scripts/redeploy-protector.mjs:116–120 | Mixed checks, cached output, optional simulation keeper startup and cross-stack deployment make confusing the two paths possible. |
| SIMULATION ONLY | contracts/kyroos-demo-oracle/src/lib.rs:72,166–237, kyroos-demo-pool/src/lib.rs:182–215, scripts/crash-lab-driver.mjs:270–362 | Admin ticks, fixed simulated debt price and simulated reserves. No shared Blend write is permitted. |
| SIMULATION ONLY | scripts/deploy-simulation-track.mjs:158–180,236–268,360–395, verify-simulation-e2e.mjs:339–505 | kUSDC, separate A/B, pool, guard, swap, policy and protector IDs. Deployment reused the real guard binary. A distinct address alone is insufficient. |
| SIMULATION ONLY | packages/sdk/src/math.ts:228–229, apps/web/src/components/CrashSimulator.tsx:151, PreWalletHook.tsx:83, GuardPanel.tsx:304–315,495–591 | Local trajectories use an initial sample and assumed dollar. Keep illustrative calculations in Crash Lab only. Remove the keeper write button. |
| TEST ONLY | contracts/dual-oracle-guard/src/lib.rs:278 onward, redstone-sep40-adapter/src/lib.rs:169 onward, kyroos-policy/src/lib.rs:1029, kyroos-protector/src/lib.rs:1041, swap-adapter/src/lib.rs:454–458, contracts/lab-mocks/src/tests.rs:70–92,1481–1508 | Native fixtures and controlled attack vectors. Lab mocks are a separate rlib. No test setters should occur in the five real Wasm exports. |
| TEST ONLY | packages/sdk/test/testnet.test.ts:225–271, apps/keeper/test/keeper.test.ts:466–534, scripts/scripts.test.mjs:188–190, packages/math-vectors/vectors.json | Synthetic unit and regression inputs. They cannot establish real feed availability. |

## Review boundary

At ledger 6387996 the deployed guard reported Reflector External and the old RedStone adapter, six ticks, 21,600 seconds and 300 bps. Blend reported 4200000 at seven decimals for XLM. Reflector reported 11019632354319 at fourteen decimals. Reading this discrepancy is useful for disclosure only. Do not size a Kyroos action from the pool oracle or substitute a lab transaction when market data goes stale.

The mentor PDF is unchanged. Exclude the controlled-price fallback in the proposed evidence plan from any acceptance claim. No lab contract, keeper write or demonstration run was authorized as a substitute.

## Release review · 22 December 2026

**Assessment against Rule 69.** The scope supported by current evidence is automated reserve repayment against a real Blend Testnet position using two external price feeds. The third-party pool’s own price is synthetic. It affects pool acceptance and liquidation rules even though Kyroos excludes it from the guard, risk calculation and action sizing. An end-to-end claim that every component uses market prices would be inaccurate.

### Proposed replacement for the SOW fallback

> Kyroos will evaluate XLM and USDC using Reflector and RedStone. A borrower will authorize a repayment limit and a health threshold through a Stellar smart account. We will demonstrate a reserve repayment on Blend Testnet using a position set up to cross that threshold. We will submit the transaction, the amount repaid and the health factor before and after. The shared pool uses a separate test oracle for its own checks. If either Kyroos market feed fails validation, protection pauses until both feeds pass. Controlled prices and Crash Lab results do not qualify as completion evidence.

This text is a proposed edit for mentor review. The supplied PDF has not been modified. Remove the original fallback before submitting. Only the grant reviewer can determine acceptance.

### Controls and evidence

| Area | Current boundary | How to check |
| --- | --- | --- |
| Market contracts | The Wasm enforces the registered Testnet feed, asset, pool, router and release dependencies. Test fixtures cannot switch off Wasm checks. Six observations from each provider and separate valid spots are required. | [Guard constructor and validation](../contracts/dual-oracle-guard/src/lib.rs#L167), [policy binding](../contracts/kyroos-policy/src/lib.rs#L145), [release pins](../contracts/common/src/market.rs) and [Wasm hashes](market-release.json) |
| SDK and keeper | The market configuration selects only the deployed release. Refusal yields no actionable health factor. Oracle writers, refresh routes and simulation selectors are removed. The real keeper refuses enabled demo and simulation switches or alternate execution contracts. | [SDK registry](../packages/sdk/src/testnet.ts#L88), [startup checks](../apps/keeper/src/index.ts#L37), [negative tests](../apps/keeper/test/marketOnly.test.ts) |
| Web | The price table displays raw Reflector and RedStone adapter prices, precision, age and status for each asset. Unavailable data is not converted into a market quote. | [Oracle panel](../apps/web/src/components/OraclePanel.tsx). A browser check switched XLM to USDC and read both rows for each. Both sources reported OK. No wallet signature was requested. |
| Simulation | The historical stack used separate oracle A/B instances, kUSDC, pool, guard, policy, swap and protector. The original IDs remain archival metadata. The live SDK excludes that configuration. The legacy on-chain lab deployment, seeding, mixed-session and write scripts now refuse to run. Local Crash Lab uses separate [lab math](../packages/sdk/src/lab.ts). | [Crash Lab](../apps/web/src/components/CrashLab.tsx), simulation-only Rust crates and [A–H scenarios](../lab/src/scenarios.ts). These do not validate market availability. |
| Visibility | A static identifier and address check runs under `pnpm test`. It covers the real Rust crates, SDK, keeper, default web components and Testnet deploy script. Explicit test or lab modules and parked shadow code are outside this check. | [Source scan](../scripts/check-market-boundary.mjs) and [read-only receipt check](../scripts/verify-market-release.mjs). A separate search across tracked files and built JS found no full matches for the five preceding deployment IDs. |

The new guard regressions `real_guard_rejects_alias_to_peg` and `real_guard_rejects_unlisted_oracle` and the keeper switch check failed before enforcement and passed afterward. The market source scan helps catch regressions. It cannot prove the accuracy or integrity of independent data providers.

### Verification record

- Passed Rust formatting, Clippy with warnings denied, Stellar contract build and 61 Rust tests. Native Windows checks used GNU with the linker exclusion flag.
- Passed pnpm typecheck, test and build. The 63 tests comprise SDK 25, web 17, keeper 13, scripts 7 and one lab suite. The eight deterministic scenarios also passed separately. They are simulations.
- Preflight at ledger 6388719 recorded 12 passes, one working-tree warning and zero failures. The keeper reported dry run with execution disabled. The local preview and in-memory keeper were stopped afterward.
- [Twenty successful transactions and five live Wasm matches](TESTNET_PROOF.md) cover the release and temporary position through cleanup. [Third-feed evaluation](ORACLE_DEBUG.md) did not justify another oracle. No oracle writes, minting or Mainnet calls were part of the proof.
- Open work includes manual wallet and passkey signing, a sustained 24-hour dry run, Docker/Caddy, archival restore, independent audit, a real Stage 2 execution and Status 3 on the shared pool. No liquidation event or price shock was induced. Existing smart accounts were not migrated and require owner review of rule targets.
