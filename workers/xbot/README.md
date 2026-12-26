# xbot: the Oracle Markets mention bot

A Railway worker that answers people who **@mention the bot account** on X
with market links. Those links unfurl as share cards and, for wallets with
Blinks enabled, as YES/NO buttons. The bot **never trades**, holds no wallet,
and never creates markets.

## Commands

Commands are parsed by fixed rules first (Claude helps only when they fall
short; see _Claude assist_ below). Typos and synonyms work
(`odd`, `price`, `chance` → odds; `market`, `top`, `hot` → markets; `suggest`,
`idea` → propose), and so do **plain questions**:

- "sol price today" → the best-matching **live** market (closed-but-unresolved markets are skipped)
- "will btc reach 100k by december" with no matching market → saved as a proposal ("Noted…")
- "will sol flip btc in volume" (no date, no market) → a hint on how to `propose`
- small talk ("gm", "thanks", "love this") → no reply

Odds replies for tradable markets end with **one-tap buy links**
(`/market/<id>?buy=yes&amount=5` and `…?buy=no…`). They open the market with
the trade panel pre-filled. On a phone without a wallet in the browser, the
page offers "Open in Phantom / Solflare", which reopens it inside the wallet
app, already connected. The user still reviews and signs. Live markets are
always preferred over resolved ones.

| Post                                                                            | Reply                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@bot odds <market id or words>`                                                | Question, `YES 34¢ · NO 66¢ · closes in 3d`, and the market link. Groups show the top 3 outcomes. No match gets a link to the market list.                                                                                                                                                    |
| `@bot markets` / `@bot trending`                                                | Top 3 live featured markets with YES prices, plus one link to `/markets?ref=x`                                                                                                                                                                                                                |
| `@bot propose <question> by <date>`                                             | "Noted — if we list it, we'll tag you." The proposal is stored and shown in `/admin` → **Proposals from X**. Listing it is your decision.                                                                                                                                                     |
| `@bot bet? by <date>` (as a reply to a take) or `@bot bet <question> by <date>` | Opens a **Bet Vault** on the take: 1h to stake YES/NO (or choose: `… in 30m`, `… in 1d`; 15m–7d) (the pot sets the odds), then the bot launches a market anyone can trade until the deadline. You resolve it in `/admin`. Winners split the pot; unfilled or unresolved bets refund everyone. |

"Trending" is ranked by pool depth, because the keeper doesn't track 24h volume yet.

## Guardrails

- Replies **only** to posts that mention the bot (the mentions timeline), never
  to its own posts or retweets, at most once per post (deduplicated by post id).
- One reply per person per 10 minutes, and at most `XBOT_DAILY_REPLY_CAP` replies a day (default 100).
- **`XBOT_DRY_RUN=true` by default**: it logs `DRY RUN — would reply` with the
  exact text and sends nothing.
- On its first run it starts from the newest mention instead of answering the backlog.
- Daily API usage (posts read, posts sent, posts with a URL) is logged, with a USD
  estimate if you set `XBOT_COST_*` from your X plan's pricing.
- Rate limits: on HTTP 429 it waits until X's reset time.

### X's rules (checked 2026-10-01)

X's automation rules allow an automated account to reply when the post's author
mentions it, one reply per interaction. Bot accounts should carry X's
**Automated** label (Settings → Your account → Account information →
Automation). AI-generated reply bots need prior written approval from X; this bot
is rule-based. Re-check the current rules before setting `XBOT_DRY_RUN=false`:
<https://help.x.com/en/rules-and-policies/x-automation>.

## Setup

There are two ways to connect the bot account. **Option A is simpler.**

### Option A: OAuth 1.0a keys (no browser step)

The bot posts as the account that **owns the developer app**.

1. In the developer portal, open your app and set _User authentication settings_ → permissions to **Read and write**.
2. Under **Keys and tokens**, copy the **API Key and Secret**, then
   **generate the Access Token and Secret**. Generate them _after_ step 1, because
   tokens keep the permissions they were created with.
3. Check them locally. This only reads, nothing is posted:
   ```bash
   cd workers/xbot
   X_API_KEY=… X_API_SECRET=… X_ACCESS_TOKEN=… X_ACCESS_SECRET=… npx tsx src/check.ts
   ```
4. Put the same four values on the Railway `xbot` service, keeping
   `XBOT_DRY_RUN=true`. `X_BOT_USER_ID` is optional; it's looked up automatically.

### Option B: OAuth 2.0 (any account)

1. **X app settings** (developer portal → your app → _User authentication
   settings_): permissions **Read and write**, type **Web App, Automated App or
   Bot**, callback URI `http://127.0.0.1:3333/callback`, and website
   `https://oraclemarkets.app`.
2. **Authorize the bot account.** Log into **@oraclexbot** on x.com, then run on your machine:
   ```bash
   X_CLIENT_ID=… X_CLIENT_SECRET=… pnpm --filter @oracle-markets/xbot auth
   ```
   Open the printed link and approve. The terminal prints `X_BOT_USER_ID` and
   `X_REFRESH_TOKEN`. If the browser then says `127.0.0.1` can't be reached
   (common when the terminal is on another machine, e.g. VS Code Remote), copy
   the full URL from the address bar, paste it into the terminal and press Enter.
   Do it quickly: the code expires in about 30 seconds.
3. **Railway `xbot` service variables** (template:
   [`railway/.env.xbot.example`](../../railway/.env.xbot.example)): `REDIS_URL`,
   `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_BOT_USER_ID`, `X_REFRESH_TOKEN`, and keep
   `XBOT_DRY_RUN=true`.
4. Watch the logs while people mention the bot. When the `DRY RUN — would
reply` lines look right, set `XBOT_DRY_RUN=false`.

The refresh token **rotates** on every use. The bot saves each new one to Redis
(`xbot:refresh_token`) before using it, so the Railway variable only matters on
the first run. If Redis is wiped or the token is revoked, run step 2 again.

## Local testing

```bash
pnpm --filter @oracle-markets/xbot test        # parser + reply formatting
pnpm run build:xbot
REDIS_URL=redis://localhost:6379 XBOT_FIXTURE=workers/xbot/fixtures/mentions.sample.json \
  node workers/xbot/dist/index.js              # scripted mentions; forced dry run; no X calls
```

Replies read the keeper's Redis snapshot (`cache:markets`, `cache:groups`), so
run the keeper against the same Redis.

## Bets from X (`bet?`)

Someone posts a take; someone else replies "@bot bet? by Oct 20" (optionally
"… in 30m" / "… in 1d" to choose how long staking stays open; default
`XBOT_BET_STAKE_HOURS`, 1h). The bot:

1. Opens a Bet Vault on the take (question = the post's text, clipped to 64
   bytes on-chain; the full text and a link to the post are stored as
   `bets:meta:<id>` for the `/bet/<id>` page). It's one bet per take: a second
   `bet?` gets the existing links.
2. Replies once, only to the person who tagged it, with stake links
   (`/bet/<id>?buy=yes&amount=10`). It never tags the rest of the thread.
3. Launches the market when staking closes (`advanceBets`, every poll). Launch
   requires stakes on both sides, odds between 1% and 99%, and the minimum total;
   otherwise stakers refund 1:1 on the bet page.
4. After the deadline, **you** resolve in `/admin` → _Bets to resolve_. The bot
   (or anyone) settles, and winners claim on the bet page. If you never resolve,
   anyone can void it after 7 days and everyone is refunded.

Add a category hashtag to file the bet (`#crypto`, `#sports`, `#politics`,
`#geopolitics`, `#economics`, `#finance`, `#business`, `#technology`, `#science`,
`#climate`, `#weather`, `#culture`, `#other`), either in the `bet?`
reply or in the take itself; the reply's tag wins. The launched market inherits
it on the site.

Deadlines must be 1 hour to 30 days after staking closes (the program's limit).
The bot wallet (`XBOT_WALLET`) can open and launch bets but can never resolve
them; only `XBOT_BET_RESOLVER` can. Limits: `XBOT_BETS_PER_DAY`,
`XBOT_BETS_PER_USER_PER_DAY`, and a SOL floor (`XBOT_MIN_SOL`). Bets are off
unless both `XBOT_WALLET` and `XBOT_BET_RESOLVER` are set. **Devnet only**: on
mainnet this is peer-to-peer wagering with real money, so get legal advice first.

End-to-end test (devnet, about 8 minutes): `scripts/e2e-bets.ts` (see its header).

## Claude assist (optional)

Set `ANTHROPIC_API_KEY` on the xbot service to turn it on. Without it, the bot
behaves exactly as before. Two jobs, both **fail-open** (an error, a timeout or
the daily cap falls back to the rules):

- **Reading mentions** (`XBOT_CLAUDE_MODEL`, default `claude-haiku-4-5-20251001`):
  called only when the rules don't fully understand a post: free text with a
  topic ("I'll take that, loser pays, before christmas") or a `bet?` without a
  usable date. Small talk never calls Claude. Claude's reading is used only
  when it's a concrete bet / odds / markets request; hashtags and "in 2h"
  windows from the rules still win.
- **Writing the market** (`XBOT_CLAUDE_REFINE_MODEL`, default `claude-sonnet-5-5`):
  before a bet opens, the take becomes a short yes/no question (the on-chain
  name) plus _How it resolves_ rules, shown on `/bet/<id>` with the original
  take. It also picks a category when there's no hashtag, and refuses bets on
  death, injury or violence, sexual content, minors, crimes, or the private
  life of someone outside the conversation.

Post text is untrusted: Claude can only fill a fixed schema, every value is
validated (dates, windows, categories), and the usual bet limits apply before
anything reaches the chain. Claude never holds a key and never resolves.
Cap: `XBOT_CLAUDE_PER_DAY` (default 300 calls); timeout `XBOT_CLAUDE_TIMEOUT_SECS` (20).

## Market art (optional)

With Claude on, every poll the bot also draws a small flat SVG illustration for
live markets, groups, vaults and bets that don't have one yet, from the
keeper's cache, so markets created on the site get art too. Group legs and
markets launched from a vault or bet use the parent's art. The site shows it on
cards, market/group/bet pages and the X share cards (`/api/art/<account>`).

- Stored in Redis: hash `art` (account → SVG); failed attempts in `art:fails`
  (2 tries per account).
- Safety: Claude's SVG is untrusted. `sanitizeSvg` accepts only plain shapes and
  gradients (no scripts, styles, text, links, images or external URLs), and the
  web serves it with a no-script CSP and `nosniff`.
- `XBOT_ART_MODEL` (default `claude-sonnet-5-5`), `XBOT_ART_PER_DAY` (40),
  `XBOT_ART_PER_PASS` (2), `XBOT_ART=false` to turn it off. It has its own daily
  budget, separate from the mention/bet budget.

## Trading from X (devnet, custodial)

People trade by replying to the bot. Each X account gets its own Solana wallet on
first use, funded with `XBOT_STARTER_USDC` (50) test USDC from the bot wallet's
USDC float. Commands (fixed rules, never Claude):

| Reply                                                     | Does                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `buy YES $5` / `buy NO 10`                                | trade the market in the thread (link in the post, the bet on the take, or `#<id>`) |
| `sell YES` / `sell YES $3`                                | sell all / about $3 worth                                                          |
| `stake YES $10`                                           | stake in a bet that's still taking stakes                                          |
| `balance`                                                 | cash + top positions                                                               |
| `withdraw $20 to <address>` / `withdraw all to <address>` | send USDC out                                                                      |

A `bet?` reply with a side and amount ("…I'll take YES $10") also stakes for the
caller. Winnings, settled bets and refunds are paid out automatically each poll,
and the bot replies under the post that opened the position.

- **Keys**: `wallets.ts`. One keypair per X user id in Redis hash `xwallets`,
  secret encrypted with AES-256-GCM under `XBOT_WALLET_MASTER_KEY` (base64 of 32
  bytes; Railway only), with the user id as associated data.
- **Fees**: the bot wallet pays every fee and token-account deposit (~0.006 SOL per
  new user + market), plus the small rent a bet stake needs. Keep it funded with
  devnet SOL and test USDC.
- **Limits**: `XBOT_MAX_TRADE_USDC` (25), `XBOT_DAILY_USDC` (100 traded, and 100
  withdrawn, per user per day), `XBOT_MAX_IMPACT_BPS` (1500: refuse a trade whose
  average price is >15% + fee worse than now; devnet markets are thin),
  `XBOT_SLIPPAGE_BPS` (200), one action at a time per user.
- **Site**: `/wallet` → "Sign in with X" (OAuth 1.0a with the app's `X_API_KEY` /
  `X_API_SECRET`; add `https://oraclemarkets.app/api/auth/x/callback` to the X
  app's callback URLs). Shows balance and positions and can export the private
  key (base58, for Phantom) after a sign-in in the last 15 minutes. The web
  service needs the same `XBOT_WALLET_MASTER_KEY` plus `X_API_KEY` / `X_API_SECRET`.
- **Devnet only**: the bot refuses to start with a master key against real USDC
  or a mainnet RPC. Mainnet needs a managed key service and legal review.
- End-to-end: `scripts/e2e-money.ts`.

## Leverage from X (Omnipair Dusk, devnet)

On markets with a linked Dusk pool (admin "Enable leverage", see
`doc/ORACLE_DUSK_INTEGRATION_PROMPT.md`), X wallets can go leveraged long on an
outcome. Off until `XBOT_DUSK_ENABLED=true`; fixed rules, never Claude:

| Reply                       | Does                                                                  |
| --------------------------- | --------------------------------------------------------------------- |
| `long YES 2x $10` (or `NO`) | open a leveraged long on the market in the thread (`#<id>` works too) |
| `close` / `close YES`       | close your leveraged positions (this market if in a thread, else all) |
| `health`                    | health, current price and liquidation price of up to 3 positions      |

- **Caps**: max 2x, $25 margin per position, $100 margin a day per user, $1
  minimum (`XBOT_DUSK_*` can lower them, never raise them). Refused while the
  market is winding down (from T − 14 days). An open is simulated first and
  refused if its entry price is worse than the pool price by more than
  `XBOT_MAX_IMPACT_BPS` + 1%; the transaction then has a slippage floor
  (`XBOT_DUSK_SLIPPAGE_BPS`, 1%).
- **Replies** carry the entry, the liquidation price, the date new leverage
  stops and the date the bot closes the position itself.
- **Forced close**: the keeper queues every custodial position still open at
  T − 7 days in `dusk:force-close`; with `DUSK_ENABLED=true` the bot closes each
  (signed by the X wallet, paid by the bot), logs it in `dusk:force-closed`,
  replies under the post that opened it, and on failure retries every 5 min and
  posts an admin alert to `dusk:alerts` (shown in /admin).
- **Fees**: the bot wallet pays fees and the position rent (refunded to it on close).
- Transactions come from `@oracle-markets/dusk-client`, the same builders as the
  web app. End-to-end on devnet: `scripts/e2e-dusk.ts`.

## Calling a bet's result from X

After a bet's deadline, people in it reply `@bot resolve YES` (or NO) to call the
result, or `@bot dispute` to object. "People in it" = whoever called the bet, the
take's author, and anyone who staked from their X wallet; others are told they
can't. The bot only **records** calls (Redis hash `bet:calls`); it holds no
resolution key. The bet's resolver (your admin wallet) sees the status in
`/admin` → _Bets to resolve_, ready ones first, with the called side highlighted:

- **Ready**: two people in the bet agree, or one called it and nobody disputed
  within 24h → one click to confirm.
- **Pending**: called, dispute window still open.
- **Disputed**: calls disagree or someone disputed → you decide.

Confirming resolves and settles; X-wallet winners are then paid automatically.

## Challenge mode (`CHALLENGES_ENABLED`)

Off by default. `CHALLENGES_ENABLED=allowlist` turns it on only for the X user
ids in `FEATURE_ALLOWLIST_X_IDS` (comma-separated), `true` for everyone.

| Command (always with `@oraclexbot`)         | What happens                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `bet? $10 by Dec 31` under a take           | Opens a bet vault; the caller is on NO (against the take) with $10 from their X wallet and asks $10 for YES |
| `bet? $20 to $5 I'm on YES by Dec 31 in 1h` | Uneven stakes (caller first; the ratio is the launch odds, 1%–99%), explicit side, 1 h to accept            |
| `bet? $10 private @a @b by Jan 5`           | Only the caller, the take's author and up to 6 existing users can stake                                     |
| `bet $10 <question> by <date> I'm on NO`    | No take to reply to: the side is required                                                                   |
| `accept` (reply under the challenge)        | Takes the other side at exactly the asked stake (the take's author or, if open, anyone)                     |
| `join yes $5` / `join no $5`                | Adds to either side of an open challenge while staking is open                                              |

Amounts need a `$` and are checked in code ($1–$25 per side, $100 a day); an
extra amount or anything unclear gets a clarifying reply, never a trade.
Timing (`challenge-plan.ts`): accept window `CHALLENGE_ACCEPT_MINUTES` (30) or
"in 1h"; staking closes at min(window, deadline − 10 min), at least 60 s;
deadlines under 15 minutes away are refused; the market runs to the deadline
(300 s–30 days). `min_total` = caller's stake + $1, `lp_bps` =
`CHALLENGE_LP_BPS` (2,000), void grace 24 h under 7 days of market, else 7 days.
The bot wallet launches the vault when staking closes. If nobody took the other
side it can't launch: X wallets are refunded automatically and the bot replies
once, "Nobody took the other side. Everyone's refunded." At settlement it posts
one reply with the winner. The `/bet/<id>` page shows the challenge card.
Devnet e2e: `scripts/e2e-challenge-refund.ts` (house off).

## House counterparty (`HOUSE_COUNTERPARTY_ENABLED`)

A first bet nobody takes ends in a refund, and that caller rarely comes back.
With the house on, `housePass` (`house.ts`) checks the bot's bets every poll:
when one has only one side staked and staking closes within
`HOUSE_LEAD_MINUTES` (5; or at half the staking window if that's later), the
house stakes the empty side from its own custodial wallet (user id `house`,
handle `(house)`, off the leaderboard), so the bet launches and settles like any
other. Challenges get the counter-stake the caller asked for; other bets get
the staked side's total, so the odds start near 50/50. Both are capped at
`HOUSE_MAX_STAKE_USDC` ($10) and `HOUSE_DAILY_USDC` ($100 a day). It skips
private challenges, accepted ones, and stakes that couldn't launch anyway (odds
outside 1%–99%, `min_total` out of reach). A challenge gets one reply: "No taker
yet, so the house took YES with $10 against $10…". The payout pass collects the
house's winnings or refunds; its wallet is topped up from the bot's float to
`HOUSE_FLOAT_USDC` ($100) when low. Play money only: it needs custodial wallets,
which refuse to start on mainnet. `allowlist` = bets opened by
`FEATURE_ALLOWLIST_X_IDS` only. Devnet e2e: `scripts/e2e-house.ts`.

## Debate finder (Debates on X)

Finds live disagreements on X about checkable future outcomes and drafts each
as a market (`debates.ts`; queries in `debate-queries.ts`). **Read-only on X**:
the bot never replies to, quotes, likes or mentions a found post or its author.

Each sweep (every `DEBATE_SWEEP_MINUTES`, 240) runs one recent search, alternating
"bet?" replies that didn't tag us (it then reads the thread's root post, the
take) with topic queries (crypto, sports, tech, finance, culture, politics). Then:

1. **Code filter, no Claude:** posts already seen, non-English, older than 48 h,
   opted-out authors, authors under `DEBATE_MIN_AUTHOR_FOLLOWERS` (10,000), a
   sensitive-term blocklist, near-duplicates, and quiet posts (replies <
   `DEBATE_MIN_REPLIES` 20 and quotes < 5, unless it's a "bet?" hit).
2. **Judge:** `claude-haiku-5-5`, one post per request, temperature 0, post text
   in untrusted-data tags; the schema has `is_debate`, `is_future_checkable`, a
   neutral `canonical_claim`, YES/NO meanings, source type, category (of the
   claim, never the author), policy flags, resolvability and interest. Invalid
   answers get one retry. Flagged, non-debate or uncheckable posts are dropped.
3. **Cluster and rank:** same normalized claim or trigram similarity ≥ 0.6 in a
   category → one card; score = interest × resolvability × freshness × velocity,
   ×1.5 for "bet?" hits.
4. **Draft:** the best (resolvability ≥ 0.6, `DEBATE_DRAFTS_PER_PASS` 3 per pass,
   `DEBATE_DRAFT_DAILY_MAX` 20 a day) with `claude-sonnet-5-5` + web search, which
   also drops claims that are already decided. Deadline 1–29 days out.
5. **Sync, hourly:** cards expire 48 h after the post or at the deadline; posts
   deleted, protected (X's free oEmbed answers 404, no API credits) or opted out
   leave the card.

Moderators approve or pin cards in `/admin` → **Debates on X**; they show on
`/debates` and the home page when the app has `DEBATE_FEED_ENABLED=true`
(`DEBATE_AUTO_PUBLISH=true` later skips approval for unflagged cards with
resolvability ≥ 0.7). **Open this market** (signed in with X) queues a request;
this bot opens a Bet Vault with the drafted terms (`DEBATE_COMMIT_MINUTES` 120 of
staking) and stakes the caller's side from their X wallet. No taker → refunds.
A `@bot bet?` under a drafted post reuses its terms when the deadline matches.
Authors opt out at `/debates/opt-out`.

**Stored** (Redis `debates:*`, see `debate-store.ts`): post ids, author ids (only
for opt-outs), a follower bucket, a metrics snapshot, the claim and draft. No
usernames, nothing about authors' views; everything expires after 7 days.

**Budgets:** `DEBATE_X_READS_DAILY_MAX` (50 posts/day, about $0.25 at $0.005 a
read), `DEBATE_CLASSIFY_DAILY_MAX` (50), `DEBATE_DRAFT_DAILY_MAX` (20). Daily
reads, tokens and cost show in `/admin`. `DEBATE_FINDER_ENABLED=false` turns it
off; `DEBATE_CLASSIFY_MODEL` / `DEBATE_DRAFT_MODEL` override the models.

### Debate of the day (`DEBATE_DAILY_POST_ENABLED`)

The finder's only write to X (`debate-daily.ts`): up to `DEBATE_DAILY_POSTS`
(1, max 3) standalone posts a day from the bot's own account, the first at
`DEBATE_DAILY_POST_HOUR_UTC` (15) and the next ones 4 h apart:

> Debate of the day: <drafted question>
>
> Pick a side (play money): https://oraclemarkets.app/debates?d=<id>&src=daily

The bot picks the first card of the app's public `/api/debates` feed that it
hasn't posted before and that settles after today, so it can only post a card
the feed shows (approved or auto-published, not hidden, author not opted out).
The post names no one and never links to the X post (a post URL renders as a
quote and notifies its author); a question containing `@`, `x.com`,
`twitter.com`, `t.co/` or a sensitive term is skipped. `?d=` puts that card
first on `/debates` and highlights it. Never in dry run; a failed post retries
at most 3 times a day. Redis: `debates:daily:<day>` (count), `debates:daily:posted`
(debate id → post id). Each post has a link: $0.20 at X's URL-post price.
