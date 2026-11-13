# adash: API + built web UI in one Node 22 container.
FROM node:22-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml ./
# tsx (runtime TS loader) and vite (build) are devDependencies, so install everything.
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# The DB and uploaded photos (<dir of ADASH_DB>/uploads = /data/uploads) share the /data volume.
ENV NODE_ENV=production \
    PORT=4321 \
    ADASH_DB=/data/adash.db
VOLUME ["/data"]
EXPOSE 4321
# tsx directly (not "pnpm start") so SIGTERM from `docker stop` reaches the server.
CMD ["node_modules/.bin/tsx", "--disable-warning=ExperimentalWarning", "server/index.ts"]
