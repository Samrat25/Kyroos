# Kyroos Finance — Grant-Ready Business Model & Sustainability Plan

> **Important Honesty & Scope Notice:**
> - **Zero on-chain fee collection exists today:** `contracts/` collects **0** protocol fees in v1; all monetization mechanisms below are **commercial concepts only**.
> - **Every fee parameter is `TODO (owner decides)` or explicitly marked `assumed`.** No speculative revenue, ARR, TVL, or user-count projections are claimed.
> - **Zero signed partners:** Named ecosystem apps (`Untangled Loop`, `Turbolong`, `Hatom`) are market integration targets only, with **zero signed partners, LOIs, or commercial agreements**.
> - **Not a lender or yield vault:** Kyroos Finance never pools liquidity, never originates loans, never issues share tokens, and earns **0%** lending pool reserve share.
> - **Owner legal & licensing gate:** Regulatory, money-transmitter, tax, and partner licensing reviews remain **owner responsibilities** and have **not** been performed.

---

## 1. Executive Summary & Core Problem
Overcollateralized borrowers on Stellar Soroban (Blend V2) face three structural failure modes during market drawdowns:
1. **Slow Manual Reaction:** Volatile collateral swaps and manual top-ups often fail when RPC endpoints, wallets, or mobile signers are unattended overnight.
2. **Flash-Loan Dependency During Market Stress:** Traditional EVM protection bots lean on atomic flash-loan unwinds. When a Blend V2 pool enters `Status 3` ("On Ice"), flash loans freeze — leaving borrowers unable to use flash-loan deleveraging. *(Kyroos Stage 2 Mode B avoids flash loans by design; this survival path has been verified in `lab-mocks` and `lab` Scenario G, and has **not yet been tested** on a live Blend pool in `Status 3`.)*
3. **Custody & Oracle Risk:** Custodial automation pools force users to surrender asset control, while single-oracle triggers risk toxic executions on brief oracle spikes or stale feeds.

**Kyroos's Solution:** A **non-custodial automated liquidation-protection layer** built natively on **OpenZeppelin Smart Accounts (`stellar-accounts = "=0.8.0"`)**. User XLM collateral and emergency stablecoin buffers stay inside each borrower's own `C...` Smart Account. Permissionless 5-second keepers (`apps/keeper`) can *only* execute risk-reducing `protect()` calls bounded on-chain by `KyroosPolicy` and fail-closed `DualOracleGuard` checks (Reflector CEX/DEX TWAP + RedStone SEP-40).

---

## 2. Protocol Positioning & Structural Moat

| Dimension | Lending Pools (e.g., Blend V2) | Yield / Vault Managers (e.g., Upshift) | Leverage UIs (e.g., Untangled Loop, Turbolong) | **Kyroos Finance** |
| :--- | :--- | :--- | :--- | :--- |
| **Role** | Supply & borrow liquidity markets | Pooled yield strategies + share tokens | Originate & amplify leveraged loops | **Non-custodial risk & rescue layer** |
| **Asset Custody** | Pool smart contracts | Pooled vault shares | Smart Account / user wallet | **User's own OZ v0.8.0 Smart Account (`C...`)** |
| **Drawdown Response** | Liquidation auctions | Strategy rebalancing | Manual or loop unwinding | **Stage 1 Reserve-First (`0` DEX swap) -> Stage 2 bounded Mode B** |
| **Conflict of Interest** | None (core primitive) | Strategy fee vs. risk | Origination / volume incentives | **Aligned: risk-reduction-only rule; keepers cannot withdraw funds** |

---

## 3. Target Customers & Distribution Wedges

### Segment A — Direct Self-Custodied Borrowers (B2C)
- **Who:** Stellar/Soroban users supplying XLM and borrowing USDC on Blend V2 (especially passkey/WebAuthn mobile and desktop borrowers who want automated downside defense without giving up custody).
- **Why Reserve-First Wins:** Holding an idle USDC buffer inside the borrower's own Smart Account allows Stage 1 to repay Blend debt with **`0` DEX slippage and `0` collateral sold** on initial dips, saving volatile XLM exposure before Stage 2 ever touches collateral.

### Segment B — Soroban Leverage & Lending Interfaces (B2B Distribution Wedge)
- **Who:** External DeFi frontends, looping routers, and Soroban vault builders that originate borrowing positions and want "Liquidation Shield Enabled" built into their onboarding UX without building a 5s multi-RPC keeper, dual-oracle guard, and passkey policy stack from scratch.
- **Named Market Targets (*Zero Signed Partners*):**
  - **Untangled Loop** (`stellar.untangled.finance/loop` — Blend looping interface)
  - **Turbolong** (Blend leverage looping app on Stellar)
  - **Hatom** (Soroban vault project)
- **Integration Asset Already Built:** `@kyroos/sdk` (`BigInt` fixed-point math verified against `packages/math-vectors/vectors.json`, `encodeKyroosAccountParams`, `encodeAuthPayloadV08`) + reference `apps/keeper` REST/SSE & Bearer-auth APIs.

---

## 4. Monetization Concepts (Post-Audit Roadmap — Concept Only)

> **Contract Reality Check:** Today's deployed `KyroosPolicy` and `KyroosProtector` contracts transfer **zero protocol fees**. Introducing fee collection requires an explicit governance decision by the owner (`TODO`) plus audited contract support in a post-v1 release.

| Revenue Pillar | Target Payer | Value Trigger | Current On-Chain Status | Pricing Parameter |
| :--- | :--- | :--- | :--- | :--- |
| **1. Guard Execution / Success Fee** | Borrower Smart Account | Charged *only* when `protect()` actively rescues Health Factor inside signed bounds | Not implemented (`max_cost_bps` e.g. `200 bps` `assumed` Testnet UI ceiling covers DEX slippage guard, not a protocol fee) | **`fee: TODO (owner decides)`** |
| **2. B2B SDK & Keeper SLA** | Partner Lending / Looping Apps | Dedicated multi-RPC keeper uptime SLA, alert webhooks, white-label Smart Account policy templates | Reference keeper & `@kyroos/sdk` built; **0** signed partners | **`fee: TODO (owner decides)`** |
| **3. Guard Arming / Preset Tier** | Power Borrowers / Institutions | Flat activation fee or institutional alert tiers (multi-channel Telegram/webhook monitoring) | Not implemented (`0` fee in `activate_policy`) | **`fee: TODO (owner decides)`** |
| **4. Idle Buffer Yield Split** | Optional Yield Partner | Optional opt-in yield on idle stablecoin buffer (currently **`not enabled`** — user buffer stays idle `0%` APY) | **Not enabled** (`possible future partner integration` only) | **`fee: TODO (owner decides)`** |

**Public Market Context (*Not Kyroos Pricing*):** Established EVM protection dashboards such as DeFi Saver (`app.defisaver.com`) pair monitoring with execution-based automation fees rather than ongoing subscriptions. *(Any numeric fee percentages are intentionally omitted unless directly verifiable and adopted by the owner.)*

---

## 5. Measured Cost Structure (Zero-External-SaaS Architecture)
Kyroos is engineered for ultra-low fixed operating overhead so the protocol does **not** require venture burn to stay online:
- **Zero External SaaS:** No Firebase, no OneSignal, no hosted Postgres, no paid WebAuthn passkey SaaS relay APIs.
  - Web UI (`apps/web`): Static React 18 / Vite 6 SPA (hostable on static CDNs / Cloudflare Pages for negligible cost).
  - Keeper (`apps/keeper`): Single lightweight Node process + embedded SQLite WAL (`deploy/keeper` Docker + Caddy TLS).
- **Measured On-Chain Per-Rescue Resource Cost (Live Stellar Testnet Data):**
  - **Real Blend Pool (`CCEBVD...`) Stage 1 `protect()`** (`verify-real-pool-stage1.mjs`, tx [`8f25aa41...`](https://stellar.expert/explorer/testnet/tx/8f25aa4187871a130f82232bb9d3cfefb2192b4c04253c04508f9c05a09237e0)): `64,015,161` CPU instructions, **`minResourceFee = 3,293,423` stroops (`~0.329 XLM`)**.
  - **Simulation Stack Stage 2 Mode B `protect()`** (`verify-simulation-e2e.mjs`, tx [`78429793...`](https://stellar.expert/explorer/testnet/tx/78429793dd68124cb01b99566eb1c6e3e3af7110f6465a9af394b50821cae0d6)): `186,899,816` CPU instructions (`46.7%` of Testnet `400M` per-tx cap), **`minResourceFee = 2,183,575` stroops (`~0.218 XLM`)**.
  - *Unit-Economics Implication:* Because Soroban resource fees per rescue are fractions of a dollar (`< 0.35 XLM` measured on Testnet; Mainnet gas/XLM pricing **Not verified**), an open keeper paid via either small B2C gas-plus-success fees (`TODO`) or B2B SLA retainers (`TODO`) avoids fixed per-user server bloat.
- **Open Keepers Reduce Single-Operator Dependency:** Any third party can submit `protect()` permissionlessly when triggers cross `KyroosPolicy`, avoiding centralized lock-in.

---

## 6. Grant Use-of-Funds & Phased Execution Roadmap

| Phase | Scope & Focus | Key Verifiable Deliverables | Monetization Status |
| :--- | :--- | :--- | :--- |
| **Phase 1: Testnet MVP & Grant Readiness *(Current)*** | Protocol safety, Testnet verification, Zero-SaaS keeper, Read-only Web UI | - `contracts/` audited internally (`58` Rust tests, exploit regressions `K-01..K-15`)<br>- Real Blend pool Stage 1 + auto-cleanup verified on Testnet<br>- Controlled Crash Lab (`Stage 1 -> Stage 2 -> #1105 Halt`) + `pnpm preflight` + Diagnostics view | **$0** (Grant-supported public goods & open protection infrastructure) |
| **Phase 2: Security Audit & Mainnet Readiness** | External audit, router verification, shadow monitoring soak | - Independent third-party Soroban security audit<br>- True expired persistent storage `RestoreFootprintOp` integration test (`SECURITY.md` §1.6)<br>- Verify Mainnet `SoroswapAggregatorV3` ABI (currently `#1303 Unsupported`)<br>- Read-only Mainnet shadow validation (`pnpm shadow:mainnet`, `0` tx signed) | Owner decides fee module params (`fee: TODO`) & completes legal review |
| **Phase 3: Commercial Launch & B2B Onboarding** | Opt-in fee policy upgrade + B2B partner integrations | - Audited fee-enabled `KyroosPolicy` deployment (if owner enables fees)<br>- B2B SDK pilots with Stellar looping/vault teams (`Untangled Loop`, `Turbolong`, `Hatom` targets)<br>- Optional third-party idle-buffer yield integration (user opt-in only) | Guard / Execution / B2B SLA fees live per owner governance (`TODO`) |

---

## 7. Honest Limits & Owner Action Items Before Commercial Launch
1. **Contract Gaps Remaining:**
   - **No Fee Collection Contract Code:** Adding fees requires a deliberate policy contract update and re-audit.
   - **Real Pool Stage 2 & `Status 3` Untested Live:** `CCEBVD...` mock oracle skews XLM (`$0.42` vs `~$0.116`), so Stage 2 Mode B and `Status 3` (`On Ice`) survival remain proven on `SimulationPool` / `lab-mocks` / `lab` Scenario G rather than an active public Blend pool.
   - **Archival Restore Test (`PARTIAL`):** 30-day TTL extensions are automated (`ttlJob.ts`); full expired-state archival restore testing remains open.
2. **Mainnet Verification Gaps (**Not Verified**):**
   - Mainnet Blend `blendV2_1.fixedPool` real crash behavior, Mainnet DEX liquidity depth for Mode B swaps, Mainnet gas economics, and `SoroswapAggregatorV3` contract interface.
3. **Business & Legal Owner Tasks:**
   - Decide numeric fee rates (`fee: TODO (owner decides)`).
   - Conduct legal & regulatory review (non-custodial automation, tax/VDA CSV disclaimers, jurisdictional rules).
   - Verify commercial & open-source license terms for Blend V2, Soroswap routers, Reflector, and RedStone production feeds before Mainnet launch.
