import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  eligibility,
  exactSeed,
  loadLaunchConfig,
  planLaunch,
  type OmMarketRow,
} from "./eligibility";
import {
  ELIGIBLE_KEY,
  LAUNCH_REQUESTS,
  launchKey,
  processLaunchRequests,
  runLaunch,
  writeEligibility,
  type LaunchDeps,
  type LaunchKv,
} from "./launch";
import { saveLink } from "./links";
import { loadDuskConfig } from "./config";

const NOW = 1_800_000_000;
const pk = () => Keypair.generate().publicKey.toBase58();
/** lEff for a pool worth `usdc` at price 0.5: V = lEff·φ(0) ≈ 0.3989·lEff (raw, 6 dp). */
const lEffFor = (usdc: number) => (usdc * 1e6) / 0.3989422804;
/** A P = 0.5 market; reserves follow lEff (x = y = lEff·φ(0)). */
const row = (over: Partial<OmMarketRow> = {}): OmMarketRow => {
  const lEff = over.lEff ?? lEffFor(5000);
  const r = lEff * 0.3989422804;
  return {
    publicKey: pk(),
    marketId: 1,
    name: "Q?",
    price: 0.5,
    reserveYes: r,
    reserveNo: r,
    endTs: NOW + 60 * 86_400,
    group: "",
    resolved: false,
    ...over,
    lEff,
  };
};
const cfg = loadLaunchConfig({});

test("launch config defaults (spec)", () => {
  assert.deepEqual(
    [
      cfg.minDaysToExpiry,
      cfg.minPrice,
      cfg.maxPrice,
      cfg.minPmLiquidityUsdc,
      cfg.seedUsdc,
      cfg.maxTotalSeedUsdc,
    ],
    [45, 0.15, 0.85, 1000, 200, 1000],
  );
});

test("eligibility: each rule, both sides", () => {
  assert.equal(eligibility(row(), "yes", cfg, NOW).eligible, true);
  const r = (o: Partial<OmMarketRow>, side: "yes" | "no" = "yes") =>
    eligibility(row(o), side, cfg, NOW).reasons.join(" | ");
  assert.match(r({ endTs: NOW + 44 * 86_400 }), /to expiry/);
  assert.match(r({ price: 0.9 }), /outside/);
  assert.equal(
    eligibility(row({ price: 0.9 }), "no", cfg, NOW).reasons.some((x) => /outside/.test(x)),
    true,
  ); // NO = 10%
  assert.equal(eligibility(row({ price: 0.8 }), "no", cfg, NOW).eligible, true); // NO = 20%
  assert.match(r({ lEff: lEffFor(500) }), /liquidity/);
  assert.match(r({ group: pk() }), /group leg/);
  assert.match(r({ resolved: true }), /resolved/);
  const e = eligibility(row(), "yes", cfg, NOW);
  assert.ok(Math.abs(e.liquidityUsdc - 5000) < 1, String(e.liquidityUsdc));
});

test("planLaunch: total-seed cap and pm-AMM impact guard", () => {
  assert.match((planLaunch(row(), "yes", cfg, 900) as { refuse: string }).refuse, /MAX_TOTAL_SEED/);
  const deep = planLaunch(row({ lEff: lEffFor(50_000) }), "yes", cfg, 0);
  assert.ok(
    "buyRaw" in deep && deep.buyRaw === 100_000_000 && deep.impactBps <= 300,
    JSON.stringify(deep),
  );
  assert.ok(deep.expectedOut > 150e6 && deep.expectedOut < 200e6); // ~1.97 YES per USDC at 0.5, minus fee
  const shallow = planLaunch(row({ lEff: lEffFor(60) }), "yes", cfg, 0);
  assert.match((shallow as { refuse: string }).refuse, /would move pm-AMM/);
});

test("exactSeed: whole tokens, integer quote, quote·1e9/base == nad exactly", () => {
  for (const [held, price] of [
    [18_550_581n, 0.441111375],
    [8_000_000n, 0.3974661],
    [123_456_789n, 0.7],
  ] as const) {
    const s = exactSeed(held, price);
    assert.equal(s.base % 1_000_000n, 0n);
    assert.ok(s.base <= held);
    assert.equal((s.quote * 1_000_000_000n) % s.base, 0n);
    assert.equal((s.quote * 1_000_000_000n) / s.base, s.nad);
  }
  assert.equal(exactSeed(999_999n, 0.5).base, 0n);
});

function memKv() {
  const data = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, string>>();
  const h = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const kv: LaunchKv = {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => data.set(k, v),
    sadd: async (k, m) => (sets.get(k) ?? sets.set(k, new Set()).get(k)!).add(m),
    smembers: async (k) => [...(sets.get(k) ?? [])],
    hgetall: async (k) => Object.fromEntries(h(k)),
    hdel: async (k, f) => h(k).delete(f),
  };
  return { kv, data, h };
}

const deps = (kv: LaunchKv, readMarket: LaunchDeps["readMarket"]): LaunchDeps => ({
  connection: {} as never,
  kv,
  dusk: loadDuskConfig({}),
  cfg,
  operator: Keypair.generate(),
  treasury: Keypair.generate(),
  omProgramId: new PublicKey("97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX"),
  usdcMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  readMarket,
});

test("runLaunch: refuses an ineligible market before any transaction, and records why", async () => {
  const { kv, data } = memKv();
  const m = row({ endTs: Math.floor(Date.now() / 1000) + 10 * 86_400 });
  const r = await runLaunch(
    deps(kv, async () => m),
    m.publicKey,
    "yes",
    "admin",
  );
  assert.equal(r.status, "failed");
  assert.match(r.error!, /not eligible: .*to expiry/);
  assert.equal(JSON.parse(data.get(launchKey(m.publicKey, "yes"))!).status, "failed");
});

test("runLaunch: an already-linked side is a no-op; requests are consumed one at a time", async () => {
  const { kv, h } = memKv();
  const om = pk();
  await saveLink(kv, {
    omMarket: om,
    side: "yes",
    duskMarket: pk(),
    srlpMint: pk(),
    baseHlpMint: pk(),
    quoteHlpMint: pk(),
    createdAt: new Date().toISOString(),
    status: "active",
  });
  let reads = 0;
  const d = deps(kv, async () => (reads++, row()));
  assert.equal((await runLaunch(d, om, "yes", "a")).error, "already linked");
  h(LAUNCH_REQUESTS).set(`${om}:yes`, JSON.stringify({ by: "a" }));
  h(LAUNCH_REQUESTS).set(`${pk()}:sideways`, "{}");
  await processLaunchRequests(d);
  assert.equal(h(LAUNCH_REQUESTS).size, 1);
  assert.equal(await processLaunchRequests(d), null); // bad side: dropped
  assert.equal(h(LAUNCH_REQUESTS).size, 0);
  assert.equal(reads, 0); // the linked side never re-read the market
});

test("writeEligibility: both sides of open markets, linked flagged", async () => {
  const { kv, data } = memKv();
  const a = row();
  const old = row({ endTs: NOW - 1 });
  await saveLink(kv, {
    omMarket: a.publicKey,
    side: "no",
    duskMarket: pk(),
    srlpMint: pk(),
    baseHlpMint: pk(),
    quoteHlpMint: pk(),
    createdAt: new Date().toISOString(),
    status: "active",
    params: { seedUsdc: 200 },
  });
  const n = await writeEligibility(kv, [a, old], cfg, NOW);
  const snap = JSON.parse(data.get(ELIGIBLE_KEY)!);
  assert.equal(snap.items.length, 2);
  assert.equal(n, 2);
  assert.equal(snap.committedSeedUsdc, 200);
  assert.deepEqual(
    snap.items.map((i: { side: string; linked: boolean }) => [i.side, i.linked]),
    [
      ["yes", false],
      ["no", true],
    ],
  );
});

test("runLaunch: a record with a purchase resumes without re-checking or buying again", async () => {
  const { kv, data } = memKv();
  const om = pk();
  data.set(
    launchKey(om, "yes"),
    JSON.stringify({
      omMarket: om,
      side: "yes",
      status: "failed",
      requestedBy: "a",
      startedAt: "x",
      updatedAt: "x",
      steps: [],
      bought: "164591986",
      buyPrice: 0.6129,
    }),
  );
  let reads = 0;
  // The fake connection throws on first use: the point is what happens before that.
  const r = await runLaunch(
    deps(kv, async () => (reads++, row())),
    om,
    "yes",
    "a",
  );
  assert.equal(reads, 0);
  assert.equal(r.status, "failed");
  assert.equal((r as { bought?: string }).bought, "164591986"); // kept for the next attempt
});
