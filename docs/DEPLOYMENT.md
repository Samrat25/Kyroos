# DEPLOYMENT.md — 24/7 Testnet Deployment & Hybrid Session Runbook

## 1. Decision: where the keeper lives

The web app is a static bundle (free to host anywhere). The **keeper is the always-on component**: it
polls every 5s, pays Testnet fees from a funded secret, and persists state in SQLite WAL. It must
survive crashes, reboots, and unattended weeks.

| Option | Verdict |
|---|---|
| **VPS + Docker + Caddy (chosen)** | ~€4–6/mo (Hetzner CX22-class). Persistent volume, `restart: unless-stopped`, automatic HTTPS, full control of env/secrets. The only option that honestly delivers a 5-second cadence. |
| Fly.io Machine | Workable, but volume/idle-stop behaviour needs care. |
| Render/Railway free tiers | Sleep/spin-down — disqualifying for a 5s keeper. Paid tiers cost more than a VPS. |
| Local machine / GitHub Actions cron | Demo-only. Actions cron is minute-scale and best-effort; a home PC depends on power/internet. |

Topology:

```text
Browser ──► Static web (Cloudflare Pages) ── VITE_KEEPER_URL = https://keeper.<domain>
                                                     │
                                            Caddy :443 (TLS, SSE unbuffered)
                                                     │ compose network only
                                            Keeper container :8787 (not published)
                                              ├─ /data volume: SQLite WAL
                                              ├─ KEEPER_SECRET (fee payer, Testnet)
                                              └─ dual Soroban RPC pinning
UptimeRobot (free) ──► GET https://keeper.<domain>/api/health every 60s → alert if down
```

## 2. Provision the VPS (one time, ~15 min)

1. Create an Ubuntu 24.04 VPS (≥1 vCPU / 2 GB RAM is plenty). Point DNS `A keeper.<domain> → <VPS IP>` and wait for propagation.
2. SSH in, install Docker, open ports 22/80/443:

   ```bash
   curl -fsSL https://get.docker.com | sh
   ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw --force enable
   ```

3. Clone the repo to the VPS and prepare production env:

   ```bash
   git clone <repo-url> kyroos && cd kyroos/deploy/keeper
   cp .env.production.example .env.production && chmod 600 .env.production
   ```

4. Generate + fund the keeper account (Testnet only — Friendbot funds it):

   ```bash
   # with Stellar CLI installed:
   stellar keys generate keeper --network testnet --fund
   stellar keys address keeper        # → put the matching secret in KEEPER_SECRET
   # or any @stellar/stellar-sdk Keypair.random(), funded via https://friendbot.stellar.org/?addr=<G...>
   ```

5. Fill `.env.production`: `KEEPER_DOMAIN`, `KEEPER_SECRET`, two **different** RPC URLs, and leave
   `KEEPER_EXECUTE=false` for the first boot.

## 3. Start and verify

```bash
cd kyroos/deploy/keeper
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps                 # keeper must show (healthy)
docker compose --env-file .env.production logs -f keeper     # expect: SQLite WAL ... (exec=DRY_RUN), ROUND_OK heartbeats
curl https://keeper.<domain>/api/health
```

Verify via `/api/status`: `executionEnabled` is `false` in dry-run, `latestLedger` advances every
round, `xlmPrice.divergenceBps` is sane, and no repeated RPC errors in logs. **Only then** set
`KEEPER_EXECUTE=true` in `.env.production` and run `docker compose --env-file .env.production up -d` again. Re-check that
`executionEnabled` becomes `true` and the keeper public key matches your funded account.

Kill-test (Scenario F, live): `docker compose kill keeper` — the container must restart by itself
within ~30s (`restart: unless-stopped`) with SQLite state intact.

## 4. Deploy the web (static)

Cloudflare Pages (root path, no base-path issues) or any static host:

```bash
# Build-time env — Vite bakes VITE_* values into the bundle; changing the keeper URL requires a rebuild.
VITE_KEEPER_URL=https://keeper.<domain> \
pnpm --filter @kyroos/sdk build && pnpm --filter @kyroos/web build
# publish apps/web/dist
```

If the UI says "keeper offline", the cause is almost always a stale build baked with
`http://127.0.0.1:8787` — rebuild with the production `VITE_KEEPER_URL`.

## 5. Monitoring, backup, updates

- **Uptime:** UptimeRobot free tier, HTTP(s) check on `/api/health` every 60s, alert on 2 failures.
  Docker healthcheck + `restart: unless-stopped` handle container-level failures; the external ping
  catches host/TLS/DNS failures.
- **Logs:** compose already caps json-file logs (10m × 3). Inspect with `docker compose logs --tail=200 keeper`.
- **Backup (SQLite WAL):** copy the DB *and* write-ahead files together:

  ```bash
  docker compose cp keeper:/data/kyroos-keeper.sqlite ./backup-$(date +%F).sqlite
  docker compose cp keeper:/data/kyroos-keeper.sqlite-wal ./backup-$(date +%F).sqlite-wal
  ```

- **Update:** `git pull && docker compose up -d --build` (schema uses `CREATE TABLE IF NOT EXISTS`).
  **Rollback:** `git checkout <previous-sha> && docker compose up -d --build`.
- **Security:** `.env.production` lives only on the VPS (`chmod 600`, gitignored); the keeper port is
  never published — only Caddy :80/:443 are public. On Testnet, worst-case abuse of the open
  `/api/protect` endpoint is bounded by on-chain policy caps/cooldown. **Never put a Mainnet secret
  in this deployment.**

## 6. Hybrid MVP presentation flow (≤2 minutes, simulator + real rescue)

Preflight the night before: keeper deployed with `KEEPER_EXECUTE=true` and funded; web rebuilt with
the production `VITE_KEEPER_URL`; a passkey vault funded; a Blend position created and borrowed to
**HF ≈ 1.15**; shield armed (trigger 1.15 / target 1.30); Crash Lab opened.

| Time | Show | Say |
|---|---|---|
| 0:00 | Landing page (`/`) -> Launch Testnet Workspace (`/app?view=lab`), no wallet connected. Select Scenario B. | "This is a deterministic fixed-point simulation using the same math as the contracts: the unprotected position gets liquidated while Reserve-First repays debt from USDC first." |
| 0:25 | Compare live computed `End Kyroos Equity`, `Collateral Sold`, and `DEX Fees` footer metrics (`CrashSimulator`). | "Reserve-First avoids selling volatile collateral on the initial dip — label this clearly as fixed-point simulation." |
| 0:45 | Connect passkey vault → Shield tab: live HF ≈ 1.15, policy armed, oracle strip green. | “Now the real thing: this position is at the trigger, on Testnet, right now.” |
| 1:15 | Trigger the rescue (keeper acts automatically / Crash Lab protect button). Activity feed + keeper status. | “The keeper submitted `protect()` permissionlessly — the policy, not the keeper, decides what's allowed.” |
| 1:35 | HF after ≈ 1.30, Stellar Expert tx link, USDC reserve ↓ / debt ↓. | “One real transaction, bounded by the user's own caps, funds never left the user's Smart Account.” |
| 1:50 | Closing frame: disclaimer (reduces risk; oracles/thin pools can halt it). | “It refuses to act when prices disagree or go stale — no silent failures.” |

Failure fallbacks: if the live position starts healthy (HF > trigger), borrow more USDC until HF ≤ 1.15
before triggering. If the keeper shows offline, fall back to the simulator half and show the recorded
tx hash from a rehearsal run — rehearse the full flow at least once on the deployed stack.
