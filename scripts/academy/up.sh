#!/usr/bin/env bash
# Brings up an ephemeral AWS Academy environment (QA or PROD).
#   1. Checks tools, credentials, the instances that the lab allows and the budget cap (cost-meter.sh), then opens a
#      cost session.
#   2. Detects the newest EKS version in STANDARD support.
#   3. Applies infra/terraform/envs/academy-ephemeral (VPC, EKS with LabRole, RDS).
#   4. Configures kubectl and waits up to 20 minutes for the nodes of the profile (lib/nodes.sh). If one is lost, it
#      says so and saves what AWS knows about it in ~/.bm-academy/nodes.
#   5. Creates one Kubernetes Secret per service with its database credentials and runs
#      infra/sql/bm-schemas.sql inside the cluster (11 schemas, one role per service). It stops if the database
#      allows fewer connections than the services can use.
#   6. Unless --infra-only: deploys the platform (deploy-platform.sh), the backup CronJob,
#      the gateway identity (Kong jwt credential with the Cognito access-token key, shared
#      KongPlugins and the bm-apps ingress NetworkPolicy, ADR-014; pool, clients and demo tenant
#      from the outputs of the persistent stack, like the DynamoDB table), the microservices (Helm)
#      and runs the k6 smoke test through Kong. Each step is skipped with a warning while its
#      script or values do not exist yet.
# Always finish the cycle with scripts/academy/down.sh.
# Usage: bash scripts/academy/up.sh [--profile integration|full] [--infra-only]
#                                   [--apps "svc1,svc2"] [--tag <image-tag>]
# -E: the warning of on_error also shows when a function fails.
set -Eeuo pipefail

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
# shellcheck source=scripts/academy/lib/secrets.sh
source "${SCRIPTS}/lib/secrets.sh"
# shellcheck source=scripts/academy/lib/database.sh
source "${SCRIPTS}/lib/database.sh"
# shellcheck source=scripts/academy/lib/instances.sh
source "${SCRIPTS}/lib/instances.sh"
# shellcheck source=scripts/academy/lib/nodes.sh
source "${SCRIPTS}/lib/nodes.sh"
DB_ADMIN="bm_admin"

PROFILE="integration"
INFRA_ONLY=false
TAG=""
ALL_APPS="auth-tenant-service,order-command-service,order-query-service,payment-service,inventory-service,fleet-dispatch-engine,tracking-service,catalog-service,catalog-cms,notification-service,reporting-service,ai-vision-service,web,n8n-orchestrator"
APPS="$ALL_APPS"
# Set to 1 when auth-tenant-service is deployed: the smoke test then checks the tenant API
SMOKE_TENANTS=0
# Set to 1 when order-query-service is deployed: the smoke test then reads the order it created
SMOKE_ORDER_QUERY=0
# Set to 1 when inventory-service is deployed: the smoke test then reads the stock of the demo store
SMOKE_INVENTORY=0
# Set to 1 when payment-service is deployed: the smoke test then pays an order with a test card and cancels it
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
  printf '[up] ERROR: failed at %s. Resources may be running: run bash scripts/academy/down.sh\n' "$1" >&2
}
trap 'on_error "${BASH_SOURCE[0]##*/} line ${LINENO}"' ERR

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
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done

case "$PROFILE" in
  full)
    PUBLIC_NODES=false
    ENVIRONMENT=prod
    ;;
  integration)
    PUBLIC_NODES=true
    ENVIRONMENT=qa
    ;;
  *) fail "Invalid profile '${PROFILE}' (expected integration or full)." ;;
esac

TOTAL_T0=$SECONDS
UP_STARTED="$(date -u +%Y-%m-%dT%H:%M:%S)"

# --- 1. Preconditions ---------------------------------------------------------
phase_start "Preconditions"
for cmd in aws terraform kubectl openssl awk node; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
# Node group size of the profile, which capacity.mjs checks in CI. PROD can lose a node without leaving a pod Pending;
# the 7th is for the Cluster Autoscaler (ADR-013).
size="$(cd "$SCRIPTS" && node -p 'const { nodes, lab, database } = require("./cluster-size.json"), n = nodes[process.argv[1]];
  [n.min, n.desired, n.max, lab.instances, database.reservedConnections].join(" ")' "$PROFILE")"
read -r NODE_MIN NODES NODE_MAX LAB_INSTANCES RESERVED_CONNECTIONS <<<"$size"
NEEDED_CONNECTIONS="$(cd "$ROOT" && node scripts/academy/capacity.mjs --connections "$PROFILE")"
if ! ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" || [[ -z "$ACCOUNT_ID" ]]; then
  fail "AWS credentials are missing or expired. Start the Learner Lab, open 'AWS Details' and copy the new credentials into ~/.aws/credentials."
fi
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
ARTIFACTS_BUCKET="bm-academy-artifacts-${ACCOUNT_ID}"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"
aws s3api head-bucket --bucket "$STATE_BUCKET" --region "$REGION" >/dev/null 2>&1 ||
  fail "State bucket not found. Run bash scripts/academy/bootstrap.sh first."
[[ -n "$TAG" ]] || TAG="$(git -C "$ROOT" rev-parse --short HEAD)"

check_instances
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
wait_nodes
kubectl get nodes -L topology.kubernetes.io/zone
phase_end

# --- 5. Database schemas and Kubernetes Secrets ---------------------------------
phase_start "Database schemas and Secrets"
kubectl create namespace "$APP_NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null

init_database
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
mqtt_user="$(secret_value bm-messaging mosquitto-auth MQTT_USER)"
mqtt_password="$(secret_value bm-messaging mosquitto-auth MQTT_PASSWORD)"
if [[ -n "$mqtt_user" && -n "$mqtt_password" ]]; then
  for app in "${MQTT_APPS[@]}"; do
    apply_secret "$APP_NAMESPACE" "mqtt-${app}" \
      --from-literal="MQTT_USERNAME=${mqtt_user}" --from-literal="MQTT_PASSWORD=${mqtt_password}"
    log "Secret mqtt-${app} applied in namespace ${APP_NAMESPACE}."
  done
else
  warn "Secret bm-messaging/mosquitto-auth not found; MQTT Secrets not created: ${MQTT_APPS[*]}."
fi
# What Strapi and catalog-service share: the token that reads the catalog and the key that signs the change notices.
# Created once and never printed. Another run keeps the values, also with --apps, so the running pods stay valid.
link_literals=()
for key in CATALOG_READ_TOKEN CATALOG_NOTICE_KEY; do
  value="$(secret_value "$APP_NAMESPACE" catalog-link "$key")"
  link_literals+=(--from-literal="${key}=${value:-$(openssl rand -hex 32)}")
done
apply_secret "$APP_NAMESPACE" catalog-link "${link_literals[@]}"
log "Secret catalog-link applied in namespace ${APP_NAMESPACE}."
# Strapi, the editor of catalog-service: its own chart, always one replica. The keys and the password of the first
# administrator are created once and never printed (apps/catalog-cms/README.md tells how to read them).
deploy_catalog_cms() {
  local key value
  local literals=(--from-literal=ADMIN_EMAIL=admin@barriomarket.example)
  for key in APP_KEYS API_TOKEN_SALT ADMIN_JWT_SECRET TRANSFER_TOKEN_SALT ENCRYPTION_KEY ADMIN_PASSWORD; do
    value="$(secret_value "$APP_NAMESPACE" catalog-cms "$key")"
    # Strapi wants upper case, lower case and digits in a password
    [[ -n "$value" ]] || value="Bm1-$(openssl rand -hex 24)"
    literals+=(--from-literal="${key}=${value}")
  done
  apply_secret "$APP_NAMESPACE" catalog-cms "${literals[@]}"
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
export SMOKE_TENANTS SMOKE_ORDER_QUERY SMOKE_INVENTORY SMOKE_WEB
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
