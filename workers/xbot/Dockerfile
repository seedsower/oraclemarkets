# Oracle Markets — `xbot` mention bot for Railway.
#
# Build from the repo root:  docker build -f workers/xbot/Dockerfile -t oracle-xbot .
# Secrets: the bot account's X credentials and, when trading from X is on, the
# bot hot wallet (XBOT_WALLET) and the X-wallet master key. Never a program,
# upgrade or mint key. XBOT_DRY_RUN defaults to true.

FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/sdk/ packages/sdk/
COPY packages/dusk-client/ packages/dusk-client/
COPY workers/xbot/ workers/xbot/

RUN pnpm install --frozen-lockfile --filter @oracle-markets/xbot...
RUN pnpm --filter @pm-amm/sdk build && pnpm --filter @oracle-markets/dusk-client build && pnpm --filter @oracle-markets/xbot build
# Self-contained copy: xbot dist + prod node_modules (SDK included, no dev deps).
RUN pnpm --filter @oracle-markets/xbot deploy --prod --legacy /out

FROM node:22-bookworm-slim AS runtime
WORKDIR /srv
ENV NODE_ENV=production
COPY --from=build --chown=node:node /out/ ./
USER node
CMD ["node", "dist/index.js"]
