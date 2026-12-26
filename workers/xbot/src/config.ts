function num(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function list(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** An hour of the day (UTC), 0..23. */
function hourOf(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback;
}

/** Optional per-call prices (USD) for the daily cost estimate; unset = counts only. */
function price(name: string): number | null {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? n : null;
}

import { Keypair, PublicKey } from "@solana/web3.js";
import type { OAuth1Keys } from "./oauth1";
import type { ClaudeConfig } from "./claude";
import type { ArtConfig } from "./art";
import type { CustodyConfig } from "./custody";
import type { DebateConfig } from "./debates";
import type { ChallengeConfig } from "./challenges";
import type { HouseConfig } from "./house";
import type { DailyPostConfig } from "./debate-daily";
import { featureFrom, type Feature } from "./features";
import { parseMasterKey } from "./wallets";

/** Opening bets from X (Bet Vault v2). null → `bet?` replies "not enabled". */
export interface BetsConfig {
  /** Dedicated low-balance hot wallet: pays rent, opens + launches bets. */
  wallet: Keypair;
  /** The ONLY key that can resolve these bets (your admin wallet; never on Railway). */
  resolver: PublicKey;
  rpcUrl: string;
  programId: PublicKey;
  collateralMint: PublicKey;
  stakeWindowSecs: number;
  /** Minimum total stake (USDC) for a bet to launch. */
  minTotalUsdc: number;
  /** Share of the pot seeded as liquidity at launch (capped on-chain). */
  lpBps: number;
  perDay: number;
  perUserPerDay: number;
  /** Stop opening bets below this wallet balance. */
  minLamports: number;
}

function betsConfig(e: NodeJS.ProcessEnv): BetsConfig | null {
  if (!e.XBOT_WALLET || !e.XBOT_BET_RESOLVER) return null;
  const secret = Buffer.from(e.XBOT_WALLET, "base64");
  if (secret.length !== 64) throw new Error("XBOT_WALLET must be base64 of a 64-byte secret key");
  return {
    wallet: Keypair.fromSecretKey(secret),
    resolver: new PublicKey(e.XBOT_BET_RESOLVER),
    rpcUrl: e.XBOT_RPC_URL || "https://api.devnet.solana.com",
    programId: new PublicKey(e.PROGRAM_ID || "97ySR6vWkxCC1oPbB2ytRSmKos4mExanuTu2e9VmoXcX"),
    collateralMint: new PublicKey(e.USDC_MINT || OWN_TEST_USDC),
    // Default staking window; a bet can override it with "in 30m" / "in 2h".
    stakeWindowSecs: num("XBOT_BET_STAKE_HOURS", 1) * 3600,
    minTotalUsdc: num("XBOT_BET_MIN_TOTAL_USDC", 2),
    lpBps: Math.floor(num("XBOT_BET_LP_BPS", 5000)),
    perDay: Math.floor(num("XBOT_BETS_PER_DAY", 10)),
    perUserPerDay: Math.floor(num("XBOT_BETS_PER_USER_PER_DAY", 2)),
    minLamports: Math.floor(num("XBOT_MIN_SOL", 0.05) * 1e9),
  };
}

/** Claude assist (see claude.ts). null → rules only. */
function claudeConfig(e: NodeJS.ProcessEnv): ClaudeConfig | null {
  if (!e.ANTHROPIC_API_KEY) return null;
  return {
    apiKey: e.ANTHROPIC_API_KEY,
    model: e.XBOT_CLAUDE_MODEL || "claude-haiku-4-5-20251001",
    refineModel: e.XBOT_CLAUDE_REFINE_MODEL || "claude-sonnet-5-5",
    perDay: Math.floor(num("XBOT_CLAUDE_PER_DAY", 300)),
    timeoutMs: num("XBOT_CLAUDE_TIMEOUT_SECS", 20) * 1000,
  };
}

const MAINNET_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Upstream devnet test USDC: older markets, bets and the Dusk pools use it. */
const LEGACY_TEST_USDC = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
/** Our own devnet test USDC (since 2026-12-09; the site's faucet mints it). */
const OWN_TEST_USDC = "FjaWCSevab6w7KqZqg8fd7NVc9zED5BusXvCp7x3xv1Q";

/**
 * Trading from X with custodial wallets (custody.ts). Off unless
 * XBOT_WALLET_MASTER_KEY is set and bets are on. Devnet only: refuses to
 * start against real USDC or a mainnet RPC.
 */
function custodyConfig(e: NodeJS.ProcessEnv, bets: BetsConfig | null): CustodyConfig | null {
  if (!e.XBOT_WALLET_MASTER_KEY || !bets) return null;
  if (bets.collateralMint.toBase58() === MAINNET_USDC || /mainnet/i.test(bets.rpcUrl)) {
    throw new Error("Trading from X is devnet-only; unset XBOT_WALLET_MASTER_KEY on mainnet");
  }
  return {
    master: parseMasterKey(e.XBOT_WALLET_MASTER_KEY),
    starterUsdc: num("XBOT_STARTER_USDC", 50),
    maxTradeUsdc: num("XBOT_MAX_TRADE_USDC", 25),
    dailyUsdc: num("XBOT_DAILY_USDC", 100),
    // Devnet markets are thin (~$20 liquidity): $2 already moves the price ~7%.
    maxImpactBps: Math.floor(num("XBOT_MAX_IMPACT_BPS", 1500)),
    slippageBps: Math.floor(num("XBOT_SLIPPAGE_BPS", 200)),
    legacyMint:
      e.XBOT_LEGACY_USDC_MINT === "none"
        ? null
        : new PublicKey(e.XBOT_LEGACY_USDC_MINT || LEGACY_TEST_USDC),
    duskMint: new PublicKey(e.XBOT_DUSK_USDC_MINT || LEGACY_TEST_USDC),
  };
}

/** Debate finder (debates.ts): needs Claude + X; DEBATE_FINDER_ENABLED=false turns it off. */
function debatesConfig(e: NodeJS.ProcessEnv): DebateConfig | null {
  if (!e.ANTHROPIC_API_KEY || e.DEBATE_FINDER_ENABLED === "false") return null;
  const int = (k: string, d: number) => Math.floor(num(k, d));
  return {
    sweepMinutes: num("DEBATE_SWEEP_MINUTES", 240),
    readsPerDay: int("DEBATE_X_READS_DAILY_MAX", 50),
    classifyPerDay: int("DEBATE_CLASSIFY_DAILY_MAX", 50),
    draftPerDay: int("DEBATE_DRAFT_DAILY_MAX", 20),
    draftsPerPass: int("DEBATE_DRAFTS_PER_PASS", 3),
    classifyModel: e.DEBATE_CLASSIFY_MODEL || "claude-haiku-5-5",
    draftModel: e.DEBATE_DRAFT_MODEL || "claude-sonnet-5-5",
    filter: {
      minFollowers: int("DEBATE_MIN_AUTHOR_FOLLOWERS", 10_000),
      minReplies: int("DEBATE_MIN_REPLIES", 20),
      minQuotes: int("DEBATE_MIN_QUOTES", 5),
      maxAgeHours: num("DEBATE_MAX_AGE_HOURS", 48),
    },
    minResolvability: Math.min(1, num("DEBATE_MIN_RESOLVABILITY", 0.6)),
    draftMaxDays: Math.min(29, int("DEBATE_DRAFT_MAX_DAYS", 29)),
    commitMinutes: int("DEBATE_COMMIT_MINUTES", 120),
  };
}

/** Market art (art.ts): needs Claude; XBOT_ART=false turns it off. */
function artConfig(e: NodeJS.ProcessEnv): ArtConfig | null {
  if (!e.ANTHROPIC_API_KEY || e.XBOT_ART === "false") return null;
  return {
    model: e.XBOT_ART_MODEL || "claude-sonnet-5-5",
    perDay: Math.floor(num("XBOT_ART_PER_DAY", 40)),
    perPass: Math.floor(num("XBOT_ART_PER_PASS", 2)),
  };
}

export type XAuth =
  /** Access Token + Secret generated in the developer portal (no browser step). */
  | ({ kind: "oauth1" } & OAuth1Keys)
  /** OAuth 2.0 user context from the `auth` script; refresh tokens rotate. */
  | { kind: "oauth2"; clientId: string; clientSecret: string; refreshToken: string };

export interface XCreds {
  auth: XAuth;
  /** Looked up via GET /2/users/me at startup when not set. */
  botUserId: string | null;
}

/** OAuth 1.0a wins when all four keys are set; else OAuth 2.0; else null. */
function xCreds(e: NodeJS.ProcessEnv): XCreds | null {
  const botUserId = e.X_BOT_USER_ID || null;
  if (e.X_API_KEY && e.X_API_SECRET && e.X_ACCESS_TOKEN && e.X_ACCESS_SECRET) {
    return {
      botUserId,
      auth: {
        kind: "oauth1",
        consumerKey: e.X_API_KEY,
        consumerSecret: e.X_API_SECRET,
        token: e.X_ACCESS_TOKEN,
        tokenSecret: e.X_ACCESS_SECRET,
      },
    };
  }
  if (e.X_CLIENT_ID && e.X_CLIENT_SECRET) {
    const auth = {
      kind: "oauth2" as const,
      clientId: e.X_CLIENT_ID,
      clientSecret: e.X_CLIENT_SECRET,
      refreshToken: e.X_REFRESH_TOKEN ?? "",
    };
    return { botUserId, auth };
  }
  return null;
}

export interface XbotConfig {
  redisUrl: string;
  siteUrl: string;
  pollMs: number;
  dailyReplyCap: number;
  /** Default true: log the replies it WOULD send, send none. */
  dryRun: boolean;
  /** Scripted mentions JSON (testing). Implies dry run; no X API calls at all. */
  fixture: string | null;
  featured: Set<string>;
  /** null = no X credentials (the bot idles). */
  x: XCreds | null;
  prices: { read: number | null; post: number | null; postWithUrl: number | null };
  bets: BetsConfig | null;
  claude: ClaudeConfig | null;
  art: ArtConfig | null;
  custody: CustodyConfig | null;
  debates: DebateConfig | null;
  /** Challenge mode (CHALLENGES_ENABLED = true | allowlist; default off). */
  challenges: ChallengeConfig & { feature: Feature };
  /** House counterparty (HOUSE_COUNTERPARTY_ENABLED = true | allowlist; default off). */
  house: HouseConfig;
  /** "Debate of the day" posts (DEBATE_DAILY_POST_ENABLED=true; default off). */
  debateDaily: DailyPostConfig;
}

export function loadConfig(): XbotConfig {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error("REDIS_URL is required");
  const fixture = process.env.XBOT_FIXTURE || null;
  const x = xCreds(process.env);
  const bets = betsConfig(process.env);
  return {
    redisUrl,
    siteUrl: (process.env.XBOT_SITE_URL || "https://oraclemarkets.app").replace(/\/$/, ""),
    pollMs: num("XBOT_POLL_SECS", 60) * 1000,
    dailyReplyCap: Math.floor(num("XBOT_DAILY_REPLY_CAP", 100)),
    dryRun: fixture !== null || process.env.XBOT_DRY_RUN !== "false",
    fixture,
    featured: list(
      process.env.XBOT_FEATURED_AUTHORITIES || process.env.NEXT_PUBLIC_FEATURED_AUTHORITIES,
    ),
    x,
    bets,
    custody: custodyConfig(process.env, bets),
    debates: debatesConfig(process.env),
    challenges: {
      feature: featureFrom(process.env, "CHALLENGES_ENABLED"),
      acceptMinutes: num("CHALLENGE_ACCEPT_MINUTES", 30),
      lpBps: Math.floor(num("CHALLENGE_LP_BPS", 2000)),
    },
    house: {
      feature: featureFrom(process.env, "HOUSE_COUNTERPARTY_ENABLED"),
      maxStakeUsdc: num("HOUSE_MAX_STAKE_USDC", 10),
      dailyUsdc: num("HOUSE_DAILY_USDC", 100),
      leadSecs: num("HOUSE_LEAD_MINUTES", 5) * 60,
      floatUsdc: num("HOUSE_FLOAT_USDC", 100),
    },
    debateDaily: {
      enabled: process.env.DEBATE_DAILY_POST_ENABLED === "true",
      perDay: Math.min(3, Math.floor(num("DEBATE_DAILY_POSTS", 1))),
      hourUtc: hourOf(process.env.DEBATE_DAILY_POST_HOUR_UTC, 15),
    },
    claude: claudeConfig(process.env),
    art: artConfig(process.env),
    prices: {
      read: price("XBOT_COST_PER_READ_USD"),
      post: price("XBOT_COST_PER_POST_USD"),
      postWithUrl: price("XBOT_COST_PER_URL_POST_USD"),
    },
  };
}
