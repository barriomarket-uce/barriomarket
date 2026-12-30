# ADR-017 — Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16

## Contexto

- `POST /api/v1/orders` aceptaba el precio, el envío, el descuento y la ubicación de la tienda que enviaba el cliente. Quien alterara la solicitud decidía cuánto pagaba (corregido en BM-58).
- No hay stock: se puede pedir cualquier cantidad de cualquier producto.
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
