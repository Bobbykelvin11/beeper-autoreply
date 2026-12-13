# SocialBot on Render's FREE web service (no card): one container with Beeper Server + the bot worker.
# Render's disk is wiped on every restart/spin-down, so render/statesync.sh saves /data (bridges + memory)
# encrypted to your PRIVATE GitHub repo every few minutes and restores it on start.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/test ./test
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl jq openssl tar gzip libstdc++6 tini coreutils \
 && rm -rf /var/lib/apt/lists/*
RUN set -eux; \
    case "${TARGETARCH:-$(dpkg --print-architecture)}" in arm64) A=arm64;; *) A=x64;; esac; \
    URL="$(curl -fsSL "https://api.beeper.com/desktop/update-feed.json?bundleID=com.automattic.beeper.server&platform=linux&channel=stable&arch=$A" | jq -r .url)"; \
    mkdir /opt/beeper && curl -fsSL "$URL" | tar -xz -C /opt/beeper; \
    ln -s "$(find /opt/beeper -type f -name beeper-server | head -n1)" /usr/local/bin/beeper-server
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server/package.json ./
COPY render/entrypoint.sh render/statesync.sh /usr/local/bin/
RUN chmod 755 /usr/local/bin/entrypoint.sh /usr/local/bin/statesync.sh && mkdir -p /data/worker /data/beeper && chown -R node:node /data
USER node
ENV NODE_ENV=production DATA_DIR=/data/worker BEEPER_SERVER_DATA_DIR=/data/beeper BEEPER_BASE_URL=http://127.0.0.1:23374 \
    HOST=0.0.0.0 NTFY_URL=off NODE_OPTIONS=--max-old-space-size=160
EXPOSE 10000
ENTRYPOINT ["tini", "--", "/usr/local/bin/entrypoint.sh"]
