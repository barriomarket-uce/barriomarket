# shellcheck shell=bash
# Kubernetes Secrets, sourced by up.sh, deploy-platform.sh and database.sh.

# secret_value <namespace> <name> <key>: empty when the Secret or the key does not exist. Any other failure is an
# error: a caller that took it for a missing Secret would create a new password, and the running pods would keep the old.
secret_value() {
  local encoded
  encoded="$(kubectl -n "$1" get secret "$2" --ignore-not-found -o "jsonpath={.data.$3}")" || {
    printf 'ERROR: the Secret %s/%s could not be read. Nothing was changed in it; run the script again.\n' "$1" "$2" >&2
    return 1
  }
  [[ -z "$encoded" ]] || printf '%s' "$encoded" | base64 -d
}

# apply_secret <namespace> <name> <--from-literal=key=value>...: creates or updates it.
apply_secret() {
  local namespace="$1" name="$2"
  shift 2
  kubectl -n "$namespace" create secret generic "$name" "$@" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
}
