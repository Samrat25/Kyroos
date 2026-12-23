# Kyroos Finance

Kyroos monitors a borrower’s Blend V2 position on Stellar Testnet. The borrower authorizes a limited repayment policy through an OpenZeppelin smart account. When the health factor crosses the signed threshold, the protector can repay with USDC held in that account. Missing or invalid market inputs stop automated protection.

**What ran on Testnet** — [Stage 1 receipt and cleanup](docs/TESTNET_PROOF.md). On 22 December 2026 a deliberately triggered repayment used 55.3194901 USDC and sold zero XLM. The guard health factor rose from 1.1900011 to 1.6500005. The shared Blend pool uses a skewed mock oracle for its own checks. Kyroos used [Reflector and RedStone](docs/ORACLE_DEBUG.md). The test did not reproduce a market crash.

**What remains simulated** — Stage 2 collateral sales and Status 3 operation are covered by local tests and [lab scenarios](lab/src/scenarios.ts). Crash Lab changes local calculations only. An actual Stage 2 sale on the shared Blend pool, wallet signing by hand, archival recovery, a continuous 24-hour dry run and Docker/Caddy testing remain open. The contracts are unaudited.

## D1 local implementation

[Borrower and integration guide](docs/D1.md) · [17 acceptance results](docs/D1_TEST_LOG.txt) · [Independent verification prompt](docs/D1_ANTIGRAVITY.md)

The local source adds a signed USDC minimum and a reserve-only rule. The Testnet addresses, earlier Stage 1 receipt and deployment manifest still describe the pre-D1 contracts. The new rule has not been deployed or exercised on a live loan.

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
│   └── web/                       # Static React/Vite SPA & Crash Simulator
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
