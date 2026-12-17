# Branch Reconciliation Decision (`docs/BRANCH_RECONCILIATION.md`)

**Date:** 2026-12-17  
**Unified Branch:** `develop` (commit `242bc50`, pushed to `origin/develop`)  

---

## 1. Branch Topology Observed

From `git branch -a` and `git log --oneline -20 --all --graph`:

- **`origin` (`https://github.com/Samrat25/Kyroos.git`, default `origin/HEAD -> origin/develop`):**
  - `main` / `origin/main`: `94043f3` (`chore: initialize Kyroos Finance monorepo, engineering specs, math vectors, and CI`) — initial repository state.
  - `develop` (pre-merge): `76f3636` — contains all contract security fixes (`115a4ea`, `2c14a38`), guided `TxPreviewModal` stepper (`212a627`), clamped underwater threshold drops & `< 1.05` borrow guard (`f7f98c8`), and Recommended/Max borrow helper pills (`76f3636`).
- **`subho` (`https://github.com/Subho4531/kyroos.git`):**
  - `subho/main` (`56dc6ee`, PR #1 from `subho/develop` @ `0472f13`): Branched from `426f3cf` (`13dcb7c merge: sync Samrat25/Kyroos develop into main`) prior to commits `2c14a38..76f3636`. Added:
    - `feat/web-and-lab` (`974a68c`): Tailwind CSS v4, shadcn/ui + Radix UI primitives (`apps/web/src/components/ui/*`), `AppSidebar`, `TopBar`, `HeroBanner`, `RightRail`, `ContractRegistry`, and deleted legacy `CostOfSafety.tsx`, `HealthMeter.tsx`, and `PolicyWizard.tsx`.
    - `feat/sdk-keeper` (`91bee08`): `deploy/keeper/` Docker/Caddy/Compose setup, `docs/DEPLOYMENT.md`, and host/RPC env fallbacks in `apps/keeper/src/index.ts`.
    - `feat/logo-concepts` (`a7ee721`): `logo-concepts/` SVG brand concepts.

`git diff develop..main --stat` confirmed `Samrat25/Kyroos` local `main` (`94043f3`) still points to the initial commit (169 files differ from `develop`), whereas `subho/main` (`56dc6ee`) held the diverged UI/deploy/brand work and `develop` held the diverged contract/SDK/UX fixes (`git diff subho/main..develop --stat`: 15 files, +1560 / -216 lines).

---

## 2. Source-of-Truth Decision

| Domain | Source of Truth | Key Fixes Verified Present in Unified `develop` (`242bc50`) |
| --- | --- | --- |
| **Contracts** | `Samrat25/Kyroos` `develop` (`2c14a38` / `115a4ea`) | - `contracts/swap-adapter/src/lib.rs`: `router_pair_for` lookup and `authorize_as_current_contract` SAC transfer authorization preserved.<br>- `contracts/kyroos-policy/src/lib.rs`: K-01 `ActiveExecution(Address)` re-entry guard (`begin_execution` / `commit_execution` / `abort_execution` + check in `enforce`) and constructor-stored `PolicyStorageKey::OracleGuard` (`__constructor(e, oracle_guard)`) preserved.<br>- `contracts/kyroos-protector/src/lib.rs`: K-02 structured `ProtectionRefused` / rollback handling and `get_oracle_guard()` preserved.<br>- `contracts/lab-mocks/src/tests.rs`: All 17 contract host tests preserved. |
| **Web UI, Keeper Deploy & Brand** | `Subho4531/kyroos` `main` (`56dc6ee`) | - Adopted Tailwind v4 + shadcn/ui shell (`AppSidebar`, `TopBar`, `HeroBanner`, `RightRail`, `ContractRegistry`, `apps/web/src/styles.css`, `apps/web/package.json`).<br>- Adopted `deploy/keeper/*`, `docs/DEPLOYMENT.md`, `apps/keeper/src/index.ts` fallbacks, and `logo-concepts/`. |

---

## 3. Merge & Conflict Resolution (`242bc50`)

Merged `subho/main` (`56dc6ee`) into `develop` (`76f3636`) creating merge commit `242bc50` without silently dropping either branch:

- **Auto-merged cleanly:** `.env.example`, `.gitignore`, `apps/keeper/src/index.ts`, `apps/web/package.json`, `pnpm-lock.yaml`, `deploy/keeper/*`, `docs/DEPLOYMENT.md`, `logo-concepts/*`, `apps/web/src/components/ArmShieldCard.tsx` (preserving `buildVaultPreflightSteps` + shadcn `Card`), `apps/web/src/components/CrashLab.tsx`, and contract/SDK files (`develop` versions retained cleanly since `subho/main` did not modify `2c14a38` targets).
- **Manually reconciled (4 conflicted UI files):**
  1. `apps/web/src/App.tsx`: Kept `SidebarProvider` / `AppSidebar` / `TopBar` / `RightRail` + `sonner` toasts while wiring `<TxPreviewModal preview={txPreview} onAfterStep={() => void refreshLive()} />`.
  2. `apps/web/src/components/TxPreviewModal.tsx`: Rendered the `TxStepSpec` multi-step stepper (`1 WALLET POPUP PER CLICK`), live `simFee`, `formatWalletError`, and status/error alerts inside the shadcn `Dialog` / `Collapsible` UI.
  3. `apps/web/src/components/ShieldCommandCenter.tsx`: Restored the **Revoke Rule** button (`handleUninstallShield`) alongside **Pause/Resume Shield**, and kept clamped underwater threshold displays (`0.0% (Triggered)` / `0.0% (In Rescue Zone)`) inside the 3-column KPI grid.
  4. `apps/web/src/components/BlendPositionPanel.tsx`: Retained `buildVaultPreflightSteps`, `estimateFee`, **Recommended (Safe ~1.50 HF)** / **Max (At Most ~1.05 HF)** helper pills, `< 1.05` borrow block guard, **Direct Deposit Blend USDC (Wallet -> Vault)**, and **Withdraw from Personal Vault -> Wallet** styled with the new shadcn `Card` / `Input` / `Button` components.
