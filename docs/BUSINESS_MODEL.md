# Kyroos Finance — Business Model (Concept Only)

> **Important Notice:** **No fee collection exists on chain (`contracts/` collects zero protocol fees); all fees described below are a concept only.** Every fee parameter is **`TODO` (owner decides)** or explicitly marked **`assumed`**. Competitor fee structures mentioned below contain no unverified percentages and are market references only — not Kyroos Finance pricing. Legal, licensing, and regulatory compliance review is an **owner task** prior to any commercial launch. Zero revenue or customer projections are claimed.

## 1. Protocol Positioning
Kyroos Finance is a **non-custodial liquidation-protection layer** built on Stellar OpenZeppelin Smart Accounts (`stellar-accounts v0.8.0`). Kyroos is **not a lending pool**, does not originate loans, and does not operate a yield vault or share token. Users retain full self-custody inside their own isolated `C...` Smart Account.

## 2. Revenue Concepts (No On-Chain Fee Collection Implemented)

### A. Guard Subscription / Arming Fee
- **Concept:** Optional flat or tiered fee for enabling automated protection policies or institutional monitoring presets.
- **On-Chain Status:** Not implemented (`0` fee transfers in `KyroosPolicy` / `KyroosProtector`).
- **Pricing Status:** **`fee: TODO (owner decides)`**.

### B. Execution Success Fee (Protection Event Only)
- **Concept:** Conditional fee assessed only when a keeper executes `KyroosProtector::protect()` to restore Health Factor inside the user's signed `max_cost_bps` budget.
- **Current Mechanism:** Swap slippage is bounded on-chain inside the user-signed `max_cost_bps` guardrail parameter (e.g., `200 bps` `assumed` Testnet UI default ceiling — not a fee quote). Keeper transaction resource fees are paid by the keeper signer account today; **no protocol fee deduction contract logic exists**.
- **Protocol Fee Share:** **`fee: TODO (owner decides)`**.
- **Public Market Reference (Not Kyroos Pricing):** Automated protection dashboards such as DeFi Saver (`app.defisaver.com`) pair monitoring with execution-based automation fees rather than ongoing subscription charges.

### C. B2B SDK & Keeper SLA Integration
- **Concept:** Integration TypeScript SDK (`@kyroos/sdk`), Smart Account policy templates, and dedicated keeper monitoring SLAs for Stellar Soroban lending/leverage applications.
- **Named Market Targets (Zero Signed Partners):**
  - **Untangled Loop** (`stellar.untangled.finance/loop` — Stellar Blend looping application)
  - **Turbolong** (Blend leverage/looping application on Stellar)
  - **Hatom** (Soroban vault project)
  - *Status:* **Target integrations only — there are zero signed partners, LOIs, or commercial contracts.**
- **Pricing Status:** **`fee: TODO (owner decides)`**.

### D. Idle Buffer Yield Partnership (Not Enabled)
- **Concept:** Users holding an Emergency Stable Buffer (`USDC`) inside their Smart Account currently earn zero yield (idle self-custodied balance kept ready for Stage 1 repayment).
- **Current State:** **Yield on idle buffer: not enabled (possible future partner integration).**
- **Possible Future Model:** Future third-party Soroban vault integrations could be evaluated for optional idle-buffer yield sharing.
- **Pricing Status:** **`fee: TODO (owner decides)`**.

## 3. Owner Tasks & Out-of-Scope Legal Requirements
- Legal and regulatory review (jurisdictional money-transmitter rules, non-custodial automation liability, tax reporting rules, and partner terms) is an **owner responsibility** and has **not been performed**.
- Blend license compatibility, Soroswap router commercial terms, and oracle feed SLA licensing for Mainnet remain **Not verified** and owner-reviewed before Mainnet activation.
