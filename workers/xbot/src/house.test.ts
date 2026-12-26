import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, type PublicKey } from "@solana/web3.js";
import type { BetVaultView } from "@pm-amm/sdk";
import type { BetCtx } from "./bet-actions";
import type { Challenge } from "./challenge-store";
import { FakeRedis } from "./fake-redis.test-util";
import { featureFrom } from "./features";
import {
  HOUSE_USER_ID,
  houseReply,
  houseStake,
  houseWindowOpen,
  type HouseConfig,
  type VaultCheck,
} from "./house";
import { Store } from "./store";

const BOT = "3XbFYs3F7NtSNsDwQupETJAwwGr7by3uWQeyixZtpsp8";
const MINT = "FjaWCSevab6w7KqZqg8fd7NVc9zED5BusXvCp7x3xv1Q";
const NOW = 1_800_000_000;
const $ = (usd: number) => usd * 1e6;

const cfg = (mode = "true", ids = "111"): HouseConfig => ({
  feature: featureFrom(
    { HOUSE_COUNTERPARTY_ENABLED: mode, FEATURE_ALLOWLIST_X_IDS: ids },
    "HOUSE_COUNTERPARTY_ENABLED",
  ),
  maxStakeUsdc: 10,
  dailyUsdc: 100,
  leadSecs: 300,
  floatUsdc: 100,
});

const vault = (o: Partial<BetVaultView> = {}): BetVaultView =>
  ({
    publicKey: "Vau1t11111111111111111111111111111111111111",
    vaultId: 42,
    authority: BOT,
    collateralMint: MINT,
    commitEndTs: NOW + 120,
    marketEndTs: NOW + 86_400,
    yesTotal: 0,
    noTotal: $(10),
    total: $(10),
    minTotal: $(2),
    launched: false,
    refunding: false,
    voided: false,
    settled: false,
    ...o,
  }) as BetVaultView;

const challenge = (o: Partial<Challenge> = {}): Challenge => ({
  vaultId: 42,
  vaultPda: vault().publicKey,
  question: "Will SOL close above $500 today?",
  deadline: new Date((NOW + 86_400) * 1000).toISOString(),
  commitEndTs: NOW + 120,
  callerId: "111",
  callerHandle: "caller",
  callerSide: "no",
  callerStake: 10,
  counterStake: 5,
  authorId: null,
  authorHandle: null,
  private: false,
  allowIds: [],
  acceptedBy: null,
  joins: 0,
  replyId: "r1",
  refundReplied: false,
  settleReplied: false,
  createdAt: (NOW - 1680) * 1000,
  ...o,
});

type Extra = { challenge: Challenge | null; openerId: string | null };
const check = (v: BetVaultView, o: Partial<VaultCheck & Extra> = {}) => ({
  v,
  now: NOW,
  openedAt: null,
  botWallet: BOT,
  mint: MINT,
  challenge: null as Challenge | null,
  openerId: null as string | null,
  ...o,
});

test("house takes the empty side of the bot's one-sided bet, matching the stake (capped)", () => {
  assert.deepEqual(houseStake(cfg(), check(vault())), { side: "yes", usd: 10 });
  const yes = vault({ yesTotal: $(4), noTotal: 0 });
  assert.deepEqual(houseStake(cfg(), check(yes)), { side: "no", usd: 4 });
  const big = vault({ noTotal: $(25) });
  assert.deepEqual(houseStake(cfg(), check(big)), { side: "yes", usd: 10 }, "capped at $10");
});

test("house stays out: two-sided, empty, not ours, other mint, launched or refunding", () => {
  const no = (v: BetVaultView) => assert.equal(houseStake(cfg(), check(v)), null);
  no(vault({ yesTotal: $(1) }));
  no(vault({ noTotal: 0 }));
  no(vault({ authority: Keypair.generate().publicKey.toBase58() }));
  no(vault({ collateralMint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ" }));
  no(vault({ launched: true }));
  no(vault({ refunding: true }));
  no(vault({ marketEndTs: NOW + 200 }));
});

test("timing: only inside the lead window, and never before half the staking window", () => {
  const at = (commitEndTs: number, openedAt: number | null = null) =>
    houseWindowOpen(cfg(), check(vault({ commitEndTs }), { openedAt }));
  assert.equal(at(NOW + 301), false, "too early");
  assert.equal(at(NOW + 300), true);
  assert.equal(at(NOW), false, "staking closed");
  // A 4-minute window opened 1 minute ago: wait until 2 minutes are left.
  assert.equal(at(NOW + 180, NOW - 60), false);
  assert.equal(at(NOW + 120, NOW - 120), true);
});

test("challenges: the asked counter-stake; never private, accepted or already housed", () => {
  const v = vault();
  const c = challenge();
  assert.deepEqual(houseStake(cfg(), check(v, { challenge: c })), { side: "yes", usd: 5 });
  const big = challenge({ counterStake: 20 });
  assert.deepEqual(houseStake(cfg(), check(v, { challenge: big })), { side: "yes", usd: 10 });
  for (const o of [
    { private: true },
    { acceptedBy: { id: "2", handle: "x" } },
    { house: { side: "yes" as const, usd: 5 } },
  ]) {
    assert.equal(houseStake(cfg(), check(v, { challenge: challenge(o) })), null);
  }
});

test("allowlist mode: only bets opened by allowlisted X users", () => {
  const al = cfg("allowlist", "111");
  assert.ok(houseStake(al, check(vault(), { openerId: "111" })));
  assert.equal(houseStake(al, check(vault(), { openerId: "222" })), null);
  assert.equal(houseStake(al, check(vault(), { openerId: null })), null, "unknown opener");
  assert.ok(houseStake(al, check(vault(), { challenge: challenge({ callerId: "111" }) })));
  assert.equal(houseStake(cfg("off"), check(vault(), { openerId: "111" })), null);
});

test("never a stake that can't launch: odds outside 1%–99% or min_total out of reach", () => {
  assert.equal(houseStake(cfg(), check(vault({ noTotal: $(2000) }))), null, "<1% YES");
  assert.equal(houseStake(cfg(), check(vault({ minTotal: $(50) }))), null, "needs $40");
  // min_total above the staked side: the house stakes what's needed.
  const need = vault({ noTotal: $(1), minTotal: $(4) });
  assert.deepEqual(houseStake(cfg(), check(need)), { side: "yes", usd: 3 });
});

test("house reply: short, no links, mentions nobody but the bot", () => {
  const t = houseReply(challenge(), "yes", 5, NOW);
  assert.match(t, /house took YES with \$5 against \$10/);
  assert.match(t, /live in 2m/);
  assert.ok(t.length <= 280);
  assert.doesNotMatch(t, /https?:|@(?!oraclexbot\b)/);
});

test("housePass: stakes once, tracks the payout, records it on the challenge, replies once", async () => {
  const redis = new FakeRedis();
  const store = new Store(redis as never);
  const v = vault({ commitEndTs: Math.floor(Date.now() / 1000) + 120 });
  await redis.set("cache:bet_vaults", JSON.stringify({ items: [v] }));
  await redis.set(
    `challenge:${v.vaultId}`,
    JSON.stringify(challenge({ commitEndTs: v.commitEndTs, createdAt: Date.now() - 1_680_000 })),
  );
  const stakes: [string, number][] = [];
  const credits: number[] = [];
  const replies: [string, string][] = [];
  const houseKp = Keypair.generate();
  const money = {
    wallets: { getOrCreate: async () => ({ kp: houseKp, created: true }) },
    custody: {
      bot: { publicKey: { toBase58: () => BOT } },
      mint: { toBase58: () => MINT },
      usdc: async () => 0,
      credit: async (_: PublicKey, raw: number) => (credits.push(raw), "sig"),
      stake: async (_: unknown, __: unknown, side: string, usd: number) => (
        stakes.push([side, usd]),
        "sig"
      ),
    },
  };
  const ctx = {
    cfg: { dryRun: false },
    store,
    money,
    betClient: { fetchBetVault: async () => ({}) },
  } as unknown as BetCtx;
  // betVaultView over the fake account → our view, unchanged.
  const { housePass } = await import("./house");
  const source = {
    fetchMentions: async () => ({ mentions: [], newestId: null }),
    reply: async (text: string, to: string) => (replies.push([to, text]), "r2"),
  };
  await housePass(ctx, cfg(), source, () => v);
  await housePass(ctx, cfg(), source, () => v);
  assert.deepEqual(stakes, [["yes", 5]], "staked once");
  assert.deepEqual(credits, [100e6], "topped up to the $100 float");
  assert.deepEqual(await redis.smembers(`xbot:open:${HOUSE_USER_ID}`), [`b:${v.publicKey}`]);
  const saved = JSON.parse((await redis.get(`challenge:${v.vaultId}`))!) as Challenge;
  assert.deepEqual(saved.house, { side: "yes", usd: 5 });
  assert.equal(replies.length, 1);
  assert.equal(replies[0]![0], "r1", "under the bot's challenge reply");
});
