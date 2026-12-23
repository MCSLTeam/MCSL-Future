# syntax=docker/dockerfile:1.7

# Stage 1: Build embedded pure-Web SPA (Node.js 24 LTS)
FROM node:24-slim AS web-builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@12.11.2 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter @mcslteam/mcsl-web... \
  && pnpm --filter @mcslteam/mcsl-web build

# Stage 2: Build single-binary mcsl (Rust stable, 2024 edition)
FROM rust:1.85-slim-trixie AS rust-builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
      pkg-config cmake build-essential libssl-dev \
    && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY --from=web-builder /app/apps/web/dist ./apps/web/dist
RUN cargo build --release --bin mcsl

# Stage 3: Minimal runtime image
FROM debian:trixie-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 -s /usr/sbin/nologin mcsl \
    && mkdir -p /data && chown mcsl:mcsl /data
COPY --from=rust-builder /app/target/release/mcsl /usr/local/bin/mcsl
USER mcsl
WORKDIR /data
VOLUME ["/data"]
EXPOSE 11451 11452
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:11451/info || exit 1
ENTRYPOINT ["/usr/local/bin/mcsl"]
CMD ["--client-addr", "0.0.0.0:11451", "--daemon-addr", "0.0.0.0:11452", "--data-dir", "/data"]
