#!/usr/bin/env bash
# Concurrent assignment (HU-01, BM-50): a p99 below 1 s with every order of a store marked as ready at once.
#   1. Checks that the cluster is the expected one (lib/target.sh).
#   2. courier-sim on this machine: 75 couriers that accept and 15 that reject every offer. More of the first ones than
#      orders, also in the biggest round.
#   3. apps/e2e-tests/src/burst: three rounds of 30 orders, which decide together, and one of 60 without a limit of
#      time, for the capacity with one store. In all of them, one courier for each order and one trip at a time.
# It fails with the limits of apps/e2e-tests/src/burst/evaluate.ts. It takes about 2 minutes and leaves 150 orders
# delivered. Nothing else can dispatch orders meanwhile. Reports go to ~/.bm-academy/assignment-burst/<run>/.
# Usage: bash scripts/academy/assignment-burst.sh [--profile integration|full] [--target academy|kind]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"
ACCEPTING=75
REJECTING=15

log() { printf '[assignment-burst] %s\n' "$*"; }
fail() {
  printf '[assignment-burst] ERROR: %s\n' "$*" >&2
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
      sed -n '2,11p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$PROFILE" == "integration" || "$PROFILE" == "full" ]] || fail "Invalid profile '${PROFILE}' (expected integration or full)."
commands=(kubectl node npx go)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/assignment-burst/${RUN_ID}"
PIDS=()
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
trap target_cleanup EXIT

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" order-query-service order-command-service fleet-dispatch-engine
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
target_identity
target_gateway
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, run ${RUN_ID})."
pod_metrics_urls fleet-dispatch-engine /metrics
export FLEET_METRICS_URLS="$METRICS_URLS"

# --- 2. courier-sim --------------------------------------------------------------------------
target_mqtt
simulator="${ROOT}/.github/scripts/start-courier-sim.sh"
bash "$simulator" "$ACCEPTING" "${WORK}/couriers-accept.log" "burst-${RUN_ID}" "" 5s 2s accept
bash "$simulator" "$REJECTING" "${WORK}/couriers-reject.log" "burst-no-${RUN_ID}" "" 5s 2s reject

# --- 3. Bursts ---------------------------------------------------------------------------------
target_run burst "Concurrent assignment"
