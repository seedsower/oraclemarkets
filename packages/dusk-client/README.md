# @oracle-markets/dusk-client

Omnipair Dusk integration for Oracle Markets — **devnet only**. Spec:
[`doc/ORACLE_DUSK_INTEGRATION_PROMPT.md`](../../doc/ORACLE_DUSK_INTEGRATION_PROMPT.md); findings:
[`doc/DUSK_PHASE0_REPORT.md`](../../doc/DUSK_PHASE0_REPORT.md).

- `@omnipair/dusk-sdk` is pinned to `2.24.1-next.20261114`, the version matching the live devnet
  programs. Never import it directly: `loadDuskSdk` / `createDuskClient` / `sdkDecoder` set
  `DUSK_PROGRAM_ID` first (the SDK's PDA helpers default to mainnet) and verify it took.
- Config (`loadDuskConfig`): `DUSK_ENABLED` (default false), `DUSK_CLUSTER` (default devnet;
  `mainnet-beta` refused unless `DUSK_ALLOW_MAINNET=true`), `DUSK_PROGRAM_ID`,
  `DUSK_DELEGATE_PROGRAM_ID`, `DUSK_RPC_URL`.

## Redis

| Key                              | Value                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `dusk:link:<omMarket>:<yes\|no>` | `{ duskMarket, srlpMint, baseHlpMint, quoteHlpMint, createdAt, status, params }`, status `active → winding_down → closed` (forward only) |
| `dusk:links`                     | set of link keys                                                                                                                         |
| `dusk:pos:<position>`            | indexed borrow / leverage position (collateral, debt, health, status)                                                                    |
| `dusk:owner:<owner>`             | set of the owner's positions                                                                                                             |
| `dusk:open:<duskMarket>`         | set of open positions (wind-down reads this)                                                                                             |
| `dusk:liq:<duskMarket>`          | liquidation records, newest first (200)                                                                                                  |
| `dusk:cursor:<duskMarket>`       | newest indexed transaction                                                                                                               |

Dusk emits Anchor **CPI events** (inner instructions, not logs); `eventsInTransaction` decodes them.
The keeper runs `indexAll` every `DUSK_INDEX_EVERY_SECS` when `DUSK_ENABLED=true`.

## Scripts

- `smoke` — Phase 0 devnet smoke test (creates a Dusk market; costs ≈ 0.3 SOL).
- `jump-sim` — resolution-jump model table.
- `index-once` — one indexing pass; `DUSK_LINK=<om>:<side>:<duskMarket>` writes a link first.
