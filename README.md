# Kyroos Finance

Kyroos monitors a borrower’s Blend V2 position on Stellar Testnet. The borrower authorizes a limited repayment policy through an OpenZeppelin smart account. When the health factor crosses the signed threshold, the protector can repay with USDC held in that account. Missing or invalid market inputs stop automated protection.

**What ran on Testnet** — [Stage 1 receipt and cleanup](docs/TESTNET_PROOF.md). On 22 December 2026 a deliberately triggered repayment used 55.3194901 USDC and sold zero XLM. The guard health factor rose from 1.1900011 to 1.6500005. The shared Blend pool uses a skewed mock oracle for its own checks. Kyroos used [Reflector and RedStone](docs/ORACLE_DEBUG.md). The test did not reproduce a market crash.

**What remains simulated** — Stage 2 collateral sales and Status 3 operation are covered by local tests and [lab scenarios](lab/src/scenarios.ts). Crash Lab changes local calculations only. An actual Stage 2 sale on the shared Blend pool, wallet signing by hand, archival recovery, a continuous 24-hour dry run and Docker/Caddy testing remain open. The contracts are unaudited.

## D1 local implementation

[Borrower and integration guide](docs/D1.md) · [17 acceptance results](docs/D1_TEST_LOG.txt) · [Independent verification prompt](docs/D1_ANTIGRAVITY.md)

## D2 · Stellar Testnet release, 23 December 2026

The new pair is deployed. The seven borrower events are pending. The previous dashboard and its default keeper still target the earlier pair. The dedicated D2 runner uses the new [registry entries](packages/math-vectors/networks.json) and its own fee key. No previous receipt counts toward D2.

- Policy `CAUUH2JSDWWYBEFMGRGYINKUJKGKK4P4RHAXCCYSPX2WQ7E5K4YYEXDO`
- Protector `CCU22PH2N5E7WTCNP2PEFLUDJQDF3YRXAWMFTFXKRLHC6MN6GMBSITRA`
- Existing price guard `CDJ5RBBR4UDRBCD3ZNP56S3W2JMBTEPBFFMIT473OYRU4M4DMCGA5NL3`
- Existing swap adapter `CCX252QHM5OJKGXQXMQAQRSJZN4C2HEOLJJ3CVAANYDRT4CNUY4QKR27`
- Shared Blend TestnetV2 pool `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`

| Confirmed Testnet operation | Ledger | Transaction |
| --- | --- | --- |
| Upload policy code | 6396481 | [`910facf21663250430f696bebd33a209b9563d11c952e793a966d98a89dca803`](https://stellar.expert/explorer/testnet/tx/910facf21663250430f696bebd33a209b9563d11c952e793a966d98a89dca803) |
| Deploy policy with separate admin | 6396482 | [`37428f47bc93e110e176f13c1f36d328c7a4bc90842ba12bd398404180f7cd67`](https://stellar.expert/explorer/testnet/tx/37428f47bc93e110e176f13c1f36d328c7a4bc90842ba12bd398404180f7cd67) |
| Upload protector code | 6396483 | [`d2e308f1ac6f0d1a852fc9470769ec7a82a8e3d54384518bba8b2d7249d8cca1`](https://stellar.expert/explorer/testnet/tx/d2e308f1ac6f0d1a852fc9470769ec7a82a8e3d54384518bba8b2d7249d8cca1) |
| Deploy protector with existing guard | 6396484 | [`4a6813c964d60c1d49a030a62a7c05870bcde20c2449d37e2469d7be6220627f`](https://stellar.expert/explorer/testnet/tx/4a6813c964d60c1d49a030a62a7c05870bcde20c2449d37e2469d7be6220627f) |
| Fund the fee-only keeper with 10 Testnet XLM | 6396485 | [`cfb205c3b8f204455143e88bdfef93998c8d610f52467569dbdde86cfe1437d0`](https://stellar.expert/explorer/testnet/tx/cfb205c3b8f204455143e88bdfef93998c8d610f52467569dbdde86cfe1437d0) |

[Raw evidence and feed checks](docs/d2/README.md) · [Transaction index](docs/d2/transactions.csv) · [Keys by public role and code hashes](docs/d2/release.json)

### Trust, threats and failure behavior

The smart account owner authorizes changes and pause. A stolen owner key can compromise the account. The fee payer has no owner signature. The policy and protector independently enforce repayment limits. The admin controls allowlist changes subject to the contract timelock. The keeper, admin and deployer have separate keys for this release. A keeper outage can leave loans unprotected. A public transaction may still fail or incur fees.

Kyroos uses only the deployed Reflector and RedStone guard. Missing, old or divergent data stops protection, which can leave a borrower exposed. Blend applies its own test oracle internally. No Kyroos transaction writes that oracle or uses it to trigger a payment. This release is unaudited. No automatic protection is guaranteed.

## Safety and evidence

- Use Testnet only. Keep `KEEPER_EXECUTE=false`. Never share or commit `.env`. The read-only checks below do not need transaction submission.
- Verify [deployed IDs and hashes](docs/market-release.json) against [the registry](packages/math-vectors/networks.json). Existing account rules require owner review before using this release.
- See [architecture](docs/ARCHITECTURE.md), [price-path audit and proposed SOW correction](docs/NO_MOCK_AUDIT.md), [security regressions](docs/SECURITY.md) and [commercial scope](docs/BUSINESS_MODEL.md).

## Repository Structure

```text
├── AGENTS.md / CLAUDE.md          # Canonical engineering rules & invariants
├── docs/                          # Modular specs (ARCHITECTURE, BUSINESS_MODEL, CONTRACTS, KEEPER, WEB, SECURITY, TESTNET_LAB)
├── contracts/                     # Rust Soroban workspace (soroban-sdk 28.0.0, stellar-accounts =0.8.0)
├── packages/
│   ├── math-vectors/              # Shared golden test vectors (V1-V3, O1-O4) & pinned network IDs
│   └── sdk/                       # @kyroos/sdk (BigInt math + v0.8.0 WebAuthn signer)
├── apps/
│   ├── keeper/                    # 5-second open permissionless keeper (SQLite WAL + REST/SSE)
│   └── web/                       # Static React/Vite SPA (market-only Testnet UI)
└── lab/                           # Deterministic Scenarios A-H runner
```

---

## Local checks

Use Rust 1.91.1 or newer with the wasm32v1-none target, Stellar CLI 26 or newer, Node 20 or newer and pnpm 9 or newer.

```sh
pnpm install
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
stellar contract build
pnpm typecheck
pnpm test
pnpm build
pnpm lab:run-all
```

On Windows use the GNU Rust toolchain for native checks. In PowerShell set `$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-gnu'` and `$env:RUSTFLAGS='-C link-arg=-Wl,--exclude-all-symbols'`. Clear the native linker flag before building Wasm.

## Read-only Testnet verification

```sh
node scripts/check-oracles.mjs --candidates
node scripts/verify-market-release.mjs
node scripts/verify-blend-receipt.mjs b2e926104eafba3cbb7ba4ad5d36bef3ebc3df4c79e7152d7d2694513dd3a0c5
pnpm preflight
```

Preflight also checks local web and dry-run keeper services. A saved receipt locator cannot replace a successful RPC lookup. Testnet history can expire.

## D3 `rule_status` & `previewAction` sample (read-only)

After building `@kyroos/sdk` (`pnpm --filter @kyroos/sdk build`), run:

```sh
node packages/sdk/examples/rule-status-preview.mjs CC7H463XPOLE4JXD3QRUVRD5BFHITDVAI2AGBWPWIDJNN3HV4MUGNZPT
```

Sample live Testnet result recorded at ledger `6397304` ([d3-status.json](docs/d2/d3-status.json)):

```json
{
  "account": "CC7H463XPOLE4JXD3QRUVRD5BFHITDVAI2AGBWPWIDJNN3HV4MUGNZPT",
  "ruleId": 1,
  "result": { "spendable7": "0", "reason": "PriceUnavailable" }
}
```
