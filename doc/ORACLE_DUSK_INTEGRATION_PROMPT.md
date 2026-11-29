# Coding prompt — Integrate Omnipair Dusk (v2) into Oracle Markets: leverage, borrowing and LP yield on outcome tokens

Paste everything below the line into Claude Code at the root of the oraclemarkets.app repo (pm-AMM fork with `app/`, `packages/sdk`, `workers/keeper`, `workers/xbot`, `workers/curator`, Redis, Railway). **Devnet only.** Do not deploy anything to mainnet.

---

## What we're building

Omnipair Dusk is a separate, oracle-less Solana program that turns any token pair into one pool with swaps, lending and isolated leverage. Our outcome tokens (each pm-AMM market's YES and NO mints) are classic SPL tokens, which Dusk accepts. For selected long-dated Oracle Markets we create a Dusk market **YES/USDC** (and optionally **NO/USDC**) so users can:

1. **Go leveraged** on an outcome ("2× YES") via Dusk isolated leverage.
2. **Borrow USDC** against YES/NO positions they already hold.
3. **Earn yield** by providing liquidity (srLP) to the Dusk pool.

We do **not** modify, fork or redeploy Dusk. We call Omnipair's deployed program through their SDK. We do not change the pm-AMM program.

## Verified facts (from `github.com/omnipair/dusk` @ `aa196e3`, 2026-11-19; re-verify anything you depend on)

- **Status and license**: README says Dusk is "unaudited, incomplete" and "do not deploy it to mainnet, integrate it in production, or use it with real funds." Program code is **BUSL 1.1** (production use only via grants from Omnipair DAO LLC; change date 2031-06-30). The SDK `@omnipair/dusk-sdk` (v3.0.1) is **MIT**. Use the SDK; never copy program code into this repo.
- **Program IDs**: `Anchor.toml` lists devnet Dusk `9gEvWS1Vqxmd9qr9w5KpEN2PGcn9DN1rE5NptD1ZcqXH`, but `DEVNET_FRONTEND_HANDOFF.md` lists the current devnet deployment as `5EuU8artxWthfER6GTUY52TfL1aRsQH2TH8DsdGCa8cJ` (leverage delegate `3ChYvxNwJfr49PznzYKPmXLFUw5P2vUQZmbqqmyFJCYi`). Mainnet IDs in `Anchor.toml`: Dusk `DuskWhswJYrzABDn8GqQD191X9RobRi5jhgGntXEdnKj`, delegate `DeLegABhDLREbDpwwcsbkHvDS5MwqKPAw1CJKoooUXFQ`. Resolve the devnet ID by fetching the on-chain IDL; make all IDs env-driven.
- **Market creation** (`initialize_market`) is permissionless, charges **0.2 SOL** (`MARKET_CREATION_FEE_LAMPORTS`) to the Futarchy team treasury plus rent, and needs pre-created Token-2022 LP mints (srLP, base hLP, quote hLP) with vanity suffixes `srLP`/`hLP` and zero supply. The SDK's `market-launch.ts` / `market-bootstrap.ts` / `lp-vanity.ts` handle this; use them. Base/quote order is set by the creator and defines price direction; **never sort mints client-side**. Use base = outcome token, quote = our collateral mint.
- **Asset mints**: classic SPL Token mints are accepted (`require_supported_asset_mint`). Our devnet collateral is our own mock USDC (`NEXT_PUBLIC_USDC_MINT`), not Dusk's mock USDC; that's fine.
- **Pricing/risk**: optional oracle policy is creation-only; omitted means native (oracle-less) pricing from reserves and EMA risk books. Exact CPMM or an optional concentrated curve.
- **Operator**: each market has one operator (initially the deployer). Every parameter change needs a ~11-day notice (4,752,000 slots) and execution checks. **The operator cannot pause a market.** `set_market_reduce_only` is signed only by Omnipair's `REDUCE_ONLY_EMERGENCY_AUTHORITY` (`3YL87sTCrHMB6DYKorE9CCN4dL45kZPahoREcMLDY6QV`).
- **Liquidation** uses symmetric-EMA health, permissionless flash/emergency liquidation, and a junior-first loss waterfall that ends with LPs.
- **pm-AMM side**: there is no "mint a YES+NO pair" instruction; outcome tokens come from `swap` (2% fee at the time of writing) or LP residuals. Winning tokens redeem for 1 USDC via `claim_winnings`; losing tokens become worthless at `resolve_market`. Trading on pm-AMM stops at `end_ts`.

## The core risk you must design around

An outcome token **jumps to $1 or $0 at resolution**. Dusk's liquidations follow an EMA of its own pool price, which lags a jump, and nobody at Oracle Markets can pause the Dusk market. After pm-AMM's `end_ts`, the Dusk pool becomes the only venue for the token. So any borrow or leverage still open on the losing side at resolution almost certainly becomes **bad debt**, absorbed by Dusk LPs (including us, as the seeding LP). Every phase below exists to make sure positions are closed well before that.

## Phase 0 — Discovery and approvals (report, then stop)

1. Install `@omnipair/dusk-sdk` from npm; if the published version lags `packages/dusk-sdk` in the repo, report the difference. Pin an exact version.
2. Fetch the devnet IDL for both candidate program IDs; report which is live and matches the SDK.
3. From the SDK, list the functions for: market launch/bootstrap, add/remove liquidity, swap, deposit/withdraw collateral, borrow/repay, open/increase/decrease/close leverage, the `preview_*` instructions, the indexer/event decoding, and `simulation.ts`.
4. Write `scripts/dusk-devnet-smoke.ts`: create a Dusk market for one **existing devnet OM market's YES mint vs our mock USDC**, bootstrap at the pm-AMM price, add a small two-sided seed, swap, open a 2× leverage position, close it, borrow against YES and repay. Log signatures. Do not proceed if any step fails.
5. Write `scripts/dusk-resolution-jump-sim.ts` using the SDK simulation (or a local validator): with positions open on the losing side, set the outcome token's value to 0 and measure bad debt and LP loss versus position size, leverage and pool depth. Produce a table.

Report all of this and stop. A human must also confirm two things before Phase 1: (a) Omnipair is OK with this integration on devnet (and, later, has issued a production-use grant), and (b) whether Omnipair will act on reduce-only requests for expiring outcome-token markets.

## Phase 1 — Config and shared client

- `packages/dusk-client` (or `workers/shared/dusk`): typed wrapper over the SDK with env `DUSK_ENABLED` (default false), `DUSK_PROGRAM_ID`, `DUSK_DELEGATE_PROGRAM_ID`, `DUSK_CLUSTER` (refuse `mainnet-beta` unless `DUSK_ALLOW_MAINNET=true`).
- Redis model: `dusk:link:<omMarketPubkey>:<yes|no>` → `{ duskMarket, srlpMint, baseHlpMint, quoteHlpMint, createdAt, status }` where status ∈ `active | winding_down | closed`.
- Index Dusk events for linked markets (via SDK `indexer.ts`/event decoding) into Redis: positions by owner, health, liquidations.

## Phase 2 — Launching a Dusk market for an OM market (admin action)

Admin page tab "Leverage": list eligible OM markets with an "Enable leverage" button. Eligibility (env-configurable):
- `end_ts` at least `DUSK_MIN_DAYS_TO_EXPIRY` (default 45) days away.
- Current price between 15% and 85%.
- pm-AMM pool liquidity at least `DUSK_MIN_PM_LIQUIDITY_USDC` (default 1000).
- Not a group leg or bet vault in its commit phase.

Launch steps:
1. Create the Dusk market (base = outcome mint, quote = collateral mint), **exact CPMM**, native pricing (no oracle policy), bootstrap price = current pm-AMM price, conservative borrow limits, junior share default. Record params in the link record.
2. Operator = our Squads multisig vault address (`DUSK_OPERATOR`), not a hot key. The launching key pays the 0.2 SOL fee and rent.
3. Seed liquidity from a treasury wallet (`DUSK_SEED_USDC`, default 200): acquire the outcome-token half via pm-AMM `swap` (accept the fee) and add two-sided liquidity. Respect a global cap `DUSK_MAX_TOTAL_SEED_USDC`.
4. Write the link record; show a "Leverage available" badge on the OM market page.

## Phase 3 — Price alignment keeper

Dusk's risk books depend on its pool price tracking the real outcome price. In `workers/keeper`, add a job (every 2 min for active links) that compares the Dusk YES/USDC price to the pm-AMM YES price and, when the gap exceeds both venues' fees plus `DUSK_ARB_BAND_BPS` (default 150), trades the cheaper venue into the dearer one with a per-trade cap and a daily budget. Use previews (`preview_swap` and pm-AMM quote math) and slippage limits; never trade within `DUSK_WINDDOWN_DAYS` of `end_ts` on the opening side. Log P&L.

## Phase 4 — Expiry wind-down (the most important phase)

For each linked market, driven by `end_ts`:
- **T − `DUSK_WINDDOWN_DAYS` (default 14)**: status `winding_down`. The app, SDK wrappers and bot refuse new `open_leverage`, `increase_leverage`, `borrow` and collateral deposits (closing, repaying and withdrawing stay available). Market page shows a "closing only" banner with the deadline. Note in docs that this is an **app-level** block: users calling Dusk directly can still open positions.
- **T − 7 days**: the keeper closes every **custodial** (X-bot wallet) Dusk position via `close_leverage` / `repay` + `withdraw_collateral`, with slippage limits; failures alert an admin.
- **T − 3 days**: treasury removes its srLP and stops the arb job. If Omnipair agreed in Phase 0, send them the reduce-only request (manual runbook, not automated).
- **After resolution**: status `closed`; show final state; liquidator bots (ours, Phase 6) handle anything left.

Also add, in `docs/DUSK_RISK.md`, the Phase 0 jump-simulation table and the maximum expected treasury loss per linked market.

## Phase 5 — Web UI (behind `DUSK_ENABLED`)

On linked OM markets, a "Leverage" panel with three tabs, all quotes from Dusk `preview_*` instructions:
- **Leverage**: side, margin, leverage (max `DUSK_MAX_LEVERAGE`, default 2×), showing entry, liquidation price, fees, interest rate, and "this position must be closed before <winddown date>".
- **Borrow**: deposit YES/NO as collateral, borrow USDC, health bar, liquidation price.
- **Earn**: add/remove srLP, current APR from fees and interest, and a plain-language risk note that LPs absorb bad debt.
- A positions page listing Dusk positions with health and one-click close.
- A risk disclosure modal on first use (experimental, unaudited third-party protocol; positions can be liquidated; outcome tokens jump at resolution).

## Phase 6 — Liquidation and monitoring

- Keeper job: watch health of all positions in linked markets (via `preview_liquidation_health`) and run permissionless flash liquidation where profitable, as a backstop (budget-capped).
- Alerts (logs + admin page) when a market's utilization > 70%, an arb gap persists > 30 min, or any position is open inside the wind-down window.

## Phase 7 — X bot commands (off by default: `XBOT_DUSK_ENABLED=false`)

`long YES 2x $10`, `close`, `health`. Strict parsing like other money commands; max 2× and $25 margin per position, $100/day per user; rejected during wind-down; reply includes liquidation price and the wind-down date. These are custodial positions, so Phase 4's forced close applies.

## Phase 8 — Referral revenue (only after listing)

Dusk lets Futarchy-listed referral partners earn a share of protocol interest revenue. Add a docs note on applying. Once listed, use the SDK's referral builders on borrow/leverage opens so the partner and accrual accounts are included, and add a `claim_referral_interest` job.

## Tests and acceptance

- Unit: eligibility rules, wind-down state machine (time-travel tests for each threshold), arb band math, leverage caps.
- Devnet integration: Phase 0 smoke script passes; a linked market goes through launch → arb → wind-down → forced close of a custodial position with zero positions left at `end_ts − 7d`.
- The resolution-jump table exists and the configured caps keep simulated treasury loss below `DUSK_MAX_TOTAL_SEED_USDC`.

## Out of scope

- Any mainnet deployment or real funds (requires Omnipair's production-use grant, a Dusk audit, our own audit, and legal review).
- Forking, vendoring or modifying Dusk program code.
- Changing the pm-AMM program.
- Concentrated curves, hLP vaults and oracle policies (revisit after devnet results).
