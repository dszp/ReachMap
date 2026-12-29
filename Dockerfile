# The app for a server of your own. docs/docker.md says how to set it up.
# Pinned by digest, so a build is repeatable. Take a new one when Node or Debian has a security fix, and at least once a month.
ARG NODE=docker.io/library/node:24-trixie-slim@sha256:b44e0a7ec392495ac86efbc9de372f1924e45c4921257ff8692af039930cd2bb

FROM ${NODE} AS build
WORKDIR /app
RUN npm install --global pnpm@11.11.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN node tools/build-client.ts && node tools/build-node.ts

FROM ${NODE}
# The server is one file, so nothing here needs a package manager.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn* \
  && install -d -o node -g node -m 0700 /data
COPY --from=build /app/dist/node /app
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=8787
WORKDIR /app
USER 1000:1000
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "server.js", "health"]
ENTRYPOINT ["node", "server.js"]
