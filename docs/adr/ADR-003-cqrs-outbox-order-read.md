# ADR-003 — CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema `order_read`

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (relevo del outbox fijado el 2026-12-10, BM-23)
- **Requerimientos relacionados:** REQ-16, REQ-11

## Contexto

El contexto Core Order gobierna la máquina de estados del pedido (`CREATED → PAID → ACCEPTED → PREPARING → READY_FOR_PICKUP → ASSIGNED → IN_TRANSIT → DELIVERED`, con ramas `CANCELLED` y `REJECTED`) y publica eventos de dominio que consumen Fleet, Billing, Notification y Reporting (§3.2.2, §3.5). Escribir el pedido y publicar su evento en dos sistemas distintos (PostgreSQL y Kafka) sin coordinación puede perder o duplicar eventos. Las consultas del cliente y del comercio tienen patrones de lectura distintos a los de escritura. En AWS Academy solo hay una instancia RDS PostgreSQL 16 `db.t4g.micro` y no hay OpenSearch (§13.5, ADR-013).

## Decisión

- **Escritura:** `order-command-service` persiste en el esquema `order_write` de la RDS (rol `svc_order_cmd`), con aislamiento READ COMMITTED y bloqueo optimista (`@Version`).
- **Transactional Outbox:** el pedido y el registro del evento se guardan en la misma transacción. El evento queda en `order_write.outbox_events` como codificación JSON de Avro, sin contactar Kafka ni el registry. Un relevo los publica en Kafka (Strimzi, ADR-005) con semántica *at-least-once*: `OrderReadyForPickup` va a `order-ready-topic` y el resto a `order-events`. La clave es `tenant_id` y las cabeceras son `eventId`, `eventType`, `tenantId` y `correlationId`. Los esquemas se registran en Apicurio (API compatible con Confluent, `TopicRecordNameStrategy`).
- **Relevo del outbox (BM-23):** *poller* dentro de `order-command-service` (`OutboxRelay`, cada 500 ms), sin procesos adicionales. Cada ciclo es una transacción:
  1. Toma `pg_try_advisory_xact_lock(<constante>)`; si otra réplica lo tiene, sale. Así publica **una sola réplica** aunque el HPA escale a 3, y se conserva el **orden por `id`**.
  2. Bloquea las filas pendientes más antiguas (`ORDER BY id LIMIT <lote> FOR UPDATE`).
  3. Las envía con `send()` sin bloquear, con producer idempotente y `acks=all`, y hace `flush()`.
  4. Revisa los resultados en orden. Marca `published_at` hasta el primer fallo; en la fila fallida incrementa `attempts` y guarda `last_error`, y las siguientes se reintentan en el próximo ciclo (nunca se saltan).
  5. Si un `send()` lanza una excepción o devuelve un *future* ya fallido (Kafka caído), deja de enviar el resto del lote: el peor caso por ciclo es un solo `max.block.ms`.
  6. `delivery.timeout.ms` + `max.block.ms` (15 s + 5 s) se mantienen por debajo del timeout de la transacción (30 s), y se valida al arrancar.
  7. Una tarea programada borra por lotes los eventos publicados hace más de 7 días.
  8. Que Kafka no esté disponible no afecta la readiness del servicio: el outbox absorbe la caída.
- **Lectura:** `order-query-service` mantiene una proyección propia en el esquema **`order_read`** de la misma RDS (rol `svc_order_qry`) mediante `PostgresOrderReadModelAdapter` (perfil Spring `academy`), con índices GIN para búsqueda por texto; el estado actual del pedido se cachea en Redis in-cluster (TTL 24 h).
- **Idempotencia de consumidores:** tabla `processed_events(event_id PK)` o clave Redis `SETNX` con TTL de 7 días.
- **Consistencia:** eventual en lectura, con objetivo de retraso de proyección p95 < 500 ms; el cliente recibe los cambios por WebSocket (ADR-006).
- **Sagas:** coreografía para el checkout (`OrderCreated → StockReserved → PaymentCaptured → OrderPaid`) con compensaciones `StockReleased` y `PaymentRefunded`.

## Alternativas consideradas

- **Modelo de lectura en Amazon OpenSearch / Elasticsearch (`order_read_idx`):** descartada. OpenSearch no está disponible en el Learner Lab y un clúster Elasticsearch in-cluster no cabe en el presupuesto de memoria de nodos t3.medium (§13.4). El esquema `order_read` conserva la separación CQRS sin un almacén adicional.
- **Modelo único CRUD para lectura y escritura:** descartada. Mezcla invariantes de la máquina de estados con consultas de listado y búsqueda, y no satisface REQ-16.
- **Publicar en Kafka directamente desde el caso de uso (dual write):** descartada. Una caída entre el commit y la publicación deja la base y los eventos inconsistentes.
- **Orquestador de sagas:** descartado por KISS; la coreografía basta para el flujo de checkout (§5.3).
- **Relevo con Debezium / Kafka Connect (CDC sobre el WAL):** descartado. Un clúster de Kafka Connect no cabe en el presupuesto de memoria de QA (§13.4: quedan ≈ 1,4 GiB para microservicios) y exige replicación lógica en la RDS, un componente más que operar en cada ciclo efímero.
- **`SELECT … FOR UPDATE SKIP LOCKED` con varias réplicas publicando:** descartado. Reparte las filas entre réplicas que envían en paralelo, así que dos eventos del mismo pedido pueden llegar a Kafka fuera de orden. El *advisory lock* mantiene un único publicador y el orden por `id`; el rendimiento de una réplica basta para el volumen del proyecto.

## Consecuencias

**Positivas**

- Escritura del pedido y emisión del evento atómicas; ningún evento se pierde ante fallos.
- La proyección de lectura escala y evoluciona sin tocar el modelo de escritura.
- El aislamiento por esquema y rol mantiene *Database per Service* (REQ-11) dentro de la RDS única.

**Negativas**

- Consistencia eventual: la interfaz debe tolerar lecturas ligeramente desfasadas.
- Los consumidores deben ser idempotentes por la semántica *at-least-once*.
- `order_write` y `order_read` comparten la capacidad de una sola instancia `db.t4g.micro`.
- **Bloqueo en cabeza (*head-of-line*):** un evento que no se puede publicar (por ejemplo, rechazado por el registry) detiene el relevo, porque las filas siguientes no se saltan para no romper el orden. La señal es el gauge `outbox_backlog_events` (con `attempts` y `last_error` de la fila); requiere intervención manual.
- Un solo publicador limita el rendimiento del relevo al de una réplica; las demás réplicas solo atienden la API.
- La tabla `outbox_events` crece con el tráfico hasta la limpieza programada (retención de 7 días).
