# Testnet wallet and signature checks

### Verified on the shared Blend Testnet pool

The UI check opened and canceled review dialogs for the seven lending and vault actions, editing a rule, pausing and revoking. The read-only repayment preview returned HealthyPosition (#1205). The table below tracks **manual wallet signatures** separately.

A separate authorized run used the existing demo signer. The seven receipts below were read back from Stellar Testnet with `node scripts/verify-blend-transfers.mjs`. The extension raised the smart account lifetime to 518,400 ledgers. The XLM and USDC transfers used 0.01 token per operation. Repayment reduced debt shares by spending 0.01 USDC. Collateral shares, vault balances and the signed policy were unchanged at the end. Total network fees were 0.0788626 XLM. No borrow or withdrawal of collateral was submitted.

| Operation | Ledger | Testnet receipt |
|---|---:|---|
| extend | 6353317 | [41a75ca8d817…](https://stellar.expert/explorer/testnet/tx/41a75ca8d817160b78ca7ebe4323bc1009392ab9aa777a0640454702f8c55728) |
| XLM deposit | 6353318 | [bfcb0a81a2cb…](https://stellar.expert/explorer/testnet/tx/bfcb0a81a2cbf146f68e2cc540530f4173832c459686cd4b33cb2a8d08b0cf25) |
| XLM return | 6353320 | [9ef6acfeb636…](https://stellar.expert/explorer/testnet/tx/9ef6acfeb6366c5a24e212e21aa7fb7dd633712caffcdebf50aa03c710bc5e06) |
| USDC deposit | 6353321 | [a4bcee73ce4b…](https://stellar.expert/explorer/testnet/tx/a4bcee73ce4bf25674a8134fd3f96acdc38b44ffffef98deac9f15a29b235a48) |
| USDC return | 6353322 | [6a0b8f6eaa4d…](https://stellar.expert/explorer/testnet/tx/6a0b8f6eaa4de039c04ead901f780d671324be9b2aa4555294caae62f19ce855) |
| USDC repayment funding | 6353323 | [0e851990572b…](https://stellar.expert/explorer/testnet/tx/0e851990572bec1293d0139f4fd8c5b0badb06ca3a229b39a8c93094c9049844) |
| repay | 6353324 | [f90b2e331926…](https://stellar.expert/explorer/testnet/tx/f90b2e331926a2140c805d347dcf4f711ea704eb16bbfca18782eda8b3278df4) |

### Manual checklist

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
| Preview repayment | Protection or Advanced. Preview must stay read-only | Verified healthy refusal via browser and direct RPC |
| Simulation refresh | Advanced, Crash Lab. Isolated simulation contracts only | Not verified. Missing authentication returned 401. No update |
| Faucet | Wallet menu, Testnet funding | Not verified. Funding prohibited in this run |
| Receipt and rejection | Confirm pending state, cancellation or failure reason, and only valid transaction hashes linked to Stellar Expert | Not verified with signer |

All seven empty inputs showed “Enter an amount to continue.” The disabled review action does not establish successful submission with a valid amount. No real-pool collateral sale, archival restoration or completed 24-hour observation is claimed.
