# Testnet wallet and signature checks

The automated pass read an existing public Testnet session. It checked seven blocked amount forms and canceled two rule previews. It did not open a signer, change a position, refresh a price or enable execution. No transaction hashes were generated. Earlier programmatic receipts do not prove browser signing.

For any separately authorized Testnet session, use an existing account and confirm the network and account shown in the wallet. Record the result, explorer link and change in balances or policy after each approved action. If a check requires a new deployment, funding, or a price write, stop at the review screen until independently authorized. Never paste private keys into a browser or evidence file.

| Action | Check in the app | Current result |
|---|---|---|
| Connect or disconnect | Wallet menu. Check the public account pair and confirm sign-out clears the view | Not verified with wallet |
| Passkey sign-in or provisioning | WebAuthn prompt and account mapping | Not verified. No deployment |
| Supply XLM | Positions, Supply. Verify credited collateral against shares and reserve rate | Not verified. Blank amount blocked |
| Borrow USDC | Positions, Borrow. Check projected HF and refusal when prices fail | Not verified. Blank amount blocked |
| Repay USDC | Positions, Repay. Check debt and available USDC | Not verified. Blank amount blocked |
| Withdraw collateral | Positions, Withdraw. Check destination, remaining collateral and required HF | Not verified. Blank amount blocked |
| Deposit into vault | Vault & Wallet, Deposit. Check owner and smart account balance changes | Not verified. Blank amount blocked |
| Withdraw from vault | Vault & Wallet, Withdraw. Verify the asset, destination and available funds | Not verified. Blank amount blocked |
| Repay from vault | Vault & Wallet, Repay. Check the reserve and debt together | Not verified. Blank amount blocked |
| Arm or update | Protection, Timing, Limits, Review. Check on-chain rule identity and watcher separately | Not verified. Review canceled. Operator registration requires Bearer authorization |
| Pause or resume | Protection, signed rule. Verify paused state after confirmation | Not verified |
| Revoke | Protection, Revoke. Verify the rule is no longer linked | Not verified. Review canceled |
| Preview repayment | Protection or Advanced. Preview must stay read-only | Not verified end to end |
| Simulation refresh | Advanced, Crash Lab. Isolated simulation contracts only | Not verified. Missing authentication returned 401. No update |
| Faucet | Wallet menu, Testnet funding | Not verified. Funding prohibited in this run |
| Receipt and rejection | Confirm pending state, cancellation or failure reason, and only valid transaction hashes linked to Stellar Expert | Not verified with signer |

All seven empty inputs showed “Enter an amount to continue.” The disabled review action does not establish successful submission with a valid amount. No real-pool collateral sale, archival restoration or extended keeper soak was verified in this pass.
