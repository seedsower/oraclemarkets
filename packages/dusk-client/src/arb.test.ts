import { test } from "node:test";
import assert from "node:assert/strict";
import {
  executeArb,
  gap,
  inWinddown,
  loadArbConfig,
  planArb,
  unwindInventory,
  type ArbPorts,
} from "./arb";
import { swapIn, type Pool } from "./jump-sim";

const cfg = loadArbConfig({});

/** Two CPMM venues (x = outcome, y = USDC, human units), fees in bps; amounts raw (6 dp). */
function venues(dusk: Pool, pm: Pool, opts: { failLeg2?: boolean } = {}) {
  const price = (p: Pool) => p.y / p.x;
  const quote = (p: Pool, side: "usdc" | "yes", raw: bigint, fee: number) => {
    const c = { ...p };
    const out = swapIn(c, side, Number(raw) / 1e6, fee);
    return { out: BigInt(Math.floor(out * 1e6)), priceAfter: price(c) };
  };
  const exec = (p: Pool, side: "usdc" | "yes", raw: bigint, fee: number) => {
    const out = swapIn(p, side, Number(raw) / 1e6, fee);
    return { signature: `sig${Math.random()}`, got: BigInt(Math.floor(out * 1e6)) };
  };
  let calls = 0;
  const ports: ArbPorts = {
    pmPrice: async () => price(pm),
    duskPrice: async () => price(dusk),
    previewDuskBuy: async (u) => quote(dusk, "usdc", u, 30),
    previewDuskSell: async (o) => quote(dusk, "yes", o, 30),
    quotePmBuy: async (u) => quote(pm, "usdc", u, 100),
    quotePmSell: async (o) => quote(pm, "yes", o, 100),
    duskBuy: async (u) => (calls++, exec(dusk, "usdc", u, 30)),
    duskSell: async (o) => {
      if (opts.failLeg2) throw new Error("blockhash expired");
      return exec(dusk, "yes", o, 30);
    },
    pmBuy: async (u) => (calls++, exec(pm, "usdc", u, 100)),
    pmSell: async (o) => {
      if (opts.failLeg2) throw new Error("blockhash expired");
      return exec(pm, "yes", o, 100);
    },
  };
  return { ports, dusk, pm, price, calls: () => calls };
}

test("config defaults (spec)", () => {
  assert.deepEqual(
    [cfg.bandBps, cfg.maxTradeUsdc, cfg.dailyBudgetUsdc, cfg.winddownDays],
    [150, 25, 100, 14],
  );
});

test("gap: threshold = pm fee + Dusk fee + band; direction from which venue is cheaper", () => {
  assert.deepEqual(gap(0.5, 0.5, 100, 30, 150), {
    gapBps: 0,
    thresholdBps: 280,
    direction: "buy-pm-sell-dusk",
    act: false,
  });
  assert.equal(gap(0.5, 0.514, 100, 30, 150).act, false); // 280 bps: not more than the threshold
  const g = gap(0.5, 0.45, 100, 30, 150);
  assert.deepEqual([g.gapBps, g.direction, g.act], [1000, "buy-dusk-sell-pm", true]);
  assert.equal(gap(0.5, 0.56, 100, 30, 150).direction, "buy-pm-sell-dusk");
});

test("cheap Dusk: buy there, sell on pm-AMM; profit positive; Dusk not pushed past pm", async () => {
  const v = venues({ x: 400, y: 160 }, { x: 4000, y: 2000 }); // dusk 0.40, pm 0.50
  const plan = await planArb(v.ports, "buy-dusk-sell-pm", 0.5, 0.4, 100, cfg);
  assert.ok(
    "profit" in plan && plan.profit > 0n,
    JSON.stringify(plan, (_k, x) => (typeof x === "bigint" ? x.toString() : x)),
  );
  assert.ok((await v.ports.previewDuskBuy(plan.usdcIn)).priceAfter <= 0.5);
  const r = await executeArb(v.ports, plan, cfg);
  assert.ok(BigInt(r.profit) > 0n && r.signatures.length === 2 && !r.inventory);
  assert.ok(v.price(v.dusk) > 0.4 && v.price(v.dusk) <= 0.5); // moved toward pm
});

test("dear Dusk: buy on pm-AMM, sell on Dusk", async () => {
  const v = venues({ x: 300, y: 180 }, { x: 4000, y: 2000 }); // dusk 0.60, pm 0.50
  const plan = await planArb(v.ports, "buy-pm-sell-dusk", 0.5, 0.6, 100, cfg);
  assert.ok("profit" in plan && plan.profit > 0n);
  const r = await executeArb(v.ports, plan, cfg);
  assert.ok(BigInt(r.profit) > 0n);
  assert.ok(v.price(v.dusk) < 0.6);
});

test("budget and profit floor", async () => {
  const v = venues({ x: 400, y: 160 }, { x: 4000, y: 2000 });
  assert.deepEqual(await planArb(v.ports, "buy-dusk-sell-pm", 0.5, 0.4, 0.005, cfg), {
    skip: "daily arb budget used",
  });
  const small = await planArb(v.ports, "buy-dusk-sell-pm", 0.5, 0.4, 3, cfg);
  assert.ok("usdcIn" in small && small.usdcIn <= 3_000_000n);
  const flat = venues({ x: 400, y: 200 }, { x: 4000, y: 2000 }); // same price: fees make every size a loss
  assert.match(
    ((await planArb(flat.ports, "buy-dusk-sell-pm", 0.5, 0.5, 100, cfg)) as { skip: string }).skip,
    /no size/,
  );
});

test("failed leg 2 leaves inventory; unwind sells it on the better venue", async () => {
  const v = venues({ x: 400, y: 160 }, { x: 4000, y: 2000 }, { failLeg2: true });
  const plan = await planArb(v.ports, "buy-dusk-sell-pm", 0.5, 0.4, 100, cfg);
  assert.ok("usdcIn" in plan);
  const r = await executeArb(v.ports, plan, cfg);
  assert.ok(r.inventory && BigInt(r.inventory) > 0n);
  assert.match(r.error!, /blockhash/);
  assert.equal(BigInt(r.profit), -plan.usdcIn);
  const ok = venues({ x: 400, y: 160 }, { x: 4000, y: 2000 });
  const u = await unwindInventory(ok.ports, BigInt(r.inventory!), cfg);
  assert.equal(u.venue, "pm"); // pm pays 0.5 vs Dusk 0.4
  assert.ok(u.got > 0n);
});

test("wind-down window", () => {
  const now = 1_800_000_000;
  assert.equal(inWinddown(now + 15 * 86_400, now, cfg), false);
  assert.equal(inWinddown(now + 14 * 86_400, now, cfg), true);
});
