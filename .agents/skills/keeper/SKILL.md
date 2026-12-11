---
name: keeper
description: Build and verify the 5-second open permissionless keeper daemon (apps/keeper) with SQLite WAL and dual-RPC pinning.
---

# Kyroos Keeper Workflow
1. Read `docs/KEEPER.md`.
2. Maintain round-pinned dual-RPC failover, staggered trigger offsets, 400M CPU sim, and idempotent `action_id` queue.
3. Verify: `pnpm --filter @kyroos/keeper test` and `pnpm --filter @kyroos/keeper typecheck`.
