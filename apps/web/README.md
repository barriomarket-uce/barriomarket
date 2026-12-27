# web

Web app of customers and merchants (REQ-03, ADR-015): Next.js 16 static export served by nginx, on the
same address as the API, behind Kong. It has the base (BM-41): sign-in with Cognito, session, zones by
role and the shared screens SHR-01, SHR-02, SHR-07 and SHR-08; and the zone of the customer (BM-42), with
the live map of the delivery (BM-48). The zone of the store comes with BM-43.

## Routes

| Route | Who | Screen |
|---|---|---|
| `/` | everyone | SHR-01, then the home of the role or `/login` |
| `/login` | no session | SHR-02. `?volver=` holds the route that asked for the session |
| `/cliente` | `CUSTOMER` | CUS-06, the store, and CUS-07, the product, over it |
| `/cliente/carrito` | `CUSTOMER` | CUS-08 |
| `/cliente/confirmar` | `CUSTOMER` | CUS-09 |
| `/cliente/pedidos` | `CUSTOMER` | CUS-14 |
| `/cliente/pedido?id=<uuid>` | `CUSTOMER` | CUS-11 and CUS-12.m1 until the store answers, CUS-12 (the map) until the delivery, then CUS-15 |
| `/cliente/pedido?id=<uuid>&vista=detalle` | `CUSTOMER` | CUS-15, also while there is a map |
| `/comercio` | `TENANT_OWNER`, `TENANT_STAFF` | the session, until BM-43 |
| `/acceso-denegado` | any session | SHR-08. The only screen of `COURIER` and `GLOBAL_ADMIN` |

The role comes from `cognito:groups` of the access token. It only decides what to show: every service
checks the role again. After the sign-in, the user returns to the route that asked for it only if it is a
route of a zone that the role may enter (`destinationAfterSignIn` in `src/session/access.ts`).

## Structure

```
src/config    GET /api/v1/config and the address of the server
src/session   Cognito client, session, roles and zones
src/api       the only HTTP client of the API
src/shop      demonstration catalog, money in cents, cart and checkout
src/orders    order, status map, periodic reads, cancellation and history; BM-43 uses it too
src/tracking  live position of the courier (WebSocket) and the saved route, without React
src/map       the map of an order, with Leaflet, and where its images come from
src/customer  screens of the customer
src/ui        shared screens and components; texts in Spanish
src/app       routes
scripts       design tokens, CSP hashes, check of the build and orders of the local stack
nginx         configuration of the image
e2e           Playwright
```

- **A new screen of a zone** goes under `src/app/(app)/cliente` or `src/app/(app)/comercio`, whose layout
  already checks the role. It calls the API with `useApi().request('/api/v1/...')`, never with `fetch`.
- **Styles:** CSS modules with the variables of `src/styles/tokens.css`, generated from
  `docs/ux/propuesta/tokens.json` with `node apps/web/scripts/generate-tokens.mjs`. A test fails when
  they differ. No `style` attributes: the CSP blocks them, and the image build fails if a page has one.
- `crypto.subtle` and `crypto.randomUUID` do not exist here: the environments of AWS Academy are plain
  HTTP, which is not a secure context.

- **Links** use `src/ui/link.tsx`, which does not load the next screen in advance: Kong allows 100 requests
  per second to each IP.

## Zone of the customer

- The catalog, the addresses and the payment are for demonstration, and the screens say so. Nothing else
  is simulated: the orders are real, and their totals are the ones of the server.
- The cart lives in `sessionStorage`, by user, and signing out empties it. Only a 201 empties it at the
  checkout, and takes out only what was ordered.
- `POST /orders` has no idempotency key. The app sends it once and never repeats it by itself; without an
  answer, it sends the customer to the list of orders. A reload during the request loses the answer.
- An open order is read every 5 s while the page is visible. `src/orders/order-status.ts` is the only place
  that knows what each status means.

## Live map

- `TrackingFeed` follows [`tracking.md`](../../libs/contracts/ws/tracking.md): a ticket by REST, then a
  WebSocket with the ticket next to the subprotocol. The ticket is never in an address, a log or a storage.
  One connection at a time, only for an order `IN_TRANSIT` and while the page is visible.
- The WebSocket only gives positions. The status always comes from the periodic reads of the order.
- "Live" depends on the positions, not on the connection: after a cut, or 30 s without a new position,
  "Actualizando…" and the grey courier stay until a position arrives that is later than the last known.
- Each new connection waits longer, up to 30 s, and half of the wait is at random. Only a new position makes
  it short again.
- On opening, and after each connection, `GET /track` completes the route.
- `src/map/tiles.ts` is the only place with the address of the images, their attribution and their referrer.
  To use another provider, change that file and `img-src` in `nginx/nginx.conf`, and build a new image. The
  [policy of OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) asks for the attribution
  in sight and forbids loading images in advance.
- Leaflet loads only with the page of the order. `scripts/check-build.mjs` fails if another page can load it.
- Without the images, the store, the destination, the route and the courier stay on a plain background.

## Session

- The access token lives only in memory; the refresh token, in `sessionStorage`, so the session ends with
  the tab. The password goes to Cognito and is neither stored nor logged.
- The token is renewed one minute before it expires. Simultaneous requests share one renewal.
- 401: renews once and repeats the request; a second 401 ends the session. 403 does not end it.
- Without network the session is kept. Signing out revokes the refresh token; an access token already
  issued stays valid for Kong until it expires (up to 1 h).

## Run locally

PowerShell, from the repository root, with Docker Desktop and Node 22 (`npm ci`):

```powershell
$compose = 'compose', '-f', 'deploy/compose/docker-compose.yml', '--profile', 'infra', '--profile', 'apps', '--profile', 'web'
docker @compose up -d --build --wait
Start-Process http://localhost:8088
docker @compose down -v
```

Kong serves the web app, the API and a development token issuer at `/dev/cognito/`
(`deploy/compose/token-issuer`), which never leaves Docker Compose. Users, all with the password
`barrio-local-1`: `demo-customer`, `demo-owner`, `demo-staff`, `demo-courier` and `bm-global-admin`
(answers the MFA challenge, so it cannot sign in). From a phone of the same network, open
`http://<address of this computer>:8088`.

Kong finds a recreated container by itself, in a few seconds. The issuer creates its key on start: if it
restarts, run the `up` command again. It writes the configuration of Kong, which loads it in a few seconds
without a restart; a configuration that is not valid is refused, and `docker logs barriomarket-kong-1` says so.
Sign in again after that.

### Move an order as its store

Until the web of the store exists (BM-43), a script acts as `demo-owner`. It refuses any address that is
not this computer. The id is the one in the address of the order, `/cliente/pedido?id=<uuid>`:

```powershell
$id = '<uuid>'
node apps/web/scripts/order.mjs pay $id
node apps/web/scripts/order.mjs accept $id
node apps/web/scripts/order.mjs ready $id
node apps/web/scripts/order.mjs reject $id 'Se nos acabó el pan'   # only a paid order
```

### See a courier on the map

`courier-sim` plays the couriers. In a second PowerShell, from the repository root (needs Go), three of them
near the store of the demonstration, with a minute to the store and another to the customer, and a position
every 2 s. The credentials are the ones of the Mosquitto of Docker Compose:

```powershell
$env:MQTT_USERNAME = 'bm-dev'; $env:MQTT_PASSWORD = 'dev_mqtt'
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 3 -mode accept -prefix dev-courier `
  -center "-0.18229,-78.47344" -radius-km 0.5 -leg-duration 60s -telemetry-interval 2s
```

Wait for `connected=3`. Then buy as `demo-customer` and take the order to `ready` with the script above:
`pay`, `accept`, `ready`. The screen shows "Buscando repartidor…", "Un repartidor va a la tienda" for a
minute, the courier on the map for another one, and "Entregado". Ctrl+C stops the simulator.

To see "Actualizando…", stop the simulator during the trip and wait 30 s, or set the browser offline.

To see changes at once, with the stack running:

```powershell
npx nx run web:serve   # http://localhost:3000
```

Open http://localhost:3000/servidor first and save `http://localhost:8088`. That screen exists only under
`next dev`; `scripts/check-build.mjs` fails if a build has it.

## Tests

```powershell
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue
npx nx run-many -t lint typecheck test build -p web
npx playwright install chromium
npx nx run web:e2e      # needs the web profile and the simulator below
```

Every Playwright test runs at 390x844 and at 1440x900, and fails if the CSP blocks something. The images of
the map are always answered by the tests: they never reach OpenStreetMap.

`e2e/live.spec.ts` is different: a real order, courier and WebSocket, once and in one size (project `live`).
It uses the single courier of `apps/e2e-tests/tracking-area.json`, so do not run it at the same time as
`e2e-tests:e2e`. Its simulator, in another PowerShell:

```powershell
$env:MQTT_USERNAME = 'bm-dev'; $env:MQTT_PASSWORD = 'dev_mqtt'
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 1 -mode accept -prefix tracking-courier `
  -center "-0.05,-78.44" -radius-km 0.5 -leg-duration 10s -telemetry-interval 1s
```

Without it: `npx nx run web:e2e -- --project=mobile --project=desktop`.

## Image and deployment

`npx nx run web:docker-build`. nginx 1.30 as user 101 on 8080, for amd64 and arm64.

- `/health/live` and `/health/ready`. Files under `/_next/static` are cached for one year; pages, never
  without asking.
- `/api/*` and `/ws/*` that no route of Kong takes get a 404 in JSON, never a page.
- CSP without `'unsafe-inline'`: `scripts/csp-hashes.mjs` writes the hashes of the inline scripts of each
  page. No HSTS and no `upgrade-insecure-requests`, which would break the HTTP environments.
- Helm: `infra/helm/bm-service` with `infra/helm/values/academy/web.yaml` (limit 64 MiB). Its route `/`
  has no methods, or Kong would prefer it over the API routes that list none.
