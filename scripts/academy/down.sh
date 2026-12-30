#!/usr/bin/env bash
# Tears down the ephemeral AWS Academy environment created by up.sh.
#   1. If the cluster is reachable: pre-destroy backup (when the pg-backup CronJob exists) and
#      release of the AWS resources Kubernetes created (load balancers, EBS volumes).
#      Every step is skipped when its component (platform, Kong, Kafka, RabbitMQ) is not installed.
#   2. terraform destroy of infra/terraform/envs/academy-ephemeral.
#   3. Orphaned resource check (EKS, load balancers, EBS, NAT, RDS, VPC, ENI, EIP, EC2).
#   4. Closes the cost session and prints the cost report.
# Safe to run more than once and when up.sh failed halfway.
# Exit codes: 0 = clean, 1 = error, 3 = orphaned resources found.
# Usage: bash scripts/academy/down.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS="${ROOT}/scripts/academy"
TF_DIR="${ROOT}/infra/terraform/envs/academy-ephemeral"
REGION="${AWS_REGION:-us-east-1}"
STATE_KEY="academy-ephemeral/terraform.tfstate"
NAME="bm-academy"
CLUSTER="$NAME"
VPC_ID=""

log() { printf '[down] %s\n' "$*"; }
warn() { printf '[down] WARN: %s\n' "$*" >&2; }
fail() {
  printf '[down] ERROR: %s\n' "$*" >&2
  exit 1
}
phase_start() {
  PHASE_NAME="$1"
  PHASE_T0=$SECONDS
  log "=== ${PHASE_NAME} ==="
}
phase_end() { log "--- ${PHASE_NAME} done in $(((SECONDS - PHASE_T0) / 60))m$(((SECONDS - PHASE_T0) % 60))s"; }

TOTAL_T0=$SECONDS

# --- Preconditions --------------------------------------------------------------
for cmd in aws terraform; do
  command -v "$cmd" >/dev/null 2>&1 || fail "'$cmd' is not installed or not on PATH."
done
if ! ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null | tr -d '\r')" || [[ -z "$ACCOUNT_ID" ]]; then
  fail "AWS credentials are missing or expired. Start the Learner Lab, open 'AWS Details' and copy the new credentials into ~/.aws/credentials."
fi
STATE_BUCKET="bm-academy-tfstate-${ACCOUNT_ID}"

# Run from the stack directory so native Windows terraform.exe never receives a POSIX path.
cd "$TF_DIR"
terraform init -input=false -reconfigure \
  -backend-config="bucket=${STATE_BUCKET}" \
  -backend-config="key=${STATE_KEY}" \
  -backend-config="region=${REGION}" \
  -backend-config="use_lockfile=true" >/dev/null

STATE_RESOURCES="$(terraform state list 2>/dev/null | wc -l | tr -d ' ')"
CLUSTER="$(terraform output -raw cluster_name 2>/dev/null || echo "$NAME")"
VPC_ID="$(terraform output -raw vpc_id 2>/dev/null || true)"
if [[ -z "$VPC_ID" || "$VPC_ID" == *"No outputs"* || "$VPC_ID" == *"Warning"* ]]; then
  VPC_ID="$(aws ec2 describe-vpcs --region "$REGION" --filters "Name=tag:Name,Values=${NAME}-vpc" \
    --query 'Vpcs[0].VpcId' --output text 2>/dev/null | tr -d '\r' || true)"
  [[ "$VPC_ID" == "None" ]] && VPC_ID=""
fi
[[ "$CLUSTER" == *"No outputs"* || "$CLUSTER" == *"Warning"* || -z "$CLUSTER" ]] && CLUSTER="$NAME"
log "Terraform state holds ${STATE_RESOURCES} resource(s); cluster=${CLUSTER} vpc=${VPC_ID:-none}"

# --- 1. Kubernetes cleanup ----------------------------------------------------------
phase_start "Kubernetes cleanup"
if aws eks describe-cluster --region "$REGION" --name "$CLUSTER" >/dev/null 2>&1 &&
  command -v kubectl >/dev/null 2>&1 &&
  aws eks update-kubeconfig --region "$REGION" --name "$CLUSTER" --alias "$CLUSTER" >/dev/null 2>&1 &&
  kubectl get namespaces --request-timeout=20s >/dev/null 2>&1; then

  # Pre-destroy backup (REQ-19 / REQ-24 evidence)
  if kubectl -n bm-apps get cronjob pg-backup >/dev/null 2>&1; then
    job="pg-backup-predestroy-$(date +%s)"
    kubectl -n bm-apps create job "$job" --from=cronjob/pg-backup
    kubectl -n bm-apps wait --for=condition=complete "job/${job}" --timeout=300s ||
      warn "Pre-destroy backup not confirmed."
  else
    log "No pg-backup CronJob; pre-destroy backup skipped."
  fi

  # Kong owns the public NLB
  if command -v helm >/dev/null 2>&1 && helm status kong -n bm-edge >/dev/null 2>&1; then
    helm uninstall kong -n bm-edge --wait || warn "helm uninstall kong failed."
  fi
  # Any other LoadBalancer Service would leave an orphaned NLB/ELB behind
  kubectl get svc --all-namespaces \
    -o jsonpath='{range .items[?(@.spec.type=="LoadBalancer")]}{.metadata.namespace}{" "}{.metadata.name}{"\n"}{end}' 2>/dev/null |
    while read -r ns svc; do
      [[ -n "$ns" ]] || continue
      log "Deleting LoadBalancer service ${ns}/${svc}"
      kubectl -n "$ns" delete svc "$svc" --wait=true --timeout=180s || warn "Could not delete ${ns}/${svc}."
    done

  # A volume in use is not deleted: Strapi leaves its own (EBS) before the PVCs go
  if command -v helm >/dev/null 2>&1 && helm status catalog-cms -n bm-apps >/dev/null 2>&1; then
    helm uninstall catalog-cms -n bm-apps --wait --timeout 3m || warn "helm uninstall catalog-cms failed."
  fi

  # Brokers own PVCs (EBS volumes)
  if kubectl get crd kafkas.kafka.strimzi.io >/dev/null 2>&1; then
    kubectl delete kafka,kafkanodepool --all -n bm-messaging --ignore-not-found || true
  fi
  if kubectl get crd rabbitmqclusters.rabbitmq.com >/dev/null 2>&1; then
    kubectl delete rabbitmqcluster --all -n bm-messaging --ignore-not-found || true
  fi
  kubectl delete pvc --all --all-namespaces --wait=true --timeout=300s >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    [[ -z "$(kubectl get pv -o name 2>/dev/null)" ]] && break
    sleep 10
  done
  remaining_pv="$(kubectl get pv -o name 2>/dev/null | wc -l | tr -d ' ')"
  [[ "$remaining_pv" == "0" ]] || warn "${remaining_pv} PersistentVolume(s) still present."
else
  log "Cluster '${CLUSTER}' not reachable or not present; Kubernetes cleanup skipped."
fi
phase_end

# --- 2. terraform destroy -------------------------------------------------------------
phase_start "Terraform destroy"
if [[ "$STATE_RESOURCES" -gt 0 ]]; then
  if ! terraform destroy -input=false -auto-approve; then
    warn "terraform destroy failed; retrying once in 30 s."
    sleep 30
    terraform destroy -input=false -auto-approve || fail "terraform destroy failed twice. Check the AWS console."
  fi
else
  log "Terraform state is empty; nothing to destroy."
fi
rm -f cycle.auto.tfvars
cd "$ROOT"
phase_end

# --- 3. Orphaned resources -------------------------------------------------------------
phase_start "Orphaned resource check"
ORPHANS=0
# Prints one check line; any non-empty result counts as an orphan.
check() {
  local label="$1" result
  result="$(printf '%s' "$2" | tr -d '\r' | tr '\t\n' '  ' | sed -e 's/  */ /g' -e 's/^ //' -e 's/ $//')"
  if [[ -z "$result" || "$result" == "None" ]]; then
    printf '[down]   %-34s none\n' "$label"
  else
    printf '[down]   %-34s %s\n' "$label" "$result"
    ORPHANS=$((ORPHANS + 1))
  fi
}

check "EKS cluster ${CLUSTER}:" "$(aws eks list-clusters --region "$REGION" \
  --query "clusters[?@=='${CLUSTER}']" --output text 2>/dev/null || true)"
check "EC2 instances of the cluster:" "$(aws ec2 describe-instances --region "$REGION" \
  --filters "Name=tag:eks:cluster-name,Values=${CLUSTER}" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text 2>/dev/null || true)"
check "RDS instance ${NAME}-pg:" "$(aws rds describe-db-instances --region "$REGION" \
  --query "DBInstances[?DBInstanceIdentifier=='${NAME}-pg'].DBInstanceStatus" --output text 2>/dev/null || true)"
check "NAT Gateways (project):" "$(aws ec2 describe-nat-gateways --region "$REGION" \
  --filter "Name=tag:Project,Values=barriomarket" "Name=state,Values=pending,available,deleting" \
  --query 'NatGateways[].NatGatewayId' --output text 2>/dev/null || true)"
check "Elastic IPs (project):" "$(aws ec2 describe-addresses --region "$REGION" \
  --filters "Name=tag:Project,Values=barriomarket" \
  --query 'Addresses[].PublicIp' --output text 2>/dev/null || true)"
check "Available EBS volumes (CSI):" "$(aws ec2 describe-volumes --region "$REGION" \
  --filters "Name=tag-key,Values=ebs.csi.aws.com/cluster" "Name=status,Values=available" \
  --query 'Volumes[].VolumeId' --output text 2>/dev/null || true)"
check "Available EBS volumes (cluster):" "$(aws ec2 describe-volumes --region "$REGION" \
  --filters "Name=tag:kubernetes.io/cluster/${CLUSTER},Values=owned" "Name=status,Values=available" \
  --query 'Volumes[].VolumeId' --output text 2>/dev/null || true)"
check "VPC ${NAME}-vpc:" "$(aws ec2 describe-vpcs --region "$REGION" \
  --filters "Name=tag:Name,Values=${NAME}-vpc" --query 'Vpcs[].VpcId' --output text 2>/dev/null || true)"
if [[ -n "$VPC_ID" ]]; then
  check "Load balancers in the VPC:" "$(aws elbv2 describe-load-balancers --region "$REGION" \
    --query "LoadBalancers[?VpcId=='${VPC_ID}'].LoadBalancerName" --output text 2>/dev/null || true)"
  check "Network interfaces in the VPC:" "$(aws ec2 describe-network-interfaces --region "$REGION" \
    --filters "Name=vpc-id,Values=${VPC_ID}" --query 'NetworkInterfaces[].NetworkInterfaceId' \
    --output text 2>/dev/null || true)"
else
  check "Kong load balancers:" "$(aws elbv2 describe-load-balancers --region "$REGION" \
    --query "LoadBalancers[?contains(LoadBalancerName, 'kong')].LoadBalancerName" --output text 2>/dev/null || true)"
fi
phase_end

# --- 4. Cost --------------------------------------------------------------------------------
bash "${SCRIPTS}/cost-meter.sh" stop
bash "${SCRIPTS}/cost-meter.sh" report || true

log "Total time: $(((SECONDS - TOTAL_T0) / 60))m$(((SECONDS - TOTAL_T0) % 60))s"
if [[ "$ORPHANS" -gt 0 ]]; then
  warn "${ORPHANS} check(s) found leftover resources. Review them in the AWS console."
  exit 3
fi
log "[OK] No orphaned resources."
