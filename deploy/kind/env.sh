# shellcheck shell=bash
# Names of the local cluster, sourced by up.sh, down.sh and scripts/academy/lib/target.sh. Everything uses this
# kubeconfig and names this context, so the kubeconfig of the user is neither read nor changed.
# shellcheck disable=SC2034 # used by the scripts that source this file
KIND_CLUSTER="bm-local"
KIND_CONTEXT="kind-${KIND_CLUSTER}"
KIND_HOME="${HOME}/.bm-academy/kind"
KIND_KUBECONFIG="${KIND_HOME}/kubeconfig"
KIND_BALANCER="bm-local-lb"
KIND_BALANCER_PORT=18081
# The brokers and the stores, in a project of Docker Compose with its own volumes: what the load tests leave there never
# reaches the everyday one (barriomarket). Another name must start the same way, or down.sh refuses to delete it.
KIND_COMPOSE_PREFIX="barriomarket-kind"
KIND_COMPOSE_PROJECT="${KIND_COMPOSE_PROJECT:-${KIND_COMPOSE_PREFIX}}"
# pwd -W: the path as Docker for Windows wants it, in Git Bash
KIND_COMPOSE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../compose" && (pwd -W 2>/dev/null || pwd))/docker-compose.yml"
# Development client and password of the token issuer (deploy/compose/docker-compose.yml)
KIND_API_CLIENT_ID="localapiclient0000000000001"
KIND_DEMO_PASSWORD="${DEMO_PASSWORD:-barrio-local-1}"

kind_compose() { docker compose -p "$KIND_COMPOSE_PROJECT" -f "$KIND_COMPOSE_FILE" "$@"; }

# Only the project of this folder can be created or deleted
kind_check_project() {
  [[ "$KIND_COMPOSE_PROJECT" == "$KIND_COMPOSE_PREFIX"* ]] && return
  printf '[kind] ERROR: the project of Docker Compose is "%s", and its name must start with "%s". Nothing was changed.\n' \
    "$KIND_COMPOSE_PROJECT" "$KIND_COMPOSE_PREFIX" >&2
  return 1
}

# The one of the PATH, or the one of the README
kind_command() {
  if command -v kind >/dev/null 2>&1; then
    printf 'kind'
  else
    printf '%s' "${HOME}/.bm-academy/bin/kind"
  fi
}
