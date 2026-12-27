#!/usr/bin/env bash
# Background port-forwards, sourced by prod-load.sh, pod-recovery.sh and hpa-load.sh.
# Requires WORK (folder of the logs), PIDS (array: the caller stops them on exit) and fail in the caller.
# KUBE_CONTEXT is optional: without it, kubectl uses its current context.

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
