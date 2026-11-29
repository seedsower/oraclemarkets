import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { DUSK_PROGRAMS, loadDuskConfig } from "./config";
import {
  canTransition,
  getLink,
  listLinks,
  saveLink,
  setLinkStatus,
  type DuskLink,
  type LinkKv,
} from "./links";
import { healthBps, reduceEvent, type EventContext } from "./events";
import { applyOps, K, mergePosition, type PositionRecord, type StoreKv } from "./store";

const pk = () => Keypair.generate().publicKey.toBase58();
const DEV = DUSK_PROGRAMS.devnet;
const MAIN = DUSK_PROGRAMS["mainnet-beta"];

test("config: off by default, devnet IDs, mainnet refused, cluster/program mismatch refused", () => {
  const c = loadDuskConfig({});
  assert.deepEqual(
    [c.enabled, c.cluster, c.programId, c.delegateProgramId],
    [false, "devnet", DEV.programId, DEV.delegateProgramId],
  );
  assert.equal(loadDuskConfig({ DUSK_ENABLED: "true" }).enabled, true);
  assert.throws(() => loadDuskConfig({ DUSK_CLUSTER: "mainnet-beta" }), /refused/);
  assert.equal(
    loadDuskConfig({ DUSK_CLUSTER: "mainnet-beta", DUSK_ALLOW_MAINNET: "true" }).programId,
    MAIN.programId,
  );
  assert.throws(() => loadDuskConfig({ DUSK_PROGRAM_ID: MAIN.programId }), /other cluster/);
  assert.throws(() => loadDuskConfig({ DUSK_CLUSTER: "testnet" }), /DUSK_CLUSTER/);
  assert.throws(() => loadDuskConfig({ DUSK_CLUSTER: "localnet" }), /required on localnet/);
});

function memKv() {
  const data = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const lists = new Map<string, string[]>();
  const st = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!;
  const kv: LinkKv & StoreKv = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => data.set(k, v),
    sadd: async (k, m) => st(k).add(m),
    srem: async (k, m) => st(k).delete(m),
    smembers: async (k) => [...st(k)],
    lpush: async (k, v) => (lists.get(k) ?? lists.set(k, []).get(k)!).unshift(v),
    ltrim: async (k, a, b) => lists.set(k, (lists.get(k) ?? []).slice(a, b + 1)),
  };
  return { kv, data, sets: st, lists };
}

const link = (over: Partial<DuskLink> = {}): DuskLink => ({
  omMarket: pk(),
  side: "yes",
  duskMarket: pk(),
  srlpMint: pk(),
  baseHlpMint: pk(),
  quoteHlpMint: pk(),
  createdAt: "2026-11-29T00:00:00.000Z",
  status: "active",
  ...over,
});

test("links: save/get/list, validation, forward-only status", async () => {
  const { kv, data } = memKv();
  const l = link();
  await saveLink(kv, l);
  assert.deepEqual(await getLink(kv, l.omMarket, "yes"), l);
  assert.equal(await getLink(kv, l.omMarket, "no"), null);
  await assert.rejects(saveLink(kv, link({ duskMarket: "nope" })), /duskMarket/);
  data.set("dusk:link:bad:yes", "{}");
  await kv.sadd("dusk:links", "dusk:link:bad:yes");
  const bad: string[] = [];
  assert.equal((await listLinks(kv, (k) => bad.push(k))).length, 1);
  assert.deepEqual(bad, ["dusk:link:bad:yes"]);
  assert.equal(canTransition("active", "winding_down"), true);
  assert.equal(canTransition("winding_down", "active"), false);
  assert.equal(canTransition("closed", "closed"), true);
  await setLinkStatus(kv, l.omMarket, "yes", "winding_down");
  await setLinkStatus(kv, l.omMarket, "yes", "closed");
  await assert.rejects(setLinkStatus(kv, l.omMarket, "yes", "active"), /not allowed/);
});

const ctx = (slot: number, duskMarket: string): EventContext => ({
  duskMarket,
  omMarket: "OM",
  side: "yes",
  signature: `sig${slot}`,
  slot,
  at: new Date(slot * 1000).toISOString(),
});
const bn = (n: number | string) => ({ toString: () => String(n) }); // BN / PublicKey stand-in

test("reducer + store: leverage open → close; borrow deposit → debt → withdraw(closed)", async () => {
  const { kv, data, sets } = memKv();
  const m = pk();
  const owner = pk();
  const lev = pk();
  const bor = pk();
  const run = (name: string, d: Record<string, unknown>, slot: number) =>
    applyOps(kv, reduceEvent({ name, data: { market: bn(m), ...d } }, ctx(slot, m)));
  await run(
    "LeveragePositionOpened",
    {
      position: bn(lev),
      owner: bn(owner),
      collateral_amount: bn(2169400),
      debt_amount: bn(500000),
      debt_shares: bn(1),
      multiplier_bps: bn(20000),
    },
    10,
  );
  let r = JSON.parse(data.get(K.pos(lev))!) as PositionRecord;
  assert.deepEqual(
    [r.kind, r.status, r.collateral!.collateral_amount, r.debt!.debt_amount, r.multiplierBps],
    ["leverage", "open", "2169400", "500000", "20000"],
  );
  assert.ok(sets(K.open(m)).has(lev) && sets(K.owner(owner)).has(lev));
  await run("LeveragePositionClosed", { position: bn(lev), owner: bn(owner) }, 11);
  r = JSON.parse(data.get(K.pos(lev))!) as PositionRecord;
  assert.equal(r.status, "closed");
  assert.equal(r.openedAt, new Date(10_000).toISOString());
  assert.ok(!sets(K.open(m)).has(lev));
  await run(
    "MarketCollateralDeposited",
    { position: bn(bor), owner: bn(owner), base_collateral: bn(4000000), quote_collateral: bn(0) },
    12,
  );
  await run(
    "MarketDebtUpdated",
    {
      position: bn(bor),
      owner: bn(owner),
      fixed_base_debt: bn(0),
      fixed_quote_debt: bn(157000),
      base_debt_health_bps: bn("18446744073709551615"),
      quote_debt_health_bps: bn(21000),
    },
    13,
  );
  r = JSON.parse(data.get(K.pos(bor))!) as PositionRecord;
  assert.deepEqual(
    [
      r.kind,
      r.collateral!.base_collateral,
      r.debt!.fixed_quote_debt,
      r.healthBps!.base,
      r.healthBps!.quote,
    ],
    ["borrow", "4000000", "157000", null, 21000],
  );
  await run(
    "MarketCollateralWithdrawn",
    {
      position: bn(bor),
      owner: bn(owner),
      base_collateral: bn(0),
      quote_collateral: bn(0),
      closed: true,
    },
    14,
  );
  const closed = JSON.parse(data.get(K.pos(bor))!) as PositionRecord;
  assert.equal(closed.status, "closed");
  assert.deepEqual([closed.collateral!.base_collateral, closed.debt!.fixed_quote_debt], ["0", "0"]);
  assert.equal(sets(K.open(m)).size, 0);
});

test("liquidations are listed; other markets' events in the same tx are ignored; older events don't overwrite", async () => {
  const { kv, data, lists } = memKv();
  const m = pk();
  const pos = pk();
  await applyOps(
    kv,
    reduceEvent(
      {
        name: "LeveragePositionLiquidated",
        data: {
          market: bn(m),
          position: bn(pos),
          owner: bn("o"),
          liquidator: bn("l"),
          debt_repaid: bn(5),
          socialized_loss: bn(2),
        },
      },
      ctx(20, m),
    ),
  );
  assert.equal(JSON.parse(data.get(K.pos(pos))!).status, "liquidated");
  const rec = JSON.parse(lists.get(K.liq(m))![0]!);
  assert.deepEqual([rec.kind, rec.socialized_loss, rec.signature], ["leverage", "2", "sig20"]);
  assert.deepEqual(
    reduceEvent(
      { name: "LeveragePositionOpened", data: { market: bn(pk()), position: bn(pos) } },
      ctx(21, m),
    ),
    [],
  );
  const stale = reduceEvent(
    { name: "LeveragePositionUpdated", data: { market: bn(m), position: bn(pos), owner: bn("o") } },
    ctx(5, m),
  )[0]!;
  assert.equal(mergePosition(JSON.parse(data.get(K.pos(pos))!), stale as never), null);
  assert.equal(healthBps(bn("18446744073709551615")), null);
});
