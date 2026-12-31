FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS build-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM build-deps AS tests
COPY --chown=node:node . .
USER node
CMD ["node", "--test", "tests/*.test.cjs"]

FROM build-deps AS web-build
COPY lib/android-assets.cjs ./lib/android-assets.cjs
COPY scripts/build-assets.cjs ./scripts/
COPY public ./public
COPY src/web ./src/web
RUN npm run build:web

FROM caddy:2.11.9-alpine AS gateway

FROM dependencies AS install-bundle
COPY --from=gateway /usr/bin/caddy /tmp/caddy
# The unprivileged gateway uses its own network namespace for low ports.
# Install a plain executable without Alpine's file capabilities.
RUN install -m 0755 /tmp/caddy /usr/local/bin/caddy && /usr/local/bin/caddy version
WORKDIR /opt/pipi-install
COPY compose.yaml compose.https.yaml compose.fcm.yaml compose.updates.yaml package.json ./
COPY deploy/Caddyfile deploy/bundled-gateway.yaml deploy/
COPY scripts/install-https.py scripts/compose-updater.cjs scripts/
COPY lib/updates.cjs lib/
RUN grep -Fxq '    build: .' compose.yaml && \
    sed -i 's|^    build: \.$|    image: ${PIPI_INSTALL_IMAGE:?Missing installed image digest}|' compose.yaml && \
    grep -Fxq '    image: caddy:2.11.9-alpine' compose.https.yaml && \
    sed -i 's|^    image: caddy:2.11.9-alpine$|    extends: {file: deploy/bundled-gateway.yaml, service: gateway}|' compose.https.yaml

FROM dependencies AS runtime
COPY --from=install-bundle /usr/local/bin/caddy /usr/bin/caddy
COPY --from=install-bundle /opt/pipi-install /opt/pipi-install
COPY --chown=node:node server.cjs LICENSE LICENSE-MIT.txt THIRD_PARTY_NOTICES.md ./
COPY --chown=node:node legal/common/ ./legal/common/
COPY --chown=node:node legal/server/ ./legal/server/
COPY --chown=node:node lib ./lib
COPY --chown=node:node scripts/migrate-messages.cjs scripts/build-assets.cjs ./scripts/
COPY --chown=node:node public ./public
COPY --chown=node:node src/web ./src/web
COPY --from=web-build --chown=node:node /app/build/web-assets ./build/web-assets
RUN install -d /etc/caddy && install -d -o node -g node /app/data /app/cache /data /data/caddy
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8000 DATA_DIR=/app/data
ENV NODE_OPTIONS="--max-old-space-size=768" MALLOC_ARENA_MAX=2 MALLOC_TRIM_THRESHOLD_=131072
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=120s --retries=3 CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/${PORT:-8000} && printf 'GET /api/status HTTP/1.0\\r\\nHost: 127.0.0.1\\r\\nConnection: close\\r\\n\\r\\n' >&3 && IFS= read -r status <&3 && exec 3<&- 3>&- && case \"$status\" in 'HTTP/1.'[01]' 200'*) exit 0;; *) exit 1;; esac"]
CMD ["node", "server.cjs"]
