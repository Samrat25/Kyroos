---
name: web
description: Build and verify the React/Vite Web SPA (apps/web) with Browser WebAuthn v0.8.0 passkeys and crash simulator.
---

# Kyroos Web Workflow
1. Read `docs/WEB.md`.
2. Ensure `@kyroos/sdk` uses `v0.8.0` `AuthDigestPreimage` and canonical Low-S secp256r1 signatures.
3. Verify: `pnpm --filter @kyroos/web typecheck`, `pnpm --filter @kyroos/web test`, and `pnpm --filter @kyroos/web build`.
