# Antigravity · Kyroos D1 independent verification

Use this prompt from the extracted source root or from the repository containing the two local commits.

Review Kyroos D1 against the minimum-balance requirements in docs/D1.md and the 17 cases in docs/D1_TEST_LOG.txt. Work locally, read AGENTS.md first, and verify behavior from source and fresh test output. Do not read any .env, key store or signer. Keep KEEPER_EXECUTE=false. No chain RPC, deployments, minting, shared oracle writes, live signing, network changes, Git push or tag changes. Keep all code unchanged during this independent review. Stop and report if the same fix fails twice.

1. Inspect the policy and protector, SDK account map, live policy decoder and keeper decisions. Verify both contracts enforce the floor independently. Check the no-sale rule, transfer destination, cumulative budgets, daily reset, all rule TTLs and the partial indicator. Check that the old pair can still be read. Simulated inputs are limited to isolated tests.
2. Read contracts/lab-mocks/src/d1.rs and the tests in contracts/kyroos-policy/src/lib.rs. Verify real authorization for permission-sensitive behavior. Check that rejected requests cannot move funds.
3. In PowerShell with the workspace dependencies available locally, run the commands below. Use a clean target if the GNU cache is incompatible. A source archive omits installed dependencies. If prerequisites are unavailable, report the specific blocker without substituting successes.

```powershell
$env:KEEPER_EXECUTE = 'false'
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
$env:RUSTFLAGS = '-C link-arg=-Wl,--exclude-all-symbols'
$env:CARGO_NET_OFFLINE = 'true'
$env:CARGO_TARGET_DIR = Join-Path $PWD 'tmp/d1-review-build'
$env:CARGO_INCREMENTAL = '0'
$env:CARGO_PROFILE_DEV_DEBUG = '0'
$env:CARGO_BUILD_JOBS = '2'
cargo fmt --check
cargo test --workspace d1_
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
Remove-Item Env:RUSTFLAGS
stellar contract build
pnpm typecheck
pnpm test
pnpm build
pnpm lab:run-all
```

4. Inspect each exit code. Count only passing D1 test names numbered 01 through 17, once each. Do not count zero-test crates, filtered tests or lab scenarios as D1 tests. Compare workspace totals and report D1, SDK, keeper, web, local simulations and build outcomes separately.
5. Return a numbered PASS, FAIL or NOT RUN table, actual test counts, evidence paths, and any issues with file and line references. Keep D2 deployments, D3 previews and public publication outside the claims. Do not claim a completed Antigravity run without actual test output.
