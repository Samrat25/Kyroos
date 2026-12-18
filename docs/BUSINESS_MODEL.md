# Kyroos Finance — Business Model & Commercial Architecture

> **Scope & Disclosures:**
> - **Current On-Chain Status:** Version 1 contracts in `contracts/` implement zero protocol fee deductions. The commercial mechanisms outlined below represent the target post-audit revenue architecture.
> - **Fee Governance:** Fee percentages are marked **`TODO (owner decides)`**; operational defaults (such as the `200 bps` Testnet slippage guard ceiling) are labeled **`assumed`** and reflect protection bounds rather than protocol charges. No forward-looking revenue, TVL, or user projections are stated.
> - **Commercial Partnerships:** Ecosystem protocols listed below (`Untangled Loop`, `Turbolong`, `Hatom`) represent technical integration targets only; no commercial contracts or letters of intent have been executed.
> - **Protocol Boundary:** Kyroos Finance operates exclusively as a non-custodial risk-management and execution layer. It does not originate loans, pool liquidity, issue vault share tokens, or collect lending reserve spreads.
> - **Regulatory & Licensing:** Legal, jurisdictional, tax, and third-party commercial license assessments remain owner prerequisites prior to Mainnet commercial deployment.

---

## 1. Executive Summary
Overcollateralized borrowers on Stellar Soroban (Blend V2) face three persistent structural risks during rapid market drawdowns:
1. **Execution Latency:** Manual collateral top-ups or debt repayments frequently miss narrow liquidation windows when RPC endpoints, wallets, or mobile signers are unattended.
2. **Flash-Loan Liquidity Constraints:** Conventional EVM deleveraging bots rely on atomic flash loans, which become unavailable if an underlying lending pool enters `Status 3` ("On Ice"). *(Kyroos Stage 2 Mode B is architected to unwind iteratively without flash loans; this behavior has been verified in `lab-mocks` and `lab` Scenario G, and has not yet been tested on an active Blend V2 pool in `Status 3`.)*
3. **Custodial & Single-Oracle Exposure:** Pooled automation vaults introduce counterparty custody risk, while single-source price triggers remain vulnerable to brief oracle anomalies or feed staleness.

**Protocol Architecture:** Kyroos Finance provides a **non-custodial automated liquidation-protection layer** built on **OpenZeppelin Smart Accounts (`stellar-accounts = "=0.8.0"`)**. Borrower collateral and emergency stablecoin reserves remain isolated inside each user's dedicated `C...` Smart Account. Permissionless keepers (`apps/keeper`) submit risk-reducing `protect()` transactions strictly constrained on-chain by `KyroosPolicy` and fail-closed `DualOracleGuard` verification (Reflector CEX/DEX TWAP cross-checked against RedStone SEP-40).

---

## 2. Market Positioning

| Dimension | Lending Pools (e.g., Blend V2) | Yield Vaults (e.g., Upshift) | Leverage Interfaces (e.g., Untangled Loop, Turbolong) | **Kyroos Finance** |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Function** | Core collateral & borrow markets | Curated yield strategies & share tokens | Leverage origination & position looping | **Non-custodial automated risk defense** |
| **Asset Custody** | Pool smart contracts | Pooled vault contracts | User wallet / smart account | **User's OZ v0.8.0 Smart Account (`C...`)** |
| **Drawdown Mechanism** | Liquidation auctions | Strategy rebalancing | Manual or loop unwinding | **Stage 1 Reserve-First (`0` DEX swap) -> Stage 2 bounded Mode B** |
| **Incentive Alignment** | Spread & interest accrual | Strategy management/perf fees | Origination volume | **Risk-reduction-only rule; keepers have zero withdrawal authority** |

---

## 3. Target Segments & Go-To-Market Strategy

### Segment A — Self-Custodied Soroban Borrowers (Direct / B2C)
- **Profile:** Stellar borrowers supplying XLM collateral and borrowing USDC on Blend V2 via desktop wallets or WebAuthn passkeys who require automated downside protection without surrendering custody.
- **Differentiation:** Maintaining an idle USDC buffer inside the borrower's Smart Account enables Stage 1 to repay debt with **zero DEX slippage and zero collateral sold** during initial price dips, preserving long collateral exposure before Stage 2 execution is required.

### Segment B — Soroban DeFi Frontends & Vault Builders (B2B SDK / SLA)
- **Profile:** Leverage, looping, and structured vault applications seeking native liquidation protection (`"Shield Enabled"`) without maintaining custom dual-oracle guards, passkey policy engines, or multi-RPC keeper infrastructure.
- **Target Ecosystem Integrations (*Uncontracted Targets*):**
  - **Untangled Loop** (`stellar.untangled.finance/loop` — Blend looping application)
  - **Turbolong** (Blend leverage looping application on Stellar)
  - **Hatom** (Soroban vault protocol)
- **Delivered Integration Stack:** Production TypeScript SDK (`@kyroos/sdk` with fixed-point `BigInt` math aligned bit-for-bit with `packages/math-vectors/vectors.json`, policy encoders, and `AuthDigestPreimage` v0.8.0 signers) paired with a Dockerized keeper service (`apps/keeper`) exposing REST/SSE telemetry and Bearer-authenticated endpoints.

---

## 4. Revenue Architecture (Post-Audit Roadmap)

> **Implementation Note:** Current Testnet contracts enforce slippage protection via user-signed `max_cost_bps` (`200 bps` `assumed` UI default) without extracting any protocol fee. Activating fee routing requires an owner governance decision and an audited post-v1 policy upgrade.

| Revenue Stream | Payer | Trigger Event | Current Contract Status | Fee Parameter |
| :--- | :--- | :--- | :--- | :--- |
| **1. Execution Performance Fee** | Borrower Smart Account | Charged solely upon successful `protect()` Health Factor restoration within signed caps | Not implemented on chain | **`fee: TODO (owner decides)`** |
| **2. B2B SDK & Keeper SLA** | Partner Protocols / Frontends | Dedicated multi-RPC keeper availability SLA, white-label policy presets, and telemetry integration | Integration stack ready; **0** signed partners | **`fee: TODO (owner decides)`** |
| **3. Policy Activation / Tiered Alerts** | Retail / Institutional Vaults | One-time policy activation or advanced multi-channel webhook/Telegram monitoring tiers | Not implemented (`0` fee in `activate_policy`) | **`fee: TODO (owner decides)`** |
| **4. Optional Yield Partner Share** | Integrated Soroban Yield Vaults | Opt-in yield generation on idle Smart Account USDC buffers (currently **`not enabled`**; `0%` APY) | **Not enabled** (deferred post-v1) | **`fee: TODO (owner decides)`** |

**Market Context (*Reference Only*):** Automated EVM protection platforms such as DeFi Saver (`app.defisaver.com`) pair real-time monitoring with execution-triggered protection fees rather than recurring custody charges.

---

## 5. Operating Cost Profile & On-Chain Economics
Kyroos is architected on a **Zero-External-SaaS** stack to maintain minimal fixed overhead:
- **Zero External Dependencies:** Eliminates hosted databases, third-party passkey relays, and notification SaaS providers.
  - **Client Layer (`apps/web`):** Static React 18 / Vite 6 bundle deployed on commodity CDN / static hosting.
  - **Keeper Layer (`apps/keeper`):** Single containerized Node service backed by local SQLite WAL and Caddy TLS (`deploy/keeper`).
- **Measured Stellar Testnet Execution Costs:**
  - **Stage 1 Reserve-First (`CCEBVD...`, Real Pool):** [`8f25aa41...`](https://stellar.expert/explorer/testnet/tx/8f25aa4187871a130f82232bb9d3cfefb2192b4c04253c04508f9c05a09237e0) consumed `64,015,161` CPU instructions (`minResourceFee = 3,293,423` stroops / `~0.329 XLM`).
  - **Stage 2 Mode B Unwind (Controlled Simulation Pool):** [`78429793...`](https://stellar.expert/explorer/testnet/tx/78429793dd68124cb01b99566eb1c6e3e3af7110f6465a9af394b50821cae0d6) consumed `186,899,816` CPU instructions (`46.7%` of Testnet `400M` per-tx limit, `minResourceFee = 2,183,575` stroops / `~0.218 XLM`).
  - *Unit-Economics Assessment:* Because per-rescue Soroban network fees remain low (`< 0.35 XLM` observed on Testnet; Mainnet fee dynamics **Not verified**), keeper operating costs scale primarily with triggered rescue events rather than idle user count. Open keeper architecture allows permissionless third-party execution, preventing single-operator lock-in.

---

## 6. Phased Commercialization & Ecosystem Milestones

| Phase | Core Objective | Key Milestones | Monetization State |
| :--- | :--- | :--- | :--- |
| **Phase 1: Core Protocol & Testnet Validation *(Current)*** | Security verification, zero-SaaS keeper reliability, end-to-end Testnet validation | - Complete Soroban contract suite (`58` Rust tests + `K-01..K-15` exploit regressions)<br>- Real Blend pool Stage 1 verification with automated cleanup<br>- Controlled Crash Lab (`Stage 1 -> Stage 2 -> #1105 Halt`), `pnpm preflight`, and live diagnostics | Ecosystem grant-supported R&D (`$0` protocol fees) |
| **Phase 2: Security Audit & Mainnet Preparation** | External audit, Mainnet router verification, read-only shadow soak | - Independent third-party Soroban audit<br>- End-to-end expired persistent storage `RestoreFootprintOp` integration test (`SECURITY.md` §1.6)<br>- Mainnet `SoroswapAggregatorV3` ABI verification (`#1303 Unsupported` in v1)<br>- Read-only Mainnet shadow validation (`pnpm shadow:mainnet`) | Owner governance review of fee parameters (`fee: TODO`) & legal sign-off |
| **Phase 3: Production Rollout & B2B Scaling** | Audited fee activation & ecosystem partner onboarding | - Optional governance-approved fee module in `KyroosPolicy`<br>- B2B SDK/SLA deployments with Stellar leverage and vault partners<br>- Optional user-opted idle-buffer yield integrations | Active B2C execution fees & B2B SLA contracts (`TODO`) |

---

## 7. Pre-Commercial Governance & Verification Scope
1. **Protocol Engineering Scope:**
   - **Fee Module Activation:** Requires an explicit post-v1 contract addition and independent security audit before enabling fee collection.
   - **Live Pool Stage 2 & `Status 3` Coverage:** Because Blend Testnet pool `CCEBVD...` fixes XLM at `$0.42` externally, live price-crash Stage 2 and `Status 3` ("On Ice") execution are verified via `SimulationPool`, `lab-mocks`, and `lab` Scenario G rather than a live public Blend pool.
   - **Persistent Storage Archival (`PARTIAL`):** 30-day TTL extensions are implemented (`ttlJob.ts`); live expired-entry archival restoration testing remains open.
2. **Mainnet Verification (**Not Verified**):**
   - Production Mainnet liquidation behavior on `blendV2_1.fixedPool`, Mainnet DEX depth under crisis volume, Mainnet fee economics, and `SoroswapAggregatorV3` interface compatibility remain unverified pending Phase 2.
3. **Executive & Legal Prerequisites:**
   - Finalize commercial fee schedule (`fee: TODO (owner decides)`).
   - Complete jurisdictional regulatory compliance, tax-reporting disclaimer review, and commercial licensing checks across Blend V2, Soroswap, Reflector, and RedStone production feeds.
