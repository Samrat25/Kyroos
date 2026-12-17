# Kyroos keeper — production image (monorepo layout preserved:
# packages/sdk/dist imports ../../math-vectors/networks.json at runtime).
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/sdk/package.json ./packages/sdk/package.json
COPY apps/keeper/package.json ./apps/keeper/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY lab/package.json ./lab/package.json

# Keeper-only install: avoids web wallet-kit native builds (ERR_PNPM_IGNORED_BUILDS).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @kyroos/keeper...

COPY packages/sdk ./packages/sdk
COPY packages/math-vectors ./packages/math-vectors
COPY apps/keeper ./apps/keeper
RUN pnpm --filter @kyroos/sdk build && pnpm --filter @kyroos/keeper build

FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache wget
COPY --from=build /app /app
ENV NODE_ENV=production \
    KYROOS_KEEPER_HOST=0.0.0.0 \
    KYROOS_KEEPER_PORT=8787 \
    KYROOS_KEEPER_DB=/data/kyroos-keeper.sqlite
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "apps/keeper/dist/index.js"]
