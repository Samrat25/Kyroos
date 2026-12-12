# WEB.md — Web SPA, PWA & v0.8.0 Passkeys

## 1. Architecture (`apps/web`)
- React 18 + Vite 6 + Recharts SPA deployable as a zero-backend static bundle on GitHub Pages or Cloudflare Pages:
  - Persistent `TESTNET` badge and non-custodial / non-tax-advice disclosures.
  - **Risk-First Dashboard:** `HealthMeter`, `PriceBar` (Reflector vs RedStone divergence), `CostOfSafety` tracker, and live Keeper SSE `ActivityFeed`.
  - **Policy Wizard:** Step-by-step configuration of `trigger_hf`, `target_hf`, `max_cost_bps`, `max_repay_per_action`, `daily_cap`, and decoded XDR `TxPreview`.
  - **Interactive Crash Simulator:** Powered by `@kyroos/sdk` BigInt math replaying Nov–Dec 2026 XLM crash ($0.1536 -> $0.1040 -> $0.1200) comparing Kyroos Reserve-First vs Unprotected Blend.
  - **i18n:** English (`en`), Hindi (`hi`), and Bengali (`bn`) localization.
  - **Browser WebAuthn (`v0.8.0`):** `BrowserWebAuthnAdapter` executes `AuthDigestPreimage` SHA-256 hashing + ASN.1 DER -> canonical 64-byte Low-S secp256r1 normalization + `WebAuthnSigData { signature, authenticator_data, client_data }`.
  - **Static Domain Verification:** `apps/web/public/.well-known/*` ready for future native app association without any backend server.

## Acceptance Checklist
- [x] Shared `@kyroos/sdk` BigInt math across Web SPA and Lab
- [x] `v0.8.0` `AuthDigestPreimage` + Low-S WebAuthn pipeline implemented
- [x] Zero-SaaS static bundle & `en`/`hi`/`bn` localization
