# Sprint 4 — H4 Catálogo, stock y pagos

- **Fechas:** 29 de diciembre de 2026 al 10 de enero de 2027.
- **Objetivo:** comprar de verdad, con varias tiendas, precio y stock reales y pago del cliente, probado en QA con evidencia.
- **Alcance detallado de cada tarea:** su issue en Jira (proyecto BM).
- **Decisiones de fondo:** [ADR-016](../adr/ADR-016-recorte-13-servicios.md) (13 servicios) y [ADR-017](../adr/ADR-017-flujo-de-compra.md) (flujo de compra).
- **Diseño y cobertura de pantallas:** [`docs/ux/README.md`](../ux/README.md).

## Tareas, en orden de trabajo

| Issue | Tarea | Épico | Depende de |
|---|---|---|---|
| BM-53 | Planificación del Sprint 4, recorte a 13 servicios y cierre de H3 en los documentos | H4 | — |
| BM-54 | Solicitudes lentas en Kong al drenar un nodo | H4 | — |
| BM-55 | Strapi con las tiendas y sus productos | H4 | — |
| BM-56 | `catalog-service`: tiendas, menú y productos por Kong, con caché en Redis | H4 | BM-55 |
| BM-57 | Varias tiendas por cliente | H4 | BM-56 |
| BM-58 | Pedido calculado por el servidor con los datos del catálogo | H4 | BM-56 |
| BM-59 | Web del cliente con el catálogo real | H5 | BM-58 |
| BM-60 | `inventory-service`: stock con reserva, confirmación y liberación | H4 | — |
| BM-61 | `payment-service`: cobro con pasarela simulada y reembolso | H4 | — |
| BM-62 | Flujo completo de compra: reservar, cobrar, confirmar y compensar | H4 | BM-58, BM-60, BM-61 |
| BM-63 | Web: pago del cliente, y catálogo y stock del comercio | H5 | BM-62 |
| BM-64 | Capacidad del clúster y restos del recorte | H4 | — |
| BM-66 | Plazo total en las rutas REST de pedidos y tiendas | H4 | BM-64 |
| BM-67 | Scripts que faltan para el ciclo de QA | H4 | BM-66 |
| BM-65 | Ciclo de QA del Sprint 4 con evidencia | H4 | BM-63, BM-64, BM-66, BM-67 |
| BM-68 | Arreglos de los scripts que fallaron en el ciclo de QA | H4 | BM-67 |

**Si el sprint crece, BM-57 es la primera que sale.** En ese caso, cada cliente sigue atado a la tienda de su token: BM-59 y BM-65 muestran varias tiendas, pero un mismo cliente solo puede comprar en la suya.

**Entornos:** en este sprint, solo QA. El ciclo de PROD de H4 es uno solo y se hace al terminar el Sprint 5.

Fuera del sprint: notificaciones, reportes, n8n, IA, apps móviles, escritorio, web de administrador y pago en efectivo. Fuera del proyecto: facturación del SRI, disputas, incidencias y BFF (ADR-016).

## Decisiones técnicas del sprint

- **Compra:** las reglas de precio, tienda cerrada, stock, pago y reembolso están en ADR-017.
- **Contratos, eventos y mensajes:** se deciden en BM-58, BM-60, BM-61 y BM-62.
- **Tiendas de demostración:** tres, con los mismos repartidores.
- **Productos:** sin variantes.
- **Edición del catálogo:** en el panel de Strapi, que no se publica en Internet.
- **Web del comercio:** muestra los productos, marca agotados y ajusta el stock. No edita productos.
- **Datos de la tienda:** en Strapi, porque no habrá `merchant-ops-service`.
- **Restos del recorte (BM-64):** retirados. Quedan 11 esquemas, uno por cada servicio con base relacional. El tópico `billing-events` ya no existe.
- **BM-64 va en dos PR:** la primera quita los restos del recorte y conserva las contraseñas al repetir `up.sh`; la segunda es la capacidad del clúster.
- **Rutas REST sin plazo total:** resueltas en BM-66. Con la base congelada, las lecturas responden antes de 10 s y los cambios antes de 15 s, vistos desde la web.

## Datos del sistema actual que condicionan el sprint

- `POST /api/v1/orders` recibe solo la tienda, los productos con su cantidad y la dirección, con una `Idempotency-Key`. Lo demás sale del catálogo (BM-58, [ADR-017](../adr/ADR-017-flujo-de-compra.md#implementación-bm-58)).
- El cliente indica la tienda en cada pedido (`tenantId`) y ve los suyos de todas; su token ya no trae `tenant_id` (BM-57, [ADR-014](../adr/ADR-014-identidad-amazon-cognito.md#implementación-bm-57)). La tienda tiene que estar en el catálogo (BM-58).
- BM-62 va en dos PR: la primera libera el stock de los pedidos cerrados; la segunda une reserva, cobro y vencimiento.
- BM-63 va en dos PR: la primera es el pago del cliente; la segunda, los productos y el stock del comercio. Marcar agotado vive en `inventory-service`, no en Strapi ([ADR-017](../adr/ADR-017-flujo-de-compra.md#implementación-bm-63-productos-y-stock-en-la-web)).
- `payment-confirmation` ya no existe (BM-62). La web, la E2E y los scripts de medición pagan como cliente por `payment-service`. El cliente paga en la web desde la primera PR de BM-63; `node scripts/order.mjs` queda para las pruebas.
- En el drenado de BM-51, dos pods (`auth-tenant-service` y RabbitMQ) no cupieron en su zona, con 4 nodos, el máximo. Resuelto en BM-64 con 6 nodos; lo confirma el ciclo de PROD de H4.
- En ese mismo drenado, una solicitud pasó 20,9 s dentro de Kong. BM-54 encontró en kind que Kong, al cerrarse, insiste con pods ya borrados, y limitó cada conexión a 300 ms ([ADR-010](../adr/ADR-010-kong-api-gateway-nlb.md)). Falta confirmarlo en AWS, en el siguiente ciclo con drenado.
- No hay ningún servicio en Node: BM-56 es el primero y trae su CI.

## Decisiones para más adelante

| Cuándo | Qué hay que decidir |
|---|---|
| Sprint 5 | Canal del reporte diario (HU-03) |
| Sprint 5 | Caso de uso de la IA: leer un menú o verificar la foto de entrega |
| Sprint 5 | Comisión: 5 % u 8 % |
| Sprint 5 | Comprobante simple de la compra |
| Fin del Sprint 5 | Dominio, HTTPS y enlaces de QA y PROD |
| Antes de las apps | Conexión MQTT de los teléfonos |
| Si hay tiempo | Efectivo, envío por distancia, registro libre y variantes de producto |

## Sprint 5 previsto

`notification-service`, `reporting-service`, n8n, IA y el ciclo de PROD de H4.
