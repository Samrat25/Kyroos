# KEEPER.md — Open Permissionless 5-Second Keeper Daemon

Keep `KEEPER_EXECUTE=false`. The [market-only configuration test](../apps/keeper/test/marketOnly.test.ts) covers startup switches and contract overrides. No oracle writer or refresh endpoint is part of the keeper. Use only Testnet for this release. Other network tools are parked.

## 1. Core Loop (`apps/keeper`)
- Runs on a 5-second (~1 Stellar ledger) cadence.
- **Dual-RPC Round Pinning:** Pings primary Soroban RPC (`getLatestLedger`), pins a single healthy RPC endpoint for the entire round, and fails over to a backup RPC only between rounds so state reads stay consistent.
- **Deterministic State Machine:** `WATCH -> WARN -> ACT -> COOLDOWN -> WATCH`, with explicit `REFUSED_THIN_POOL` and `PAUSED_ORACLE_HALT` side states (zero silent failures).
- The keeper staggers warnings by up to 0.04 health-factor units. It waits for the owner's actual trigger before reserving an action. The automatic loop selects at most two accounts per round.
- The keeper simulates `protect()` before submission and rejects a final simulation above its 400,000,000 instruction limit or requiring restoration. Automatic archival recovery remains unverified.
- The automatic loop and manual execution endpoint share a SQLite reservation for each account and cooldown window. Dry runs use separate records. An unknown submission outcome requires checking the ledger before retrying. The TTL job runs periodically.
- **Zero-SaaS Persistence & Local Feed:** Persists snapshots, decisions, and tx outcomes to local SQLite WAL (`better-sqlite3` / Node SQLite) and exposes a local HTTP REST + SSE status feed (`/api/health`, `/api/status`, `/api/events`, `/api/stream`).

- **Mainnet Read-Only Shadow Mode (`apps/keeper/src/mainnetShadow.ts`):** Runs against `networks.json` -> `mainnet.blendV2_1.fixedPool` (`pnpm shadow:mainnet`), reading pool status, reserves, oracles, and optional watched accounts using read-only JSON-RPC + `simulateTransaction` only. Logs what Kyroos would have done to SQLite WAL (`mainnet_shadow_logs`) and contains zero signing keys or transaction submission paths.

## Read-only Blend Testnet demo

Run `pnpm demo:verify` from the repository root. It builds the SDK, locates the last saved Stage 1 transaction and reads its public receipt from Stellar Testnet. If no local run file is available, the locator is [the published run](market-stage1.json).

```sh
pnpm demo:verify b2e926104eafba3cbb7ba4ad5d36bef3ebc3df4c79e7152d7d2694513dd3a0c5
```

The verifier checks the pinned protector, smart account authorization, shared pool, repayment asset and amount, health factor change and zero collateral sold. It then reads the same account's current position. This proof closed the position. The verifier skips a new protection preview for zero debt. Receipt availability depends on Testnet RPC history retention. No signer or running keeper is required.

The Guard panel's preview uses unsigned Testnet RPC. The deployed pre-D1 policy permits collateral sales within its cost limit. The separate [D2 deployment](d2/README.md) adds reserve-only mode and a signed minimum. The keeper checks the spendable amount in both the manual and scheduled paths before reserving an action. The shared pool has a separate test price feed, so historical repayment evidence cannot establish a real market crash.

## Acceptance Checklist
- [x] Dual-RPC round pinning & state machine documented
- [x] SQLite WAL + REST/SSE local API without external SaaS
