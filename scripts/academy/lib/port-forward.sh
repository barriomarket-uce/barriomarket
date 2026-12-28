#!/usr/bin/env bash
# Background port-forwards, sourced by the scripts that measure a cluster.
# Requires WORK (folder of the logs), PIDS (array: the caller stops them on exit) and fail in the caller.
# pod_metrics_urls and pod_metrics also need APP_NAMESPACE. KUBE_CONTEXT is optional: without it, kubectl uses its current context.

NEXT_PORT=18100

# try_port_forward <namespace> <target> <remote port>: starts it, waits until the local port answers and sets
# PF_PORT and PF_PID. Returns 1 if it does not start. No command substitution: the pid must stay in PIDS of this shell.
try_port_forward() {
  local namespace="$1" target="$2" remote="$3" port="$NEXT_PORT"
  NEXT_PORT=$((NEXT_PORT + 1))
  kubectl ${KUBE_CONTEXT:+--context "$KUBE_CONTEXT"} -n "$namespace" port-forward "$target" "${port}:${remote}" \
    >"${WORK}/pf-${port}.log" 2>&1 &
  PF_PID=$!
  PIDS+=("$PF_PID")
  for _ in $(seq 1 30); do
    grep -q 'Forwarding from' "${WORK}/pf-${port}.log" 2>/dev/null && break
    kill -0 "$PF_PID" 2>/dev/null || break
    sleep 1
  done
  grep -q 'Forwarding from' "${WORK}/pf-${port}.log" || return 1
  # shellcheck disable=SC2034 # read by the caller
  PF_PORT="$port"
}

# port_forward <namespace> <target> <remote port>: the same, and the script ends if it does not start.
port_forward() {
  try_port_forward "$@" || fail "port-forward to $1/$2 did not start."
}

# running_pods <app>: names of the running pods of a service.
running_pods() {
  kubectl ${KUBE_CONTEXT:+--context "$KUBE_CONTEXT"} -n "$APP_NAMESPACE" get pods -l "app=$1" \
    --field-selector=status.phase=Running -o jsonpath='{.items[*].metadata.name}'
}

# pod_metrics_urls <app> <path>: a port-forward to every running pod of a service, and METRICS_URLS with their
# addresses, separated by commas.
pod_metrics_urls() {
  local app="$1" path="$2" pod
  METRICS_URLS=""
  for pod in $(running_pods "$app"); do
    port_forward "$APP_NAMESPACE" "pod/${pod}" 8080
    METRICS_URLS+="${METRICS_URLS:+,}http://localhost:${PF_PORT}${path}"
  done
  [[ -n "$METRICS_URLS" ]] || fail "No running pod of ${app}."
}

# pod_metrics <app> <path>: like pod_metrics_urls, but with the name of each pod: METRICS_PODS has pod=url, separated by
# commas. A pod can close at any moment, so one without a port-forward has no url and does not end the script.
pod_metrics() {
  local app="$1" path="$2" pod url
  METRICS_PODS=""
  for pod in $(running_pods "$app"); do
    url=""
    try_port_forward "$APP_NAMESPACE" "pod/${pod}" 8080 && url="http://localhost:${PF_PORT}${path}"
    METRICS_PODS+="${METRICS_PODS:+,}${pod}=${url}"
  done
}
