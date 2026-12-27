#!/usr/bin/env bash
# Background port-forwards, sourced by the scripts that measure a cluster.
# Requires WORK (folder of the logs), PIDS (array: the caller stops them on exit) and fail in the caller.
# pod_metrics_urls also needs APP_NAMESPACE. KUBE_CONTEXT is optional: without it, kubectl uses its current context.

NEXT_PORT=18100

# port_forward <namespace> <target> <remote port>: starts it, waits until the local port answers and sets
# PF_PORT and PF_PID. No command substitution: the pid must stay in PIDS of this shell.
port_forward() {
  local namespace="$1" target="$2" remote="$3" port="$NEXT_PORT"
  NEXT_PORT=$((NEXT_PORT + 1))
  kubectl ${KUBE_CONTEXT:+--context "$KUBE_CONTEXT"} -n "$namespace" port-forward "$target" "${port}:${remote}" \
    >"${WORK}/pf-${port}.log" 2>&1 &
  PF_PID=$!
  PIDS+=("$PF_PID")
  for _ in $(seq 1 30); do
    grep -q 'Forwarding from' "${WORK}/pf-${port}.log" 2>/dev/null && break
    sleep 1
  done
  grep -q 'Forwarding from' "${WORK}/pf-${port}.log" || fail "port-forward to ${namespace}/${target} did not start."
  # shellcheck disable=SC2034 # read by the caller
  PF_PORT="$port"
}

# pod_metrics_urls <app> <path>: a port-forward to every running pod of a service, and METRICS_URLS with their
# addresses, separated by commas.
pod_metrics_urls() {
  local app="$1" path="$2" pod
  METRICS_URLS=""
  for pod in $(kubectl ${KUBE_CONTEXT:+--context "$KUBE_CONTEXT"} -n "$APP_NAMESPACE" get pods -l "app=${app}" \
    --field-selector=status.phase=Running -o jsonpath='{.items[*].metadata.name}'); do
    port_forward "$APP_NAMESPACE" "pod/${pod}" 8080
    METRICS_URLS+="${METRICS_URLS:+,}http://localhost:${PF_PORT}${path}"
  done
  [[ -n "$METRICS_URLS" ]] || fail "No running pod of ${app}."
}
