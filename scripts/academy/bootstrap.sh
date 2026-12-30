#!/usr/bin/env bash
# Bootstraps the persistent AWS Academy stack (run once per Learner Lab account).
#   1. Verifies the Learner Lab credentials.
#   2. Creates the S3 buckets with the AWS CLI if missing:
#        - bm-academy-tfstate-<account>   (Terraform state)
#        - bm-academy-artifacts-<account> (artifacts and backups)
#      The Learner Lab service control policy denies s3:GetBucketObjectLockConfiguration,
#      which the Terraform aws_s3_bucket resource and data source call on every read,
#      so buckets cannot be managed by Terraform. Terraform only manages the
#      artifacts bucket's versioning, public access block and lifecycle rules.
#   3. Initializes infra/terraform/envs/academy-persistent with the S3 backend
#      (native S3 locking via use_lockfile) and applies it.
#   4. Creates the Cognito seed users (idempotent, ADR-014): owner, staff and courier of
#      the demo tenant (La Espiga), the owners of the other two stores, a customer, who
#      belongs to no tenant (BM-57), and one GLOBAL_ADMIN. In a lab bootstrapped before,
#      the customer loses the tenant they had and keeps their password. Random passwords are stored in
#      SSM Parameter Store (SecureString) or, if the lab denies it, in
#      ~/.barriomarket/cognito-<account>.env (lib/seed-credentials.sh). They are never printed.
#      The GLOBAL_ADMIN joins its group only after TOTP is set up with
#      scripts/academy/Register-AdminTotp.ps1.
# Usage: bash scripts/academy/bootstrap.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REGION="${AWS_REGION:-us-east-1}"
TF_DIR="${ROOT}/infra/terraform/envs/academy-persistent"
STATE_KEY="academy-persistent/terraform.tfstate"
# shellcheck source=scripts/academy/lib/seed-credentials.sh
source "${ROOT}/scripts/academy/lib/seed-credentials.sh"

log() { printf '[bootstrap] %s\n' "$*"; }
fail() {
  printf '[bootstrap] ERROR: %s\n' "$*" >&2
  exit 1
}

# Creates a bucket if it does not exist yet (idempotent).
ensure_bucket() {
  local bucket="$1" label="$2"
  if aws s3api head-bucket --bucket "$bucket" --region "$REGION" >/dev/null 2>&1; then
    log "${label} bucket already exists, reusing it."
    return
  fi
  log "Creating ${label} bucket..."
  if [[ "$REGION" == "us-east-1" ]]; then
    # us-east-1 rejects an explicit LocationConstraint
    aws s3api create-bucket --bucket "$bucket" --region "$REGION" >/dev/null
  else
    aws s3api create-bucket --bucket "$bucket" --region "$REGION" \
      --create-bucket-configuration "LocationConstraint=${REGION}" >/dev/null
  fi
  aws s3api wait bucket-exists --bucket "$bucket" --region "$REGION"
}

for cmd in aws terraform openssl node; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done

# --- 1. Credentials ----------------------------------------------------------
log "Checking AWS credentials..."
if ! ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)" || [[ -z "$ACCOUNT_ID" ]]; then
  fail "AWS credentials are missing or expired. Start the Learner Lab, open 'AWS Details' and copy the new credentials into ~/.aws/credentials, then run this script again."
fi
log "Credentials OK (region ${REGION})."

# --- 2. S3 buckets -----------------------------------------------------------
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"
ARTIFACTS_BUCKET="bm-academy-artifacts-${ACCOUNT_ID}"

ensure_bucket "$STATE_BUCKET" "State"
# State bucket hardening is idempotent: versioning (state history) and no public access.
aws s3api put-bucket-versioning --bucket "$STATE_BUCKET" --region "$REGION" \
  --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket "$STATE_BUCKET" --region "$REGION" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
log "State bucket ready (versioning enabled, public access blocked)."

# Artifacts bucket settings are applied by Terraform below.
ensure_bucket "$ARTIFACTS_BUCKET" "Artifacts"

# --- 3. Terraform init + apply ----------------------------------------------
# Run from the stack directory so native Windows terraform.exe never receives a POSIX path.
cd "$TF_DIR"

log "terraform init (S3 backend, use_lockfile=true)..."
terraform init -input=false -reconfigure \
  -backend-config="bucket=${STATE_BUCKET}" \
  -backend-config="key=${STATE_KEY}" \
  -backend-config="region=${REGION}" \
  -backend-config="use_lockfile=true"

log "terraform apply..."
terraform apply -input=false -auto-approve -var="region=${REGION}"

USER_POOL_ID="$(terraform output -raw user_pool_id | tr -d '\r')"
DEMO_TENANT_ID="$(terraform output -raw demo_tenant_id | tr -d '\r')"

log "Persistent stack ready:"
printf '  ecr_registry     = %s\n' "$(terraform output -raw ecr_registry)"
printf '  artifacts_bucket = %s\n' "$(terraform output -raw artifacts_bucket)"
printf '  tracking_table   = %s\n' "$(terraform output -raw tracking_table)"
printf '  user_pool_id     = %s\n' "$USER_POOL_ID"
printf '  managed_login    = %s\n' "$(terraform output -raw managed_login_domain)"
cd "$ROOT"

# --- 4. Cognito seed users -----------------------------------------------------
declare -A SEED_GROUP=(
  [demo-owner]=TENANT_OWNER
  [demo-staff]=TENANT_STAFF
  [demo-customer]=CUSTOMER
  [demo-courier]=COURIER
  [demo-owner-vecino]=TENANT_OWNER
  [demo-owner-cuchara]=TENANT_OWNER
  [bm-global-admin]=GLOBAL_ADMIN
)
ADMIN_USER="bm-global-admin"

# Tenant of a store: its id in the seed of the catalogue.
store_tenant() {
  node -e '
    const stores = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const id = stores.find((store) => store.slug === process.argv[1])?.tenantId;
    if (!id) throw new Error("no tenantId for " + process.argv[1]);
    process.stdout.write(id);
  ' "$1" <"${ROOT}/apps/catalog-cms/src/seed/stores.json"
}
VECINO_TENANT_ID="$(store_tenant el-vecino)" || fail "El Vecino has no tenantId in the seed of the catalogue."
CUCHARA_TENANT_ID="$(store_tenant la-cuchara)" || fail "La Cuchara has no tenantId in the seed of the catalogue."

# A user that is not here has no tenant: customers and the administrator.
declare -A SEED_TENANT=(
  [demo-owner]="$DEMO_TENANT_ID"
  [demo-staff]="$DEMO_TENANT_ID"
  [demo-courier]="$DEMO_TENANT_ID"
  [demo-owner-vecino]="$VECINO_TENANT_ID"
  [demo-owner-cuchara]="$CUCHARA_TENANT_ID"
)

SEED_BACKEND="$(seed_store_backend)"
if [[ "$SEED_BACKEND" == "ssm" ]]; then
  log "Seed passwords stored in SSM Parameter Store (${SEED_PARAM_PREFIX}/<user>/password)."
else
  log "SSM Parameter Store is not available in this session; seed passwords stored in $(seed_file)."
fi

cognito() { aws cognito-idp --region "$REGION" "$@"; }

user_exists() {
  cognito admin-get-user --user-pool-id "$USER_POOL_ID" --username "$1" >/dev/null 2>&1
}

# Prints the tenant of a user; empty when they have none.
user_tenant() {
  cognito admin-get-user --user-pool-id "$USER_POOL_ID" --username "$1" \
    --query "UserAttributes[?Name=='custom:tenant_id'].Value" --output text | tr -d '\r'
}

user_in_group() {
  cognito admin-list-groups-for-user --user-pool-id "$USER_POOL_ID" --username "$1" \
    --query "length(Groups[?GroupName=='$2'])" --output text | tr -d '\r' | grep -qx 1
}

admin_has_totp() {
  cognito admin-get-user --user-pool-id "$USER_POOL_ID" --username "$ADMIN_USER" \
    --query 'UserMFASettingList' --output text 2>/dev/null | tr -d '\r' | grep -q SOFTWARE_TOKEN_MFA
}

for user in "${SEED_USERS[@]}"; do
  group="${SEED_GROUP[$user]}"
  attributes=("Name=email,Value=${user}@example.com" "Name=email_verified,Value=true")
  tenant="${SEED_TENANT[$user]:-}"
  [[ -z "$tenant" ]] || attributes+=("Name=custom:tenant_id,Value=${tenant}")

  if user_exists "$user"; then
    cognito admin-update-user-attributes --user-pool-id "$USER_POOL_ID" --username "$user" \
      --user-attributes "${attributes[@]}" >/dev/null
    if [[ -z "$tenant" ]]; then
      # An update does not remove what it leaves out
      old_tenant="$(user_tenant "$user")"
      if [[ -n "$old_tenant" ]]; then
        cognito admin-delete-user-attributes --user-pool-id "$USER_POOL_ID" --username "$user" \
          --user-attribute-names custom:tenant_id >/dev/null
        log "Removed the tenant of ${user}."
      fi
    fi
  else
    cognito admin-create-user --user-pool-id "$USER_POOL_ID" --username "$user" \
      --user-attributes "${attributes[@]}" --message-action SUPPRESS >/dev/null
    log "Created seed user ${user}."
  fi

  # A new password only when none is stored yet (new user, new lab account or lost file).
  if [[ -z "$(seed_store_get "$user")" ]]; then
    password="$(seed_new_password)"
    cognito admin-set-user-password --user-pool-id "$USER_POOL_ID" --username "$user" \
      --password "$password" --permanent >/dev/null
    seed_store_put "$SEED_BACKEND" "$user" "$password"
    unset password
    log "Password of ${user} set and stored."
  fi

  if [[ "$user" == "$ADMIN_USER" ]]; then
    # TOTP first, group second: until then the account is an ordinary user without privileges.
    if admin_has_totp; then
      user_in_group "$user" "$group" ||
        cognito admin-add-user-to-group --user-pool-id "$USER_POOL_ID" --username "$user" --group-name "$group"
      log "${user}: TOTP configured, member of ${group}."
    else
      log "${user}: TOTP not configured yet. It joins ${group} after running, in PowerShell:"
      log "  powershell -ExecutionPolicy Bypass -File scripts/academy/Register-AdminTotp.ps1"
    fi
  elif ! user_in_group "$user" "$group"; then
    cognito admin-add-user-to-group --user-pool-id "$USER_POOL_ID" --username "$user" --group-name "$group"
  fi
done
log "Seed users ready (demo tenant ${DEMO_TENANT_ID}): ${SEED_USERS[*]}."
