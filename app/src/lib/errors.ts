/**
 * Error text for people. The public devnet RPC rate-limits by IP and answers
 * `429 : {"error":{"message":"Too many requests from your IP"}}`, which web3.js
 * throws after its own retries; say what it means instead.
 */
export const RATE_LIMITED_MESSAGE =
  "Solana devnet is busy (too many requests). Try again in a few seconds.";

export function isRateLimited(msg: string): boolean {
  return /too many requests|rate.?limit/i.test(msg);
}

/** An error's message, with RPC rate limits in plain words. */
export function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return isRateLimited(raw) ? RATE_LIMITED_MESSAGE : raw;
}

/** True when the user closed or rejected the wallet prompt. */
export function isUserRejection(msg: string): boolean {
  return /WalletSign|User rejected|rejected the request|cancell?ed/i.test(msg);
}

/**
 * A failed transaction or quote, in a plain sentence. Known program and RPC
 * errors are mapped; anything else gets a generic line (never the raw log).
 */
export function friendlyTxError(e: unknown): string {
  const msg = errorMessage(e);
  if (isRateLimited(msg)) return RATE_LIMITED_MESSAGE;
  if (isUserRejection(msg)) return "You cancelled the transaction in your wallet.";
  if (/Slippage/i.test(msg)) return "The price moved before your trade landed. Try again.";
  if (/insufficient (funds|lamports)|0x1\b|InsufficientFunds/i.test(msg))
    return "Not enough funds in your wallet for this trade (including the network fee).";
  if (/AccountNotInitialized|could not find account|AccountNotFound/i.test(msg))
    return "Your wallet has no token account for this yet. Fund it with a little SOL and try again.";
  if (/MarketExpired|MarketResolved|TradingClosed/i.test(msg))
    return "Trading on this market has closed.";
  if (/ProgramFailedToComplete|exceeded CUs|compute/i.test(msg))
    return "This trade is too large for one transaction. Try a smaller amount.";
  if (/blockhash|timed? ?out|expired/i.test(msg))
    return "The network didn't confirm in time. Check your wallet activity, then try again.";
  return "The transaction failed. Nothing was charged except possibly a network fee. Try again.";
}
