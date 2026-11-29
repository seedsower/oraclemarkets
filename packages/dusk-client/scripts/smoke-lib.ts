/** Helpers for the Phase 0 devnet scripts: keys, the step log (tx helpers live in src/tx). */
import { readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";

export { ata, balance, ensureAta, rootedSlot, send, sendV0, waitPastSlot } from "../src/tx";

export function loadKeypair(path: string): Keypair {
  const file = path.replace(/^~/, process.env.HOME ?? "");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8")) as number[]));
}

export interface Step {
  step: string;
  detail: string;
  signature?: string;
}

/** Records each step; `fail` stops the run (the caller exits non-zero). */
export class StepLog {
  readonly steps: Step[] = [];
  ok(step: string, detail: string, signature?: string) {
    this.steps.push({ step, detail, signature });
    console.log(`✓ ${step.padEnd(22)} ${detail}${signature ? `\n  ${signature}` : ""}`);
  }
}

/** 6-decimal raw amount → human string. */
export const human = (raw: bigint | number | string, decimals = 6) =>
  (Number(raw) / 10 ** decimals).toFixed(decimals > 3 ? 4 : decimals);
