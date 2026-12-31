#!/usr/bin/env bash
# Pod recovery test (REQ-18, BM-49): constant traffic through Kong while pods are deleted and rolled out.
#   1. Checks, before any change, that the cluster is the expected one and that its replicas are the ones of
#      the profile (lib/target.sh). Otherwise it ends without touching anything.
#   2. courier-sim on this machine delivers one order, so there is a route to read.
#   3. apps/e2e-tests/src/recovery: about 30 requests/s without retries; deletes a pod and restarts the rollout of
#      web, order-query-service, order-command-service and tracking-service, one by one. With --profile full,
#      it ends deleting a pod of Kong behind the NLB. --only gateway does just that, with Kong as in PROD and the
#      services as in the profile (gateway-balancer.sh).
# It fails with the limits of apps/e2e-tests/src/recovery/evaluate.ts. It leaves about 5 orders per second in
# CREATED, which are cancelled 15 minutes later because nobody pays them, and 9,999 units of each product: run it
# after the videos. Reports and logs go to ~/.bm-academy/pod-recovery/<run>/.
# Usage: bash scripts/academy/pod-recovery.sh [--profile integration|full] [--target academy|kind] [--only gateway]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
PROFILE="integration"
TARGET="academy"
ONLY=""
COURIERS=5
SERVICES=(web order-query-service order-command-service tracking-service)

log() { printf '[pod-recovery] %s\n' "$*"; }
fail() {
  printf '[pod-recovery] ERROR: %s\n' "$*" >&2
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
    --only)
      ONLY="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,14p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$PROFILE" == "integration" || "$PROFILE" == "full" ]] || fail "Invalid profile '${PROFILE}' (expected integration or full)."
[[ -z "$ONLY" || "$ONLY" == "gateway" ]] || fail "Invalid step '${ONLY}' (expected gateway)."
# shellcheck disable=SC2034 # read by target.sh
[[ "$ONLY" == "gateway" ]] && GATEWAY_MODE="balancer"
commands=(kubectl node npx go)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/pod-recovery/${RUN_ID}"
PIDS=()
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
trap target_cleanup EXIT

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" "${SERVICES[@]}"
target_check_replicas bm-edge kong-kong
mkdir -p "$WORK"
target_identity
target_gateway
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (profile ${PROFILE}, run ${RUN_ID})."

# --- 2. courier-sim --------------------------------------------------------------------------
target_mqtt
bash "${ROOT}/.github/scripts/start-courier-sim.sh" "$COURIERS" "${WORK}/courier-sim.log" "recovery-${RUN_ID}" "" 3s 1s

# --- 3. Test -----------------------------------------------------------------------------------
export ONLY
target_run recovery "Pod recovery test"
