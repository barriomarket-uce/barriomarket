#!/usr/bin/env bash
# Freshness of the catalog (REQ-06, BM-67): how long a change published in Strapi takes to show through Kong.
#   1. Checks that the cluster is the expected one (lib/target.sh), and opens Strapi with a port-forward: it has no
#      public route.
#   2. apps/e2e-tests/src/catalog/freshness.ts publishes 20 prices of one product, one after another. Each one must show in
#      less than 1 s. The price ends as it was, also after an error.
# The password of the administrator of Strapi comes from its Secret and is never printed. Reports go to
# ~/.bm-academy/catalog-freshness/<run>/.
# Usage: bash scripts/academy/catalog-freshness.sh [--profile integration|full] [--target academy|kind]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"

log() { printf '[catalog-freshness] %s\n' "$*"; }
fail() {
  printf '[catalog-freshness] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      PROFILE="${2:-}"
      shift 2
      ;;
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,9p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$PROFILE" == "integration" || "$PROFILE" == "full" ]] || fail "Invalid profile '${PROFILE}' (expected integration or full)."
commands=(kubectl node npx)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/catalog-freshness/${RUN_ID}"
PIDS=()
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
trap target_cleanup EXIT

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" catalog-service
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
target_identity
target_gateway
port_forward "$APP_NAMESPACE" svc/catalog-cms 1337
# admin_secret <key>: a value of the Secret of Strapi
admin_secret() { kube -n "$APP_NAMESPACE" get secret catalog-cms -o "jsonpath={.data.$1}" | base64 -d; }
STRAPI_URL="http://localhost:${PF_PORT}"
STRAPI_ADMIN_EMAIL="$(admin_secret ADMIN_EMAIL)"
STRAPI_ADMIN_PASSWORD="$(admin_secret ADMIN_PASSWORD)"
[[ -n "$STRAPI_ADMIN_EMAIL" && -n "$STRAPI_ADMIN_PASSWORD" ]] || fail "The Secret catalog-cms has no administrator."
export STRAPI_URL STRAPI_ADMIN_EMAIL STRAPI_ADMIN_PASSWORD
export CATALOG_USERNAME="$PROD_LOAD_CUSTOMER_USERNAME" CATALOG_PASSWORD="$PROD_LOAD_CUSTOMER_PASSWORD"
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, run ${RUN_ID})."

# --- 2. Measure --------------------------------------------------------------------------------
target_run catalog "Freshness of the catalog" freshness
