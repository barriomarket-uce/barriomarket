# ADR-017 — Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16

## Contexto

- `POST /api/v1/orders` aceptaba el precio, el envío, el descuento y la ubicación de la tienda que enviaba el cliente. Quien alterara la solicitud decidía cuánto pagaba (corregido en BM-58).
- No había stock: se podía pedir cualquier cantidad de cualquier producto. El servicio existe desde BM-60; los pedidos lo usan desde BM-62.
- El pago era un paso de demostración: el dueño de la tienda llamaba a `payment-confirmation`, y el cliente no podía pagar. `payment-service` existe desde BM-61; el cobro mueve el pedido desde BM-62, que retiró ese paso.
- El Sprint 4 trae `catalog-service`, `inventory-service` y `payment-service`, así que la compra pasa a depender de cuatro servicios que pueden fallar por separado.

## Decisión

**1. El servidor calcula el pedido**

- El cliente envía la tienda, los productos con su cantidad y su dirección. Nada más.
- El precio, el envío y la ubicación de la tienda salen del catálogo.
- Los precios incluyen IVA, sin desglose.
- El envío es fijo por tienda.

**2. Tienda cerrada**

- Se ve, con sus productos, pero no acepta pedidos.

**3. Stock**

- Se reserva al crear el pedido, durante 15 minutos.
- Sin pago en ese plazo, el pedido se cancela y el stock se libera.

**4. Pago**

- Solo `payment-service` confirma un pago. Se retira `payment-confirmation`.
- La pasarela es simulada y está detrás de un puerto, para poder cambiarla por una real.
- Nunca se guarda un número de tarjeta.

**5. Reembolso**

- Es total y automático cuando se rechaza o se cancela un pedido pagado.

**6. Quién manda sobre el estado**

- `order-command-service` sigue siendo dueño del estado del pedido (ADR-003).
- Si el pago llega con el pedido vencido, se reembolsa.

**Qué no fija este ADR.** Los contratos, eventos y mensajes exactos se deciden en su tarea: BM-58 (pedido), BM-60 (stock), BM-61 (pago) y BM-62 (flujo completo).

## Implementación (BM-58)

**Solicitud.** `POST /api/v1/orders` recibe `tenantId`, `lines [{productId, quantity}]` y `deliveryAddress`. `productId` es el SKU. De 1 a 100 líneas, sin repetir producto, y de 1 a 20 unidades por línea. Un campo de más se ignora. El descuento sigue en el dominio, la base y el evento, siempre en 0.

**De dónde sale cada dato.** Nombre, precio, envío y punto de recogida salen de `CatalogService.GetStoreProducts` (gRPC). El pedido guarda su copia: un cambio posterior del catálogo no lo toca.

**Rechazos.** Cada uno lleva un `code` estable. Ninguno guarda un pedido ni un evento.

| Caso | Estado | `code` | Datos |
|---|---|---|---|
| Solicitud o `Idempotency-Key` no válida | 400 | `INVALID_REQUEST` | |
| La tienda no está en el catálogo | 404 | `STORE_NOT_FOUND` | |
| Tienda cerrada | 409 | `STORE_CLOSED` | `opensAt`, si vuelve a abrir |
| Productos inexistentes o agotados | 409 | `PRODUCTS_UNAVAILABLE` | `unknownProducts`, `soldOutProducts` |
| Tienda suspendida | 409 | `STORE_SUSPENDED` | |
| Clave usada con otro contenido | 422 | `IDEMPOTENCY_KEY_REUSED` | |
| El catálogo no responde o responde algo no válido | 503 | `CATALOG_UNAVAILABLE` | `Retry-After` |

**`Idempotency-Key`.** Cabecera obligatoria, un UUID por pedido que se quiere hacer. Vale por cliente.

- Se guarda en la fila del pedido, con una huella de su contenido (SHA-256), y `UNIQUE (customer_id, idempotency_key)`. Por eso un rechazo no gasta la clave y no hay nada que limpiar. Los pedidos anteriores tienen las dos columnas nulas.
- La repetición se resuelve antes de consultar el catálogo: responde aunque la tienda haya cerrado o el catálogo esté caído.
- Con envíos simultáneos, decide la restricción única: el que pierde lee el pedido ganador en otra transacción.
- La huella separa los campos sin ambigüedad. No cambia con el orden de las líneas ni con un campo ignorado.

**Llamada al catálogo.** Sin transacción y sin ocupar una conexión: el pool es de 5.

- **Plazo:** 3 s por intento y un reintento. Con Strapi lento y sin copia, `catalog-service` tarda hasta 2,5 s (2 s de Strapi y dos esperas de 250 ms de Redis); con menos plazo se cortaría una respuesta que ya llega. El peor caso, 6 s, cabe en los 15 s que espera la web.
- El catálogo no entra en el readiness: sin él, los pedidos ya creados siguen su curso.

**Web.** Guarda la clave con la solicitud exacta y la tienda, y sobreviven a una recarga.

- Tras un resultado desconocido repite la misma solicitud, diga lo que diga el catálogo (BM-59). Solo una respuesta del servicio para esa clave lo resuelve: una sesión vencida, el límite de Kong o la red lo dejan como desconocido.
- Si el usuario cambia el contenido, la clave es nueva y podría haber dos pedidos. La app lo avisa.

**Descartado**

- **Tabla aparte para las claves:** hay que limpiarla, y la clave quedaría separada del pedido que protege.
- **Comprobar antes de insertar, sin restricción única:** dos envíos simultáneos pasan la comprobación.
- **Rechazar los campos de más:** un cliente viejo dejaría de funcionar sin ganar seguridad.

## Implementación (BM-60)

`inventory-service` guarda el stock por tienda y SKU: las unidades físicas y las reservadas. Lo disponible es la diferencia, y un producto sin registrar tiene 0. Todavía nadie reserva ni confirma al comprar: lo conecta la segunda parte de BM-62. Liberar por evento ya funciona ([BM-62, primera parte](#implementación-bm-62-primera-parte)).

**Operaciones.** `InventoryService` (gRPC, sin ruta en Kong): `ReserveStock`, `ConfirmStock` y `ReleaseStock`, por `order_id` e idempotentes. Reservar es todo o nada. La tabla cubre todos los casos. "Vencida" es una reserva sin confirmar cuya hora ya pasó, la haya visto la limpieza o no.

| Estado actual | Operación | Resultado | Estado final | Físico | Reservado | Evento |
|---|---|---|---|---|---|---|
| Sin registro | Reservar, alcanza | `RESERVED` + hora | `RESERVED` | = | + | `StockReserved` |
| Sin registro | Reservar, falta | `INSUFFICIENT_STOCK` + SKU | Sin registro: se puede reintentar | = | = | — |
| Sin registro | Confirmar | `NOT_FOUND` | Sin registro | = | = | — |
| Sin registro | Liberar | `NOT_RESERVED` | `RELEASED`, sin tienda ni líneas | = | = | — |
| `RESERVED` vigente | Reservar lo mismo | `RESERVED`, misma hora | `RESERVED` | = | = | — |
| `RESERVED` vigente | Confirmar | `CONFIRMED` | `CONFIRMED` | − | − | `StockConfirmed` |
| `RESERVED` vigente | Liberar | `RELEASED` | `RELEASED` | = | − | `StockReleased` (`RELEASED`) |
| Vencida | Reservar lo mismo, confirmar o liberar | `EXPIRED` | `EXPIRED` | = | − | `StockReleased` (`EXPIRED`) |
| Vencida | Limpieza | — | `EXPIRED` | = | − | `StockReleased` (`EXPIRED`) |
| `CONFIRMED` | Reservar lo mismo | `ALREADY_CONFIRMED` + hora | `CONFIRMED` | = | = | — |
| `CONFIRMED` | Confirmar | `CONFIRMED` | `CONFIRMED` | = | = | — |
| `CONFIRMED` | Liberar | `RELEASED` | `RELEASED` | + | = | `StockReleased` (`RELEASED`) |
| `RELEASED` | Reservar lo mismo, confirmar o liberar | `RELEASED` | `RELEASED` | = | = | — |
| `RELEASED` sin líneas | Reservar cualquier contenido o confirmar | `RELEASED` | `RELEASED` | = | = | — |
| `RELEASED` sin líneas | Liberar | `NOT_RESERVED` | `RELEASED` | = | = | — |
| `EXPIRED` | Reservar lo mismo, confirmar o liberar | `EXPIRED` | `EXPIRED` | = | = | — |
| Cualquiera con líneas | Reservar otro contenido | Error `ALREADY_EXISTS` | Igual | = | = | — |
| (stock) | El dueño ajusta a N | 200 | — | reservado + N | = | — |

**Confirmar con `EXPIRED`, `RELEASED` o `NOT_FOUND`** significa que no hay unidades para ese pedido: BM-62 debe reembolsar.

**Plazo: 3 s.** Toda llamada responde en menos de 3 s, y ese es el plazo que debe usar quien llama. El servidor corta a los 2,5 s, sumadas la espera de conexión (1 s) y la de bloqueos (2 s). `UNAVAILABLE` deja el resultado como desconocido: se repite la misma llamada o se libera el pedido, y las dos son seguras.

**Bloqueos.** Una transacción por operación: primero la fila del pedido y después las del stock, siempre por orden de SKU. Dos pedidos con los mismos productos no se bloquean entre sí. Además, la base rechaza un reservado negativo o mayor que lo físico.

**Liberar y reservar a la vez.** Si la liberación de un pedido desconocido encuentra la reserva que se acaba de guardar, la vuelve a leer y la libera. En el otro orden, la reserva encuentra `RELEASED` y no aparta nada.

**Hora: la de PostgreSQL.** Los relojes de los pods pueden diferir, y la base es la única que comparten todas las réplicas. Se lee con `clock_timestamp()` cuando ya se tiene el bloqueo: `now()` es el inicio de la transacción y, tras una espera, dejaría confirmar una reserva vencida.

**Vencimiento.** Cada réplica revisa cada 5 s, con `FOR UPDATE SKIP LOCKED` y una reserva por transacción. Confirmar y vencer necesitan la misma fila: la segunda ve el resultado de la primera.

**Eventos.** Tópico `inventory-events`, clave `tenantId`, 6 particiones y 7 días. No llevan las líneas, porque `order-command-service` ya las tiene. Liberar un pedido desconocido no publica nada.

**Comercio.** `GET /api/v1/inventory` (dueño y personal) y `PUT /api/v1/inventory/{sku}` (solo el dueño), que fija lo disponible de 0 a 9999. El servidor le suma lo reservado, así que un ajuste nunca rompe una reserva.

**Límites conocidos**

- Entre el vencimiento y la limpieza pasan hasta 5 s. En ese tiempo, unas unidades ya vencidas pueden hacer que otro pedido reciba `INSUFFICIENT_STOCK`.
- Un producto creado en Strapi no se puede vender hasta que el dueño registre su stock.
- El ajuste no comprueba el SKU contra el catálogo: uno equivocado se guarda y no tiene efecto.
- Las reservas no se borran, porque son lo que rechaza una que llega tarde. La tabla crece con los pedidos.

**Para BM-62**

- **Stock de las tiendas `e2e-*`:** no tienen. Hay que dárselo antes de que sus pruebas compren.
- **Stock para las cargas:** cada pedido lleva 2 unidades de un solo producto, y el seed tiene 1000 (500 pedidos). Un ajuste llega como máximo a 9999.

  | Script | Pedidos por corrida | Unidades |
  |---|---|---|
  | `order-dispatch-load.js` | 180, la mitad en cada tienda | 180 en cada una: alcanza |
  | `prod-load.js`, `SCALE` 0.2 (QA) | 284 | 568: alcanza |
  | `prod-load.js`, `SCALE` 1 (PROD) | 1.340 | 2.680: hay que ajustar antes |
  | `hpa-load.js`, `RATE` 60 | unos 9.000 | unas 18.000: no cabe en un ajuste; hay que ajustar durante la carga o repartir los productos |

- **Agotado:** el cliente todavía no ve agotado un producto con stock 0, porque el catálogo no lo sabe.
- **`deploy/kind`** no incluye el servicio: ninguno de sus scripts lo llama todavía.

**Descartado**

- **Contador en Redis:** rápido, pero el stock y el evento quedarían en dos sitios que pueden diferir.
- **Control optimista con versión:** con muchos pedidos sobre un producto, casi todos reintentarían.
- **Vencer con la hora del pod:** una réplica adelantada liberaría una reserva que otra todavía confirma.

## Implementación (BM-61)

`payment-service` cobra el pedido con una pasarela simulada y devuelve el dinero si el pedido se cancela o se rechaza. **Hasta BM-62, un cobro aprobado no cambia el estado del pedido**: nadie consume `payment-events`.

**Pedido (copia local).** Sale de `order-events` y solo guarda id, tienda, cliente, total, moneda y estado. Solo avanza: `OPEN` → `PAID` → `CANCELLED` o `REJECTED`. Un evento repetido o atrasado no cambia nada. Si el cierre llega antes que `OrderCreated`, el pedido queda guardado sin contenido y nunca admite cobro.

**Pago (una fila por intento).** La tabla cubre todos los casos. "Pedido cerrado" es `CANCELLED` o `REJECTED`.

| Pago actual | Hecho | Pago final | Respuesta | Evento |
|---|---|---|---|---|
| Ninguno, `DECLINED` o `VOIDED` | Cobrar, pedido `OPEN` | `PROCESSING`, y se llama a la pasarela | Según el resultado | — |
| Ninguno, `DECLINED` o `VOIDED` | Cobrar, pedido `PAID`, cerrado o de total 0 | Igual | 409 | — |
| `PROCESSING` | Cobrar otra vez | Igual | 202 | — |
| `PROCESSING` | La pasarela aprueba, pedido sin cerrar | `CAPTURED` | 201 | `PaymentCaptured` |
| `PROCESSING` | La pasarela aprueba, pedido ya cerrado | `REFUND_PENDING` | 409 | `PaymentCaptured` |
| `PROCESSING` | La pasarela rechaza | `DECLINED` | 402 | — |
| `PROCESSING` | La pasarela no responde | Igual: lo resuelve el proceso periódico | 202 | — |
| `PROCESSING` | La pasarela dice que la clave está anulada | `VOIDED` | 409 `PAYMENT_NOT_COMPLETED` | — |
| `PROCESSING` | Revisión: la pasarela ya tiene resultado | `CAPTURED`, `REFUND_PENDING` o `DECLINED` | — | `PaymentCaptured` si se cobró |
| `PROCESSING` | Revisión: no lo conoce, y confirma la anulación | `VOIDED` | — | — |
| `PROCESSING` | Revisión: no lo conocía, pero **el cobro entró antes que la anulación** | El resultado que devuelve la anulación: como si se hubiera consultado. Nunca `VOIDED` | — | `PaymentCaptured` si se cobró |
| `PROCESSING` | El pedido se cierra | Igual: se reembolsa al confirmarse | — | — |
| `CAPTURED` | Cobrar otra vez | Igual | 200, el mismo pago | — |
| `CAPTURED` | `OrderPaid` | Igual | — | — |
| `CAPTURED` | El pedido se cierra | `REFUND_PENDING` | — | — |
| `REFUND_PENDING` | La pasarela reembolsa | `REFUNDED` | — | `PaymentRefunded` |
| `REFUND_PENDING` | La pasarela falla | Igual: se repite con la misma clave, con una espera que crece hasta 60 s | — | — |
| `REFUND_PENDING` o `REFUNDED` | Cobrar, o un evento repetido | Igual | 409 | — |

**API.** Por Kong, solo para `CUSTOMER`. El importe nunca viene en la solicitud. El cliente decide por el `code`.

| Caso de `POST /api/v1/payments` | Estado | `code` |
|---|---|---|
| Cobrado ahora | 201 | `PAYMENT_APPROVED` |
| Ya estaba cobrado | 200 | `PAYMENT_APPROVED` |
| Sin resultado todavía | 202 | `PAYMENT_IN_PROGRESS`, con `Retry-After` |
| Rechazado; se puede intentar otra vez | 402 | `CARD_DECLINED`, `INSUFFICIENT_FUNDS` |
| El pedido no admite cobro | 409 | `ORDER_NOT_PAYABLE`, con `reason`: `CANCELLED`, `REJECTED`, `ALREADY_PAID` o `NOTHING_TO_PAY` |
| El intento se anuló antes de cobrar; se puede repetir | 409 | `PAYMENT_NOT_COMPLETED` |
| No es una tarjeta de prueba | 422 | `TEST_CARDS_ONLY` |
| Solicitud no válida, también un vencimiento pasado | 400 | `INVALID_REQUEST`, sin repetir lo recibido |
| Pedido desconocido o de otro cliente: la misma respuesta | 404 | `ORDER_NOT_FOUND` |
| Esta solicitud no cobró ni cobrará | 503 | `PAYMENT_UNAVAILABLE`, con `Retry-After` |

`GET /api/v1/payments/{orderId}` devuelve el último intento con 200 y su `code`, que también puede ser `REFUND_IN_PROGRESS` o `PAYMENT_REFUNDED`. Sin intentos, 404 `PAYMENT_NOT_FOUND`.

**Un solo cobro.** Lo asegura un índice único parcial: un pedido tiene como máximo un intento que no esté rechazado ni anulado. El bloqueo de la fila del pedido solo sirve para dar una buena respuesta a cada solicitud.

**Sin `Idempotency-Key`.** El pedido ya identifica lo que se cobra. Y tras un rechazo, repetir debe ser un intento nuevo.

**La pasarela, fuera de toda transacción.** Se guarda el intento, se llama sin ocupar una conexión y se guarda el resultado. El id del pago es su clave en la pasarela.

**Cortar o llamar es una sola decisión.** A los 7 s la solicitud se corta. Si todavía no se llamó a la pasarela, ya no se la llama y la respuesta es 503. Desde que se la llama, cualquier fallo responde 202: nunca se dice que no se cobró sin saberlo. Si no se sabe si el intento quedó guardado, tampoco se llama.

**Resultado desconocido.** Cada réplica revisa cada segundo los pagos pendientes, con `FOR UPDATE SKIP LOCKED`. La primera revisión llega a los 8 s, después del corte. Consulta a la pasarela con la clave y, si no la conoce, la anula, así un cobro atrasado se rechaza. No necesita la tarjeta. La solicitud y la revisión pueden coincidir: solo cambia un pago que siga en `PROCESSING`, con la fila bloqueada, y la segunda ve el resultado de la primera.

**Qué queda tras una caída**

| Cuándo cae | Qué queda | Cómo termina |
|---|---|---|
| Antes de guardar el intento | Nada | El cliente repite |
| Después de guardarlo, antes de cobrar | `PROCESSING`, desconocido en la pasarela | `VOIDED` |
| Después de cobrar, antes de guardar el resultado | `PROCESSING`, aprobado en la pasarela | `CAPTURED`, o reembolso si el pedido se cerró |
| Después de guardar el resultado, antes de publicar | El evento, en el outbox | Lo publica cualquier réplica |
| Entre anular y guardar | `PROCESSING`, anulado en la pasarela | `VOIDED` |
| Después de reembolsar, antes de guardar | `REFUND_PENDING` | `REFUNDED`: un solo reembolso y un solo evento |
| Al consumir un evento, antes de confirmar el offset | El cambio, guardado | El evento se repite y no cambia nada |

**Pasarela simulada.** Está detrás de un puerto con cobrar, consultar, anular y reembolsar, idempotentes por clave. Anular es atómico y devuelve el estado final de la clave. Su registro es una tabla propia que solo usa su adaptador, y se niega a funcionar dentro de una transacción del servicio. Sobrevive a un reinicio y es común a las réplicas.

**Datos de la tarjeta.** Número, CVC y vencimiento solo existen mientras se lee la solicitud, que los convierte en uno de cuatro resultados de prueba. No están en ninguna columna, evento, métrica, log ni respuesta, ni siquiera los cuatro últimos dígitos. Las tarjetas de prueba están en el [README](../../apps/payment-service/README.md#test-cards).

**Eventos.** Tópico `payment-events`, clave `tenantId`, 6 particiones y 7 días: `PaymentCaptured` y `PaymentRefunded`, con `paymentId`, importe y moneda. No hay evento de rechazo, porque nadie lo consumiría. Tampoco API de reembolso: todos los casos terminan en `OrderCancelled` u `OrderRejected`.

**Límites conocidos**

- **Un evento saltado puede dejar dinero cobrado de un pedido cancelado.** Desde BM-62, un reinicio de Apicurio ya no lo provoca: queda para un evento dañado o un esquema que no exista. Si era un `OrderCancelled`, ese pedido se queda con el cobro hasta que alguien lo revise. Se cuenta en `payment_order_events_skipped_total` y deja un `WARN` con tópico, partición y offset.
- Un pedido recién cancelado se puede cobrar si su evento aún no llegó. Se reembolsa cuando llega.
- **Tras la muerte brusca de un pod, sus eventos esperan hasta 45 s**, el tiempo en que Kafka da por muerto a un consumidor. Mientras tanto, un pedido nuevo puede dar 404 y un reembolso no empieza. Con una parada normal no pasa. Es igual en todos los consumidores del proyecto.
- Un pedido creado más de 7 días antes del primer despliegue da 404: su evento ya no está en Kafka.
- Con una tarjeta que no responde, el pago queda en proceso unos 10 s.
- No hay tope de intentos rechazados por pedido.

**Para quien cobra desde una pantalla** (la web lo hace desde [BM-63](#implementación-bm-63-pago-en-la-web))

- **Justo después de crear el pedido, un 404 se reintenta unos segundos.** Su evento tarda unos 0,5 s en llegar (medido en Compose: p95 de 0,57 s en 50 pedidos).
- Con un 202 se consulta el `GET` hasta que cambie.
- La API nunca devuelve los cuatro últimos dígitos, que el diseño muestra.
- La respuesta llega en menos de 10 s, y la web espera 15.

**Descartado**

- **Llamar a la pasarela dentro de la transacción:** una pasarela lenta ocuparía las 5 conexiones, y una real no se puede deshacer con un `ROLLBACK`.
- **Guardar la tarjeta para reintentar el cobro:** consultar y anular por clave no la necesitan.
- **Responder error cuando se agota el plazo:** el cliente pagaría otra vez algo que quizá ya se cobró.

## Implementación (BM-62, primera parte)

Un pedido que se cierra devuelve su stock sin que nadie lo pida. Reservar, cobrar y vencer los pedidos está en la [segunda parte](#implementación-bm-62-segunda-parte).

**Liberar por evento.** `inventory-service` lee `order-events` con su propio grupo, `inventory-service-orders`, desde el inicio del tópico. Con `OrderCancelled` y `OrderRejected` hace lo mismo que `ReleaseStock`: las filas "Liberar" de la tabla de [BM-60](#implementación-bm-60), también sobre lo ya confirmado. `order-command-service` no llama a inventario al cancelar.

| Caso | Qué pasa |
|---|---|
| Evento repetido | Nada: las unidades vuelven una sola vez |
| Reserva ya vencida | Nada: sus unidades ya habían vuelto |
| El evento llega antes que la reserva | El pedido queda `RELEASED`, y la reserva tardía se rechaza |
| PostgreSQL o Apicurio caído | El evento se repite hasta que funcione, y los siguientes de su partición esperan |
| El evento no se puede leer | Se salta y se cuenta en `inventory_order_events_skipped_total` |

**Los eventos ya no se pierden al reiniciar Apicurio.** Guarda los esquemas en Kafka y los recupera con los mismos ids ([ADR-005](ADR-005-kafka-strimzi-rabbitmq-operator.md)); los consumidores repiten un 404 antes de saltar el evento ([ADR-003](ADR-003-cqrs-outbox-order-read.md#errores-de-los-consumidores-bm-44)). Con el registro en memoria pasaba algo peor que perder los ids: los asignaba otra vez, y un evento viejo se leía con el esquema de otro.

**Límites conocidos**

- Si se salta la cancelación de un pedido confirmado, sus unidades quedan como vendidas. Las corrige el dueño con un ajuste.
- El contador de eventos saltados vuelve a 0 cuando el servicio se reinicia. El `WARN` queda en el log.
- Si se pierde Kafka, se pierden los esquemas y los eventos que nadie leyó.

## Implementación (BM-62, segunda parte)

`order-command-service` une la compra: aparta el stock al crear el pedido, lo vende cuando `payment-service` cobra y cancela lo que nadie paga. `payment-confirmation` ya no existe: un pedido solo llega a PAID con un `PaymentCaptured`.

### Tabla del flujo

| Pedido | Qué ocurre | Stock | Pago | Pedido queda | Evento |
|---|---|---|---|---|---|
| — | Crear, `RESERVED` | Apartado hasta `expires_at` | — | `CREATED`, con ese plazo | `OrderCreated` |
| — | Crear, `INSUFFICIENT_STOCK` | Igual | — | No existe: 409 | — |
| — | Crear, inventario no responde | Se intenta liberar; si no, vence | — | No existe: 503 | — |
| `CREATED` | `PaymentCaptured`, stock `CONFIRMED` | Vendido | Cobrado | `PAID`, con `paymentId` como referencia | `OrderPaid` |
| `CREATED` | `PaymentCaptured`, stock `EXPIRED`, `RELEASED` o `NOT_FOUND` | Libre | Reembolsado | `CANCELLED`, `RESERVATION_LOST` | `OrderCancelled` |
| `CREATED` | `PaymentCaptured`, inventario no responde | Igual | Cobrado | `CREATED`; el evento se repite | — |
| `CREATED` | Plazo cumplido | Libre | Si hubo cobro, reembolsado | `CANCELLED`, `PAYMENT_EXPIRED` | `OrderCancelled` |
| `CREATED` | Cancela el cliente o el dueño | Libre | Si hubo cobro, reembolsado | `CANCELLED` | `OrderCancelled` |
| `PAID` | La tienda acepta | Vendido | Cobrado | `ACCEPTED` | `OrderAccepted` |
| `PAID` | La tienda rechaza | Devuelto | Reembolsado | `REJECTED` | `OrderRejected` |
| `PAID` a `ASSIGNED` | Cancelación permitida (ADR-014) | Devuelto | Reembolsado | `CANCELLED` | `OrderCancelled` |
| `PAID` o posterior | `PaymentCaptured` repetido | Igual | Igual | Igual | — |
| `CANCELLED` o `REJECTED` | `PaymentCaptured` tardío | Igual | `payment-service` reembolsa solo | Igual | — |

Liberar y reembolsar no los pide nadie: `inventory-service` y `payment-service` leen `OrderCancelled` y `OrderRejected`.

### Crear el pedido

1. Leer la clave: si ya hizo un pedido, se devuelve ese.
2. Consultar el catálogo y después `ReserveStock`, sin transacción ni conexión ocupada.
3. Guardar el pedido con el `expires_at` de la reserva como plazo de pago.

**Una reserva sin pedido.** Se libera al momento solo si es seguro que el pedido no se guardó: otra solicitud ganó la clave o la base respondió con un error definitivo. Si el resultado se desconoce, no se libera: que la búsqueda por la clave no lo encuentre no prueba que no se vaya a guardar después. Decide el vencimiento.

**Suma de plazos.** La web espera 15 s y Kong tarda como mucho 1,8 s en conectar. Cada paso usa lo que queda hasta su marca, contada desde que llega la solicitud.

| Paso | Marca | Dependencia lenta | Medido |
|---|---|---|---|
| Leer la clave | 3 s | Todas las conexiones ocupadas | 1,02 s, 503 |
| | | La fila de la clave, bloqueada | 2,03 s |
| Catálogo | 6 s | — | — |
| `ReserveStock` | 9 s | Inventario no responde | 6,03 s, 503 |
| | | Catálogo lento e inventario sin respuesta | 9,27 s, 503 |
| Guardar | 12 s | Los tres pasos lentos a la vez | 9,03 s, 201 |
| | | La base deja de responder | 3,59 s |
| Corte de la solicitud | 12,5 s | Un `COMMIT` sin respuesta | 12,76 s, 503 sin `code` |

El corte no detiene el trabajo: el pedido puede guardarse después, y repetir con la misma clave lo devuelve. Por eso ese 503 no lleva `code`, y la web dice que no sabe si llegó. Desde BM-66, cancelar un pedido tiene el mismo corte y la misma regla ([ADR-003](ADR-003-cqrs-outbox-order-read.md#cancelación-de-un-pedido-con-viaje-bm-45)).

### Cobrar

- Cada réplica lee `payment-events` con el grupo `order-command-service-payments`.
- Con `PaymentCaptured` lee el pedido, llama a `ConfirmStock` sin transacción y guarda el cambio. La versión del pedido decide si otro llegó antes; entonces se vuelve a leer.
- Si inventario no responde, el evento se repite y los siguientes de su partición esperan. Nunca se salta.
- Un evento que no se puede leer se salta y se cuenta en `order_consumed_events_skipped_total`.

### Vencer

Cada 5 s, una tarea cancela los pedidos `CREATED` con el plazo cumplido, según la hora de PostgreSQL. Cada pedido va en su transacción, con `FOR UPDATE SKIP LOCKED`: las réplicas se reparten el trabajo y un pedido que falla no frena a los demás. No depende de `inventory-events`.

### Cruces

| Cruce | Cómo termina | Prueba |
|---|---|---|
| Cancelan entre `ConfirmStock` y `PAID` | Gana la primera transacción. Si gana la cancelación, el cobro se ignora, y `OrderCancelled` devuelve el stock y el dinero | `SettlementIT` |
| El plazo vence mientras se cobra | Se cancela; al conocerse el cobro, `payment-service` ve el pedido cerrado y reembolsa | `ExpirationIT`, E2E (ai) |
| El plazo vence mientras se confirma | Inventario responde `CONFIRMED` o `EXPIRED`, con su fila bloqueada. Si el vencimiento gana después de un `CONFIRMED`, `OrderCancelled` devuelve las unidades | `ExpirationIT` |
| La tienda rechaza un pedido pagado | Stock devuelto y reembolso | E2E (ag) |
| Inventario caído todo el plazo | El pedido se cancela igual. El evento repetido lo ve cerrado y avanza | `ExpirationIT` |
| Pagos caído todo el plazo | El pedido se cancela. Al volver, pagos lee los eventos en orden; un cobro pendiente se reembolsa | Por partes: `ExpirationIT` vence sin pagos, y la E2E (ah) reembolsa un cobro tardío. `outages.ts` detiene pagos unos 30 s, no los 15 minutos |
| La cancelación llega antes que la reserva | Queda una marca `RELEASED`, y la reserva tardía se rechaza | `OrderEventsIT` |

### Caídas

| Dónde muere el pod | Qué queda | Quién lo arregla |
|---|---|---|
| Tras reservar, antes de guardar | Reserva sin pedido | Su vencimiento |
| Al guardar, resultado desconocido | Pedido guardado o no | La repetición con la misma clave, o el vencimiento |
| Tras guardar, antes de responder | Pedido sin respuesta | La repetición con la misma clave |
| Cobrado, antes de `PaymentCaptured` | Pago en proceso | El proceso de revisión de `payment-service` |
| `PaymentCaptured` recibido, antes de confirmar | Evento sin marcar | Kafka lo entrega otra vez |
| Stock confirmado, antes de `PAID` | Unidades vendidas, pedido `CREATED` | El evento se repite, y `ConfirmStock` da lo mismo. Si antes vence, `OrderCancelled` las devuelve |
| `PAID` guardado, antes de marcar el evento | Evento repetido | Se ignora |
| Vencimiento a medias | Transacción deshecha | La siguiente pasada u otra réplica |

**Comprobación final.** `apps/e2e-tests/src/purchase` cruza los tres esquemas cuando ya no hay nada en camino, y falla si un pedido, su reserva, su pago, las unidades o los cobros de la pasarela no coinciden. Es solo para pruebas: ningún servicio lee el esquema de otro.

### Pedidos anteriores

La migración V5 da 15 minutos a los pedidos `CREATED` que ya existían. No tienen reserva: si alguien paga uno, inventario responde `NOT_FOUND`, se cancela y se reembolsa.

### Límites conocidos

- **Dos envíos simultáneos con la misma clave por la última unidad:** uno puede recibir "sin stock" aunque el otro cree el pedido. Stock y dinero quedan bien, y el cliente ve el pedido en su lista.
- **Con `order-command-service` caído hasta después del plazo,** un pago hecho a tiempo se reembolsa.
- **Una reserva sin pedido** ocupa sus unidades hasta 15 minutos.
- **Sin `inventory-service` no se crean pedidos.** No entra en el readiness de `order-command-service`: aceptar, rechazar y cancelar siguen funcionando.
- **Los pagos de una tienda van uno por uno,** porque comparten partición. Un pago que espera a inventario frena a los siguientes.

### Medido en QA (BM-65, 2027-01-02)

Una réplica por servicio, en t3.medium. Todo dentro de sus límites ([resultados completos](../evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02)).

| Qué | Resultado |
|---|---|
| HPA con `hpa-load.sh` a 30 escrituras/s | De 1 a 2 réplicas, pedida a los 199 s y lista a los 218 s; 0 errores en 4.919 solicitudes y 2.461 cobros sin fallos |
| Renovar `inventory-service` mientras se compra | 0 errores en 1.881 solicitudes |
| Borrar su única réplica | El pod nuevo, listo a los 18,3 s. 344 respuestas 503 de 1.570, la última a los 20,8 s. Como se esperaba, tarda más que los 10 s que sigue el pod viejo |
| Reiniciar la RDS | Aceptó conexiones a los 25,3 s. 417 respuestas 503 de 1.134, la última 8,9 s después. La más lenta: 2,8 s al pagar |
| Pedidos, stock y dinero tras cada caída | Coinciden |
| ZAP, también la consulta de stock como cliente | 0 High y 0 Medium en los ocho escaneos |

**Sigue pendiente:**

- el HPA a 60 escrituras/s, con dos réplicas, en el ciclo de PROD de H4;
- una RDS congelada, que solo se probó en local (BM-66): en QA se reinició;
- la consulta de stock a 50 lecturas/s en una t3.medium.

### Caídas probadas en Compose

`outages.ts` mata cada servicio (`SIGKILL`) durante unos 30 s, con 4 pedidos por segundo que se pagan, se cancelan o se rechazan. El cliente repite lo que falla. Al volver, todo coincide y no se saltó ningún evento.

| Servicio | Pedidos | Quedan pagados | Reembolsados | Qué ve el cliente mientras tanto |
|---|---|---|---|---|
| `inventory-service` | 119 | 47 | 48 | 503 `INVENTORY_UNAVAILABLE` al crear. Los pagos se aceptan y esperan |
| `payment-service` | 119 | 47 | 48 | 502 o 503 al pagar. Se pueden crear y cancelar pedidos |
| `order-command-service` | 121 | 49 | 48 | 502 o 503 al crear, rechazar y cancelar |
| Apicurio | 119 | 47 | 48 | Nada: los servicios ya tenían los esquemas |

### Medido en kind

| Qué | Resultado |
|---|---|
| Del cobro aprobado a PAID, 5.127 pedidos con `hpa-load.sh` | p50 de 0,30 s y p95 de 0,49 s |
| Trabajo de `order-command-service` por cada cobro | 6 a 14 ms de media; lo más alto, en una réplica recién creada. Una tienda admite unos 43 ms antes de acumular retraso a 60 escrituras/s |
| HPA a 60 escrituras/s | De 2 a 3 réplicas, pedida a los 215 a 220 s, en 3 de 4 ejecuciones. En la otra, con pods ya usados, la CPU quedó en 59–79 % y no escaló. En `qa`, una ejecución, a los 206 s |
| Se reinicia la única réplica de `inventory-service`, con 5 pedidos/s | Ningún error: el pod viejo sigue 10 s y el nuevo arranca en 4 s |
| Esa réplica muere sin cierre ordenado | 3 de 366 pedidos reciben 503, durante 0,4 s; los demás esperan hasta 5,7 s. Todos se crean al repetir |

**Una base que se para más de 1 s da 503 en lugar de una espera larga.** Es el precio de responder antes de 15 s: una solicitud espera 1 s por una conexión, y antes esperaba 5 s. El pedido no se crea y se puede repetir. En kind pasó con el disco del equipo (ver [testing-strategy](../testing-strategy.md#11-hpa-bajo-carga-req-22-bm-49)).

## Alternativas consideradas

- **Orquestador aparte para la compra:** descartada. Sería otro servicio que desplegar y otro dueño del estado, que ya tiene `order-command-service`.
- **Reservar el stock al pagar:** descartada. Dos clientes podrían pagar la última unidad, y habría que reembolsar a uno.
- **Pasarela de pago real:** descartada. Exige una cuenta comercial y no aporta a los requisitos; el puerto permite agregarla después.
- **Pago en efectivo:** descartado por ahora. Un pedido se acepta solo si ya está pagado, y el efectivo se cobra al entregar. Se retoma si hay tiempo.

## Implementación (BM-63, pago en la web)

El cliente paga en `/cliente/pago?id=…`, adonde llega al crear el pedido o desde el pedido sin pagar. Un solo cobro lo sigue asegurando el servidor ([BM-61](#implementación-bm-61)); la web solo evita confundir.

**Un clic, una solicitud.** El `POST` sale una vez. No lo repite el cliente HTTP tras un 401, ni la sesión que se renueva, ni la red que vuelve. Antes de enviarlo, la web lee el último intento:

- si otra pestaña ya pagó o está pagando, muestra eso y no envía nada;
- si no, guarda su `paymentId`, para no confundir un rechazo anterior con el resultado nuevo.

**Sin respuesta.** Con la red caída, el plazo agotado o un 5xx sin `code`, nadie sabe si se cobró. La web no ofrece pagar: consulta cada 2 s. Si a los 10 s de la primera consulta que funcionó no hay un intento nuevo, no hubo cobro y vuelve el formulario.

**Qué va primero.** Lo que pasó con el cobro, siempre. Ni la cuenta en cero ni el pedido cancelado tapan un pago en proceso o sin respuesta. Si se cobró y el pedido venció, la pantalla dice que se devuelve completo.

**Plazo para pagar**

- `OrderCreated` lleva `paymentDueAt`, opcional. La lectura del pedido da `paymentDueAt` y `paymentTimeLeftSeconds`, lo que falta según el servidor al responder.
- La web cuenta desde que llega la respuesta con un reloj que solo avanza, así que la hora del teléfono no importa.
- En cero no decide nada: lee el pedido cada 2 s. Si a los 30 s sigue en CREATED, vuelve a ofrecer el pago y decide el servidor.
- Un evento o un pedido anterior no tiene plazo: se muestra sin cuenta.

**Filas del outbox escritas por la versión anterior.** El decodificador JSON de Avro no aplica los valores por defecto. Una fila pendiente sin el campo nuevo habría detenido el relay, que publica en orden. Ahora el códec la lee con un esquema sin los campos que le faltan, y la resolución de Avro pone su valor por defecto. Vale para los campos del evento, no para los de un registro anidado.

**En una actualización en marcha,** con réplicas de las dos versiones sobre el mismo outbox:

| Fila | La lee la réplica | Qué pasa |
|---|---|---|
| Antigua | Nueva | Se publica sin plazo |
| Nueva | Antigua | Se publica, pero **se pierde el plazo**: su esquema no lo conoce y lo ignora. El pedido se paga y vence igual; su pantalla no muestra la cuenta |
| Antigua, con un campo nuevo sin valor por defecto | Nueva | Falla, y no debe pasar: un campo nuevo siempre lleva valor por defecto |

QA y PROD se crean de cero en cada ciclo, así que hoy no ocurre.

**Datos de la tarjeta en el navegador**

- La web solo los tiene en los campos, que React no controla, y en el cuerpo de la solicitud. No los pasa a estado, atributos, almacenamiento, dirección, errores ni consola.
- Se borran con cada respuesta, al salir y cuando el navegador guarda la página. Excepción: si el cobro no se intentó (503, 429 o sin conexión antes de enviarlo), quedan para reintentar.
- Un número que no es de prueba no se envía y se borra al momento, también pegado con espacios o guiones.
- Los campos no tienen `name`, llevan `autocomplete="off"` y no están en un `<form>`.
- El mes y el año se eligen en listas. Un vencimiento pasado se avisa antes de enviar, con la hora del equipo; el servicio decide con la suya. La API sigue recibiendo `MM/YY`.

**Lo que el navegador recuerda por su cuenta.** Medido el 2026-12-31 con perfiles nuevos, sin cuenta ni sincronización, en un contenedor con Debian 12: se pagó con dos tarjetas de prueba y se buscaron esos valores en el perfil.

| | Edge 159.0.4402.72 | Chrome 159.0.8154.112 |
|---|---|---|
| Número | No | No |
| CVC | No | No |
| Mes y año, en listas | **Sí**, en su historial de formularios | No |
| Control: campo de texto con `autocomplete="off"` | **Sí** | No |
| Control: campo normal de un formulario | Sí | Sí |

- El vencimiento era antes un campo de texto, y Edge 159.0.4402.78 en Windows 11 también lo recordó. Las listas no lo evitan.
- Se acepta como límite: el vencimiento no identifica una tarjeta, y solo valen las de prueba. Si algún día se aceptan tarjetas reales, hay que resolverlo antes.
- No se midieron Windows con Chrome, los teléfonos, Firefox ni Safari, ni otras versiones.

**Límites conocidos**

- Chromium puede repetir por su cuenta una solicitud si una conexión reutilizada se cierra antes de responder. La web no lo ve ni lo evita. No hay segundo cobro, porque el servidor admite un solo intento activo.
- Si la página se recarga justo al enviar, puede mostrar el formulario antes de que el intento exista. Pagar otra vez consulta primero, y el servidor devuelve el mismo pago.

**Descartado**

- **Calcular la cuenta con `paymentDueAt` y la hora del teléfono:** un reloj mal puesto mostraría otro plazo.
- **Decir "cancelado" al llegar a cero:** el pago pudo entrar en el último segundo.
- **`Idempotency-Key` en el pago:** el pedido ya identifica lo que se cobra (BM-61).

## Implementación (BM-63, productos y stock en la web)

La tienda ve sus productos con su stock, los marca agotados y ajusta sus unidades. El cliente ve lo que queda antes de comprar. El servidor sigue decidiendo al crear el pedido.

**Agotado es una marca en `inventory-service`,** en la misma fila que bloquea una reserva.

- Con la marca, ningún pedido nuevo reserva ese producto. Los ya reservados o pagados siguen.
- Las unidades no cambian: al quitarla se venden otra vez. También vuelven ahí las de un pedido vencido, cancelado o rechazado, sin ponerse a la venta.
- La ponen y la quitan el dueño y el personal. Ajustar las unidades no la quita, y la pantalla lo dice antes y después de guardar.
- Un producto agotado en Strapi sigue agotado: se cambia allí.

**Ajustar sin pisar a otro.** La web envía en `expectedAvailable` las unidades que el dueño vio. Si ya son otras, por otra sesión o por un pedido, no cambia nada y responde 409 `STOCK_CHANGED` con las que hay. La pantalla las muestra y conserva lo escrito.

**Un 503 no dice si se guardó.** La web bloquea el producto, espera 2 s, relee y dice lo que hay. Nunca repite el cambio. Si tampoco puede leer, deja solo "Revisar".

**`updated_at` es el momento de la escritura,** con la fila ya bloqueada. Antes era el del inicio de la espera: un cambio que esperó a otro quedaba con una hora anterior, y la web habría mostrado el dato viejo. Además es siempre posterior al anterior de su fila, aunque el reloj del servidor retroceda: si no, la web no mostraría un cambio ya guardado hasta recargar.

| Dos cambios seguidos, el segundo esperando al primero | Hora guardada del primero | Hora guardada del segundo |
|---|---|---|
| Antes | 12:03:57,160179 | 12:03:57,155229 |
| Después | Anterior a la del segundo | Posterior a la del primero |

Entre dos respuestas, la web se queda con la hora más reciente, comparada como texto con todos sus dígitos. Si es la misma, con la de la última solicitud.

**Lo que ve el cliente** (`GET /inventory/stores/{id}/availability`): agotado, cuántas quedan si son 5 o menos, o nada si hay más. No dice si es por la marca o por falta de unidades. Si no responde, la tienda funciona como antes y no bloquea ninguna compra.

**Rechazar y marcar a la vez.** En MER-04 salen juntas las dos solicitudes, cada una a su servicio, para que inventario caído no frene un rechazo. No hay transacción entre las dos: la pantalla dice si el pedido se rechazó y qué productos quedaron agotados, y al reintentar solo marca los que faltan.

**La consulta del cliente no frena las reservas.** El servicio tiene 5 conexiones a la base y la consulta no usa caché. Medido en local por Kong, dos veces de un minuto cada una, con 3 pedidos por segundo que se pagan, como en Load Tests. Límites fijados antes: ninguna reserva fallida y p95 de crear el pedido por debajo de 500 ms.

| Crear un pedido | p95 | p99 | Fallos |
|---|---|---|---|
| Sin lecturas | 16,0 y 12,5 ms | 26,6 y 24,2 ms | 0 de 362 |
| Con 50 lecturas/s | 14,1 y 12,8 ms | 15,6 y 24,9 ms | 0 de 361 |

Las lecturas: p95 de 2,6 ms, p99 de 3,1 ms y ningún fallo en 6.002. Falta medirlo en una t3.medium: BM-65 no incluyó esa carga.

**Descartado**

- **Poner 0 unidades para marcar agotado:** se pierde la cuenta, el personal no puede, y no dura: un pedido que vence devuelve sus unidades a la venta.
- **Escribir `available` en Strapi:** `catalog-service` tendría que poder escribir, y hoy su token solo lee.
- **Caché de la consulta del cliente:** la medición de arriba no la necesita.
- **Bloquear el pago por lo que dice la pantalla:** puede ser un dato de hace un momento.

**Límites conocidos**

- El cliente no ve el cambio en vivo, sino al abrir la pantalla o volver a la pestaña.
- El código del producto que se ajusta no se compara con el catálogo. La web solo ofrece los del menú.
- Con un producto sin respuesta y la pantalla cerrada, el aviso se pierde al recargar. El siguiente ajuste choca con `expectedAvailable` si el anterior se guardó.

## Consecuencias

**Positivas**

- Alterar la solicitud no cambia el total.
- No se vende más de lo que hay.
- El cliente paga su propio pedido, sin intervención de la tienda.

**Negativas**

- Un pedido sin pagar retiene stock hasta 15 minutos.
- Crear un pedido depende de que el catálogo y el inventario respondan.
- Hay que probar los casos cruzados: pago tardío, eventos repetidos y servicios caídos ([BM-62](#implementación-bm-62-segunda-parte)).
- Sin `payment-service` y sin `inventory-service` no se puede completar ninguna compra, tampoco en una demostración.
