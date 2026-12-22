# Kyroos business model and evidence

## Current scope

Kyroos is a Testnet protection tool for Blend borrowers. The borrower sets repayment limits and keeps a USDC reserve in a smart account. Blend supplies the lending market. The [Stage 1 transaction](TESTNET_PROOF.md) shows a repayment from that reserve with no collateral sold. A single deliberately triggered action cannot establish avoided losses, market demand or commercial performance.

**No revenue is reported.** The release has no on-chain Kyroos fee collection. The [protector](../contracts/kyroos-protector/src/lib.rs) and [policy](../contracts/kyroos-policy/src/lib.rs) govern debt repayment and spending limits. The [proof](market-stage1.json) records a transfer to repay debt. The amount repaid, an execution cap and the sponsor’s network spending are separate from revenue.

## Proposed customers and value

- **Borrowers.** The proposed benefit is a bounded response if risk rises while a borrower is away. It depends on valid market data, sufficient reserves, a signed policy, keeper availability and pool acceptance. The [oracle report](ORACLE_DEBUG.md) explains when automation must pause.
- **Wallet and lending interfaces.** An integration could display signed limits, source ages and repayment receipts. No partnership, paid integration, service guarantee or adoption target is claimed.

## Operating costs and possible funding

The [Testnet proof](TESTNET_PROOF.md) records network activity for one lifecycle. Fees vary. Local keeper operation, monitoring, security review and user support require separate estimates. Testnet balances are unsuitable for projecting costs or revenue in dollars.

Grant support and future integration services are possibilities. Pricing, fee governance, licensing and legal review remain owner decisions. No commercial service is offered by these tests. Stage 2 sales, Status 3 behavior and crash scenarios are [simulated](../lab/src/scenarios.ts). Any future claim of savings would require evidence beyond these simulations.
