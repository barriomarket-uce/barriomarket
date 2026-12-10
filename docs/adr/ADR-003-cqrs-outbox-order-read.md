# ADR-003 — CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema `order_read`

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-16, REQ-11

## Contexto

El contexto Core Order gobierna la máquina de estados del pedido (`CREATED → PAID → ACCEPTED → PREPARING → READY_FOR_PICKUP → ASSIGNED → IN_TRANSIT → DELIVERED`, con ramas `CANCELLED` y `REJECTED`) y publica eventos de dominio que consumen Fleet, Billing, Notification y Reporting (§3.2.2, §3.5). Escribir el pedido y publicar su evento en dos sistemas distintos (PostgreSQL y Kafka) sin coordinación puede perder o duplicar eventos. Las consultas del cliente y del comercio tienen patrones de lectura distintos a los de escritura. En AWS Academy solo hay una instancia RDS PostgreSQL 16 `db.t4g.micro` y no hay OpenSearch (§13.5, ADR-013).

## Decisión

- **Escritura:** `order-command-service` persiste en el esquema `order_write` de la RDS (rol `svc_order_cmd`), con aislamiento READ COMMITTED y bloqueo optimista (`@Version`).
- **Transactional Outbox:** el pedido y el registro del evento se guardan en la misma transacción; un relevo publica los eventos en Kafka (Strimzi, ADR-005) con semántica *at-least-once*: `order-events` y `order-ready-topic` (particionado por `tenant_id`).
- **Lectura:** `order-query-service` mantiene una proyección propia en el esquema **`order_read`** de la misma RDS (rol `svc_order_qry`) mediante `PostgresOrderReadModelAdapter` (perfil Spring `academy`), con índices GIN para búsqueda por texto; el estado actual del pedido se cachea en Redis in-cluster (TTL 24 h).
- **Idempotencia de consumidores:** tabla `processed_events(event_id PK)` o clave Redis `SETNX` con TTL de 7 días.
- **Consistencia:** eventual en lectura, con objetivo de retraso de proyección p95 < 500 ms; el cliente recibe los cambios por WebSocket (ADR-006).
- **Sagas:** coreografía para el checkout (`OrderCreated → StockReserved → PaymentCaptured → OrderPaid`) con compensaciones `StockReleased` y `PaymentRefunded`.

## Alternativas consideradas

- **Modelo de lectura en Amazon OpenSearch / Elasticsearch (`order_read_idx`):** descartada. OpenSearch no está disponible en el Learner Lab y un clúster Elasticsearch in-cluster no cabe en el presupuesto de memoria de nodos t3.medium (§13.4). El esquema `order_read` conserva la separación CQRS sin un almacén adicional.
- **Modelo único CRUD para lectura y escritura:** descartada. Mezcla invariantes de la máquina de estados con consultas de listado y búsqueda, y no satisface REQ-16.
- **Publicar en Kafka directamente desde el caso de uso (dual write):** descartada. Una caída entre el commit y la publicación deja la base y los eventos inconsistentes.
- **Orquestador de sagas:** descartado por KISS; la coreografía basta para el flujo de checkout (§5.3).

## Consecuencias

**Positivas**

- Escritura del pedido y emisión del evento atómicas; ningún evento se pierde ante fallos.
- La proyección de lectura escala y evoluciona sin tocar el modelo de escritura.
- El aislamiento por esquema y rol mantiene *Database per Service* (REQ-11) dentro de la RDS única.

**Negativas**

- Consistencia eventual: la interfaz debe tolerar lecturas ligeramente desfasadas.
- Los consumidores deben ser idempotentes por la semántica *at-least-once*.
- `order_write` y `order_read` comparten la capacidad de una sola instancia `db.t4g.micro`.
- El relevo del outbox debe caber en el presupuesto de memoria del §13.4, que no reserva un clúster de Kafka Connect; el mecanismo concreto se fija al implementar `order-command-service`.
