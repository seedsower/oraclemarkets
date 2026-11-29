/**
 * OM market ↔ Dusk market links (Redis).
 *
 *   dusk:link:<omMarketPubkey>:<yes|no>  JSON DuskLink
 *   dusk:links                           set of those keys (for listing)
 *
 * Status only moves forward: active → winding_down → closed (Phase 4 drives it).
 */
import { PublicKey } from "@solana/web3.js";

export type OutcomeSide = "yes" | "no";
export type LinkStatus = "active" | "winding_down" | "closed";

export interface DuskLink {
  omMarket: string;
  side: OutcomeSide;
  duskMarket: string;
  srlpMint: string;
  baseHlpMint: string;
  quoteHlpMint: string;
  createdAt: string;
  status: LinkStatus;
  /** Launch parameters as created (Phase 2 records them). */
  params?: Record<string, unknown>;
}

export const LINKS_KEY = "dusk:links";
export const linkKey = (omMarket: string, side: OutcomeSide) => `dusk:link:${omMarket}:${side}`;

const ORDER: LinkStatus[] = ["active", "winding_down", "closed"];

/** Forward-only (staying put is allowed): a closed link never reopens. */
export function canTransition(from: LinkStatus, to: LinkStatus): boolean {
  return ORDER.indexOf(to) >= ORDER.indexOf(from);
}

const isPubkey = (v: unknown) => {
  try {
    return typeof v === "string" && new PublicKey(v).toBase58() === v;
  } catch {
    return false;
  }
};

/** Throws on anything malformed (it's read by keepers that move money). */
export function validateLink(l: DuskLink): DuskLink {
  for (const k of ["omMarket", "duskMarket", "srlpMint", "baseHlpMint", "quoteHlpMint"] as const)
    if (!isPubkey(l[k])) throw new Error(`dusk link: ${k} is not a public key`);
  if (l.side !== "yes" && l.side !== "no") throw new Error("dusk link: side must be yes or no");
  if (!ORDER.includes(l.status)) throw new Error(`dusk link: bad status ${String(l.status)}`);
  if (Number.isNaN(Date.parse(l.createdAt))) throw new Error("dusk link: createdAt is not a date");
  return l;
}

export interface LinkKv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
  sadd(key: string, member: string): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
}

export async function saveLink(kv: LinkKv, link: DuskLink): Promise<void> {
  validateLink(link);
  const key = linkKey(link.omMarket, link.side);
  await kv.set(key, JSON.stringify(link));
  await kv.sadd(LINKS_KEY, key);
}

export async function getLink(
  kv: LinkKv,
  omMarket: string,
  side: OutcomeSide,
): Promise<DuskLink | null> {
  const raw = await kv.get(linkKey(omMarket, side));
  return raw ? validateLink(JSON.parse(raw) as DuskLink) : null;
}

/** Every valid link; a malformed record is skipped (and reported), never thrown. */
export async function listLinks(
  kv: LinkKv,
  onBad?: (key: string, e: unknown) => void,
): Promise<DuskLink[]> {
  const out: DuskLink[] = [];
  for (const key of (await kv.smembers(LINKS_KEY)).sort()) {
    const raw = await kv.get(key);
    if (!raw) continue;
    try {
      out.push(validateLink(JSON.parse(raw) as DuskLink));
    } catch (e) {
      onBad?.(key, e);
    }
  }
  return out;
}

export async function setLinkStatus(
  kv: LinkKv,
  omMarket: string,
  side: OutcomeSide,
  status: LinkStatus,
) {
  const link = await getLink(kv, omMarket, side);
  if (!link) throw new Error(`no dusk link for ${omMarket}:${side}`);
  if (!canTransition(link.status, status))
    throw new Error(`dusk link ${omMarket}:${side}: ${link.status} → ${status} not allowed`);
  await saveLink(kv, { ...link, status });
  return { ...link, status };
}
