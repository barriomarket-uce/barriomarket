#!/usr/bin/env bash
# PROD load test of an AWS Academy environment (REQ-08, BM-35): infra/k6/prod-load.js through
# Kong and the dispatch/projection verifier (nx run e2e-tests:prod-load-verify).
#   1. Kong: the NLB with --profile full; a kubectl port-forward with --profile integration (QA
#      only validates the script, at a reduced SCALE).
#   2. courier-sim on this machine against Mosquitto through a port-forward, with the credentials
#      of the mosquitto-auth Secret and a courier id prefix of its own per run (at least
#      one courier per flow, so no order waits for a delivery).
#   3. k6 with Cognito tokens of demo-customer and demo-owner (passwords from SSM, never printed).
#      It also fails when Kong adds 10 ms or more to a request (p95 of X-Kong-Proxy-Latency, REQ-14).
#   4. One port-forward per pod of fleet-dispatch-engine and order-query-service, so the verifier
#      adds the histograms of every replica (2 in PROD).
#   5. The verifier: every completed flow with a courier, dispatch p99 < 1 s, projection lag p95 < 500 ms,
#      HTTP errors < 0.1 % and p95 < 500 ms.
# Every process it starts (port-forwards, courier-sim) is stopped on exit. Reports and logs go to
# ~/.bm-academy/prod-load/<timestamp>/ (outside the repository).
# Usage: bash scripts/academy/prod-load.sh [--profile integration|full] [--scale <0-2>]
#                                          [--duration <k6 duration>] [--couriers <n>]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
APP_NAMESPACE="bm-apps"

PROFILE="integration"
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
      sed -n '2,19p' "$0"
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

for cmd in aws terraform kubectl k6 node npx go; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" ||
  fail "AWS credentials are missing or expired."
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
# shellcheck source=scripts/academy/lib/seed-credentials.sh
source "${SCRIPTS}/lib/seed-credentials.sh"
# shellcheck source=scripts/academy/lib/persistent-outputs.sh
source "${SCRIPTS}/lib/persistent-outputs.sh"

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/prod-load/${RUN_ID}"
mkdir -p "$WORK"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  if [[ -f "${WORK}/courier-sim.log.pid" ]]; then kill "$(cat "${WORK}/courier-sim.log.pid")" 2>/dev/null || true; fi
}
trap cleanup EXIT

# Starts a port-forward in the background and waits until the local port answers.
NEXT_PORT=18100
port_forward() {
  local namespace="$1" target="$2" remote="$3" port="$NEXT_PORT"
  NEXT_PORT=$((NEXT_PORT + 1))
  kubectl -n "$namespace" port-forward "$target" "${port}:${remote}" >"${WORK}/pf-${port}.log" 2>&1 &
  PIDS+=($!)
  for _ in $(seq 1 30); do
    grep -q 'Forwarding from' "${WORK}/pf-${port}.log" 2>/dev/null && break
    sleep 1
  done
  grep -q 'Forwarding from' "${WORK}/pf-${port}.log" || fail "port-forward to ${namespace}/${target} did not start."
  PF_PORT="$port"
}

# --- Identity -------------------------------------------------------------------------
persistent_init
COGNITO_CLIENT_ID="$(persistent_output bm_api_client_id)"
[[ -n "$COGNITO_CLIENT_ID" ]] || fail "Output bm_api_client_id of the persistent stack not found. Run bootstrap.sh first."
PROD_LOAD_CUSTOMER_PASSWORD="$(seed_store_get demo-customer)"
PROD_LOAD_OWNER_PASSWORD="$(seed_store_get demo-owner)"
[[ -n "$PROD_LOAD_CUSTOMER_PASSWORD" && -n "$PROD_LOAD_OWNER_PASSWORD" ]] || fail "Seed user passwords not found."
export COGNITO_REGION="$REGION" COGNITO_CLIENT_ID
export PROD_LOAD_CUSTOMER_USERNAME=demo-customer PROD_LOAD_CUSTOMER_PASSWORD
export PROD_LOAD_OWNER_USERNAME=demo-owner PROD_LOAD_OWNER_PASSWORD

# --- 1. Gateway -------------------------------------------------------------------------
if [[ "$PROFILE" == "full" ]]; then
  lb="$(kubectl -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
  [[ -n "$lb" ]] || fail "The Kong proxy has no load balancer hostname."
  BASE_URL="http://${lb}"
else
  port_forward bm-edge svc/kong-kong-proxy 80
  BASE_URL="http://localhost:${PF_PORT}"
fi
export BASE_URL
log "Gateway: ${BASE_URL} (profile ${PROFILE}, SCALE ${SCALE}, ${DURATION}, run ${RUN_ID})"

# --- 2. courier-sim ------------------------------------------------------------------------
port_forward bm-messaging svc/mosquitto 1883
MQTT_URL="mqtt://localhost:${PF_PORT}"
MQTT_USERNAME="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_USER}' | base64 -d)"
MQTT_PASSWORD="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_PASSWORD}' | base64 -d)"
export MQTT_URL MQTT_USERNAME MQTT_PASSWORD
bash "${ROOT}/.github/scripts/start-courier-sim.sh" "$COURIERS" "${WORK}/courier-sim.log" "load-${RUN_ID}"

# --- 3. k6 ---------------------------------------------------------------------------------
summary="${WORK}/prod-load-summary.json"
k6_status=0
(cd "$ROOT" && k6 run --quiet -e SCALE="$SCALE" -e DURATION="$DURATION" -e RUN_ID="$RUN_ID" \
  -e K6_SUMMARY_PATH="$summary" infra/k6/prod-load.js) || k6_status=$?

# --- 4. Metrics of every pod ------------------------------------------------------------------
# Sets METRICS_URLS (no command substitution: the port-forwards must stay in PIDS of this shell).
pod_metrics_urls() {
  local app="$1" path="$2" pod
  METRICS_URLS=""
  for pod in $(kubectl -n "$APP_NAMESPACE" get pods -l "app=${app}" --field-selector=status.phase=Running \
    -o jsonpath='{.items[*].metadata.name}'); do
    port_forward "$APP_NAMESPACE" "pod/${pod}" 8080
    METRICS_URLS+="${METRICS_URLS:+,}http://localhost:${PF_PORT}${path}"
  done
  [[ -n "$METRICS_URLS" ]] || fail "No running pod of ${app}."
}
pod_metrics_urls fleet-dispatch-engine /metrics
FLEET_METRICS_URLS="$METRICS_URLS"
pod_metrics_urls order-query-service /actuator/prometheus
ORDER_QUERY_METRICS_URLS="$METRICS_URLS"
export FLEET_METRICS_URLS ORDER_QUERY_METRICS_URLS
log "Metrics from $(tr ',' '\n' <<<"$FLEET_METRICS_URLS" | wc -l | tr -d ' ') fleet and $(tr ',' '\n' <<<"$ORDER_QUERY_METRICS_URLS" | wc -l | tr -d ' ') order-query pods."

# --- 5. Verifier ---------------------------------------------------------------------------
verify_status=0
(cd "$ROOT" && K6_SUMMARY_PATH="$summary" npx nx run e2e-tests:prod-load-verify --output-style=static) || verify_status=$?
[[ -f "${ROOT}/prod-load-report.md" ]] && mv "${ROOT}/prod-load-report.md" "${WORK}/"
log "Reports in ${WORK} (k6 exit ${k6_status}, verifier exit ${verify_status})."
[[ "$k6_status" -eq 0 && "$verify_status" -eq 0 ]] || fail "PROD load test failed."
log "[OK] PROD load test passed."
