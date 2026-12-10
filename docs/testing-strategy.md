# Estrategia de pruebas — BarrioMarket

> Correspondencia entre las cuatro pruebas que exige el proyecto (unitarias, funcionales, E2E y de carga) y los targets de Nx y los workflows que las ejecutan. Introducida en BM-26 (REQ-08).

## 1. Resumen

| Prueba | Qué valida | Cómo se implementa | Dónde corre | Cuándo |
|---|---|---|---|---|
| **Unitarias** | Dominio, casos de uso y adaptadores aislados (fakes, mocks, reglas de arquitectura) | Target `test` de cada proyecto: JUnit 5 + ArchUnit + JaCoCo (Java), `go test` + goleak (Go), Vitest (TypeScript) | Job `affected` de `ci.yml` | Cada PR hacia `qa` y `main` y cada push a `qa`/`main`, solo en proyectos afectados |
| **Funcionales** | Cada servicio como caja negra contra infraestructura real (PostGIS con `bm-schemas.sql`, Kafka, Apicurio, Redis, Mosquitto) | Target `integration-test` con Testcontainers: `OrderFlowIT`, `OutboxRelayIT`, `OpenApiDriftIT`… (`order-command-service`); flujo HU-01 completo, oferta vencida, sin candidatos y evento duplicado (`fleet-dispatch-engine`) | Job `affected` de `ci.yml` | Igual que las unitarias |
| **E2E** | HU-01 a través de varios servicios: REST de `order-command-service` → Kafka/Avro → `fleet-dispatch-engine` → MQTT → courier-sim → `fleet-events` | Proyecto `apps/e2e-tests`, target `e2e` (Vitest + fetch + kafkajs + registry de Apicurio) contra Docker Compose (perfiles `infra` y `apps`) | Job `e2e` de `release-gate.yml` | PR hacia `main`, push a `qa`, `workflow_dispatch` |
| **Carga** | Latencia y errores HTTP bajo tasa constante, y asignación de repartidor para todos los pedidos | k6 (`infra/k6/order-dispatch-load.js`) + `nx run e2e-tests:load-verify` contra Docker Compose | Job `load` de `release-gate.yml` | PR hacia `main`, push a `qa`, `workflow_dispatch` |

## 2. Unitarias y cobertura de `domain` (criterio QA de REQ-08)

El criterio es el mismo en los dos runtimes: **cobertura del paquete `domain` medida con todas las pruebas unitarias del servicio**, en la misma ejecución del target `test`, con un mínimo de **80 %**. Si baja, el target falla y el PR queda bloqueado.

| Servicio | Herramienta | Qué se mide | Medición (BM-26) |
|---|---|---|---|
| `order-command-service` | JaCoCo 0.8.16 (`prepare-agent`, `report` y `check` en la fase `test`) | Líneas de `ec.barriomarket.order.domain.**` (regla BUNDLE, `LINE COVEREDRATIO ≥ 0.80`) | 89,3 % (167/187 líneas) |
| `fleet-dispatch-engine` | `go test -coverpkg=./internal/domain/... -coverprofile=coverage.domain.out ./...` + `scripts/check-coverage.mjs` | Statements de `internal/domain` ejercitados por las pruebas de todos los paquetes | 92,3 % (72/78 statements) |

- **Java:** el reporte HTML y XML de todo el servicio queda en `apps/order-command-service/target/site/jacoco` (output del target `test`, guardado en la caché de Nx). El `check` solo incluye el dominio. Con `-DskipTests` (`build`) no hay `jacoco.exec` y el `check` se salta.
- **Go:** las pruebas corren una sola vez (con `-race` en la configuración `ci`). Con `-coverpkg`, cada binario de prueba reporta los bloques del dominio, así que un mismo bloque aparece varias veces en el perfil. `check-coverage.mjs` (Node, multiplataforma, con sus propias pruebas `node --test`) cuenta cada bloque una vez y lo da por cubierto si algún binario lo ejecutó; el resultado coincide con `go tool cover -func`.

## 3. Funcionales

Cada servicio se prueba como caja negra contra contenedores reales con Testcontainers, sin Compose. Son las mismas pruebas de integración de BM-23 y BM-24, ahora reconocidas como la capa funcional:

- `order-command-service`: migraciones y repositorio, atomicidad del outbox, relevo leído con `KafkaAvroDeserializer` desde Apicurio, `OrderFlowIT` (flujo REST hasta Kafka) y drift de OpenAPI.
- `fleet-dispatch-engine`: migraciones, flujo HU-01 completo (oferta en menos de 1 s y `CourierAssigned` leído con el registry), oferta vencida, `DispatchFailed` sin candidatos y evento duplicado.

## 4. E2E (release gate)

Proyecto `apps/e2e-tests` (tags `scope:shared`, `type:e2e`, `lang:ts`). Precondición: Compose con los perfiles `infra` y `apps` y courier-sim en marcha; el target no los levanta.

- **(a) Camino feliz HU-01:** create → payment-confirmation → acceptance → ready; `CourierAssigned` con ese `orderId` en `fleet-events` en menos de 5 s, y `OrderCreated`, `OrderPaid`, `OrderAccepted` y `OrderReadyForPickup` en orden y con el `tenantId` como clave.
- **(b) Cancelación:** `OrderCancelled` en `order-events`; `ready` después → 409 con ProblemDetail.
- **(c) Transición inválida:** `ready` sin acceptance → 409 y ningún evento nuevo durante 3 s.

Cada caso usa un `tenantId` único (UUID) y los consumidores leen desde el offset que tenía cada partición al empezar el caso. Detalle en `apps/e2e-tests/README.md`.

**Zona de dispatch:** `apps/e2e-tests/dispatch-area.json` es la única fuente del centro (−0,1807, −78,4678, Quito) y del radio (1,5 km) que usan courier-sim, la E2E y k6. Repartidores y puntos de recogida quedan a ≤ 1,5 km del centro, así que cualquier par está a ≤ 3 km, dentro del radio de búsqueda de `fleet-dispatch-engine`. Una prueba unitaria falla si el radio supera 1,5 km.

**Snappy:** `fleet-dispatch-engine` produce con franz-go, que comprime los lotes con Snappy por defecto; kafkajs solo trae gzip, por eso `apps/e2e-tests` registra el códec `kafkajs-snappy`. Sin él, el consumidor se cae al leer `fleet-events`, y el colector ahora convierte esa caída en un error de la prueba en lugar de un timeout.

## 5. Carga (release gate)

- `infra/k6/order-dispatch-load.js` (no `smoke.js`, que `up.sh` ejecuta contra Kong y llega con sus rutas): escenario `constant-arrival-rate` de **3 flujos/s durante 60 s**, cada flujo con 4 requests (create → payment-confirmation → acceptance → ready): ≈ 180 pedidos y ≈ 12 req/s. Thresholds: `http_req_failed < 1 %` y `p(95)` de `http_req_duration < 500 ms`.
- Hasta que exista `TripCompleted` (H3) cada repartidor toma un solo trip, así que el job usa courier-sim con **200 repartidores**.
- `nx run e2e-tests:load-verify` lee el resumen de k6, los eventos de la corrida en `order-ready-topic` y `fleet-events` (prefijo de tenant `load-<RUN_ID>-`) y `/metrics` de `fleet-dispatch-engine`. Falla si algún pedido listo no tiene `CourierAssigned`, si hay `DispatchFailed` o si el **p99 de `dispatch_assignment_seconds` (interpolado por buckets, como `histogram_quantile`) es ≥ 1 s**. El reporte va al job summary.
- La carga de REQ-08 en PROD (≈ 50 RPS contra el NLB, errores < 0,1 %) es de BM-25, no de este gate.

## 6. Por qué E2E y carga son el release gate

Las unitarias y funcionales validan cada servicio por separado y corren en cada PR hacia `qa`. La E2E y la carga necesitan varios servicios juntos (≈ 3–4 min de build e inicio de Compose por job), así que no corren en cada PR de feature: corren en el **PR `qa → main`** y en cada **push a `qa`**, para detectar una regresión de integración antes de abrir el release. Los checks `e2e` y `load` deben ser **obligatorios** en la protección de `main`, junto con `affected`, `commitlint` y `terraform` (lo configura un administrador del repositorio).

## 7. Ejecución local (PowerShell)

Desde la raíz del repositorio, con Docker Desktop, Node 22 (`npm ci`), Go 1.27 y k6:

```powershell
# Si la consola define NoDefaultCurrentDirectoryInExePath, quitarla antes de usar Nx
Remove-Item Env:NoDefaultCurrentDirectoryInExePath -ErrorAction SilentlyContinue

# Unitarias (con cobertura de domain) y funcionales de los proyectos afectados
npx nx affected -t lint test integration-test build --base=origin/qa

# Stack de Compose
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build --wait

# courier-sim en otra consola, en la zona de dispatch compartida (20 repartidores para E2E, 200 para carga)
$area = Get-Content apps/e2e-tests/dispatch-area.json | ConvertFrom-Json
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 20 -mode accept `
  -center "$($area.centerLat),$($area.centerLon)" -radius-km $area.radiusKm

# E2E
npx nx run e2e-tests:e2e

# Carga: Compose limpio (down -v y up) y courier-sim con -couriers 200
k6 run -e RUN_ID=local1 infra/k6/order-dispatch-load.js
npx nx run e2e-tests:load-verify

# Apagar
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps down -v
```

La carga debe correr sobre un stack limpio: cada repartidor que aceptó un pedido queda `BUSY` y no recibe otro.
