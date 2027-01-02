# shellcheck shell=bash
# The nodes of the cluster, for up.sh. In the QA cycle of 2027-01-02 the lab stopped the three new instances, and a
# `kubectl wait --all` kept waiting for a node that AWS had already replaced (BM-68).
# Requires REGION, CLUSTER, NODES, UP_STARTED (UTC, like 2027-01-02T08:43:19), log, warn and fail in the caller.

NODES_TIMEOUT=1200 # seconds for everything in wait_nodes, the report included
NODE_READ_SECONDS=15
NODE_REPORT_SECONDS=10

# node_read <seconds> <command>...: ends the command after that time, or at the deadline of wait_nodes if it is sooner.
node_read() {
  local seconds="$1" left=$((NODES_DEADLINE - SECONDS))
  shift
  ((left >= seconds)) || seconds=$((left > 0 ? left : 1))
  timeout -k 2 "$seconds" "$@" </dev/null
}

# wait_nodes: returns when at least NODES nodes are Ready on a running instance. It reads them again in every round, so a
# node that AWS replaced neither counts nor blocks. Kubernetes still shows a stopped node as Ready for a while: that is
# why the instance counts too.
wait_nodes() {
  local nodes instances name provider ready id state launched good last="" detail="" failing="" final="" lost
  local -A states seen_nodes=() seen_running=() told=() now
  NODES_DEADLINE=$((SECONDS + NODES_TIMEOUT))
  NODE_REPORT=""
  while ((SECONDS < NODES_DEADLINE)); do
    lost=""
    if nodes="$(node_read "$NODE_READ_SECONDS" kubectl get nodes -o jsonpath='{range .items[*]}{.metadata.name}{"|"}{.spec.providerID}{"|"}{.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' 2>/dev/null | tr -d '\r')" &&
      instances="$(node_read "$NODE_READ_SECONDS" aws ec2 describe-instances --region "$REGION" --filters "Name=tag:eks:cluster-name,Values=${CLUSTER}" \
        --query 'Reservations[].Instances[].[InstanceId,State.Name,LaunchTime]' --output text 2>/dev/null | tr -d '\r')"; then
      failing=""
      states=() now=() good=0 detail=""
      while read -r id state launched; do
        [[ "$id" == i-* ]] || continue
        states[$id]="$state"
        if [[ "$state" == running || "$state" == pending ]]; then
          seen_running[$id]=1
        # The instances of an earlier cycle can still be listed as terminated
        elif [[ -z "${told[$id]:-}" && (-n "${seen_running[$id]:-}" || ! "${launched:0:19}" < "$UP_STARTED") ]]; then
          told[$id]=1
          lost=1
          warn "Instance ${id} of the cluster is '${state}': it was stopped or replaced while the nodes started."
        fi
      done <<<"$instances"
      while IFS='|' read -r name provider ready; do
        [[ -n "$name" ]] || continue
        id="${provider##*/}"
        now[$name]=1
        seen_nodes[$name]=1
        detail+="  ${name}: Ready=${ready:-unknown}, instance ${id:-unknown} ${states[${id:-none}]:-not found}"$'\n'
        if [[ "$ready" == True && "${states[${id:-none}]:-}" == running ]]; then good=$((good + 1)); fi
      done <<<"$nodes"
      for name in "${!seen_nodes[@]}"; do
        [[ -n "${now[$name]:-}" ]] && continue
        unset "seen_nodes[$name]"
        lost=1
        warn "Node ${name} disappeared from the cluster."
      done
      [[ "$good" == "$last" ]] || log "Nodes ready: ${good} of ${NODES}."
      last="$good"
      if [[ -n "$lost" ]]; then report_nodes || true; fi
      ((good < NODES)) || return 0
    elif [[ -z "$failing" ]]; then
      # Not the same as a node that disappeared
      failing=1
      warn "The nodes or their instances could not be read. Trying again until the deadline."
    fi
    # While there is still time, so that the report does not make the wait longer
    if [[ -z "$final" ]] && ((NODES_DEADLINE - SECONDS <= 60)); then
      final=1
      report_nodes || true
    fi
    if ((NODES_DEADLINE - SECONDS > 10)); then sleep 10; else sleep 1; fi
  done
  fail "Only ${last:-0} of ${NODES} nodes were ready in $((NODES_TIMEOUT / 60)) minutes, $((NODES - ${last:-0})) missing. Last state:
${detail:-  It could not be read.}
Resources are running: run bash scripts/academy/down.sh"
}

# mask_account: without the account, its ARNs or the user of the lab.
mask_account() {
  sed -E 's/arn:aws[^[:space:]]*/<arn>/g; s/user[0-9]+=[^[:space:]]*/<user>/g; s/(^|[^0-9A-Za-z])[0-9]{12}([^0-9A-Za-z]|$)/\1<account>\2/g'
}

# who_stopped: hour, call, role and instances of the events of CloudTrail. Never the session, which is the user.
who_stopped() {
  node -e 'for (const text of JSON.parse(require("node:fs").readFileSync(0, "utf8")) ?? []) {
    const { eventTime, eventName, userIdentity: who = {}, requestParameters: asked } = JSON.parse(text);
    const ids = (asked?.instancesSet?.items ?? []).map((i) => i.instanceId);
    console.log(eventTime, eventName, "role:", who.sessionContext?.sessionIssuer?.userName ?? who.type ?? "unknown", ids.join(" "));
  }'
}

# report_part <file> <title> <filter> <command>...: an AWS error names the account and the user, so only its code is written.
report_part() {
  local file="$1" title="$2" filter="$3" output
  shift 3
  if output="$(node_read "$NODE_REPORT_SECONDS" "$@" 2>"${file}.err")"; then
    output="$("$filter" <<<"$output" 2>/dev/null)" || output="could not be understood"
  else
    output="could not be read ($(grep -oE '\([A-Za-z.]+\)' "${file}.err" | head -1 | grep -oE '[A-Za-z.]+' || echo 'no answer'))"
  fi
  printf '%s\n%s\n\n' "$title" "${output:-nothing}" | tr -d '\r' | mask_account >"$file"
}

# report_nodes: what AWS and Kubernetes know now about the nodes, in a file outside the repository. AWS forgets a
# terminated instance within the hour. Only information: a read that fails or takes long is written as such.
report_nodes() {
  local parts pids=() dir="${BM_ACADEMY_STATE_DIR:-$HOME/.bm-academy}/nodes"
  if ! mkdir -p "$dir" || ! parts="$(mktemp -d)"; then
    warn "The report of the nodes could not be written."
    return 0
  fi
  [[ -n "$NODE_REPORT" ]] || NODE_REPORT="${dir}/$(date +%Y%m%d-%H%M%S).txt"
  # All at once: the slowest one sets the time
  report_part "${parts}/1" "EC2 instances" cat aws ec2 describe-instances --region "$REGION" --filters "Name=tag:eks:cluster-name,Values=${CLUSTER}" \
    --query 'Reservations[].Instances[].[InstanceId,State.Name,LaunchTime,StateReason.Code,StateTransitionReason]' --output text &
  pids+=($!)
  report_part "${parts}/2" "Auto Scaling activities" cat aws autoscaling describe-scaling-activities --region "$REGION" --include-deleted-groups --max-items 20 \
    --query 'Activities[].[StartTime,StatusCode,Cause]' --output text &
  pids+=($!)
  report_part "${parts}/3" "Events of the nodes" cat kubectl get events -n default --field-selector involvedObject.kind=Node --sort-by=.lastTimestamp \
    -o custom-columns=TIME:.lastTimestamp,REASON:.reason,NODE:.involvedObject.name,MESSAGE:.message &
  pids+=($!)
  # The only one that says who stopped an instance. It is some minutes late, and the lab can deny it
  report_part "${parts}/4" "CloudTrail, StopInstances" who_stopped aws cloudtrail lookup-events --region "$REGION" --start-time "${UP_STARTED}Z" \
    --lookup-attributes AttributeKey=EventName,AttributeValue=StopInstances --max-results 20 --query 'Events[].CloudTrailEvent' --output json &
  pids+=($!)
  wait "${pids[@]}" || true
  { echo "=== $(date '+%F %T')" && cat "${parts}"/[1-4]; } >>"$NODE_REPORT" 2>/dev/null || true
  sed 's/^/[up]   /' "${parts}/1" "${parts}/4" 2>/dev/null || true
  rm -rf "$parts"
  log "Report of the nodes: ${NODE_REPORT}"
}
