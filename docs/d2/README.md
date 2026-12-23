# D1 and D2 evidence · 23 December 2026

D1 implementation `f230788` and guide `a1039ed` remain local. The [named log](../D1_TEST_LOG.txt) contains all 17 passing cases. D2 code and deployment evidence are at `a892a62`. The local release tests passed again with 80 Rust tests including D1, 68 JavaScript and TypeScript tests, and 8 separate lab scenarios. Formatting, Clippy, both contract builds, type checks, the production build and market boundary checks passed. Native fixtures and lab runs are excluded from the Testnet count.

## Live status

At 06:26:58 UTC, [ledger 6396712](feeds-6396712.json), Blend was active. XLM passed. USDC returned error 1102 (SecondaryStale). Two RedStone USDC records exceeded the six-hour limit. Chainlink had no fresh USDC history. No alternate provider qualified. No new loan, rule signature, repayment or borrower rejection occurred. The five deployment and funding transactions were reverified. Oracle reads are unsigned and have no transaction hashes.

[Detailed provider review](../ORACLE_DEBUG.md) · [Timestamp and price table](oracle-prices.csv) · [Raw comparison](oracle-review-6396705.json)

Blend independently checks its internal Testnet oracle `CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI`. The Kyroos guard uses only Reflector and RedStone. No shared oracle write, mint or price crash occurred. See the [transaction links and threat model](../../README.md#d2--stellar-testnet-release-23-december-2026).

## Verification

Each of the five [receipts](transactions.csv) contains the original envelope, result, metadata and diagnostic events. An offline test recomputes the transaction hashes, verifies signatures and checks the uploaded bytes and constructor inputs. RPC rechecks confirmed all five outcomes, the ledger changes, deployed hashes, original five contracts and new wiring. RPC diagnostic traces varied between nodes. The verifier checks each trace against its own metadata and compares the remaining ledger metadata. Original files are preserved.

The compiled pair uses the existing deployment publisher with new salts 76 and 77. Policy and protector hashes and public roles are in [release.json](release.json). The [status cases](../../packages/math-vectors/rule-status.csv) use the D1 local fixture's initial position, 3,000 USDC and whole token amounts. Query priority is pause, cooldown, price unavailable, divergence, healthy loan, minimum and daily limit. Spending room is the budget before target sizing. Any stop reason prevents automated repayment. These 12 local cases do not establish SDK or UI parity.

## Resume only when both guard calls pass

Use `node scripts/d2-verify.mjs` for public receipt checks and `node scripts/d2-proof.mjs --check` for readiness from the configured workspace. Check both feeds daily during a halt. No background task or automatic retry is installed. Do not redeploy the pair. The live sequence is still unverified.

The one-shot `node scripts/d2-proof.mjs --run` requires the existing local Testnet credentials and a disabled keeper. It rechecks the deployed hashes, limits collateral to 250 Testnet XLM and debt to 25 Blend USDC, and stores recovery material only in the ignored environment file. It signs a reserve-only rule, attempts a first payment, tests the floor after cooldown, lowers the minimum, attempts a second payment, pauses and tests the pause. Rejections must have on-chain diagnostics 1212 and 1002. The runner reserves a small interest buffer before pause to separate it from the balance stop. Cleanup repays, withdraws, returns residual tokens and checks for zero remaining debt and balances. If interrupted, inspect pending hashes before using cleanup mode. Never retry an unresolved submission.
