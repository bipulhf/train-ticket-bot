# Train Bot: Node 24 + plain Chromium (Debian package) + Xvfb for a headed browser.
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium xvfb fonts-liberation fonts-noto-core fonts-noto-cjk fonts-beng ca-certificates dumb-init \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production \
    TRAIN_BOT_DATA=/data \
    CHROME_PATH=/usr/bin/chromium \
    DISPLAY=:99 \
    NO_SANDBOX=1 \
    UI_HOST=0.0.0.0 \
    UI_PORT=3000 \
    TZ=Asia/Dhaka

VOLUME ["/data"]
EXPOSE 3000

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["dumb-init", "--", "/usr/local/bin/docker-entrypoint.sh"]
