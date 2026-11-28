FROM node:20-alpine AS builder
WORKDIR /workspace

COPY package.json package-lock.json ./
COPY packages ./packages
COPY services/mqtt-bridge/package.json ./services/mqtt-bridge/package.json
COPY services/mqtt-bridge/tsconfig.json ./services/mqtt-bridge/tsconfig.json
COPY services/mqtt-bridge/src ./services/mqtt-bridge/src

RUN npm ci --workspace=@sortyx/mqtt-bridge --workspace=@sortyx/shared
RUN npm run build --workspace=@sortyx/mqtt-bridge
RUN npx esbuild services/mqtt-bridge/src/index.ts \
  --bundle \
  --platform=node \
  --target=node20 \
  --format=esm \
  --external:@supabase/supabase-js \
  --external:mqtt \
  --external:pino \
  --external:pino-pretty \
  --external:dotenv \
  --external:ws \
  --outfile=/workspace/dist/bridge.mjs
RUN npm prune --omit=dev --workspace=@sortyx/mqtt-bridge --workspace=@sortyx/shared

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080

COPY --from=builder --chown=node:node /workspace/node_modules ./node_modules
COPY --from=builder --chown=node:node /workspace/dist/bridge.mjs ./dist/bridge.mjs
COPY --chown=node:node services/mqtt-bridge/emqxsl-ca.crt ./emqxsl-ca.crt

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/bridge.mjs"]
