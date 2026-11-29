/**
 * Phase 4 keeper job: move each link through the wind-down (see winddown.ts).
 *
 *   dusk:winddown:<om>:<side>   JSON {stage, deadlines} for the market page banner
 *   dusk:force-close            hash position → JSON request; custodial (X-wallet)
 *                               positions to close. The xbot (which holds the custody
 *                               key) executes them; the keeper never holds that key.
 *   dusk:exit:<om>:<side>       JSON record of the operator's LP exit
 *   dusk:alerts                 last 200 admin alerts, newest first
 *   dusk:final:<duskMarket>     state when the OM market resolved
 */
import { PublicKey, type Connection, type Keypair } from "@solana/web3.js";
import { createTransferInstruction } from "@solana/spl-token";
import { AnchorProvider as OmProvider } from "@anchor-lang/core";
import { PmAmmClient, buildSwapIxs, deriveNoMint, deriveYesMint } from "@pm-amm/sdk";
import type { DuskConfig } from "./config";
import type { OmMarketRow } from "./eligibility";
import { canTransition, listLinks, setLinkStatus, type DuskLink, type LinkKv } from "./links";
import { createDuskClient, keypairWallet } from "./sdk";
import { K as POS, type PositionRecord } from "./store";
import { ata, balance, ensureAta, send, simulateTokenDeltas } from "./tx";
import {
  atLeast,
  deadlines,
  linkStatusFor,
  stageFor,
  type Stage,
  type WinddownConfig,
} from "./winddown";

export const WD = {
  state: (om: string, side: string) => `dusk:winddown:${om}:${side}`,
  forceClose: "dusk:force-close",
  exit: (om: string, side: string) => `dusk:exit:${om}:${side}`,
  alerts: "dusk:alerts",
  final: (m: string) => `dusk:final:${m}`,
  alertOnce: (k: string) => `dusk:alert-seen:${k}`,
};

export interface WinddownKv extends LinkKv {
  hgetall(key: string): Promise<Record<string, string>>;
  hset(key: string, field: string, value: string): Promise<unknown>;
  lpush(key: string, value: string): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  /** ioredis: set(key, value, "EX", secs, "NX") → "OK" | null */
  set(key: string, value: string, ...args: (string | number)[]): Promise<unknown>;
}

export interface WinddownDeps {
  connection: Connection;
  kv: WinddownKv;
  dusk: DuskConfig;
  cfg: WinddownConfig;
  /** Needed for the LP exit; without it only status/alerts run. */
  operator?: Keypair;
  treasury?: Keypair;
  omProgramId: PublicKey;
  usdcMint: PublicKey;
  readMarket(om: string): Promise<OmMarketRow>;
  log?: (msg: string, extra?: object) => void;
}

/** Push an admin alert, at most once per `dedupeKey` per 6 h. */
export async function alert(
  d: WinddownDeps,
  link: DuskLink,
  level: "info" | "warn" | "error",
  message: string,
  dedupeKey: string,
) {
  if ((await d.kv.set(WD.alertOnce(dedupeKey), "1", "EX", 6 * 3600, "NX")) !== "OK") return;
  const rec = {
    at: new Date().toISOString(),
    level,
    omMarket: link.omMarket,
    side: link.side,
    duskMarket: link.duskMarket,
    message,
  };
  await d.kv.lpush(WD.alerts, JSON.stringify(rec));
  await d.kv.ltrim(WD.alerts, 0, 199);
  d.log?.(`dusk alert (${level})`, rec);
}

/** T − 7: queue custodial positions for the xbot; alert about everyone else's. */
async function forceCloseStage(d: WinddownDeps, link: DuskLink) {
  const custodial = new Set(
    Object.values(await d.kv.hgetall("xwallets")).flatMap((v) => {
      try {
        return [String((JSON.parse(v) as { pubkey?: string }).pubkey ?? "")];
      } catch {
        return [];
      }
    }),
  );
  let queued = 0;
  let others = 0;
  for (const position of await d.kv.smembers(POS.open(link.duskMarket))) {
    const raw = await d.kv.get(POS.pos(position));
    const p = raw ? (JSON.parse(raw) as PositionRecord) : null;
    if (!p || p.status !== "open") continue;
    if (custodial.has(p.owner)) {
      await d.kv.hset(
        WD.forceClose,
        position,
        JSON.stringify({
          position,
          owner: p.owner,
          kind: p.kind,
          duskMarket: link.duskMarket,
          omMarket: link.omMarket,
          side: link.side,
          queuedAt: new Date().toISOString(),
        }),
      );
      queued++;
    } else others++;
  }
  if (queued || others)
    await alert(
      d,
      link,
      others ? "warn" : "info",
      `${queued + others} Dusk position(s) still open inside the force-close window: ${queued} custodial queued for closing, ${others} non-custodial (users must close them; only Omnipair can set reduce-only)`,
      `open:${link.duskMarket}:${queued}:${others}`,
    );
}

/** T − 3: the operator removes all its srLP (min outs = 99% of a simulation) and sweeps it to the treasury, which sells the outcome tokens on pm-AMM. */
async function lpExit(d: WinddownDeps, link: DuskLink, row: OmMarketRow) {
  if (!d.operator || !d.treasury) return;
  const op = d.operator.publicKey;
  const t = d.treasury.publicKey;
  const omPk = new PublicKey(link.omMarket);
  const outcome =
    link.side === "yes" ? deriveYesMint(d.omProgramId, omPk) : deriveNoMint(d.omProgramId, omPk);
  const srlp = new PublicKey(link.srlpMint);
  const shares = await balance(d.connection, ata(srlp, op, true));
  const prev = await d.kv.get(WD.exit(link.omMarket, link.side));
  const steps: { step: string; detail: string; signature?: string }[] = prev
    ? (JSON.parse(prev) as { steps: [] }).steps
    : [];
  const before = steps.length;
  // Saved after every step: a later failure must not lose the record of what already moved.
  const save = () =>
    d.kv.set(
      WD.exit(link.omMarket, link.side),
      JSON.stringify({ at: new Date().toISOString(), steps }),
    );
  if (shares > 0n) {
    const { dusk } = await createDuskClient(d.dusk, d.connection, await keypairWallet(d.operator));
    const accts = {
      market: new PublicKey(link.duskMarket),
      owner: op,
      baseMint: outcome,
      quoteMint: d.usdcMint,
      srlpMint: srlp,
      ownerBaseAccount: ata(outcome, op),
      ownerQuoteAccount: ata(d.usdcMint, op),
      ownerSrlpAccount: ata(srlp, op, true),
    };
    const build = (minB: bigint, minQ: bigint) =>
      dusk.write.removeLiquidityInstruction({
        ...accts,
        srlpAmount: shares.toString(),
        minBaseAmountOut: minB.toString(),
        minQuoteAmountOut: minQ.toString(),
      });
    const [b, q] = await simulateTokenDeltas(
      d.connection,
      op,
      [await build(0n, 0n)],
      [accts.ownerBaseAccount, accts.ownerQuoteAccount],
    );
    const sig = await send(d.connection, d.operator, [
      await build((b! * 99n) / 100n, (q! * 99n) / 100n),
    ]);
    steps.push({
      step: "remove_liquidity",
      detail: `${shares} srLP → ${Number(b) / 1e6} ${link.side.toUpperCase()} + ${Number(q) / 1e6} USDC`,
      signature: sig,
    });
    await save();
  }
  const [heldOutcome, heldUsdc] = await Promise.all([
    balance(d.connection, ata(outcome, op)),
    balance(d.connection, ata(d.usdcMint, op)),
  ]);
  if (heldOutcome > 0n || heldUsdc > 0n) {
    const ixs = [ensureAta(op, outcome, t), ensureAta(op, d.usdcMint, t)];
    if (heldOutcome > 0n)
      ixs.push(createTransferInstruction(ata(outcome, op), ata(outcome, t), op, heldOutcome));
    if (heldUsdc > 0n)
      ixs.push(createTransferInstruction(ata(d.usdcMint, op), ata(d.usdcMint, t), op, heldUsdc));
    steps.push({
      step: "sweep to treasury",
      detail: `${Number(heldOutcome) / 1e6} ${link.side.toUpperCase()} + ${Number(heldUsdc) / 1e6} USDC`,
      signature: await send(d.connection, d.operator, ixs, [], 100_000),
    });
    await save();
  }
  const toSell = await balance(d.connection, ata(outcome, t));
  if (toSell > 0n && row.endTs > Date.now() / 1000) {
    steps.push(await sellOnPm(d, link, omPk, toSell));
    await save();
  }
  const fresh = steps.slice(before);
  if (fresh.length)
    await alert(
      d,
      link,
      "info",
      `LP exit: ${fresh.map((s) => `${s.step} (${s.detail})`).join("; ")}`,
      `exit:${link.duskMarket}:${fresh.map((s) => s.signature).join(",")}`,
    );
}

/** Treasury sells outcome tokens on pm-AMM with a floor at 99% of a simulated swap. */
async function sellOnPm(d: WinddownDeps, link: DuskLink, omPk: PublicKey, amount: bigint) {
  const t = d.treasury!.publicKey;
  const om = PmAmmClient.fromProvider(
    new OmProvider(d.connection, (await keypairWallet(d.treasury!)) as never, {
      commitment: "confirmed",
    }),
    d.omProgramId,
    d.usdcMint,
  );
  const dir = link.side === "yes" ? "yesToUsdc" : "noToUsdc";
  const [out] = await simulateTokenDeltas(
    d.connection,
    t,
    await buildSwapIxs(om, {
      signer: t,
      market: omPk,
      direction: dir,
      amountIn: Number(amount),
      minOutput: 0,
    }),
    [ata(d.usdcMint, t)],
  );
  const sig = await om.send.swap(omPk, dir, Number(amount), Number((out! * 99n) / 100n));
  return {
    step: "sell on pm-AMM",
    detail: `${Number(amount) / 1e6} ${link.side.toUpperCase()} → ~${Number(out) / 1e6} USDC`,
    signature: sig,
  };
}

/** One link: status, banner state, then the stage's action. */
export async function winddownLink(d: WinddownDeps, link: DuskLink): Promise<Stage> {
  const row = await d.readMarket(link.omMarket);
  const stage = stageFor(row.endTs, Math.floor(Date.now() / 1000), row.resolved, d.cfg);
  const status = linkStatusFor(stage);
  if (status !== link.status && canTransition(link.status, status)) {
    await setLinkStatus(d.kv, link.omMarket, link.side, status);
    await alert(
      d,
      link,
      "info",
      `link ${link.status} → ${status} (${stage})`,
      `status:${link.duskMarket}:${status}`,
    );
  }
  await d.kv.set(
    WD.state(link.omMarket, link.side),
    JSON.stringify({ stage, ...deadlines(row.endTs, d.cfg) }),
  );
  if (stage === "resolved") {
    const open = (await d.kv.smembers(POS.open(link.duskMarket))).length;
    await d.kv.set(
      WD.final(link.duskMarket),
      JSON.stringify({ at: new Date().toISOString(), openPositions: open }),
      "NX",
    );
    if (open)
      await alert(
        d,
        link,
        "error",
        `resolved with ${open} Dusk position(s) still open: expect liquidations / bad debt`,
        `final:${link.duskMarket}`,
      );
    return stage;
  }
  if (stage === "winding_down") {
    const open = (await d.kv.smembers(POS.open(link.duskMarket))).length;
    if (open)
      await alert(
        d,
        link,
        "warn",
        `${open} Dusk position(s) open inside the wind-down window (force-close from ${deadlines(row.endTs, d.cfg).forceClose.slice(0, 10)})`,
        `wdopen:${link.duskMarket}:${open}`,
      );
  }
  if (atLeast(stage, "force_close")) await forceCloseStage(d, link);
  if (atLeast(stage, "lp_exit")) {
    await lpExit(d, link, row).catch((e) =>
      alert(
        d,
        link,
        "error",
        `LP exit failed (retrying every pass): ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`,
        `exitfail:${link.duskMarket}`,
      ),
    );
  }
  return stage;
}

/** One pass over all non-closed links. */
export async function winddownPass(d: WinddownDeps): Promise<Record<string, Stage | string>> {
  const out: Record<string, Stage | string> = {};
  for (const link of (await listLinks(d.kv)).filter((l) => l.status !== "closed")) {
    try {
      out[`${link.omMarket}:${link.side}`] = await winddownLink(d, link);
    } catch (e) {
      out[`${link.omMarket}:${link.side}`] =
        `error: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`;
    }
  }
  return out;
}
