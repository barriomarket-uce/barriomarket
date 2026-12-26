# MQTT topics (Mosquitto 2, MQTT 5)

Contract between the courier app (and `cmd/courier-sim`) and the Fleet & Routing services.
Mosquitto does not validate payloads: every consumer validates the JSON payload against the
JSON Schema of the topic and drops invalid messages (counted in its metrics).

All payloads are UTF-8 JSON. `{courierId}` is the courier identifier; it must not contain `/`, `+` or `#`.

| Topic | Direction | QoS | Retained | Payload schema |
|---|---|---|---|---|
| `couriers/{courierId}/telemetry` | App → Broker → fleet-dispatch-engine, tracking-service | 0 | no | [`telemetry.schema.json`](telemetry.schema.json) — `{lat, lon, ts, speed, heading, battery}` |
| `couriers/{courierId}/status` | App → Broker → fleet-dispatch-engine | 1 | no | [`status.schema.json`](status.schema.json) — `{availability: ONLINE / OFFLINE / BUSY}`; the app registers a Last Will with `OFFLINE` |
| `couriers/{courierId}/offers` | fleet-dispatch-engine → App | 1 | no | [`offer.schema.json`](offer.schema.json) — `{tripId, orderId, pickup, dropoff, distanceKm, fee, expiresAt}` |
| `couriers/{courierId}/offer-responses` | App → fleet-dispatch-engine | 1 | no | [`offer-response.schema.json`](offer-response.schema.json) — `{tripId, accepted}` |
| `couriers/{courierId}/trip-events` | App → fleet-dispatch-engine | 1 | no | [`trip-event.schema.json`](trip-event.schema.json) — `{tripId, event: PICKED_UP / DELIVERED, ts}` |

## Rules

- **Offer lifetime:** an offer expires 20 s after it is published (`expiresAt`). A response that
  arrives later is ignored and the engine offers the trip to the next candidate.
- **Courier identity:** the engine takes the courier id from the topic of `offer-responses`, never
  from the payload, and only accepts a response from the courier that holds the offer.
- **Trip events:** the courier that holds the trip reports the pickup (`PICKED_UP`) and then the
  delivery (`DELIVERED`). The courier id comes from the topic, never from the payload.
  - The app may publish the same event again at any time, and must do so when it is not sure that the
    event was applied. Repeated events are ignored: they change nothing and publish nothing.
  - `DELIVERED` without an applied `PICKED_UP` does not complete the trip. The engine retries it for
    about 1.5 s, in case the pickup is still being handled by another replica, and then drops it.
  - `ts` is the device time and is informative only: the engine records the server time.
  - An event published while no engine replica is connected is lost, because the engine keeps no MQTT
    session. The app must publish it again.
- **Availability after a delivery:** a courier that is still connected gets offers again once the
  delivery is applied. The app also publishes `ONLINE` on `status` after `DELIVERED`. A courier that
  disconnected during the trip stays `OFFLINE` until the app publishes `ONLINE`.
- **Cancelled trips:** no message tells the app that its trip was cancelled. The engine ignores the trip
  events of a cancelled trip and may offer another trip to the courier, who may still be driving.
- **Shared subscriptions:** fleet-dispatch-engine subscribes with MQTT 5 shared subscriptions so that
  each message is handled by exactly one replica:
  - `$share/fleet-dispatch-engine/couriers/+/status`
  - `$share/fleet-dispatch-engine/couriers/+/telemetry`
  - `$share/fleet-dispatch-engine/couriers/+/offer-responses`
  - `$share/fleet-dispatch-engine/couriers/+/trip-events`

  Other services use their own share group name and receive their own copy. tracking-service subscribes to
  `$share/tracking-service/couriers/+/telemetry`.
- **Live positions:** tracking-service takes the courier id from the topic. It forwards a position to the
  customer only while the courier has a trip in transit, and otherwise drops it. It also drops a position whose
  `ts` is not later than the last one of the trip, or is more than 1 minute ahead of the server. The app must send
  `ts` from a synchronized clock: the latency of the tracking is measured from it.
- **Shared credentials:** every app uses the same MQTT user, so the broker does not prevent an app from publishing
  on the topics of another courier.
- **Fee:** `fee` is optional until pricing provides a courier fee; the app must not require it.

## Versioning

Changes must be backward compatible: new optional fields only. A breaking change needs a new topic
prefix (for example `v2/couriers/...`).
