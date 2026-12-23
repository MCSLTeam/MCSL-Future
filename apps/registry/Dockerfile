# MCSL Plugin Registry — container image
# Runs on Node 24's native TypeScript type-stripping (no build step, no dev
# deps at runtime). State lives in /data (mount a volume).

FROM node:24-alpine AS runtime

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN corepack enable && corepack prepare pnpm@latest --activate \
    && pnpm install --prod --frozen-lockfile --ignore-scripts

COPY schemas ./schemas
COPY src ./src

ENV NODE_ENV=production \
    REGISTRY_HOST=0.0.0.0 \
    REGISTRY_PORT=8741 \
    REGISTRY_DATA_DIR=/data \
    REGISTRY_PUBLIC_BASE_URL=http://localhost:8741

VOLUME ["/data"]
EXPOSE 8741

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8741/api/v1/health || exit 1

# Node 24 strips types natively; the source imports carry explicit .ts
# extensions, so no transpile step is needed.
CMD ["node", "src/index.ts"]
