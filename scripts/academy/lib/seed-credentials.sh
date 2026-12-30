#!/usr/bin/env bash
# Storage of the Cognito seed user passwords (sourced by bootstrap.sh and up.sh).
#   - SSM Parameter Store, SecureString /barriomarket/cognito/<user>/password, when the
#     Learner Lab session allows ssm:PutParameter/GetParameter;
#   - otherwise a local file outside the repository: ~/.barriomarket/cognito-<account>.env
#     (mode 600, one USER=PASSWORD line per user).
# Passwords are never printed: callers capture them into variables.
# Requires ACCOUNT_ID and REGION in the caller.

# shellcheck disable=SC2034 # used by the scripts that source this file
SEED_USERS=(demo-owner demo-staff demo-customer demo-courier demo-owner-vecino demo-owner-cuchara bm-global-admin)
SEED_PARAM_PREFIX="/barriomarket/cognito"
SEED_FILE_DIR="${HOME}/.barriomarket"

# Git Bash rewrites arguments that start with "/" before calling the native aws.exe;
# parameter names must reach AWS unchanged.
_seed_aws() { MSYS2_ARG_CONV_EXCL='*' aws "$@"; }

seed_file() { printf '%s/cognito-%s.env' "$SEED_FILE_DIR" "$ACCOUNT_ID"; }

seed_param() { printf '%s/%s/password' "$SEED_PARAM_PREFIX" "$1"; }

# Prints "ssm" when Parameter Store is usable in this session, "file" otherwise.
seed_store_backend() {
  local probe="${SEED_PARAM_PREFIX}/probe"
  if _seed_aws ssm put-parameter --region "$REGION" --name "$probe" --type SecureString \
    --value "probe" --overwrite >/dev/null 2>&1 &&
    _seed_aws ssm get-parameter --region "$REGION" --name "$probe" --with-decryption >/dev/null 2>&1; then
    _seed_aws ssm delete-parameter --region "$REGION" --name "$probe" >/dev/null 2>&1 || true
    printf 'ssm'
  else
    printf 'file'
  fi
}

# seed_store_put <backend> <user> <password>
seed_store_put() {
  local backend="$1" user="$2" password="$3" file tmp
  if [[ "$backend" == "ssm" ]]; then
    _seed_aws ssm put-parameter --region "$REGION" --name "$(seed_param "$user")" \
      --type SecureString --value "$password" --overwrite >/dev/null
    return
  fi
  file="$(seed_file)"
  mkdir -p "$SEED_FILE_DIR"
  chmod 700 "$SEED_FILE_DIR" 2>/dev/null || true
  touch "$file"
  chmod 600 "$file" 2>/dev/null || true
  tmp="${file}.tmp"
  grep -v "^${user}=" "$file" >"$tmp" || true
  printf '%s=%s\n' "$user" "$password" >>"$tmp"
  mv "$tmp" "$file"
  chmod 600 "$file" 2>/dev/null || true
}

# seed_store_get <user>: prints the password (SSM first, then the local file); empty if unknown.
seed_store_get() {
  local user="$1" value file
  value="$(_seed_aws ssm get-parameter --region "$REGION" --name "$(seed_param "$user")" \
    --with-decryption --query Parameter.Value --output text 2>/dev/null | tr -d '\r' || true)"
  if [[ -n "$value" && "$value" != "None" ]]; then
    printf '%s' "$value"
    return 0
  fi
  file="$(seed_file)"
  [[ -f "$file" ]] && sed -n "s/^${user}=//p" "$file" | tail -1 | tr -d '\r'
  return 0
}

# Random password that satisfies the pool policy (12+ chars, upper, lower, digit, symbol).
seed_new_password() {
  printf 'Bm%s-9x' "$(openssl rand -hex 12)"
}
