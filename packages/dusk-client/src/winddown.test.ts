import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  assertDuskActionAllowed,
  deadlines,
  linkStatusFor,
  loadWinddownConfig,
  stageFor,
} from "./winddown";
import { WD, winddownLink, type WinddownDeps, type WinddownKv } from "./winddown-run";
import { getLink, saveLink, type DuskLink } from "./links";
import { K } from "./store";
import { loadDuskConfig } from "./config";
import type { OmMarketRow } from "./eligibility";

const cfg = loadWinddownConfig({});
const DAY = 86_400;
const NOW = 1_800_000_000;
const pk = () => Keypair.generate().publicKey.toBase58();

test("config: defaults 14/7/3 and ordering enforced", () => {
  assert.deepEqual(cfg, { winddownDays: 14, forceCloseDays: 7, lpExitDays: 3 });
  assert.throws(() => loadWinddownConfig({ DUSK_FORCE_CLOSE_DAYS: "20" }), /≥/);
});

test("stage over time (time travel), resolution wins", () => {
  const end = NOW + 30 * DAY;
  const at = (daysBefore: number) => stageFor(end, end - daysBefore * DAY, false, cfg);
  assert.deepEqual(
    [at(30), at(14.01), at(14), at(7.5), at(7), at(3.5), at(3), at(0.1), at(-1)],
    [
      "active",
      "active",
      "winding_down",
      "winding_down",
      "force_close",
      "force_close",
      "lp_exit",
      "lp_exit",
      "lp_exit",
    ],
  );
  assert.equal(stageFor(end, NOW, true, cfg), "resolved");
  assert.deepEqual(
    ["active", "winding_down", "force_close", "lp_exit", "resolved"].map((s) =>
      linkStatusFor(s as never),
    ),
    ["active", "winding_down", "winding_down", "winding_down", "closed"],
  );
  const dl = deadlines(end, cfg);
  assert.equal(dl.forceClose, new Date((end - 7 * DAY) * 1000).toISOString());
});

test("opening guard: only active links take new exposure; closing always allowed", () => {
  const active = { status: "active" as const };
  const wd = { status: "winding_down" as const };
  const closed = { status: "closed" as const };
  for (const a of [
    "open_leverage",
    "increase_leverage",
    "borrow",
    "deposit_collateral",
    "add_liquidity",
  ] as const) {
    assert.doesNotThrow(() => assertDuskActionAllowed(active, a));
    assert.throws(() => assertDuskActionAllowed(wd, a), /winding down/);
    assert.throws(() => assertDuskActionAllowed(closed, a), /resolved/);
  }
  for (const a of [
    "close_leverage",
    "decrease_leverage",
    "repay",
    "withdraw_collateral",
    "remove_liquidity",
  ] as const) {
    assert.doesNotThrow(() => assertDuskActionAllowed(wd, a));
    assert.doesNotThrow(() => assertDuskActionAllowed(closed, a));
  }
  assert.doesNotThrow(() => assertDuskActionAllowed(wd, "swap"));
  assert.throws(() => assertDuskActionAllowed(closed, "swap"), /resolved/);
});

function memKv() {
  const data = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, string>>();
  const lists = new Map<string, string[]>();
  const st = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!;
  const h = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const kv: WinddownKv = {
    get: async (k) => data.get(k) ?? null,
    set: async (k: string, v: string, ...args: (string | number)[]) => {
      if (args.includes("NX") && data.has(k)) return null;
      data.set(k, v);
      return "OK";
    },
    sadd: async (k, m) => st(k).add(m),
    smembers: async (k) => [...st(k)],
    hgetall: async (k) => Object.fromEntries(h(k)),
    hset: async (k, f, v) => h(k).set(f, v),
    lpush: async (k, v) => (lists.get(k) ?? lists.set(k, []).get(k)!).unshift(v),
    ltrim: async (k, a, b) => lists.set(k, (lists.get(k) ?? []).slice(a, b + 1)),
  };
  return { kv, data, st, h, lists };
}

async function setup(endInDays: number, resolved = false) {
  const m = memKv();
  const link: DuskLink = {
    omMarket: pk(),
    side: "yes",
    duskMarket: pk(),
    srlpMint: pk(),
    baseHlpMint: pk(),
    quoteHlpMint: pk(),
    createdAt: new Date().toISOString(),
    status: "active",
  };
  await saveLink(m.kv, link);
  const row = { endTs: Math.floor(Date.now() / 1000) + endInDays * DAY, resolved } as OmMarketRow;
  const d: WinddownDeps = {
    connection: {} as never,
    kv: m.kv,
    dusk: loadDuskConfig({}),
    cfg,
    omProgramId: new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX"),
    usdcMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
    readMarket: async () => row,
  };
  return { ...m, link, d };
}

const openPos = async (kv: WinddownKv, duskMarket: string, owner: string) => {
  const position = pk();
  await kv.set(
    K.pos(position),
    JSON.stringify({ position, owner, kind: "leverage", status: "open", duskMarket }),
  );
  await kv.sadd(K.open(duskMarket), position);
  return position;
};

test("T−10: link → winding_down, banner state written, nothing queued", async () => {
  const s = await setup(10);
  assert.equal(await winddownLink(s.d, s.link), "winding_down");
  assert.equal((await getLink(s.kv, s.link.omMarket, "yes"))!.status, "winding_down");
  assert.equal(JSON.parse(s.data.get(WD.state(s.link.omMarket, "yes"))!).stage, "winding_down");
  assert.equal(s.h(WD.forceClose).size, 0);
});

test("T−5: custodial positions queued for the xbot, others alerted (once per 6 h)", async () => {
  const s = await setup(5);
  const custodial = pk();
  s.h("xwallets").set("123", JSON.stringify({ pubkey: custodial, secret: "…" }));
  const mine = await openPos(s.kv, s.link.duskMarket, custodial);
  await openPos(s.kv, s.link.duskMarket, pk());
  assert.equal(await winddownLink(s.d, s.link), "force_close");
  assert.deepEqual([...s.h(WD.forceClose).keys()], [mine]);
  const alerts = s.lists.get(WD.alerts)!.map((a) => JSON.parse(a).message as string);
  assert.ok(
    alerts.some((m) => /1 custodial queued for closing, 1 non-custodial/.test(m)),
    alerts.join(" | "),
  );
  const n = s.lists.get(WD.alerts)!.length;
  await winddownLink(s.d, (await getLink(s.kv, s.link.omMarket, "yes"))!);
  assert.equal(s.lists.get(WD.alerts)!.length, n); // deduped
});

test("T−2 without operator keys: status + alerts only, no LP exit attempted", async () => {
  const s = await setup(2);
  assert.equal(await winddownLink(s.d, s.link), "lp_exit");
  assert.equal(s.data.has(WD.exit(s.link.omMarket, "yes")), false);
});

test("resolved: link closed, final state recorded, open positions raise an error alert", async () => {
  const s = await setup(-1, true);
  await openPos(s.kv, s.link.duskMarket, pk());
  assert.equal(await winddownLink(s.d, s.link), "resolved");
  assert.equal((await getLink(s.kv, s.link.omMarket, "yes"))!.status, "closed");
  assert.equal(JSON.parse(s.data.get(WD.final(s.link.duskMarket))!).openPositions, 1);
  assert.ok(s.lists.get(WD.alerts)!.some((a) => JSON.parse(a).level === "error"));
});
