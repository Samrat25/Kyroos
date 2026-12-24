# D1 to D3 | 24 December 2026

At Testnet ledger 6413911 the guard rejected both assets with error 1102. RedStone had 5 of 6 recent XLM samples and 2 of 6 USDC samples. The six-hour limit applies to every required reading. Both assets must pass simultaneously. No D2 borrower proof ran.

All seven archived transaction hashes and ledger numbers matched successful Stellar Testnet transactions. See transactions.csv for the five D2 setup receipts and d3-account.json and d3-sign-rule.json for the isolated account. Its signature does not count as a D2 repayment. The live rule returned PriceUnavailable and zero spendable USDC.

The 17 D1 tests and 12 shared D3 cases passed. See D3-verification.txt for extracts. These local tests and the isolated lab scenarios are separate from the live evidence. Blend uses its internal test oracle for the pool. Kyroos uses Reflector and RedStone for its decisions.

## Review without connecting a wallet

Run the web app locally. While disconnected, open the following path on that local site to see the signed rule. Signing is disabled in this view.

    /app?view=lend&inspect=CC7H463XPOLE4JXD3QRUVRD5BFHITDVAI2AGBWPWIDJNN3HV4MUGNZPT

The four action screenshots in docs/screens use a separate existing borrower with no signed D3 rule. They are projections, not submitted transactions. The fifth screenshot shows the signed account. The public app URL and continuous recording of the original preview and signing are unverified.

The prior eight-item D3 rubric gives six complete checks, half credit for evidence and zero for the recording. The combined estimate is (58 + 27 × 0.45 + 51 × 6.5 / 8) / 136 or 82.0%. This is an engineering estimate.
