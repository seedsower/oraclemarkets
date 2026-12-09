/**
 * `long YES 2x $10`, `close`, `health` from X (see dusk-commands.ts for the
 * grammar and caps, dusk-bot.ts for custody and the forced close).
 */
import { ComputeBudgetProgram, PublicKey, type Keypair } from "@solana/web3.js";
import {
  buildOpenLeverage,
  deadlines,
  getLink,
  positionView,
  quoteOpenLeverage,
  stageFor,
} from "@oracle-markets/dusk-client";
import { TradeRefused, toRaw } from "./custody";
import {
  closeOne,
  marginToday,
  openPositions,
  recordOpen,
  type BotPosition,
  type DuskBot,
} from "./dusk-bot";
import { checkLong, type DuskCommand } from "./dusk-commands";
import { errMsg, log } from "./log";
import { resolveTarget, txUrl, walletFor } from "./money";
import type { MarketRow } from "./replies";
import type { Mention } from "./xapi";

type Long = Extract<DuskCommand, { kind: "long" }>;

const money = (usd: number) => `$${usd.toFixed(2).replace(/\.00$/, "")}`;
const cents = (p: number) => `${Math.round(p * 100)}¢`;
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const nowSecs = () => Math.floor(Date.now() / 1000);

/** Run one leverage command for the mention's author (one money action at a time per user). */
export async function handleDusk(b: DuskBot, m: Mention, cmd: DuskCommand): Promise<string> {
  if (cmd.kind === "dusk-help") return cmd.text;
  if (!(await b.money.store.lock(m.authorId)))
    return "Still working on your last one. Give it a minute.";
  try {
    const { kp, intro } = await walletFor(b.money, m);
    const body =
      cmd.kind === "long"
        ? await openLong(b, m, kp, cmd)
        : cmd.kind === "close"
          ? await closeCmd(b, m, kp, cmd)
          : await healthCmd(b, m, kp, cmd.ref);
    return `${intro}${body}`;
  } catch (e) {
    if (e instanceof TradeRefused) return e.message;
    log.error("leverage command failed", { by: m.username, kind: cmd.kind, error: errMsg(e) });
    return "That didn't go through, and nothing was charged. Try again in a minute, or a smaller amount.";
  } finally {
    await b.money.store.unlock(m.authorId);
  }
}

/** The market in the thread (or #id); null when there's none. */
async function threadMarket(b: DuskBot, m: Mention, ref: string | null): Promise<MarketRow | null> {
  const t = await resolveTarget(b.money.store, m, ref);
  if (t.kind === "market") return t.market;
  if (t.kind !== "bet" || !t.bet.launched) return null;
  const { markets } = await b.money.store.snapshot();
  return markets.find((x) => x.publicKey === t.bet.market) ?? null;
}

/** Simulate, check price impact, then open with a slippage floor. */
async function quoteAndOpen(
  b: DuskBot,
  kp: Keypair,
  link: Parameters<DuskBot["ctx"]>[0],
  cmd: Long,
) {
  const c = await b.ctx(link);
  const bot = b.money.custody.bot.publicKey;
  const margin = BigInt(toRaw(cmd.usd));
  const lev = Math.round(cmd.leverage * 10_000);
  const q = await quoteOpenLeverage(c, kp.publicKey, margin, lev, bot).catch((e: unknown) => {
    throw new TradeRefused(`Dusk wouldn't open that: ${errMsg(e)}.`);
  });
  const slack = (b.money.custody.cfg.maxImpactBps + 100) / 10_000;
  if (q.marketPrice > 0 && q.entryPrice > q.marketPrice * (1 + slack))
    throw new TradeRefused(
      `That would move the leverage pool too much (${cents(q.entryPrice)} vs ${cents(q.marketPrice)}). Try a smaller amount.`,
    );
  const floor = (BigInt(q.collateralRaw) * BigInt(10_000 - b.cfg.slippageBps)) / 10_000n;
  const { ixs, positionId } = await buildOpenLeverage(c, kp.publicKey, margin, lev, {
    positionId: new PublicKey(q.positionId),
    payer: bot,
    minCollateralOut: floor,
  });
  const sig = await b.money.custody.send(
    [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs],
    kp,
  );
  const [position] = c.sdk.deriveLeveragePositionAddress(
    new PublicKey(link.duskMarket),
    kp.publicKey,
    positionId,
  );
  return { q, sig, position: position.toBase58() };
}

async function openLong(b: DuskBot, m: Mention, kp: Keypair, cmd: Long): Promise<string> {
  const mk = await threadMarket(b, m, cmd.ref);
  if (!mk)
    return 'Which market? Reply under a market post, or add its id: "long YES 2x $10 #123456".';
  const side = cmd.side.toUpperCase();
  const link = await getLink(b.money.store.redis, mk.publicKey, cmd.side);
  if (!link) return `There's no leverage on ${side} for this market.`;
  const dl = deadlines(mk.endTs, b.cfg.winddown);
  const stage = stageFor(mk.endTs, nowSecs(), mk.resolved, b.cfg.winddown);
  if (link.status !== "active" || stage !== "active")
    return `This market is closing only since ${day(dl.windingDown)}: no new leverage. "close" and "health" still work.`;
  const refusal = checkLong(cmd, b.cfg.limits, await marginToday(b, m.authorId));
  if (refusal) return refusal;
  const cash = await b.money.custody.usdc(kp.publicKey, b.money.custody.cfg.duskMint);
  if (cash < cmd.usd) return `Your balance is ${money(cash)}.`;
  const { q, sig, position } = await quoteAndOpen(b, kp, link, cmd);
  const rec: BotPosition = {
    position,
    kind: "leverage",
    owner: kp.publicKey.toBase58(),
    duskMarket: link.duskMarket,
    omMarket: link.omMarket,
    side: cmd.side,
    postId: m.id,
    leverage: cmd.leverage,
    margin: cmd.usd,
    openedAt: new Date().toISOString(),
  };
  await recordOpen(b, m.authorId, rec, cmd.usd);
  log.info("leverage opened from X", { by: m.username, position, side, usd: cmd.usd });
  return [
    `Opened ${cmd.leverage}x ${side}: ${q.collateral.toFixed(2)} ${side} at ${cents(q.entryPrice)} (${money(q.margin)} margin, ${money(q.debt)} borrowed).`,
    `Liquidated if ${side} falls to ~${cents(q.liquidationPrice)}.`,
    `Closing only from ${day(dl.windingDown)}; auto-closed ${day(dl.forceClose)} if still open.`,
    txUrl(sig),
  ].join("\n");
}

async function closeCmd(
  b: DuskBot,
  m: Mention,
  kp: Keypair,
  cmd: Extract<DuskCommand, { kind: "close" }>,
): Promise<string> {
  const mk = cmd.ref || m.urls?.length || m.parent ? await threadMarket(b, m, cmd.ref) : null;
  const all = await openPositions(b, kp.publicKey.toBase58());
  const mine = all.filter(
    (p) => (!mk || p.omMarket === mk.publicKey) && (!cmd.side || p.side === cmd.side),
  );
  if (!mine.length) return `You have no open leverage positions${mk ? " on this market" : ""}.`;
  const lines: string[] = [];
  for (const p of mine.slice(0, 3)) {
    const r = await closeOne(b, kp, p);
    const what = `${p.leverage ? `${p.leverage}x ` : ""}${p.side.toUpperCase()}`;
    lines.push(
      r ? `Closed ${what}: ${money(r.usdc)} back. ${txUrl(r.sig)}` : `${what} was already closed.`,
    );
  }
  if (mine.length > 3) lines.push(`${mine.length - 3} more: say "close" again.`);
  const cash = await b.money.custody.usdc(kp.publicKey, b.money.custody.cfg.duskMint);
  return [...lines, `Balance ${money(cash)}.`].join("\n");
}

async function healthCmd(b: DuskBot, m: Mention, kp: Keypair, ref: string | null): Promise<string> {
  const mk = ref || m.urls?.length || m.parent ? await threadMarket(b, m, ref) : null;
  const all = await openPositions(b, kp.publicKey.toBase58());
  const mine = all.filter((p) => !mk || p.omMarket === mk.publicKey);
  if (!mine.length) return `You have no open leverage positions${mk ? " on this market" : ""}.`;
  const { markets } = await b.money.store.snapshot();
  const lines: string[] = [];
  for (const p of mine.slice(0, 3)) {
    const link = await getLink(b.money.store.redis, p.omMarket, p.side);
    const v = link
      ? await positionView(await b.ctx(link), p.kind, new PublicKey(p.position))
      : null;
    if (!v || !link) continue;
    const row = markets.find((x) => x.publicKey === p.omMarket);
    const name = (row?.name ?? "").replace(/\s*\[[^\]]*\]\s*$/, "").slice(0, 32);
    const close = row
      ? ` · auto-close ${day(deadlines(row.endTs, b.cfg.winddown).forceClose)}`
      : "";
    lines.push(
      `${p.leverage ? `${p.leverage}x ` : ""}${p.side.toUpperCase()} ${name}: health ${Math.round(v.health * 100)}% (liquidated under ${Math.round(v.threshold * 100)}%), now ${cents(v.price)}, liq. ~${cents(v.liquidationPrice)}${close}`,
    );
  }
  if (!lines.length) return "Couldn't read your positions right now. Try again in a minute.";
  if (mine.length > 3) lines.push(`+${mine.length - 3} more on the site.`);
  return lines.join("\n");
}
