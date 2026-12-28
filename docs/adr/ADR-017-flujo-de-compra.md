# ADR-017 — Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16

## Contexto

- `POST /api/v1/orders` acepta hoy el precio, el envío, el descuento y la ubicación de la tienda que envía el cliente. Quien altere la solicitud decide cuánto paga.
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
