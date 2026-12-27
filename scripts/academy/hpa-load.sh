#!/usr/bin/env bash
# HPA test (REQ-22, BM-49): real write load through Kong until order-command-service has one more replica (2 to 3 in
# PROD, 1 to 2 in QA). It changes neither the threshold, nor the window, nor the requests.
#   1. Checks, before any load, that the cluster is the expected one and that its replicas are the ones of the
#      profile (lib/target.sh), and that a node has room for another pod.
#   2. apps/e2e-tests/src/hpa: runs infra/k6/hpa-load.js (create, pay and accept, without couriers) and writes the
#      CPU and the replicas every 5 s. It ends a minute after the new replica is ready, or after 8 minutes.
# It fails without the new replica, with a 429, with 0.1 % of errors or with a p95 of 500 ms, and says which rate
# was needed when the CPU was short. --rate changes the default (60 writes/s in
# PROD, 30 in QA; at most 70: docs/testing-strategy.md). It leaves thousands of orders in ACCEPTED, and the HPA needs
# 5 minutes to go back: run it last. Reports go to ~/.bm-academy/hpa-load/<run>/.
# Usage: bash scripts/academy/hpa-load.sh [--profile integration|full] [--target academy|kind] [--rate <writes/s>]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"
RATE=""

log() { printf '[hpa-load] %s\n' "$*"; }
fail() {
  printf '[hpa-load] ERROR: %s\n' "$*" >&2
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
    --rate)
      RATE="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
case "$PROFILE" in
  full) RATE="${RATE:-60}" ;;
  integration) RATE="${RATE:-30}" ;;
  *) fail "Invalid profile '${PROFILE}' (expected integration or full)." ;;
esac
[[ "$RATE" =~ ^[0-9]+$ && "$RATE" -ge 3 && "$RATE" -le 70 ]] || fail "Invalid rate '${RATE}' (expected 3 to 70 writes/s)."
commands=(kubectl k6 node npx)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/hpa-load/${RUN_ID}"
PIDS=()
cleanup() { for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done; }
trap cleanup EXIT
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" order-command-service
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
target_identity
target_gateway
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, ${RATE} writes/s, run ${RUN_ID})."

# --- 2. Load ---------------------------------------------------------------------------------
REPORT_DIR="$WORK"
command -v cygpath >/dev/null 2>&1 && REPORT_DIR="$(cygpath -m "$WORK")"
export PROFILE RATE KUBE_CONTEXT RUN_ID REPORT_DIR COGNITO_REGION="$REGION"
status=0
(cd "${ROOT}/apps/e2e-tests" && npx tsx src/hpa/run.ts) || status=$?
log "Reports in ${WORK}."
case "$status" in
  0) log "[OK] HPA test passed." ;;
  2)
    printf '[hpa-load] NOT VALID: the port-forward failed. Run it again.\n' >&2
    exit 2
    ;;
  *) fail "HPA test failed." ;;
esac
