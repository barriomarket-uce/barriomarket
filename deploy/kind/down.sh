#!/usr/bin/env bash
# Deletes the cluster of up.sh, its balancer and its kubeconfig. Docker Compose keeps running.
# Usage: bash deploy/kind/down.sh
set -euo pipefail

# shellcheck source=deploy/kind/env.sh
source "$(cd "$(dirname "$0")" && pwd)/env.sh"
docker rm -f "$KIND_BALANCER" >/dev/null 2>&1 || true
"$(kind_command)" delete cluster --name "$KIND_CLUSTER" --kubeconfig "$KIND_KUBECONFIG"
rm -f "$KIND_KUBECONFIG" "${KIND_HOME}/access.pem" "${KIND_HOME}/haproxy.cfg" "${KIND_HOME}/images"
printf '[kind] Deleted. Docker Compose is still up: docker compose -f deploy/compose/docker-compose.yml --profile infra --profile web down\n'
