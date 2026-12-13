# Sortyx MQTT bridge. Build from the REPOSITORY ROOT (it needs packages/shared):
#   docker build --platform linux/amd64 -f services/mqtt-bridge/Dockerfile -t sortyx-mqtt-bridge .
#
# Stage 1 type-checks and bundles the bridge plus every runtime dependency into one file
# (dist/bridge.mjs). Stage 2 ships only that file, the broker CA and Node itself.

FROM node:24-alpine AS builder
WORKDIR /workspace

# Install dependencies first so this layer is cached until a package.json/lockfile changes.
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY services/mqtt-bridge/package.json ./services/mqtt-bridge/package.json
RUN npm ci --workspace=@sortyx/mqtt-bridge --include-workspace-root=false --no-audit --no-fund

COPY packages/shared/src ./packages/shared/src
COPY packages/shared/tsconfig.json ./packages/shared/tsconfig.json
COPY services/mqtt-bridge/tsconfig.json services/mqtt-bridge/build.mjs ./services/mqtt-bridge/
COPY services/mqtt-bridge/src ./services/mqtt-bridge/src
RUN npm run build --workspace=@sortyx/mqtt-bridge

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080

COPY --from=builder --chown=node:node /workspace/services/mqtt-bridge/dist/bridge.mjs ./dist/bridge.mjs
COPY --chown=node:node services/mqtt-bridge/emqxsl-ca.crt ./emqxsl-ca.crt

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/bridge.mjs"]
