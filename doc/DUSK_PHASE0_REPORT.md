# Omnipair Dusk — Phase 0 report (devnet discovery)

Spec: [`ORACLE_DUSK_INTEGRATION_PROMPT.md`](ORACLE_DUSK_INTEGRATION_PROMPT.md). Date: 2026-11-29.
**Status: Phase 0 complete. Stopped before Phase 1, pending the two approvals at the end.**

Code: [`packages/dusk-client`](../packages/dusk-client) (scripts + model; Phase 1 builds on it).

## 1. SDK and versions

|                 |                                                                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Latest on npm   | `@omnipair/dusk-sdk@3.0.1` (MIT), identical to `packages/dusk-sdk` in the repo at `aa196e3` (source diff: none)                                                                                                                                                   |
| **Pinned here** | **`2.24.1-next.20261114`** (exact) — the only published version whose IDLs match the **live devnet** programs (both Dusk and the leverage delegate: identical instructions and types)                                                                             |
| Why not 3.0.1   | Against devnet, 3.0.1 differs on 13 Dusk instructions (incl. `initialize_market`, `close_leverage`, `repay`) and 3 delegate instructions; devnet has 3 instructions 3.0.1 dropped. Devnet runs an older build (the "layout-16" devnet line, mid-Nov), not `main`. |
| Peer            | `@coral-xyz/anchor@0.32.1` (the SDK's own Anchor), alongside our `@anchor-lang/core` for pm-AMM                                                                                                                                                                   |

When Omnipair redeploys devnet from `main`, re-run the IDL comparison and move to 3.x.

## 2. Program IDs (devnet)

| Program                             | Address                                        | State                                           |
| ----------------------------------- | ---------------------------------------------- | ----------------------------------------------- |
| Dusk (`Anchor.toml` devnet)         | `9gEvWS1Vqxmd9qr9w5KpEN2PGcn9DN1rE5NptD1ZcqXH` | **live**, slot 521,965,404, authority `FJWRK3…` |
| Leverage delegate (`Anchor.toml`)   | `5yeZJw1bNer5jq4GVNa7ifsgnM7ivxXQLCK6ro8EJ3Ue` | **live**                                        |
| Dusk (`DEVNET_FRONTEND_HANDOFF.md`) | `5EuU8artxWthfER6GTUY52TfL1aRsQH2TH8DsdGCa8cJ` | **closed**                                      |
| Delegate (handoff / our spec)       | `3ChYvxNwJfr49PznzYKPmXLFUw5P2vUQZmbqqmyFJCYi` | **closed**                                      |

The handoff doc is stale. The SDK defaults every ID and PDA helper to **mainnet** unless
`DUSK_PROGRAM_ID` is set **before the SDK loads**; `scripts/dusk-env.ts` does that and refuses
the mainnet ID unless `DUSK_ALLOW_MAINNET=true`.

## 3. SDK functions we'll use

- **Launch**: `deriveMarketParamsHash`, `deriveMarketAddress`, `createHookedLpMintInstructions` (or `…WithSeedInstructions` + `grindMarketLpMintSeeds` for vanity `srLP`/`hLP` addresses — **not required on devnet**), `lpMintRent`, `marketLpTokenNaming`, `defaultMarketLaunchConfig`, `write.initializeMarketInstruction`, `marketCreationLookupTablePlan`, `marketCreationV0Transaction`; treasury from `get.futarchyAuthority()`.
- **Liquidity**: `write.addLiquidityInstruction`, `write.removeLiquidityInstruction`; `get.previewAddLiquidity`.
- **Swap**: `write.buildSwapInstruction`; `get.previewSwap`.
- **Lending**: `write.depositCollateralInstruction`, `write.buildBorrowInstruction`, `write.repayInstruction`, `write.withdrawCollateralInstruction`, `write.withdrawAllCollateralInstruction`; `get.previewBorrowCapacity`, `get.previewBorrowPosition`, `get.previewBorrowPositionCapacity`.
- **Leverage**: `write.buildOpenLeverageInstruction`, `increaseLeverageInstruction`, `decreaseLeverageInstruction`, `addLeverageMarginInstruction`, `repayLeverageInstruction`, `closeLeverageInstruction`, `withdrawRepaidLeverageInstruction`; `previewLeverageAction`; `get.leveragePosition`, `getStoredLeverageMargins`.
- **Liquidation**: `dusk.liquidations.previewHealth / preview / previewAmm / previewEmergency / buildFlash / buildEmergency`, `flashLiquidationV0Transaction`.
- **Events/indexing**: the SDK's `indexer` is an HTTP client for Omnipair's hosted API (`api.indexer.omnipair.fi`); for our own Redis index we'd decode program logs with Anchor's event parser and the pinned IDL (typed events are exported).
- **Simulation**: `simulation.ts` is RPC transaction simulation (used by every `preview*`), not an economic simulator.
- **Referral** (Phase 8): `configureReferralPartnerInstruction`, `initializeReferralAccrualInstruction`, `claimReferralInterestInstruction`.

## 4. Devnet smoke test — passed

`pnpm --filter @oracle-markets/dusk-client smoke` (dedicated test wallet `DjPkkcQb…`, funded with
1.2 SOL + 30 mock USDC from `phantom_key3`). Pair: YES of OM market 41595089189304 "Will BTC close
above $120k on Dec 31, 2026?" vs our mock USDC. Final full run, all 13 steps:

| Step             | Result                                                                                            | Signature                |
| ---------------- | ------------------------------------------------------------------------------------------------- | ------------------------ |
| Dusk market      | `Gm9tBxJfTwFit5dHFyqY26tFTFQUMy7x2axitP8pbQyF`, exact CPMM, native pricing, bootstrap 0.441111375 | `3EaCh8Zr…`              |
| Seed             | 8 YES + 3.5289 USDC                                                                               | `2xtWLYtn…`              |
| Swap             | 1 YES → 0.3911 USDC (min = preview − 2%)                                                          | `5HV6YTJH…`              |
| 2× long YES      | refused at 1 USDC margin; opened at 0.5 USDC margin → 2.1694 YES collateral, 0.5 USDC debt        | `5uWeGVZ1…`              |
| Close leverage   | paid out 0.4947 USDC, position account closed                                                     | `W8oNSuub…`              |
| Borrow           | 4 YES collateral → 0.157 USDC (capacity 0.628, liquidation CF 8,500 bps)                          | `3pJ16xtk…`              |
| Repay + withdraw | debt 0, all collateral back                                                                       | `5bigUqP3…`, `3Ex4fwUj…` |

Full signatures: `packages/dusk-client/scripts/out/` (git-ignored).

**What we learned**

- **Cost per market**: ≈ 0.3 SOL (0.2 SOL creation fee to the Futarchy treasury + LP-mint/market/lookup-table rent).
- **Bootstrap must be exact**: the first native deposit must reproduce `bootstrapPriceNad` exactly (`InvalidSettlementPrice` otherwise) → derive the price from the integer seed amounts.
- **Leverage margin is in the debt asset** (USDC for a YES long), not the collateral.
- **Depth limits leverage**: in an ~8 USDC pool, a 2× long was accepted with 0.5 USDC margin (debt ≈ 14% of the USDC reserve) and refused at 1 USDC (≈ 28%) — `LeverageInitialMarginTooLow`. Seeds and max position sizes must be set together.
- **Repay amount**: `previewBorrowPosition(...).fixedQuoteDebt` = principal + interest.
- One 1-YES swap moved this tiny pool 21%: the 200 USDC default seed is the minimum that makes sense.

**Side effects to know about**: two extra Dusk test markets exist (`DGtETwBo…` created but never seeded — first attempt hit the bootstrap rule; `3cp7ZeKW…`, seeded with 8 YES). The BTC OM market moved 0.35 → 0.396 because ≈ 16 YES sit in the two seeded Dusk pools (the script sells leftovers back; removing that liquidity would restore it fully).

## 5. Resolution-jump model

`pnpm --filter @oracle-markets/dusk-client jump-sim` → `scripts/out/dusk-jump-table.md`. A **model**
(src/jump-sim.ts, unit-tested), calibrated with devnet parameters — not an on-chain run. Assumptions:
exact CPMM, 30 bps fee; price from virtual reserves (cash + amounts lent), only cash can leave; debt
opened on both sides equal to `util` × the USDC reserve while arbitrage holds the pool at p0; at
resolution arbitrageurs trade the pool to 0 or 1; liquidation recovers at most the collateral's
post-jump value. Treasury = sole LP with a 200 USDC seed (losses scale linearly with the seed).

Treasury P&L vs its seed (selected rows; full table in the output file):

| outcome  | p0  | util | still LP at resolution | bad debt | withdrew first, positions open | wound down | plain holder |
| -------- | --- | ---- | ---------------------- | -------- | ------------------------------ | ---------- | ------------ |
| NO wins  | 0.5 | 0%   | **−199.86 (−99.9%)**   | 0        | 0                              | 0          | −100         |
| NO wins  | 0.5 | 30%  | **−200.00 (−100%)**    | 30.00    | −59.82 (−29.9%)                | +0.18      | −100         |
| NO wins  | 0.5 | 60%  | **−200.00 (−100%)**    | 60.00    | −119.72 (−59.9%)               | −5.25      | −100         |
| YES wins | 0.3 | 30%  | +118.57                | 46.91    | +23.27                         | +0.18      | +233.33      |
| YES wins | 0.3 | 60%  | +70.86                 | 102.47   | +37.81                         | −5.25      | +233.33      |
| YES wins | 0.5 | 30%  | +76.19                 | 6.91     | +23.27                         | +0.18      | +100         |

**Conclusions**

1. **An LP still in the pool when NO wins loses ~100% of its seed**, with or without any borrowing or leverage — arbitrageurs dump the worthless YES for all the USDC. Leverage only changes who takes it.
2. **Withdrawing alone isn't enough**: USDC lent to borrowers can't be withdrawn; it stays in the pool and goes bad (≈ 2 × util of the reserve lost when NO wins).
3. **The wind-down plan works in the model**: close every position, then withdraw → ≈ 0 (≤ 2.6% at 60% util).
4. On a YES win the LP gains vs its seed but gives most of the jump to arbitrageurs, and shorts (YES debt) create bad debt when p0 was low.
5. **Maximum treasury loss per linked market = its full seed** (`DUSK_SEED_USDC`) if wind-down fails before a NO resolution; total exposure = `DUSK_MAX_TOTAL_SEED_USDC`. With wind-down done in time it is a few % at most. This feeds the Phase 4 `docs/DUSK_RISK.md`.

Model caveats: Dusk's exact pricing with debt outstanding, its junior-first loss waterfall and
EMA-based liquidation timing aren't modelled. An on-chain jump test (short-lived OM market →
Dusk market → positions → resolve → dump) would confirm it for ≈ 0.4 SOL if wanted.

## 6. Decisions needed before Phase 1

1. **Omnipair's OK** for this integration on devnet (and, later, a production-use grant under BUSL 1.1 for any mainnet use).
2. **Reduce-only**: will Omnipair act on reduce-only requests for expiring outcome-token markets? Only `3YL87sTC…` can set it; we can't pause a Dusk market ourselves.
3. Tell them their `DEVNET_FRONTEND_HANDOFF.md` lists closed programs, and ask when devnet will match SDK 3.x.
