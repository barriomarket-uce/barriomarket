# web

Web app of customers and merchants (REQ-03, ADR-015): Next.js 16 static export served by nginx, on the
same address as the API, behind Kong. It has the base (BM-41): sign-in with Cognito, session, zones by
role and the shared screens SHR-01, SHR-02, SHR-07 and SHR-08; the zone of the customer (BM-42), with the
live map of the delivery (BM-48); and the zone of the store (BM-43).

## Routes

| Route | Who | Screen |
|---|---|---|
| `/` | everyone | SHR-01, then the home of the role or `/login` |
| `/login` | no session | SHR-02. `?volver=` holds the route that asked for the session |
| `/cliente` | `CUSTOMER` | CUS-03 and CUS-05, the list of stores |
| `/cliente/tienda?tienda=<slug>` | `CUSTOMER` | CUS-06, the store, and CUS-07, the product, over it. CUS-08.m1, over any screen that adds to the cart |
| `/cliente/carrito` | `CUSTOMER` | CUS-08 |
| `/cliente/confirmar` | `CUSTOMER` | CUS-09 |
| `/cliente/pago?id=<uuid>` | `CUSTOMER` | CUS-10, the payment of an order that exists already |
| `/cliente/pedidos` | `CUSTOMER` | CUS-14 |
| `/cliente/pedido?id=<uuid>` | `CUSTOMER` | CUS-11 and CUS-12.m1 until the store answers, CUS-12 (the map) until the delivery, then CUS-15 |
| `/cliente/pedido?id=<uuid>&vista=detalle` | `CUSTOMER` | CUS-15, also while there is a map |
| `/comercio` | `TENANT_OWNER`, `TENANT_STAFF` | MER-02, the board. `?id=<uuid>` opens MER-03, the panel of an order, with MER-04 over it |
| `/comercio/historial?rango=&estado=` | `TENANT_OWNER`, `TENANT_STAFF` | MER-07, with the same panel |
| `/comercio/productos` | `TENANT_OWNER`, `TENANT_STAFF` | MER-08 and MER-11, the products and their stock, in one screen |
| `/acceso-denegado` | any session | SHR-08. The only screen of `COURIER` and `GLOBAL_ADMIN` |
| `/docs/api` | everyone | Swagger UI with the APIs of the services. Not a screen of the app: see below |

The role comes from `cognito:groups` of the access token. It only decides what to show: every service
checks the role again. After the sign-in, the user returns to the route that asked for it only if it is a
route of a zone that the role may enter (`destinationAfterSignIn` in `src/session/access.ts`).

## Structure

```
src/config    GET /api/v1/config and the address of the server
src/session   Cognito client, session, roles and zones
src/api       the only HTTP client of the API
src/inventory the stock, as inventory-service answers it
src/shop      stores and menus of the catalog, what is left of each product, money in cents, cart, checkout and demonstration addresses
src/orders    order, status map with the rules of the store, reads, actions and lists, for both zones
src/payment   the payment of an order, its refund and the test cards
src/state     state outside React, and the periodic reads
src/tracking  live position of the courier (WebSocket) and the saved route, without React
src/map       the map of an order, with Leaflet, and where its images come from
src/customer  screens of the customer
src/merchant  board, alert, actions, history, products, stock and screens of the store
src/ui        shared screens and components; texts in Spanish
src/app       routes
api-docs      page of Swagger UI, outside Next.js
scripts       design tokens, API docs, CSP hashes, check of the build and orders of the local stack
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

- The addresses and the payment are for demonstration, and the screens say so. Nothing else
  is simulated: the stores and the orders are real, and the totals of an order are the ones of the server.
- **Catalog** (`src/shop/catalog-reader.ts`): one copy for every screen, and two screens that need the same share the
  request. Nothing is read periodically:
  - opening a screen, or coming back to the tab, reads again what is older than 30 s, and shows the copy meanwhile;
  - the cart and the checkout always read when they open; confirming the order reads nothing;
  - a rejection for a closed store or for its products reads the menu again;
  - if a read fails, the copy stays with a warning; without a copy there is "Reintentar".
- What the catalog answers is checked before use (`src/shop/catalog.ts`), as with the orders, and its prices become cents.
- **Cart** (`src/shop/cart.ts`): of one store. It keeps the slug and the tenant of the store, the SKUs and the quantities,
  in `sessionStorage` and by user. Names, prices and availability always come from the menu. Signing out empties it. A 201
  takes out only what was ordered.
  - What is sold out or gone is marked and stops the payment until the user takes it out. A closed store stops it too.
  - Something of another store, or repeating an order, asks before emptying it.
- **What is left** (`src/shop/availability.ts`): from inventory-service, apart from the menu, which does not wait for it. It is
  read on opening the store, the cart and the checkout, and on coming back to the tab.
  - "Agotado", or "Quedan N" with five or fewer. Nothing above that can be added to the cart.
  - It only warns in the cart and the checkout: the order can be tried, and the server decides.
  - Without an answer, the last one is forgotten and the store works as if nothing were known. Old units stop nobody.
- The name of a store in an order, or in the zone of the store, comes from its tenant. Without it there is a neutral text.
- **Photos** (`src/ui/product-photo.tsx`): lazy, in a box of a fixed size, with one drawing for the products without a photo
  and for the photos that fail.
- The app sends only the products, their quantity and the address: the prices are of the server.
- **`Idempotency-Key`** (`src/shop/order-attempt.ts`): it is stored next to the cart with the exact request, and survives a
  reload. The app never repeats a request by itself. Without an answer, trying again sends the same request with the same
  key, whatever the catalog says now, and only an answer of the service settles it. If the customer changes the order
  instead, it is another key, and the app warns that there could be two orders.
- An open order is read every 5 s while the page is visible. `src/orders/order-status.ts` is the only place
  that knows what each status means.

## Zone of the store

- **Board.** `OrderBoard` reads the five statuses that the store attends one after another, in the order of the
  flow, every 5 s (15 s in a hidden tab). An order that moves during the read can be read twice, never missed. If
  a status fails, the whole read is dropped and the board says that it is old. It reads up to 500 orders of each
  status and says so when there are more: the API gives the newest first, so the missing ones are the oldest.
- **`PREPARING`** is not a status of `order-query-service`: asking for it is a 400. When it is, add it to `STATUSES`
  in `order-board.ts`.
- **Actions.** `StoreActions` runs one per order, whatever the screen, and never repeats a request by itself. A 409,
  a 5xx or no answer reads the order again before another try. The rules by role and status are in
  `order-status.ts`; they only decide what to show.
- **Alert.** Every paid order rings, also the ones that were there when the page opened: when it enters the alert and
  then every 10 s, with one timer for all, until it is not `PAID` any more. It is silent only while its panel is
  open, its reason is asked or its action is on its way; if it is still paid after that, it rings again. The list is
  worked out from the board each time (`ordersToAttend`): nothing remembers what was seen. The sound is Web Audio, without a file, and the browser may block it until the first
  click; the screen says so. A hidden tab may ring late: Chrome can slow its timers to one per minute.
- **Products.** The screen shows the menu of the catalog with the stock of each SKU, so only what is in the menu can be
  changed. The staff sees the units and marks a product as sold out; only the owner sees the controls of the units.
- **Stock** (`store-stock.ts`): read every 15 s while the screen is open. Between two answers, the one with the newest
  `updatedAt` wins, compared as text with all its digits: a `Date` loses the microseconds. With the same one, the last request.
  - One change at a time for each product, and never repeated by itself. It carries the units that the owner saw, and a
    409 says the ones of now and keeps what was written.
  - After a 5xx, a timeout or no answer, nobody knows if it was saved: the product is blocked, 2 s later the stock is read,
    and the screen says what there is. If it cannot be read, "Revisar" is the only way on.
- **MER-04 with the mark** (`stock-marks.ts`): the order is rejected and its products marked at the same time, each one to
  its service. Either can fail alone: the screen says whether the order was rejected and which products were marked.
- **Without a courier**, the order stays in "Listos" until the owner cancels it: `fleet-dispatch-engine` does not
  search again.
- The board and the alert live in the layout of the zone, so they keep working in the history.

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

## API docs

`/docs/api` is Swagger UI with the `openapi.yaml` of every service that has one, for `Try it out` on the same address
(REQ-21). It is public, also in PROD: the documents are in the repository, and the API still asks for a token.

- `scripts/build-api-docs.mjs` adds it to `out/` after `next build`, with the files of `swagger-ui-dist` and of the
  services. They have no copy in Git, and a change in one of them builds the web again (`inputs` of `web:build`).
- **A new service** goes in `SERVICES` of that script, in the `inputs` and in the `Dockerfile`. A test fails otherwise.
- Its addresses are absolute, because the page is `/docs/api` and not a folder. `/docs/api/` leads to it.
- The CSP is the one of every page. Swagger UI only needed one change: its logo brings a `<style>`, so
  `api-docs/init.js` leaves the logo out.
- The headers that Kong writes are not shown: they are required in the documents, and `Try it out` would ask for them.
  The published files keep them.
- The token is pasted by hand and stays in memory: a reload, or another API, forgets it.
- `scripts/check-build.mjs` fails if another page names Swagger UI.
- `swagger-ui-dist` brings `@scarf/scarf`, which reports each installation. `scarfSettings` in the `package.json` of the
  root turns it off.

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
`barrio-local-1`: `demo-customer` and `demo-customer-2`; `demo-owner`, `demo-staff` and `demo-courier` of La Espiga;
`demo-owner-vecino` and `demo-owner-cuchara`, the owners of the other two stores; and `bm-global-admin`
(answers the MFA challenge, so it cannot sign in). From a phone of the same network, open
`http://<address of this computer>:8088`.

Kong finds a recreated container by itself, in a few seconds. The issuer creates its key on start: if it
restarts, run the `up` command again. It writes the configuration of Kong, which loads it in a few seconds
without a restart; a configuration that is not valid is refused, and `docker logs barriomarket-kong-1` says so.
Sign in again after that.

### The customer and the store at the same time

The session belongs to the tab, so two windows of the same browser are enough:

1. In one, sign in as `demo-customer` and buy something. It ends in the payment.
2. In the other, sign in as `demo-owner`. The order is in "Nuevos", under "Esperando el pago del cliente".
3. The customer presses "Usar" on one of the test cards, and "Pagar". The order moves to "Por aceptar" and the alert
   rings. An order that nobody pays is cancelled after 15 minutes.
4. Press "Aceptar", then "Listo". The customer sees each change within 5 s.
5. With the simulator of the next section, "Repartidor asignado" appears, and the order leaves the board when the
   courier picks it up. It stays in "Historial". Without the simulator, it ends in "Sin repartidor disponible" and
   the owner can cancel it.

`demo-staff` accepts, rejects and marks ready, but does not cancel.

### Pay, and what each answer looks like

The screen accepts only the four test cards of payment-service. One of them charges and never answers: the screen says
"Estamos confirmando tu pago" for about 10 s, and then goes on by itself. To see an answer that is lost, set the browser
offline right after "Pagar". The rules are in ADR-017.

The web sends the card only in the body of its request, and keeps it nowhere (`e2e/payment.spec.ts` looks for it in the
storage, the address, the console and the other requests). Keep it so: never put it in a state, an error or a log.
Edge remembers the month and the year on its own: ADR-017 says what was measured.

### Move an order without the screens of the store

A script pays as `demo-customer`, with a test card, and does the rest as `demo-owner`; the tests use it. It refuses any
address that is not this computer. The id is
the one in the address of the order, `/cliente/pedido?id=<uuid>`, or of its payment:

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

Wait for `connected=3`. Then buy as `demo-customer` and take the order to "Listo" from the store. The screen of
the customer shows "Buscando repartidor…", "Un repartidor va a la tienda" for a minute, the courier on the map for
another one, and "Entregado". Ctrl+C stops the simulator.

To see "Actualizando…", stop the simulator during the trip and wait 30 s, or set the browser offline.

To see changes at once, with the stack running:

```powershell
npx nx run web:serve   # http://localhost:3000
```

Open http://localhost:3000/servidor first and save `http://localhost:8088`. That screen exists only under
`next dev`; `scripts/check-build.mjs` fails if a build has it.

There, every product shows the drawing and not its photo: Kong sends `Cross-Origin-Resource-Policy: same-origin`, so a page
of `localhost:3000` cannot show the photos of `localhost:8088`. Open http://localhost:8088 to see them.

## Tests

```powershell
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue
npx nx run-many -t lint typecheck test build -p web
npx playwright install chromium
npx nx run web:e2e      # needs the web profile, the test stores and the simulators below
```

The test stores come with a second file, `-f deploy/compose/docker-compose.e2e.yml`, as
[`apps/e2e-tests/README.md`](../e2e-tests/README.md#run-locally-powershell) explains. The orders that no courier must take
are of `e2e-no-couriers`, and its owner and staff attend them.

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

`e2e/merchant.spec.ts` also needs the couriers of the store of the demonstration, as in CI. In another PowerShell:

```powershell
$env:MQTT_USERNAME = 'bm-dev'; $env:MQTT_PASSWORD = 'dev_mqtt'
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 20 -mode accept -prefix sim-courier `
  -center "-0.1807,-78.4678" -radius-km 1.5 -leg-duration 3s
```

The tests share the stores: each one looks for its own order by id, and the ones that must not get a courier are
of `e2e-no-couriers`, far from all of them. `e2e/products.spec.ts` changes the stock of `e2e-stock`, with one product for each
size of the screen.

## Image and deployment

`npx nx run web:docker-build`. nginx 1.30 as user 101 on 8080, for amd64 and arm64.

- `/health/live` and `/health/ready`. Files under `/_next/static` are cached for one year; pages, never
  without asking.
- `/api/*` and `/ws/*` that no route of Kong takes get a 404 in JSON, never a page.
- CSP without `'unsafe-inline'`: `scripts/csp-hashes.mjs` writes the hashes of the inline scripts of each
  page. No HSTS and no `upgrade-insecure-requests`, which would break the HTTP environments.
- Helm: `infra/helm/bm-service` with `infra/helm/values/academy/web.yaml` (limit 64 MiB). Its route `/`
  has no methods, or Kong would prefer it over the API routes that list none.
