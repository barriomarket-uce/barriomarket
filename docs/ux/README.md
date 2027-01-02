# Diseño de las apps cliente: propuesta y cobertura

La propuesta visual es un punto de partida y se adapta en cada hito (ADR-015). Este documento dice qué parte de ella puede funcionar con el backend actual. **La línea visual y el mapa de pantallas sirven de base; los flujos se corrigen según las decisiones de abajo.**

## Fuentes

- **Figma:** [BarrioMarket · Lienzo UX v0.1](https://www.figma.com/design/1BGBGek7aiLCM3DUInBFX4/BarrioMarket-%C2%B7-Lienzo-UX-v0.1). Es la referencia visual.
- **`propuesta/`:** copia del material de diseño entregado. Es la referencia de comportamiento.
  - `BarrioMarket-UX-Spec-Parte1.md` a `Parte5.md`: decisiones generales y cada pantalla, por app.
  - `BarrioMarket-Prototipo.html`: prototipo navegable; se abre en el navegador.
  - `tokens.json` y `screens.json`: tokens de diseño y mapa de pantallas con sus enlaces.
  - `BarrioMarket-Componentes.md`: catálogo de componentes.

**`propuesta/` y el Figma todavía muestran facturación, disputas e incidencias. No se construyen** ([ADR-016](../adr/ADR-016-recorte-13-servicios.md)).

Cuando el material y este documento se contradicen, vale este documento. Cuando este documento y el contrato de la API se contradicen, vale el contrato.

## Decisiones

"Acordado" ya se puede construir. "Propuesto" se confirma antes de construir la pantalla que lo necesita.

| # | Tema | Cómo está hoy | Qué pide el diseño | Decisión | Estado |
|---|---|---|---|---|---|
| 1 | Cliente y tiendas | El cliente no pertenece a una tienda: la indica en cada pedido (`tenantId`) y ve los suyos de todas, por su propio id. La app lista las tiendas del catálogo, y cada carrito es de una sola. | Comprar en varias tiendas. | La regla por rol está en [ADR-014](../adr/ADR-014-identidad-amazon-cognito.md#implementación-bm-57). Las pantallas, en [ADR-015](../adr/ADR-015-apps-cliente-y-dominio.md#implementación-bm-59). Agregar algo de otra tienda pregunta antes de vaciar el carrito. | Hecho en la API (BM-57) y en la web (BM-59) |
| 2 | Estados del pedido | CREATED, PAID, ACCEPTED, READY_FOR_PICKUP, CANCELLED y REJECTED se alcanzan por API; IN_TRANSIT y DELIVERED, con los avisos del repartidor; ASSIGNED se deriva en la lectura. | Pendiente, Preparando, Listo, En camino, Entregado, Rechazado. | REJECTED (BM-38), IN_TRANSIT y DELIVERED (BM-44) ya existen, con sus fechas en `GET /orders/{id}`. En pantalla, PAID es "Pendiente" y ACCEPTED es "Preparando"; READY_FOR_PICKUP y ASSIGNED son "Listo", y un estado que la app no conoce es "En proceso". | Acordado (BM-42) |
| 3 | Seguimiento por WebSocket | Kong solo lee el token de la cabecera `Authorization`, y un navegador no puede enviarla al abrir un WebSocket. | Mapa en vivo en la web. | Ticket de un solo uso y 30 s: `POST /tracking/orders/{id}/tickets` con el token, y después el WebSocket `/ws/v1/tracking` con el ticket. Al reconectar se pide otro y llega la última posición (`libs/contracts/ws/tracking.md`). | Hecho (BM-46) |
| 4 | Registro | Altas y recuperación de contraseña solo por administrador. | Registro libre de clientes, repartidores y comercios. | Usuarios de demostración ahora; más adelante, abierto solo a clientes. CUR-01, MER-01 y ADM-04 pasan a P2. | Acordado; el cambio a P2 está propuesto |
| 5 | Efectivo | Un pedido se acepta solo si ya está pagado. | Pago contra entrega en P0. | "Próximamente". `payment-service` (BM-61) solo admite tarjeta, con pasarela simulada; el efectivo queda para después, si hay tiempo ([ADR-017](../adr/ADR-017-flujo-de-compra.md)). | Acordado |
| 6 | Cancelación | Cliente: solo sus pedidos, en CREATED o PAID. Dueño: cualquier pedido de su tienda hasta antes de IN_TRANSIT; al cancelar uno listo o asignado, el repartidor queda libre (BM-45). Un pedido pagado se reembolsa completo. | ZIP: antes de preparar. Figma: también "En camino". | Cliente: solo sus pedidos y hasta que la tienda acepte. Dueño: hasta antes de IN_TRANSIT (BM-37). Su pantalla debe distinguir el 409 "Trip already started" (el repartidor ya retiró el pedido) del 503: con `code: DISPATCH_UNAVAILABLE` el pedido no cambió y se repite tras `Retry-After`; sin `code` no se sabe, y la pantalla lee el pedido antes de dejar repetir (BM-66). La app del repartidor no recibe aviso de la cancelación. Reembolso total y automático de un pedido pagado ([ADR-017](../adr/ADR-017-flujo-de-compra.md), BM-62). | Acordado |
| 7 | Rechazo por el cajero | TENANT_STAFF acepta y rechaza pedidos PAID, con motivo obligatorio; no puede cancelar. | El cajero rechaza pedidos. | Puede rechazar pedidos nuevos, no cancelar los aceptados (BM-38). | Acordado |
| 8 | Oferta al repartidor | 20 s y ubicación exacta del cliente. | 15 s en el ZIP y solo el barrio hasta aceptar. | Mantener 20 s. Agregar tienda, barrio y tarifa; enviar la ubicación exacta después de aceptar. Quitar `dropoff` de la oferta rompe el contrato actual, donde es obligatorio: exige un tópico versionado (`v2/…`). | Propuesto |
| 9 | App del repartidor | MQTT solo dentro del clúster, con un usuario compartido. | Teléfonos conectados desde la calle. | Exponerlo con credenciales por repartidor. Hasta entonces, el simulador. | Propuesto |
| 10 | BFF | `bff-graphql` no existe. | Todas las lecturas pasan por el BFF. | No se construye ([ADR-016](../adr/ADR-016-recorte-13-servicios.md)). Las apps usan REST por Kong; GraphQL lo ofrece `reporting-service`. | Acordado |
| 11 | Roles del comercio | TENANT_OWNER y TENANT_STAFF. | Figma agrega "Encargado". | Dos roles, con los nombres del sistema. Los dos aceptan, rechazan y marcan listo; solo el dueño cancela. Nadie de la tienda confirma un pago (BM-62). | Acordado (BM-43) |
| 12 | Funciones sin servicio | Nadie es dueño de disputas, incidencias, facturación, calificaciones, favoritos ni puntos. | Varias piezas dependen de ellas. | Disputas, incidencias y facturación, fuera del alcance ([ADR-016](../adr/ADR-016-recorte-13-servicios.md)). Calificaciones, favoritos y puntos no tienen servicio dueño y no se construyen por ahora. | Acordado |
| 13 | Comisión | Sin implementar. La propuesta admite de 5% a 8%. | 5% en el ZIP, 8% en el Figma. | Elegir una en el Sprint 5, antes de construir reportes o liquidaciones. | Por decidir |

## Pantallas por etapa

| Etapa | Cliente | Comercio | Repartidor | Administrador |
|---|---|---|---|---|
| Sprint 3, con lo de H2 | SHR-01, SHR-02, SHR-07, SHR-08, CUS-06 a CUS-09, CUS-11, CUS-12.m1, CUS-14, CUS-15 | MER-02, MER-03, MER-04, MER-07 | Simulador | — |
| Sprint 3, con lo de H3 | CUS-12, entrega en CUS-15 | Estados de entrega en MER-02 y MER-03 | Base para la app: viaje, retiro y entrega | — |
| Cuando alcance el tiempo | — | MER-17 | — | ADM-02 y ADM-03 (falta listar comercios) |
| H4, Sprint 4 (BM-59 y BM-63) | CUS-03 y CUS-05 (la lista de tiendas) y CUS-06 a CUS-08.m1 con el catálogo real, hechas en BM-59; CUS-10, hecha en BM-63 | MER-08 (ver y marcar agotados) y MER-11 (ver y ajustar), hechas en BM-63 | — | — |
| H4, Sprint 5 o después | CUS-04, CUS-23, CUS-13 con foto | MER-10, MER-18 | CUR-08 | ADM-10 |
| H5 | App móvil | Escritorio con impresora (MER-06), MER-12, MER-15 | App móvil, CUR-02 a CUR-09 | ADM-01, ADM-12 |

MER-10, CUS-13 con foto, CUR-08 y ADM-10 dependen del caso de uso de la IA que se elija en el Sprint 5. Las piezas que no aparecen se ubican cuando se construya su servicio, salvo las marcadas "Fuera del alcance".

## Cobertura por app

La comparación usa el código de `qa` en `2ed2bb6` (cierre de H2) e incluye BM-37 (cancelación), BM-38 (rechazo), BM-41 (base web), BM-42 (web del cliente), BM-44 (viaje hasta la entrega), BM-46 (posición en vivo), BM-47 (recorrido guardado), BM-48 (mapa del cliente) y BM-43 (web del comercio). Cubierto: funciona con lo que hay o no necesita backend. Incompleto: falta una parte o todo el servicio, sin contradecir lo decidido. Conflicto: el diseño contradice un contrato, una regla o un ADR. Fuera del alcance: no se construye (ADR-016).

| App | Cubierto | Incompleto | Conflicto | Fuera del alcance | Total |
|---|---|---|---|---|---|
| Compartidas | 4 | 0 | 4 | 0 | 8 |
| Cliente | 2 | 23 | 0 | 2 | 27 |
| Repartidor | 1 | 9 | 3 | 1 | 14 |
| Comercio | 1 | 14 | 3 | 2 | 20 |
| Administrador | 0 | 11 | 1 | 3 | 15 |
| **Total** | **8** | **57** | **11** | **8** | **84** |

De las 57 incompletas, 24 no tienen hoy ningún endpoint. De las 26 piezas P0, 4 están cubiertas, 21 incompletas y 1 en conflicto. Las rutas de las tablas llevan el prefijo `/api/v1`.

Al cambiar un endpoint o construir una pantalla, se actualiza su fila en el mismo PR.

### Compartidas

| Pantalla | Servicio | Endpoint que existe hoy | Estado | Qué falta o choca |
|---|---|---|---|---|
| SHR-01 · Arranque · P0 | auth-tenant, Cognito | `GET /config`, refresh token (cliente `bm-api`) | Cubierto | Construida en `apps/web` (BM-41). La sesión se renueva en Cognito y el rol sale de `cognito:groups`, no de `/token/refresh` ni de `role`. |
| SHR-02 · Iniciar sesión · P0 | Cognito | `InitiateAuth` (usuario y contraseña) | Cubierto | Construida en `apps/web` (BM-41), directo con Cognito. El campo es "Usuario o correo", porque los usuarios de demostración no son correos. Sin registro ni recuperación hasta que existan. |
| SHR-03 · Crear cuenta · P1 | Cognito, auth-tenant | — | Conflicto | El pool solo permite altas por administrador. Además, "Quiero repartir" deja que el usuario elija su propio rol. |
| SHR-04 · Verificar código · P1 | Cognito | — | Conflicto | Depende del autorregistro, hoy desactivado (`confirmSignUp`). |
| SHR-05 · Recuperar contraseña · P1 | Cognito | — | Conflicto | La recuperación está en `admin_only`: el usuario no puede pedir el código. |
| SHR-06 · Segundo factor (MFA) · P1 | Cognito | Managed login de `bm-admin` con TOTP | Conflicto | El admin ya hace el MFA en la página de Cognito. Esta pantalla propia sobra o exige cambiar el cliente. |
| SHR-07 · Sin conexión / error global · P1 | Local | No necesita backend | Cubierto | Construida en `apps/web` (BM-41). |
| SHR-08 · Acceso denegado · P1 | Local | 403 de los servicios | Cubierto | Construida en `apps/web` (BM-41). Lee `cognito:groups`, no `role`. Agrega el rótulo "Acceso denegado"; repartidor y administrador no tienen "Ir al inicio". |

### Cliente

| Pantalla | Servicio | Endpoint que existe hoy | Estado | Qué falta o choca |
|---|---|---|---|---|
| CUS-01 · Bienvenida · P2 | Local | No necesita backend | Cubierto | — |
| CUS-02 · Elegir dirección · P0 | Mapas | — | Incompleto | Geocodificación y `coverageCheck`. Hoy el radio de 3 km es fijo en el motor. |
| CUS-03 · Inicio · P0 | catalog, order-query | `GET /orders` (pedido activo), `GET /stores` (BM-56) | Incompleto | Construida como lista de tiendas, junto con CUS-05 (BM-59): abiertas primero, con barrio, envío, estado y próxima apertura. Faltan el pedido activo, tiendas cercanas, categorías, promos y favoritos (`homeFeed` en el diseño, sin BFF). |
| CUS-03.m1 · Mis direcciones (sheet) · P0 | auth-tenant | — | Incompleto | No existen direcciones guardadas en ningún servicio. |
| CUS-04 · Búsqueda · P1 | catalog | — | Incompleto | `search(q)`. |
| CUS-05 · Listado por categoría · P1 | catalog (Strapi) | `GET /stores` (BM-56) | Incompleto | Es la misma lista de CUS-03 (BM-59), en tres columnas en escritorio. Sin distancia: la app no sabe dónde está el cliente. No hay categorías de tienda ni filtros. |
| CUS-06 · Tienda · P0 | catalog, inventory | `GET /stores/{slug}/menu` (BM-56), `GET /inventory/stores/{id}/availability` (BM-63) | Incompleto | Construida (BM-42) con el catálogo real (BM-59). Con la tienda cerrada se ve el menú, con el motivo, y no se puede agregar; lo agotado se ve marcado. Con 5 o menos dice "Quedan N" y no deja agregar más (BM-63). Se lee al abrir y al volver a la pestaña, no en vivo; si inventario no responde, se compra como siempre. Sin calificación, tiempo, distancia, compartir ni favoritos. Un solo color para todas y la inicial como logo: el catálogo no los tiene. |
| CUS-07 · Detalle de producto (sheet) · P0 | catalog, inventory | `GET /stores/{slug}/menu` (BM-56), `GET /inventory/stores/{id}/availability` (BM-63) | Incompleto | Construida (BM-42) con los datos del menú, sin otra lectura (BM-59). Sin foto, o si falla, hay un dibujo de reserva. Muestra lo que queda y limita la cantidad (BM-63). El catálogo no tiene opciones, y `POST /orders` tampoco acepta opciones ni nota: la hoja no las muestra (BM-42). |
| CUS-08 · Carrito · P0 | Local, catalog, inventory, fleet | `GET /stores/{slug}/menu` (BM-56), `GET /inventory/stores/{id}/availability` (BM-63) | Incompleto | Falta `deliveryQuote` (diseñado como gRPC `QuoteDelivery`). El carrito es local, por usuario y de una sola tienda, en `sessionStorage`; el envío es el de la tienda. Al abrirse vuelve a leer los precios. Un producto agotado o retirado se señala y hay que quitarlo para pagar; con la tienda cerrada o el catálogo caído, el carrito se conserva (BM-59). Si pide más de lo que queda, lo avisa y deja seguir: decide el servidor (BM-63). Sin sugerencias. Los importes son una referencia: el pedido se cobra con los del catálogo (BM-58). |
| CUS-08.m1 · Cambiar de tienda (diálogo) · P0 | Local | No necesita backend | Cubierto | Construida en `apps/web` (BM-59). También la usa "Repetir pedido", con su texto. |
| CUS-09 · Checkout · P0 | order-command, catalog | `POST /orders`, `GET /stores/{slug}/menu` | Incompleto | Construida para todas las tiendas: el `tenantId` es el del carrito, y confirmar no lee nada más (BM-59). Avisa al abrir si algo no alcanza, sin bloquear el pedido (BM-63). El total del pedido es el del servidor, y volver a intentar no lo duplica. Tienda cerrada, producto no disponible y catálogo caído tienen su mensaje, y el carrito queda (BM-58). También la falta de stock, con lo que queda de cada producto, y el inventario caído (BM-62). El pago dice "Tarjeta de prueba" y va en la pantalla siguiente (BM-63); las direcciones son de demostración (BM-42). La API no acepta efectivo, propina ni tarifa de servicio. |
| CUS-10 · Pago · P0 | payment, order-query | `POST /payments`, `GET /payments/{orderId}` y `GET /orders/{id}` | Incompleto | Construida (BM-63), solo con tarjetas de prueba. Se aparta del diseño en cuatro puntos, porque el pedido ya existe al pagar: tiene formulario; muestra el tiempo que queda; suma los estados "en proceso", "no sabemos si se cobró" y "ya no se puede pagar"; y tras un rechazo se prueba otra tarjeta aquí mismo, sin volver a CUS-09. No muestra los cuatro últimos dígitos, porque la API nunca los devuelve. Reglas en [ADR-017](../adr/ADR-017-flujo-de-compra.md#implementación-bm-63-pago-en-la-web). Sin efectivo, cripto ni tarjetas guardadas. |
| CUS-11 · Pedido enviado · P0 | order-query, tracking | `GET /orders/{id}` | Incompleto | Construida con consulta cada 5 s (BM-42); cada línea muestra su importe (BM-48). Sin WS `orderStatus`. "Pendiente" son dos estados reales. En CREATED muestra el tiempo que queda y lleva a pagar (BM-63). En PAID no hay cuenta: la tienda no tiene plazo para aceptar, y el diseño dice 3 min. Un pedido vencido dice que no se pagó a tiempo (BM-62). |
| CUS-12 · Seguimiento en vivo · P0 | tracking | `GET /orders/{id}`, `POST /tracking/orders/{id}/tickets`, WS `/ws/v1/tracking` (sin el prefijo), `GET /tracking/orders/{id}/track` | Incompleto | Construida con mapa en vivo de ACCEPTED a IN_TRANSIT (BM-48). Falta la hora de llegada: muestra la distancia en línea recta y la hora de la última posición. Sin tarjeta del repartidor (solo existe `courierId`), llamada, chat ni "¿Algún problema?", porque no tienen servicio. Al empezar el viaje no hay posición hasta la siguiente telemetría. Si no hubo repartidor, falta volver a buscarlo: hoy la búsqueda termina (`FAILED_NO_COURIER` es final) y el pedido solo puede cancelarlo el dueño. El cliente lee que no se encontró repartidor y que la tienda decidirá. |
| CUS-12.m1 · Cancelar pedido (diálogo) · P0 | order-command | `POST /orders/{id}/cancellation` | Incompleto | Construida (BM-42). Con el pedido pagado dice que se devuelve el total; sin pagar, que un pago en camino también (BM-63). No promete "3–5 días", como el diseño: el reembolso es automático. La regla del backend ya es la acordada (decisión 6): 404 si el pedido es de otro cliente y 409 desde ACCEPTED. Si nadie confirma la cancelación, lee el pedido: muestra que se canceló, o pide cancelar otra vez (BM-66). |
| CUS-13 · Pedido entregado · P1 | order-query, tracking, ai-vision | `GET /orders/{id}` (DELIVERED y `deliveredAt`), `GET /tracking/orders/{id}/track` | Incompleto | Sin construir: al entregarse, la app pasa sola a CUS-15 (BM-48). Falta la foto y nadie es dueño de las calificaciones. |
| CUS-14 · Mis pedidos · P1 | order-query | `GET /orders` | Incompleto | Construida (BM-42). La API ya da los pedidos de todas las tiendas, con su `tenantId` (BM-57). El nombre de cada tienda sale del catálogo con ese `tenantId`; si no está, dice "Tienda" (BM-59). `status` filtra por un solo estado: "En curso" y "Anteriores" se separan en la app, página por página. |
| CUS-15 · Detalle de pedido · P1 | order-query, tracking | `GET /orders/{id}`, `GET /tracking/orders/{id}/track` | Incompleto | Construida (BM-42), con el recorrido guardado en un mapa pequeño cuando el pedido se entregó (BM-48); el número corto son los 8 primeros caracteres del id. Sin factura (ADR-016); el comprobante simple se decide en el Sprint 5. Un pedido cancelado o rechazado muestra si la devolución está en curso o hecha, según `GET /payments/{orderId}` (BM-63). El nombre de la tienda sale del catálogo con el `tenantId` y lleva a su página; si no está, dice "Tienda" (BM-59). Faltan propina, dirección escrita, referencia y subtotal en la respuesta. |
| CUS-16 · Reportar un problema · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era `openDispute`. |
| CUS-17 · Favoritos · P2 | Sin dueño | — | Incompleto | Favoritos y repetir pedido no están en ningún contexto. |
| CUS-18 · Promos y puntos · P2 | Sin dueño | — | Incompleto | Promos y puntos no están en la arquitectura. |
| CUS-19 · Perfil · P1 | Cognito, auth-tenant | Correo desde Cognito | Incompleto | Nombre y teléfono no se guardan. |
| CUS-20 · Mis direcciones · P1 | auth-tenant | — | Incompleto | CRUD de direcciones. |
| CUS-21 · Métodos de pago · P2 | payment | — | Incompleto | Tarjetas guardadas: fuera de BM-61. Nunca se guarda un número de tarjeta (ADR-017). |
| CUS-22 · Datos de facturación · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era el perfil fiscal del cliente. |
| CUS-23 · Notificaciones · P2 | notification | — | Incompleto | Bandeja de avisos y push. |
| CUS-24 · Ajustes · P2 | Local, notification | Tema e idioma son locales | Incompleto | Preferencias de avisos y borrar cuenta. |

### Repartidor

| Pantalla | Servicio | Endpoint que existe hoy | Estado | Qué falta o choca |
|---|---|---|---|---|
| CUR-01 · Alta y documentos · P1 | auth-tenant, S3 | `POST /tenants/{id}/users` (invita el dueño) | Conflicto | El repartidor no puede inscribirse solo ni ser independiente: siempre lo crea un comercio. |
| CUR-02 · Permisos · P0 | Local | No necesita backend | Cubierto | — |
| CUR-03 · Inicio (mapa) · P0 | fleet | MQTT `couriers/{id}/status` y `/telemetry` | Incompleto | El broker no es accesible desde fuera del clúster y usa un solo usuario. Falta `todayStats`. El ZIP escribe `courier/` en singular. |
| CUR-04 · Nueva oferta · P0 | fleet | MQTT `couriers/{id}/offers` y `/offer-responses` | Conflicto | 15 s en el ZIP contra 20 s reales. La oferta no trae tienda, barrio, propina ni efectivo, y sí la ubicación exacta que el diseño oculta. `OfferRevoked` no existe. |
| CUR-05 · Rumbo al comercio · P0 | fleet, mapas | MQTT `/telemetry` | Incompleto | Aviso de llegada. El rol COURIER no puede leer el pedido (403). |
| CUR-06 · Retiro en el comercio · P0 | fleet | MQTT `/trip-events` (PICKED_UP) | Incompleto | Lista de productos para el repartidor: el rol COURIER no puede leer el pedido (403). El aviso ya pasa el pedido a IN_TRANSIT. |
| CUR-07 · Rumbo al cliente · P0 | tracking, fleet | MQTT `/telemetry` | Incompleto | Nombre y dirección del cliente, llamada enmascarada. |
| CUR-08 · Entrega con foto · P0 | fleet, ai-vision, S3 | MQTT `/trip-events` (DELIVERED) | Incompleto | Subida y verificación de la foto. El aviso ya pasa el pedido a DELIVERED. |
| CUR-09 · Entrega completada · P0 | fleet | MQTT `/trip-events` (DELIVERED) y `/status` | Incompleto | La tarifa del viaje aún no se calcula. El repartidor ya queda libre al entregar. |
| CUR-10 · Reportar incidencia · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era `reportIncident`. |
| CUR-11 · Ganancias · P1 | reporting | — | Incompleto | `courierEarnings`. |
| CUR-12 · Historial de viajes · P2 | order-query o fleet | — | Incompleto | El ZIP usa order-query, que no admite al rol COURIER. |
| CUR-13 · Perfil y vehículo · P2 | auth-tenant | — | Incompleto | Perfil, vehículo y documentos. |
| CUR-14 · Sin señal · P1 | fleet, tracking | MQTT `/telemetry` | Conflicto | Pide enviar lotes con QoS 1. El contrato es un punto por mensaje con QoS 0. |

### Comercio

| Pantalla | Servicio | Endpoint que existe hoy | Estado | Qué falta o choca |
|---|---|---|---|---|
| MER-01 · Alta del comercio (asistente) · P1 | auth-tenant, catalog, n8n | `POST /tenants` (solo GLOBAL_ADMIN) | Conflicto | El comercio no puede registrarse solo. ZIP y Figma muestran pasos distintos. El paso de la firma del SRI no se construye (ADR-016). |
| MER-02 · Pedidos en vivo · P0 | order-query, order-command | `GET /orders?status=`, `POST …/acceptance`, `…/rejection`, `…/ready`, `…/cancellation` | Incompleto | Construida como tablero de tres columnas, con consulta cada 5 s (BM-43). Un pedido CREATED espera el pago del cliente: la tienda no puede confirmarlo (BM-62). El aviso visual y sonoro cubre todo pedido por aceptar, también los que ya estaban al abrir, y se repite cada 10 s hasta que deje de estar PAID; calla solo mientras su panel está abierto, se pide su motivo o su acción está en curso. Dice "Pedido por aceptar" y no "Pedido nuevo", porque puede llevar tiempo esperando. Falta volver a buscar repartidor: si nadie toma el pedido, la búsqueda termina (`FAILED_NO_COURIER` es final) y queda en Listos hasta que el dueño lo cancele. Faltan también el WS de pedidos nuevos, pausar la tienda, los indicadores, y el nombre y la hora de llegada del repartidor. PREPARING no es alcanzable. |
| MER-03 · Detalle de pedido (panel) · P0 | order-query, order-command, tracking | `GET /orders/{id}`, `GET /tracking/orders/{id}/track`, `…/acceptance`, `…/rejection`, `…/ready`, `…/cancellation` | Incompleto | Construida como panel sobre el tablero y el historial, con atajos A, R y L (BM-43). Cliente, teléfono, dirección escrita, método de pago y opciones no están en la respuesta. El recorrido guardado existe, pero la tienda no ve el mapa. Si nadie confirma un cambio, espera, lee el pedido y dice lo que hay antes de dejar repetir (BM-66). |
| MER-04 · Rechazar pedido (modal) · P0 | order-command, inventory | `POST /orders/{id}/rejection`, `POST /orders/{id}/cancellation`, `PUT /inventory/{sku}/sold-out` | Incompleto | Construida (BM-43); el mismo diálogo sirve para cancelar. Los dos roles rechazan, solo con el pedido en PAID (decisión 7), y el cliente lee el motivo. Con el motivo "Sin stock", la casilla "Marcarlos como agotados" los marca a la vez, sin marcar por defecto (BM-63). Son dos servicios: si uno falla, la pantalla dice si el pedido se rechazó y qué productos quedaron agotados. Desde BM-61, rechazar un pedido cobrado con tarjeta lo reembolsa, sin que la pantalla lo diga. |
| MER-05 · Ajustar tiempo de preparación (modal) · P1 | order-command | — | Incompleto | PREPARING, tiempo estimado y evento `PrepTimeChanged`. |
| MER-06 · Ticket e impresora · P1 | Local (Electron) | Datos de `GET /orders/{id}` | Cubierto | Impresión ESC/POS local. El nombre del cliente depende de MER-03. |
| MER-07 · Historial de pedidos · P1 | order-query | `GET /orders` (estado, fechas, paginación) | Incompleto | Construida con rango y estado, uno a la vez (BM-43). Falta buscar por cliente o producto, las columnas de cliente y pago, el total de pedidos y el CSV. |
| MER-08 · Catálogo · P0 | catalog (Strapi), inventory | `GET /stores/{slug}/menu` (BM-56), solo lectura, y `PUT /inventory/{sku}/sold-out` (BM-63) | Incompleto | Construida (BM-63) en una sola pantalla con MER-11, "Productos". Secciones, búsqueda, foto, precio, unidades e interruptor "Disponible", para el dueño y el personal. Se aparta del diseño en cuatro puntos: las secciones van una debajo de otra, con búsqueda, y no como filtro; una lista y no una tabla, para que quepan los avisos de cada producto; sin "Nuevo producto", "Importar" ni edición, que van en Strapi; y lo agotado en Strapi se ve, pero se cambia allí. |
| MER-09 · Editor de producto · P1 | catalog (Strapi) | — | Incompleto | Se edita en el panel de Strapi, que no se publica en Internet; la web no edita productos: la pantalla "Productos" lo dice. Sin variantes en el Sprint 4, y con el IVA incluido en el precio (ADR-017). |
| MER-10 · Importar menú con IA · P1 | ai-vision, RabbitMQ, catalog | — | Incompleto | OCR del menú (REQ-25). |
| MER-11 · Inventario · P2 | inventory | `GET /inventory` y `PUT /inventory/{sku}` (BM-60) | Incompleto | Construida (BM-63) dentro de "Productos". Los dos roles ven las unidades y las apartadas; solo el dueño ve "Ajustar". Fija cuántas quedan a la venta, sin motivo del ajuste. Si otro las cambió, lo dice y conserva lo escrito. Se escribe la cantidad en un diálogo, y no con − y + en la fila, para poder avisar. Mínimos, "Solo stock bajo" e historial de ajustes, después. |
| MER-12 · Reportes · P1 | reporting | — | Incompleto | KPIs y exportar. |
| MER-13 · Facturación SRI · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Eran facturas, firma y reintentos. |
| MER-14 · Marca · P1 | auth-tenant | — | Incompleto | Logo y color por tienda (marca blanca). |
| MER-15 · Horario y cobertura · P2 | catalog (Strapi) | — | Incompleto | Horario, zona y pedido mínimo. El horario vive en Strapi (BM-55). |
| MER-16 · Repartidores propios · P2 | auth-tenant, fleet | `GET` y `POST /tenants/{id}/users` (COURIER) | Incompleto | Prioridad a la flota propia: hoy el motor ofrece el viaje a cualquiera cercano. Quitar repartidor. |
| MER-17 · Personal · P2 | auth-tenant | `GET` y `POST /tenants/{id}/users` | Conflicto | Figma tiene tres roles (Dueña, Encargado, Caja). El sistema y el ZIP tienen dos. Falta cambiar o quitar personas. |
| MER-18 · Automatizaciones · P2 | n8n | — | Conflicto | El ZIP muestra el reporte diario de HU-03. Figma lo reemplazó por cinco reglas que no están en la arquitectura. |
| MER-19 · Disputas · P2 | — | — | Fuera del alcance | Retirado por ADR-016. Era responder disputas. |
| MER-20 · Configuración · P2 | auth-tenant | `GET /tenants/{id}` (nombre, RUC, plan) | Incompleto | Dirección, cuenta bancaria y comisión. |

### Administrador

| Pantalla | Servicio | Endpoint que existe hoy | Estado | Qué falta o choca |
|---|---|---|---|---|
| ADM-01 · Panel global · P1 | reporting, Prometheus | — | Incompleto | KPIs globales. |
| ADM-02 · Comercios · P1 | auth-tenant | `POST /tenants` (crear) | Incompleto | No hay endpoint para listar ni buscar comercios. |
| ADM-03 · Detalle de comercio · P1 | auth-tenant | `GET /tenants/{id}`, `PUT …/plan`, `…/suspension`, `…/reactivation` | Incompleto | KPIs, contacto y comisión. |
| ADM-03.m1 · Suspender comercio (diálogo) · P1 | auth-tenant | `POST /tenants/{id}/suspension` | Incompleto | No recibe motivo ni nota; el diseño los exige. |
| ADM-04 · Solicitudes de alta · P2 | auth-tenant | — | Conflicto | No hay solicitudes por aprobar: el admin crea el comercio ya activo. |
| ADM-05 · Repartidores · P2 | fleet | — | Incompleto | El motor no expone una API de repartidores. |
| ADM-06 · Pedidos y auditoría · P1 | order-query, tracking, payment | — | Incompleto | GLOBAL_ADMIN no puede leer pedidos (403). |
| ADM-07 · Comisiones y liquidaciones · P2 | payment, reporting | — | Incompleto | Liquidaciones. Comisión: 5% en ZIP, 8% en Figma. |
| ADM-08 · Disputas · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era la bandeja de disputas. |
| ADM-09 · Detalle de disputa · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era el detalle y la resolución. |
| ADM-09.m1 · Confirmar resolución (diálogo) · P1 | — | — | Fuera del alcance | Retirado por ADR-016. Era el reembolso parcial; el reembolso es siempre total (ADR-017). |
| ADM-10 · Revisión de fotos IA · P2 | ai-vision | — | Incompleto | Cola de fotos en revisión. |
| ADM-11 · Usuarios y roles · P2 | Cognito, auth-tenant | Usuarios de un comercio | Incompleto | Buscar, bloquear y ver a todos los usuarios. |
| ADM-12 · Salud de la plataforma · P2 | Prometheus | Métricas en el clúster | Incompleto | No hay API para la web. Grafana ya cubre esto. |
| ADM-13 · Registro de acciones · P2 | auth-tenant | Auditoría solo en logs | Incompleto | Guardar y consultar las acciones. |

## Diferencias entre el Figma y el material entregado

"ZIP" es el material de `propuesta/`.

El prototipo suelto y el que viene en el ZIP son el mismo archivo, byte por byte. Las diferencias están entre el Figma y el ZIP. Los 84 marcos del Figma coinciden con el ZIP en ID, nombre y tamaño, pero casi todos muestran otros datos de ejemplo.

| Tema | ZIP y prototipo | Figma | Qué hacer |
|---|---|---|---|
| MER-18 | Reporte diario de HU-03 | Cinco reglas automáticas | Volver al ZIP: HU-03 es un requisito |
| MER-01 | Paso 2 de 5, firma del SRI | Paso 2 de 4, subir el menú | Definir un solo asistente, sin la firma del SRI |
| MER-02 | Pedido nuevo destacado y bloques | Tablero de tres columnas | Quedarse con el tablero: calza con `GET /orders?status=` |
| MER-17 | Dueña y cajero | Dueña, Encargado y Caja | Dos roles |
| MER-13 | Ambiente de pruebas | Ambiente de producción | Fuera del alcance (ADR-016) |
| CUS-12 | Sin botón de cancelar | "Cancelar" con el pedido en camino | Quitarlo |
| CUS-12.m1 | Devuelve $5,85 | Devuelve $4,20 y retiene el envío | Reembolso completo |
| CUS-18 | Puntos por tienda | Puntos globales y por tienda | Fuera del alcance |
| ADM-03 | Pausar y suspender | "Ver como comercio" | Quitarlo: el admin no tiene tienda en su token |
| Comisión | 5% | 8% | Elegir una; la propuesta admite de 5% a 8% |
| CUR-04 | Cuenta de 15 s | Muestra 18 s | 20 s |
| Navegación | 185 conexiones distintas entre pantallas | 427, pero faltan 29 del ZIP | Conectar las que faltan |
| Pantallas sin conectar | Todas tienen enlaces | SHR-01 no lleva a ninguna; nada lleva a SHR-06, SHR-07, SHR-08, CUS-01, CUS-08.m1 ni CUR-13 | Conectarlas |
| Páginas | La guía pide 9 | Hay 4; falta "Flujo de la demo" | Crear la página de la demo |
| Componentes | Catálogo completo | Falta la mayoría: diálogo, hoja, tabla, banner, toast, entre otros | Completar los que usa P0 |
| Estados de carga, vacío y error | Descritos por pantalla | Sin marcos | Dibujarlos para P0 |

Errores que corregir en el material:

- El pedido #4821 se paga con tarjeta en el checkout, pero el repartidor cobra $5,85 en efectivo.
- El 11 de diciembre de 2026 es viernes, no jueves (ZIP). El 16 es miércoles, no martes (Figma).
- Los RUC de ejemplo de La Espiga no pasan el dígito verificador, así que `POST /tenants` los rechazaría.
- El ZIP dice que la firma vence en 28 días; con sus propias fechas son 91. Ya no hace falta corregirlo: MER-13 está fuera del alcance.
- ADM-12 en Figma muestra 3 brokers de Kafka; el clúster usa 1.
- En Figma, los botones de MER-06 salen cortados y un nombre de tienda se recorta en CUS-17.
