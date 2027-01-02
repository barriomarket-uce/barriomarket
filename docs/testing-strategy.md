# Estrategia de pruebas — BarrioMarket

> Correspondencia entre las cuatro pruebas que exige el proyecto (unitarias, funcionales, E2E y de carga) y los targets de Nx y los workflows que las ejecutan. Introducida en BM-26 (REQ-08).

## 1. Resumen

| Prueba | Qué valida | Cómo se implementa | Dónde corre | Cuándo |
|---|---|---|---|---|
| **Unitarias** | Dominio, casos de uso y adaptadores aislados (fakes, mocks, reglas de arquitectura) | Target `test` de cada proyecto: JUnit 5 + ArchUnit + JaCoCo (Java), `go test` + goleak (Go), Vitest (TypeScript) | Workflow `Unit Tests` (`unit-tests.yml`), check «Unit tests» con el reporte JUnit «Unit test results» | Cada PR hacia `qa` y `main` y cada push a `qa`/`main`, solo en proyectos afectados |
| **Funcionales** | Cada servicio como caja negra contra infraestructura real (PostGIS con `bm-schemas.sql`, Kafka, Apicurio, Redis, Mosquitto, DynamoDB Local) | Target `integration-test` con Testcontainers: `OrderFlowIT`, `OutboxRelayIT`, `OpenApiDriftIT`… (`order-command-service`); flujo HU-01 completo, oferta vencida, sin candidatos y evento duplicado (`fleet-dispatch-engine`) | Workflow `Functional Tests` (`functional-tests.yml`), check «Functional tests (Testcontainers)» con el reporte JUnit «Functional test results» | Igual que las unitarias |
| **E2E** | HU-01 y HU-02 a través de varios servicios: REST de `order-command-service` → Kafka/Avro → `fleet-dispatch-engine` → MQTT → courier-sim → `fleet-events` | Proyecto `apps/e2e-tests`, target `e2e` (Vitest + fetch + kafkajs + registry de Apicurio) contra Docker Compose (perfiles `infra` y `apps`) | Workflow `E2E Tests` (`e2e-tests.yml`), check `e2e` | PR hacia `main`, push a `qa`, `workflow_dispatch` |
| **Carga** | Latencia y errores HTTP bajo tasa constante, y asignación de repartidor para todos los pedidos | k6 (`infra/k6/order-dispatch-load.js`) + `nx run e2e-tests:load-verify` contra Docker Compose | Workflow `Load Tests` (`load-tests.yml`), check `load` | PR hacia `main`, push a `qa`, `workflow_dispatch` |
| **Carga de PROD** | ≈ 50 RPS por el gateway público con tokens de Cognito; asignación y proyección | `scripts/academy/prod-load.sh`: k6 (`infra/k6/prod-load.js`) y su verificador (§8) | AWS Academy: NLB en PROD; `port-forward` y tasa reducida en QA | Ciclo de PROD de cada hito; en QA solo para validar el script |
| **Seguridad (DAST)** | Vulnerabilidades de las APIs publicadas por Kong (REQ-05) | OWASP ZAP API scan (`scripts/academy/zap-scan.sh`) sobre la OpenAPI de los servicios Java, con un access token | AWS Academy: Kong por `port-forward` en QA, NLB en PROD | Cada ciclo QA y de PROD |

## 2. Unitarias y cobertura de `domain` (criterio QA de REQ-08)

El criterio es el mismo en los dos runtimes: **cobertura del paquete `domain` medida con todas las pruebas unitarias del servicio**, en la misma ejecución del target `test`, con un mínimo de **80 %**. Si baja, el target falla y el PR queda bloqueado.

| Servicio | Herramienta | Qué se mide | Medición (BM-26) |
|---|---|---|---|
| `order-command-service` | JaCoCo 0.8.16 (`prepare-agent`, `report` y `check` en la fase `test`) | Líneas de `ec.barriomarket.order.domain.**` (regla BUNDLE, `LINE COVEREDRATIO ≥ 0.80`) | 89,3 % (167/187 líneas) |
| `fleet-dispatch-engine` | `go test -coverpkg=./internal/domain/... -coverprofile=coverage.domain.out ./...` + `scripts/check-coverage.mjs` | Statements de `internal/domain` ejercitados por las pruebas de todos los paquetes | 92,3 % (72/78 statements) |
| `tracking-service` | Igual que `fleet-dispatch-engine` | Statements de `internal/domain` | 100 % (35/35 statements) (BM-47) |

- **Java:** el reporte HTML y XML de todo el servicio queda en `apps/order-command-service/target/site/jacoco` (output del target `test`, guardado en la caché de Nx). El `check` solo incluye el dominio. Con `-DskipTests` (`build`) no hay `jacoco.exec` y el `check` se salta.
- **Go:** las pruebas corren una sola vez (con `-race` en la configuración `ci`). Con `-coverpkg`, cada binario de prueba reporta los bloques del dominio, así que un mismo bloque aparece varias veces en el perfil. `check-coverage.mjs` (Node, multiplataforma, con sus propias pruebas `node --test`) cuenta cada bloque una vez y lo da por cubierto si algún binario lo ejecutó; el resultado coincide con `go tool cover -func`.

## 3. Funcionales

Cada servicio se prueba como caja negra contra contenedores reales con Testcontainers, sin Compose. Son las mismas pruebas de integración de BM-23 y BM-24, ahora reconocidas como la capa funcional:

- `order-command-service`: migraciones y repositorio, atomicidad del outbox, relevo leído con `KafkaAvroDeserializer` desde Apicurio, `OrderFlowIT` (flujo REST hasta Kafka), `FleetEventsConsumerIT` (avance del pedido con el viaje, pedido cancelado, conflicto de versión y registry caído), `TripCancellationIT` (cancelación con un servidor gRPC de prueba que responde, tarda, se cae y vuelve; con 409 o 503 no cambian ni el pedido ni el outbox) y drift de OpenAPI.
- **Plazos de las rutas REST (BM-66),** `RequestTimeLimitsIT` en `order-command-service`, `order-query-service` y `auth-tenant-service`. Usan la URL real de `application.yml`, con sus plazos, y los límites de la web menos los 1,8 s de Kong: 8,2 s para leer y 13,2 s para cambiar.
  - Conexiones ocupadas, tabla o fila bloqueada, base congelada antes y durante la espera, y `COMMIT` sin respuesta. En tiendas, también Cognito lento; en pedidos, un viaje detenido cuyo pedido no llega a cancelarse.
  - La misma instancia se recupera sola cuando la base vuelve.
  - Los plazos no cortan Flyway con dos instancias arrancando, el relay, la limpieza ni los consumidores.
- `fleet-dispatch-engine`: migraciones, flujo HU-01 completo (oferta en menos de 1 s y `CourierAssigned` leído con el registry), oferta vencida, `DispatchFailed` sin candidatos, evento duplicado y el ciclo del viaje hasta la entrega (segundo viaje, entrega repetida, repartidor desconectado y entrega procesada antes que el retiro). Para `CancelTrip`: la liberación con un segundo viaje, la cancelación contra la creación del mismo viaje en paralelo y la cancelación justo después de aceptar.
- `tracking-service`: recorrido completo desde `TripStarted` hasta `ended`; cliente conectado a una réplica que no recibe la telemetría; dos usos simultáneos del mismo ticket; el siguiente viaje del mismo repartidor no llega al cliente del anterior; Redis vaciado a mitad de viaje; corte de la suscripción de Pub/Sub sola (con una ACL de Redis, que sigue respondiendo a `PING`), y apagado. `order-query-service` se simula por HTTP. Los scripts Lua se prueban con los mismos casos en miniredis (unitarias) y en Redis real.
  - Historial (BM-47), con DynamoDB Local: recorrido completo tras la entrega y en páginas; 1500 puntos caducados delante de los válidos; DynamoDB congelado mientras el cliente recibe a tiempo, y su recuperación; arranque sin DynamoDB; apagado con puntos en la cola. Las credenciales (token caducado, IMDS sin respuesta) y los permisos se prueban en las unitarias, contra servidores HTTP falsos: DynamoDB Local no los comprueba.

- `inventory-service` (BM-60): dos instancias del servicio sobre el mismo PostgreSQL, llamadas por gRPC.
  - 500 pedidos a la vez para 50 unidades: se apartan 50. Falla si se quita el `FOR UPDATE`.
  - Productos en distinto orden sin interbloqueos (se busca en el registro de PostgreSQL), ajustes del dueño durante las reservas y 8.000 operaciones al azar con la semilla impresa. Al final, el stock cuadra con las reservas.
  - Cada fila de la tabla de estados de ADR-017, una vez y con ocho repeticiones simultáneas. Confirmar contra vencer, liberar contra confirmar y liberar contra reservar, en los dos órdenes.
  - Respuesta en menos de 3 s con el pool ocupado, una fila de stock bloqueada, las dos cosas a la vez y PostgreSQL congelado.
  - Las llamadas concurrentes repiten ante `UNAVAILABLE`, como hará quien use el servicio: en un equipo lento, una espera puede agotar su plazo.
  - Liberar por evento (BM-62), con Kafka y Apicurio reales: pedido cancelado, rechazado ya confirmado, evento repetido, reserva vencida, evento que llega antes que la reserva, fila bloqueada hasta que se libera y esquema desconocido, que se cuenta.
- `payment-service` (BM-61): dos instancias sobre los mismos PostgreSQL y Kafka. Las carreras se ordenan con señales en la pasarela, no con plazos fijos.
  - 40 solicitudes a la vez para un pedido: un solo cobro. Falla si se quitan el índice único y el bloqueo.
  - Cobrar y cancelar a la vez, en los dos órdenes: nunca queda dinero cobrado de un pedido cancelado.
  - Cada fila de la tabla de caídas de ADR-017, el cobro que llega después de la anulación y el que entra justo antes.
  - Reembolso repetido y reembolso que falla y se recupera; eventos repetidos, atrasados, desordenados y saltados.
  - Serie aleatoria con la semilla impresa: lo cobrado menos lo reembolsado en la pasarela coincide con los pagos.
  - Plazos: pasarela que no responde, pool ocupado, pedido bloqueado y PostgreSQL congelado, antes y después del cobro.
  - Datos de la tarjeta: solicitudes válidas, no válidas y mal formadas, con los logs en INFO y en DEBUG. Se buscan en respuestas, logs, métricas, tablas y eventos. Un control demuestra que la búsqueda encuentra.

### Contrato gRPC (BM-45)

Los dos lados generan su código desde el mismo `.proto` y prueban los mismos códigos de error y deadlines: el servidor Go con `bufconn` y el cliente Java contra un servidor real en un puerto local. `buf lint` corre en el `lint` de `contracts-proto` y `buf breaking`, en el workflow «Lint and Build». La interoperabilidad real entre Go y Java la demuestra la E2E, caso (i).

## 4. E2E (release gate)

Proyecto `apps/e2e-tests` (tags `scope:shared`, `type:e2e`, `lang:ts`). Precondición: Compose con los perfiles `infra` y `apps` y tres courier-sim en marcha (20 repartidores en la zona compartida y 1 en la de reutilización, con tramos de 3 s, y 1 en la de seguimiento, con tramos de 10 s y telemetría cada segundo); el target no los levanta.

- **(a) Camino feliz HU-01:** create → pago del cliente → acceptance → ready; `CourierAssigned` con ese `orderId` en `fleet-events` en menos de 5 s, y `OrderCreated`, `OrderPaid`, `OrderAccepted` y `OrderReadyForPickup` en orden y con el `tenantId` como clave. El estado leído puede ser `ASSIGNED`, `IN_TRANSIT` o `DELIVERED`, según el ritmo del simulador.
- **(b) Cancelación:** `OrderCancelled` en `order-events`; `ready` después → 409 con ProblemDetail.
- **(c) Transición inválida:** `ready` sin acceptance → 409 y ningún evento nuevo durante 3 s.
- **(d) RBAC y aislamiento:** un `CUSTOMER` en `acceptance` → 403; el dueño de otro tenant → 404.
- **(e) Tienda suspendida** (`tenants.e2e.ts`): con El Vecino, crear un pedido → 409; tras la reactivación, 201. Al terminar, también si falla, espera a que la tienda vuelva a recibir pedidos.
- **(f) Rechazo (BM-38):** pedido pagado y rechazado por `TENANT_STAFF` → `OrderRejected` en `order-events`; el cliente lee `REJECTED` con el motivo en `order-query-service`, y `acceptance` después → 409.
- **(g) Entrega (BM-44):** de `CREATED` a `DELIVERED`, leído por el cliente con todas sus fechas en orden; cada evento del viaje y del pedido aparece una vez, con el `correlationId` de `OrderReadyForPickup`.
- **(h) Segundo viaje (BM-44):** dos pedidos seguidos en la zona de reutilización van al mismo repartidor, en viajes distintos.
- **(i) Cancelación de un pedido asignado (BM-45):** el dueño cancela en cuanto llega `CourierAssigned`. Antes de que el simulador termine su primer tramo, Redis ya muestra al repartidor sin viaje, sin carga y sin lock: los avisos tardíos también liberan, así que leerlo después no probaría nada. El pedido queda `CANCELLED`, sin `TripStarted` ni `OrderInTransit`, y un segundo pedido va al mismo repartidor en otro viaje. El simulador no se entera de la cancelación, así que el caso espera a que termine sus dos tramos.
- **(j) Seguimiento en vivo (BM-46, `tracking.e2e.ts`):** el cliente y el personal de la tienda se conectan por WebSocket, reciben varias posiciones con `ts` creciente y el aviso de fin, y la conexión se cierra con 1000. Otro cliente de la misma tienda recibe 404 y no obtiene ticket. Un ticket usado da 401 y, tras la entrega, pedir otro da 409. Después los dos consultan el recorrido (BM-47), que tiene todas las posiciones recibidas en vivo, y el otro cliente recibe 404; la espera del historial tiene un límite de 10 s. Tarda unos 23 s: dos tramos de 10 s más la asignación, el cierre y el historial. Escribe en el log la latencia que ve el cliente, sin validarla: la medición de REQ-15 es BM-50.

**Pedido calculado por el servidor** (`order-pricing.e2e.ts`, BM-58, por Kong y con token):

- **(s)** (`tenants.e2e.ts`) un tenant nuevo no recibe pedidos si el catálogo no tiene su tienda → 404.
- **(t)** precio, envío, descuento y recogida alterados no cambian el pedido ni `OrderCreated`.
- **(u)** cada rechazo tiene su `code` y no crea un pedido: tienda inexistente, tienda cerrada, SKU inexistente y solicitud no válida. El producto agotado y el catálogo caído están en `OrderPricingIT`.
- **(v)** la misma `Idempotency-Key` da el mismo pedido, también con cinco envíos a la vez; con otro contenido, 422; de otro cliente, otro pedido.
- **(w)** el dueño y el personal leen el stock de su tienda; cliente y repartidor, 403; sin token, 401 (BM-60).
- **(x)** cada dueño ve y ajusta solo su tienda, aunque envíe otro `X-Tenant-Id`.
- **(y)** el dueño fija lo disponible de 0 a 9999; repetirlo no cambia nada y fuera de rango es 400.
- **(ak)** marcar agotado y ver lo que queda responden solo a sus grupos, y una tienda no marca productos de otra (BM-63).
- **(al)** un producto marcado no se puede pedir, conserva sus unidades y las vende otra vez al quitar la marca.
- **(am)** de dos ajustes sobre las mismas unidades, uno recibe 409 con las que hay.
- **(z)** el cliente paga el total de su pedido una vez, aunque lo pida cuatro más (BM-61).
- **(aa)** tras un rechazo se puede intentar con otra tarjeta, y solo valen las de prueba.
- **(ab)** el pedido de otro cliente se ve igual que uno que no existe; dueño, personal y repartidor, 403.
- **(ac)** un pedido cancelado o rechazado se reembolsa y ya no se puede pagar.
- **(ad)** una tarjeta que no responde deja el pago en proceso, y se resuelve sin el cliente.

**Compra completa** (`purchase.e2e.ts`, BM-62, por Kong y con token):

- **(ae)** crear aparta las unidades, pagar las vende y el pedido se entrega.
- **(af)** dos clientes piden la última unidad: uno la consigue y el otro recibe `INSUFFICIENT_STOCK`.
- **(ag)** un pedido pagado que se rechaza o se cancela devuelve el dinero y las unidades.
- **(ah)** un cobro que se conoce después de la cancelación se reembolsa.

**Vencimiento** (`nx run e2e-tests:e2e-expiry`, después de todas las demás). `docker-compose.expiry.yml` baja a 20 s el plazo de la reserva, solo para esta fase. El valor normal son 15 minutos.

- **(ai)** el pedido sin pagar se cancela con su motivo y devuelve sus unidades; el pagado sigue.
- **(aj)** stock, dinero y pedidos coinciden al final de todas las pruebas, también las de la web.

**Comprobación de consistencia** (`apps/e2e-tests/src/purchase`, solo para pruebas). Espera a que no quede nada en camino, con un plazo, y cruza los tres esquemas:

- un pedido pagado tiene su reserva `CONFIRMED` y un único pago `CAPTURED`, el que guarda como referencia;
- uno cancelado o rechazado, su reserva cerrada y ningún cobro sin reembolsar;
- uno `CREATED`, su reserva `RESERVED`;
- las unidades apartadas suman lo mismo que las reservas abiertas, y las físicas son las iniciales menos las vendidas. Esto último no se compara en los productos cuyo stock cambia una prueba a mano: los dos de `e2e-stock`, `SKU-E2E-REUSE-TORTA` y `SKU-APLANCHADO`. Una prueba unitaria fija esa lista.

`check.ts prove` altera un dato de cada tipo en una copia en memoria y falla si alguno no se detecta. `outages.ts` mata cada servicio con pedidos en curso y ejecuta la misma comprobación al volver.

**Tiendas de prueba:** `apps/e2e-tests/test-stores.json`. Las agrega `deploy/compose/docker-compose.e2e.yml`, que además usa un proyecto de Compose y unos volúmenes propios. Existen solo ahí: no están en la imagen de Strapi, en Helm ni en el Compose normal. Ninguna prueba compra en La Cuchara, que tiene horario.

| Tienda | Para qué |
|---|---|
| `e2e-reuse` | Casos (h) e (i): un repartidor a solas |
| `e2e-tracking` | Caso (j) y el mapa en vivo de la web |
| `e2e-no-couriers` | Pedidos sin repartidor, en la web |
| `e2e-closed` | Tienda cerrada a cualquier hora |
| `e2e-stock` | Casos (ak) a (am) y productos del comercio en la web: su dueño cambia el stock a mano |

Cada caso sigue sus pedidos por `orderId` y los consumidores leen desde el offset que tenía cada partición al empezar el caso. Antes del primero, la suite espera hasta 120 s a que el catálogo tenga las tiendas. Detalle en `apps/e2e-tests/README.md`.

**Zona de dispatch:** `apps/e2e-tests/dispatch-area.json` es la única fuente del centro (−0,1807, −78,4678, Quito) y del radio (1,5 km) que usan courier-sim, la E2E y k6. Repartidores y puntos de recogida quedan a ≤ 1,5 km del centro, así que cualquier par está a ≤ 3 km, dentro del radio de búsqueda de `fleet-dispatch-engine`. Una prueba unitaria falla si el radio supera 1,5 km.

**Zona de reutilización:** `apps/e2e-tests/reuse-area.json` (−0,2800, −78,5400, radio 0,5 km) tiene un solo repartidor, `reuse-courier-001`. Queda a unos 13 km de la otra, así que ninguna alcanza a la otra y los casos (h) e (i) son deterministas. Una prueba unitaria lo comprueba.

**Zona de seguimiento:** `apps/e2e-tests/tracking-area.json` (−0,0500, −78,4400, radio 0,5 km) tiene un solo repartidor, `tracking-courier-001`, con la misma comprobación. Es otra zona porque sus tramos son más largos: con 3 s habría muy pocas posiciones.

**Snappy:** `fleet-dispatch-engine` produce con franz-go, que comprime los lotes con Snappy por defecto; kafkajs solo trae gzip, por eso `apps/e2e-tests` registra el códec `kafkajs-snappy`. Sin él, el consumidor se cae al leer `fleet-events`, y el colector ahora convierte esa caída en un error de la prueba en lugar de un timeout.

### Web por Kong (BM-41)

`nx run web:e2e` prueba la web con Playwright y Chromium contra el perfil `web` de Compose: la imagen de producción detrás de un Kong con las rutas del clúster. Corre en el mismo job, después de la E2E de servicios, que sigue sin pasar por Kong. Cada caso se ejecuta a 390×844 y a 1440×900 y falla si la CSP bloquea algo. La excepción es `live.spec.ts`, que corre una vez.

- **Mapa en vivo (BM-48, `tracking.spec.ts`):** con pedido, tickets y WebSocket simulados: el repartidor se mueve y la pantalla pasa sola a "Entregado"; un corte muestra "Actualizando…", pide otro ticket y solo una posición nueva lo quita; sin imágenes del mapa el seguimiento continúa; antes de IN_TRANSIT no se pide ticket; recargar conserva el recorrido; en camino no existe "Cancelar"; axe en claro y oscuro.
- **Entrega real (BM-48, `live.spec.ts`):** pedido, asignación, MQTT, WebSocket y recorrido de verdad por Kong. Usa la zona de seguimiento de la E2E de servicios, que tiene un solo repartidor: por eso es una sola prueba, en un solo tamaño y después de esa suite. Tarda unos 24 s.
- **Pago (BM-63, `payment.spec.ts`):**
  - Compra completa pagando en la pantalla, tarjeta rechazada y después aprobada, cancelación con el reembolso visible, y pago solo con teclado.
  - Un solo cobro, en un solo tamaño: tarjeta que cobra sin responder, respuesta perdida, solicitud que no llega, dos pestañas con doble clic, y sesión que se renueva o termina.
  - El número, el vencimiento y el CVC se buscan en el almacenamiento, la dirección, el historial, los atributos, la consola y las demás solicitudes.
  - Un número que no es de prueba se borra al pegarlo, también con espacios o guiones, y no se envía.
  - El pago vencido con un cobro en curso está en las unitarias (`src/customer/payment.test.tsx`), porque necesita el plazo corto de la fase de vencimiento.
- **Productos y stock (BM-63, `products.spec.ts`):** en `e2e-stock`, con un producto por tamaño de pantalla, porque los dos corren a la vez.
  - El dueño ajusta y el cliente compra hasta lo que queda; el personal marca agotado, el cliente lo ve y las unidades siguen.
  - Dos sesiones del dueño sobre el mismo producto, y un pedido real que aparta unidades con el diálogo abierto: 409 con lo que hay, sin perder lo escrito.
  - Un 503 que sí guardó y otro que no: la pantalla relee y dice lo que hay, sin repetir el cambio.
- **Cambios de un pedido sin confirmar (BM-66, `merchant.spec.ts` y `orders.spec.ts`):** la tienda acepta y el cliente cancela, el cambio se guarda y la respuesta es un 503 sin `code`: la web muestra lo guardado, con una sola solicitud. Si no se guardó, pide cancelar otra vez.
  - Rechazo con la marca, y la marca hecha con el rechazo fallido.
  - Compra completa con inventario sin responder a la consulta.
  - Los relojes iguales, las respuestas viejas y los fallos parciales están en las unitarias (`store-stock.test.ts`, `products.test.tsx` y `screens.test.tsx`).
- **OpenStreetMap:** ninguna prueba lo llama. Los fixtures responden las imágenes y, además, Chromium no puede resolver ese dominio.
- **Roles:** el cliente ve `/cliente` y recibe "Acceso denegado" en `/comercio`; dueño y personal, al revés; el repartidor solo ve la explicación.
- **Sesión:** recargar la mantiene, salir la termina y revoca el refresh token, y tras el login se vuelve a la ruta pedida solo si es interna y del rol.
- **Origen sin HTTPS:** login desde `http://barriomarket.test` con `isSecureContext` en `false`, como con el NLB.
- **Gateway:** `GET /api/v1/orders` da 200 con el token y 401 sin él; las rutas de API desconocidas dan 404 en JSON. Desde los orígenes de desarrollo (`localhost:3000` y `localhost:5173`) el CORS sigue funcionando con las cabeceras de seguridad, y sin CORS el navegador bloquea la respuesta (BM-50).
- **Accesibilidad:** axe sin problemas graves ni críticos en las pantallas, también las del pago y los productos, en claro y oscuro; login y pago solo con teclado.

## 5. Carga (release gate)

- `infra/k6/order-dispatch-load.js` (no `smoke.js`, que `up.sh` ejecuta contra Kong y llega con sus rutas): escenario `constant-arrival-rate` de **3 flujos/s durante 60 s**, cada flujo con create → pago → acceptance → ready: ≈ 180 pedidos. El pago y la espera hasta PAID llevan su propia etiqueta y no entran en los umbrales; un pago fallido hace fallar la prueba (BM-62). Los pedidos alternan La Espiga y El Vecino, así que usan dos de las seis particiones. Antes espera al catálogo; esas solicitudes no cuentan (BM-58). Thresholds: `http_req_failed < 1 %` y `p(95)` de `http_req_duration < 500 ms`.
- El job usa courier-sim con **200 repartidores**, al menos uno por pedido: así ningún pedido espera a que termine otra entrega y la medida es la del despacho.
- `nx run e2e-tests:load-verify` lee el resumen de k6, los eventos de la corrida en `order-events`, `order-ready-topic` y `fleet-events` (los pedidos del cliente `load-<RUN_ID>`) y `/metrics` de `fleet-dispatch-engine`. Falla si algún pedido listo no tiene `CourierAssigned`, si hay `DispatchFailed` o si el **p99 de `dispatch_assignment_seconds` (interpolado por buckets, como `histogram_quantile`) es ≥ 1 s**. El reporte va al job summary.
- La carga de REQ-08 en PROD (≈ 50 RPS contra el NLB, errores < 0,1 %) no es de este gate: ver §8.

### El reloj del equipo

k6 y los scripts miden con la hora del sistema. Si Windows la corrige durante una carga, la diferencia aparece como latencia: en BM-64, un ajuste de 6,1 s pareció una lectura de stock de 6,1 s.

**Al terminar cada medición se revisan los ajustes de hora.** En PowerShell, con el inicio y el fin de la carga:

```powershell
Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='Microsoft-Windows-Kernel-General'; Id=1; StartTime='2027-01-01 15:29'; EndTime='2027-01-01 15:36' } |
  ForEach-Object { '{0:o} -> {1:o}' -f $_.Properties[1].Value, $_.Properties[0].Value }
```

Una ejecución con un salto dentro de la carga **no vale para los tiempos** y se repite. Los ajustes de menos de 1 ms son normales. Si no hubo ninguno, PowerShell dice que no encontró eventos.

## 6. Por qué E2E y carga son el release gate

Las unitarias y funcionales validan cada servicio por separado y corren en cada PR hacia `qa`. La E2E y la carga necesitan varios servicios juntos (≈ 3–4 min de build e inicio de Compose por job), así que no corren en cada PR de feature: corren en el **PR `qa → main`** y en cada **push a `qa`**, para detectar una regresión de integración antes de abrir el release. Los checks `e2e` y `load` deben ser **obligatorios** en la protección de `main`, junto con «Lint and build», «Unit tests», «Functional tests (Testcontainers)», `commitlint` y `terraform` (lo configura un administrador del repositorio; desde BM-36 `qa` y `main` exigen los checks por nombre de job).

## 7. Ejecución local (PowerShell)

Desde la raíz del repositorio, con Docker Desktop, Node 22 (`npm ci`), Go 1.27 y k6:

```powershell
# Si la consola define NoDefaultCurrentDirectoryInExePath, quitarla antes de usar Nx
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue

# Unitarias (con cobertura de domain) y funcionales de los proyectos afectados
npx nx affected -t lint test integration-test build --base=origin/qa

# Stack de Compose. El segundo archivo agrega las tiendas de prueba y usa un proyecto y unos volúmenes propios.
# Los puertos son los del Compose normal: hay que apagarlo antes
$files = '-f', 'deploy/compose/docker-compose.yml', '-f', 'deploy/compose/docker-compose.e2e.yml'
docker compose @files --profile infra --profile apps --profile web up -d --build --wait

# courier-sim en otra consola, en la zona de dispatch compartida (20 repartidores para E2E, 200 para carga).
# La E2E necesita además los de las zonas de reutilización y de seguimiento: ver apps/e2e-tests/README.md
$area = Get-Content apps/e2e-tests/dispatch-area.json | ConvertFrom-Json
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 20 -mode accept `
  -center "$($area.centerLat),$($area.centerLon)" -radius-km $area.radiusKm -leg-duration 3s

# E2E
npx nx run e2e-tests:e2e

# Web por Kong (http://localhost:8088)
npx playwright install chromium
npx nx run web:e2e

# Carga: Compose limpio (down -v y up) y courier-sim con -couriers 200
k6 run -e RUN_ID=local1 infra/k6/order-dispatch-load.js
npx nx run e2e-tests:load-verify

# Apagar
docker compose @files --profile infra --profile apps --profile web down -v
```

La carga debe correr sobre un stack limpio, para que los histogramas y los repartidores no arrastren datos de otra corrida.

## 8. Carga de PROD (REQ-08, BM-35)

Criterio PROD de REQ-08: k6 de ≈ 50 RPS contra el NLB con errores < 0,1 %. A diferencia del release gate, pasa por Kong con tokens reales de Cognito, así que mide también el gateway, el JWT y el rate limiting.

**Escenario (`infra/k6/prod-load.js`):** cuatro escenarios `constant-arrival-rate` durante 2 min, con las tasas en solicitudes por minuto para que `SCALE` también funcione por debajo de una por segundo.

| Escenario | Tasa (SCALE = 1) | Qué hace |
|---|---|---|
| `read_by_id` | 20/s | `GET /api/v1/orders/{id}` como `CUSTOMER` sobre el *pool* de lectura |
| `list` | 16/s | `GET /api/v1/orders?limit=20`, alternando `TENANT_OWNER` y `CUSTOMER` |
| `create` | 10/s | `POST /api/v1/orders` como `CUSTOMER` (el pedido queda `CREATED`) |
| `flow` | 1 flujo/s ≈ 3/s, más el pago | create → pago → acceptance → ready; ≈ 120 pedidos que asigna courier-sim |

- El pago (`phase:payment`) y la espera hasta PAID (`phase:wait`) no entran en estas tasas ni en los umbrales; un pago fallido o un 429 hacen fallar la prueba (BM-62).
- Los pedidos de `create` nadie los paga: se cancelan solos 15 minutos después. Esa escritura puede coincidir con otra medición.
- **Si la hora de Docker salta, la ejecución no es válida.** En BM-62, el reloj de WSL iba un 8 % lento y se corregía de golpe: el script vio un cambio de la hora de arranque y lo tomó por un reinicio. Apagar WSL (`wsl --shutdown`) suele corregirlo; reiniciar solo Docker Desktop no bastó.
- Total ≈ 50 solicitudes/s; el 72 % son lecturas de `order-query-service`.
- Al menos un repartidor por flujo, para que ningún pedido espere una entrega: `prod-load.sh` inicia 200 repartidores con un prefijo de ID propio por corrida (`load-<RUN_ID>`).

**Clasificación de respuestas (umbral de 0,1 %, ≈ 6 errores de 6.000):**

- Solo las solicitudes de los escenarios llevan el tag `phase:load`, y los thresholds usan esas submétricas: `http_req_failed{phase:load} < 0.001` y `p(95)` de `http_req_duration{phase:load} < 500 ms`. El login de Cognito y el *setup* (`phase:setup`) no cuentan.
- **Sin 404 esperados:** el modelo de lectura es eventualmente consistente, así que `setup()` crea un *pool* de 20 pedidos y sondea cada uno hasta que `order-query-service` responde 200; las lecturas por id solo usan ese *pool*. Un listado nunca responde 404. Los comandos del owner van a `order-command-service`, que es consistente de inmediato.
- **429:** cuenta como error y además tiene su propio contador `rate_limited` con threshold `count == 0`. 50 RPS desde una IP deben quedar bajo el límite de 100/s por IP de `bm-rate-limit` (ADR-010).
- Cualquier otro 4xx o 5xx es un error.

**Verificador (`apps/e2e-tests/src/load/verify-prod-load.ts`):** en AWS el tenant sale del token (todos los flujos usan el tenant demo) y Kafka no es accesible desde fuera del clúster, así que no se reutiliza `load-verify`. El reporte tiene dos partes:

- **Pedidos y HTTP:** toma los pedidos de la corrida de la API de lectura por Kong (owner, `from` = `createdAt` del primer pedido del *pool*, en hora del servidor), con paginación *keyset*. Espera hasta 60 s a que cada flujo completado tenga repartidor (`ASSIGNED`, `IN_TRANSIT` o `DELIVERED`) o `DispatchFailed`. Límites: todos con repartidor, errores < 0,1 % y p95 HTTP < 500 ms.
- **Latencias:** p99 de `dispatch_assignment_seconds` < 1 s y p95 de `order_projection_lag_seconds` < 500 ms, con el número de observaciones de cada cuantil.

**Las latencias son solo de la carga (BM-50).** Los histogramas cuentan desde que arrancó cada pod, así que el script lee las métricas de **cada pod** de `fleet-dispatch-engine` y `order-query-service` justo antes de k6 y otra vez cuando los pedidos se asientan. Resta pod por pod, por su nombre, y después suma. Un pod nuevo, por ejemplo del HPA, parte de cero.

**Las latencias quedan sin medir,** con el pod y el motivo en el reporte, si:

- un pod se reinició, desapareció o no respondió: lo que observó se perdió;
- un pod listo no se leyó, porque apareció al final;
- un pod no publica `process_start_time_seconds`: no se sabría si se reinició. Se admiten 5 s de diferencia entre las dos lecturas, porque esa hora se mueve cuando se corrige el reloj del nodo;
- hay más asignaciones que flujos de k6: algo más estaba despachando;
- hay menos observaciones que pedidos con repartidor, o ninguna: se perdió parte de la medida.

En ese caso los valores salen marcados como parciales y no se comparan con ningún límite.

| Código | Qué significa |
|---|---|
| 0 | Todo pasó |
| 1 | Falló k6, un pedido, HTTP o una latencia. Un fallo de pedidos o HTTP da 1 aunque las latencias no se midieran |
| 2 (`NOT VALID`) | Los pedidos y HTTP pasaron, y las latencias no se midieron. También si falla la línea base; en ese caso no se envía carga |

- **Latencias de PROD:** salen de una ejecución **sin drenado y con código 0**.
- **Ejecución con drenado:** se acepta un 2 solo si la causa es un pod del nodo drenado. Un 1 es un fallo.
- **Límite conocido:** no se ve un pod de `order-query-service` que nace y desaparece, o que nace y se reinicia, durante la misma carga. El HPA tarda al menos 5 min en quitar una réplica, así que solo pasaría con una caída o en el drenado. En `fleet-dispatch-engine` sí se nota: hay menos observaciones que pedidos con repartidor, y el resultado es 2.

**Medido en PROD (BM-51, 2026-12-28):**

| Medida | Sin drenado, 2 min | Con el drenado de un nodo, 3 min |
|---|---|---|
| Solicitudes, y errores | 6.003, 0 | 9.001, 6 (0,067 %) |
| p95 HTTP | 187,5 ms | 188,9 ms |
| p95 de Kong | 1 ms | 3 ms |
| Pedidos listos con repartidor | 120 de 120 | 179 de 179 |
| p99 de asignación | 60,0 ms | No válido |
| p95 de la proyección | 88,4 ms | No válido |
| Código | 0 | 2, por el pod de `fleet-dispatch-engine` del nodo drenado |

**Medido en QA (BM-65, 2027-01-02),** al 20 % de la tasa durante 1 min: 594 solicitudes, 0 errores y 0 respuestas 429; p95 HTTP de 275,2 ms y de Kong de 2 ms; 13 de 13 pedidos con repartidor; p99 de asignación de 48,4 ms y p95 de la proyección de 23,7 ms.

**Drenado de un nodo con Kong y `order-command-service` (BM-54, kind, 2026-12-28):** 3 min de carga y el drenado a los 50 s. Límites, fijados antes de medir:

| Medida | Límite | Antes (4 ejecuciones) | Con conexión de 300 ms (4 ejecuciones) |
|---|---|---|---|
| Solicitud más lenta dentro de Kong | < 2 s | No cumple: hasta 8 colgadas por ejecución, cortadas a los 29,4–29,8 s | 0,90 a 1,89 s |
| Errores | < 0,1 % | 0,067 a 0,089 % | 0 a 0,044 % |
| Respuestas 429 | 0 | 0 | 0 |
| p95 HTTP | < 500 ms | 9 a 13 ms | 10 a 11 ms |
| Pedidos perdidos o duplicados | 0 | 0 | 0 |
| Código 2 | Solo por un pod del nodo drenado | No se cumple: además, dos motivos falsos | Igual. Aceptado como excepción |

- **La cuarta de después es la repetición** que se hizo al no cumplirse la condición del código 2. Dio lo mismo.
- **Falta confirmarlo en AWS,** en el ciclo de PROD de H4, que es el siguiente con drenado. BM-65 no drenó ningún nodo: máximo dentro de Kong, número de 504 y avisos de tiempo agotado hacia pods vivos.
- Causa, costo en el p99, límites del registro y alternativa: [ADR-010](adr/ADR-010-kong-api-gateway-nlb.md).

**Ejecución:** `prod-load.sh` comprueba antes de empezar que el clúster y las réplicas son los del perfil, hace todo y detiene al final cada proceso que inició (port-forwards y courier-sim). Los reportes quedan en `~/.bm-academy/prod-load/<RUN_ID>/`, fuera del repositorio.

```bash
# PROD: 50 RPS durante 2 min contra el NLB
bash scripts/academy/prod-load.sh --profile full

# QA: solo valida el script, por port-forward y al 20 % de la tasa
bash scripts/academy/prod-load.sh --profile integration --scale 0.2 --duration 1m

# En el clúster local (deploy/kind/README.md)
bash scripts/academy/prod-load.sh --target kind --duration 1m
```

## 9. OWASP ZAP (REQ-05, BM-35)

Criterio QA de REQ-05: OWASP ZAP sin hallazgos High.

- **Imagen:** `ghcr.io/zaproxy/zaproxy:2.17.1`, fijada por digest en `scripts/academy/zap-scan.sh`.
- **Alcance:** API scan (`zap-api-scan.py -f openapi`: pasivo y activo) de la OpenAPI de los cuatro servicios publicados por Kong: `order-command-service`, `order-query-service`, `auth-tenant-service` y `tracking-service` (BM-50). Los specs declaran el servidor relativo `/`; `infra/zap/openapi-copy.mjs` escribe una copia apuntando al objetivo.
  - Desde entonces se suman `catalog-service` (BM-56) e `inventory-service` (BM-60). Este último se escanea con el SKU `SKU-ZAP`, que ninguna tienda vende: el `PUT` nunca cambia el stock de un producto real. Los dos se escanearon en QA en BM-65.
  - `payment-service` (BM-61) se escanea como `demo-customer`, con un pedido suyo cancelado sin pagar (BM-62): cada cobro responde 409, y la comprobación previa usa la tarjeta rechazada, así que no puede mover dinero. El script lo comprueba antes y, si recibe otra cosa, no escanea. En BM-61 se probó en local contra el Kong de Compose, con un pedido ya pagado: sin alertas altas ni medias y sin ningún cobro.
- **La consulta de stock del cliente (BM-67)** se escanea aparte, como `demo-customer` y solo esa ruta: un comercio recibe 403, y sin el ID de una tienda real la respuesta es 400. Antes de escanear, `infra/zap/store-stock.mjs` exige un 200 con productos. Su reporte se llama `inventory-service-customer`. Con las siete APIs son ocho escaneos. Ensayado en kind con ZAP: 0 High y 0 Medium en 37 s.
- **Fuera del alcance:** el WebSocket de `tracking-service` (`/ws/v1/tracking`). No está en su OpenAPI, y `zap-api-scan.py` no prueba mensajes de WebSocket. Su ticket de un solo uso y el acceso a pedidos ajenos los cubren las pruebas del servicio y la E2E (j).
- **Pedido real:** antes de escanear, el script pide por la API el pedido `DELIVERED` más reciente de la tienda y lo pone como ejemplo de `orderId` en la copia (`infra/zap/delivered-order.mjs`). Sin él, ZAP envía el texto `orderId` y el servicio responde 404 sin leer nada, como pasó en los ciclos de H2.
  - `DELIVERED` es un estado final: los cinco comandos de `order-command-service` responden 409. Al terminar, el script comprueba que el estado y `orderVersion` son los mismos; si cambiaron, falla.
  - Si la tienda no tiene ningún pedido `DELIVERED`, termina antes de escanear y pide ejecutar `tracking-latency.sh`.
- **Límites del escaneo:** `auth-tenant-service` se escanea sin un `tenantId` real, porque ZAP podría crear usuarios en Cognito. Los filtros de fecha y el cursor del listado de pedidos llevan valores que no son válidos y responden 400.
- **Objetivo:** en QA, Kong por `port-forward` (el contenedor lo alcanza como `host.docker.internal`); en PROD, el NLB.
- **Autenticación:** access token de `demo-owner` (`--user` para otro usuario semilla), obtenido de Cognito con la contraseña guardada en SSM. Viaja solo en el entorno del contenedor (`ZAP_AUTH_HEADER_VALUE`) y nunca se imprime. ZAP usa 2 hilos por host para no chocar con el límite de 100 solicitudes/s.
- **Reglas:** `infra/zap/rules.tsv` (formato de configuración de ZAP). Un falso positivo se marca `IGNORE` con una justificación en la cuarta columna; `zap-report.mjs` rechaza un `IGNORE` sin justificación.
- **Cabeceras de seguridad (BM-50):** los avisos 10021 (`X-Content-Type-Options`) y 90004 (`Cross-Origin-Resource-Policy`) ya no deben aparecer en la API, porque Kong pone las dos en todas sus respuestas ([ADR-010](adr/ADR-010-kong-api-gateway-nlb.md)). Si vuelven, falta `bm-security-headers` en alguna ruta. `test-kong-gateway.mjs` y `smoke.js` también las comprueban.
- **Medido en QA (BM-50, 2026-12-28):** 0 High y 0 Medium en las cuatro APIs, sin 10021, 90004 ni 10036, en 15 min 22 s. Queda un Low, 100001: rutas que no son de la API y que responde la web.
- **Medido en PROD (BM-51, 2026-12-28), contra el NLB:** el mismo resultado, en 12 min 18 s.
- **Medido en QA (BM-65, 2027-01-02):** los ocho escaneos, con 0 High y 0 Medium y el mismo Low, en 18 min 59 s.
- **Resultado:** reportes HTML y JSON por API en `~/.bm-academy/zap/<fecha>/`, fuera del repositorio. `zap-report.mjs` resume las alertas por riesgo y falla si alguna alerta **High** no tiene un `IGNORE` justificado.

```bash
# QA y PROD, en el ciclo de cada hito
bash scripts/academy/zap-scan.sh --profile integration
bash scripts/academy/zap-scan.sh --profile full
```

## 10. Recuperación de pods (REQ-18, BM-49)

`scripts/academy/pod-recovery.sh` borra pods y despliega de nuevo los servicios mientras hay tráfico constante por Kong. La lógica y los límites están en `apps/e2e-tests/src/recovery/`, con pruebas unitarias.

**Antes de tocar nada,** comprueba que el contexto de `kubectl` y su clúster son los esperados, y que las réplicas corresponden al perfil. Si no, termina.

**Tráfico, sin reintentos:** 30 solicitudes por segundo.

| Sonda | Tasa | Respuesta correcta |
|---|---|---|
| `web` | 10/s | La página de `/login` |
| `read` | 10/s | El pedido solicitado, de `order-query-service` |
| `create` | 5/s | 201 con `orderId` y `Location`, de `order-command-service` |
| `track` | 5/s | El recorrido del pedido solicitado, de `tracking-service` |

Un 2xx con otro contenido, un 404 o un 405 cuenta como respuesta de otro servicio: todo lo que se pide existe.

**Pasos:** 15 s de línea base; después, para cada servicio, borrar un pod y hacer un `rollout restart`; en PROD, al final, borrar un pod de Kong con el tráfico entrando por el NLB.

**Límites, fijados antes de medir:**

| Paso | QA (1 réplica) | PROD (2 réplicas) |
|---|---|---|
| Borrar un pod | Vuelve en ≤ 30 s (web y tracking) o ≤ 90 s (Java), y no falla otro servicio | Racha < 1 s en cada paso y ≤ 0,1 % de errores en la suma de los 4 |
| Rollout | Racha < 1 s en cada paso y ≤ 0,1 % de errores en la suma de los 4 | Igual |
| Pod de Kong | No se ejecuta | Racha < 1 s, ≤ 1 % de errores y ninguno después de 60 s |
| Siempre | 0 respuestas de otro servicio, 0 pedidos perdidos y 0 duplicados | Igual |

- **Pedidos:** cada uno lleva un `productId` único. Al final se comparan con los que lista la API. Uno sin respuesta es "ambiguo": el informe dice cuántos existen.
- **En QA, borrar `order-query-service` corta también el recorrido,** porque `tracking-service` le consulta el pedido. El informe lo atribuye a ese paso.
- **Un fallo del `port-forward` invalida la prueba** (código de salida 2): no dice nada de los servicios.
- **Kong solo se borra detrás de un balanceador:** en PROD, o al final del ciclo de QA con `--only gateway` (§14). En kind, HAProxy ocupa el lugar del NLB: prueba el paso, no el NLB.
- **Medido en QA (BM-50, 2026-12-28):** 0 errores en 4.057 solicitudes de los rollouts. Los pods borrados volvieron en 13,4 s (web y tracking), 17,1 s (`order-query-service`) y 22,4 s (`order-command-service`). De 1.265 pedidos, ninguno perdido ni duplicado.
- **Medido en PROD (BM-51, 2026-12-28):** 0 errores en 3.330 solicitudes al borrar pods y en 7.241 de los rollouts. Al borrar un pod de Kong, 1 error en 2.561 (0,04 %), a los 31,5 s. De 2.414 pedidos, ninguno perdido ni duplicado.
- **Medido en QA (BM-65, 2027-01-02):** 0 errores en 4.272 solicitudes de los rollouts. Los pods borrados volvieron en 12,2 s (tracking), 14,6 s (web), 22,3 s (`order-query-service`) y 27,2 s (`order-command-service`). De 1.317 pedidos, ninguno perdido ni duplicado.
- `fleet-dispatch-engine` no recibe tráfico por Kong. Lo cubre el drenado de un nodo durante `prod-load.sh`, que exige un repartidor para cada pedido listo. Si el nodo tiene uno de los pods que se miden, las latencias de esa ejecución no valen y el código es 2 (§8). En BM-51, todos los pedidos listos tuvieron repartidor.
- **Drenar un nodo con Kong y otro servicio** tiene su propio caso medido y sus límites en §8 (BM-54). Después de ese arreglo, `pod-recovery.sh` en kind dio 0 errores en 9.891 solicitudes, y de 1.692 pedidos ninguno se perdió ni se duplicó.

## 11. HPA bajo carga (REQ-22, BM-49)

`scripts/academy/hpa-load.sh` lleva `order-command-service` de 2 a 3 réplicas en PROD, y de 1 a 2 en QA, solo con cambios de pedidos: crear, pagar y aceptar (`infra/k6/hpa-load.js`). Desde BM-62 el pago llega por evento: con 60/s son 40 solicitudes y 20 cobros por segundo. El tiempo de `payment-service` se informa aparte y no entra en el p95. No cambia el umbral, la ventana ni los requests. Hace la misma comprobación previa que la sección 10 y, en QA, exige que algún nodo tenga sitio para otro pod.

**Tasa:** el HPA necesita más del 66 % del request (60 % más su tolerancia del 10 %) durante 180 s, es decir, más de 99m por pod. Costo medido en kind con el contador de CPU del contenedor, en un pod ya usado:

| Escrituras/s en un pod | CPU | Por escritura |
|---|---|---|
| 0 | 7,0m | — |
| 10 | 64,3m | 5,7 ms |
| 20 | 107,2m | 5,0 ms |
| 40 | 142,8m | 3,4 ms |
| 35, tras 4 min más de carga | 71m | 1,8 ms |

El costo depende de lo caliente que esté la JVM: un pod recién creado gasta mucho más. Por eso `hpa-load.sh` va justo después de `pod-recovery.sh`, que renueva los pods.

- **Tasas:** 60/s en PROD y 30/s en QA, 30/s por pod. El máximo es 70/s: con 80/s, y una sola dirección de origen, Kong devolvió 4 respuestas 429 en 20.829, porque cuenta por segundo y la carga no es perfectamente uniforme.
- **Medido en kind,** con los requests de AWS y pods recién creados:

  | Perfil | Tasa | Réplica pedida | Lista | CPU en la ventana | Errores | p95 |
  |---|---|---|---|---|---|---|
  | PROD (2 → 3) | 60/s | 213 s | 223 s | 82–192 % | 0 de 15.300 | 27,7 ms |
  | QA (1 → 2) | 30/s | 196 s | 212 s | 75–182 % | 0 de 7.293 | 14,0 ms |

- **Medido en kind en BM-62,** con 60/s, que ahora son 40 solicitudes y 20 cobros por segundo:

  | Versión | Réplica pedida | Lista | CPU en la ventana | Errores | p95 |
  |---|---|---|---|---|---|
  | `qa` | 206 s | 216 s | 129–236 % | 0 de 14.826 | 14,6 ms |
  | BM-62 | 215 s | 226 s | 114–223 % | 1 de 10.251, y 0 de 5.127 cobros | 14,3 ms |

- **El disco del equipo puede hacer fallar la prueba en kind.** Durante la carga, el disco tardó varias veces de 1,3 a 1,9 s en confirmar una escritura, también en un archivo ajeno a PostgreSQL, y todos los `COMMIT` esperaron. En `qa` no se notaba, porque una solicitud esperaba 5 s por una conexión; desde BM-62 espera 1 s y responde 503. Tres ejecuciones fallaron por eso, con 4, 8 y 12 cobros sin hacer. La de la tabla se hizo con `fsync = off` en el PostgreSQL temporal, sin cambiar ningún límite. En AWS se mide con RDS, sin tocar nada.
- **Con una JVM muy usada puede no escalar.** En kind, tras varias cargas seguidas en el mismo pod, 35/s se quedaron en el 47 %. El script lo detecta e indica la tasa necesaria.
- **Medido en QA (BM-50, 2026-12-28):** con 30/s pasó de 1 a 2 réplicas, pedida a los 201 s y lista a los 220 s. La CPU llegó al 270 % del request, más que en kind: una t3.medium es más lenta. 0 errores en 7.585 solicitudes y p95 de 126,0 ms.
- **Medido en PROD (BM-51, 2026-12-28):** con 60/s pasó de 2 a 3 réplicas, pedida a los 187 s y lista a los 206 s, con la CPU hasta el 278 %. 0 errores en 14.295 solicitudes y p95 de 113,7 ms.
- **Medido en QA (BM-65, 2027-01-02):** con 30/s, ya con pagos por evento, pasó de 1 a 2 réplicas, pedida a los 199 s y lista a los 218 s. Después llegó a tres. CPU hasta el 422 %, 0 errores en 4.919 solicitudes, p95 de 155,0 ms y 2.461 pagos sin fallos. Las 60/s de PROD con pagos por evento siguen sin medir en AWS.

**Duración:** 1 min de subida y hasta 7 min de carga. Termina 1 min después de que la réplica nueva esté lista.

**Falla si** no escala, si hay algún 429, si los errores llegan al 0,1 % o si el p95 llega a 500 ms. Cuando falta CPU, indica qué tasa haría falta. Los reportes, con la línea de tiempo cada 5 s, quedan en `~/.bm-academy/hpa-load/<RUN_ID>/`.

**Orden en un ciclo:** las dos pruebas dejan miles de pedidos en el tablero de la tienda. Van después de los videos, primero `pod-recovery.sh` y justo después `hpa-load.sh`. Entre dos ejecuciones hay que esperar a que el HPA vuelva a su mínimo: unos 5 min en BM-50, y 13 min 42 s en BM-65, que llegó a tres réplicas.

```bash
bash scripts/academy/pod-recovery.sh --profile integration   # QA; --profile full en PROD
bash scripts/academy/hpa-load.sh --profile integration       # QA; --profile full en PROD
```

Las dos se prueban antes en un clúster local con `--target kind` (`deploy/kind/README.md`).

## 12. Latencia del seguimiento (HU-02, BM-50)

`scripts/academy/tracking-latency.sh` mide desde que el repartidor escribe el `ts` de su posición hasta que la recibe el cliente por WebSocket. La lógica y los límites están en `apps/e2e-tests/src/tracking/`.

**Un solo reloj:** `courier-sim` y el cliente están en el mismo equipo. La medida incluye Internet, el `port-forward` al broker y el `port-forward` (QA) o el NLB (PROD) hasta Kong. Por eso el límite se aplica aquí.

**Pasos:** 20 pedidos con 20 repartidores, tramos de 30 s y una posición por segundo. Cada pedido en camino abre su WebSocket por Kong con su ticket, como la web. Al terminar se lee el recorrido completo con `GET …/track`, que viene de DynamoDB.

| Medida | Límite, fijado antes de medir |
|---|---|
| p95 | < 300 ms |
| Muestras | ≥ 400 posiciones, en 20 conexiones y con ≥ 15 en cada una |
| Posiciones esperadas que llegaron | ≥ 95 % |
| Conexiones cortadas | 0 (solo se admite el cierre 1000, fin del viaje) |
| Recorrido en DynamoDB | ≥ 27 puntos por pedido y ningún hueco > 3 s |

- **La posición que se envía al conectar no cuenta:** puede ser antigua. Las esperadas son los puntos del recorrido posteriores a ella.
- **`tracking_e2e_latency_ms` no es válida aquí:** compara el reloj de este equipo con el del nodo. Se podría obtener ejecutando `courier-sim` dentro del clúster, pero añade un pod temporal y unos 3 min al ciclo, y no decide el requisito. El informe la marca como no válida.
- **Contexto:** el informe incluye lo que tarda una respuesta de Kong por la misma vía. No se resta.
- **Un corte sin mensaje de cierre detrás del `port-forward`** invalida la prueba (código 2).
- **`--gateway balancer`** mide por el NLB de la §14. Se usa si en QA el p95 llega a 300 ms por el `port-forward`.
- **Medido en QA (BM-50, 2026-12-28), por `port-forward`:** p95 de 171 y 187 ms en dos ejecuciones, con todas las posiciones recibidas (607 y 589) y ninguna conexión cortada. No hizo falta repetirlo por el NLB.
- **Medido en PROD (BM-51, 2026-12-28), por el NLB:** p95 de 96 a 98 ms en tres ejecuciones, con todas las posiciones recibidas (600, 596 y 594) y ninguna conexión cortada. La posición más lenta de la grabada tardó 423 ms.
- **Medido en QA (BM-65, 2027-01-02), por `port-forward`:** p95 de 181 ms, con las 608 posiciones recibidas y ninguna conexión cortada.

## 13. Asignación concurrente (HU-01, BM-50)

`scripts/academy/assignment-burst.sh` marca como listos muchos pedidos de un comercio a la vez. La lógica y los límites están en `apps/e2e-tests/src/burst/`.

**Pasos:** 75 repartidores que aceptan y 15 que rechazan todo. Tres rondas de 30 pedidos y una de 60, cada una después de las entregas de la anterior. Los pedidos se preparan a 40 solicitudes/s y la ráfaga es de una solicitud por pedido, siempre por debajo del límite de 100/s de Kong.

| Medida | 3 rondas de 30, juntas | Ronda de 60 |
|---|---|---|
| p99 de `dispatch_assignment_seconds` | < 1 s | Sin límite: informa la capacidad con un comercio |
| Pedidos con repartidor en 60 s | Todos | Todos |
| Repartidores con dos viajes a la vez | 0 | 0 |
| Respuestas 429 | 0 | 0 |
| Ofertas rechazadas | ≥ 1 | Se informa |

**Qué mide `dispatch_assignment_seconds`:** desde el registro en `order-ready-topic` hasta que el broker MQTT confirma la **primera oferta**. No incluye la petición HTTP, la espera en el outbox (hasta 500 ms), la respuesta del repartidor ni las ofertas siguientes a un rechazo.

- **Ofertas de este motor:** desde BM-70 no ofrece un pedido a quien ya tiene un viaje activo, así que solo deberían rechazar los 15 repartidores que rechazan todo.
- **Pedidos sin observación:** el motor no observa los que aplaza para su siguiente pasada, 5 s después. Serían justo los más lentos, así que el informe los cuenta como lentos. Con 90 pedidos, uno solo hace fallar el p99.
- **Solo la ráfaga:** se restan los histogramas de antes y después de cada ronda, pod por pod. Si un pod se reinicia, la prueba no es válida (código 2).
- **De `readyAt` a `assignedAt`:** se informa sin límite. Incluye todo hasta que un repartidor acepta.
- **Por qué la ronda de 60 no tiene límite:** los pedidos de un comercio comparten partición y se procesan en orden ([ADR-004](adr/ADR-004-go-fleet-dispatch-tracking.md#ráfagas-de-un-mismo-comercio-bm-50)).
- **Nada más puede asignar pedidos mientras tanto,** ni quedar otro `courier-sim` en marcha.
- **Medido en QA (BM-50, 2026-12-28):** p99 de 0,675 s con 30 pedidos en las dos ejecuciones; con 60, 1,480 y 1,900 s. Los 300 pedidos tuvieron repartidor, ninguno con dos viajes a la vez.
- **Medido en PROD (BM-51, 2026-12-28), con 2 réplicas:** p99 de 0,410 y 0,477 s con 30 pedidos; con 60, 1,473 s en las dos. Otros 300 pedidos, todos con repartidor y ninguno con dos viajes a la vez.
- **Medido en QA (BM-65, 2027-01-02): una de las dos ejecuciones no cumplió.** p99 de 1,275 s en la primera y 0,977 s en la segunda; con 60 pedidos, 2,465 y 2,440 s. Los 300 pedidos tuvieron repartidor, ninguno con dos viajes a la vez. La causa completa no está demostrada ([detalle](evidence/EVIDENCE.md#hu-01-asignación-concurrente)).
- **Comparado en kind (BM-70, 2027-01-02), sin AWS:** el motor nuevo y `set_tcp_nodelay` en Mosquitto. Con 1 ms añadido a cada ida a Redis y a PostgreSQL, la media baja de 665 a 339 ms, y el p99, de 1.326–1.446 a 668–692 ms. Detalle y riesgos en [ADR-004](adr/ADR-004-go-fleet-dispatch-tracking.md#asignación-más-rápida-bm-70).
- **Esta prueba en kind con BM-70 (2027-01-02):** p99 de 0,277 y 0,155 s con 30 pedidos; con 60, 0,380 y 0,297 s. Los 300 pedidos tuvieron repartidor, ninguno con dos viajes a la vez, y solo rechazaron los 15. Un equipo local no predice AWS.

**Los valores de BM-50 y BM-51 no se pueden comparar directamente con los de BM-65.** Hasta BM-51, cada pedido de la ráfaga llevaba su propio punto de recogida. Desde BM-58 lo pone el servidor, y todos salen de la misma tienda: un solo punto. Es el caso más realista para un comercio, así que la prueba se queda como está, con el mismo límite de 1 s.

**En el próximo ciclo:** dos ejecuciones, pase o no la primera, guardando el registro del motor, la CPU y los créditos de su nodo y la latencia de Redis. Los puntos de recogida ya se compararon en local: con uno solo, la media es entre 1,21 y 1,33 veces la de 30, y no basta para explicar BM-65. Falta confirmar en AWS lo que mejora BM-70 ([pendientes](planning/sprint-4.md#pendiente-antes-del-ciclo-de-prod-de-h4)).

## 14. Balanceador de PROD, probado en QA (REQ-18, BM-50)

`scripts/academy/gateway-balancer.sh` es un paso opcional para el final del ciclo de QA. Pone Kong como en PROD (`kong-full.yaml`: 2 réplicas, una por zona, NLB con balanceo entre zonas y 30 s de espera al cerrar) y borra uno de sus pods con tráfico entrando por el NLB. El resto de servicios sigue con 1 réplica.

1. **Antes de cambiar nada,** exige una réplica de todo y sitio para otro pod de Kong **en cada zona**.
2. Aplica los valores y espera la dirección del NLB, sus 2 destinos sanos y su DNS.
3. Lee `load_balancing.cross_zone.enabled` en AWS. Si no es `true`, falla.
4. Ejecuta `pod-recovery.sh --only gateway`, con los límites del pod de Kong de la §10. La comprobación previa sigue siendo estricta: exige 2 réplicas a Kong y 1 al resto.

**No se deshace:** Kong queda público por HTTP hasta `down.sh`, que borra el NLB también si el paso falló a medias.

**Qué no se puede probar en local:** la creación del NLB en las subredes de QA, la lectura del atributo, los destinos sanos, su DNS y su borrado. En kind, HAProxy ocupa el lugar del NLB.

**Medido en QA (BM-50, 2026-12-28):** todo lo anterior funcionó. El NLB tuvo sus 2 destinos sanos 1 min 53 s después de su dirección, con el balanceo entre zonas activado. Al borrar un pod de Kong hubo 2 errores en 2.556 solicitudes (0,08 %), con una racha de 0,1 s y el último a los 31,4 s. `down.sh` borró el NLB.

**Medido en QA (BM-65, 2027-01-02):** con dos destinos sanos y el balanceo entre zonas activado, 0 errores en 2.549 solicitudes al borrar un pod de Kong, y el nuevo listo a los 35,0 s. `down.sh` borró el NLB.

## 15. Caídas durante la compra (ADR-017, BM-67)

`scripts/academy/purchase-recovery.sh` reinicia `inventory-service` o la base de datos mientras hay clientes comprando. Es solo para QA, donde cada servicio tiene una réplica. La lógica y los límites están en `apps/e2e-tests/src/purchase-recovery/`, con pruebas unitarias.

**Antes de tocar nada,** comprueba el clúster como en la §10, y además que las réplicas estén en su mínimo y estables: los mismos pods, sin reinicios ni pods cerrándose, dos veces con 20 s de diferencia. Con `--only database`, la RDS debe ser la de este clúster (`lib/rds.sh`): la única con la dirección que usan los servicios, con el nombre que le da Terraform, en la VPC del clúster y en estado `available`. Si algo no coincide, termina sin cambiar nada.

**Tráfico:** de 2 a 4 pedidos por segundo. Cada cliente paga, cancela o es rechazado, y repite lo que falla con la misma `Idempotency-Key`. Aparte, lecturas constantes que nadie repite.

**Consistencia.** Justo antes de cada caída espera a que no quede nada en camino ni pedidos sin pagar, y toma una foto de pedidos, reservas, stock, pagos y cargos. Después de la caída, el estado tiene que salir de esa foto más lo que compraron los clientes. Por eso no importa que alguien haya ajustado el stock antes, pero **nadie puede ajustarlo ni comprar durante la prueba**. En cada ejecución, el script comete tres errores en una copia de los datos y exige que la comprobación los vea: un pedido perdido, un pedido cobrado dos veces y un pedido cerrado que no devuelve sus unidades.

**Límites, fijados antes de medir:**

| Paso | Límite |
|---|---|
| Rollout de `inventory-service` | Racha < 1 s y ≤ 0,1 % de errores, como en la §10 |
| Borrar su único pod | Solo la respuesta normal o 503, el último fallo a los ≤ 90 s, y los otros servicios con una racha < 1 s |
| Reiniciar la base | Solo la respuesta normal o 503. Todo normal a los ≤ 40 s de que la base acepte conexiones, y 0 reinicios de pods |
| Tiempo de cada respuesta, por Kong | Lecturas y pago < 10 s; cambios < 15 s |
| `auth-tenant-service`, sin pasar por Kong | Lecturas < 8,2 s; cambios < 13,2 s (1,8 s menos, lo que Kong puede tardar en conectar) |
| Siempre | 0 pedidos perdidos, repetidos o cobrados de más, y el stock exacto |

- **La base se lee desde un pod temporal** con el usuario de solo lectura de las copias. El pod y los port-forwards terminan con el script, también con Ctrl+C. Si se cierra la terminal, el Job del pod termina solo a los 45 min.
- **Pedidos sin pagar:** `pod-recovery.sh` deja cientos, y tardan 15 min en vencer. Antes de la primera foto, `demo-customer` cancela los suyos, como cualquier cliente. Por los de otros clientes, el script espera hasta 16 min y dice qué falta.
- **Un fallo del `port-forward` invalida la prueba** (código 2).
- **En kind** no hay `auth-tenant-service`. Para medirlo, se inicia el de Compose en el proyecto del clúster y se pasa su dirección en `TENANTS_URL`.
- **No se mide en AWS:** registrar, suspender y reactivar tiendas, y asignar usuarios, que envía un correo. Los cubre `RequestTimeLimitsIT`. Reiniciar la base corta y rechaza conexiones, pero no la congela: ese caso sigue probado solo en local.
- **Ensayado en kind (BM-67, 2027-01-02),** con los límites de arriba. Tres ejecuciones de cada prueba, todas en verde; estos son los datos de la primera:

  | Paso | Resultado |
  |---|---|
  | Rollout de `inventory-service` | 0 errores en 1.623 solicitudes |
  | Borrar su pod | 11,3 s hasta el nuevo; 225 respuestas 503 de 1.270 y ningún otro error; el último, a los 12,9 s |
  | Reiniciar la base (21,3 s caída) | 664 respuestas 503 de 1.110 y ningún otro error; el último, 10,1 s después de volver; la respuesta más lenta, 4,1 s |
  | Consistencia | 0 problemas en los tres pasos |

- **Medido en QA (BM-65, 2027-01-02),** con los mismos límites y todo dentro de ellos:

  | Paso | Resultado |
  |---|---|
  | Rollout de `inventory-service` | 0 errores en 1.881 solicitudes |
  | Borrar su pod | 18,3 s hasta el nuevo; 344 respuestas 503 de 1.570 y ningún otro error; el último, a los 20,8 s |
  | Reiniciar la RDS (aceptó conexiones a los 25,3 s) | 417 respuestas 503 de 1.134 y ningún otro error; el último, 8,9 s después de volver; la respuesta más lenta, 2,8 s |
  | Consistencia | 0 problemas en los tres pasos |

```bash
bash scripts/academy/purchase-recovery.sh --only inventory   # QA; --target kind en local
bash scripts/academy/purchase-recovery.sh --only database
```

## 16. Caché del catálogo (REQ-06, BM-67)

`scripts/academy/catalog-freshness.sh` publica 20 precios de un producto en Strapi, uno tras otro, y mide desde la respuesta de Strapi hasta que el precio nuevo sale por Kong. **Cada uno debe tardar menos de 1 s.** Abre Strapi con un port-forward, porque no tiene ruta pública, y lee su administrador del Secret sin mostrarlo. El precio queda como estaba.

**Ensayado en kind (BM-67, 2027-01-02):** mediana de 31,8 ms y máximo de 50,6 ms.

**Medido en QA (BM-65, 2027-01-02):** mediana de 150,3 y 133,7 ms y máximo de 174,5 y 174,3 ms en dos ejecuciones.

```bash
bash scripts/academy/catalog-freshness.sh --profile integration   # --profile full en PROD; --target kind en local
```

## Orden en un ciclo

Vale para QA (`--profile integration`) y para PROD (`--profile full`).

| # | Paso | Por qué ahí |
|---|---|---|
| 1 | `bootstrap.sh`, `academy-publish` y los tags en ECR | `up.sh` no puede desplegar una imagen que falta |
| 2 | `up.sh` y leer su smoke | En QA, un smoke fallido solo deja un `WARN` |
| 3 | Comprobación manual de la web | Con el tablero de la tienda casi vacío |
| 4 | `catalog-freshness.sh` | Dura menos de un minuto y deja el precio como estaba |
| 5 | `tracking-latency.sh` y después `assignment-burst.sh` dos veces, con sus videos | Cada ráfaga deja 150 pedidos en el tablero |
| 6 | `prod-load.sh` | Mide solo su carga, así que puede ir después de la ráfaga |
| 7 | `zap-scan.sh` | Necesita un pedido `DELIVERED`, que dejan los pasos anteriores |
| 8 | Solo en QA, `purchase-recovery.sh --only inventory` | Antes de la carga del HPA: cuando el HPA vuelve a su mínimo cierra un pod, y no puede caer dentro de esta prueba |
| 9 | `pod-recovery.sh` y justo después `hpa-load.sh` | Dejan miles de pedidos. El segundo necesita pods recién creados: con una JVM muy usada puede no escalar |
| 10 | Esperar a que el HPA vuelva a su mínimo, de 5 a 14 min | Lo exigen los pasos 11 y 13 |
| 11 | Solo en QA, `purchase-recovery.sh --only database` | Reinicia la base de todos los servicios |
| 12 | Segunda ejecución de `up.sh --apps`, y `terraform plan` de la pila persistente | Después de la base: también confirma que todo quedó sano. El plan solo lee, y debe decir `No changes` (REQ-12) |
| 13 | En QA, `gateway-balancer.sh`. En PROD, drenar un nodo durante `prod-load.sh --duration 3m` | Son los que más cambian el clúster |
| 14 | `down.sh` y la comprobación de huérfanos | Siempre, aunque falte algo |

- **Después de End Lab hay que esperar al menos 30 minutos antes de otro Start Lab,** o no cerrar el laboratorio entre la preparación (paso 1) y el ciclo. En BM-65 se reinició enseguida y el laboratorio paró los nodos nuevos unos 14 minutos después. Es un margen prudente, no un valor medido: no está demostrado que el cierre anterior fuera la causa.
- **El `terraform plan` de la pila persistente** se ejecuta con los comandos de [PROGRESS](PROGRESS.md#antes-de-bootstrapsh-en-bm-65). `up.sh` solo compara la pila efímera.
- **Orden real de BM-65:** la prueba de inventario (paso 8) se hizo después del paso 10, porque su primer intento no empezó (BM-68). El orden recomendado no cambia.
- **Después de cada medición se revisa el reloj** ([El reloj del equipo](#el-reloj-del-equipo)).
- **Los scripts van en Git Bash.** Desde PowerShell, `bash` puede abrir el de WSL, donde no está `kubectl`.
- **Ningún `courier-sim` de un paso anterior puede seguir en marcha:** acepta pedidos y estropea las medidas.
- **Las credenciales duran unas 4 h y `down.sh` también las necesita.** En BM-51 el drenado solo podía empezar en las 3 primeras horas, y `down.sh`, como muy tarde a las 3 h 15 min.
- **Antes de drenar,** Mosquitto se mueve a otro nodo: tiene una sola réplica, y sin él los repartidores se desconectan.
