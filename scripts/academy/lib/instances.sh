# shellcheck shell=bash
# The lab ends the EC2 instances above its limit, also the nodes of the cluster (ADR-013), so up.sh counts them first.
# Requires REGION, NODE_MAX, LAB_INSTANCES, log and fail in the caller.

# count_instances [filter]...: the ones that are running or starting.
count_instances() {
  local count
  count="$(aws ec2 describe-instances --region "$REGION" --filters "Name=instance-state-name,Values=pending,running" "$@" \
    --query 'length(Reservations[].Instances[])' --output text | tr -d '\r')" && [[ "$count" =~ ^[0-9]+$ ]] ||
    fail "The EC2 instances could not be counted. Nothing was created."
  printf '%s' "$count"
}

# check_instances: fails when the instances outside this cluster and its largest node group do not fit together. The
# nodes of a cluster that is already up are part of NODE_MAX, so up.sh can run again. When the cluster does not exist,
# an instance with its tag is left from another cycle, and it counts.
check_instances() {
  local cluster="bm-academy" clusters others own=0 # the name is the one of Terraform
  clusters="$(aws eks list-clusters --region "$REGION" --query 'clusters[]' --output text | tr -d '\r')" ||
    fail "The EKS clusters could not be listed. Nothing was created."
  others="$(count_instances)"
  if grep -qxF -- "$cluster" <<<"${clusters//[[:space:]]/$'\n'}"; then
    own="$(count_instances "Name=tag:eks:cluster-name,Values=${cluster}")"
  fi
  others=$((others - own))
  ((others + NODE_MAX <= LAB_INSTANCES)) ||
    fail "The lab allows ${LAB_INSTANCES} EC2 instances at once: ${others} are running outside this cluster, which can have ${NODE_MAX} nodes. Stop the others first. Nothing was created."
  log "EC2 instances: ${others} outside this cluster, which can have ${NODE_MAX} nodes. The lab allows ${LAB_INSTANCES}."
}
