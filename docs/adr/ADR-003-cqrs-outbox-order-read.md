# ADR-003 — CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema `order_read`

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (relevo del outbox fijado el 2026-12-10, BM-23; lado de lectura implementado el 2026-12-10, BM-34; rechazo de pedidos y ciclo hasta la entrega el 2026-12-25, BM-38 y BM-44; cancelación con viaje el 2026-12-26, BM-45)
- **Requerimientos relacionados:** REQ-16, REQ-11

## Contexto

El contexto Core Order gobierna la máquina de estados del pedido (`CREATED → PAID → ACCEPTED → PREPARING → READY_FOR_PICKUP → ASSIGNED → IN_TRANSIT → DELIVERED`, con ramas `CANCELLED` y `REJECTED`) y publica eventos de dominio que consumen Fleet, Billing, Notification y Reporting (§3.2.2, §3.5). Escribir el pedido y publicar su evento en dos sistemas distintos (PostgreSQL y Kafka) sin coordinación puede perder o duplicar eventos. Las consultas del cliente y del comercio tienen patrones de lectura distintos a los de escritura. En AWS Academy solo hay una instancia RDS PostgreSQL 16 `db.t4g.micro` y no hay OpenSearch (§13.5, ADR-013).

## Decisión

- **Escritura:** `order-command-service` persiste en el esquema `order_write` de la RDS (rol `svc_order_cmd`), con aislamiento READ COMMITTED y bloqueo optimista (`@Version`).
- **Transactional Outbox:** el pedido y el registro del evento se guardan en la misma transacción. El evento queda en `order_write.outbox_events` como codificación JSON de Avro, sin contactar Kafka ni el registry. Un relevo los publica en Kafka (Strimzi, ADR-005) con semántica *at-least-once*: `OrderReadyForPickup` va a `order-ready-topic` y el resto a `order-events`. La clave es `tenant_id` y las cabeceras son `eventId`, `eventType`, `tenantId` y `correlationId`. Los esquemas se registran en Apicurio (API compatible con Confluent, `TopicRecordNameStrategy`).
- **Rechazo (BM-38):** `PAID → REJECTED` publica `OrderRejected` en `order-events`, con los campos comunes y `reason`. No lleva `previousStatus` porque siempre es `PAID`. El motivo se guarda en `order_write.orders.rejection_reason`, separado de `cancellation_reason`. Si la tienda acepta y rechaza a la vez, el bloqueo optimista deja pasar una sola operación.
- **Ciclo hasta la entrega (BM-44):** `fleet-dispatch-engine` es dueño del viaje y `order-command-service`, del pedido. Este último consume `fleet-events` (grupo `order-command-service-trip-progress`) y avanza el pedido con la misma máquina de estados y la misma transacción que un comando:

  | Evento de fleet | Pedido | Evento publicado en `order-events` |
  |---|---|---|
  | `CourierAssigned` | `READY_FOR_PICKUP → ASSIGNED` | Ninguno |
  | `TripStarted` | `ASSIGNED → IN_TRANSIT` | `OrderInTransit` |
  | `TripCompleted` | `IN_TRANSIT → DELIVERED` | `OrderDelivered` |

  - **Excepción:** `ASSIGNED` es el único cambio de estado sin evento propio. Ocupa una versión, así que `orderVersion` salta de 3 a 5. `CourierAssigned` ya lo anuncia y la lectura lo deriva de ahí; un segundo evento repetiría lo mismo. A cambio, al cancelar un pedido asignado, `OrderCancelled.previousStatus` dice `ASSIGNED`; antes decía `READY_FOR_PICKUP`.
  - **Lo esperable no es un error:** un evento repetido, atrasado, de un pedido cancelado o de un pedido desconocido se registra y se salta. Así no detiene la partición. Solo se reintentan los fallos transitorios y los conflictos de versión, volviendo a cargar el pedido.
  - `occurredAt` es la hora en que `order-command-service` aplica el cambio, como en los demás eventos del pedido.
- **Cancelación con viaje (BM-45):** en `READY_FOR_PICKUP` y `ASSIGNED` el motor puede tener un viaje y un repartidor. `order-command-service` detiene primero el viaje y después cancela el pedido. El detalle está en [Cancelación de un pedido con viaje](#cancelación-de-un-pedido-con-viaje-bm-45).
- **Relevo del outbox (BM-23):** *poller* dentro de `order-command-service` (`OutboxRelay`, cada 500 ms), sin procesos adicionales. Cada ciclo es una transacción:
  1. Toma `pg_try_advisory_xact_lock(<constante>)`; si otra réplica lo tiene, sale. Así publica **una sola réplica** aunque el HPA escale a 3, y se conserva el **orden por `id`**.
  2. Bloquea las filas pendientes más antiguas (`ORDER BY id LIMIT <lote> FOR UPDATE`).
  3. Las envía con `send()` sin bloquear, con producer idempotente y `acks=all`, y hace `flush()`.
  4. Revisa los resultados en orden. Marca `published_at` hasta el primer fallo; en la fila fallida incrementa `attempts` y guarda `last_error`, y las siguientes se reintentan en el próximo ciclo (nunca se saltan).
  5. Si un `send()` lanza una excepción o devuelve un *future* ya fallido (Kafka caído, o el registro de esquemas sin responder), deja de enviar el resto del lote: cada ciclo espera como mucho una vez a cada uno.
  6. El peor caso de un ciclo queda por debajo del timeout de la transacción (40 s), y se valida al arrancar: `max.block.ms` (5 s), el registro de esquemas (5 s para conectar y 5 s para leer) y `delivery.timeout.ms` (15 s). Además, a los 5 s deja de enviar filas nuevas, porque un registro lento puede tardar en cada esquema. **Un ciclo más largo se desharía con sus eventos ya en Kafka, y el siguiente los repetiría.** Ver [Plazos del registro de esquemas](#plazos-del-registro-de-esquemas-bm-63).
  7. Una tarea programada borra por lotes los eventos publicados hace más de 7 días.
  8. Que Kafka no esté disponible no afecta la readiness del servicio: el outbox absorbe la caída.
- **Lectura:** `order-query-service` mantiene una proyección propia en el esquema **`order_read`** de la misma RDS (rol `svc_order_qry`), alimentada por `order-events`, `order-ready-topic` y `fleet-events`. El detalle está en [Lado de lectura (BM-34)](#lado-de-lectura-bm-34).
- **Idempotencia de consumidores:** la proyección es idempotente por versión (`orderVersion` del pedido y versión del trip), sin tabla `processed_events`. Los consumidores que no tengan una versión monótona usan `processed_events(event_id PK)` o una clave Redis `SETNX` con TTL de 7 días.
- **Consistencia:** eventual en lectura, con objetivo de retraso de proyección p95 < 500 ms; el cliente recibe los cambios por WebSocket (ADR-006).

### Cancelación de un pedido con viaje (BM-45)

1. **Comprobar.** Se carga el pedido y se validan propiedad, motivo y estado (`Order.checkCancellation`, las mismas reglas que usa `Order.cancel`). Una petición no permitida nunca llega al motor: un cliente no puede cancelar un viaje.
2. **Detener el viaje.** Solo en `READY_FOR_PICKUP` o `ASSIGNED`, con `CancelTrip` por gRPC (§6.3 de la propuesta, ADR-004), **sin transacción abierta ni conexión de base de datos retenida**. El pool tiene 5 conexiones: retenerlas durante la llamada pararía el servicio si el motor tarda.
3. **Cancelar el pedido** en su transacción, con el outbox.

| Respuesta del motor | Resultado |
|---|---|
| Viaje cancelado, o terminado sin repartidor | `204`; el pedido pasa a `CANCELLED` |
| Viaje `IN_TRANSIT` o `DELIVERED` | `409`; el pedido no cambia |
| *Timeout*, `UNAVAILABLE` u otro código | `503` con `code: DISPATCH_UNAVAILABLE` y `Retry-After`; el pedido no cambia |

- **Por qué primero el viaje:** el motor es el dueño del viaje y el único que sabe si el repartidor ya retiró el pedido. Al revés, el pedido quedaría cancelado con un repartidor en camino.
- **Cambios en medio:** si el pedido pasó a `READY_FOR_PICKUP` después del paso 1, o el paso 3 pierde contra otra escritura (por ejemplo, `CourierAssigned`), se repite el proceso, con un máximo de 3 intentos. Un viaje ya detenido no se vuelve a cancelar.
- **Deadline** de 1 s por intento y un solo reintento, en `UNAVAILABLE` y `DEADLINE_EXCEEDED`; `CancelTrip` es idempotente. Sin *circuit breaker*: las cancelaciones son pocas y el plazo ya acota la espera.
- **Excepción al decorador transaccional:** los demás casos de uso corren enteros en una transacción. Este usa el puerto `UnitOfWork`, con una transacción corta por paso.
- **Límite conocido:** si el viaje se canceló y el paso 3 falla del todo, el pedido queda activo sin viaje. Repetir la cancelación lo completa: el motor responde lo mismo y el pedido se cancela. No hay compensación automática, porque un viaje cancelado no se reabre.

**Plazo total (BM-66).** Aceptar, rechazar y marcar listo responden en 11,5 s como máximo; cancelar se corta a los 12,5 s. Un `503` con `code` significa que el pedido no cambió. **Sin `code`, nadie sabe si el cambio se guardó:** puede guardarse después. La web espera, lee el pedido y dice lo que hay antes de dejar repetir; nunca repite sola. Si el viaje ya se detuvo y el pedido sigue activo, la web pide cancelar otra vez, y eso lo completa.

### Lado de lectura (BM-34)

- **Tabla única desnormalizada** `order_read.orders`, una fila por pedido: datos del pedido (líneas en `jsonb`, importes, pickup y dropoff), `order_status` y `order_version`, asignación (`courier_id`, `trip_id`, `trip_version`, `assigned_at`, falla de despacho) y el instante de cada transición. Acceso con `JdbcClient` de Spring, sin JPA: la tabla es un documento por pedido y no hay grafo de entidades. Migraciones con Flyway (`create-schemas=false`; esquema y rol los crea `bm-schemas.sql`).
- **Aplicación de un evento:** una transacción READ COMMITTED por evento. `INSERT … ON CONFLICT DO NOTHING` crea la fila si falta, `SELECT … FOR UPDATE` la bloquea, el dominio (`OrderView`) aplica la regla y la fila se guarda solo si cambió. El bloqueo serializa los tres consumidores, que pueden tocar el mismo pedido a la vez desde particiones distintas, así que la comparación de versión es atómica.
- **Reglas** (en el dominio, probadas con las 120 permutaciones de llegada hasta la asignación, las 5.040 del ciclo completo hasta la entrega y las 24 de un rechazo repetido):
  1. Los hechos inmutables (datos de `OrderCreated` y el instante de cada transición) se completan si faltan, en cualquier orden de llegada.
  2. El estado del pedido cambia solo si el `orderVersion` del evento es mayor que el guardado. Los eventos repetidos o atrasados no cambian nada.
  3. Los eventos de fleet cambian solo las columnas de asignación, y solo con una versión de trip mayor. Nunca tocan las columnas del pedido.
  4. El estado expuesto es **derivado**: `ASSIGNED` si el estado del pedido es `READY_FOR_PICKUP` y hay repartidor; si no, el estado del pedido. Un pedido `CANCELLED` o `REJECTED` nunca pasa a `ASSIGNED`, y un `CourierAssigned` que llega antes del `OrderReadyForPickup` se refleja cuando llega este.
  5. `OrderRejected` sigue las reglas 1 y 2: completa `rejection_reason` y `rejected_at` si faltan, y el estado pasa a `REJECTED` según `orderVersion`. El cliente dueño del pedido lee el motivo en la API.
  6. `IN_TRANSIT` y `DELIVERED` salen de `order-events` y siguen las reglas 1 y 2: completan `in_transit_at` y `delivered_at`. El repartidor sigue visible. `TripStarted` y `TripCompleted` se ignoran, para que el estado tenga una sola fuente.
  7. `DispatchFailed` se guarda como dato (motivo, ofertas e instante); no cambia el estado.
  8. Un evento de fleet que llega antes de `OrderCreated` crea una **fila parcial** (sin cliente). La API nunca la devuelve (404), y `OrderCreated` la completa sin pisar la asignación.
- **Consumidor:** grupo propio `order-query-service-projection`, `auto.offset.reset=earliest` y commit manual. Qué se salta y qué se reintenta está en [Errores de los consumidores](#errores-de-los-consumidores-bm-44).
- **API:** `GET /api/v1/orders/{id}` y `GET /api/v1/orders` con filtros de estado y rango de fechas y paginación **keyset** por `(created_at DESC, order_id DESC)`, con un cursor opaco. Un `CUSTOMER` ve solo sus pedidos y `TENANT_OWNER`/`TENANT_STAFF` los de su tenant. Lo que el lector no puede ver responde 404, igual que lo inexistente. Kong enruta los GET a este servicio y el resto de métodos a `order-command-service` (ADR-010).
- **Índices:** `(tenant_id, status, created_at DESC, order_id DESC)` para el filtro por estado, `(tenant_id, customer_id, created_at DESC, order_id DESC)` para la lista del cliente y `(tenant_id, created_at DESC, order_id DESC)` para la lista sin filtro del comercio. Este último no estaba en la tarea, pero sin él la consulta más común del comercio recorrería el índice por estado.

### Errores de los consumidores (BM-44)

La librería `libs/java/kafka-consumer` fija la regla para `order-command-service` (`tenant-events` y `fleet-events`), `order-query-service`, `payment-service` e `inventory-service` (`order-events`). `tracking-service`, en Go, sigue la misma:

| Fallo | Qué se hace |
|---|---|
| Datos corruptos | Se salta, con WARN |
| Esquema que el registry no conoce (404) | Se pregunta 10 veces más, una por segundo. Si sigue igual, se salta, con WARN |
| Otra respuesta 4xx definitiva | Se salta, con WARN |
| Registry inaccesible: conexión fallida, *timeout* o respuesta 5xx | Se reintenta sin límite |
| Cualquier otro error (base caída, conflicto de versión) | Se reintenta sin límite (backoff de 0,5 s a 30 s) |

- **Por qué se reintenta el registry caído:** antes, cualquier error al leer el esquema contaba como registro corrupto. Una caída breve de Apicurio habría saltado eventos válidos, y un `TripCompleted` perdido deja el pedido en `IN_TRANSIT` para siempre.
- **Apicurio guarda los esquemas en Kafka (BM-62).** Antes los tenía en memoria: tras un reinicio, los ids anteriores no volvían a existir y los eventos pendientes se saltaban, también una cancelación. Con el almacenamiento `kafkasql` los lee otra vez al arrancar, con los mismos ids.
- **Por qué el 404 se repite antes de saltarlo:** Apicurio empieza a responder hasta 0,5 s antes de terminar esa lectura, y en ese momento da 404 a esquemas que sí existen. En EKS no recibe tráfico hasta terminar, pero en Compose y en kind sí.
- **Por qué se termina saltando:** un esquema que de verdad no existe bloquearía la partición para siempre. Solo puede pasar si se pierde Kafka, y con él también los eventos.
- `fleet-dispatch-engine` no salta un 404: lo repite sin límite.
- Cada caso tiene una prueba unitaria. Una de integración corta el registry, lo recupera y comprueba que el evento se aplica.

### Plazos del registro de esquemas (BM-63)

El cliente Java de Confluent espera 60 s por respuesta y reintenta 3 veces por su cuenta. Con un registro que acepta la conexión y no responde:

| Relay, una sola solicitud sin respuesta | Antes | Ahora |
|---|---|---|
| Duración del ciclo | 61,0 s | 5,0 s |
| Transacción | Vencida a los 30 s y deshecha | Guarda lo enviado antes del fallo |
| Eventos en Kafka | Los ya enviados, **dos veces** | Cada uno una vez y en orden |

- **Plazos:** 5 s para conectar, 5 s para leer y `max.retries: 0`, en los productores y consumidores de los cinco servicios Java. Con 5 s y los 3 reintentos, el relay aún podría esperar más de 20 s. Ya reintentan el relay, en el ciclo siguiente, y los consumidores, sin límite y sin saltar el evento.
- **Arranque lento:** con el registro cerrado, después con 503 y después tardando 3 s por respuesta, todo se publica una vez y en orden.
- **Go no tenía el problema:** su cliente corta a los 10 s y no reintenta solo. Cada intento de `tracking-service` tiene 5 s, y cada ciclo del relay de `fleet-dispatch-engine`, 20 s.
- **Cómo apareció:** Functional Tests falló con un ciclo de 61 s y 8 eventos publicados dos veces. No se sabe por qué Apicurio dejó esa solicitud sin respuesta. El relay sigue siendo de entrega al menos una vez: los consumidores descartan repetidos.
- Lo prueban `RegistryOutageIT` y `FleetEventsConsumerIT`.

### Métricas del lado de lectura y gate de REQ-16

| Métrica | Mide | Uso |
|---|---|---|
| `order_projection_lag_seconds{topic}` | Del *timestamp* del registro Kafka al commit de la proyección | **Gate de release:** p95 < 500 ms |
| `order_projection_end_to_end_seconds{topic}` | Del `occurredAt` del evento (commit en `order_write`) al commit de la proyección | Solo se reporta en el *job summary* |

Las dos son histogramas con *buckets* fijos de 5 ms a 10 s, registradas después del commit e interpoladas como `dispatch_assignment_seconds`.

**Por qué el gate usa la primera:** mide solo el tramo que controla este servicio (consumo, transacción y commit), igual que `dispatch_assignment_seconds` en fleet. La segunda suma la espera del relevo del outbox de `order-command-service`: hasta un ciclo de 500 ms más el envío. Con ella, el objetivo de 500 ms dependería de un parámetro de otro servicio y fallaría por diseño aunque la proyección fuera instantánea. Se reporta para ver el retraso que percibe el usuario. Si su p95 supera 1 s, se anota en `docs/PROGRESS.md` como dato para decidir si se baja el intervalo del relevo.
- **Sagas:** coreografía para el checkout (`OrderCreated → StockReserved → PaymentCaptured → OrderPaid`) con compensaciones `StockReleased` y `PaymentRefunded`.

## Alternativas consideradas

- **Modelo de lectura en Amazon OpenSearch / Elasticsearch (`order_read_idx`):** descartada. OpenSearch no está disponible en el Learner Lab y un clúster Elasticsearch in-cluster no cabe en el presupuesto de memoria de nodos t3.medium (§13.4). El esquema `order_read` conserva la separación CQRS sin un almacén adicional.
- **Modelo único CRUD para lectura y escritura:** descartada. Mezcla invariantes de la máquina de estados con consultas de listado y búsqueda, y no satisface REQ-16.
- **Publicar en Kafka directamente desde el caso de uso (dual write):** descartada. Una caída entre el commit y la publicación deja la base y los eventos inconsistentes.
- **Búsqueda por texto con índices GIN (`pg_trgm`/`tsvector`) en `order_read`:** no se implementa (YAGNI). Ningún requerimiento ni historia pide buscar pedidos por texto; los listados se filtran por estado y fechas. Se agrega con una migración si aparece el caso de uso.
- **Caché Redis del estado del pedido (TTL 24 h):** no se implementa (YAGNI). La lectura por clave primaria en `order_read` ya responde en milisegundos, y una caché añadiría invalidación y otro camino de consistencia eventual.
- **`processed_events` o `SETNX` en la proyección:** no se usa. La condición de versión bajo el bloqueo de la fila ya hace idempotente cada evento, sin una escritura extra por evento.
- **`PostgresOrderReadModelAdapter` con JPA (diseño de referencia):** sustituido por `JdbcOrderViewStore` con `JdbcClient`. La proyección necesita `INSERT … ON CONFLICT`, `FOR UPDATE` y consultas *keyset* dinámicas; con JPA serían consultas nativas de todos modos.
- **Gate de REQ-16 sobre el tiempo de extremo a extremo (`occurredAt` → proyección):** descartado; ver [Métricas del lado de lectura](#métricas-del-lado-de-lectura-y-gate-de-req-16).
- **Cancelar el viaje al consumir `OrderCancelled` en el motor:** descartado. El pedido ya estaría cancelado cuando el motor descubriera que el repartidor lo retiró, y el dueño no recibiría el rechazo.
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
- Un GET justo después de un comando puede devolver 404 o el estado anterior. Se documenta en el OpenAPI y en el README de `order-query-service`, y los clientes (E2E y smoke) consultan con sondeo.
- **Un tipo de evento nuevo exige desplegar primero a sus consumidores.** Un `order-query-service` sin la clase `OrderRejected` no puede deserializar el evento, así que lo salta y el pedido queda en `PAID` en la lectura. En una actualización gradual, `order-query-service` va antes que `order-command-service` y este, antes que `fleet-dispatch-engine` (BM-44: `OrderInTransit` y `OrderDelivered` primero en la lectura; `TripStarted` y `TripCompleted` primero en los comandos). QA y PROD se crean de cero con el mismo tag, así que hoy no les afecta. BM-45 invierte el orden de los dos últimos: `fleet-dispatch-engine` va antes que `order-command-service`, porque sin su servidor gRPC cancelar un pedido listo responde 503.
- Un error transitorio persistente (por ejemplo, la RDS caída) detiene la partición afectada hasta que se recupera. Es preferible a perder eventos, y se ve en el aumento de `order_projection_lag_seconds`.
