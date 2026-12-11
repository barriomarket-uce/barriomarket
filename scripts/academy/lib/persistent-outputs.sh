#!/usr/bin/env bash
# Outputs of the persistent Terraform stack (bootstrap.sh), read from its S3 state: the Cognito
# pool, its app clients and the demo tenant. Sourced by up.sh, prod-load.sh and zap-scan.sh, so
# they all read the identity settings from one place.
# Requires ROOT, REGION and STATE_BUCKET in the caller. Terraform runs from the stack directory
# (in a subshell), so native Windows terraform.exe never receives a POSIX path.

PERSISTENT_TF_DIR="${ROOT}/infra/terraform/envs/academy-persistent"
PERSISTENT_STATE_KEY="academy-persistent/terraform.tfstate"

# Initialises the backend of the persistent stack (idempotent, no output).
persistent_init() {
  (cd "$PERSISTENT_TF_DIR" && terraform init -input=false -reconfigure \
    -backend-config="bucket=${STATE_BUCKET}" \
    -backend-config="key=${PERSISTENT_STATE_KEY}" \
    -backend-config="region=${REGION}" \
    -backend-config="use_lockfile=true" >/dev/null)
}

# Prints one output of the persistent stack (empty when it does not exist).
persistent_output() {
  (cd "$PERSISTENT_TF_DIR" && terraform output -raw "$1" 2>/dev/null | tr -d '\r') || true
}
