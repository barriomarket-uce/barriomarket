#!/usr/bin/env bash
# Installs the in-cluster platform on the AWS Academy EKS cluster (Annex C.5). Idempotent:
# every step can run again on a cluster where the platform already exists.
#   1. Namespaces and the default gp3 StorageClass (EBS CSI).
#   2. metrics-server (HPA).
#   3. Kafka with Strimzi (KRaft, 1 node) and its topics.
#   4. RabbitMQ Cluster Operator and one RabbitmqCluster.
#   5. Mosquitto (MQTT).
#   6. Redis (internal chart, official image).
#   7. Kong DB-less (NLB, 2 replicas across zones and PDB only with --profile full) and
#      kube-prometheus-stack.
#   8. NetworkPolicy that blocks IMDS for pods without aws-access: "true" (ADR-013).
#   9. Cluster Autoscaler for the managed node group (--profile full, or --with-autoscaler to
#      test it in QA); needs the EKS cluster name (--cluster, default: current kubectl context).
#  10. Apicurio Registry, once Kafka and the topics where it keeps the schemas are ready.
# Chart and operator versions are pinned below; no Bitnami charts or images are used.
# Called by up.sh; can also run on its own against the current kubectl context.
# Usage: bash scripts/academy/deploy-platform.sh [--profile integration|full] [--cluster <name>]
#                                                [--with-autoscaler]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
K8S="${ROOT}/infra/k8s/academy"
VALUES="${ROOT}/infra/helm/values/academy"

# --- Pinned versions (Kubernetes 1.37, Helm 4) ------------------------------------
METRICS_SERVER_CHART_VERSION="3.14.0"     # metrics-server 0.9.0
STRIMZI_VERSION="1.3.1"                   # Strimzi operator, API kafka.strimzi.io/v1
# RabbitMQ Cluster Operator: 2.22.0+ ships admission webhooks whose certificates come from
# cert-manager, which is not part of the platform. 2.21.1 is the newest release without it.
RABBITMQ_OPERATOR_VERSION="2.21.1"
KONG_CHART_VERSION="3.4.1"                # Kong Gateway 3.9 + Kong Ingress Controller
KPS_CHART_VERSION="94.4.0"                # kube-prometheus-stack (Prometheus Operator 0.95.2)
CA_CHART_VERSION="9.61.0"                 # Cluster Autoscaler 1.37.0 (same minor as EKS 1.37)

PROFILE="integration"
CLUSTER=""
WITH_AUTOSCALER=false
NAMESPACES=(bm-messaging bm-data bm-edge bm-observability bm-apps)

log() { printf '[platform] %s\n' "$*"; }
fail() {
  printf '[platform] ERROR: %s\n' "$*" >&2
  exit 1
}
trap 'printf "[platform] ERROR: failed at line %s\n" "$LINENO" >&2' ERR

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      PROFILE="${2:-}"
      shift 2
      ;;
    --cluster)
      CLUSTER="${2:-}"
      shift 2
      ;;
    --with-autoscaler)
      WITH_AUTOSCALER=true
      shift
      ;;
    -h | --help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$PROFILE" == "integration" || "$PROFILE" == "full" ]] ||
  fail "Invalid profile '${PROFILE}' (expected integration or full)."
[[ "$PROFILE" == "full" ]] && WITH_AUTOSCALER=true

# Reads one key of a Secret (empty when the Secret or the key does not exist).
secret_value() {
  local ns="$1" name="$2" key="$3" encoded
  encoded="$(kubectl -n "$ns" get secret "$name" -o "jsonpath={.data.${key}}" 2>/dev/null || true)"
  [[ -n "$encoded" ]] && printf '%s' "$encoded" | base64 -d
  return 0
}

# Applies a generic Secret built from --from-literal pairs.
apply_secret() {
  local ns="$1" name="$2"
  shift 2
  kubectl -n "$ns" create secret generic "$name" "$@" --dry-run=client -o yaml |
    kubectl apply -f - >/dev/null
}

# --- Preconditions -------------------------------------------------------------
for cmd in kubectl helm openssl base64 awk; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
HELM_VERSION="$(helm version --template '{{.Version}}' | tr -d '\r')"
[[ "$HELM_VERSION" == v4.* ]] || fail "Helm 4 is required (found ${HELM_VERSION})."
kubectl get nodes --request-timeout=20s >/dev/null 2>&1 ||
  fail "The cluster is not reachable with the current kubectl context."
log "Profile=${PROFILE} Helm=${HELM_VERSION} Context=$(kubectl config current-context)"

# --- 1. Namespaces and StorageClass ----------------------------------------------
for ns in "${NAMESPACES[@]}"; do
  kubectl create namespace "$ns" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
done

kubectl apply -f - >/dev/null <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: gp3
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: ebs.csi.aws.com
parameters:
  type: gp3
  encrypted: "true"
reclaimPolicy: Delete
volumeBindingMode: WaitForFirstConsumer
allowVolumeExpansion: true
EOF
log "Namespaces and StorageClass gp3 ready."

# --- 2. metrics-server -------------------------------------------------------------
helm repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ --force-update >/dev/null
helm repo add kong https://charts.konghq.com --force-update >/dev/null
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts --force-update >/dev/null
helm repo add autoscaler https://kubernetes.github.io/autoscaler --force-update >/dev/null
helm repo update metrics-server kong prometheus-community autoscaler >/dev/null

helm upgrade --install metrics-server metrics-server/metrics-server \
  --version "$METRICS_SERVER_CHART_VERSION" -n kube-system --wait --timeout 5m
log "metrics-server ${METRICS_SERVER_CHART_VERSION} ready."

# --- 3. Kafka (Strimzi, KRaft) ---------------------------------------------------
# The operator watches only its own namespace (bm-messaging). Its memory request goes from
# 384Mi to 256Mi (limit unchanged) to fit the QA memory budget (§13.4).
helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator \
  --version "$STRIMZI_VERSION" -n bm-messaging \
  --set resources.requests.memory=256Mi --set resources.limits.memory=384Mi \
  --wait --timeout 5m
kubectl wait --for=condition=Established --timeout=60s \
  crd/kafkas.kafka.strimzi.io crd/kafkanodepools.kafka.strimzi.io crd/kafkatopics.kafka.strimzi.io >/dev/null
kubectl apply -f "${K8S}/kafka.yaml"

# --- 4. RabbitMQ ---------------------------------------------------------------
RABBITMQ_IMAGE="ghcr.io/rabbitmq/cluster-operator:${RABBITMQ_OPERATOR_VERSION}"
current_image="$(kubectl -n rabbitmq-system get deploy rabbitmq-cluster-operator \
  -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null || true)"
if [[ "$current_image" != "$RABBITMQ_IMAGE" ]]; then
  kubectl apply -f "https://github.com/rabbitmq/cluster-operator/releases/download/v${RABBITMQ_OPERATOR_VERSION}/cluster-operator.yml"
  # The upstream manifest requests 500Mi; 128Mi is enough for a single RabbitmqCluster
  # and keeps the platform inside the QA memory budget (§13.4).
  kubectl -n rabbitmq-system set resources deploy/rabbitmq-cluster-operator \
    --requests=cpu=50m,memory=128Mi --limits=cpu=200m,memory=256Mi
else
  log "RabbitMQ Cluster Operator ${RABBITMQ_OPERATOR_VERSION} already installed."
fi
kubectl -n rabbitmq-system rollout status deploy/rabbitmq-cluster-operator --timeout=180s
kubectl wait --for=condition=Established --timeout=60s crd/rabbitmqclusters.rabbitmq.com >/dev/null
kubectl apply -f "${K8S}/rabbitmq.yaml"

# --- 5. MQTT ---------------------------------------------------------------------
# The password is generated once and reused, so a re-run does not break connected clients.
MQTT_USER="bm-platform"
MQTT_PASSWORD="$(secret_value bm-messaging mosquitto-auth MQTT_PASSWORD)"
[[ -n "$MQTT_PASSWORD" ]] || MQTT_PASSWORD="$(openssl rand -hex 16)"
apply_secret bm-messaging mosquitto-auth \
  --from-literal="MQTT_USER=${MQTT_USER}" --from-literal="MQTT_PASSWORD=${MQTT_PASSWORD}"
apply_secret bm-apps mqtt-client \
  --from-literal="MQTT_USER=${MQTT_USER}" --from-literal="MQTT_PASSWORD=${MQTT_PASSWORD}"
kubectl apply -f "${K8S}/mosquitto.yaml"

# --- 6. Redis (internal chart, official image) ------------------------------------
helm upgrade --install redis "${ROOT}/infra/helm/redis-standalone" -n bm-data --wait --timeout 5m

# --- 7. Edge and observability ------------------------------------------------------
KONG_ARGS=()
if [[ "$PROFILE" == "integration" ]]; then
  # QA has no load balancer: the gateway is reached with kubectl port-forward. The API
  # rejects externalTrafficPolicy on a ClusterIP Service, so the PROD value is cleared.
  KONG_ARGS+=(--set proxy.type=ClusterIP --set proxy.externalTrafficPolicy=)
else
  # PROD: 2 replicas, one per zone, and a PDB, so the NLB keeps a healthy target in each AZ
  # with externalTrafficPolicy: Local (REQ-18, ADR-010).
  KONG_ARGS+=(-f "${VALUES}/kong-full.yaml")
fi
helm upgrade --install kong kong/kong --version "$KONG_CHART_VERSION" -n bm-edge \
  -f "${VALUES}/kong.yaml" "${KONG_ARGS[@]}" --wait --timeout 10m

GRAFANA_PASSWORD="$(secret_value bm-observability monitoring-grafana admin-password)"
[[ -n "$GRAFANA_PASSWORD" ]] || GRAFANA_PASSWORD="$(openssl rand -hex 12)"
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  --version "$KPS_CHART_VERSION" -n bm-observability \
  -f "${VALUES}/kube-prometheus-stack.yaml" \
  --set grafana.adminPassword="$GRAFANA_PASSWORD" --wait --timeout 10m

# --- 8. IMDS NetworkPolicy (ADR-013) ------------------------------------------------
kubectl apply -f "${K8S}/netpol-imds.yaml"

# --- 9. Cluster Autoscaler (REQ-22, ADR-013) ------------------------------------------
if [[ "$WITH_AUTOSCALER" == true ]]; then
  [[ -n "$CLUSTER" ]] || CLUSTER="$(kubectl config current-context | tr -d '\r')"
  CLUSTER="${CLUSTER##*/}" # an ARN context (arn:aws:eks:...:cluster/<name>) keeps the name only
  helm upgrade --install cluster-autoscaler autoscaler/cluster-autoscaler \
    --version "$CA_CHART_VERSION" -n kube-system \
    -f "${VALUES}/cluster-autoscaler.yaml" \
    --set autoDiscovery.clusterName="$CLUSTER" --wait --timeout 5m
  log "Cluster Autoscaler ${CA_CHART_VERSION} watches the node groups of ${CLUSTER}."
fi

# --- 10. Schema Registry -----------------------------------------------------------
# It ends when Kafka is not there, and it must not create its topics by itself
kubectl -n bm-messaging wait kafka/bm-kafka --for=condition=Ready --timeout=600s
kubectl -n bm-messaging wait kafkatopic/kafkasql-journal kafkatopic/kafkasql-snapshots kafkatopic/registry-events \
  --for=condition=Ready --timeout=180s
kubectl apply -f "${K8S}/apicurio.yaml"

# --- Readiness ---------------------------------------------------------------------
kubectl -n bm-messaging rollout status deploy/mosquitto --timeout=180s
kubectl -n bm-messaging rollout status deploy/apicurio-registry --timeout=300s
kubectl -n bm-messaging wait rabbitmqcluster/bm-rabbitmq --for=condition=AllReplicasReady --timeout=600s
kubectl -n bm-messaging get kafkatopics

# --- Memory and CPU budget (requests vs. allocatable) ---------------------------------
to_mib='
function mcpu(v) {
  if (v ~ /m$/) return substr(v, 1, length(v) - 1)
  if (v ~ /^[0-9.]+$/) return v * 1000
  return 0
}
function mib(v) {
  if (v ~ /Ki$/) return substr(v, 1, length(v) - 2) / 1024
  if (v ~ /Mi$/) return substr(v, 1, length(v) - 2)
  if (v ~ /Gi$/) return substr(v, 1, length(v) - 2) * 1024
  if (v ~ /^[0-9]+$/) return v / 1048576
  return 0
}'
# One line per pod: namespace, then the memory and CPU requests of its containers as
# comma-separated lists (<none> when no container sets one). Each list is summed on its own.
kubectl get pods -A --field-selector=status.phase=Running --no-headers \
  -o custom-columns='NS:.metadata.namespace,MEM:.spec.containers[*].resources.requests.memory,CPU:.spec.containers[*].resources.requests.cpu' |
  awk "${to_mib}"'
    {
      n = split($2, m, ","); for (i = 1; i <= n; i++) { ns_mem[$1] += mib(m[i]); mem += mib(m[i]) }
      n = split($3, c, ","); for (i = 1; i <= n; i++) { ns_cpu[$1] += mcpu(c[i]); cpu += mcpu(c[i]) }
    }
    END {
      for (ns in ns_mem) printf "[platform] requests %-18s %6.0f MiB %6.0f mCPU\n", ns, ns_mem[ns], ns_cpu[ns]
      printf "[platform] requests %-18s %6.0f MiB %6.0f mCPU\n", "TOTAL", mem, cpu
    }'
kubectl get nodes -o jsonpath='{range .items[*]}{.status.allocatable.memory}{" "}{.status.allocatable.cpu}{" "}{.status.allocatable.pods}{"\n"}{end}' |
  awk "${to_mib}"'
    { mem += mib($1); cpu += mcpu($2); pods += $3 }
    END { printf "[platform] allocatable %.0f MiB, %.0f mCPU, %d pods\n", mem, cpu, pods }'

log "[OK] In-cluster platform ready (profile ${PROFILE})."
