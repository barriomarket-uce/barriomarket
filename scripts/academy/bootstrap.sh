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
# Usage: bash scripts/academy/bootstrap.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REGION="${AWS_REGION:-us-east-1}"
TF_DIR="${ROOT}/infra/terraform/envs/academy-persistent"
STATE_KEY="academy-persistent/terraform.tfstate"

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

for cmd in aws terraform; do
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

log "Persistent stack ready:"
printf '  ecr_registry     = %s\n' "$(terraform output -raw ecr_registry)"
printf '  artifacts_bucket = %s\n' "$(terraform output -raw artifacts_bucket)"
printf '  tracking_table   = %s\n' "$(terraform output -raw tracking_table)"
