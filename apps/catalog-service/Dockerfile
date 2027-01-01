# syntax=docker/dockerfile:1.7
# catalog-service (Node 22). Build context: repository root.
#   docker buildx build -f apps/catalog-service/Dockerfile -t barriomarket/catalog-service:local --load .

# JavaScript without native modules: it is built once, on the native platform, for every architecture.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /src
# npm checks the lock file against every workspace
COPY package.json package-lock.json ./
COPY tools/npm/npm-ci.mjs tools/npm/
COPY apps/catalog-service/package.json apps/catalog-service/
COPY apps/web/package.json apps/web/
COPY apps/e2e-tests/package.json apps/e2e-tests/
# No install scripts: the one of the root is husky, and the dependencies of this service need none
RUN --mount=type=cache,target=/root/.npm \
    node tools/npm/npm-ci.mjs --ignore-scripts --no-audit --no-fund --workspace apps/catalog-service --include-workspace-root=false
COPY apps/catalog-service/tsconfig.json apps/catalog-service/tsconfig.build.json apps/catalog-service/
COPY apps/catalog-service/src/ apps/catalog-service/src/
RUN cd apps/catalog-service && npx --no-install tsc -p tsconfig.build.json
# Only what runs. The links to the workspaces point outside the image
RUN --mount=type=cache,target=/root/.npm \
    node tools/npm/npm-ci.mjs --omit=dev --ignore-scripts --no-audit --no-fund --workspace apps/catalog-service --include-workspace-root=false \
    && rm -rf node_modules/@barriomarket && mkdir -p apps/catalog-service/node_modules

# Node without npm and without a shell. User 65532, no root.
FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:985b7a195968208e02e7af9713e0941b395b71a0cc861f218991076a73a28533
WORKDIR /app/apps/catalog-service
ENV NODE_ENV=production
COPY --from=build /src/node_modules /app/node_modules
# The ones that npm does not put in the root, when there are any
COPY --from=build /src/apps/catalog-service/node_modules ./node_modules
COPY --from=build /src/apps/catalog-service/package.json ./
COPY --from=build /src/apps/catalog-service/dist ./dist
USER 65532:65532
# API, health and metrics; gRPC
EXPOSE 8080 9090
CMD ["dist/main.js"]
