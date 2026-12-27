#!/usr/bin/env bash
# Starts the courier simulator of fleet-dispatch-engine in the background for the release gate and
# waits until every simulated courier is connected to Mosquitto. Couriers are placed in the shared
# dispatch area (apps/e2e-tests/dispatch-area.json), the same one the E2E and k6 pickups use, unless
# another area file is given. Each accepted trip is driven up to the delivery.
# Needs MQTT_USERNAME and MQTT_PASSWORD (Compose development credentials, or the mosquitto-auth
# Secret when scripts/academy/prod-load.sh runs it against a cluster) and MQTT_URL when the broker
# is not mqtt://localhost:1883. The optional prefix gives the couriers of a run their own ids,
# so a run never depends on the trips of a previous one.
# The simulator is built next to the log with the name of the log, so several can run at once, and
# started directly; its pid is written to <log file>.pid, so the caller can stop exactly that process.
# Usage: bash .github/scripts/start-courier-sim.sh <couriers> <log file> [courier id prefix]
#          [area file, relative to the repository root] [duration of each leg, such as 3s]
#          [time between positions, such as 1s] [answer to the offers: accept (default), reject, ignore or mixed]
set -euo pipefail

couriers="$1"
log="$2"
prefix="${3:-sim-courier}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
area="${root}/${4:-apps/e2e-tests/dispatch-area.json}"
leg_duration="${5:-15s}"
telemetry_interval="${6:-5s}"
mode="${7:-accept}"
# node reads the JSON (always present: Nx needs it), so the script does not depend on jq
center="$(node -p 'const a = require(process.argv[1]); a.centerLat + "," + a.centerLon' "$area")"
radius="$(node -p 'require(process.argv[1]).radiusKm' "$area")"

bin="$(cd "$(dirname "$log")" && pwd)/$(basename "$log" .log)"
case "$(go env GOOS)" in windows) bin="${bin}.exe" ;; esac
(cd "${root}/apps/fleet-dispatch-engine" && go build -o "$bin" ./cmd/courier-sim)
nohup "$bin" -couriers "$couriers" -mode "$mode" -prefix "$prefix" \
  -center "$center" -radius-km "$radius" \
  -leg-duration "$leg_duration" -telemetry-interval "$telemetry_interval" -report-every 2s >"$log" 2>&1 &
pid=$!
echo "$pid" >"${log}.pid"
echo "courier-sim started (pid ${pid}): ${couriers} couriers within ${radius} km of ${center}, ${leg_duration} per leg"

# The progress line reports the connected couriers every 2 s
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
