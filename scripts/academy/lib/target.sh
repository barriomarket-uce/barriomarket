#!/usr/bin/env bash
# Where pod-recovery.sh and hpa-load.sh act: the cluster of AWS Academy, or the local one of deploy/kind, only
# when it is asked for. The scripts are the same in both: this file sets the context, the identity and the
# address of the gateway, and refuses to go on when the cluster is not the expected one.
# Requires ROOT, SCRIPTS, PROFILE, TARGET, WORK, PIDS, log and fail in the caller, and port-forward.sh.

ACADEMY_CONTEXT="bm-academy" # name of the cluster (Terraform) and alias of up.sh
APP_NAMESPACE="bm-apps"

# Every call names the context: a change of the current one during the run does not matter.
kube() { kubectl --context "$KUBE_CONTEXT" "$@"; }

# Checks the cluster and sets KUBE_CONTEXT. Nothing is changed before this passes.
target_init() {
  local cluster server
  case "$TARGET" in
    academy)
      KUBE_CONTEXT="$ACADEMY_CONTEXT"
      ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" ||
        fail "AWS credentials are missing or expired."
      cluster="arn:aws:eks:${REGION}:${ACCOUNT_ID}:cluster/${ACADEMY_CONTEXT}"
      ;;
    kind)
      # shellcheck source=deploy/kind/env.sh
      source "${ROOT}/deploy/kind/env.sh"
      export KUBECONFIG="$KIND_KUBECONFIG"
      [[ -f "$KUBECONFIG" ]] || fail "The local cluster is not up. Run bash deploy/kind/up.sh first."
      KUBE_CONTEXT="$KIND_CONTEXT"
      cluster="$KIND_CONTEXT"
      ;;
    *) fail "Invalid target '${TARGET}' (expected academy or kind)." ;;
  esac
  local current
  current="$(kubectl config current-context 2>/dev/null | tr -d '\r' || true)"
  [[ "$current" == "$KUBE_CONTEXT" ]] ||
    fail "The kubectl context is '${current:-none}' and this run needs '${KUBE_CONTEXT}'. Nothing was changed."
  server="$(kubectl config view -o "jsonpath={.contexts[?(@.name=='${KUBE_CONTEXT}')].context.cluster}" | tr -d '\r')"
  [[ "$server" == "$cluster" ]] ||
    fail "The context '${KUBE_CONTEXT}' points to '${server:-nothing}', not to '${cluster}'. Nothing was changed."
  # Without input: with a kubeconfig that has no credentials, kubectl would wait for a user name
  timeout 30 kubectl --context "$KUBE_CONTEXT" get nodes </dev/null >/dev/null 2>&1 || fail "The cluster '${KUBE_CONTEXT}' is not reachable."
}

# Replicas of every service in a profile (profile-full.yaml and kong-full.yaml).
target_replicas() { if [[ "$PROFILE" == "full" ]]; then printf 2; else printf 1; fi; }

# target_check_replicas <namespace> <deployment>...: the wanted and the ready replicas, and the minimum of the
# HPA, are the ones of the profile. A cluster of the other profile, or one that is still scaling, stops here.
target_check_replicas() {
  local namespace="$1" expected name found minimum
  expected="$(target_replicas)"
  shift
  for name in "$@"; do
    found="$(kube -n "$namespace" get deploy "$name" \
      -o jsonpath='{.spec.replicas}/{.status.readyReplicas}/{.status.replicas}' 2>/dev/null | tr -d '\r' || true)"
    [[ "$found" == "${expected}/${expected}/${expected}" ]] ||
      fail "${name}: ${found:-not deployed} (wanted/ready/total), and the profile ${PROFILE} has ${expected}. Nothing was changed."
    minimum="$(kube -n "$namespace" get hpa "$name" -o jsonpath='{.spec.minReplicas}' 2>/dev/null | tr -d '\r' || true)"
    [[ -z "$minimum" || "$minimum" == "$expected" ]] ||
      fail "${name}: the minimum of its HPA is ${minimum}, and the profile ${PROFILE} has ${expected}. Nothing was changed."
  done
}

# Sign-in of demo-customer and demo-owner. The passwords only go through the environment.
target_identity() {
  if [[ "$TARGET" == "kind" ]]; then
    COGNITO_CLIENT_ID="$KIND_API_CLIENT_ID"
    PROD_LOAD_CUSTOMER_PASSWORD="$KIND_DEMO_PASSWORD"
    PROD_LOAD_OWNER_PASSWORD="$KIND_DEMO_PASSWORD"
  else
    # shellcheck disable=SC2034 # read by persistent-outputs.sh
    STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
    # shellcheck source=scripts/academy/lib/seed-credentials.sh
    source "${SCRIPTS}/lib/seed-credentials.sh"
    # shellcheck source=scripts/academy/lib/persistent-outputs.sh
    source "${SCRIPTS}/lib/persistent-outputs.sh"
    persistent_init
    COGNITO_CLIENT_ID="$(persistent_output bm_api_client_id)"
    PROD_LOAD_CUSTOMER_PASSWORD="$(seed_store_get demo-customer)"
    PROD_LOAD_OWNER_PASSWORD="$(seed_store_get demo-owner)"
    COGNITO_ENDPOINT="https://cognito-idp.${REGION}.amazonaws.com/"
  fi
  [[ -n "$COGNITO_CLIENT_ID" ]] || fail "Output bm_api_client_id of the persistent stack not found. Run bootstrap.sh first."
  [[ -n "$PROD_LOAD_CUSTOMER_PASSWORD" && -n "$PROD_LOAD_OWNER_PASSWORD" ]] || fail "Seed user passwords not found."
  export COGNITO_CLIENT_ID PROD_LOAD_CUSTOMER_PASSWORD PROD_LOAD_OWNER_PASSWORD
  export PROD_LOAD_CUSTOMER_USERNAME=demo-customer PROD_LOAD_OWNER_USERNAME=demo-owner
}

# Address of Kong: the NLB in PROD, a port-forward in QA. Exports BASE_URL, COGNITO_ENDPOINT and GATEWAY
# (balancer or tunnel: a tunnel that fails is not a fault of the services).
target_gateway() {
  local host
  if [[ "$PROFILE" != "full" ]]; then
    port_forward bm-edge svc/kong-kong-proxy 80
    BASE_URL="http://localhost:${PF_PORT}"
    GATEWAY="tunnel"
  elif [[ "$TARGET" == "kind" ]]; then
    BASE_URL="http://localhost:${KIND_BALANCER_PORT}"
    GATEWAY="balancer"
  else
    host="$(kube -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
    [[ -n "$host" ]] || fail "The Kong proxy has no load balancer hostname."
    BASE_URL="http://${host}"
    GATEWAY="balancer"
  fi
  [[ "$TARGET" == "kind" ]] && COGNITO_ENDPOINT="${BASE_URL}/dev/cognito/"
  export BASE_URL GATEWAY COGNITO_ENDPOINT
}
