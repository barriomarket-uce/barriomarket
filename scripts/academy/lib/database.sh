# shellcheck shell=bash
# The database step of up.sh: one Kubernetes Secret per service and infra/sql/bm-schemas.sql, run inside the cluster.
# Requires APP_NAMESPACE, DB_NAME, DB_ADMIN, RDS_HOST, RDS_ADMIN_PW, SQL_DIR, ARTIFACTS_BUCKET, ENVIRONMENT,
# NEEDED_CONNECTIONS, RESERVED_CONNECTIONS, log, fail and secrets.sh in the caller.

# service -> "<role>:<psql variable>"
declare -A ROLE_OF=(
  [auth-tenant-service]=svc_auth:pw_auth
  [order-command-service]=svc_order_cmd:pw_order_cmd
  [order-query-service]=svc_order_qry:pw_order_qry
  [payment-service]=svc_payment:pw_payment
  [inventory-service]=svc_inventory:pw_inventory
  [catalog-service]=svc_catalog:pw_catalog
  [fleet-dispatch-engine]=svc_fleet:pw_fleet
  [notification-service]=svc_notification:pw_notification
  [reporting-service]=svc_reporting:pw_reporting
  [ai-vision-service]=svc_ai:pw_ai
  [n8n-orchestrator]=svc_n8n:pw_n8n
  [backup]=svc_backup:pw_backup
)
# Every role above owns one, except the one of the backup
SCHEMAS=$((${#ROLE_OF[@]} - 1))

# password_key <service>: the key that holds the password in its Secret, db-<service>
password_key() {
  case "$1" in
    n8n-orchestrator) printf 'DB_POSTGRESDB_PASSWORD' ;;
    backup) printf 'PGPASSWORD' ;;
    *) printf 'DB_PASSWORD' ;;
  esac
}

# Each service keeps the password of its Secret. A new one is created only when there is none: Helm does not restart a
# service that did not change, or that --apps leaves out, and its pods would go on with the old password. To change one,
# delete its Secret, run up.sh and restart the service.
init_database() {
  local svc role var env_name pw
  local -A passwords=()
  # All of them are read before anything is written
  for svc in "${!ROLE_OF[@]}"; do
    pw="$(secret_value "$APP_NAMESPACE" "db-${svc}" "$(password_key "$svc")")"
    passwords[$svc]="${pw:-$(openssl rand -hex 16)}"
  done

  local init_literals=(--from-literal="PGHOST=${RDS_HOST}" --from-literal="PGPASSWORD=${RDS_ADMIN_PW}")
  local psql_vars=""
  for svc in "${!ROLE_OF[@]}"; do
    role="${ROLE_OF[$svc]%%:*}"
    var="${ROLE_OF[$svc]##*:}"
    env_name="$(printf '%s' "$var" | tr '[:lower:]' '[:upper:]')"
    pw="${passwords[$svc]}"
    init_literals+=(--from-literal="${env_name}=${pw}")
    psql_vars+=" -v ${var}=\"\$${env_name}\""

    case "$svc" in
      n8n-orchestrator)
        apply_secret "$APP_NAMESPACE" db-n8n-orchestrator \
          --from-literal=DB_TYPE=postgresdb \
          --from-literal="DB_POSTGRESDB_HOST=${RDS_HOST}" \
          --from-literal="DB_POSTGRESDB_DATABASE=${DB_NAME}" \
          --from-literal=DB_POSTGRESDB_SCHEMA=n8n \
          --from-literal="DB_POSTGRESDB_USER=${role}" \
          --from-literal="DB_POSTGRESDB_PASSWORD=${pw}" \
          --from-literal=DB_POSTGRESDB_SSL_ENABLED=true \
          --from-literal=DB_POSTGRESDB_SSL_REJECT_UNAUTHORIZED=false
        ;;
      backup)
        apply_secret "$APP_NAMESPACE" db-backup \
          --from-literal="PGHOST=${RDS_HOST}" \
          --from-literal="PGUSER=${role}" \
          --from-literal="PGPASSWORD=${pw}" \
          --from-literal="PGDATABASE=${DB_NAME}" \
          --from-literal="BUCKET=${ARTIFACTS_BUCKET}" \
          --from-literal="ENVIRONMENT=${ENVIRONMENT}"
        ;;
      *)
        apply_secret "$APP_NAMESPACE" "db-${svc}" \
          --from-literal="DB_HOST=${RDS_HOST}" \
          --from-literal="DB_NAME=${DB_NAME}" \
          --from-literal="DB_USER=${role}" \
          --from-literal="DB_PASSWORD=${pw}"
        ;;
    esac
  done
  log "Applied ${#ROLE_OF[@]} database Secrets in namespace ${APP_NAMESPACE}."

  # The SQL runs in a Job (not 'kubectl run -i'), so it does not depend on stdin attach
  # and the passwords stay in a Secret instead of the pod arguments.
  apply_secret "$APP_NAMESPACE" bm-db-init "${init_literals[@]}"
  (cd "$SQL_DIR" && kubectl -n "$APP_NAMESPACE" create configmap bm-db-init-sql \
    --from-file=bm-schemas.sql=bm-schemas.sql --dry-run=client -o yaml | kubectl apply -f - >/dev/null)
  kubectl -n "$APP_NAMESPACE" delete job bm-db-init --ignore-not-found >/dev/null
  kubectl apply -f - >/dev/null <<EOF
apiVersion: batch/v1
kind: Job
metadata:
  name: bm-db-init
  namespace: ${APP_NAMESPACE}
spec:
  backoffLimit: 2
  ttlSecondsAfterFinished: 600
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: psql
          image: postgres:16-alpine
          envFrom:
            - secretRef:
                name: bm-db-init
          command: ["sh", "-c"]
          args:
            # Single line on purpose: a folded scalar would keep line breaks before
            # more-indented lines and split the command.
            - |
              psql -h "\$PGHOST" -U ${DB_ADMIN} -d ${DB_NAME} -v ON_ERROR_STOP=1${psql_vars} -c "SELECT 'max_connections=' || current_setting('max_connections')" -f /sql/bm-schemas.sql
          volumeMounts:
            - name: sql
              mountPath: /sql
      volumes:
        - name: sql
          configMap:
            name: bm-db-init-sql
EOF

  local job_status="timeout" job_log succeeded failed max_connections
  for _ in $(seq 1 60); do
    succeeded="$(kubectl -n "$APP_NAMESPACE" get job bm-db-init -o jsonpath='{.status.succeeded}' 2>/dev/null || true)"
    failed="$(kubectl -n "$APP_NAMESPACE" get job bm-db-init -o jsonpath='{.status.failed}' 2>/dev/null || true)"
    if [[ "${succeeded:-0}" -ge 1 ]]; then
      job_status="succeeded"
      break
    fi
    if [[ "${failed:-0}" -gt 2 ]]; then
      job_status="failed"
      break
    fi
    sleep 5
  done
  job_log="$(kubectl -n "$APP_NAMESPACE" logs job/bm-db-init 2>&1 || true)"
  printf '%s\n' "$job_log" | sed -n '/ schema /,$p'
  kubectl -n "$APP_NAMESPACE" delete secret bm-db-init --ignore-not-found >/dev/null
  kubectl -n "$APP_NAMESPACE" delete configmap bm-db-init-sql --ignore-not-found >/dev/null
  [[ "$job_status" == "succeeded" ]] || {
    printf '%s\n' "$job_log" >&2
    fail "bm-schemas.sql job ${job_status}."
  }
  grep -q "(${SCHEMAS} rows)" <<<"$job_log" || fail "Verification query did not return ${SCHEMAS} schemas."
  kubectl -n "$APP_NAMESPACE" delete job bm-db-init --ignore-not-found >/dev/null
  log "Verification query returned ${SCHEMAS} schemas."
  # Some are kept for the administrator and for RDS. With too few, the last replicas would not start
  max_connections="$(sed -n 's/^ *max_connections=\([0-9]*\).*/\1/p' <<<"$job_log")"
  [[ -n "$max_connections" ]] || fail "The database did not say how many connections it allows."
  ((max_connections - RESERVED_CONNECTIONS >= NEEDED_CONNECTIONS)) ||
    fail "The database allows ${max_connections} connections, ${RESERVED_CONNECTIONS} of them reserved, and the services need ${NEEDED_CONNECTIONS} (node scripts/academy/capacity.mjs). The cluster is running: run bash scripts/academy/down.sh."
  log "Connections: ${NEEDED_CONNECTIONS} needed at most, ${max_connections} allowed."
}
