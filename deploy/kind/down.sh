#!/usr/bin/env bash
# Deletes what up.sh creates: the cluster, its balancer, its kubeconfig, and the containers and volumes of its own project
# of Docker Compose (env.sh). With any other project it refuses and deletes nothing.
# Usage: bash deploy/kind/down.sh
set -euo pipefail

# shellcheck source=deploy/kind/env.sh
source "$(cd "$(dirname "$0")" && pwd)/env.sh"
kind_check_project
docker rm -f "$KIND_BALANCER" >/dev/null 2>&1 || true
"$(kind_command)" delete cluster --name "$KIND_CLUSTER" --kubeconfig "$KIND_KUBECONFIG"
rm -f "$KIND_KUBECONFIG" "${KIND_HOME}/access.pem" "${KIND_HOME}/haproxy.cfg" "${KIND_HOME}/images"
# After the cluster, whose nodes are in the network of the project
kind_compose --profile infra --profile apps --profile web down --volumes
printf '[kind] Deleted, with the project %s of Docker Compose and its volumes.\n' "$KIND_COMPOSE_PROJECT"
