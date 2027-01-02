#!/usr/bin/env bash
# OWASP ZAP API scan of the public gateway (REQ-05, BM-35): the OpenAPI of the seven services with an
# API behind Kong (order-command-service, order-query-service, auth-tenant-service,
# tracking-service, catalog-service, inventory-service and payment-service), scanned with the official ZAP
# image pinned by version and digest.
#   - Left out: the WebSocket of tracking-service (/ws/v1/tracking). OpenAPI does not describe it and
#     zap-api-scan.py does not test the messages of a WebSocket. The report says so.
#   - Target: the NLB with --profile full, a kubectl port-forward to Kong with --profile
#     integration. From the container, a local port-forward is reached as host.docker.internal.
#   - Authentication: an access token of a seed user (demo-owner by default, --user) from Cognito,
#     sent as Authorization: Bearer through ZAP_AUTH_HEADER_VALUE. It only travels in the
#     environment of the container and is never printed.
#   - Order: the three services with orders are scanned with the id of a DELIVERED order of the store
#     (infra/zap/delivered-order.mjs). That status is final, so their commands answer 409. The scan does
#     not start without one, and fails if the order changed. auth-tenant-service gets no tenant id: with
#     a real one, ZAP could create users in Cognito.
#   - Catalog: catalog-service is scanned with a store, a product and a photo of the demonstration data.
#   - Stock: inventory-service is scanned with a SKU that no store sells, so the scan never changes the stock of
#     a real product. It leaves that row, and the ones of the values that ZAP tries, in the store of the user.
#     The route that a customer reads (availability) is scanned apart, as demo-customer and with a real store: a
#     merchant only gets 403. Before the scan it has to answer 200 (infra/zap/store-stock.mjs).
#   - Payments: payment-service is scanned as demo-customer (another seed user would only get 403) with an order
#     that the script creates and cancels without paying: every payment answers 409 and nothing is charged. It is
#     tried first with the card that is declined, and without that 409 nothing is scanned (infra/zap/unpayable-order.mjs).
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
# Pays and reads what is left in a store, so it is the one of those scans
CUSTOMER_USER="demo-customer"
APIS="order-command-service,order-query-service,auth-tenant-service,tracking-service,catalog-service,inventory-service,payment-service"
# The ones that get the id of a delivered order
ORDER_APIS="order-command-service,order-query-service,tracking-service"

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
      sed -n '2,30p' "$0"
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
  GATEWAY="$TARGET"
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
  GATEWAY="http://localhost:${port}"
fi
TARGET_HOST="${TARGET#http://}"
TARGET_HOST="${TARGET_HOST%%:*}"

# --- Token (never printed) ------------------------------------------------------------------
persistent_init
CLIENT_ID="$(persistent_output bm_api_client_id)"
[[ -n "$CLIENT_ID" ]] || fail "Output bm_api_client_id of the persistent stack not found."
# token_of <seed user>: prints its access token
token_of() {
  local user="$1" password
  password="$(seed_store_get "$user")"
  [[ -n "$password" ]] || fail "Password of ${user} not found."
  # shellcheck disable=SC2016 # JavaScript template literals, expanded by node
  COGNITO_REGION="$REGION" COGNITO_CLIENT_ID="$CLIENT_ID" SEED_USER="$user" SEED_PASSWORD="$password" node -e '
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
}
IFS=',' read -r -a SELECTED <<<"$APIS"
CUSTOMER_TOKEN=""
[[ ! ",${APIS}," =~ ,(payment|inventory)-service, ]] || CUSTOMER_TOKEN="Bearer $(token_of "$CUSTOMER_USER")"
ZAP_AUTH_HEADER_VALUE="Bearer $(token_of "$SEED_USER")"
export ZAP_AUTH_HEADER_VALUE ZAP_AUTH_HEADER=Authorization ZAP_AUTH_HEADER_SITE="$TARGET_HOST"
log "Target ${TARGET} as ${SEED_USER}; reports in ${WORK}"

# --- Delivered order ------------------------------------------------------------------------
uses_order() { [[ ",${ORDER_APIS}," == *",$1,"* ]]; }
ORDER_ID=""
ORDER_VERSION=""
for api in "${SELECTED[@]}"; do
  uses_order "$api" || continue
  status=0
  order="$(node "${ROOT}/infra/zap/delivered-order.mjs" find "$GATEWAY")" || status=$?
  [[ "$status" -ne 3 ]] ||
    fail "The store has no DELIVERED order, and nothing was scanned. Run first: bash scripts/academy/tracking-latency.sh --profile ${PROFILE}"
  [[ "$status" -eq 0 ]] || fail "Could not look for a DELIVERED order; nothing was scanned."
  read -r ORDER_ID ORDER_VERSION <<<"$order"
  log "Order ${ORDER_ID}: DELIVERED, version ${ORDER_VERSION}"
  break
done

# The customer creates it, so it belongs to them
CANCELLED_ORDER_ID=""
if [[ ",${APIS}," == *",payment-service,"* ]]; then
  CANCELLED_ORDER_ID="$(ZAP_AUTH_HEADER_VALUE="$CUSTOMER_TOKEN" node "${ROOT}/infra/zap/unpayable-order.mjs" "$GATEWAY")" ||
    fail "There is no order that cannot be paid, to scan payment-service; nothing was scanned."
  log "Order ${CANCELLED_ORDER_ID} of ${CUSTOMER_USER}: cancelled without paying, a payment answers 409"
fi

# The stock that a customer reads: another scan of inventory-service, with its own report
CUSTOMER_STOCK="inventory-service-customer"
if [[ ",${APIS}," == *",inventory-service,"* ]]; then
  STORE_ID="$(ZAP_AUTH_HEADER_VALUE="$CUSTOMER_TOKEN" node "${ROOT}/infra/zap/store-stock.mjs" "$GATEWAY")" ||
    fail "${CUSTOMER_USER} cannot read the stock of a store; nothing was scanned."
  SELECTED+=("$CUSTOMER_STOCK")
  log "Store ${STORE_ID}: ${CUSTOMER_USER} can read its stock"
fi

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
scan_error=""
for api in "${SELECTED[@]}"; do
  service="${api%-customer}"
  spec="${ROOT}/apps/${service}/openapi.yaml"
  [[ -f "$spec" ]] || fail "OpenAPI not found: apps/${service}/openapi.yaml"
  # The copy points at the target and, for the services with orders, names the delivered one
  copy_args=("$spec" "${WORK}/${api}.yaml" "$TARGET")
  if uses_order "$api"; then copy_args+=("orderId=${ORDER_ID}"); fi
  if [[ "$api" == "catalog-service" ]]; then
    photo="$(node "${ROOT}/infra/zap/catalog-photo.mjs" "$GATEWAY" SKU-PAN-YUCA)" || fail "Could not read a photo of the catalog."
    copy_args+=("file=${photo}")
  fi
  if [[ "$api" == "inventory-service" ]]; then copy_args+=("sku=SKU-ZAP"); fi
  token="$ZAP_AUTH_HEADER_VALUE"
  if [[ "$api" == "$CUSTOMER_STOCK" ]]; then
    token="$CUSTOMER_TOKEN"
    copy_args+=("only=api/v1/inventory/stores/{storeId}/availability" "storeId=${STORE_ID}")
  fi
  if [[ "$api" == "payment-service" ]]; then
    token="$CUSTOMER_TOKEN"
    copy_args+=("orderId=${CANCELLED_ORDER_ID}" "body.orderId=${CANCELLED_ORDER_ID}")
  fi
  node "${ROOT}/infra/zap/openapi-copy.mjs" "${copy_args[@]}"
  log "Scanning ${api} ..."
  status=0
  # -I: warnings do not change the exit code (zap-report.mjs decides); 2 threads per host stay
  # below the 100 requests/s per IP of bm-rate-limit.
  ZAP_AUTH_HEADER_VALUE="$token" MSYS_NO_PATHCONV=1 docker run --rm -v "${mount_dir}:/zap/wrk:rw" \
    "${add_host[@]}" \
    -e ZAP_AUTH_HEADER_VALUE -e ZAP_AUTH_HEADER -e ZAP_AUTH_HEADER_SITE \
    "$ZAP_IMAGE" zap-api-scan.py -t "/zap/wrk/${api}.yaml" -f openapi -c rules.tsv -I -s \
    -r "${api}.html" -J "${api}.json" -z "-config scanner.threadPerHost=2" >"${WORK}/${api}.log" 2>&1 || status=$?
  tail -n 4 "${WORK}/${api}.log"
  # 0 = pass, 2 = warnings (both fine here); 1 = FAIL rules, 3 = ZAP error
  if [[ "$status" -ne 0 && "$status" -ne 2 ]]; then
    scan_error="ZAP exited with ${status} for ${api} (see ${WORK}/${api}.log)."
    break
  fi
  if [[ ! -f "${WORK}/${api}.json" ]]; then
    scan_error="ZAP wrote no JSON report for ${api}."
    break
  fi
  reports+=("${WORK}/${api}.json")
done

# Also after a scan that failed. A change takes less than a second to reach the read model.
if [[ -n "$ORDER_ID" ]]; then
  sleep 3
  node "${ROOT}/infra/zap/delivered-order.mjs" check "$GATEWAY" "$ORDER_ID" "$ORDER_VERSION" ||
    fail "The order of the scan is not as it was, or could not be read. ${scan_error}"
  log "Order ${ORDER_ID}: still DELIVERED, version ${ORDER_VERSION}"
fi
[[ -z "$scan_error" ]] || fail "$scan_error"

node "${SCRIPTS}/zap-report.mjs" "$RULES" "${reports[@]}"
[[ ",${APIS}," != *",tracking-service,"* ]] ||
  log "Not scanned: the WebSocket of tracking-service (/ws/v1/tracking), which is not in its OpenAPI."
log "[OK] No High alerts without justification. Reports: ${WORK}"
