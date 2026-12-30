# ADR-017 — Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16

## Contexto

- `POST /api/v1/orders` aceptaba el precio, el envío, el descuento y la ubicación de la tienda que enviaba el cliente. Quien alterara la solicitud decidía cuánto pagaba (corregido en BM-58).
- No hay stock: se puede pedir cualquier cantidad de cualquier producto. El servicio existe desde BM-60; los pedidos lo usan desde BM-62.
- El pago es un paso de demostración: el dueño de la tienda llama a `payment-confirmation`. El cliente no puede pagar.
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

`inventory-service` guarda el stock por tienda y SKU: las unidades físicas y las reservadas. Lo disponible es la diferencia, y un producto sin registrar tiene 0. Todavía no lo llama nadie al comprar: lo conecta BM-62.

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

## Alternativas consideradas

- **Orquestador aparte para la compra:** descartada. Sería otro servicio que desplegar y otro dueño del estado, que ya tiene `order-command-service`.
- **Reservar el stock al pagar:** descartada. Dos clientes podrían pagar la última unidad, y habría que reembolsar a uno.
- **Pasarela de pago real:** descartada. Exige una cuenta comercial y no aporta a los requisitos; el puerto permite agregarla después.
- **Pago en efectivo:** descartado por ahora. Un pedido se acepta solo si ya está pagado, y el efectivo se cobra al entregar. Se retoma si hay tiempo.

## Consecuencias

**Positivas**

- Alterar la solicitud no cambia el total.
- No se vende más de lo que hay.
- El cliente paga su propio pedido, sin intervención de la tienda.

**Negativas**

- Un pedido sin pagar retiene stock hasta 15 minutos.
- Crear un pedido depende de que el catálogo y el inventario respondan.
- Hay que probar los casos cruzados: pago tardío, eventos repetidos y servicios caídos (BM-62).
- `payment-confirmation` lo usan la web, la E2E y cuatro scripts de k6: todos cambian al retirarlo.
