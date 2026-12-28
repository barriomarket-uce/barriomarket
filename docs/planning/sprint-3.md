# Sprint 3 — H3 Logística en vivo + web

- **Estado:** cerrado el 2026-12-28, con sus 15 tareas (BM-37 a BM-51) y el tag `prod-rc/06`. Sigue el [Sprint 4](sprint-4.md).
- **Fechas previstas:** 24 al 31 de diciembre de 2026.
- **Objetivo:** seguir un pedido en vivo hasta la entrega (HU-02), tener la web inicial de cliente y comercio con lo de H2, y probar H3 en QA y PROD con evidencia.
- **Alcance detallado de cada tarea:** su issue en Jira (proyecto BM).
- **Diseño y cobertura de pantallas:** [`docs/ux/README.md`](../ux/README.md). **Reglas de las apps:** [ADR-015](../adr/ADR-015-apps-cliente-y-dominio.md).

## Tareas, en orden de trabajo

| Issue | Tarea | Épico | Depende de |
|---|---|---|---|
| BM-39 | Planificación del Sprint 3 y ADR-015 | H5 | — |
| BM-37 | Cancelación: el cliente solo cancela sus pedidos y hasta que la tienda acepte | H3 | — |
| BM-38 | Rechazo de pedidos con motivo (REJECTED) | H3 | BM-37 |
| BM-40 | Ocultar el ID de cuenta en los logs y quitar la cabecera `Server` de Kong | H3 | — |
| BM-44 | Viaje hasta la entrega: IN_TRANSIT, DELIVERED y repartidor libre al terminar | H3 | — |
| BM-45 | gRPC `DispatchService`: consultar y cancelar viajes | H3 | BM-44 |
| BM-46 | `tracking-service`: MQTT, Redis y WebSocket por Kong | H3 | BM-44 |
| BM-47 | Historial del recorrido en DynamoDB y `GET /api/v1/tracking/orders/{orderId}/track` | H3 | BM-46 |
| BM-41 | Base web: Next.js, login con Cognito, configuración pública y publicación por Kong | H5 | BM-39 |
| BM-42 | Web del cliente con lo de H2 | H5 | BM-37, BM-41 |
| BM-48 | Mapa en vivo y estados de entrega en la web del cliente | H5 | BM-42, BM-46 |
| BM-43 | Web del comercio con lo de H2 | H5 | BM-38, BM-41 |
| BM-49 | Pendientes de H2: latencia de Kong, Swagger por Kong, HPA y recuperación de pods | H3 | — |
| BM-50 | Pruebas de HU-02 y ciclo de QA, con EV-H3-01 y EV-H3-02 | H3 | BM-45, BM-47 |
| BM-51 | Ciclo de PROD de H3, corte de los `release/NN-*` y cierre del hito | H3 | BM-49, BM-50 |

La web completa (BM-41, BM-42, BM-43 y BM-48) entró en el sprint. Se desplegó en los ciclos de QA (BM-50) y de PROD (BM-51) y se cortó en `release/05-h3-web`.

Fuera del sprint: apps móviles, escritorio, web de administrador, varias tiendas, pago real y app del repartidor.

## Decisiones técnicas para H3

- **Estados de entrega:** `order-command-service` es dueño de IN_TRANSIT y DELIVERED. `fleet-dispatch-engine` registra el retiro y la entrega que informa el repartidor y publica los eventos.
- **Cancelación con viaje activo:** `order-command-service` cancela antes el viaje por gRPC (`CancelTrip`) y el repartidor queda libre. `GetTrip` queda servido, sin consumidor todavía (BM-45).
- **`tracking-service`:** Go 1.27 (ADR-004). Consume la telemetría con su propio grupo de suscripción compartida, guarda la última posición en Redis y la envía por WebSocket.
- **Historial:** tabla `bm-tracking-history`, que ya está en la pila persistente (clave `tripId` y `ts`, con TTL). Se escribe en segundo plano y se consulta bajo `/api/v1/tracking`, no bajo `/api/v1/orders`, que en Kong es de `order-query-service` (ADR-010).
- **Acceso al recorrido:** solo el cliente del pedido y el personal de su tienda.
- **Contratos:** los esquemas Avro y MQTT que ya existen solo reciben campos opcionales. Los eventos y tópicos nuevos, como el retiro y la entrega de BM-44, se agregan aparte.
- **Metas:** asignación p99 < 1 s (HU-01) y tracking p95 < 300 ms (HU-02).

## Datos del sistema actual que condicionan H3

- Un repartidor tiene un solo viaje activo. Desde BM-44 avisa el retiro y la entrega, y al terminar vuelve a recibir ofertas.
- La oferta vence a los 20 s y se busca en un radio de 3 km. El motor no filtra por tienda.
- El rol `COURIER` no puede leer pedidos en `order-query-service` (403).
- La oferta incluye la ubicación exacta de entrega; `fee` es opcional porque la tarifa aún no se calcula.
- La telemetría es un punto por mensaje, con QoS 0. No hay envío por lotes.
- Mosquitto solo es accesible dentro del clúster, con un usuario compartido.
- Kong lee el token solo de la cabecera `Authorization` (ver ADR-015, seguimiento en vivo).
- `POST /api/v1/orders` acepta el precio, el envío y el descuento que manda el cliente. Se corrige con el catálogo, en H4.
- En el ciclo de PROD de H2 el HPA no escaló a 3 réplicas ni a 75 solicitudes por segundo. BM-49 deja una carga de escrituras para demostrarlo (`hpa-load.sh`).
- En el clúster, Kong Ingress Controller mantiene las direcciones de los pods; los ajustes de DNS de BM-48 son solo de Compose. `pod-recovery.sh` lo prueba con tráfico: sin errores en los rollouts en kind (BM-49), QA (BM-50) ni PROD (BM-51).

## Servicios sin hito

`payment-service`, `inventory-service` y `merchant-ops-service` no figuraban en los entregables pendientes. Quedan así:

| Servicio | Hito |
|---|---|
| `payment-service` | H4 |
| `inventory-service` | H4, junto al catálogo |
| `merchant-ops-service` | Retirado el 2026-12-28 ([ADR-016](../adr/ADR-016-recorte-13-servicios.md)) |

## Corte de H3

Cortado el 2026-12-28, según el flujo temporal de releases de `CLAUDE.md`. Commit probado en PROD: `c871a47`.

| Slice | Contenido | Commit | Archivos |
|---|---|---|---|
| `release/02-h3-trip-lifecycle` | BM-37, BM-38, BM-39, BM-40 y BM-44 | `bfeb0ab` | 167 |
| `release/03-h3-grpc` | BM-45 | `bac006d` | 110 |
| `release/04-h3-tracking` | BM-46 y BM-47 | `f841866` | 104 |
| `release/05-h3-web` | BM-41, BM-42, BM-43 y BM-48 | `b44c0f1` | 326 |
| `release/06-h3-closing` | BM-49, BM-50 y BM-51, con el tag `prod-rc/06` | `2903478` | 126 |

La propuesta inicial eran cuatro slices, con la web dentro del cierre. La web salió a su propio slice porque ese cierre tendría 424 archivos, y la referencia es de unos 150.
