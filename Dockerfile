# syntax=docker/dockerfile:1
# The build output is plain JavaScript, the same for every platform. It is built once, on the
# builder's own platform: `npm ci` crashes under the emulation of another one.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && mkdir /data

FROM node:24-alpine
# Inside a container the server must listen on every interface, so it requires the token (ADR 0011).
ENV NODE_ENV=production \
	DUO_SEEN_HOST=0.0.0.0 \
	DUO_SEEN_PORT=4820 \
	DUO_SEEN_DATA_DIR=/data
# No RUN in this stage, so the image of another platform needs no emulation.
COPY --from=build --chown=node:node /data /data
USER node
WORKDIR /app
COPY --from=build --chown=node:node /src/apps/server/dist ./dist
VOLUME /data
EXPOSE 4820
ENTRYPOINT ["node", "dist/cli.mjs"]
