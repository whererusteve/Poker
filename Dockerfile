# The game server in a container, for hosting online tables later.
#
#   docker build -t poker .
#   docker run --rm -p 8787:8787 poker
#
# Then open http://localhost:8787. Nothing in here is published anywhere by
# itself: a host has to run it.

# 1. Build the game and the server.
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/game/package.json packages/game/
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# 2. Run it: just Node, the built files and the content. No dev tools, no source.
FROM node:22-slim
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /src/apps/server/dist/server.mjs apps/server/dist/server.mjs
COPY --from=build /src/apps/client/dist apps/client/dist
COPY --from=build /src/content content
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "apps/server/dist/server.mjs"]
