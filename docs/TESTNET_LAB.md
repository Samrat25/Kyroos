# TESTNET_LAB.md — Deterministic Testnet Lab (Scenarios A–G)

## 1. Purpose (`lab/`)
Public Testnet pools and live oracles cannot be arbitrarily crashed on command. `lab/` deploys or drives a deterministic Kyroos Lab environment (`MockBlendPool` + two programmable `MockSep40Oracle` instances + adjustable-depth `MockAMM`) and runs seven automated acceptance scenarios via `pnpm lab:run-all`:

| ID | Scenario | Script | Mandatory Pass Criteria |
|----|----------|--------|-------------------------|
| A | **Whipsaw** | XLM `$0.1536 -> $0.1370 -> $0.1650`, deep liquidity | Stage 1 Reserve-First covers dip at zero swap cost; zero liquidation |
| B | **Nov–Dec 2026 Crash Replay** | `$0.1536 -> $0.1040 -> $0.1200`, Blend Fixed (0.75 / 0.95) | Protected equity (`~$5,424`) beats unprotected shadow twin (`~$4,197`) per $10K |
| C | **Crash + Thin Pool** | Liquidity cut to `$200K` at trigger | Bounded partial sale within `200 bps` cap or honest `REFUSED_THIN_POOL` event; zero retry loop |
| D | **Up Market** | XLM `$0.1536 -> $0.1800` | Zero keeper transactions; zero execution cost |
| E | **YieldBlox Oracle Attack** | Oracle 1 spikes `100x` (`$106.74`) vs Oracle 2 (`$1.06`) + stale `>600s` | `DualOracleGuard` fails closed (`OracleDivergence` / `ReflectorStale`); zero funds moved |
| F | **Keeper Crash / Double-Submit** | Kill keeper mid-submit; launch competing keeper | Cooldown + `action_id` block duplicate deleverage; clean SQLite + chain reconcile |
| G | **Blend Pool "On Ice" (Status 3)** | Pool status set to `3` (`flash_loan` & `Borrow` blocked) + price drop | Stage 1 + Stage 2 Mode B Iterative Unwind succeed while `flash_loan` reverts |
