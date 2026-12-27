# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable

WORKDIR /build/server

COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY server/tsconfig.json ./
COPY server/src ./src
RUN pnpm build && pnpm prune --prod


FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV ETAS_HOST=0.0.0.0
ENV ETAS_PORT=3000
ENV ETAS_DATA_DIR=/data
ENV ETAS_DATABASE_NAME=etas.sqlite

WORKDIR /app/server

COPY --from=build --chown=node:node /build/server/package.json ./package.json
COPY --from=build --chown=node:node /build/server/node_modules ./node_modules
COPY --from=build --chown=node:node /build/server/dist ./dist
COPY --chown=node:node agent/proto /app/agent/proto

RUN mkdir -p /data && chown node:node /data

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.ETAS_PORT||3000)+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
