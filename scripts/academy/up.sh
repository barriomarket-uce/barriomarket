#!/usr/bin/env bash
# Brings up an ephemeral AWS Academy environment (QA or PROD).
#   1. Checks tools, credentials and the budget cap (cost-meter.sh), then opens a cost session.
#   2. Detects the newest EKS version in STANDARD support.
#   3. Applies infra/terraform/envs/academy-ephemeral (VPC, EKS with LabRole, RDS).
#   4. Configures kubectl and waits for the nodes to be Ready.
#   5. Creates one Kubernetes Secret per service with its database credentials and runs
#      infra/sql/bm-schemas.sql inside the cluster (13 schemas, one role per service).
#   6. Unless --infra-only: deploys the platform (deploy-platform.sh), the backup CronJob,
#      the gateway identity (Kong jwt credential with the Cognito access-token key, shared
#      KongPlugins and the bm-apps ingress NetworkPolicy, ADR-014; pool, clients and demo tenant
#      from the outputs of the persistent stack, like the DynamoDB table), the microservices (Helm)
#      and runs the k6 smoke test through Kong. Each step is skipped with a warning while its
#      script or values do not exist yet.
# Always finish the cycle with scripts/academy/down.sh.
# Usage: bash scripts/academy/up.sh [--profile integration|full] [--infra-only]
#                                   [--apps "svc1,svc2"] [--tag <image-tag>]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
TF_DIR="${ROOT}/infra/terraform/envs/academy-ephemeral"
SQL_DIR="${ROOT}/infra/sql"
REGION="${AWS_REGION:-us-east-1}"
STATE_KEY="academy-ephemeral/terraform.tfstate"
DEFAULT_K8S_VERSION="1.35"
APP_NAMESPACE="bm-apps"
DB_NAME="barriomarket"
# shellcheck source=scripts/academy/lib/seed-credentials.sh
source "${SCRIPTS}/lib/seed-credentials.sh"
# shellcheck source=scripts/academy/lib/persistent-outputs.sh
source "${SCRIPTS}/lib/persistent-outputs.sh"
DB_ADMIN="bm_admin"

PROFILE="integration"
INFRA_ONLY=false
TAG=""
ALL_APPS="auth-tenant-service,order-command-service,order-query-service,payment-service,inventory-service,merchant-ops-service,fleet-dispatch-engine,tracking-service,catalog-service,catalog-cms,billing-sri-acl,bff-graphql,notification-service,reporting-service,ai-vision-service,web,n8n-orchestrator"
APPS="$ALL_APPS"
# Set to 1 when auth-tenant-service is deployed: the smoke test then checks the tenant API
SMOKE_TENANTS=0
# Set to 1 when order-query-service is deployed: the smoke test then reads the order it created
SMOKE_ORDER_QUERY=0
# Set to 1 when inventory-service is deployed: the smoke test then reads the stock of the demo store
SMOKE_INVENTORY=0
# Set to 1 when payment-service is deployed: the smoke test then pays an order with a test card and cancels it
SMOKE_PAYMENT=0
# Same for the web app
SMOKE_WEB=0

log() { printf '[up] %s\n' "$*"; }
warn() { printf '[up] WARN: %s\n' "$*" >&2; }
fail() {
  printf '[up] ERROR: %s\n' "$*" >&2
  exit 1
}
phase_start() {
  PHASE_NAME="$1"
  PHASE_T0=$SECONDS
  log "=== ${PHASE_NAME} ==="
}
phase_end() { log "--- ${PHASE_NAME} done in $(((SECONDS - PHASE_T0) / 60))m$(((SECONDS - PHASE_T0) % 60))s"; }

on_error() {
  printf '[up] ERROR: failed at line %s. Resources may be running: run bash scripts/academy/down.sh\n' "$1" >&2
}
trap 'on_error $LINENO' ERR

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      PROFILE="${2:-}"
      shift 2
      ;;
    --infra-only)
      INFRA_ONLY=true
      shift
      ;;
    --apps)
      APPS="${2:-}"
      shift 2
      ;;
    --tag)
      TAG="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done

# Node group size per profile (BM-35, capacity in docs/PROGRESS.md): QA runs the platform and the
# services of the milestone with one replica on a fixed 3 nodes; PROD starts with 3 and the
# Cluster Autoscaler adds the 4th only while pods are Pending (2 replicas per service, HPA up to 3).
case "$PROFILE" in
  full)
    PUBLIC_NODES=false
    NODE_MIN=3
    NODES=3
    NODE_MAX=4
    ENVIRONMENT=prod
    ;;
  integration)
    PUBLIC_NODES=true
    NODE_MIN=3
    NODES=3
    NODE_MAX=3
    ENVIRONMENT=qa
    ;;
  *) fail "Invalid profile '${PROFILE}' (expected integration or full)." ;;
esac

TOTAL_T0=$SECONDS

# --- 1. Preconditions ---------------------------------------------------------
phase_start "Preconditions"
for cmd in aws terraform kubectl openssl awk node; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
if ! ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" || [[ -z "$ACCOUNT_ID" ]]; then
  fail "AWS credentials are missing or expired. Start the Learner Lab, open 'AWS Details' and copy the new credentials into ~/.aws/credentials."
fi
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
ARTIFACTS_BUCKET="bm-academy-artifacts-${ACCOUNT_ID}"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"
aws s3api head-bucket --bucket "$STATE_BUCKET" --region "$REGION" >/dev/null 2>&1 ||
  fail "State bucket not found. Run bash scripts/academy/bootstrap.sh first."
[[ -n "$TAG" ]] || TAG="$(git -C "$ROOT" rev-parse --short HEAD)"

bash "${SCRIPTS}/cost-meter.sh" report
# Re-running up.sh after a failure resumes the open session instead of opening a new one.
if bash "${SCRIPTS}/cost-meter.sh" is-open; then
  log "Resuming the open cost session."
else
  bash "${SCRIPTS}/cost-meter.sh" start "$PROFILE"
fi
phase_end

# --- 2. EKS version -------------------------------------------------------------
phase_start "EKS version"
K8S_VERSION="$(aws eks describe-cluster-versions --region "$REGION" --version-status STANDARD_SUPPORT \
  --query 'clusterVersions[].clusterVersion' --output text 2>/dev/null |
  tr -d '\r' | tr '\t' '\n' | grep -E '^[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)"
if [[ -z "$K8S_VERSION" ]]; then
  K8S_VERSION="$DEFAULT_K8S_VERSION"
  warn "Could not list EKS versions in standard support; using ${K8S_VERSION}."
fi
log "Profile=${PROFILE} Kubernetes=${K8S_VERSION} Nodes=${NODE_MIN}/${NODES}/${NODE_MAX} (min/desired/max) PublicNodes=${PUBLIC_NODES} InfraOnly=${INFRA_ONLY}"
phase_end

# --- 3. Terraform -------------------------------------------------------------
phase_start "Terraform apply (VPC, EKS, RDS)"
# Run from the stack directory so native Windows terraform.exe never receives a POSIX path.
cd "$TF_DIR"
# Cycle variables are persisted (git-ignored) so down.sh destroys with the same values.
cat >cycle.auto.tfvars <<EOF
# Written by scripts/academy/up.sh for the current cycle; removed by down.sh.
region                  = "${REGION}"
kubernetes_version      = "${K8S_VERSION}"
nodes_in_public_subnets = ${PUBLIC_NODES}
node_min                = ${NODE_MIN}
node_desired            = ${NODES}
node_max                = ${NODE_MAX}
EOF
terraform init -input=false -reconfigure \
  -backend-config="bucket=${STATE_BUCKET}" \
  -backend-config="key=${STATE_KEY}" \
  -backend-config="region=${REGION}" \
  -backend-config="use_lockfile=true" >/dev/null
terraform apply -input=false -auto-approve

CLUSTER="$(terraform output -raw cluster_name)"
RDS_HOST="$(terraform output -raw rds_endpoint)"
RDS_ADMIN_PW="$(terraform output -raw rds_admin_password)"
cd "$ROOT"
phase_end

# --- 4. kubectl -----------------------------------------------------------------
phase_start "Cluster access"
aws eks update-kubeconfig --region "$REGION" --name "$CLUSTER" --alias "$CLUSTER" >/dev/null
log "kubectl context: $(kubectl config current-context)"
for _ in $(seq 1 60); do
  registered="$(kubectl get nodes --no-headers 2>/dev/null | wc -l | tr -d ' ')"
  [[ "$registered" -ge "$NODES" ]] && break
  sleep 10
done
kubectl wait --for=condition=Ready nodes --all --timeout=600s >/dev/null
kubectl get nodes -L topology.kubernetes.io/zone
phase_end

# --- 5. Database schemas and Kubernetes Secrets ---------------------------------
phase_start "Database schemas and Secrets"
kubectl create namespace "$APP_NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null

# service -> "<role>:<psql variable>"
declare -A ROLE_OF=(
  [auth-tenant-service]=svc_auth:pw_auth
  [order-command-service]=svc_order_cmd:pw_order_cmd
  [order-query-service]=svc_order_qry:pw_order_qry
  [payment-service]=svc_payment:pw_payment
  [inventory-service]=svc_inventory:pw_inventory
  [catalog-service]=svc_catalog:pw_catalog
  [fleet-dispatch-engine]=svc_fleet:pw_fleet
  [billing-sri-acl]=svc_billing:pw_billing
  [notification-service]=svc_notification:pw_notification
  [reporting-service]=svc_reporting:pw_reporting
  [ai-vision-service]=svc_ai:pw_ai
  [merchant-ops-service]=svc_merchant:pw_merchant
  [n8n-orchestrator]=svc_n8n:pw_n8n
  [backup]=svc_backup:pw_backup
)

# Applies a Secret built from --from-literal pairs (idempotent).
apply_secret() {
  local name="$1"
  shift
  kubectl -n "$APP_NAMESPACE" create secret generic "$name" "$@" --dry-run=client -o yaml |
    kubectl apply -f - >/dev/null
}

# Value of a key of a Secret, empty when it does not exist yet.
secret_value() {
  local name="$1" key="$2" encoded
  encoded="$(kubectl -n "$APP_NAMESPACE" get secret "$name" -o "jsonpath={.data.${key}}" 2>/dev/null || true)"
  [[ -n "$encoded" ]] && printf '%s' "$encoded" | base64 -d
  return 0
}

INIT_LITERALS=(--from-literal="PGHOST=${RDS_HOST}" --from-literal="PGPASSWORD=${RDS_ADMIN_PW}")
PSQL_VAR_ARGS=""
for svc in "${!ROLE_OF[@]}"; do
  role="${ROLE_OF[$svc]%%:*}"
  var="${ROLE_OF[$svc]##*:}"
  env_name="$(printf '%s' "$var" | tr '[:lower:]' '[:upper:]')"
  pw="$(openssl rand -hex 16)"
  if [[ "$svc" == "catalog-service" ]]; then
    # Strapi keeps running when another run does not deploy it (--apps), so its password must not change
    current_pw="$(secret_value "db-${svc}" DB_PASSWORD)"
    pw="${current_pw:-$pw}"
  fi
  INIT_LITERALS+=(--from-literal="${env_name}=${pw}")
  PSQL_VAR_ARGS+=" -v ${var}=\"\$${env_name}\""

  case "$svc" in
    n8n-orchestrator)
      apply_secret db-n8n-orchestrator \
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
      apply_secret db-backup \
        --from-literal="PGHOST=${RDS_HOST}" \
        --from-literal="PGUSER=${role}" \
        --from-literal="PGPASSWORD=${pw}" \
        --from-literal="PGDATABASE=${DB_NAME}" \
        --from-literal="BUCKET=${ARTIFACTS_BUCKET}" \
        --from-literal="ENVIRONMENT=${ENVIRONMENT}"
      ;;
    *)
      apply_secret "db-${svc}" \
        --from-literal="DB_HOST=${RDS_HOST}" \
        --from-literal="DB_NAME=${DB_NAME}" \
        --from-literal="DB_USER=${role}" \
        --from-literal="DB_PASSWORD=${pw}"
      ;;
  esac
done
log "Created $((${#ROLE_OF[@]})) database Secrets in namespace ${APP_NAMESPACE}."

# The SQL runs in a Job (not 'kubectl run -i'), so it does not depend on stdin attach
# and the passwords stay in a Secret instead of the pod arguments.
apply_secret bm-db-init "${INIT_LITERALS[@]}"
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
              psql -h "\$PGHOST" -U ${DB_ADMIN} -d ${DB_NAME} -v ON_ERROR_STOP=1${PSQL_VAR_ARGS} -f /sql/bm-schemas.sql
          volumeMounts:
            - name: sql
              mountPath: /sql
      volumes:
        - name: sql
          configMap:
            name: bm-db-init-sql
EOF

JOB_STATUS="timeout"
for _ in $(seq 1 60); do
  succeeded="$(kubectl -n "$APP_NAMESPACE" get job bm-db-init -o jsonpath='{.status.succeeded}' 2>/dev/null || true)"
  failed="$(kubectl -n "$APP_NAMESPACE" get job bm-db-init -o jsonpath='{.status.failed}' 2>/dev/null || true)"
  if [[ "${succeeded:-0}" -ge 1 ]]; then
    JOB_STATUS="succeeded"
    break
  fi
  if [[ "${failed:-0}" -gt 2 ]]; then
    JOB_STATUS="failed"
    break
  fi
  sleep 5
done
DB_INIT_LOG="$(kubectl -n "$APP_NAMESPACE" logs job/bm-db-init 2>&1 || true)"
printf '%s\n' "$DB_INIT_LOG" | sed -n '/ schema /,$p'
kubectl -n "$APP_NAMESPACE" delete secret bm-db-init --ignore-not-found >/dev/null
kubectl -n "$APP_NAMESPACE" delete configmap bm-db-init-sql --ignore-not-found >/dev/null
[[ "$JOB_STATUS" == "succeeded" ]] || {
  printf '%s\n' "$DB_INIT_LOG" >&2
  fail "bm-schemas.sql job ${JOB_STATUS}."
}
grep -q '(13 rows)' <<<"$DB_INIT_LOG" || fail "Verification query did not return 13 schemas."
kubectl -n "$APP_NAMESPACE" delete job bm-db-init --ignore-not-found >/dev/null
log "Verification query returned 13 schemas."
phase_end

if [[ "$INFRA_ONLY" == true ]]; then
  log "[OK] Infrastructure ready (--infra-only) in $(((SECONDS - TOTAL_T0) / 60))m$(((SECONDS - TOTAL_T0) % 60))s."
  log "Remember to run bash scripts/academy/down.sh when you are done."
  exit 0
fi

# --- 6. Platform (BM-20) ----------------------------------------------------------
phase_start "Platform"
if [[ -f "${SCRIPTS}/deploy-platform.sh" ]]; then
  bash "${SCRIPTS}/deploy-platform.sh" --profile "$PROFILE" --cluster "$CLUSTER"
else
  warn "scripts/academy/deploy-platform.sh not found; platform deployment skipped (BM-20)."
fi
if [[ -f "${ROOT}/infra/k8s/academy/backup-cronjob.yaml" ]]; then
  (cd "${ROOT}/infra/k8s/academy" && kubectl apply -f backup-cronjob.yaml)
else
  warn "infra/k8s/academy/backup-cronjob.yaml not found; backup CronJob skipped."
fi
phase_end

# --- 7. Gateway identity (ADR-014) ---------------------------------------------------
phase_start "Gateway identity"
# The pool, its app clients and the demo tenant id are outputs of the persistent stack
# (bootstrap.sh), read from its S3 state: one source for up.sh, Kong and auth-tenant-service.
persistent_init
USER_POOL_ID="$(persistent_output user_pool_id)"
BM_API_CLIENT_ID="$(persistent_output bm_api_client_id)"
BM_ADMIN_CLIENT_ID="$(persistent_output bm_admin_client_id)"
DEMO_TENANT_ID="$(persistent_output demo_tenant_id)"
[[ -n "$USER_POOL_ID" && -n "$BM_API_CLIENT_ID" && -n "$BM_ADMIN_CLIENT_ID" && -n "$DEMO_TENANT_ID" ]] ||
  fail "Outputs of the persistent stack not found (user_pool_id, bm_api_client_id, bm_admin_client_id, demo_tenant_id). Run bash scripts/academy/bootstrap.sh first."
TRACKING_TABLE="$(persistent_output tracking_table)"
[[ -n "$TRACKING_TABLE" ]] ||
  fail "Output tracking_table of the persistent stack not found (DynamoDB table of tracking-service). Run bash scripts/academy/bootstrap.sh first."
COGNITO_ISSUER="https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}"
SMOKE_CUSTOMER_PASSWORD="$(seed_store_get demo-customer)"
SMOKE_OWNER_PASSWORD="$(seed_store_get demo-owner)"
[[ -n "$SMOKE_CUSTOMER_PASSWORD" && -n "$SMOKE_OWNER_PASSWORD" ]] ||
  fail "Seed user passwords not found in SSM or $(seed_file). Run bash scripts/academy/bootstrap.sh first."

ACCESS_KEY_PEM="$(mktemp)"
COGNITO_REGION="$REGION" COGNITO_ISSUER="$COGNITO_ISSUER" COGNITO_CLIENT_ID="$BM_API_CLIENT_ID" \
  COGNITO_USERNAME=demo-customer COGNITO_PASSWORD="$SMOKE_CUSTOMER_PASSWORD" \
  node "${SCRIPTS}/cognito-access-key.mjs" >"$ACCESS_KEY_PEM"
# KongPlugins bm-jwt, bm-claims, bm-rate-limit, bm-rate-limit-web, bm-strip-identity and bm-security-headers,
# the jwt credential Secret and the KongConsumer, rendered from infra/kong (single source of the claims Lua). Idempotent.
(cd "$ROOT" && node infra/kong/gateway-plugins.mjs --namespace "$APP_NAMESPACE" --issuer "$COGNITO_ISSUER" \
  --pem "$ACCESS_KEY_PEM" --api-client "$BM_API_CLIENT_ID" --admin-client "$BM_ADMIN_CLIENT_ID") |
  kubectl apply -f -
rm -f "$ACCESS_KEY_PEM"
kubectl apply -f "${ROOT}/infra/k8s/academy/netpol-bm-apps-ingress.yaml"
log "Kong validates access tokens of ${COGNITO_ISSUER}."
phase_end

# --- 8. Microservices (BM-21) -----------------------------------------------------
phase_start "Microservices"
# MQTT credentials of the services that use the broker, copied from the Secret that
# deploy-platform.sh owns (keys renamed to the variables the services read). Idempotent.
MQTT_APPS=(fleet-dispatch-engine tracking-service)
if mqtt_user_b64="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_USER}' 2>/dev/null)" &&
  mqtt_pw_b64="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_PASSWORD}' 2>/dev/null)" &&
  [[ -n "$mqtt_user_b64" && -n "$mqtt_pw_b64" ]]; then
  for app in "${MQTT_APPS[@]}"; do
    apply_secret "mqtt-${app}" \
      --from-literal="MQTT_USERNAME=$(printf '%s' "$mqtt_user_b64" | base64 -d)" \
      --from-literal="MQTT_PASSWORD=$(printf '%s' "$mqtt_pw_b64" | base64 -d)"
    log "Secret mqtt-${app} applied in namespace ${APP_NAMESPACE}."
  done
else
  warn "Secret bm-messaging/mosquitto-auth not found; MQTT Secrets not created: ${MQTT_APPS[*]}."
fi
# What Strapi and catalog-service share: the token that reads the catalog and the key that signs the change notices.
# Created once and never printed. Another run keeps the values, also with --apps, so the running pods stay valid.
link_literals=()
for key in CATALOG_READ_TOKEN CATALOG_NOTICE_KEY; do
  value="$(secret_value catalog-link "$key")"
  link_literals+=(--from-literal="${key}=${value:-$(openssl rand -hex 32)}")
done
apply_secret catalog-link "${link_literals[@]}"
log "Secret catalog-link applied in namespace ${APP_NAMESPACE}."
# Strapi, the editor of catalog-service: its own chart, always one replica. The keys and the password of the first
# administrator are created once and never printed (apps/catalog-cms/README.md tells how to read them).
deploy_catalog_cms() {
  local key value
  local literals=(--from-literal=ADMIN_EMAIL=admin@barriomarket.example)
  for key in APP_KEYS API_TOKEN_SALT ADMIN_JWT_SECRET TRANSFER_TOKEN_SALT ENCRYPTION_KEY ADMIN_PASSWORD; do
    value="$(secret_value catalog-cms "$key")"
    # Strapi wants upper case, lower case and digits in a password
    [[ -n "$value" ]] || value="Bm1-$(openssl rand -hex 24)"
    literals+=(--from-literal="${key}=${value}")
  done
  apply_secret catalog-cms "${literals[@]}"
  (cd "$ROOT" && helm upgrade --install catalog-cms infra/helm/catalog-cms -n "$APP_NAMESPACE" \
    --set image.repository="${REGISTRY}/barriomarket/catalog-cms" \
    --set-string image.tag="$TAG" \
    --set-string demoTenantId="$DEMO_TENANT_ID" --wait --timeout 8m)
}
CHART_DIR="${ROOT}/infra/helm/bm-service"
VALUES_DIR="${ROOT}/infra/helm/values/academy"
if [[ ! -f "${CHART_DIR}/Chart.yaml" ]]; then
  warn "Helm chart infra/helm/bm-service not found; microservice deployment skipped (BM-21)."
elif ! command -v helm >/dev/null 2>&1; then
  warn "'helm' is not installed; microservice deployment skipped."
else
  IFS=',' read -r -a SELECTED <<<"$APPS"
  for app in "${SELECTED[@]}"; do
    if [[ "$app" == "catalog-cms" ]]; then
      deploy_catalog_cms
      continue
    fi
    if [[ ! -f "${VALUES_DIR}/${app}.yaml" ]]; then
      warn "No values for ${app} (infra/helm/values/academy/${app}.yaml); skipped."
      continue
    fi
    if [[ "$app" == "n8n-orchestrator" ]]; then
      image_repo="n8nio/n8n" # official image, not published to ECR
      image_tag="latest"
    else
      image_repo="${REGISTRY}/barriomarket/${app}"
      image_tag="$TAG"
    fi
    extra_values=()
    if [[ "$PROFILE" == "full" ]]; then
      # REQ-18: 2 replicas in different zones, PDB and HPA 2-3 (one overlay for every service)
      extra_values+=(-f infra/helm/values/academy/profile-full.yaml)
    fi
    if [[ "$app" == "auth-tenant-service" ]]; then
      # Cognito pool and bm-api client of the persistent stack (the client is public: GET /api/v1/config)
      # and the demo tenant of its seed users (Flyway placeholder)
      extra_values+=(--set-string env.USER_POOL_ID="$USER_POOL_ID" --set-string env.BM_API_CLIENT_ID="$BM_API_CLIENT_ID"
        --set-string env.DEMO_TENANT_ID="$DEMO_TENANT_ID")
      SMOKE_TENANTS=1
    fi
    if [[ "$app" == "tracking-service" ]]; then
      extra_values+=(--set-string env.TRACKING_TABLE="$TRACKING_TABLE")
    fi
    if [[ "$app" == "order-query-service" ]]; then
      SMOKE_ORDER_QUERY=1
    fi
    if [[ "$app" == "inventory-service" ]]; then
      # The demo tenant, whose stock is seeded (Flyway placeholder)
      extra_values+=(--set-string env.DEMO_TENANT_ID="$DEMO_TENANT_ID")
      SMOKE_INVENTORY=1
    fi
    if [[ "$app" == "payment-service" ]]; then
      SMOKE_PAYMENT=1
    fi
    if [[ "$app" == "web" ]]; then
      SMOKE_WEB=1
    fi
    (cd "$ROOT" && helm upgrade --install "$app" infra/helm/bm-service -n "$APP_NAMESPACE" \
      -f "infra/helm/values/academy/${app}.yaml" \
      --set image.repository="$image_repo" \
      --set image.tag="$image_tag" "${extra_values[@]}" --wait --timeout 6m)
  done
fi
phase_end

# --- 9. Smoke test through Kong (k6) ---------------------------------------------------
phase_start "Smoke test"
SMOKE="infra/k6/smoke.js"
# Seed credentials reach k6 through the environment (not -e), so they never show up in the
# process arguments or the output.
export COGNITO_REGION="$REGION" COGNITO_CLIENT_ID="$BM_API_CLIENT_ID"
export SMOKE_CUSTOMER_USERNAME=demo-customer SMOKE_CUSTOMER_PASSWORD
export SMOKE_OWNER_USERNAME=demo-owner SMOKE_OWNER_PASSWORD
export SMOKE_TENANTS SMOKE_ORDER_QUERY SMOKE_INVENTORY SMOKE_PAYMENT SMOKE_WEB
if [[ ! -f "${ROOT}/${SMOKE}" ]] || ! command -v k6 >/dev/null 2>&1; then
  warn "k6 or ${SMOKE} not available; smoke test skipped."
elif ! kubectl -n bm-edge get svc kong-kong-proxy >/dev/null 2>&1; then
  warn "Kong proxy service not found; smoke test skipped."
elif [[ "$PROFILE" == "full" ]]; then
  lb="$(kubectl -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
  log "Public gateway: http://${lb}"
  (cd "$ROOT" && k6 run -e BASE_URL="http://${lb}" -e BURST_SIZE=300 "$SMOKE")
else
  kubectl -n bm-edge port-forward svc/kong-kong-proxy 18080:80 >/dev/null 2>&1 &
  pf_pid=$!
  sleep 5
  # A smaller burst in QA: kubectl port-forward refuses part of 300 parallel connections.
  (cd "$ROOT" && k6 run -e BASE_URL="http://localhost:18080" -e BURST_SIZE=150 "$SMOKE") || warn "Smoke test failed."
  kill "$pf_pid" 2>/dev/null || true
fi
phase_end

log "[OK] Environment '${PROFILE}' ready in $(((SECONDS - TOTAL_T0) / 60))m$(((SECONDS - TOTAL_T0) % 60))s."
log "Remember to run bash scripts/academy/down.sh when you are done."
