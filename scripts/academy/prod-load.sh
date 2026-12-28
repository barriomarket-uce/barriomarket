#!/usr/bin/env bash
# PROD load test of an environment (REQ-08, BM-35): infra/k6/prod-load.js through Kong, and what the orders and the
# latencies say afterwards (apps/e2e-tests/src/load/verify-prod-load.ts).
#   1. Checks that the cluster is the expected one, with the replicas of the profile (lib/target.sh). Kong is the
#      NLB with --profile full; a kubectl port-forward with --profile integration (QA only validates the script, at
#      a reduced SCALE).
#   2. courier-sim on this machine against Mosquitto, with a courier id prefix of its own per run (at least one
#      courier per flow, so no order waits for a delivery).
#   3. Baseline: the metrics of each pod of fleet-dispatch-engine and order-query-service, by its name. The histograms
#      count since the pod started, and only the load is measured.
#   4. k6 with tokens of demo-customer and demo-owner (passwords never printed). It also fails when Kong adds 10 ms or
#      more to a request (p95 of X-Kong-Proxy-Latency, REQ-14).
#   5. The verifier: every completed flow with a courier, HTTP errors < 0.1 % and p95 < 500 ms; and, from every pod that
#      there is now, dispatch p99 < 1 s and projection lag p95 < 500 ms.
# Exit code: 0 passed; 1 k6, the orders, HTTP or a latency failed; 2 not valid: the orders and HTTP passed, and the
# latencies were not measured (a pod restarted or disappeared, or something else was dispatching).
# Every process it starts (port-forwards, courier-sim) is stopped on exit. Reports and logs go to
# ~/.bm-academy/prod-load/<run>/ (outside the repository).
# Usage: bash scripts/academy/prod-load.sh [--profile integration|full] [--target academy|kind] [--scale <0-2>]
#                                          [--duration <k6 duration>] [--couriers <n>]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"
SCALE=""
DURATION="2m"
COURIERS=200

log() { printf '[prod-load] %s\n' "$*"; }
fail() {
  printf '[prod-load] ERROR: %s\n' "$*" >&2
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
    --scale)
      SCALE="${2:-}"
      shift 2
      ;;
    --duration)
      DURATION="${2:-}"
      shift 2
      ;;
    --couriers)
      COURIERS="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
case "$PROFILE" in
  full) SCALE="${SCALE:-1}" ;;
  integration) SCALE="${SCALE:-0.2}" ;;
  *) fail "Invalid profile '${PROFILE}' (expected integration or full)." ;;
esac
commands=(kubectl k6 node npx go)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/prod-load/${RUN_ID}"
PIDS=()
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
trap target_cleanup EXIT

# verifier <baseline|verify>: with every pod that runs now. Directly and not through Nx, which turns a 2 into a 1.
verifier() {
  pod_metrics fleet-dispatch-engine /metrics
  FLEET_PODS="$METRICS_PODS"
  pod_metrics order-query-service /actuator/prometheus
  ORDER_QUERY_PODS="$METRICS_PODS"
  export FLEET_PODS ORDER_QUERY_PODS
  (cd "${ROOT}/apps/e2e-tests" && npx tsx src/load/verify-prod-load.ts "$1")
}

# --- 1. Checks and gateway -----------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" order-query-service order-command-service fleet-dispatch-engine
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
REPORT_DIR="$WORK"
command -v cygpath >/dev/null 2>&1 && REPORT_DIR="$(cygpath -m "$WORK")"
export REPORT_DIR KUBE_CONTEXT COGNITO_REGION="$REGION"
target_identity
target_gateway
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, SCALE ${SCALE}, ${DURATION}, run ${RUN_ID})."

# --- 2. courier-sim ------------------------------------------------------------------------
target_mqtt
bash "${ROOT}/.github/scripts/start-courier-sim.sh" "$COURIERS" "${WORK}/courier-sim.log" "load-${RUN_ID}"

# --- 3. Baseline ---------------------------------------------------------------------------
baseline_status=0
verifier baseline || baseline_status=$?
if [[ "$baseline_status" -eq 2 ]]; then
  log "NOT VALID: there is no baseline to measure from, and no load was sent. Run it again." >&2
  exit 2
fi
[[ "$baseline_status" -eq 0 ]] || fail "The baseline could not be read. No load was sent."

# --- 4. k6 ---------------------------------------------------------------------------------
k6_status=0
(cd "$ROOT" && k6 run --quiet -e SCALE="$SCALE" -e DURATION="$DURATION" -e RUN_ID="$RUN_ID" \
  -e K6_SUMMARY_PATH="${REPORT_DIR}/prod-load-summary.json" infra/k6/prod-load.js) || k6_status=$?

# --- 5. Verifier ---------------------------------------------------------------------------
verify_status=0
verifier verify || verify_status=$?
log "Reports in ${WORK} (k6 exit ${k6_status}, verifier exit ${verify_status})."
[[ "$k6_status" -eq 0 ]] || fail "PROD load test failed: k6 did not pass."
case "$verify_status" in
  0) log "[OK] PROD load test passed." ;;
  2)
    log "NOT VALID: orders and HTTP passed, but the latencies were not measured (the reasons are in the report)." >&2
    exit 2
    ;;
  *) fail "PROD load test failed." ;;
esac
