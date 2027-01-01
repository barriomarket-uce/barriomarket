#!/usr/bin/env bash
# Temporary kind cluster with the chart bm-service, Kong with its Ingress Controller and metrics-server, to try
# pod-recovery.sh and hpa-load.sh before AWS (README.md). It can run again, also with the other profile.
#   1. Docker Compose: brokers, stores and token issuer, in a project of their own (env.sh). Their ports are the same as
#      in the everyday project, so it stops here, without touching anything, while another one uses them.
#   2. The cluster bm-local, in the network of Compose, with its own kubeconfig (~/.bm-academy/kind).
#   3. Platform: metrics-server, Mosquitto and Kong, with the versions and values of scripts/academy.
#   4. The services, from the local images, with the values of AWS Academy. Strapi goes last, with its own chart.
#   5. With --profile full, an HAProxy in place of the NLB: TCP, with the health check that the NLB uses.
# Usage: bash deploy/kind/up.sh [--profile integration|full] [--chart-args "<helm arguments for every service>"]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="${ROOT}/deploy/kind"
VALUES="infra/helm/values/academy"
# shellcheck source=deploy/kind/env.sh
source "${HERE}/env.sh"
# Order: order-query-service first, because tracking-service asks it. auth-tenant-service is not here: neither
# script calls it.
SERVICES=(order-query-service order-command-service inventory-service payment-service fleet-dispatch-engine
  tracking-service catalog-service web)
IMAGES=("${SERVICES[@]}" catalog-cms)
# The default of deploy/compose/docker-compose.yml: La Espiga
DEMO_TENANT_ID="0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90"
PROFILE="integration"
CHART_ARGS=()

log() { printf '[kind] %s\n' "$*"; }
fail() {
  printf '[kind] ERROR: %s\n' "$*" >&2
  exit 1
}
trap 'printf "[kind] ERROR: failed at line %s\n" "$LINENO" >&2' ERR

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      PROFILE="${2:-}"
      shift 2
      ;;
    --chart-args)
      read -r -a CHART_ARGS <<<"${2:-}"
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

kind_check_project
KIND="$(kind_command)"
for cmd in docker kubectl helm node "$KIND"; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed (see deploy/kind/README.md)."
done
cd "$ROOT"
for service in "${IMAGES[@]}"; do
  docker image inspect "barriomarket/${service}:local" >/dev/null 2>&1 ||
    fail "Image barriomarket/${service}:local not found: npx nx run ${service}:docker-build"
done

export KUBECONFIG="$KIND_KUBECONFIG"
mkdir -p "$KIND_HOME"
kube() { kubectl --context "$KIND_CONTEXT" "$@"; }
helmk() { helm --kube-context "$KIND_CONTEXT" "$@"; }
# The same versions as in AWS
# shellcheck source=scripts/academy/lib/pinned.sh
source "${ROOT}/scripts/academy/lib/pinned.sh"

# --- 1. Docker Compose ---------------------------------------------------------------
COMPOSE=(kind_compose --profile infra --profile apps --profile web)
ports="$(kind_compose --profile infra config --format json |
  node -pe 'Object.values(JSON.parse(fs.readFileSync(0)).services).flatMap((s) => s.ports ?? []).map((p) => p.published).join(" ")')"
for port in $ports; do
  while read -r project name; do
    [[ -z "$project" || "$project" == "$KIND_COMPOSE_PROJECT" ]] ||
      fail "Port ${port} is used by ${name}, of the project '${project}' of Docker Compose. Stop it first: docker compose -p ${project} stop"
  done <<<"$(docker ps --filter "publish=${port}" --format '{{or (.Label "com.docker.compose.project") "none"}} {{.Names}}')"
done
# With the jobs that create the topics and the table. They end, and --wait takes that as a failure: the loop
# below checks what must be running.
kind_compose --profile infra up -d --wait >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d --wait token-issuer >/dev/null 2>&1
for name in postgres kafka apicurio redis dynamodb token-issuer; do
  [[ -n "$("${COMPOSE[@]}" ps -q --status running "$name")" ]] || fail "${name} of Docker Compose is not running."
done
NETWORK="$(docker inspect "$("${COMPOSE[@]}" ps -q kafka)" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}')"
log "Docker Compose ready (project ${KIND_COMPOSE_PROJECT}, network ${NETWORK})."

# --- 2. Cluster ----------------------------------------------------------------------
if grep -qx "$KIND_CLUSTER" <<<"$("$KIND" get clusters 2>/dev/null)"; then
  docker inspect "${KIND_CLUSTER}-worker" --format '{{json .NetworkSettings.Networks}}' | grep -qF "\"${NETWORK}\"" ||
    fail "The cluster ${KIND_CLUSTER} is in the network of another project. Run bash deploy/kind/down.sh first."
else
  rm -f "${KIND_HOME}/images"
  KIND_EXPERIMENTAL_DOCKER_NETWORK="$NETWORK" "$KIND" create cluster --config deploy/kind/cluster.yaml \
    --image "kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5" \
    --kubeconfig "$KIND_KUBECONFIG" --wait 120s
fi
# Only the images that changed since the last time: each one goes to every node
loaded="${KIND_HOME}/images"
touch "$loaded"
images=()
image_ids=""
for service in "${IMAGES[@]}"; do
  id="${service} $(docker image inspect --format '{{.Id}}' "barriomarket/${service}:local")"
  image_ids+="${id}"$'\n'
  grep -qxF "$id" "$loaded" || images+=("barriomarket/${service}:local")
done
if [[ ${#images[@]} -gt 0 ]]; then
  log "Loading ${#images[@]} images..."
  "$KIND" load docker-image "${images[@]}" --name "$KIND_CLUSTER" >/dev/null 2>&1
  printf '%s' "$image_ids" >"$loaded"
fi

# --- 3. Platform ---------------------------------------------------------------------
for ns in bm-messaging bm-data bm-edge bm-apps; do
  kube create namespace "$ns" --dry-run=client -o yaml | kube apply -f - >/dev/null
done
apply_secret() {
  local ns="$1" name="$2"
  shift 2
  kube -n "$ns" create secret generic "$name" "$@" --dry-run=client -o yaml | kube apply -f - >/dev/null
}
# The development credentials of Compose
apply_secret bm-messaging mosquitto-auth --from-literal=MQTT_USER=bm-dev --from-literal=MQTT_PASSWORD=dev_mqtt
for service in fleet-dispatch-engine tracking-service; do
  apply_secret bm-apps "mqtt-${service}" --from-literal=MQTT_USERNAME=bm-dev --from-literal=MQTT_PASSWORD=dev_mqtt
done
db_secret() {
  apply_secret bm-apps "db-$1" --from-literal=DB_HOST=postgres --from-literal=DB_NAME=barriomarket \
    --from-literal="DB_USER=svc_$2" --from-literal="DB_PASSWORD=dev_$2"
}
db_secret order-command-service order_cmd
db_secret order-query-service order_qry
db_secret inventory-service inventory
db_secret payment-service payment
db_secret fleet-dispatch-engine fleet
db_secret catalog-service catalog
apply_secret bm-apps catalog-link --from-literal=CATALOG_READ_TOKEN=local-catalog-read-token-0000000000 \
  --from-literal=CATALOG_NOTICE_KEY=local-catalog-notice-key-0000000000
apply_secret bm-apps catalog-cms --from-literal=ADMIN_EMAIL=admin@barriomarket.example \
  --from-literal=ADMIN_PASSWORD=Barrio-local-1 --from-literal=APP_KEYS=local-app-key \
  --from-literal=API_TOKEN_SALT=local-api-token-salt --from-literal=ADMIN_JWT_SECRET=local-admin-jwt-secret \
  --from-literal=TRANSFER_TOKEN_SALT=local-transfer-token-salt --from-literal=ENCRYPTION_KEY=local-encryption-key

helm repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ --force-update >/dev/null
helm repo add kong https://charts.konghq.com --force-update >/dev/null
# The kubelets of kind have certificates that nobody signed
helmk upgrade --install metrics-server metrics-server/metrics-server -n kube-system \
  --version "$(pinned METRICS_SERVER_CHART_VERSION)" --set 'args={--kubelet-insecure-tls}' >/dev/null
kong_args=(--set proxy.type=ClusterIP --set proxy.externalTrafficPolicy=)
[[ "$PROFILE" == "full" ]] && kong_args=(-f "${VALUES}/kong-full.yaml")
# No --wait: nobody gives an address to the LoadBalancer of the full profile
helmk upgrade --install kong kong/kong -n bm-edge --version "$(pinned KONG_CHART_VERSION)" \
  -f "${VALUES}/kong.yaml" "${kong_args[@]}" >/dev/null
kube apply -f infra/k8s/academy/mosquitto.yaml -f infra/k8s/academy/netpol-bm-apps-ingress.yaml >/dev/null
kube wait --for=condition=Established --timeout=60s crd/kongplugins.configuration.konghq.com >/dev/null
kube apply -f deploy/kind/external-services.yaml >/dev/null

key="${KIND_HOME}/access.pem"
# Git Bash would rewrite the path inside the container
MSYS_NO_PATHCONV=1 "${COMPOSE[@]}" exec -T token-issuer cat /keys/access.pem >"$key"
node infra/kong/gateway-plugins.mjs --namespace bm-apps --pem "$key" \
  --issuer https://cognito-idp.us-east-1.amazonaws.com/us-east-1_LocalDev \
  --api-client "$KIND_API_CLIENT_ID" --admin-client localadminclient00000000001 | kube apply -f - >/dev/null
kube -n bm-messaging rollout status deploy/mosquitto --timeout=180s >/dev/null
kube -n bm-edge rollout status deploy/kong-kong --timeout=300s >/dev/null
log "Platform ready: Kong $(pinned KONG_CHART_VERSION), metrics-server $(pinned METRICS_SERVER_CHART_VERSION)."

# --- 4. Services ----------------------------------------------------------------------
# Only what AWS gives in another way: TLS of the database, DynamoDB and its credentials
declare -A LOCAL_ARGS=(
  [order-command-service]="--set env.SPRING_PROFILES_ACTIVE=local"
  [order-query-service]="--set env.SPRING_PROFILES_ACTIVE=local"
  [inventory-service]="--set env.SPRING_PROFILES_ACTIVE=local --set env.DEMO_TENANT_ID=${DEMO_TENANT_ID}"
  [payment-service]="--set env.SPRING_PROFILES_ACTIVE=local"
  [fleet-dispatch-engine]="--set env.DB_SSLMODE=disable"
  [tracking-service]="--set env.DYNAMODB_ENDPOINT=http://dynamodb:8000 --set env.TRACKING_TABLE=bm-tracking-history --set env.AWS_ACCESS_KEY_ID=local --set env.AWS_SECRET_ACCESS_KEY=local"
)
profile_args=()
[[ "$PROFILE" == "full" ]] && profile_args=(-f "${VALUES}/profile-full.yaml")
for service in "${SERVICES[@]}"; do
  read -r -a local_args <<<"${LOCAL_ARGS[$service]:-}"
  helmk upgrade --install "$service" infra/helm/bm-service -n bm-apps -f "${VALUES}/${service}.yaml" \
    --set image.repository="barriomarket/${service}" --set image.tag=local --set image.pullPolicy=Never \
    "${profile_args[@]}" "${local_args[@]}" "${CHART_ARGS[@]}" >/dev/null
done
for service in "${SERVICES[@]}"; do kube -n bm-apps rollout status "deploy/${service}" --timeout=300s; done
# After the others are ready: catalog-service does not wait for Strapi
helmk upgrade --install catalog-cms infra/helm/catalog-cms -n bm-apps \
  --set image.repository=barriomarket/catalog-cms --set image.tag=local --set image.pullPolicy=Never \
  --set-string demoTenantId="$DEMO_TENANT_ID" --set database.ssl=false \
  --set persistence.storageClassName=standard >/dev/null
kube -n bm-apps rollout status deploy/catalog-cms --timeout=480s

# --- 5. Balancer ------------------------------------------------------------------------
if [[ "$PROFILE" == "full" ]]; then
  bash "${HERE}/balancer.sh"
else
  docker rm -f "$KIND_BALANCER" >/dev/null 2>&1 || true
fi
kube -n bm-apps get pods -o wide
log "[OK] Local cluster ready (profile ${PROFILE}). To look at it: export KUBECONFIG=${KIND_KUBECONFIG}"
