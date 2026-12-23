# CONTRACTS.md — Soroban Contract Specifications & Math

## D1 rule and [D2 Testnet release](d2/README.md)

See [the rule guide](D1.md) for the new account parameters and errors 1012, 1212 and 1213. Both contracts enforce the new minimum in reserve-only mode. The legacy sale path remains available when this mode is disabled.

## 1. Crate Inventory (`contracts/`)
- `kyroos-common`: Fixed-point `i128` directed-rounding Blend math (`SCALAR_7`, `SCALAR_12`, `SCALAR_14`, `BPS_DENOM`), SEP-40 trait definitions, Blend V2 `RequestType` (`0..=9`), and shared errors.
- `kyroos-policy`: Implements `stellar_accounts::policies::Policy` (`AccountParams`, `install`, `uninstall`, `enforce`), per-account `PolicyConfig`, cooldown tracking, daily repay window, and 8 atomic enforcement checks.
- `redstone-sep40-adapter`: Read-only SEP-40 `PriceFeedTrait` facade over RedStone Testnet Multi-Feed Adapter (`CBIHT4H...`), scaling `source_decimals` (8) -> `14` and converting `package_timestamp` from ms -> s. Pure getters (zero TTL mutation).
- `dual-oracle-guard`: Calls Reflector `prices(asset, 6)` for trimmed median/TWAP + RedStone SEP-40 `lastprice(asset)`. Enforces `now - ts <= max_age_secs`, `|p_ref - p_red| * 10_000 <= max_dev_bps * min(p_ref, p_red)`, and directional pricing (`min` collateral, `max` liability). Pure getters (anti-TTL-griefing K2 #44452).
- `swap-adapter`: Direct-pair swap coordinator enforcing `token_in != token_out` (`SameToken`), `DualOracleGuard` floor on `min_out`, `router_pair_for` direct-pair resolution, `authorize_as_current_contract` transfer auth for `SoroswapRouterDirect` (`0`), and `SwapAdapterError::Unsupported` (`1303`) for unverified `SoroswapAggregatorV3` (`1`). (`MockAmm` is confined to `lab-mocks` and absent from `swap_adapter.wasm`.)
- **`KyroosProtector` (`protect(smart_account, params)`):** Stateless coordinator reading Blend V2 `get_positions` / `get_reserve` / `get_reserve_list`, calling `DualOracleGuard`, validating `ProtectParams::swap_deadline` (`now <= swap_deadline <= now + 600s`, enforced independently of zero-signer `signature_expiration_ledger`), and executing Stage 1 Reserve-First Repay + Stage 2 Mode B Iterative Withdraw-Swap-Repay via `pool.submit(user, user, user, requests)`.
- `lab-mocks`: Deterministic `MockSep40Oracle`, `MockAmm`, and `MockBlendPool` (supporting Status 0..=3 "On Ice") for unit tests and `lab/`.

## 2. Gate 0 Verified Interfaces
- **OpenZeppelin `Policy` (`stellar-accounts = "=0.8.0"`):**
  `enforce(e: &Env, context: Context, authenticated_signers: Vec<Signer>, context_rule: ContextRule, smart_account: Address)`
- **`WebAuthnSigData` (`stellar-accounts = "=0.8.0"`):** `{ signature: BytesN<64>, authenticator_data: Bytes, client_data: Bytes }`
- **Blend V2 `RequestType` (`blend-contracts-v2/pool/src/pool/actions.rs`):**
  `Supply = 0, Withdraw = 1, SupplyCollateral = 2, WithdrawCollateral = 3, Borrow = 4, Repay = 5, FillUserLiquidationAuction = 6, FillBadDebtAuction = 7, FillInterestAuction = 8, DeleteLiquidationAuction = 9`
- **RedStone Testnet (`CBIHT4H...`):** `read_price_data_for_feed(feed_id: String) -> PriceData { package_timestamp: u64, price: U256, write_timestamp: u64 }` (8 decimals, ms timestamps).

## 3. Storage Tiers & Error Namespaces
- **Instance:** Contract admin, oracle/pool/adapter registry addresses, protocol pause flag.
- **Persistent:** Per-`(smart_account, context_rule_id)` `PolicyState` (explicitly extended on writes to 30+ days).
- **Errors:**
  - `1000..1099`: `KyroosPolicyError` (`1001` NotInstalled, `1002` Paused, `1003` CooldownActive, `1004` DailyCapExceeded, `1005` InvalidConfig, `1006` UnauthorizedDestination, `1007` HealthNotImproved, `1008` AlreadyInstalled, `1009` UnauthorizedCaller, `1010` ExecutionNotActive, `1011` TimelockActive)
  - `1100..1199`: `DualOracleError` (`1101` ReflectorStale, `1102` SecondaryStale, `1103` InsufficientTicks, `1104` InvalidPrice, `1105` OracleDivergence, `1106` NotInitialized)
  - `1200..1299`: `ProtectorError` (`1201` SlippageExceeded, `1202` ThinPoolRefusal, `1203` UnsupportedAsset, `1204` ZeroAction, `1205` HealthyPosition, `1206` HealthNotImproved, `1207` DuplicateActionId, `1208` NotInitialized, `1209` RuleNotBound, `1210` SwapDeadlineExpired, `1211` SwapDeadlineTooFar)
  - `SwapAdapterError`: `3` SameToken, `5` BadRoute, `7` InsufficientOutput, `1301` InvalidAmount, `1302` NotInitialized, `1303` Unsupported, `1304` OracleUnavailable, `1305` OracleFloorViolation

## Acceptance Checklist
- [x] Exact `Policy` trait, `WebAuthnSigData`, `RequestType`, and RedStone ABI locked
- [x] Directed-rounding formulas match `packages/math-vectors/vectors.json`
- [x] Pure oracle getters without persistent TTL mutation
