# inventory-service

Inventory bounded context (ADR-017): how many units of each product a store has, and which ones are set aside for an
order until it is paid. Java 21, Spring Boot 3.5, hexagonal architecture, PostgreSQL schema `inventory` (role
`svc_inventory`) and a transactional outbox to the Kafka topic `inventory-events`.

With many orders at once for the same product, it never sets aside more than there is.

When an order is cancelled or rejected, it gives its units back by itself, from the events of the order. `order-command-service`
reserves when it creates an order, and confirms when `payment-service` charges it.

## Architecture (hexagonal)

```
ec.barriomarket.inventory
├── domain        Reservation (the table of states), StockLines, StockLevel, StockMovement, AvailableUnits;
│                 events and exceptions. No framework imports (ArchUnit)
├── ports
│   ├── in        ReserveStock, ConfirmStock, ReleaseStock, ExpireReservation, GetInventory, AdjustStock,
│   │             MarkSoldOut
│   └── out       ReservationRepository, StockRepository, ServerClock, StockEventPublisher
├── application   One service per use case, without Spring
└── adapters
    ├── in/grpc            InventoryGrpcService, the server and its limits (CallLimits, CallObserver)
    ├── in/rest            InventoryController, RequestDeadline, TenantResolver, ProblemDetailsAdvice, OpenAPI
    ├── in/messaging       OrderEventsListener (order-events)
    ├── in/scheduling      ExpirationJob
    ├── out/persistence    JDBC repositories (JdbcClient; no JPA) and the clock of PostgreSQL
    ├── out/messaging      Avro mapper and outbox publisher (libs/java/outbox)
    ├── out/metrics        ExpirationMeter
    └── config             wiring and Transactional*UseCase decorators (READ COMMITTED, 2 s)
```

## Stock

Each row is a product (SKU) of a store: `on_hand` units, of which `reserved` are set aside. The available ones are the
difference, or none while the store has the product marked as sold out (`sold_out`). A product without a row has none. Two `CHECK` constraints refuse a negative reserve and one above the units
on hand.

Flyway seeds 1000 units of every product of the three demonstration stores. `FlywayMigrationIT` compares them with
`apps/catalog-cms/src/seed/stores.json`. La Espiga is the tenant of `DEMO_TENANT_ID`.

## gRPC

`barriomarket.inventory.v1.InventoryService` ([proto](../../libs/contracts/proto/barriomarket/inventory/v1/inventory.proto)),
port 9090. Only the pods of the cluster reach it: Kong has no route.

| Call | What it does |
|---|---|
| `ReserveStock` | Sets every line of the order aside for 15 minutes, or none. Without enough stock it says which products fall short and how many are left |
| `ConfirmStock` | Takes the units out of the store |
| `ReleaseStock` | Gives the units back, also after a confirmation. An unknown order is recorded: its reservation is refused if it arrives later |

The three are idempotent. Business results are values of the response. The complete table of states is in
[ADR-017](../../docs/adr/ADR-017-flujo-de-compra.md#implementación-bm-60).

| Status | When | Repeat |
|---|---|---|
| `INVALID_ARGUMENT` | Not a UUID; not 1 to 100 lines; a repeated SKU, or one that is not 1 to 64 characters; a quantity that is not 1 to 9999 | No |
| `ALREADY_EXISTS` | The same order with another store or other lines | No |
| `UNAVAILABLE` | It could not finish in time | Yes |

### Time of a call

**Every call is answered in less than 3 seconds, except perhaps the first one after a pod starts:** it runs code for the
first time before its time starts to count, and can take somewhat longer on a slow machine. Callers use a deadline of 3 s,
so that one may end with `DEADLINE_EXCEEDED`; it can be repeated like any other.

| Limit | Value |
|---|---|
| Wait for a connection of the pool | 1 s |
| Transaction, with every wait for a lock | 2 s |
| The whole call, from when its headers reach the service, whatever happens | 2.5 s |
| Calls in progress; the next ones are refused at once | 100 |

`UNAVAILABLE` does not say if the operation was done: the work of a call out of time can still end. Repeating the same
call is safe and gives the final result; releasing the order is safe too.

### Transport

`grpc-okhttp`, which the Java clients already use: no native libraries. gRPC marks its server as experimental, so
`InventoryGrpcServerTest` checks on a real socket what the service needs of it: 20,000 calls from 80 threads, the renewal
of connections by age without losing a call, and a shutdown that waits for the calls in progress.

## Concurrency

- Every operation locks the row of the order first, and then its products with `ORDER BY sku FOR UPDATE`. Two orders with
  the same products never block each other.
- The clock is the one of PostgreSQL, the only one that all the replicas share. It is read with `clock_timestamp()` once
  the lock is held: `now()` is the start of the transaction, and after a wait it would accept an expired reservation.
- Every replica looks for expired reservations every 5 s, with `FOR UPDATE SKIP LOCKED` and one transaction for each. An
  expired reservation cannot be confirmed, even before that.

- The mark of a sold-out product is in the same row that a reservation locks, so an order sees it or comes before it.
- `updated_at` is the moment of the write, with the lock held, and always later than the last one of its row, also if the clock of the server goes back. The web keeps the newest of two answers by it.

`StockConcurrencyIT` fails without the `FOR UPDATE`.

## API

Through Kong, `/api/v1/inventory` ([openapi.yaml](openapi.yaml), also in `/docs/api`). The store of a merchant comes from
the token.

| Request | Who |
|---|---|
| `GET /api/v1/inventory` | `TENANT_OWNER`, `TENANT_STAFF` |
| `PUT /api/v1/inventory/{sku}` with `{"available": 0..9999, "expectedAvailable": n}` | `TENANT_OWNER` |
| `PUT /api/v1/inventory/{sku}/sold-out` with `{"soldOut": true}` | `TENANT_OWNER`, `TENANT_STAFF` |
| `GET /api/v1/inventory/stores/{storeId}/availability` | `CUSTOMER` |

`PUT` sets the units for sale. The server adds the ones that are set aside, so it never breaks a reservation, and
repeating it gives the same result. `expectedAvailable` is optional: if the units are not those any more, nothing changes
and the answer is `409`, `code: STOCK_CHANGED`, with `available`. Any other group gets `403`. Errors are RFC 9457 problem details; a request
without a result in time is `503` with `Retry-After` and `code: INVENTORY_UNAVAILABLE`.

**Sold out.** The mark stops new reservations and keeps the units: taking it away sells them again. Orders that are
reserved or paid go on. `PUT` of the units does not change it. A product without stock registered cannot be marked: `404`,
`code: STOCK_NOT_REGISTERED`.

**What a customer reads.** For each product of the store, `unitsLeft`: 0 is sold out, 1 to 5 are the ones that are left, and
without the field there are more. A product that is not in the list cannot be bought. It does not say why something is sold
out. It is read from the database each time; the order decides.

A request has 2.5 s (`inventory.request.timeout`), counted from when it reaches the controller. **Its answer takes less than
3 seconds, except perhaps the first one after a pod starts**, which can take somewhat longer on a slow machine. There are
100 in progress at most; the next ones get the same `503` at once.

**A `503` to a `PUT` does not say if the change was stored.** Wait for `Retry-After`, and read the stock again before changing
it.

| When the time is over | What happens to the change |
|---|---|
| It was still waiting for a connection | It never starts, so it cannot overwrite what the owner saves later |
| Its transaction had started | It goes on, and may be stored after the answer |

Regenerate `openapi.yaml` with `./mvnw verify -pl :inventory-service -am -Dopenapi.regenerate=true`.

## Events

Topic `inventory-events`, key `tenantId`, 6 partitions, 7 days. Avro in `libs/contracts/avro/inventory`.

| Event | When | Besides `eventId`, `orderId`, `tenantId`, `occurredAt` |
|---|---|---|
| `StockReserved` | The units are set aside | `expiresAt` |
| `StockConfirmed` | They leave the store | |
| `StockReleased` | They are for sale again | `reason`: `RELEASED` or `EXPIRED` |

Releasing an unknown order publishes nothing. Nobody consumes the topic.

### Orders that are closed

It consumes `order-events` with the group `inventory-service-orders`, from the beginning the first time.

| Event | What it does |
|---|---|
| `OrderCancelled`, `OrderRejected` | The same as `ReleaseStock`: the units are for sale again, also if they were confirmed |
| Any other | Nothing |

- **A repeated or late event changes nothing.** One that arrives before the reservation leaves the order as released, and
  the reservation is refused.
- **PostgreSQL or Apicurio down:** the event is repeated until it works, and the ones after it wait.
- An event that cannot be read is skipped, by the rules of [libs/java/kafka-consumer](../../libs/java/kafka-consumer).

## Metrics

`/actuator/prometheus`. No label has a SKU or an order.

| Metric | Meaning |
|---|---|
| `inventory_operations_total{operation, result}` | gRPC calls by result (`reserved`, `insufficient_stock`, `unavailable`...) |
| `inventory_operation_seconds{operation}` | Time until the answer |
| `inventory_reservations_expired_total` | Reservations closed because their time was over |
| `inventory_order_events_skipped_total{topic,reason}` | Order events that were lost: `undeserializable` or `invalid` |
| `outbox_*` | The ones of `libs/java/outbox` |

**Any increase of `inventory_order_events_skipped_total` needs a person.** The `WARN` has the topic, the partition and the
offset. If the event was a cancellation of a confirmed order, its units stay as sold: the owner can adjust the stock.

Readiness includes the database and not Kafka: the outbox absorbs a broker outage.

## Known limits

- Up to 5 s pass from the expiration of a reservation until its units are for sale again. In that time another order can
  get `INSUFFICIENT_STOCK`.
- A product created in Strapi cannot be sold until the owner registers its stock.
- The SKU of a `PUT` is not compared with the catalog. A wrong one is stored and has no effect.
- A SKU with `/` cannot be adjusted through the API: the server refuses an encoded slash in a path. The catalog has none.
- Reservations are never deleted: they are what refuses a late one. The table grows with the orders.

## Run

| Variable | Meaning |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL (Secret `db-inventory-service` in EKS) |
| `KAFKA_BOOTSTRAP_SERVERS`, `SCHEMA_REGISTRY_URL` | Kafka and Apicurio |
| `DEMO_TENANT_ID` | Tenant of La Espiga. The service does not start without it |

```powershell
npx nx run inventory-service:test
npx nx run inventory-service:integration-test   # needs Docker
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build
```

In Compose: http://localhost:8089 (REST) and `localhost:9092` (gRPC).

The random run of `StockConcurrencyIT` prints its seed; repeat one with `-Dstock.seed=<seed>`.
