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

## Rules

- **Offer lifetime:** an offer expires 20 s after it is published (`expiresAt`). A response that
  arrives later is ignored and the engine offers the trip to the next candidate.
- **Courier identity:** the engine takes the courier id from the topic of `offer-responses`, never
  from the payload, and only accepts a response from the courier that holds the offer.
- **Shared subscriptions:** fleet-dispatch-engine subscribes with MQTT 5 shared subscriptions so that
  each message is handled by exactly one replica:
  - `$share/fleet-dispatch-engine/couriers/+/status`
  - `$share/fleet-dispatch-engine/couriers/+/telemetry`
  - `$share/fleet-dispatch-engine/couriers/+/offer-responses`

  Other services (for example tracking-service) use their own share group name and receive their
  own copy.
- **Fee:** `fee` is optional until pricing provides a courier fee; the app must not require it.

## Versioning

Changes must be backward compatible: new optional fields only. A breaking change needs a new topic
prefix (for example `v2/couriers/...`).
