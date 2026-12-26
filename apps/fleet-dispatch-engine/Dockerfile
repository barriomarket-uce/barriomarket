# syntax=docker/dockerfile:1.7
# fleet-dispatch-engine (Go 1.27). Build context: repository root.
#   docker buildx build -f apps/fleet-dispatch-engine/Dockerfile -t barriomarket/fleet-dispatch-engine:local --load .

# Cross-compile on the native platform (no QEMU emulation of the Go toolchain).
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
# The image builds the module alone; go.work only joins the modules of the monorepo.
ENV GOWORK=off CGO_ENABLED=0

COPY apps/fleet-dispatch-engine/go.mod apps/fleet-dispatch-engine/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY apps/fleet-dispatch-engine/cmd/engine/ cmd/engine/
COPY apps/fleet-dispatch-engine/internal/ internal/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-s -w" -o /out/engine ./cmd/engine

# Static binary: no shell, no package manager, non-root user (65532)
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=build /out/engine /engine
USER 65532:65532
# HTTP (health and metrics) and gRPC
EXPOSE 8080 9090
ENTRYPOINT ["/engine"]
