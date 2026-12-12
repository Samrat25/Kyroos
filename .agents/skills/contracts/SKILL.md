---
name: contracts
description: Author, build, and test Kyroos Finance Soroban contracts (Rust, soroban-sdk 28.0.0, stellar-accounts =0.8.0).
---

# Kyroos Contracts Workflow
1. Read `docs/CONTRACTS.md` and `packages/math-vectors/vectors.json` before editing Rust files.
2. Enforce zero floats, `overflow-checks = true`, pure oracle getters, and real `env.set_auths()` tests.
3. Verify: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`.
