/**
 * Minimal in-memory Redis for unit tests: only the commands the debate finder
 * uses (strings with EX/NX, hashes, sets, sorted sets, lists, multi/exec).
 * Expiry is ignored.
 */
type Val = string | Map<string, string> | Set<string> | Map<string, number> | string[];

export class FakeRedis {
  data = new Map<string, Val>();

  private map(k: string): Map<string, string> {
    if (!this.data.has(k)) this.data.set(k, new Map<string, string>());
    return this.data.get(k) as Map<string, string>;
  }
  private zset(k: string): Map<string, number> {
    if (!this.data.has(k)) this.data.set(k, new Map<string, number>());
    return this.data.get(k) as Map<string, number>;
  }
  private set_(k: string): Set<string> {
    if (!this.data.has(k)) this.data.set(k, new Set<string>());
    return this.data.get(k) as Set<string>;
  }
  private list(k: string): string[] {
    if (!this.data.has(k)) this.data.set(k, []);
    return this.data.get(k) as string[];
  }

  async get(k: string) {
    const v = this.data.get(k);
    return typeof v === "string" ? v : null;
  }
  async set(k: string, v: string, ...opts: (string | number)[]) {
    if (opts.includes("NX") && this.data.has(k)) return null;
    this.data.set(k, String(v));
    return "OK";
  }
  async del(...ks: string[]) {
    ks.forEach((k) => this.data.delete(k));
    return ks.length;
  }
  async incr(k: string) {
    const n = Number((await this.get(k)) ?? 0) + 1;
    this.data.set(k, String(n));
    return n;
  }
  async incrbyfloat(k: string, by: number | string) {
    const n = Number((await this.get(k)) ?? 0) + Number(by);
    this.data.set(k, String(n));
    return String(n);
  }
  async expire() {
    return 1;
  }
  async mget(...ks: string[]) {
    return Promise.all(ks.map((k) => this.get(k)));
  }
  async hget(k: string, f: string) {
    return this.map(k).get(f) ?? null;
  }
  async hset(k: string, f: string, v: string) {
    this.map(k).set(f, String(v));
    return 1;
  }
  async hgetall(k: string) {
    return Object.fromEntries(this.map(k));
  }
  async hincrby(k: string, f: string, by: number) {
    const n = Number(this.map(k).get(f) ?? 0) + by;
    this.map(k).set(f, String(n));
    return n;
  }
  async sadd(k: string, ...m: string[]) {
    m.forEach((x) => this.set_(k).add(x));
    return m.length;
  }
  async smembers(k: string) {
    return [...this.set_(k)];
  }
  async zadd(k: string, score: number, m: string) {
    this.zset(k).set(m, Number(score));
    return 1;
  }
  async zrem(k: string, ...m: string[]) {
    m.forEach((x) => this.zset(k).delete(x));
    return m.length;
  }
  async zscore(k: string, m: string) {
    const v = this.zset(k).get(m);
    return v === undefined ? null : String(v);
  }
  async zrange(k: string) {
    return [...this.zset(k).entries()].sort((a, b) => a[1] - b[1]).map(([m]) => m);
  }
  async zremrangebyscore(k: string, min: number, max: number) {
    for (const [m, s] of this.zset(k)) if (s >= min && s <= max) this.zset(k).delete(m);
    return 0;
  }
  async lpush(k: string, v: string) {
    this.list(k).unshift(v);
    return this.list(k).length;
  }
  async rpop(k: string) {
    return this.list(k).pop() ?? null;
  }

  multi() {
    const ops: (() => Promise<unknown>)[] = [];
    const chain: Record<string, unknown> = {
      exec: async () => {
        const out: [null, unknown][] = [];
        for (const op of ops) out.push([null, await op()]);
        return out;
      },
    };
    for (const name of [
      "set",
      "del",
      "incr",
      "incrbyfloat",
      "expire",
      "hset",
      "hincrby",
      "sadd",
      "zadd",
      "zrem",
      "zremrangebyscore",
    ]) {
      chain[name] = (...args: unknown[]) => {
        const fn = (this as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[
          name
        ]!;
        ops.push(() => fn.apply(this, args));
        return chain;
      };
    }
    return chain;
  }
}

/** Store stand-in: the Redis plus the daily counters Claude's budget uses. */
export function fakeStore(redis = new FakeRedis()) {
  return {
    redis,
    bump: async (k: string) => redis.incr(`${k}:day`),
    count: async (k: string) => Number((await redis.get(`${k}:day`)) ?? 0),
  };
}
