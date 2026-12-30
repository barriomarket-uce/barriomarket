#!/usr/bin/env bash
# Collects the evidence of a release gate job into one directory for the workflow artifact:
# the Compose services (state and logs), the logs of the courier simulators and the E2E JUnit report.
# Stops each courier-sim first (SIGTERM to the pid that start-courier-sim.sh wrote), so its log ends
# with the final counters.
# It uses the Compose files and profiles of the caller, from the COMPOSE variable of the workflow (relative to the
# repository root): with other files the project would be another one, and its logs empty.
# Usage: bash .github/scripts/collect-gate-logs.sh <output directory> [courier-sim log...]
set -uo pipefail

out="$1"
shift
if (($# > 0)); then
  sim_logs=("$@")
else
  sim_logs=("${RUNNER_TEMP:-/tmp}/courier-sim.log")
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
read -ra compose <<<"${COMPOSE:?set it to the docker compose command of the workflow}"

mkdir -p "$out"
stopped=0
for sim_log in "${sim_logs[@]}"; do
  if [[ -f "${sim_log}.pid" ]] && kill "$(cat "${sim_log}.pid")" 2>/dev/null; then stopped=1; fi
done
if ((stopped)); then sleep 3; fi
out="$(cd "$out" && pwd)"
(cd "$root" && "${compose[@]}" ps -a) >"${out}/compose-ps.txt" 2>&1
(cd "$root" && "${compose[@]}" logs --no-color --timestamps) >"${out}/compose.log" 2>&1
for sim_log in "${sim_logs[@]}"; do
  if [[ -f "$sim_log" ]]; then cp "$sim_log" "$out/"; fi
done
if [[ -d "${root}/apps/e2e-tests/reports" ]]; then
  cp -r "${root}/apps/e2e-tests/reports" "${out}/e2e-reports"
fi
ls -la "$out"
