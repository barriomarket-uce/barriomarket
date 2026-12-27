#!/usr/bin/env bash
# Puts Kong as in PROD at the end of a QA cycle, to try it before PROD (REQ-18, ADR-010, BM-50): 2 replicas, one per
# zone, behind an NLB with cross-zone balancing. The services keep the one replica of QA.
#   1. Checks, before any change, that the cluster is the one of QA with one replica of everything
#      (lib/target.sh), and that every zone has room for another pod of Kong.
#   2. Applies kong-full.yaml, like deploy-platform.sh --profile full, and waits for the NLB, its targets and its DNS.
#   3. Reads in AWS that the cross-zone balancing is on.
#   4. pod-recovery.sh --only gateway: deletes a pod of Kong with traffic through the NLB.
# With --target kind, an HAProxy takes the place of the NLB and step 3 is left out: there is nothing to read.
# From step 2 on, Kong is public, by HTTP. It does not go back: run down.sh next, also if it fails. down.sh deletes the
# NLB, whatever the step it stopped at. It takes about 8 minutes; do not start it without 45 minutes of credentials left.
# Usage: bash scripts/academy/gateway-balancer.sh [--target academy|kind]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
VALUES="${ROOT}/infra/helm/values/academy"
PROFILE="integration"
TARGET="academy"
SERVICES=(web order-query-service order-command-service fleet-dispatch-engine tracking-service)
WAIT_SECONDS=300

log() { printf '[gateway-balancer] %s\n' "$*"; }
fail() {
  printf '[gateway-balancer] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,13p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
commands=(kubectl helm node npx go curl)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
# shellcheck source=scripts/academy/lib/pinned.sh
source "${SCRIPTS}/lib/pinned.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"

# wait_for <what> <command>...: until it succeeds, or WAIT_SECONDS
wait_for() {
  local what="$1" deadline=$((SECONDS + WAIT_SECONDS))
  shift
  until "$@"; do
    ((SECONDS < deadline)) || fail "${what}: not after ${WAIT_SECONDS} s."
    sleep 10
  done
  log "${what}: ready."
}

# --- 1. Checks ----------------------------------------------------------------------------
target_init
target_check_replicas "$APP_NAMESPACE" "${SERVICES[@]}"
target_check_replicas bm-edge kong-kong
export KUBE_CONTEXT
(cd "${ROOT}/apps/e2e-tests" && npx tsx src/recovery/check-room.ts) || fail "Kong does not fit. Nothing was changed."

# --- 2. Kong as in PROD -------------------------------------------------------------------
trap 'status=$?; [[ $status -eq 0 ]] || log "Stopped halfway. Kong may be public: run bash scripts/academy/down.sh when you finish." >&2' EXIT
log "Applying kong-full.yaml: from now on, Kong is public until down.sh."
helm --kube-context "$KUBE_CONTEXT" repo add kong https://charts.konghq.com --force-update >/dev/null
# Without --wait: helm would also wait for the address, which nobody gives in the local cluster
helm --kube-context "$KUBE_CONTEXT" upgrade kong kong/kong -n bm-edge --version "$(pinned KONG_CHART_VERSION)" \
  -f "${VALUES}/kong.yaml" -f "${VALUES}/kong-full.yaml" >/dev/null
kube -n bm-edge rollout status deploy/kong-kong --timeout="${WAIT_SECONDS}s"
kong_nodes() {
  kube -n bm-edge get pods -l app.kubernetes.io/name=kong,app.kubernetes.io/component=app -o jsonpath='{.items[*].spec.nodeName}' | tr -d '\r'
}
# The old pod keeps answering for 30 s while it closes
old_pod_gone() { [[ "$(kong_nodes | wc -w | tr -d ' ')" == "2" ]]; }
wait_for "Two pods of Kong" old_pod_gone
zones="$(for node in $(kong_nodes); do
  kube get node "$node" -o jsonpath='{.metadata.labels.topology\.kubernetes\.io/zone}{"\n"}'
done | tr -d '\r' | sort -u)"
[[ "$(wc -l <<<"$zones" | tr -d ' ')" == "2" ]] || fail "The two pods of Kong are in the same zone (${zones})."
log "One pod of Kong in each zone: $(tr '\n' ' ' <<<"$zones")"

if [[ "$TARGET" == "kind" ]]; then
  bash "${ROOT}/deploy/kind/balancer.sh"
  host="localhost:${KIND_BALANCER_PORT}"
else
  balancer_host() {
    host="$(kube -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' | tr -d '\r')"
    [[ -n "$host" ]]
  }
  wait_for "Address of the NLB" balancer_host
  # The ARN has the id of the account: it is never printed
  arn="$(aws elbv2 describe-load-balancers --region "$REGION" --query "LoadBalancers[?DNSName=='${host}'].LoadBalancerArn" --output text | tr -d '\r')"
  [[ "$arn" == arn:* ]] || fail "The NLB of Kong is not in AWS."
  # With externalTrafficPolicy: Local, only the two nodes with a pod of Kong are healthy
  targets_healthy() {
    local group count groups
    groups="$(aws elbv2 describe-target-groups --region "$REGION" --load-balancer-arn "$arn" --query 'TargetGroups[].TargetGroupArn' --output text | tr -d '\r')"
    [[ -n "$groups" ]] || return 1
    for group in $groups; do
      count="$(aws elbv2 describe-target-health --region "$REGION" --target-group-arn "$group" \
        --query "length(TargetHealthDescriptions[?TargetHealth.State=='healthy'])" --output text | tr -d '\r')"
      [[ "$count" == "2" ]] || return 1
    done
  }
  wait_for "Two healthy targets in the NLB" targets_healthy

  # --- 3. Cross-zone balancing ----------------------------------------------------------------
  cross_zone="$(aws elbv2 describe-load-balancer-attributes --region "$REGION" --load-balancer-arn "$arn" \
    --query "Attributes[?Key=='load_balancing.cross_zone.enabled'].Value" --output text | tr -d '\r')"
  log "load_balancing.cross_zone.enabled = ${cross_zone:-not set}"
  [[ "$cross_zone" == "true" ]] || fail "The cross-zone balancing is not on."
fi
gateway_answers() {
  for _ in 1 2 3 4 5; do
    [[ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://${host}/")" == "200" ]] || return 1
  done
}
wait_for "Answers of http://${host}" gateway_answers

# --- 4. A pod of Kong, deleted with traffic ------------------------------------------------
bash "${SCRIPTS}/pod-recovery.sh" --profile "$PROFILE" --target "$TARGET" --only gateway
log "[OK] Kong as in PROD, tried in QA. Next: bash scripts/academy/down.sh"
