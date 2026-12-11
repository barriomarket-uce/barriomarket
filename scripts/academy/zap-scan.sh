#!/usr/bin/env bash
# OWASP ZAP API scan of the public gateway (REQ-05, BM-35): the OpenAPI of the three Java services
# behind Kong (order-command-service, order-query-service, auth-tenant-service), scanned with the
# official ZAP image pinned by version and digest.
#   - Target: the NLB with --profile full, a kubectl port-forward to Kong with --profile
#     integration. From the container, a local port-forward is reached as host.docker.internal.
#   - Authentication: an access token of a seed user (demo-owner by default, --user) from Cognito,
#     sent as Authorization: Bearer through ZAP_AUTH_HEADER_VALUE. It only travels in the
#     environment of the container and is never printed.
#   - Rules: infra/zap/rules.tsv (a false positive is IGNOREd there with its justification).
#   - Result: HTML and JSON reports per API in ~/.bm-academy/zap/<timestamp>/ (outside the
#     repository); zap-report.mjs fails if any High alert lacks a justified IGNORE.
# Usage: bash scripts/academy/zap-scan.sh [--profile integration|full] [--user <seed user>]
#                                         [--apis "order-command-service,..."]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
REGION="${AWS_REGION:-us-east-1}"
ZAP_IMAGE="ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"
RULES="${ROOT}/infra/zap/rules.tsv"

PROFILE="integration"
SEED_USER="demo-owner"
APIS="order-command-service,order-query-service,auth-tenant-service"

log() { printf '[zap] %s\n' "$*"; }
fail() {
  printf '[zap] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      PROFILE="${2:-}"
      shift 2
      ;;
    --user)
      SEED_USER="${2:-}"
      shift 2
      ;;
    --apis)
      APIS="${2:-}"
      shift 2
      ;;
    -h | --help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$PROFILE" == "integration" || "$PROFILE" == "full" ]] || fail "Invalid profile '${PROFILE}'."

for cmd in aws terraform kubectl docker node; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" ||
  fail "AWS credentials are missing or expired."
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
# shellcheck source=scripts/academy/lib/seed-credentials.sh
source "${SCRIPTS}/lib/seed-credentials.sh"
# shellcheck source=scripts/academy/lib/persistent-outputs.sh
source "${SCRIPTS}/lib/persistent-outputs.sh"

WORK="${HOME}/.bm-academy/zap/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$WORK"
PF_PID=""
cleanup() { [[ -z "$PF_PID" ]] || kill "$PF_PID" 2>/dev/null || true; }
trap cleanup EXIT

# --- Target ------------------------------------------------------------------------------
if [[ "$PROFILE" == "full" ]]; then
  lb="$(kubectl -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
  [[ -n "$lb" ]] || fail "The Kong proxy has no load balancer hostname."
  TARGET="http://${lb}"
else
  port=18180
  kubectl -n bm-edge port-forward svc/kong-kong-proxy "${port}:80" >"${WORK}/port-forward.log" 2>&1 &
  PF_PID=$!
  for _ in $(seq 1 30); do
    grep -q 'Forwarding from' "${WORK}/port-forward.log" 2>/dev/null && break
    sleep 1
  done
  grep -q 'Forwarding from' "${WORK}/port-forward.log" || fail "port-forward to Kong did not start."
  # Docker Desktop forwards host.docker.internal to the host, where the port-forward listens.
  TARGET="http://host.docker.internal:${port}"
fi
TARGET_HOST="${TARGET#http://}"
TARGET_HOST="${TARGET_HOST%%:*}"

# --- Token (never printed) ------------------------------------------------------------------
persistent_init
CLIENT_ID="$(persistent_output bm_api_client_id)"
[[ -n "$CLIENT_ID" ]] || fail "Output bm_api_client_id of the persistent stack not found."
SEED_PASSWORD="$(seed_store_get "$SEED_USER")"
[[ -n "$SEED_PASSWORD" ]] || fail "Password of ${SEED_USER} not found."
# shellcheck disable=SC2016 # JavaScript template literals, expanded by node
ZAP_AUTH_HEADER_VALUE="Bearer $(
  COGNITO_REGION="$REGION" COGNITO_CLIENT_ID="$CLIENT_ID" SEED_USER="$SEED_USER" SEED_PASSWORD="$SEED_PASSWORD" node -e '
    const { COGNITO_REGION: region, COGNITO_CLIENT_ID: clientId, SEED_USER: user, SEED_PASSWORD: password } = process.env;
    fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth" },
      body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: clientId, AuthParameters: { USERNAME: user, PASSWORD: password } }),
    }).then(async (r) => {
      const token = r.ok ? (await r.json()).AuthenticationResult?.AccessToken : undefined;
      if (!token) { console.error(`InitiateAuth for ${user} returned ${r.status}`); process.exit(1); }
      process.stdout.write(token);
    });'
)"
unset SEED_PASSWORD
export ZAP_AUTH_HEADER_VALUE ZAP_AUTH_HEADER=Authorization ZAP_AUTH_HEADER_SITE="$TARGET_HOST"
log "Target ${TARGET} as ${SEED_USER}; reports in ${WORK}"

# --- Scan ------------------------------------------------------------------------------------
cp "$RULES" "${WORK}/rules.tsv"
# Docker Desktop on Windows needs a Windows path for the bind mount (Git Bash would rewrite it).
mount_dir="$WORK"
command -v cygpath >/dev/null 2>&1 && mount_dir="$(cygpath -w "$WORK")"
reports=()
# Docker Desktop resolves host.docker.internal by itself; a Linux engine needs the host gateway.
add_host=()
docker info --format '{{.OperatingSystem}}' 2>/dev/null | grep -q 'Docker Desktop' ||
  add_host=(--add-host host.docker.internal:host-gateway)
IFS=',' read -r -a SELECTED <<<"$APIS"
for api in "${SELECTED[@]}"; do
  spec="${ROOT}/apps/${api}/openapi.yaml"
  [[ -f "$spec" ]] || fail "OpenAPI not found: apps/${api}/openapi.yaml"
  # The specs declare the relative server "/" (behind Kong): the copy points it at the target.
  # shellcheck disable=SC2016 # JavaScript template literal and regex, expanded by node
  node -e '
    const fs = require("fs");
    const [src, dst, target] = process.argv.slice(1);
    const text = fs.readFileSync(src, "utf8");
    const out = text.replace(/^(servers:\n- description: [^\n]*\n  url: )\/$/m, `$1${target}/`);
    if (out === text) { console.error(`no relative server url in ${src}`); process.exit(1); }
    fs.writeFileSync(dst, out);' "$spec" "${WORK}/${api}.yaml" "$TARGET"
  log "Scanning ${api} ..."
  status=0
  # -I: warnings do not change the exit code (zap-report.mjs decides); 2 threads per host stay
  # below the 100 requests/s per IP of bm-rate-limit.
  MSYS_NO_PATHCONV=1 docker run --rm -v "${mount_dir}:/zap/wrk:rw" \
    "${add_host[@]}" \
    -e ZAP_AUTH_HEADER_VALUE -e ZAP_AUTH_HEADER -e ZAP_AUTH_HEADER_SITE \
    "$ZAP_IMAGE" zap-api-scan.py -t "/zap/wrk/${api}.yaml" -f openapi -c rules.tsv -I -s \
    -r "${api}.html" -J "${api}.json" -z "-config scanner.threadPerHost=2" >"${WORK}/${api}.log" 2>&1 || status=$?
  tail -n 4 "${WORK}/${api}.log"
  # 0 = pass, 2 = warnings (both fine here); 1 = FAIL rules, 3 = ZAP error
  [[ "$status" -eq 0 || "$status" -eq 2 ]] || fail "ZAP exited with ${status} for ${api} (see ${WORK}/${api}.log)."
  [[ -f "${WORK}/${api}.json" ]] || fail "ZAP wrote no JSON report for ${api}."
  reports+=("${WORK}/${api}.json")
done

node "${SCRIPTS}/zap-report.mjs" "$RULES" "${reports[@]}"
log "[OK] No High alerts without justification. Reports: ${WORK}"
