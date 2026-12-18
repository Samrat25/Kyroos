# Kyroos Finance — Business Model (Draft, Unverified Assumptions)

> **Important Notice:** All fee rates, ranges, and conversion assumptions in this document are **TODO** or explicitly marked **`assumed`**. Competitor fee figures below are **public market references only — not Kyroos Finance's pricing**. Legal, licensing, and regulatory compliance review is an **owner task** prior to any commercial launch. Zero revenue or customer projections are claimed.

## 1. Protocol Positioning
Kyroos Finance is a **non-custodial liquidation-protection layer** built on Stellar OpenZeppelin Smart Accounts (`stellar-accounts v0.8.0`). Kyroos is **not a lending pool**, does not originate loans, and does not run a yield vault or share token. Users retain full self-custody inside their own isolated `C...` Smart Account.

## 2. Revenue Surfaces (Fee Parameters Owner-Decided / TODO)

### A. Guard Subscription / Arming Fee
- **Concept:** Optional flat or tiered fee charged when enabling automated protection policies or institutional monitoring presets.
- **Pricing Status:** **`fee: TODO (owner decides)`** (currently zero on Testnet; `0%` assumed placeholder during grant milestone).

### B. Execution Success Fee (Protection Event Only)
- **Concept:** Conditional execution fee assessed only when a keeper successfully rescues a borrowing position via `KyroosProtector::protect()` and improves Health Factor inside the user's signed `max_cost_bps` budget.
- **Mechanism:** Keeper gas/resource cost plus any protocol success fee is bounded on-chain inside the user-signed policy `max_cost_bps` cost cap (e.g., user-configured cap such as `200 bps` = `2.00%` `assumed` Testnet default guardrail ceiling — **not a fee quote**).
- **Protocol Fee Share:** **`fee: TODO (owner decides)`**.
- **Public Competitor Reference (Not Kyroos Pricing):** DeFi Saver publicly documents automation monitoring at `0%` with execution fees billed only per automated action (around `0.25%`–`0.30%` depending on action type). These numbers are reference points only.

### C. B2B SDK & Keeper SLA Integration
- **Concept:** White-label TypeScript SDK (`@kyroos/sdk`), Smart Account policy templates, and dedicated high-availability keeper SLA for leverage/looping applications built on lending protocols.
- **Named Market Targets (Zero Signed Partners):**
  - **Untangled Loop** (`stellar.untangled.finance/loop` — Blend + Aquarius looping application)
  - **Turbolong** (`turbolong.com` — atomic Blend leverage/looping application)
  - **Hatom** (MultiversX lending & liquid-staking ecosystem — architectural expansion target)
  - *Status:* **Target integrations only — there are zero signed partners, LOIs, or revenue contracts.**
- **Pricing Status:** **`fee: TODO (owner decides)`** per B2B SLA agreement.

### D. Idle Buffer Yield Partnership (Not Enabled)
- **Concept:** Users holding an Emergency Stable Buffer (`USDC`) inside their Smart Account currently earn **`0%` yield** (idle self-custodied token balance for `0%`-slippage Stage 1 repayment).
- **Current State:** **Yield on idle buffer: not enabled (possible future partner integration).**
- **Possible Future Model:** If integrated with a third-party Stellar treasury/vault partner in the future, a fee split on partner-generated yield could be evaluated.
- **Public Competitor Reference (Not Kyroos Pricing):** Upshift's Gami `earnUSDC` Stellar vault publicly documents `0%` deposit/management fees and `10%` performance fee on yield (`0.10%` instant withdrawal fee on select Upshift vaults). This is an external market reference only.
- **Pricing Status:** **`fee: TODO (owner decides)`**.

## 3. Owner Tasks & Out-of-Scope Legal Requirements
- Legal and regulatory review (jurisdictional money-transmitter, non-custodial automation, tax reporting rules, and partner terms) is an **owner responsibility** and has **not been performed**.
- Blend license compatibility, Soroswap router commercial terms, and oracle feed SLA licensing for Mainnet remain **Not verified** and owner-reviewed before Mainnet activation.
