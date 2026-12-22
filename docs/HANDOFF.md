# Testnet release handoff · 22 December 2026

Use the [market-only release](TESTNET_PROOF.md), [price audit](NO_MOCK_AUDIT.md) and [feed checks](ORACLE_DEBUG.md). Keep execution off. Existing account rules have not been migrated. The older notes below describe prior releases. Retired scripts, addresses and keeper switches are historical only. Original full IDs are available at commit `03e3f9a`.

# Session Handoff (`docs/HANDOFF.md`)

**Timestamp:** 2026-12-18T01:20:00+05:30  
**Branch:** `develop` (private repo; `grant-v1` tag unchanged at `35b658b`; unpushed)  
**Safety State at Shutdown:**
- `.env` verified set to `KEEPER_EXECUTE=false`.
- Continuous dry-run keeper (`task-3697`) recorded final uptime **`1,541s` (~25m 41s)** at ledger **`6302653`** (`executionEnabled: false`, `watchedCount: 8`, `xlmPrice: OK`, 0 restarts) and was cleanly stopped. Zero keepers or Vite servers remain running.
- Demo infrastructure reset to live price (`DemoOracleA` tx `f0420e254d8f42d8ee5811b270b26af968316932998dc7f0d30dbebcb1158035`, `DemoOracleB` tx `e9d1a1c309f86f6d04a88fde334896d742e2e3eac8292a018ff25ae1d8d26ed0`, `$0.12062/XLM`).

---

## 1. What Is Done

- **Contract Hardening & Redeploy (`b71a3d9`):**
  - Proved zero-signer `signature_expiration_ledger` is chosen unbounded by permissionless keepers; added `swap_deadline: u64` (`now <= swap_deadline <= now + 600s`) inside `ProtectParams` (`contracts/kyroos-protector/src/lib.rs`, `ProtectorError #1210/#1211`), SDK (`packages/sdk/src/testnet.ts`), keeper (`apps/keeper/src/executor.ts`), and real-auth host tests.
  - Redeployed only `KyroosProtector`: `kyroos_protector.wasm` (`31,178 B`, `d24a5abb3280ad519f04af0f1f25838296afc20e30740e1f12860a4ece04a1e1`, upload `a258f66d...`), `kyroosProtector = CBFCPY3D…` (`8d9f6185...`), `demoKyroosProtector = CCBCBX7HWLXK73PIZZBA22HL4GNEZKL4NHDEGRUTNC72JOLNVHIET6KA` (`f95e84fa...`). Updated `packages/math-vectors/networks.json`.
- **Live E2E Verification (`docs/TESTNET_PROOF.md`, `docs/demo-e2e-last-run.json`):**
  - Re-ran `scripts/verify-demo-pool-e2e.mjs` end-to-end against `KyroosDemoPool` (`CCSPLV...`) + `DemoDualOracleGuard`: Stage 1 (`21682dc9...`, `45,172,274` cpu / `11.29%`), Stage 2 Mode B (`aa4bee3e...`, `83,083,224` cpu / `20.77%`), `-35%` sudden oracle halt (`#1105`, `PAUSED_ORACLE_HALT`), and clean reset.
  - Ran live Stage 1 Reserve-First `protect()` on real external Blend pool `CCEBVD...` with the new real-guard stack and zero oracle writes (`1ee1d543...`, ledger `6302507`): Guard HF `1.0857659 -> 1.3000009` | Pool-oracle HF `3.7799999 -> 4.5258403`, repaid `15.6555072 USDC`, `0 XLM` sold.
- **Page 5 & Page 7 Verification (`9467040`):**
  - Fixed dead backup RPC (`rpc-testnet.nodeswithaccuracy.com` -> `https://soroban-rpc.testnet.stellar.gateway.fm`) in `deploy/keeper/.env.production.example` and `.env.example`, added `env_file: .env.production` to `caddy` in `deploy/keeper/docker-compose.yml`, and updated `docs/DEPLOYMENT.md`.
  - Verified clean-clone keeper install (`pnpm install --frozen-lockfile --ignore-scripts --filter @kyroos/keeper...`), build, and standalone startup on port `18787` (`/api/health` + `/api/status` live).
  - Checked all `44` Testnet entries in `packages/math-vectors/networks.json` on-chain (`43/44` verified; `1` `NOT_FOUND` listed below) and grepped zero `"15% Blend"` / `"reserve share"` claims in README/docs/UI/SDK.
- **Page 6 Web UI & Screenshots (`35b658b`, `9467040`):**
  - Completed `PriceBar` TWAP + Spot (`Unavailable` never hidden or `$0.0000`), Shield 4-band risk gauge (`green/yellow/orange/red`) + Liquidation Price + Days to Liq + BigInt What-If slider, `PortfolioPanel` + CSV export, `ActivityFeed` cost-per-action & Stellar Expert tx links, `ArmShieldCard` + `TxPreviewModal`, `BlendPositionPanel`, Landing `/` -> `/app` route split, Scenarios B/C/D/E/G only (no whipsaw/re-lever), full `en`/`bn`/`hi` `i18n.ts` parity, and `React.lazy` code-splitting (`K-16`).
  - Captured 9 screenshots in `docs/screens/` (`01-landing.png` .. `09-mobile-shield.png`).
- **Verification Gates (`9467040`):** `58/58` Rust tests (`cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `stellar contract build`, `cargo test --workspace`), `30/30` TypeScript tests (`19` SDK, `7` keeper, `3` web, `1` lab), `pnpm typecheck`, `pnpm build`, and `8/8` `pnpm lab:run-all` scenarios (A–H).

---

## 2. What Is Open (Resume List)

1. **24h Continuous Dry-Run From Zero (`KEEPER_EXECUTE=false`):** Prior run reached `1,541s` (~25.7m) before shutdown; start a fresh continuous 24h dry-run and preserve SQLite shadow log export.
2. **Manual Browser Wallet / Passkey Flow:** Test connecting a real browser wallet extension (Freighter/Varial, Lobstr, xBull) and biometric passkey end-to-end manually on Testnet `/app`.
3. **Public-Domain Caddy TLS Issuance (`deploy/keeper`):** Docker Compose build, `keeper (healthy)` (`/api/health` at ledger `6310631`, SQLite `/data/kyroos-keeper.sqlite`), and `caddy:2-alpine` startup passed locally with `KEEPER_DOMAIN=localhost`; public DNS A-record ACME TLS certificate issuance requires a live VPS domain.
4. **Stage 2 Mode B on Real External Blend Pool (`CCEBVD...`):** Unverified because external `mockOracle` fixes XLM at `$0.42` vs real guard `$0.1206` (`xlmBlendUsdc` depth & live Stage 2 unwind on `CCEBVD...` untested).
5. **K-01 & K-02 Pre-Fix Failing Test Output:** Capture or re-verify fresh reproduction logs of the negative tests failing before the K-01 (`ActiveExecution`) and K-02 (`ProtectionRefused` rollback) fixes if required standalone outside prior commit `4a01476`.
6. **Missing Band Address (`NOT_FOUND`):** `testnet.oracles.band` (`CBRV5ZEQSSCQ4FFO64OF46I3UASBVEJNE5C2MCFWVIXL4Z7DMD7PJJMF`) in `packages/math-vectors/networks.json` returned `NOT_FOUND` via Testnet `getLedgerEntries` — remove or update if Band integration is ever targeted.
7. **Persistent Storage Archival & Restore Test:** `docs/SECURITY.md` §1.6 remains `PARTIAL` (30-day TTL bump & SDK `RestoreFootprintOp` helper verified; post-expiration archival recovery cycle not simulated).
8. **Blend Factory Demo Pool Activation (`CCZCSAV...` / `CBAIM3...`):** Waiting on Testnet `BLND` and `USDC` liquidity for `backstop.deposit` (`PoolError #1204` StatusNotAllowed).
9. **External Security Audit:** Independent third-party Soroban audit prior to any Mainnet deployment.

---

## 3. Commits After `grant-v1`

(`grant-v1` points at `35b658b`; do **not** move or push `grant-v1`.)
- `9467040` — `fix(web,keeper,docs): complete Page 6 UI parity, fix deploy/keeper env, and record CCEBVD Stage 1 proof`
- *(Plus this handoff commit on `develop`; run `git log -1 --oneline` after commit for exact hash.)*

**Last commit hash recorded before this handoff file:** `9467040`

---

## 4. Resume Commands (Windows PowerShell)

```powershell
# 1. Inspect repo state (keep TASK.md untracked or manage intentionally; never commit .env or *.sqlite*)
git status -s
git log -n 5 --oneline

# 2. Verify Rust toolchain & full Rust gate
Remove-Item Env:\RUSTFLAGS -ErrorAction SilentlyContinue
$env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-gnu"
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
stellar contract build
$env:RUSTFLAGS = "-C link-arg=-Wl,--exclude-all-symbols"
cargo test --workspace

# 3. Verify TypeScript & Deterministic Lab gates
pnpm typecheck
pnpm test
pnpm build
pnpm lab:run-all

# 4. Start 24h dry-run keeper (KEEPER_EXECUTE=false by default) and Web SPA
$env:KEEPER_EXECUTE = "false"
$env:KEEPER_DEMO_MODE = "false"
pnpm --filter @kyroos/keeper start
# In a second terminal:
pnpm dev:web
```
