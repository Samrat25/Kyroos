# IMPLEMENTATION_PLAN.md — Grant & Hackathon Execution Plan

## 1. Scope Focus (Web + Protocol MVP)
For grant readiness (Stellar × Rise In Build Your Bridge & SCF 7.0 Build Award), this repository focuses strictly on:
- **Soroban Contracts (`contracts/`):** `kyroos-policy`, `kyroos-protector`, `dual-oracle-guard`, `redstone-sep40-adapter`, `swap-adapter`, `kyroos-common`, `lab-mocks`.
- **TypeScript SDK (`packages/sdk`):** BigInt directed-rounding math matching `packages/math-vectors/vectors.json` + OpenZeppelin `v0.8.0` WebAuthn `AuthDigestPreimage` signer.
- **Open 5s Keeper (`apps/keeper`):** Dual-RPC round pinning, staggered trigger bands, 400M CPU simulation, SQLite WAL, local REST/SSE feed.
- **Web Dashboard & Simulator (`apps/web`):** Static React/Vite SPA with Risk Dashboard, Interactive Nov–Dec 2026 Crash Simulator, Policy Wizard, Keeper Feed, and `en`/`hi`/`bn` i18n.
- **Deterministic Lab (`lab/`):** Scenarios A–G verified via `pnpm lab:run-all`.

*(Native mobile wrappers are deferred post-grant so engineering and review cycles focus 100% on protocol security, Web UX, and Testnet verification.)*

## 2. Gate 0 Verification Log
- **Gate 0.1 (Rise In Portal):** *Pending manual portal check by founder* — universal criteria targeted (live Testnet contracts, 2–3 min crash demo video, public monorepo, Reflector + OZ Smart Account passkeys, SCF Tranche #1 readiness).
- **Gate 0.2 (`stellar-accounts = "=0.8.0"`):** Verified `Policy::enforce`, `WebAuthnSigData { signature, authenticator_data, client_data }`, and zero-signer + 1-policy support in `do_check_auth`.
- **Gate 0.3 (Blend V2):** Verified `RequestType` discriminants (`0..=9`) and `pool.submit(user, user, user, requests)`.
- **Gate 0.4 (RedStone Testnet `CBIHT4H...`):** Verified `read_price_data_for_feed` (8 decimals, ms timestamps) and Reflector `decimals() = 14`.
- **Gate 0.5 (Soroswap Testnet):** Verified live aggregator `CAFVGNF7WOVWGNGHHKDH2V7BR7FNPTHI46DNYVN4MGLZB4CS7QTRMXZ2` and XLM/USDC pairs.
- **Gate 0.6 (`v0.8.0` Digest):** Verified `AuthDigestPreimage` hashing against on-chain `auth_digest` view.

## 3. Grant & Submission Milestones
- **Milestone 1 (MVP & Lab Complete):** All contracts compiled to `wasm32v1-none`, exploit regressions passing, Web SPA built, Scenarios A–G passing.
- **Milestone 2 (Testnet Deployment & Demo):** Deploy 5 production WASMs to Stellar Testnet, configure live `apps/web` deployment (GitHub/Cloudflare Pages), record 2–3 min crash-protection demo video.
- **Milestone 3 (SCF 7.0 & Audit Bank Prep):** Map Testnet soak results to SCF Tranche #1–#3 deliverables and Audit Bank submission.
