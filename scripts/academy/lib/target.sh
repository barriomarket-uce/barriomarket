#!/usr/bin/env bash
# Where the scripts that measure or change a cluster act (pod-recovery.sh, hpa-load.sh, tracking-latency.sh,
# assignment-burst.sh, prod-load.sh, gateway-balancer.sh, catalog-freshness.sh and purchase-recovery.sh): the cluster of AWS Academy, or the local one of deploy/kind, only
# when it is asked for. The scripts are the same in both: this file sets the context, the identity and the
# address of the gateway, and refuses to go on when the cluster is not the expected one.
# Requires ROOT, SCRIPTS, REGION, PROFILE, TARGET, WORK, PIDS, log and fail in the caller, and port-forward.sh.
# GATEWAY_MODE is optional: balancer or tunnel. Without it, the one of the profile.

ACADEMY_CONTEXT="bm-academy" # name of the cluster (Terraform) and alias of up.sh
# shellcheck disable=SC2034 # read by port-forward.sh and by the callers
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

# How Kong is reached: the balancer in PROD, a port-forward in QA. QA has a balancer only at the end of its cycle
# (gateway-balancer.sh), and then Kong is the one of PROD and the services are still the ones of QA.
target_gateway_mode() {
  if [[ -n "${GATEWAY_MODE:-}" ]]; then
    printf '%s' "$GATEWAY_MODE"
  elif [[ "$PROFILE" == "full" ]]; then
    printf balancer
  else
    printf tunnel
  fi
}

# target_replicas <deployment>: replicas of a service in the profile (profile-full.yaml), and of Kong with its
# gateway (kong-full.yaml).
target_replicas() {
  if [[ "$PROFILE" == "full" || ("$1" == "kong-kong" && "$(target_gateway_mode)" == "balancer") ]]; then printf 2; else printf 1; fi
}

# target_check_replicas <namespace> <deployment>...: the wanted and the ready replicas, and the minimum of the
# HPA, are the expected ones. A cluster of the other profile, or one that is still scaling, stops here.
target_check_replicas() {
  local namespace="$1" expected name found minimum
  shift
  for name in "$@"; do
    expected="$(target_replicas "$name")"
    found="$(kube -n "$namespace" get deploy "$name" \
      -o jsonpath='{.spec.replicas}/{.status.readyReplicas}/{.status.replicas}' 2>/dev/null | tr -d '\r' || true)"
    [[ "$found" == "${expected}/${expected}/${expected}" ]] ||
      fail "${name}: ${found:-not deployed} (wanted/ready/total), and this run needs ${expected} (profile ${PROFILE}, $(target_gateway_mode)). Nothing was changed."
    minimum="$(kube -n "$namespace" get hpa "$name" -o jsonpath='{.spec.minReplicas}' 2>/dev/null | tr -d '\r' || true)"
    [[ -z "$minimum" || "$minimum" == "$expected" ]] ||
      fail "${name}: the minimum of its HPA is ${minimum}, and this run needs ${expected} (profile ${PROFILE}). Nothing was changed."
  done
}

# target_check_stable <namespace> <seconds> <deployment>...: target_check_replicas, and then the same pods after that time,
# with the HPA asking for its minimum. It stops a run that starts while an HPA goes back or a pod restarts.
target_check_stable() {
  local namespace="$1" wait="$2" before after name hpa
  shift 2
  target_check_replicas "$namespace" "$@"
  before="$(target_pods "$namespace")" || fail "The pods could not be read. Nothing was changed."
  sleep "$wait"
  target_check_replicas "$namespace" "$@"
  after="$(target_pods "$namespace")" || fail "The pods could not be read. Nothing was changed."
  [[ "$before" == "$after" ]] || fail "The pods of ${namespace} changed in the last ${wait} s. Nothing was changed: run it again when they are stable."
  [[ "$after" != *" closing"* ]] || fail "A pod of ${namespace} is closing. Nothing was changed: run it again when they are stable."
  for name in "$@"; do
    hpa="$(kube -n "$namespace" get hpa "$name" --ignore-not-found -o jsonpath='{.status.desiredReplicas}' | tr -d '\r')" ||
      fail "The HPA of ${name} could not be read. Nothing was changed."
    [[ -z "$hpa" || "$hpa" == "$(target_replicas "$name")" ]] || fail "${name}: its HPA asks for ${hpa} replicas. Nothing was changed."
  done
}

# target_pods <namespace>: one line for each running pod, with its restarts, and " closing" if it was deleted.
target_pods() {
  kube -n "$1" get pods --field-selector=status.phase=Running \
    -o go-template='{{range .items}}{{.metadata.name}}{{range .status.containerStatuses}} {{.restartCount}}{{end}}{{if .metadata.deletionTimestamp}} closing{{end}}{{"\n"}}{{end}}' |
    tr -d '\r' | sort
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

# Address of Kong, by target_gateway_mode. Exports BASE_URL, COGNITO_ENDPOINT and GATEWAY
# (balancer or tunnel: a tunnel that fails is not a fault of the services).
target_gateway() {
  local host
  GATEWAY="$(target_gateway_mode)"
  if [[ "$GATEWAY" == "tunnel" ]]; then
    port_forward bm-edge svc/kong-kong-proxy 80
    BASE_URL="http://localhost:${PF_PORT}"
  elif [[ "$TARGET" == "kind" ]]; then
    BASE_URL="http://localhost:${KIND_BALANCER_PORT}"
  else
    host="$(kube -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
    [[ -n "$host" ]] || fail "The Kong proxy has no load balancer hostname."
    BASE_URL="http://${host}"
  fi
  [[ "$TARGET" == "kind" ]] && COGNITO_ENDPOINT="${BASE_URL}/dev/cognito/"
  export BASE_URL GATEWAY COGNITO_ENDPOINT
}

# Address and credentials of Mosquitto, for courier-sim in this computer. Exports MQTT_URL, MQTT_USERNAME and MQTT_PASSWORD.
target_mqtt() {
  port_forward bm-messaging svc/mosquitto 1883
  MQTT_URL="mqtt://localhost:${PF_PORT}"
  MQTT_USERNAME="$(kube -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_USER}' | base64 -d)"
  MQTT_PASSWORD="$(kube -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_PASSWORD}' | base64 -d)"
  export MQTT_URL MQTT_USERNAME MQTT_PASSWORD
}

# Stops the port-forwards and the simulators of this run, by their pids. For the EXIT trap of the caller.
target_cleanup() {
  local pid file
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  for file in "${WORK}"/*.log.pid; do
    [[ ! -f "$file" ]] || kill "$(cat "$file")" 2>/dev/null || true
  done
}

# target_run <folder of apps/e2e-tests/src> <name of the test> [file]: runs it, run.ts by default, with the reports in WORK, and ends the script
# with its result: 0 passed, 1 failed, 2 not valid.
target_run() {
  local folder="$1" name="$2" file="${3:-run}" status=0
  REPORT_DIR="$WORK"
  command -v cygpath >/dev/null 2>&1 && REPORT_DIR="$(cygpath -m "$WORK")"
  export PROFILE KUBE_CONTEXT RUN_ID REPORT_DIR COGNITO_REGION="$REGION"
  (cd "${ROOT}/apps/e2e-tests" && npx tsx "src/${folder}/${file}.ts") || status=$?
  log "Reports in ${WORK}."
  case "$status" in
    0) log "[OK] ${name} passed." ;;
    2)
      log "NOT VALID: the run says nothing about the services. Run it again." >&2
      exit 2
      ;;
    *) fail "${name} failed." ;;
  esac
}
