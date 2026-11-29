# Coding prompt — Rebuild the Oracle Markets market page (`/market/[id]`) to best-in-class, Polymarket-grade UX

Paste everything below the line into Claude Code at the root of the oraclemarkets.app repo.

---

## Goal

Make the market detail page the clearest, fastest place to understand a question and place a trade, especially on a phone opened from an X link. Take **information hierarchy and interaction patterns** from polymarket.com market pages (big "% chance", a chart with time ranges, a sticky trade card with YES/NO price buttons and a "to win" payout, rules up front, activity/holders/comments tabs, related markets, a mobile bottom trade sheet). **Do not copy Polymarket's logo, name, colors, illustrations, copy or any assets.** Keep the Oracle Markets brand and design tokens (`app/src/styles/tokens.css`), and keep the mono "terminal" accent for numbers only.

Before coding, read the current implementation and report differences from what's described below (the live site may have diverged from upstream): `app/src/app/market/[id]/page.tsx`, `components/trade-panel.tsx`, `price-chart.tsx`, `recent-trades.tsx`, `position-card.tsx`, `market-projections.tsx`, `ui/*`, `layout/*`, the hooks they use, and any AI-line, X-wallet, curator or Dusk pieces already added. Reuse existing hooks, SDK math and API routes. Commit per phase; keep type-check, lint and tests green.

## Problems found in the current page (fix all)

1. **Nothing renders without JavaScript.** The server sends only the title and "Loading...". The page is a client component that loads **every** market (`useMarkets()`) and then `find`s this one. Link previews, search engines and slow phones see an empty page.
2. **Prices read like an exchange ticker**: `0.4321` decimals for YES and NO. People think in "43% chance" and "43¢".
3. **The trade box is buried**: order is prices → chart → Pool Value/Expires → Pool Stats (LVR, "value at expiry $0.00") → position → trade panel. LP jargon sits above the main action.
4. **No resolution rules**, source, resolver or AI line on the page, so users can't tell how it settles.
5. **Chart**: hand-rolled SVG capped at 200px, no time ranges, no hover readout, no axis dates.
6. **Trade panel**: no quick-amount chips, no balance shown before typing, "Min output (1%)" and slippage shown to everyone, toggle requires several taps.
7. **Mobile**: fixed `px-[48px]` gutters and a two-column grid that stacks the trade box far below the fold.
8. **Header chrome**: duplicate primary and secondary nav, a status strip that server-renders "TVL $0 · MKTS 00 active", an "OPEN VAULT" CTA and an upstream "Source" link competing with the market.
9. **No social proof**: volume, traders, recent activity and holders are missing or hidden; no share button with a prefilled post.
10. **States**: "Market #id not found" and resolved/expired states are plain text blocks with no next step.

## Phase 1 — Data and rendering

1. Convert `app/src/app/market/[id]/page.tsx` to a **server component** that loads one market by id: Redis cache (`cache:markets` from the keeper) first, falling back to a single `fetchMarket` RPC call. Pass it to client islands (`TradeCard`, `PriceChart`, `ActivityTabs`, `PositionStrip`) that hydrate with React Query using that initial data, then refresh live.
2. Add `GET /api/market/[id]` returning one market (cache-first) plus derived fields: price, 24h change, volume (24h and total), trader count, liquidity, end time, status, linked AI line, rules/metadata. Use it in the client instead of `useMarkets()`.
3. `generateMetadata`: title = question, description = "43% chance · closes Mar 4 · $12.4k volume". Keep the existing per-market OG image (or add one if missing).
4. `loading.tsx` with a layout-matching skeleton (no "Loading..." text); `not-found.tsx` with search and links to trending markets.
5. Remove `usePriceRecorder` from this page if still present (price history is keeper-written).

## Phase 2 — Layout

Desktop (≥1024px): two columns, max width ~1200px. Left ≈ 2/3, right ≈ 1/3 with the trade card **sticky** (`top: header + 16px`). Mobile: single column, 16px gutters, and a **sticky bottom bar** with "Yes 43¢" / "No 58¢" buttons that open the trade card in a bottom sheet (accessible dialog, focus-trapped, swipe/Esc to close). No horizontal scroll at 360px.

Left column, top to bottom:
1. **Header**: category chip, optional market image, the question as the H1, then a meta line: volume · close date ("Closes in 3d 4h" with exact date on hover) · trader count. Icon buttons: share (opens X intent with prefilled "43% chance: <question>" + link), copy link, bookmark (local per-viewer), Solscan.
2. **Headline number**: "43% chance" large, with 24h change (▲ 4.2 pts, colored) and, if linked, "AI 38%" as a smaller chip with a tooltip and attribution link to oraclemarkets.io.
3. **Chart** (Phase 3).
4. **Rules** card, expanded by default and clamped to ~6 lines with "Show more": full question, what counts as YES / NO, deadline (and that trading stops at that time), resolution source, **"Resolved by <short address>"** with Solscan link, market opened date, and an "Edge cases" line if present. Link to the AI forecast if linked.
5. **Your position** strip (only if the viewer holds tokens): shares, avg price, current value, payout if right, P&L, with Sell and Claim shortcuts.
6. **Tabs**: Activity (recent trades: side, shares, price, value, trader short address/X handle, time ago), Top holders (YES and NO side by side), and Comments (only if a comments system exists; otherwise hide the tab, don't stub it).
7. **More markets**: 4–6 related markets from the same category (cards with question, % chance, mini sparkline, volume).
8. Collapsed **"Liquidity & pool"** disclosure at the bottom: pool value, liquidity depth, link to Provide liquidity, and the existing projections (pool value decay, LVR). This is where LP jargon lives now.

Right column: the **Trade card** (Phase 4), then a small "How it pays" note: "Each winning share pays $1.00. Trading stops <date>."

## Phase 3 — Chart

- Use a lightweight charting library (e.g. `lightweight-charts` or `recharts`, pinned version; pick one and justify) instead of the hand-rolled SVG.
- Height 280–320px desktop, 220px mobile. Y axis fixed 0–100% with gridlines at 25/50/75. Line in the YES color with a soft area fill.
- Time ranges: 1H · 6H · 1D · 1W · 1M · ALL (disable ranges with too little data). Hover crosshair shows % and timestamp; on touch, press-and-drag.
- Optional second line for the AI forecast history (dashed, toggleable legend) when linked.
- Markers for resolution and for the viewer's own trades (if cheap to add).
- Empty state when history has < 2 points: "Price history starts with the first trade" with the current price as a flat line.

## Phase 4 — Trade card

- Tabs **Buy | Sell**. Two large outcome buttons: **"Yes 43¢"** and **"No 58¢"** (prices = current price rounded to the nearest ¢; show "<1¢"/">99¢" at extremes). Selected state uses the side color.
- Amount input in dollars with **quick chips**: +$1, +$5, +$10, +$25, Max (Max = wallet balance on Buy, all shares on Sell). Show balance above the input ("Balance $48.20"), with a link to the faucet on devnet or deposit instructions for X wallets.
- Summary, computed with the existing SDK quote math: **Avg price**, **Shares**, **"To win $X.XX"** (= shares × $1, since `claim_winnings` pays 1 USDC per winning share; do not show any pot-split estimate), potential return %, and fee. On Sell: "You'll receive $X.XX".
- Show price impact only when > 1%, with a warning at > 5% and a confirm step at > 20%. Put slippage tolerance (default 1%) in a small settings popover instead of the main view.
- Primary button states: Connect wallet → Enter amount → Insufficient balance → **"Buy Yes · $10"** → pending spinner → success toast with Solscan link and a "Share your trade" button (prefilled X post, side and price only).
- Disabled states with a clear reason: market expired ("Trading closed <date>"), resolved (switch to a **Claim** card showing payout), wind-down for leverage (if Dusk is linked, show its badge but keep spot trading unaffected).
- Keyboard and screen-reader friendly: radiogroup for YES/NO, labeled input, live region for quote updates.

## Phase 5 — States

- **Awaiting resolution**: headline becomes "Trading closed · awaiting resolution", show last price, resolver, expected resolution source and a link to propose/dispute if that flow exists.
- **Resolved**: big outcome banner ("Resolved YES" with date and source link), chart kept, Claim card in the right column (amount claimable, Claim button, already-claimed state), and "More markets" emphasized.
- **Not found / RPC errors**: friendly message, retry button, link to markets. Never show raw program error strings; map known errors (insufficient funds, account not initialized, slippage) to plain sentences.

## Phase 6 — Global chrome on this page

- One responsive header: logo, search (if available), Markets, Leaderboard, X wallet, Docs, and the wallet button. On mobile, a compact header plus a menu sheet. Remove the duplicate secondary nav.
- Move "OPEN VAULT" to the Create menu; label the GitHub link "Engine (pm-AMM)" in the footer or point it to our own repo.
- Status strip: hide it on market pages, or server-render real values from the cache (never "$0 / 00" placeholders).

## Phase 7 — Formatting, design and accessibility

- Shared formatters in `app/src/lib/format.ts` (unit-tested): `pct(0.4321) → "43%"`, `cents(0.4321) → "43¢"`, `usd(12400) → "$12.4k"`, relative and absolute times in the viewer's locale, change in points with sign.
- Typography: keep the brand sans for text, mono only for numbers and addresses; tabular numerals for all figures.
- Colors through tokens with light and dark themes; YES/NO colors must pass WCAG AA for text and never be the only signal (pair with labels/arrows).
- Motion: subtle number transitions on price updates; respect `prefers-reduced-motion`.
- Touch targets ≥ 44px; visible focus rings; all icons have labels.

## Phase 8 — Performance and quality bar

- Server HTML contains the question, % chance, rules and meta line.
- Lighthouse mobile (throttled) on a market page: Performance ≥ 90, Accessibility ≥ 95, Best Practices ≥ 95, SEO ≥ 95. LCP < 2.5s, CLS < 0.05.
- Chart and wallet adapter code load lazily; the first paint doesn't wait for RPC.
- Playwright tests (Chromium is available locally): screenshots at 375px, 768px and 1280px in light and dark for active, awaiting-resolution, resolved and not-found states; a buy flow on devnet with a test wallet (quick chip → quote → submit → success toast); keyboard-only buy flow.

## Acceptance

Compare before/after screenshots of `/market/253901184809389` (an active curated market) at 375px and 1280px, and list each of the 10 problems above with how it was fixed. No Polymarket branding, colors or copy appear anywhere.

## Out of scope

- Any program change, an order book or limit orders (pm-AMM has neither), and new comment infrastructure (only use one if it already exists).
