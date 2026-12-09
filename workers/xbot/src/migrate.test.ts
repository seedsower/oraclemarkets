import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { migrateLegacyBalances } from "./migrate";
import type { MoneyCtx } from "./money";

const NEW = Keypair.generate().publicKey;
const OLD = Keypair.generate().publicKey;

/** In-memory stand-ins for the Redis hash/set and the custody calls the pass uses. */
function fakeCtx(balances: Record<string, number>, legacyMint: PublicKey | null = OLD) {
  const wallets: Record<string, string> = {};
  const owners: Record<string, PublicKey> = {};
  for (const user of Object.keys(balances)) {
    owners[user] = Keypair.generate().publicKey;
    wallets[user] = JSON.stringify({ pubkey: owners[user].toBase58() });
  }
  const done = new Set<string>();
  const credits: { owner: string; amount: number }[] = [];
  const redis = {
    hgetall: async () => wallets,
    sismember: async (_k: string, m: string) => (done.has(m) ? 1 : 0),
    sadd: async (_k: string, m: string) => done.add(m),
  };
  const custody = {
    mint: NEW,
    cfg: { legacyMint },
    tokenBalance: async (owner: PublicKey, mint: PublicKey) => {
      assert.ok(mint.equals(OLD), "reads the legacy balance");
      const user = Object.keys(owners).find((u) => owners[u].equals(owner))!;
      return balances[user];
    },
    credit: async (owner: PublicKey, amount: number) => {
      credits.push({ owner: owner.toBase58(), amount });
      return "sig";
    },
  };
  const ctx = { custody, store: { redis } } as unknown as MoneyCtx;
  return { ctx, credits, done, owners };
}

test("migration: credits each wallet its legacy balance once, skips empty ones", async () => {
  const { ctx, credits, done, owners } = fakeCtx({ a: 12_500_000, b: 0, c: 3_000_000 });
  await migrateLegacyBalances(ctx);
  assert.deepEqual(
    credits.sort((x, y) => x.amount - y.amount),
    [
      { owner: owners.c.toBase58(), amount: 3_000_000 },
      { owner: owners.a.toBase58(), amount: 12_500_000 },
    ],
  );
  assert.deepEqual([...done].sort(), ["a", "b", "c"], "empty wallets are marked done too");
  await migrateLegacyBalances(ctx);
  assert.equal(credits.length, 2, "a second pass (restart) credits nobody again");
});

test("migration: no legacy mint, nothing to do", async () => {
  const { ctx, credits } = fakeCtx({ a: 5_000_000 }, null);
  await migrateLegacyBalances(ctx);
  assert.equal(credits.length, 0);
});
