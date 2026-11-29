/**
 * Index Dusk events for linked markets into Redis (see store.ts).
 *
 * Per linked Dusk market: page `getSignaturesForAddress` back to the stored
 * cursor, then process oldest → newest, saving the cursor after each
 * transaction (a crash re-reads at most one). Failed transactions are skipped.
 * Closed links aren't indexed.
 */
import type { Connection, PublicKey, VersionedTransactionResponse } from "@solana/web3.js";
import { EVENT_IX_TAG, reduceEvent, type DecodedEvent, type EventContext } from "./events";
import type { DuskLink, LinkKv } from "./links";
import { listLinks } from "./links";
import { applyOps, K, type StoreKv } from "./store";
import type { DuskConfig } from "./config";
import { loadDuskSdk } from "./sdk";

export interface EventDecoder {
  decode(base64: string): DecodedEvent | null;
}

export interface IndexDeps {
  connection: Pick<Connection, "getSignaturesForAddress" | "getTransaction">;
  kv: StoreKv & LinkKv;
  programId: PublicKey;
  decoder: EventDecoder;
  bs58decode(s: string): Uint8Array;
  log?: (msg: string, extra?: object) => void;
}

/** Dusk CPI events in one transaction, in execution order. */
export function eventsInTransaction(
  tx: VersionedTransactionResponse,
  d: Pick<IndexDeps, "programId" | "decoder" | "bs58decode">,
): DecodedEvent[] {
  const keys = tx.transaction.message.getAccountKeys({
    accountKeysFromLookups: tx.meta?.loadedAddresses,
  });
  const out: DecodedEvent[] = [];
  for (const group of tx.meta?.innerInstructions ?? [])
    for (const ix of group.instructions) {
      if (!keys.get(ix.programIdIndex)?.equals(d.programId)) continue;
      const data = Buffer.from(d.bs58decode(ix.data));
      if (data.length <= 8 || !data.subarray(0, 8).equals(EVENT_IX_TAG)) continue;
      const ev = d.decoder.decode(data.subarray(8).toString("base64"));
      if (ev) out.push(ev);
    }
  return out;
}

/** New signatures since the cursor, oldest first (capped). */
async function newSignatures(d: IndexDeps, market: PublicKey, until: string | null, max: number) {
  const sigs: { signature: string; slot: number; err: unknown; blockTime?: number | null }[] = [];
  let before: string | undefined;
  while (sigs.length < max) {
    const limit = Math.min(1000, max - sigs.length);
    const page = await d.connection.getSignaturesForAddress(
      market,
      { until: until ?? undefined, before, limit },
      "confirmed",
    );
    sigs.push(...page);
    if (page.length < limit) break;
    before = page[page.length - 1]!.signature;
  }
  return sigs.reverse();
}

export async function indexMarket(d: IndexDeps, link: DuskLink, max = 200): Promise<number> {
  const { PublicKey } = await import("@solana/web3.js");
  const market = new PublicKey(link.duskMarket);
  const cursorKey = K.cursor(link.duskMarket);
  const sigs = await newSignatures(d, market, await d.kv.get(cursorKey), max);
  let n = 0;
  for (const s of sigs) {
    if (!s.err) {
      const tx = await d.connection.getTransaction(s.signature, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (tx && !tx.meta?.err) {
        const ctx: EventContext = {
          duskMarket: link.duskMarket,
          omMarket: link.omMarket,
          side: link.side,
          signature: s.signature,
          slot: s.slot,
          at: new Date((s.blockTime ?? Date.now() / 1000) * 1000).toISOString(),
        };
        const ops = eventsInTransaction(tx, d).flatMap((e) => reduceEvent(e, ctx));
        await applyOps(d.kv, ops);
        n += ops.length;
      }
    }
    await d.kv.set(cursorKey, s.signature);
  }
  if (sigs.length) d.log?.("dusk index", { market: link.duskMarket, txs: sigs.length, ops: n });
  return sigs.length;
}

/** One pass over every active / winding-down link. A failing market doesn't stop the others. */
export async function indexAll(
  d: IndexDeps,
  maxPerMarket = 200,
): Promise<{ markets: number; txs: number; errors: number }> {
  const links = (
    await listLinks(d.kv, (key, e) => d.log?.("bad dusk link", { key, error: String(e) }))
  ).filter((l) => l.status !== "closed");
  let txs = 0;
  let errors = 0;
  for (const link of links) {
    try {
      txs += await indexMarket(d, link, maxPerMarket);
    } catch (e) {
      errors++;
      d.log?.("dusk index failed", {
        market: link.duskMarket,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { markets: links.length, txs, errors };
}

/** Real decoder + bs58 from the Dusk SDK's IDL, for the configured program. */
export async function sdkDecoder(cfg: DuskConfig) {
  const anchor = await import("@coral-xyz/anchor");
  const sdk = await loadDuskSdk(cfg);
  const { PublicKey } = await import("@solana/web3.js");
  const coder = new anchor.BorshCoder(sdk.duskIdl(new PublicKey(cfg.programId)) as never);
  return {
    decoder: { decode: (b64: string) => coder.events.decode(b64) as DecodedEvent | null },
    bs58decode: (s: string) => anchor.utils.bytes.bs58.decode(s),
  };
}
