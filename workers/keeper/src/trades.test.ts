import { test } from "node:test";
import assert from "node:assert/strict";
import type { ParsedTransactionWithMeta } from "@solana/web3.js";
import { parseTrades, type MintIndex } from "./trades";

const PROGRAM = "97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX";
const USDC = "usdcMint";
const mints: MintIndex = new Map([
  ["yesMint", { market: "M1", side: "yes", collateral: USDC }],
  ["noMint", { market: "M1", side: "no", collateral: USDC }],
]);

type Bal = { owner: string; mint: string; amount: number; i: number };
function tx(names: string[], pre: Bal[], post: Bal[], err: unknown = null) {
  const bal = (b: Bal) => ({
    accountIndex: b.i,
    owner: b.owner,
    mint: b.mint,
    uiTokenAmount: { amount: String(b.amount) },
  });
  return {
    blockTime: 1_800_000_000,
    meta: {
      err,
      preTokenBalances: pre.map(bal),
      postTokenBalances: post.map(bal),
      logMessages: [
        "Program ComputeBudget111111111111111111111111111111 invoke [1]",
        "Program ComputeBudget111111111111111111111111111111 success",
        `Program ${PROGRAM} invoke [1]`,
        ...names.map((n) => `Program log: Instruction: ${n}`),
        `Program ${PROGRAM} success`,
      ],
    },
  } as unknown as ParsedTransactionWithMeta;
}

test("a buy: YES up, USDC down", () => {
  const t = tx(
    ["Swap"],
    [{ owner: "alice", mint: USDC, amount: 10_000_000, i: 1 }],
    [
      { owner: "alice", mint: USDC, amount: 5_000_000, i: 1 },
      { owner: "alice", mint: "yesMint", amount: 8_000_000, i: 2 },
      { owner: "dao", mint: USDC, amount: 50_000, i: 3 },
    ],
  );
  assert.deepEqual(parseTrades("s1", t, PROGRAM, mints), [
    {
      market: "M1",
      row: {
        sig: "s1",
        t: 1_800_000_000,
        wallet: "alice",
        side: "yes",
        kind: "buy",
        shares: 8_000_000,
        usdc: 5_000_000,
      },
    },
  ]);
});

test("a sell: NO down, USDC up", () => {
  const t = tx(
    ["Swap"],
    [
      { owner: "bob", mint: USDC, amount: 0, i: 1 },
      { owner: "bob", mint: "noMint", amount: 4_000_000, i: 2 },
    ],
    [
      { owner: "bob", mint: USDC, amount: 1_500_000, i: 1 },
      { owner: "bob", mint: "noMint", amount: 0, i: 2 },
    ],
  );
  const [r] = parseTrades("s2", t, PROGRAM, mints);
  assert.equal(r?.row.kind, "sell");
  assert.equal(r?.row.side, "no");
  assert.equal(r?.row.shares, 4_000_000);
  assert.equal(r?.row.usdc, 1_500_000);
});

test("seeding (deposit + swap), failed txs, YES↔NO swaps and other programs are not trades", () => {
  const buy = (names: string[], err: unknown = null) =>
    tx(
      names,
      [{ owner: "a", mint: USDC, amount: 10, i: 1 }],
      [
        { owner: "a", mint: USDC, amount: 5, i: 1 },
        { owner: "a", mint: "yesMint", amount: 8, i: 2 },
      ],
      err,
    );
  assert.equal(parseTrades("x", buy(["DepositLiquidity", "Swap"]), PROGRAM, mints).length, 0);
  assert.equal(
    parseTrades("x", buy(["Swap"], { InstructionError: [0, "x"] }), PROGRAM, mints).length,
    0,
  );
  const convert = tx(
    ["Swap"],
    [{ owner: "a", mint: "yesMint", amount: 10, i: 1 }],
    [
      { owner: "a", mint: "yesMint", amount: 0, i: 1 },
      { owner: "a", mint: "noMint", amount: 9, i: 2 },
    ],
  );
  assert.equal(parseTrades("x", convert, PROGRAM, mints).length, 0);
  const unknownMint = tx(
    ["Swap"],
    [{ owner: "a", mint: USDC, amount: 10, i: 1 }],
    [
      { owner: "a", mint: USDC, amount: 5, i: 1 },
      { owner: "a", mint: "otherMint", amount: 8, i: 2 },
    ],
  );
  assert.equal(parseTrades("x", unknownMint, PROGRAM, mints).length, 0);
});
