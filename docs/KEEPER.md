# KEEPER.md — Open Permissionless 5-Second Keeper Daemon

## 1. Core Loop (`apps/keeper`)
- Runs on a 5-second (~1 Stellar ledger) cadence.
- **Dual-RPC Round Pinning:** Pings primary Soroban RPC (`getLatestLedger`), pins a single healthy RPC endpoint for the entire round, and fails over to a backup RPC only between rounds so state reads stay consistent.
- **Deterministic State Machine:** `WATCH -> WARN -> ACT -> COOLDOWN -> WATCH`, with explicit `REFUSED_THIN_POOL` and `PAUSED_ORACLE_HALT` side states (zero silent failures).
- **Staggered Trigger Bands:** Applies deterministic per-account trigger offset inside `[trigger_hf, trigger_hf + 0.04]` (capping execution per ledger) to prevent multi-vault slippage cascades.
- **400M CPU Simulation & Archival Recovery:** Simulates `protect()` via RPC before submission, checks against Stellar's `400_000_000` CPU instruction budget, and triggers `RestoreFootprintOp` automatically when archival restoration hints appear.
- **Idempotency & TTL Cron:** Uses deterministic `action_id` + single-signer sequence queue to block double-submit races, plus periodic `ExtendFootprintTTLOp` cron.
- **Zero-SaaS Persistence & Local Feed:** Persists snapshots, decisions, and tx outcomes to local SQLite WAL (`better-sqlite3` / Node SQLite) and exposes a local HTTP REST + SSE status feed (`/api/health`, `/api/status`, `/api/events`, `/api/stream`).

- **Mainnet Read-Only Shadow Mode (`apps/keeper/src/mainnetShadow.ts`):** Runs against `networks.json` -> `mainnet.blendV2_1.fixedPool` (`pnpm shadow:mainnet`), reading pool status, reserves, oracles, and optional watched accounts using read-only JSON-RPC + `simulateTransaction` only. Logs what Kyroos would have done to SQLite WAL (`mainnet_shadow_logs`) and contains zero signing keys or transaction submission paths.

## Acceptance Checklist
- [x] Dual-RPC round pinning & state machine documented
- [x] SQLite WAL + REST/SSE local API without external SaaS
