#!/usr/bin/env bash
# Versions of the platform charts, sourced by gateway-balancer.sh and deploy/kind/up.sh. Their only source is
# deploy-platform.sh. Requires ROOT in the caller.

# pinned <variable>: for example, pinned KONG_CHART_VERSION
pinned() { sed -n "s/^$1=\"\([^\"]*\)\".*/\1/p" "${ROOT}/scripts/academy/deploy-platform.sh"; }
