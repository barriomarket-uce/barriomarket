# shellcheck shell=bash
# The RDS instance of the cluster, sourced by purchase-recovery.sh, which restarts it.
# Requires REGION, ACADEMY_CONTEXT, APP_NAMESPACE, kube and fail in the caller.

# rds_of_cluster: sets RDS_INSTANCE, only when everything agrees: the address that the services use is the one of a single
# instance, with the name that Terraform gives it, in the VPC of this cluster, and available.
rds_of_cluster() {
  local host vpc found name network status more expected="${ACADEMY_CONTEXT}-pg"
  host="$(kube -n "$APP_NAMESPACE" get secret db-inventory-service -o 'jsonpath={.data.DB_HOST}' | base64 -d)" || host=""
  [[ "$host" =~ ^[a-z0-9.-]+$ ]] || fail "The address of the database could not be read from the cluster. Nothing was changed."
  vpc="$(aws eks describe-cluster --region "$REGION" --name "$ACADEMY_CONTEXT" \
    --query cluster.resourcesVpcConfig.vpcId --output text | tr -d '\r')" || vpc=""
  [[ "$vpc" == vpc-* ]] || fail "The VPC of the cluster could not be read. Nothing was changed."
  found="$(aws rds describe-db-instances --region "$REGION" --output text \
    --query "DBInstances[?Endpoint.Address=='${host}'].[DBInstanceIdentifier,DBSubnetGroup.VpcId,DBInstanceStatus]" | tr -d '\r')" ||
    fail "The RDS instances could not be read. Nothing was changed."
  read -r name network status more <<<"$(tr '\n\t' '  ' <<<"$found")"
  [[ -n "$name" && -z "$more" ]] || fail "The address that the services use is not the one of a single RDS instance. Nothing was changed."
  [[ "$name" == "$expected" ]] || fail "The services use the RDS instance '${name}', expected '${expected}'. Nothing was changed."
  [[ "$network" == "$vpc" ]] || fail "The RDS instance '${name}' is not in the VPC of the cluster. Nothing was changed."
  [[ "$status" == "available" ]] || fail "The RDS instance '${name}' is '${status}', expected available. Nothing was changed."
  # shellcheck disable=SC2034 # read by the caller
  RDS_INSTANCE="$name"
}
