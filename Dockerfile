# VYNTHERYX 24/7 production image: API + built web UI in one process.
# The host injects $PORT (Render) or defaults to 4310 (Docker/Oracle VM).
# See docs/DEPLOY_24_7.md.

# ---- Build stage ----
FROM node:24-alpine AS build
RUN apk add --no-cache git python3
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

# ---- Runtime stage ----
FROM node:24-alpine AS runtime
# git: bot commit/push engine; python3: generated-app verification
RUN apk add --no-cache git python3
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4310
ENV VYNTHERYX_DB_PATH=/app/data/vyntheryx.db
ENV VYNTHERYX_KEY_PATH=/app/data/.vyntheryx.key
# Opt-in in-process scheduler; set VYNTHERYX_SCHEDULER=0 if GitHub Actions
# should remain the only engine (avoid double runs / token burn).
ENV VYNTHERYX_SCHEDULER=1

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/agents ./agents
COPY --from=build /app/applications ./applications
COPY --from=build /app/reports ./reports
COPY --from=build /app/docs ./docs
COPY --from=build /app/README.md ./README.md
# Sweep source inputs: the always-on all-25 sweep audits real repo data
# (API routes, web source, workflows, Dockerfile). Without these the
# backend agent parses 0 routes, finds no /health, and fails the sweep
# 24/25 on the deployed host while passing 25/25 in a full checkout.
COPY --from=build /app/apps/api/src ./apps/api/src
COPY --from=build /app/apps/web/src ./apps/web/src
COPY --from=build /app/.github/workflows ./.github/workflows
COPY --from=build /app/Dockerfile ./Dockerfile
COPY --from=build /app/CONTRIBUTING.md ./CONTRIBUTING.md

# SQLite DB + vault key live here; mount a persistent volume/disk at
# /app/data or they reset on every redeploy/restart.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

VOLUME ["/app/data"]
EXPOSE 4310

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4310)+'/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]
