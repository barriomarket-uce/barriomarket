# syntax=docker/dockerfile:1.7
# Web app (Next.js static export served by nginx). Build context: repository root.
#   docker buildx build -f apps/web/Dockerfile -t barriomarket/web:local --load .

# The export is the same for every architecture: it is built once, on the native platform.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1

# npm checks the lock file against every workspace
COPY package.json package-lock.json ./
COPY tools/npm/npm-ci.mjs tools/npm/
COPY apps/web/package.json apps/web/
COPY apps/e2e-tests/package.json apps/e2e-tests/
COPY apps/catalog-service/package.json apps/catalog-service/
# No install scripts: the one of the root is husky, and the dependencies of this app need none
RUN --mount=type=cache,target=/root/.npm \
    node tools/npm/npm-ci.mjs --ignore-scripts --no-audit --no-fund --workspace apps/web --include-workspace-root=false

COPY apps/web/ apps/web/
# For /docs/api
COPY apps/auth-tenant-service/openapi.yaml apps/auth-tenant-service/
COPY apps/order-command-service/openapi.yaml apps/order-command-service/
COPY apps/order-query-service/openapi.yaml apps/order-query-service/
COPY apps/payment-service/openapi.yaml apps/payment-service/
COPY apps/tracking-service/openapi.yaml apps/tracking-service/
COPY apps/catalog-service/openapi.yaml apps/catalog-service/
COPY apps/inventory-service/openapi.yaml apps/inventory-service/
RUN cd apps/web && npx --no-install next build && node scripts/build-api-docs.mjs && node scripts/check-build.mjs \
    && node scripts/csp-hashes.mjs out /csp-hashes.conf

# Image of the NGINX maintainers, stable branch. User 101, no root.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6
COPY apps/web/nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /csp-hashes.conf /etc/nginx/csp-hashes.conf
COPY --from=build /src/apps/web/out/ /usr/share/nginx/html/
USER 101:101
EXPOSE 8080
# Without the entrypoint of the image, which edits the configuration on start
ENTRYPOINT ["nginx", "-g", "daemon off;"]
