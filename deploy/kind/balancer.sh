#!/usr/bin/env bash
# Starts an HAProxy in place of the NLB, in front of the nodes of the local cluster: TCP, with the health check that
# the NLB uses. The Service of Kong must be a LoadBalancer already. Run by up.sh --profile full and by
# scripts/academy/gateway-balancer.sh --target kind.
# Usage: bash deploy/kind/balancer.sh
set -euo pipefail

# shellcheck source=deploy/kind/env.sh
source "$(cd "$(dirname "$0")" && pwd)/env.sh"
kong_port() { kubectl --kubeconfig "$KIND_KUBECONFIG" --context "$KIND_CONTEXT" -n bm-edge get svc kong-kong-proxy -o "jsonpath=$1"; }

network="$(docker inspect "${KIND_CLUSTER}-worker" --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}')"
proxy_port="$(kong_port '{.spec.ports[?(@.port==80)].nodePort}')"
health_port="$(kong_port '{.spec.healthCheckNodePort}')"
if [[ -z "$proxy_port" || -z "$health_port" ]]; then
  printf '[kind] ERROR: Kong is not behind a LoadBalancer Service.\n' >&2
  exit 1
fi
# As the target groups of the NLB: HTTP to the health port every 10 s, 2 answers to change the state
{
  printf 'defaults\n  mode tcp\n  timeout connect 5s\n  timeout client 350s\n  timeout server 350s\n'
  printf 'listen kong\n  bind :8080\n  option httpchk GET /healthz\n  default-server inter 10s fall 2 rise 2\n'
  for node in $("$(kind_command)" get nodes --name "$KIND_CLUSTER" | grep worker | sort); do
    printf '  server %s %s:%s check port %s\n' "$node" "$node" "$proxy_port" "$health_port"
  done
} >"${KIND_HOME}/haproxy.cfg"
config="${KIND_HOME}/haproxy.cfg"
command -v cygpath >/dev/null 2>&1 && config="$(cygpath -m "$config")"
docker rm -f "$KIND_BALANCER" >/dev/null 2>&1 || true
MSYS_NO_PATHCONV=1 docker run -d --name "$KIND_BALANCER" --network "$network" -p "${KIND_BALANCER_PORT}:8080" \
  -v "${config}:/usr/local/etc/haproxy/haproxy.cfg:ro" haproxy:3.4-alpine >/dev/null
printf '[kind] Balancer on http://localhost:%s.\n' "$KIND_BALANCER_PORT"
