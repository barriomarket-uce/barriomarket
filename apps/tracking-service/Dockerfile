# syntax=docker/dockerfile:1.7
# tracking-service (Go 1.27). Build context: repository root.
#   docker buildx build -f apps/tracking-service/Dockerfile -t barriomarket/tracking-service:local --load .

# Cross-compile on the native platform (no QEMU emulation of the Go toolchain).
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
# The image builds the module alone; go.work only joins the modules of the monorepo.
ENV GOWORK=off CGO_ENABLED=0

COPY apps/tracking-service/go.mod apps/tracking-service/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY apps/tracking-service/cmd/tracking/ cmd/tracking/
COPY apps/tracking-service/internal/ internal/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags "-s -w" -o /out/tracking ./cmd/tracking

# Static binary: no shell, no package manager, non-root user (65532)
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=build /out/tracking /tracking
USER 65532:65532
# API, WebSocket, health and metrics
EXPOSE 8080
ENTRYPOINT ["/tracking"]
