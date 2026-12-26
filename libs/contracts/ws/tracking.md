# Live tracking over WebSocket (`bm.tracking.v1`)

Contract between `tracking-service` and the client apps (HU-02). Messages follow
[`tracking.schema.json`](tracking.schema.json).

## 1. Get a ticket

`POST /api/v1/tracking/orders/{orderId}/tickets` with the access token
([OpenAPI](../../../apps/tracking-service/openapi.yaml)). The answer has `ticket` and `expiresAt`. A ticket is valid
for 30 s, for one connection, and only for the trip of that order.

## 2. Connect

`GET /ws/v1/tracking`. The ticket goes next to the subprotocol, never in the URL, because URLs end up in access logs:

```js
const socket = new WebSocket('wss://<host>/ws/v1/tracking', ['bm.tracking.v1', ticket]);
```

The server accepts only `bm.tracking.v1` and never sends the ticket back.

| Answer | Meaning |
|---|---|
| `101` | Connected |
| `400` | `bm.tracking.v1` is missing, or the handshake is not valid |
| `401` | No ticket, or it is expired, used or unknown |
| `426` | Not a WebSocket request |
| `503` | The replica is full or cannot receive positions now; the ticket is still valid unless Redis failed while using it |

Browsers do not show these codes to the page: they only report that the connection failed. In that case ask for
another ticket.

**Origin and identity.** The route has no `bm-jwt` and the service ignores every identity header on it. Connections are
accepted from any origin: no cookie is used, so another site has nothing to reuse, and the ticket is the authorization.

## 3. Messages (server to client)

- `position`: `{type, orderId, tripId, lat, lon, ts, speed?, heading?}`. The last known position is sent on connection,
  if there is one. `ts` always increases. A slow client gets the most recent position and misses the ones in between.
- `ended`: `{type, orderId, tripId}`. The trip finished; it is the last message.

The courier id and the battery level are never sent. The client sends nothing: any data message closes the connection.
The server pings every 20 s; browsers answer on their own.

## 4. Close codes and reconnection

| Code | Meaning | Client |
|---|---|---|
| `1000` | The trip finished (after `ended`) | Do not reconnect |
| `1001` | The server is stopping, or the connection reached 1 h | Reconnect |
| `1008` | The client sent data | Fix the client |
| `1013` | The server lost the state of the trip | Reconnect: the new ticket restores it |
| other | Network failure | Reconnect |

To reconnect, ask for a new ticket, with a growing wait between attempts. The connection starts again with the last
position. There is no `lastEventId`: missed positions are not sent again. If the trip finished meanwhile, the ticket
request answers `409`.

## Versioning

Changes must be backward compatible: new optional fields or new message types, which clients must ignore when unknown.
A breaking change needs a new subprotocol (`bm.tracking.v2`).
