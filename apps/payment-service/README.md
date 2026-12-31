# payment-service

Payment bounded context (ADR-017): charges the customer for their order with a simulated gateway, and gives the money
back when the order is cancelled or rejected. Java 21, Spring Boot 3.5, hexagonal architecture, PostgreSQL schema
`payment` (role `svc_payment`) and a transactional outbox to the Kafka topic `payment-events`.

An order is charged once, however many requests arrive at the same time and whatever fails in between.

`order-command-service` consumes `payment-events`: with `PaymentCaptured` it sells the reserved units and the order is PAID.

## Architecture (hexagonal)

```
ec.barriomarket.payment
├── domain        Payment (its transitions), PayableOrder and OrderState (what is known of the order), Money;
│                 events and exceptions. No framework imports (ArchUnit)
├── ports
│   ├── in        PayOrder and its two steps (StartPayment, SettlePayment), GetPayment, TrackOrder,
│   │             ResolvePayment (ClaimPayment, CompleteRefund)
│   └── out       PaymentGateway, OrderRepository, PaymentRepository, ServerClock, PaymentEventPublisher, PaymentMonitor
├── application   One service per use case, without Spring
└── adapters
    ├── in/rest            PaymentController, PaymentRequestReader (the only code that sees a card), RequestDeadline
    ├── in/messaging       OrderEventsListener (order-events)
    ├── in/scheduling      ResolvePaymentsJob
    ├── out/gateway        SimulatedPaymentGateway
    ├── out/persistence    JDBC repositories (JdbcClient; no JPA) and the clock of PostgreSQL
    ├── out/messaging      Avro mapper and outbox publisher (libs/java/outbox)
    ├── out/metrics        PaymentMetrics, PendingPaymentsGauge
    └── config             wiring and Transactional*UseCase decorators (READ COMMITTED, 2 s)
```

## API

Through Kong, `/api/v1/payments`, only for `CUSTOMER` ([openapi.yaml](openapi.yaml), also in `/docs/api`). The amount is
never in the request: it is the total of the order. Clients decide by `code`.

`POST /api/v1/payments`:

```json
{ "orderId": "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10", "card": { "number": "4242424242424242", "cvc": "123", "expiry": "12/40" } }
```

| Status | `code` | When |
|---|---|---|
| 201 | `PAYMENT_APPROVED` | Charged by this request, with `Location` |
| 200 | `PAYMENT_APPROVED` | It was already charged: the same payment |
| 202 | `PAYMENT_IN_PROGRESS` | No result yet, with `Retry-After`. Read the payment until it changes |
| 402 | `CARD_DECLINED`, `INSUFFICIENT_FUNDS` | Nothing was charged; another card can be tried |
| 409 | `ORDER_NOT_PAYABLE` | With `reason`: `CANCELLED`, `REJECTED`, `ALREADY_PAID` or `NOTHING_TO_PAY` |
| 409 | `PAYMENT_NOT_COMPLETED` | The attempt was voided before it charged; it can be tried again |
| 422 | `TEST_CARDS_ONLY` | Not a test card. It never reaches the gateway |
| 400 | `INVALID_REQUEST` | With a fixed message, which never repeats what arrived |
| 404 | `ORDER_NOT_FOUND` | Unknown, or of another customer: the same answer |
| 503 | `PAYMENT_UNAVAILABLE` | This request charged nothing and never will, with `Retry-After` |

`GET /api/v1/payments/{orderId}` gives the last attempt with `200` and one of the codes above, `PAYMENT_NOT_COMPLETED`,
`REFUND_IN_PROGRESS` or `PAYMENT_REFUNDED`. Without attempts, `404 PAYMENT_NOT_FOUND`.

- **Right after an order is created**, `404` means that its event has not arrived. Repeat for a few seconds.
- **No `Idempotency-Key`.** The order already identifies what is charged, and after a decline a repetition has to be a
  new attempt.

### Test cards

Any three digits as the CVC, and an expiry (`MM/YY`) of this month or later. The number can have spaces or hyphens.

| Number | Result |
|---|---|
| `4242424242424242` | Approved |
| `4000000000000002` | Declined |
| `4000000000009995` | Insufficient funds |
| `4000000000000119` | Charged, but the answer never arrives: the payment is resolved some 8 to 10 seconds later |

### Time of a request

**Every request is answered in less than 10 seconds**, also with a frozen database.

| Limit | Value |
|---|---|
| Wait for a connection of the pool | 1 s |
| Each of the two transactions, with every wait for a lock | 2 s |
| Answer of the gateway | 2.5 s |
| The whole request, whatever happens | 7 s |
| Requests in progress in a replica; the next ones get `503` | 32 |

Calling the gateway and giving up are one atomic decision (`ChargeGate`). A request that ran out of time before the call
answers `503` and the gateway is never called for it. After the call, any failure answers `202`: never that nothing was
charged.

## Data of the card

The number, the CVC and the expiry only exist while `PaymentRequestReader` reads the body. It turns them into one of four
`TestCard` values and nothing else goes further. The body does not go through the converters of Spring, whose logs and
errors repeat what they read. There is no column, event, metric, log or answer with them, not even the last four digits.

`CardDataIT` sends valid, invalid and malformed requests, with the logs of the service and of Spring Web in `INFO` and in
`DEBUG`, and looks for the values everywhere.

Never set `org.apache.coyote` to `DEBUG`: Tomcat writes the bytes that it receives, before any code of the service.

## A payment, step by step

1. **Store the attempt** (`PROCESSING`), with the row of the order locked.
2. **Call the gateway**, outside of any transaction and without a connection.
3. **Store the result and its event**. If the order was closed meanwhile, the charge goes on to be refunded.

The partial unique index `payments_one_active_per_order` allows one attempt per order that is not declined nor voided.
The lock only gives each request a good answer: without it there is still one charge, and without both there are several.

If something fails between two steps, the payment stays in process and nobody can start another. `ResolvePaymentsJob`,
in every replica, takes it after 8 s with `FOR UPDATE SKIP LOCKED` and asks the gateway with the id of the payment. If
the gateway does not know it, it is voided there first, so a charge that arrives late is refused. Refunds work the same
way, from the first second, and are repeated with the same key every minute at most until they are done.

The table of states and the crashes are in [ADR-017](../../docs/adr/ADR-017-flujo-de-compra.md#implementación-bm-61).

### Simulated gateway

It is behind the port `PaymentGateway`: charge, find, void and refund, idempotent by key. Its records are in a table of
its own, `simulated_gateway_charges`, that only its adapter uses (checked by `ArchitectureTest`). They outlive a restart
and are the same for every replica. It refuses to run inside a transaction of the service, because a real one would not
be part of it.

## Events

Consumes `order-events` (group `payment-service-orders`, from the beginning): `OrderCreated`, `OrderPaid`,
`OrderCancelled` and `OrderRejected`. Repeated and late events change nothing.

Publishes `payment-events`, key `tenantId`, 6 partitions, 7 days. Avro in `libs/contracts/avro/payment`.

| Event | When |
|---|---|
| `PaymentCaptured` | The order was charged |
| `PaymentRefunded` | The whole charge was given back |

Both have `eventId`, `orderId`, `tenantId`, `occurredAt`, `paymentId`, `amount` and `currency`.

## Metrics

`/actuator/prometheus`. No label has an id.

| Metric | Meaning |
|---|---|
| `payment_charges_total{result}` | Attempts with a final result: `approved`, `card_declined`, `insufficient_funds`, `voided` |
| `payment_refunds_total` | Refunds done |
| `payment_refund_failures_total` | Attempts to refund that failed and are repeated |
| `payment_pending{kind}` | Payments in process (`charge`) and refunds that are not done (`refund`) |
| `payment_pending_oldest_age_seconds{kind}` | How long the oldest one has been waiting |
| `payment_order_events_skipped_total{topic,reason}` | Order events that were lost: `undeserializable` or `invalid` |
| `outbox_*` | The ones of `libs/java/outbox` |

Every replica reports the same pending payments: use the maximum, not the sum.

**Any increase of `payment_order_events_skipped_total` needs a person.** The `WARN` has the topic, the partition and the
offset. If the event was a cancellation, that order keeps the money that was charged.

Readiness includes the database and not Kafka: the outbox absorbs a broker outage.

## Known limits

- An order that has just been cancelled can still be charged if its event has not arrived. It is refunded when it does.
- An order created more than 7 days before the first deployment is unknown: its event is no longer in Kafka.
- There is no limit of declined attempts for an order.
- Orders and payments are never deleted. The tables grow with the orders.

## Run

| Variable | Meaning |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | PostgreSQL (Secret `db-payment-service` in EKS) |
| `KAFKA_BOOTSTRAP_SERVERS`, `SCHEMA_REGISTRY_URL` | Kafka and Apicurio |

```powershell
npx nx run payment-service:test
npx nx run payment-service:integration-test   # needs Docker
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build
```

In Compose: http://localhost:8090.

Regenerate `openapi.yaml` with `./mvnw verify -pl :payment-service -am -Dopenapi.regenerate=true`. `RandomSeriesIT` prints
its seed; repeat one with `-Dpayment.seed=<seed>`.
