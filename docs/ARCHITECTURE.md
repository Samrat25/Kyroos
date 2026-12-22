# Kyroos architecture on Stellar Testnet

## Decision and execution

1. **Account owner.** The user’s OpenZeppelin smart account holds reserve tokens and owns the Blend position. A bound rule specifies the allowed policy and action limits. The [scripted account and rule transactions](TESTNET_PROOF.md) used a software passkey. Manual browser signing remains open.
2. **Keeper.** The [keeper](../apps/keeper/src/index.ts) reads the market snapshot, evaluates the owner’s rule and simulates a call before submission. The default is dry run. The [market-only regressions](../apps/keeper/test/marketOnly.test.ts) reject simulation switches and alternate execution targets. Local SQLite and HTTP events support monitoring. Auction handling is limited to skipping and logging.
3. **Prices.** The [guard](../contracts/dual-oracle-guard/src/lib.rs) accepts the pinned XLM SAC and Blend USDC. It queries Reflector External and a [RedStone adapter](../contracts/redstone-sep40-adapter/src/lib.rs) over the specified MultiFeed contract. The adapter converts eight-decimal prices and millisecond package times to fourteen decimals and seconds. The SDK does not supply a peg, a pool-price substitute or a cached last-good price for execution.
4. **Authorization.** Policy checks bind the account, rule, destinations, caps, cooldown and active subcalls. The protector checks the swap deadline and duplicate actions. See [security regression inventory](SECURITY.md). The [release pins](../contracts/common/src/market.rs) derive the adapter, guard, swap, policy and protector from the Testnet publisher and distinct slots 71–75. This resolves mutual references before construction. Switching a web configuration cannot rewire the deployed guard.
5. **Settlement.** Stage 1 uses Blend repayment from the reserve. [Live proof](TESTNET_PROOF.md) covers this path. Stage 2 is **simulated**. Tests exercise withdrawing collateral, swapping through the Soroswap direct pair and repaying subject to an oracle minimum. Status 3 operation is a design goal tested only in fixtures. See [scenarios C and G](../lab/src/scenarios.ts).

## Price acceptance

Each feed must supply six observations. The guard scales to 14 decimals, sorts, discards two observations at each end and averages the middle two. This is a trimmed mean despite historical TWAP naming. The release permits up to 300 basis points between trimmed prices and independently compares latest spots within 600 basis points. The maximum age is 21,600 seconds on Testnet. Old, missing, future-dated, nonpositive, insufficient or divergent inputs halt validation. A six-hour acceptance window does not imply real-time updates. See [observations and candidate feeds](ORACLE_DEBUG.md).

## Simulation boundary

The [SDK market entry point](../packages/sdk/src/index.ts) excludes the lab entry point. The web oracle table reads only the guard and its two sources. Crash Lab operates on local scenarios. Historical controlled deployments have different IDs and their writer scripts are retired. The shared pool makes its own decisions using its own mock oracle. Only diagnostics compare that price with the guard. See [the audit](NO_MOCK_AUDIT.md).

## Design decisions

| Decision | Reason and verification |
| --- | --- |
| ADR-001 · Owner authorization | Bound smart-account rules restrict delegation. See the [authorization regressions](SECURITY.md). |
| ADR-002 · Reserve first | A [USDC repayment](TESTNET_PROOF.md) was possible without a collateral sale. |
| ADR-003 · Two required prices | [Failed candidate checks](ORACLE_DEBUG.md) give no basis to relax both-source validation. |
| ADR-004 · Direct pair | [Swap tests](SECURITY.md) check the oracle floor and reject unsupported aggregator routing. |
| ADR-005 · Local state | [Keeper tests](../apps/keeper/test/keeper.test.ts) exercise local state and reservations. RPC receipt availability still depends on retention. |
