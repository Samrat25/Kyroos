# AGENTS.md — Kyroos Finance Monorepo Rules

Canonical engineering rules for autonomous coding agents working in Kyroos Finance.
Read this file at session start, then load only the task-scoped spec in `docs/` and workflow skill in `.agents/skills/`.

## 1. Mission & Non-Negotiable Architecture
Kyroos Finance is a non-custodial automated liquidation-protection protocol for Stellar Blend V2 borrowers, powered by OpenZeppelin Smart Accounts (`stellar-accounts = "=0.8.0"`).
- **Zero-External-SaaS:** No Firebase, OneSignal, hosted Postgres, or paid relay APIs. Local SQLite WAL, static `.well-known/*`, and client-side Web/PWA execution only.
- **Custody Isolation:** User collateral and USDC reserve buffers never leave the user's OpenZeppelin Smart Account. `KyroosProtector` is a stateless coordinator constrained on every invocation by `KyroosPolicy` and `DualOracleGuard`.
- **Two-Stage Defense:** Stage 1 executes Reserve-First USDC repay (zero swap, zero flash loan). Stage 2 executes Mode B iterative Withdraw-Swap-Repay (survives Blend Status 3 "On Ice").

## 2. Exact Toolchain
- **Rust:** `1.91.1+` (`wasm32v1-none` target, `soroban-sdk = "28.0.0"`, `stellar-accounts = "=0.8.0"`)
- **Stellar CLI:** `26.0.0+` (`stellar contract build` / `stellar contract invoke`)
- **Node / pnpm:** Node `>=20`, pnpm `>=9` (`@stellar/stellar-sdk@16.3.0`)
- **Web Frontend:** React 18 + Vite 6 + Recharts + Browser WebAuthn (`PasskeySignerAdapter`)

## 3. Hard Coding Invariants
1. **Zero Floating-Point Arithmetic:** Never use `f32`/`f64` in `contracts/` or `Number` float math in `packages/sdk` financial calculations. Use fixed-point `i128` (Rust) and `BigInt` (TypeScript) matching `packages/math-vectors/vectors.json` bit-for-bit.
2. **Checked Arithmetic & Overflow Protection:** `[profile.release]` MUST keep `overflow-checks = true`. Use `checked_mul`, `checked_div`, or `U256` intermediate math where `i128` products exceed 38 digits.
3. **Real Auth Tests:** Every authorization-sensitive contract test MUST use real `env.set_auths(...)` (or `env.mock_auths(&[])` negative tests) rather than relying solely on `mock_all_auths()`.
4. **Pure Oracle Getters (Anti-TTL-Griefing K2 #44452):** Read-only oracle getters must remain strictly pure and NEVER extend persistent storage TTL on cached baseline entries.
5. **Pin Verified Addresses:** All Testnet/Mainnet IDs live in `packages/math-vectors/networks.json`. Never invent or hardcode unverified `C...` / `G...` addresses.
6. **Zero Secrets Committed:** Never commit `.env`, private keys, or keystore secrets.
7. **Two-Attempt Stop-and-Reassess:** If a build/test fix fails twice for the same root cause, stop, inspect primary sources/logs, and revise the hypothesis.

## 4. Mandatory Pre-Completion Gates
Run before marking any milestone done:
- `cargo fmt --check`
- `cargo clippy --workspace --all-targets -- -D warnings`
- `cargo build --workspace --release --target wasm32v1-none` (or `stellar contract build --package <crate>`)
- `cargo test --workspace`
- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
- `pnpm lab:run-all`

## 5. Task-Scoped Documentation Map
- System topology & ADRs -> [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Rust traits, storage tiers, rounding math -> [docs/CONTRACTS.md](docs/CONTRACTS.md)
- 5s open keeper daemon -> [docs/KEEPER.md](docs/KEEPER.md)
- Web SPA, PWA & v0.8.0 passkeys -> [docs/WEB.md](docs/WEB.md)
- STRIDE threat model & exploit regressions -> [docs/SECURITY.md](docs/SECURITY.md)
- Deterministic Testnet Lab Scenarios A–G -> [docs/TESTNET_LAB.md](docs/TESTNET_LAB.md)
- Grant & hackathon execution plan -> [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- Workflow skills -> `.agents/skills/{contracts,keeper,web,testnet-lab,security-audit}/SKILL.md`

## 6. Commit Style
Use Conventional Commits: `feat(contracts): ...`, `fix(sdk): ...`, `docs: ...`, `test(lab): ...`.
