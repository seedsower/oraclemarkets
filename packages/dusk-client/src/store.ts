/**
 * Indexed Dusk state in Redis (written only by the keeper's indexer).
 *
 *   dusk:pos:<position>        JSON PositionRecord (merged on every event)
 *   dusk:owner:<owner>         set of positions
 *   dusk:open:<duskMarket>     set of open positions (wind-down / forced close read this)
 *   dusk:liq:<duskMarket>      list of liquidation records, newest first (last 200)
 *   dusk:cursor:<duskMarket>   newest processed transaction signature
 */
import type { Op, PositionPatch } from "./events";

export const K = {
  pos: (p: string) => `dusk:pos:${p}`,
  owner: (o: string) => `dusk:owner:${o}`,
  open: (m: string) => `dusk:open:${m}`,
  liq: (m: string) => `dusk:liq:${m}`,
  cursor: (m: string) => `dusk:cursor:${m}`,
};
export const KEEP_LIQUIDATIONS = 200;

export interface PositionRecord extends PositionPatch {
  duskMarket: string;
  omMarket: string;
  side: "yes" | "no";
  status: "open" | "closed" | "liquidated";
  openedAt: string;
  updatedAt: string;
  lastSignature: string;
  slot: number;
  lastEvent: string;
}

export interface StoreKv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
  sadd(key: string, member: string): Promise<unknown>;
  srem(key: string, member: string): Promise<unknown>;
  lpush(key: string, value: string): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
}

/** Merge a patch into the stored record. Older events (lower slot) never overwrite newer state. */
export function mergePosition(
  prev: PositionRecord | null,
  op: Extract<Op, { op: "position" }>,
): PositionRecord | null {
  const { patch, ctx } = op;
  if (prev && ctx.slot < prev.slot) return null;
  const status = patch.status ?? prev?.status ?? "open";
  // A closed or liquidated position holds nothing, whatever its last update said.
  const zero = (o: Record<string, string>) =>
    status === "open" ? o : Object.fromEntries(Object.keys(o).map((k) => [k, "0"]));
  return {
    ...(prev ?? { openedAt: ctx.at, status: "open" as const }),
    ...patch,
    owner: patch.owner || prev?.owner || "",
    collateral: zero({ ...prev?.collateral, ...patch.collateral }),
    debt: zero({ ...prev?.debt, ...patch.debt }),
    status,
    duskMarket: ctx.duskMarket,
    omMarket: ctx.omMarket,
    side: ctx.side,
    updatedAt: ctx.at,
    lastSignature: ctx.signature,
    slot: ctx.slot,
    lastEvent: op.event,
  } as PositionRecord;
}

export async function applyOps(kv: StoreKv, ops: Op[]): Promise<void> {
  for (const op of ops) {
    if (op.op === "liquidation") {
      const rec = {
        ...op.record,
        event: op.event,
        signature: op.ctx.signature,
        slot: String(op.ctx.slot),
        at: op.ctx.at,
      };
      await kv.lpush(K.liq(op.ctx.duskMarket), JSON.stringify(rec));
      await kv.ltrim(K.liq(op.ctx.duskMarket), 0, KEEP_LIQUIDATIONS - 1);
      continue;
    }
    const key = K.pos(op.patch.position);
    const raw = await kv.get(key);
    const next = mergePosition(raw ? (JSON.parse(raw) as PositionRecord) : null, op);
    if (!next) continue;
    await kv.set(key, JSON.stringify(next));
    if (next.owner) await kv.sadd(K.owner(next.owner), next.position);
    if (next.status === "open") await kv.sadd(K.open(next.duskMarket), next.position);
    else await kv.srem(K.open(next.duskMarket), next.position);
  }
}
