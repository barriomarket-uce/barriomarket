#!/usr/bin/env bash
# Live tracking latency (HU-02, BM-50): p95 below 300 ms, from the ts of the telemetry to the client.
#   1. Checks that the cluster is the expected one (lib/target.sh).
#   2. courier-sim on this machine: 20 couriers, legs of 30 s and a position every second.
#   3. apps/e2e-tests/src/tracking: 20 orders, each one with the WebSocket of its customer through Kong, on this
#      machine too: one clock for both ends. Then it reads the routes, which come from DynamoDB.
# It fails with the limits of apps/e2e-tests/src/tracking/evaluate.ts. It takes about 2 minutes and leaves 20 orders
# delivered. --gateway balancer measures through the NLB that gateway-balancer.sh adds to QA; without it, Kong is reached
# as in the profile. Reports go to ~/.bm-academy/tracking-latency/<run>/.
# Usage: bash scripts/academy/tracking-latency.sh [--profile integration|full] [--target academy|kind]
#          [--gateway tunnel|balancer]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"
export ORDERS=20 LEG_MS=30000 INTERVAL_MS=1000

log() { printf '[tracking-latency] %s\n' "$*"; }
fail() {
  printf '[tracking-latency] ERROR: %s\n' "$*" >&2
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
    --gateway)
      GATEWAY_MODE="${2:-}"
      [[ "$GATEWAY_MODE" == "tunnel" || "$GATEWAY_MODE" == "balancer" ]] || fail "Invalid gateway '${GATEWAY_MODE}' (expected tunnel or balancer)."
      shift 2
      ;;
    -h | --help)
      sed -n '2,12p' "$0"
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
WORK="${HOME}/.bm-academy/tracking-latency/${RUN_ID}"
PIDS=()
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
trap target_cleanup EXIT

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" order-query-service order-command-service fleet-dispatch-engine tracking-service
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
target_identity
target_gateway
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, run ${RUN_ID})."

# --- 2. courier-sim --------------------------------------------------------------------------
target_mqtt
bash "${ROOT}/.github/scripts/start-courier-sim.sh" "$ORDERS" "${WORK}/courier-sim.log" "tracking-${RUN_ID}" "" \
  "$((LEG_MS / 1000))s" "$((INTERVAL_MS / 1000))s"

# --- 3. Measure --------------------------------------------------------------------------------
target_run tracking "Live tracking latency"
