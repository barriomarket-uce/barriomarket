#!/usr/bin/env bash
# Estimates the AWS Academy spend of the ephemeral QA/PROD cycles and enforces the internal cap.
#   start <integration|full>  opens a session (called by up.sh)
#   stop                      closes the open session and appends it to the ledger (called by down.sh)
#   is-open                   exits 0 when a session is open (used by up.sh to resume after a failure)
#   report                    prints the ledger and exits with code 2 if the cap is exceeded
# Ledger: ~/.bm-academy/sessions.csv. Rates come from chapter 13.7 of the architecture proposal.
# The official figure is still the Learner Lab balance, recorded in docs/evidence/EVIDENCE.md.
# Works with the awk shipped by Git Bash; falls back to date when awk lacks strftime.
# Usage: bash scripts/academy/cost-meter.sh start <integration|full> | stop | is-open | report
set -euo pipefail

STATE_DIR="${BM_ACADEMY_STATE_DIR:-${HOME}/.bm-academy}"
CSV="${STATE_DIR}/sessions.csv"
CURRENT="${STATE_DIR}/current"
CAP_USD="${BM_ACADEMY_CAP_USD:-18}"

log() { printf '[cost] %s\n' "$*"; }

mkdir -p "$STATE_DIR"
[[ -f "$CSV" ]] || echo "start_utc,end_utc,profile,hours,usd" >"$CSV"

# Estimated hourly rate in USD per profile (docs/PROGRESS.md §4.1): QA with 3 public nodes and no
# NAT or NLB; PROD with 3 private nodes, NAT and NLB (a 4th node added by the Cluster Autoscaler
# costs about USD 0.05/h more while it exists, recorded apart).
rate_for() {
  case "$1" in
    integration) echo "0.27" ;;
    full) echo "0.34" ;;
    *) echo "0.34" ;;
  esac
}

# Formats a Unix epoch as ISO-8601 UTC, with awk strftime when available, otherwise with date.
format_utc() {
  local epoch="$1"
  if awk 'BEGIN { strftime("%Y", 0, 1) }' >/dev/null 2>&1; then
    awk -v t="$epoch" 'BEGIN { printf "%s", strftime("%Y-%m-%dT%H:%M:%SZ", t, 1) }'
  elif date -u -d "@${epoch}" +%Y-%m-%dT%H:%M:%SZ >/dev/null 2>&1; then
    date -u -d "@${epoch}" +%Y-%m-%dT%H:%M:%SZ # GNU date (Git Bash, Linux)
  else
    date -u -r "$epoch" +%Y-%m-%dT%H:%M:%SZ # BSD date (macOS)
  fi
}

case "${1:-report}" in
  start)
    profile="${2:-full}"
    if [[ -f "$CURRENT" ]]; then
      echo "[cost] ERROR: a session is already open: $(cat "$CURRENT"). Run down.sh (or 'cost-meter.sh stop') first." >&2
      exit 1
    fi
    echo "$(date -u +%s),${profile}" >"$CURRENT"
    log "Session started (${profile}, USD $(rate_for "$profile")/h)."
    ;;
  stop)
    if [[ ! -f "$CURRENT" ]]; then
      log "WARN: no open session."
      exit 0
    fi
    IFS=',' read -r start profile <"$CURRENT"
    end="$(date -u +%s)"
    rate="$(rate_for "$profile")"
    numbers="$(awk -v s="$start" -v e="$end" -v r="$rate" \
      'BEGIN { h = (e - s) / 3600; printf "%.2f,%.2f", h, h * r }')"
    echo "$(format_utc "$start"),$(format_utc "$end"),${profile},${numbers}" >>"$CSV"
    rm -f "$CURRENT"
    log "Session closed: $(tail -1 "$CSV")"
    ;;
  is-open)
    [[ -f "$CURRENT" ]]
    ;;
  report)
    awk -F',' 'NR > 1 { printf "[cost]   %s  %-11s %6.2f h  USD %6.2f\n", $1, $3, $4, $5 }' "$CSV"
    if [[ -f "$CURRENT" ]]; then
      IFS=',' read -r start profile <"$CURRENT"
      log "Open session: ${profile} since $(format_utc "$start")"
    fi
    summary="$(awk -F',' 'NR > 1 { n++; h += $4; t += $5 } END { printf "%d,%.2f,%.2f", n, h, t }' "$CSV")"
    IFS=',' read -r sessions hours total <<<"$summary"
    log "Estimated total: USD ${total} over ${sessions} session(s), ${hours} h (internal cap USD ${CAP_USD})."
    if ! awk -v t="$total" -v c="$CAP_USD" 'BEGIN { exit (t > c) ? 1 : 0 }'; then
      echo "[cost] STOP: budget cap exceeded. New deployments are not allowed." >&2
      exit 2
    fi
    ;;
  *)
    echo "Usage: $0 start <integration|full> | stop | is-open | report" >&2
    exit 1
    ;;
esac
