/**
 * Dusk events → position/liquidation updates.
 *
 * Dusk emits Anchor CPI events (`emit_cpi!`): a self-invocation whose data is
 * EVENT_IX_TAG ‖ event discriminator ‖ borsh fields, in the transaction's inner
 * instructions (nothing in the logs). Decoded field names are the IDL's
 * snake_case; integers are BN, addresses PublicKey.
 *
 * `reduceEvent` is pure: event + context → store operations.
 */
export const EVENT_IX_TAG = Buffer.from("e445a52e51cb9a1d", "hex");

export interface DecodedEvent {
  name: string;
  data: Record<string, unknown>;
}

/** Anything with a `toString()` (BN, PublicKey, number) → string; else "". */
export const str = (v: unknown): string =>
  v === null || v === undefined
    ? ""
    : typeof v === "object" || typeof v === "number" || typeof v === "bigint"
      ? String((v as { toString(): string }).toString())
      : String(v);

/** Health in bps; u64::MAX means "no debt" → null. */
export const healthBps = (v: unknown): number | null => {
  const s = str(v);
  if (!s || s === "18446744073709551615") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export interface EventContext {
  duskMarket: string;
  omMarket: string;
  side: "yes" | "no";
  signature: string;
  slot: number;
  /** ISO time of the block (or of indexing when unknown). */
  at: string;
}

export type PositionKind = "borrow" | "leverage";

export interface PositionPatch {
  position: string;
  kind: PositionKind;
  owner: string;
  status?: "open" | "closed" | "liquidated";
  collateral?: Record<string, string>;
  debt?: Record<string, string>;
  healthBps?: { base: number | null; quote: number | null };
  multiplierBps?: string;
}

export type Op =
  | { op: "position"; patch: PositionPatch; ctx: EventContext; event: string }
  | { op: "liquidation"; record: Record<string, string>; ctx: EventContext; event: string };

const field = (d: Record<string, unknown>, ...keys: string[]) => {
  const o: Record<string, string> = {};
  for (const k of keys) if (d[k] !== undefined) o[k] = str(d[k]);
  return o;
};

/** Leverage events: open/update carry the position's current numbers. */
function leverageOps(e: DecodedEvent, ctx: EventContext): Op[] {
  const d = e.data;
  const base = { position: str(d.position), kind: "leverage" as const, owner: str(d.owner) };
  const pos = (patch: Partial<PositionPatch>): Op => ({
    op: "position",
    patch: { ...base, ...patch },
    ctx,
    event: e.name,
  });
  switch (e.name) {
    case "LeveragePositionOpened":
    case "LeveragePositionUpdated":
      return [
        pos({
          status: "open",
          collateral: field(d, "collateral_amount"),
          debt: field(d, "debt_amount", "debt_shares"),
          ...(d.multiplier_bps !== undefined ? { multiplierBps: str(d.multiplier_bps) } : {}),
        }),
      ];
    case "LeveragePositionClosed":
      return [
        pos({
          status: "closed",
          collateral: { collateral_amount: "0" },
          debt: { debt_amount: "0" },
        }),
      ];
    case "LeveragePositionLiquidated":
      return [
        pos({
          status: "liquidated",
          collateral: { collateral_amount: "0" },
          debt: { debt_amount: "0" },
        }),
        {
          op: "liquidation",
          record: {
            kind: "leverage",
            ...field(
              d,
              "position",
              "owner",
              "liquidator",
              "debt_repaid",
              "socialized_loss",
              "principal_written_off",
              "collateral_sold",
              "owner_residual",
            ),
          },
          ctx,
          event: e.name,
        },
      ];
  }
  return [];
}

/** Borrow (lending) events. */
function borrowOps(e: DecodedEvent, ctx: EventContext): Op[] {
  const d = e.data;
  const pos = (position: unknown, owner: unknown, patch: Partial<PositionPatch>): Op => ({
    op: "position",
    patch: { position: str(position), kind: "borrow", owner: str(owner), ...patch },
    ctx,
    event: e.name,
  });
  switch (e.name) {
    case "MarketCollateralDeposited":
      return [
        pos(d.position, d.owner, {
          status: "open",
          collateral: field(d, "base_collateral", "quote_collateral"),
        }),
      ];
    case "MarketCollateralWithdrawn":
      return [
        pos(d.position, d.owner, {
          status: d.closed === true ? "closed" : "open",
          collateral: field(d, "base_collateral", "quote_collateral"),
        }),
      ];
    case "MarketDebtUpdated":
      return [
        pos(d.position, d.owner, {
          debt: field(d, "fixed_base_debt", "fixed_quote_debt"),
          healthBps: {
            base: healthBps(d.base_debt_health_bps),
            quote: healthBps(d.quote_debt_health_bps),
          },
        }),
      ];
    case "BorrowPositionLiquidated": {
      const done =
        str(d.remaining_debt) === "0" &&
        str(d.base_collateral) === "0" &&
        str(d.quote_collateral) === "0";
      return [
        pos(d.borrow_position, d.borrower, {
          status: done ? "liquidated" : "open",
          collateral: field(d, "base_collateral", "quote_collateral"),
        }),
        {
          op: "liquidation",
          record: {
            kind: "borrow",
            position: str(d.borrow_position),
            owner: str(d.borrower),
            ...field(
              d,
              "liquidator",
              "repaid_amount",
              "collateral_seized",
              "socialized_loss",
              "remaining_debt",
            ),
          },
          ctx,
          event: e.name,
        },
      ];
    }
  }
  return [];
}

/** Flash / emergency settlements and debt-free closes (either kind). */
function settlementOps(e: DecodedEvent, ctx: EventContext): Op[] {
  const d = e.data;
  const kind: PositionKind = d.leverage === true ? "leverage" : "borrow";
  const owner = str(d.owner ?? d.buyer);
  if (e.name === "DebtFreePositionClosed")
    return [
      {
        op: "position",
        patch: { position: str(d.position), kind, owner: str(d.owner), status: "closed" },
        ctx,
        event: e.name,
      },
    ];
  if (e.name !== "FlashLiquidationSettled" && e.name !== "EmergencyLiquidationSettled") return [];
  const empty = str(d.remaining_collateral) === "0" && str(d.remaining_debt) === "0";
  return [
    ...(empty
      ? [
          {
            op: "position" as const,
            patch: { position: str(d.position), kind, owner, status: "liquidated" as const },
            ctx,
            event: e.name,
          },
        ]
      : []),
    {
      op: "liquidation",
      record: {
        kind,
        position: str(d.position),
        owner,
        ...field(
          d,
          "buyer",
          "caller",
          "debt_repaid",
          "loss",
          "fee",
          "remaining_collateral",
          "remaining_debt",
        ),
      },
      ctx,
      event: e.name,
    },
  ];
}

export function reduceEvent(e: DecodedEvent, ctx: EventContext): Op[] {
  const d = e.data;
  if (d.market !== undefined && str(d.market) !== ctx.duskMarket) return []; // another market in the same tx
  if (e.name.startsWith("LeveragePosition")) return leverageOps(e, ctx);
  const b = borrowOps(e, ctx);
  return b.length ? b : settlementOps(e, ctx);
}
