#!/usr/bin/env bash
# Starts the courier simulator of fleet-dispatch-engine in the background for the release gate and
# waits until every simulated courier is connected to Mosquitto. Couriers are placed in the shared
# dispatch area (apps/e2e-tests/dispatch-area.json), the same one the E2E and k6 pickups use.
# Needs MQTT_USERNAME and MQTT_PASSWORD (Compose development credentials).
# Usage: bash .github/scripts/start-courier-sim.sh <couriers> <log file>
set -euo pipefail

couriers="$1"
log="$2"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
area="${root}/apps/e2e-tests/dispatch-area.json"
center="$(jq -r '"\(.centerLat),\(.centerLon)"' "$area")"
radius="$(jq -r '.radiusKm' "$area")"

cd "${root}/apps/fleet-dispatch-engine"
nohup go run ./cmd/courier-sim -couriers "$couriers" -mode accept \
  -center "$center" -radius-km "$radius" -report-every 2s >"$log" 2>&1 &
pid=$!
echo "courier-sim started (pid ${pid}): ${couriers} couriers within ${radius} km of ${center}"

# go run compiles first; the progress line reports the connected couriers every 2 s
for _ in $(seq 1 90); do
  if grep -q "connected=${couriers} " "$log"; then
    echo "All ${couriers} couriers are connected."
    exit 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "::error::courier-sim exited before connecting its couriers"
    cat "$log"
    exit 1
  fi
  sleep 2
done
echo "::error::courier-sim did not connect ${couriers} couriers within 180 s"
cat "$log"
exit 1
