#!/usr/bin/env bash
# Collects the evidence of a release gate job into one directory for the workflow artifact:
# the Compose services (state and logs), the courier-sim log and the E2E JUnit report.
# Stops courier-sim first (SIGINT), so its log ends with the final counters.
# Usage: bash .github/scripts/collect-gate-logs.sh <output directory> [courier-sim log]
set -uo pipefail

out="$1"
sim_log="${2:-${RUNNER_TEMP:-/tmp}/courier-sim.log}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
compose=(docker compose -f "${root}/deploy/compose/docker-compose.yml" --profile infra --profile apps)

mkdir -p "$out"
if pkill -INT -f "cmd/courier-sim|exe/courier-sim"; then
  sleep 3
fi
"${compose[@]}" ps -a >"${out}/compose-ps.txt" 2>&1
"${compose[@]}" logs --no-color --timestamps >"${out}/compose.log" 2>&1
if [[ -f "$sim_log" ]]; then
  cp "$sim_log" "${out}/courier-sim.log"
fi
if [[ -d "${root}/apps/e2e-tests/reports" ]]; then
  cp -r "${root}/apps/e2e-tests/reports" "${out}/e2e-reports"
fi
ls -la "$out"
