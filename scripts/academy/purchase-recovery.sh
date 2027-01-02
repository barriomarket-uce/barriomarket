#!/usr/bin/env bash
# Outages of a purchase (ADR-017, BM-67): orders, payments and refunds while something restarts.
#   --only inventory   a rollout restart of the only replica of inventory-service, and then the deletion of its pod.
#   --only database    a restart of the database of this cluster, and of no other one. It measures how long every route of orders,
#                      payments, stock and stores takes to answer, and whether the services recover by themselves.
#   1. Checks, before any change, that the cluster is the expected one and that its replicas are at their minimum and
#      stable (lib/target.sh). With --only database, also that the RDS instance is the one of this cluster (lib/rds.sh).
#   2. Starts a pod with psql, which only reads, and port-forwards to Kong, Kafka and auth-tenant-service. They end with the
#      script, also with Ctrl+C. The Job of the pod ends by itself after 45 minutes if the terminal is closed.
#   3. apps/e2e-tests/src/purchase-recovery: waits until nothing is on its way, reads orders, stock and money, does the
#      change with customers buying, and demands that the state after it follows from the one before.
# Do not adjust the stock or buy meanwhile. It leaves 9,999 units of each product, and cancels the orders that demo-customer
# did not pay. It waits for the ones of other customers, which are open for 15 minutes.
# It fails with the limits of apps/e2e-tests/src/purchase-recovery/evaluate.ts. Reports go to
# ~/.bm-academy/purchase-recovery/<run>/.
# Only for --profile integration: with two replicas, pod-recovery.sh is the one that applies.
# Usage: bash scripts/academy/purchase-recovery.sh --only inventory|database [--target academy|kind]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
# shellcheck disable=SC2034 # read by target.sh
PROFILE="integration"
TARGET="academy"
ONLY=""
STABLE_SECONDS=20
SERVICES=(order-command-service order-query-service inventory-service payment-service)

log() { printf '[purchase-recovery] %s\n' "$*"; }
fail() {
  printf '[purchase-recovery] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --only)
      ONLY="${2:-}"
      shift 2
      ;;
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,21p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$ONLY" == "inventory" || "$ONLY" == "database" ]] || fail "Invalid step '${ONLY}' (expected --only inventory or --only database)."
commands=(kubectl node npx)
[[ "$TARGET" == "academy" ]] && commands+=(aws terraform)
[[ "$TARGET" == "kind" ]] && commands+=(docker)
for cmd in "${commands[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

RUN_ID="$(date -u +%m%d%H%M%S)"
WORK="${HOME}/.bm-academy/purchase-recovery/${RUN_ID}"
PIDS=()
RUNNING="${WORK}/running"
TEST=""
JOB=""
DATABASE=""
# shellcheck source=scripts/academy/lib/port-forward.sh
source "${SCRIPTS}/lib/port-forward.sh"
# shellcheck source=scripts/academy/lib/target.sh
source "${SCRIPTS}/lib/target.sh"
# shellcheck source=scripts/academy/lib/rds.sh
source "${SCRIPTS}/lib/rds.sh"

cleanup() {
  local status=$?
  trap - EXIT INT TERM HUP
  # The test ends by itself when this file is gone. In Git Bash, a signal does not reach the programs of Windows
  rm -f "$RUNNING"
  [[ -z "$TEST" ]] || wait "$TEST" 2>/dev/null || true
  target_cleanup
  [[ -z "$JOB" ]] || kube -n "$APP_NAMESPACE" delete job "$JOB" --ignore-not-found --wait=false >/dev/null 2>&1 ||
    log "The Job ${JOB} could not be deleted: it ends by itself." >&2
  # An interrupted run can leave it stopped or stopping. An RDS instance that restarts comes back alone
  [[ "$TARGET" != "kind" || -z "$DATABASE" || "$status" -lt 128 ]] || docker restart "$DATABASE" >/dev/null 2>&1 ||
    log "PostgreSQL could not be started again." >&2
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# --- 1. Checks ----------------------------------------------------------------------------
target_init
[[ "$TARGET" == "kind" ]] || SERVICES+=(auth-tenant-service)
target_check_replicas bm-edge kong-kong
target_check_stable "$APP_NAMESPACE" "$STABLE_SECONDS" "${SERVICES[@]}"
if [[ "$ONLY" == "database" && "$TARGET" == "academy" ]]; then
  rds_of_cluster
  DATABASE="$RDS_INSTANCE"
elif [[ "$ONLY" == "database" ]]; then
  kind_check_project || exit 1
  DATABASE="$(kind_compose ps --quiet postgres)"
  [[ "$DATABASE" =~ ^[0-9a-f]+$ ]] || fail "PostgreSQL of the project ${KIND_COMPOSE_PROJECT} is not running. Nothing was changed."
fi
mkdir -p "$WORK"

# --- 2. Access ------------------------------------------------------------------------------
target_identity
target_gateway
if [[ "$TARGET" == "kind" ]]; then
  # The development user of deploy/compose/init. In AWS the Secret is the one of up.sh
  kube -n "$APP_NAMESPACE" create secret generic db-backup --from-literal=PGHOST=postgres --from-literal=PGUSER=svc_backup \
    --from-literal=PGPASSWORD=dev_backup --from-literal=PGDATABASE=barriomarket --dry-run=client -o yaml | kube apply -f - >/dev/null
  KAFKA_PORT=29092
  # This cluster does not have auth-tenant-service. To measure it too, start the one of Docker Compose in the same project,
  # and give its address in TENANTS_URL (docs/testing-strategy.md)
  TENANTS_URL="${TENANTS_URL:-}"
else
  port_forward bm-messaging svc/bm-kafka-kafka-bootstrap 9092
  KAFKA_PORT="$PF_PORT"
  port_forward "$APP_NAMESPACE" svc/auth-tenant-service 8080
  TENANTS_URL="http://localhost:${PF_PORT}"
fi
JOB="purchase-recovery-${RUN_ID}"
kube apply -f - >/dev/null <<EOF
apiVersion: batch/v1
kind: Job
metadata:
  name: ${JOB}
  namespace: ${APP_NAMESPACE}
spec:
  backoffLimit: 0
  activeDeadlineSeconds: 2700
  ttlSecondsAfterFinished: 0
  template:
    spec:
      restartPolicy: Never
      terminationGracePeriodSeconds: 0
      containers:
        - name: psql
          image: postgres:16-alpine
          envFrom:
            - secretRef:
                name: db-backup
          command: ["sleep", "3000"]
          resources:
            requests:
              cpu: 25m
              memory: 64Mi
            limits:
              memory: 256Mi
EOF
kube -n "$APP_NAMESPACE" wait pod -l "job-name=${JOB}" --for=create --timeout=30s >/dev/null || fail "The pod that reads the database was not created."
kube -n "$APP_NAMESPACE" wait pod -l "job-name=${JOB}" --for=condition=Ready --timeout=120s >/dev/null || fail "The pod that reads the database did not start."
PSQL_POD="$(kube -n "$APP_NAMESPACE" get pod -l "job-name=${JOB}" -o jsonpath='{.items[0].metadata.name}' | tr -d '\r')"
log "Cluster ${KUBE_CONTEXT}, gateway ${BASE_URL} (${ONLY}, run ${RUN_ID})."

# --- 3. Test -----------------------------------------------------------------------------------
export ONLY TARGET DATABASE AWS_REGION="$REGION" TENANTS_URL PSQL_POD KAFKA_PORT
: >"$RUNNING"
# In the background, because bash does not attend a signal until the program in front ends
target_run purchase-recovery "Purchase recovery" &
TEST=$!
wait "$TEST" || exit $?
