# syntax=docker/dockerfile:1.7
# Catalog editor (Strapi). Build context: repository root. Only this folder is copied: a dependency missing from
# its package.json would otherwise be found in the node_modules of the root.
#   docker buildx build -f apps/catalog-cms/Dockerfile -t barriomarket/catalog-cms:local --load .

# Everything that runs does it on the native platform. The result is JavaScript, the same for every architecture.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /app
ENV NODE_ENV=production STRAPI_TELEMETRY_DISABLED=true STRAPI_DISABLE_EE=true
COPY tools/npm/npm-ci.mjs /tools/
COPY apps/catalog-cms/package.json apps/catalog-cms/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm node /tools/npm-ci.mjs --include=dev --no-audit --no-fund
COPY apps/catalog-cms/ ./
RUN node node_modules/@strapi/strapi/bin/strapi.js build

# Production dependencies of the target architecture. npm downloads its binaries (sharp) without running them,
# so an arm64 image needs no emulation. The compiler that only the build of the panel uses stays out.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS dependencies
ARG TARGETARCH
WORKDIR /app
COPY tools/npm/npm-ci.mjs /tools/
COPY apps/catalog-cms/package.json apps/catalog-cms/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    cpu="$TARGETARCH"; if [ "$cpu" = amd64 ]; then cpu=x64; fi; \
    node /tools/npm-ci.mjs --omit=dev --ignore-scripts --no-audit --no-fund --os=linux --libc=glibc --cpu="$cpu" \
    && find node_modules -type d -name @esbuild -prune -exec rm -rf {} +

# Node without npm and without a shell. User 65532, no root.
FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:985b7a195968208e02e7af9713e0941b395b71a0cc861f218991076a73a28533
WORKDIR /app
ENV NODE_ENV=production STRAPI_TELEMETRY_DISABLED=true STRAPI_DISABLE_EE=true
# Gives the memory of each processed photo back to the system. Without it, glibc kept 366 MiB after 24 photos of
# 12 megapixels, and with it 123
ENV MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072
COPY --from=dependencies /app/node_modules ./node_modules
# Strapi finds the compiled code through tsconfig.json
COPY --from=build /app/package.json /app/tsconfig.json /app/favicon.png ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/database ./database
COPY --from=build /app/src/seed/photos ./src/seed/photos
# The volume of the photos goes on public/uploads, and a new one takes its owner from here
COPY --from=build --chown=65532:65532 /app/public ./public
USER 65532:65532
EXPOSE 1337
CMD ["node_modules/@strapi/strapi/bin/strapi.js", "start"]
