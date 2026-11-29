# Dusk risk and wind-down runbook (devnet)

Companion to [`DUSK_PHASE0_REPORT.md`](DUSK_PHASE0_REPORT.md) and the spec
[`ORACLE_DUSK_INTEGRATION_PROMPT.md`](ORACLE_DUSK_INTEGRATION_PROMPT.md). Code:
[`packages/dusk-client`](../packages/dusk-client) (`winddown.ts`, `winddown-run.ts`, `arb.ts`).

## The risk

An outcome token jumps to $1 or $0 when its Oracle Markets market resolves. The Dusk pool has no
oracle; its liquidations follow an EMA of its own price, which lags the jump, and **nobody at Oracle
Markets can pause a Dusk market** (only Omnipair's reduce-only authority `3YL87sTC…` can). After the
pm-AMM market's `end_ts`, the Dusk pool is the only venue for the token.

## Resolution-jump model

From `pnpm --filter @oracle-markets/dusk-client jump-sim` (a model calibrated with devnet parameters,
not an on-chain run; assumptions in the Phase 0 report). Treasury = sole LP with a 200 USDC seed;
P&L in USDC vs the seed, negative = loss. Losses scale linearly with the seed.

| outcome          | p0  | leverage | util | still LP at resolution | bad debt | LP withdrew first, positions still open | wound down (positions closed, LP withdrawn) | plain holder of the same tokens |
| ---------------- | --- | -------- | ---- | ---------------------- | -------- | --------------------------------------- | ------------------------------------------- | ------------------------------- |
| NO wins (YES→0)  | 0.3 | 2×       | 0%   | -199.82 ( -99.9%)      | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | -100.00                         |
| NO wins (YES→0)  | 0.3 | 2×       | 10%  | -200.00 (-100.0%)      | 10.00    | -19.92 ( -10.0%)                        | 0.08                                        | -100.00                         |
| NO wins (YES→0)  | 0.3 | 2×       | 30%  | -200.00 (-100.0%)      | 30.00    | -59.82 ( -29.9%)                        | 0.18                                        | -100.00                         |
| NO wins (YES→0)  | 0.3 | 2×       | 60%  | -200.00 (-100.0%)      | 60.00    | -119.72 ( -59.9%)                       | -5.25                                       | -100.00                         |
| NO wins (YES→0)  | 0.5 | 2×       | 0%   | -199.86 ( -99.9%)      | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | -100.00                         |
| NO wins (YES→0)  | 0.5 | 2×       | 10%  | -200.00 (-100.0%)      | 10.00    | -19.92 ( -10.0%)                        | 0.08                                        | -100.00                         |
| NO wins (YES→0)  | 0.5 | 2×       | 30%  | -200.00 (-100.0%)      | 30.00    | -59.82 ( -29.9%)                        | 0.18                                        | -100.00                         |
| NO wins (YES→0)  | 0.5 | 2×       | 60%  | -200.00 (-100.0%)      | 60.00    | -119.72 ( -59.9%)                       | -5.25                                       | -100.00                         |
| NO wins (YES→0)  | 0.7 | 2×       | 0%   | -199.88 ( -99.9%)      | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | -100.00                         |
| NO wins (YES→0)  | 0.7 | 2×       | 10%  | -200.00 (-100.0%)      | 10.00    | -19.92 ( -10.0%)                        | 0.08                                        | -100.00                         |
| NO wins (YES→0)  | 0.7 | 2×       | 30%  | -200.00 (-100.0%)      | 30.00    | -59.82 ( -29.9%)                        | 0.18                                        | -100.00                         |
| NO wins (YES→0)  | 0.7 | 2×       | 60%  | -200.00 (-100.0%)      | 60.00    | -119.72 ( -59.9%)                       | -5.25                                       | -100.00                         |
| YES wins (YES→1) | 0.3 | 2×       | 0%   | 165.15 ( 82.6%)        | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | 233.33                          |
| YES wins (YES→1) | 0.3 | 2×       | 10%  | 151.05 ( 75.5%)        | 14.24    | 9.17 ( 4.6%)                            | 0.08                                        | 233.33                          |
| YES wins (YES→1) | 0.3 | 2×       | 30%  | 118.57 ( 59.3%)        | 46.91    | 23.27 ( 11.6%)                          | 0.18                                        | 233.33                          |
| YES wins (YES→1) | 0.3 | 2×       | 60%  | 70.86 ( 35.4%)         | 102.47   | 37.81 ( 18.9%)                          | -5.25                                       | 233.33                          |
| YES wins (YES→1) | 0.5 | 2×       | 0%   | 82.84 ( 41.4%)         | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | 100.00                          |
| YES wins (YES→1) | 0.5 | 2×       | 10%  | 82.04 ( 41.0%)         | 0.91     | 9.17 ( 4.6%)                            | 0.08                                        | 100.00                          |
| YES wins (YES→1) | 0.5 | 2×       | 30%  | 76.19 ( 38.1%)         | 6.91     | 23.27 ( 11.6%)                          | 0.18                                        | 100.00                          |
| YES wins (YES→1) | 0.5 | 2×       | 60%  | 60.77 ( 30.4%)         | 22.47    | 37.81 ( 18.9%)                          | -5.25                                       | 100.00                          |
| YES wins (YES→1) | 0.7 | 2×       | 0%   | 39.05 ( 19.5%)         | 0.00     | 0.00 ( 0.0%)                            | 0.00                                        | 42.86                           |
| YES wins (YES→1) | 0.7 | 2×       | 10%  | 39.14 ( 19.6%)         | 0.00     | 4.36 ( 2.2%)                            | 0.08                                        | 42.86                           |
| YES wins (YES→1) | 0.7 | 2×       | 30%  | 39.26 ( 19.6%)         | 0.00     | 13.04 ( 6.5%)                           | 0.18                                        | 42.86                           |
| YES wins (YES→1) | 0.7 | 2×       | 60%  | 39.38 ( 19.7%)         | 0.00     | 25.99 ( 13.0%)                          | -5.25                                       | 42.86                           |
| NO wins (YES→0)  | 0.5 | 1.5×     | 30%  | -200.00 (-100.0%)      | 30.00    | -59.79 ( -29.9%)                        | 0.21                                        | -100.00                         |
| YES wins (YES→1) | 0.5 | 1.5×     | 30%  | 83.14 ( 41.6%)         | 0.00     | 30.21 ( 15.1%)                          | 0.21                                        | 100.00                          |
| NO wins (YES→0)  | 0.5 | 3×       | 30%  | -200.00 (-100.0%)      | 30.00    | -59.84 ( -29.9%)                        | 0.16                                        | -100.00                         |
| YES wins (YES→1) | 0.5 | 3×       | 30%  | 61.16 ( 30.6%)         | 21.91    | 8.25 ( 4.1%)                            | 0.16                                        | 100.00                          |

**Reading it**

- Still in the pool when NO wins → the LP loses **≈ 100% of its seed**, with or without leverage.
- Withdrawing while positions are open is not enough: lent-out USDC can't be withdrawn and goes bad.
- Wound down in time (positions closed at T − 7, liquidity out at T − 3) → **≈ 0** (≤ 2.6% at 60% utilization).

## Maximum expected treasury loss

|                              | per linked market                                                                                                 | across all linked markets                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Wind-down fails, NO resolves | the full seed: `DUSK_SEED_USDC` (default 200 USDC)                                                                | `DUSK_MAX_TOTAL_SEED_USDC` (default 1,000 USDC)             |
| Wind-down completes          | ≈ 0 – 2.6% of the seed (≤ ~5 USDC at 200)                                                                         | ≤ ~26 USDC at the cap                                       |
| Arbitrage (Phase 3)          | a failed second leg leaves ≤ one trade of outcome tokens (`DUSK_ARB_MAX_TRADE_USDC`, 25), sold the next pass      | daily turnover capped at `DUSK_ARB_DAILY_BUDGET_USDC` (100) |
| Launch purchase              | the outcome half is bought on pm-AMM (1% fee + ≤ `DUSK_MAX_PM_IMPACT_BPS` 3% impact) and sold back at the LP exit |                                                             |

The treasury is the curator wallet; the operator key (`DUSK_OPERATOR_KEYPAIR`) holds the srLP because
Dusk only accepts the first deposit from the market's creator.

## Wind-down schedule (keeper, every pass)

| When                            | Link status    | What happens                                                                                                                                                                                                                                                                                   |
| ------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T − `DUSK_WINDDOWN_DAYS` (14)   | `winding_down` | Our app, client and bot refuse `open_leverage`, `increase_leverage`, `borrow`, collateral deposits and `add_liquidity` (`assertDuskActionAllowed`). Closing, repaying and withdrawing stay open. Arbitrage stops. Market page shows a "closing only" banner with the dates.                    |
| T − `DUSK_FORCE_CLOSE_DAYS` (7) | `winding_down` | Custodial (X-wallet) positions are queued in `dusk:force-close` for the xbot, which holds the custody key and closes them with slippage limits (executor ships with the X commands, Phase 7; until then no custodial Dusk positions can exist). Any other open position raises an admin alert. |
| T − `DUSK_LP_EXIT_DAYS` (3)     | `winding_down` | The operator removes all srLP (min outs = 99% of a simulation), sweeps the tokens to the treasury, and the treasury sells the outcome tokens on pm-AMM (99% of a simulated swap). Retried every pass until done; failures alert. Verified on devnet (test market `CXTu5ao3…`).                 |
| Resolved                        | `closed`       | Final state recorded (`dusk:final:<market>`); an error alert if positions were still open. Liquidator bots (Phase 6) handle the rest.                                                                                                                                                          |

**The opening block is app-level.** Anyone calling the Dusk program directly can still open positions
in a winding-down market. Only Omnipair can stop that (reduce-only).

## Reduce-only request (manual)

Pending Omnipair's answer on whether they will act on these. If they agree, at T − 3 for each linked market:

1. In /admin → Leverage, check the alerts: positions open, LP exit done.
2. Send Omnipair (security@omnipair.fi or the agreed channel) the Dusk market address, its operator
   (`7XZvyAC5…`), the OM market and its `end_ts`, and ask for `set_market_reduce_only` before `end_ts`.
3. Record the request and their confirmation in the market's admin notes.

## Where to look

- `/admin` → Leverage: eligibility, launches, **Dusk alerts** (`dusk:alerts`).
- Redis: `dusk:winddown:<om>:<side>` (stage + dates), `dusk:exit:<om>:<side>` (LP exit steps),
  `dusk:force-close` (custodial queue), `dusk:arb:*` (arbitrage P&L, log, inventory).
