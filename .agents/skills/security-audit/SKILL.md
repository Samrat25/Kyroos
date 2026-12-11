---
name: security-audit
description: Run Soroban exploit regression tests and static security audits.
---

# Kyroos Security Audit Workflow
1. Read `docs/SECURITY.md`.
2. Verify all 6 exploit regression tests pass in `cargo test --workspace`.
3. Run `cargo clippy --workspace --all-targets -- -D warnings` (and `cargo scout-audit` if installed).
