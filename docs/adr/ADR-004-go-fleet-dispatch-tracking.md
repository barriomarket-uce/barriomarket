# ADR-004 — Go para Fleet Dispatch y Tracking

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-02, REQ-15

## Contexto

El contexto Fleet & Routing concentra los dos flujos con requisitos de latencia más estrictos (§3.2.3, §4.2, §4.3):

- **HU-01:** al llegar un evento a `order-ready-topic`, el motor debe calcular distancias en paralelo sobre el índice geoespacial de Redis y notificar al repartidor óptimo por MQTT en **menos de 1 s** (p99).
- **HU-02:** las coordenadas que el repartidor emite cada 5 s por MQTT deben llegar al cliente por WebSocket con **p95 < 300 ms**.

En AWS Academy ambos servicios comparten nodos t3.medium (4 GiB) con la plataforma in-cluster; el presupuesto de memoria del §13.4 asigna 512 MiB por servicio Java y 64–256 MiB a los servicios Go, Node y Python.

## Decisión

`fleet-dispatch-engine` y `tracking-service` se implementan en **Go 1.27** (versión fijada en `go.work` y en la imagen `golang:1.27-alpine`; antes Go 1.23, actualizada en BM-24):

- `fleet-dispatch-engine`: consumidor Kafka de `order-ready-topic`, servidor gRPC (`dispatch.proto`), índice Redis Geo y publicación de ofertas por MQTT; la asignación usa fan-out/fan-in con goroutines (`internal/app/dispatch_service.go`) y estrategias de puntuación intercambiables (`scoreFn`).
- `tracking-service`: suscriptor MQTT y servidor WebSocket hacia el cliente; guarda el historial de forma asíncrona en DynamoDB `bm-tracking-history`.
- Estructura hexagonal en `internal/domain`, `internal/ports` e `internal/app` (ADR-002); verificación con go-arch-lint y `go test -race`.
- Imágenes distroless multi-arquitectura con objetivo < 25 MB (REQ-09).

## Alternativas consideradas

- **Java 21 + Spring Boot, como el resto del núcleo transaccional:** descartada para estos dos servicios. Cada servicio JVM requiere ≈ 512 MiB en el presupuesto de memoria del §13.4, y la concurrencia masiva de HU-01 y HU-02 se expresa de forma más directa con goroutines que con hilos de plataforma.
- **Node 22 + TypeScript:** descartada. El cálculo de distancias en paralelo es intensivo en CPU y el bucle de eventos de un solo hilo no lo reparte entre núcleos.

## Consecuencias

**Positivas**

- Baja huella de memoria y arranque rápido, adecuados para nodos t3.medium compartidos.
- El paralelismo de HU-01 y el reenvío de HU-02 se implementan con primitivas nativas del lenguaje.
- Imágenes pequeñas que reducen el tiempo de despliegue en cada ciclo efímero.

**Negativas**

- Un cuarto runtime en el monorepo, con su toolchain y reglas de arquitectura propias.
- El código gRPC se genera desde `libs/contracts/proto` para Go y para Java; los cambios de contrato se validan con `buf breaking`.

## Implementación (BM-24)

`apps/fleet-dispatch-engine` (módulo `github.com/barriomarket/fleet-dispatch-engine`) concreta la decisión para HU-01 con estas elecciones:

- **Kafka:** cliente franz-go (`kgo`), grupo `fleet-dispatch-engine` sobre `order-ready-topic`. Una goroutine por partición asignada procesa sus registros en orden y hace commit del offset después de procesarlos; las particiones avanzan en paralelo. La idempotencia la da `UNIQUE(order_id)` en `fleet.trips`.
- **Avro:** hamba/avro v2 con su cliente de registry sobre la API ccompat v7 de Apicurio (formato Confluent: byte mágico + id de esquema). Los structs se generan con `avrogen` desde `libs/contracts/avro` y una prueba compara sus fingerprints con los `.avsc`. Los eventos propios (`CourierAssigned`, `DispatchFailed` y, desde BM-44, `TripStarted` y `TripCompleted`) van al tópico `fleet-events` con `TopicRecordNameStrategy` y autorregistro.
- **Presencia por MQTT:** el estado (`couriers/{id}/status`, con Last Will `OFFLINE`) y la telemetría (`couriers/{id}/telemetry`, QoS 0) se reciben con suscripciones compartidas `$share/fleet-dispatch-engine/...`, de modo que cada mensaje lo procesa una sola réplica. Los mensajes de un mismo repartidor van siempre al mismo worker, lo que preserva su orden.
- **Respuesta a la oferta por MQTT y no por gRPC-Web:** el repartidor responde en `couriers/{id}/offer-responses` (`{tripId, accepted}`) por la misma conexión MQTT por la que recibe la oferta. El servidor gRPC `DispatchService` (`dispatch.proto`) pasa a H3, cuando exista un cliente que lo use.
- **Contratos MQTT:** `libs/contracts/mqtt/topics.md` y un JSON Schema por payload, validados en el adaptador antes de llegar a los casos de uso.
- **Vencimiento de ofertas en Postgres:** un reaper (ticker de 1 s) reclama los trips con la oferta vencida o atascados en `SEARCHING` con `FOR UPDATE SKIP LOCKED`, de modo que varias réplicas no procesan el mismo trip. La oferta vence a los 20 s; sin más candidatos, el trip pasa a `FAILED_NO_COURIER` y se publica `DispatchFailed`.
- **Outbox en Go:** misma tabla que BM-23 y mismo relevo que el ADR-003 (lock consultivo propio, `0x424D464C454554` = "BMFLEET"; lote ordenado; se detiene en el primer fallo y registra `attempts` y `last_error`). La orquestación del relevo vive en `app` (`OutboxRelayService`) y recibe los puertos `OutboxStore` (postgres), `OutboxSink` (kafka: serializa con el registry y produce), `Clock` y `OutboxMetrics`. Así ningún adaptador recibe otro adaptador.
- **Claves Redis** (prefijo `fleet:`):

  | Clave | Tipo | Contenido |
  |---|---|---|
  | `fleet:geo:available` | GEO | Solo repartidores `ONLINE`; se consulta con `GEOSEARCH` (3 km, `COUNT 50`, `ASC`) |
  | `fleet:courier:{id}` | HASH | `status`, `load`, `trip` (viaje activo), `rating`, `lat`, `lon`, `lastSeen` (TTL 24 h) |
  | `fleet:lock:courier:{id}` | STRING | `tripId` de la oferta en curso, `SET NX PX 20000`; se libera con compare-and-delete en Lua |

- **Invariante:** un repartidor tiene como máximo un trip activo (`ASSIGNED` o `IN_TRANSIT`), como regla de dominio y como índice único parcial. Al entregar puede recibir otro (ver [Ciclo del viaje](#ciclo-del-viaje-hasta-la-entrega-bm-44)).
- **Arquitectura:** `.go-arch-lint.yml` (go-arch-lint v1.19.3, fijado en `tools.mod`) impide que el dominio dependa de otros paquetes, que los puertos dependan de algo distinto del dominio y que un adaptador importe otro adaptador.
- **deepScan desactivado solo en `app`.** El análisis profundo de go-arch-lint trata como dependencia que una función del componente A reciba una implementación del componente B. El composition root (`cmd`) inyecta en el núcleo implementaciones de adaptadores a través de los puertos; ese es el patrón hexagonal, y deepScan lo lee como una dependencia de `app` hacia los adaptadores. Por eso `app` tiene `deepScan: false`. Su regla de imports sigue estricta: `domain`, `ports` y `errgroup`. En el resto de componentes deepScan sigue activo y detecta, por ejemplo, un adaptador inyectado en otro.
- **`kafka` con `mayDependOn: app`.** El consumidor recibe el caso de uso como `ports.DispatchUseCase`, y deepScan necesita esa entrada para aceptar que la implementación (`app.DispatchService`) llegue desde `cmd`. Como la entrada también permitiría un import real, el target `lint` ejecuta `scripts/check-adapter-imports.mjs`, que falla si `internal/adapters/kafka` o `internal/adapters/mqtt` importan `internal/app` (`go list -deps`). `mqtt` recibe los casos de uso en un struct y no necesita la entrada.
- **deepScan en Windows no es fiable.** Con la misma versión de la herramienta, en Windows solo detecta implementaciones declaradas en el mismo paquete que la llamada, probablemente porque la conversión de rutas absolutas de Windows a import path falla. El resultado válido es el de Linux (CI o `docker run golang:1.27-alpine`).
- **Imagen:** distroless `static-debian12:nonroot` fijada por digest y binario estático (`CGO_ENABLED=0`, `-trimpath`, `-s -w`): 12,2 MB comprimida, por debajo del objetivo de 25 MB.

**Riesgo:** el Redis in-cluster usa `maxmemory 256mb` con `allkeys-lru`. Si se llena, puede expulsar un lock (otra réplica podría ofertar al mismo repartidor; la base de datos sigue impidiendo la doble asignación) o la posición de un repartidor (deja de ser candidato hasta su siguiente telemetría). Se vigila el uso de memoria de Redis; si se acerca al límite, se separa la memoria de `fleet:` o se cambia la política a `volatile-lru`.

## Ciclo del viaje hasta la entrega (BM-44)

`ASSIGNED → IN_TRANSIT → DELIVERED`. Un viaje `IN_TRANSIT` no se puede cancelar y `DELIVERED` es final. El repartidor avisa el retiro y la entrega en `couriers/{id}/trip-events` (QoS 1, suscripción compartida).

- **Identidad:** el id del repartidor sale del tópico, nunca del payload, y solo el repartidor asignado mueve el viaje. La hora del evento es la del servidor.
- **Liberación:** ocurre después del commit, en un script Lua atómico que compara el viaje activo (`trip`) con el entregado. Una entrega repetida o tardía no libera al repartidor de su viaje siguiente. Si se desconectó durante el viaje queda libre pero `OFFLINE`. Si Redis falla, el reintento o el reenvío encuentra el viaje `DELIVERED` y repite solo la liberación.
- **Reintentos acotados:** 5 intentos con esperas de 100, 200, 400 y 800 ms, fuera del worker. Después el mensaje se confirma, con WARN y métrica. El límite es corto porque el cliente MQTT confirma en orden de llegada y Mosquitto admite 20 mensajes sin confirmar por conexión: retener uno frenaría a todos los repartidores de la réplica.
- **Entrega antes que el retiro:** con varias réplicas, dos avisos seguidos pueden procesarse a la vez. La entrega adelantada se trata como fallo transitorio y su reintento encuentra el viaje `IN_TRANSIT`. Si el retiro nunca llega, el viaje no se completa.

**Limitaciones conocidas:**

- Si el dueño cancela un pedido ya asignado, el viaje sigue activo hasta BM-45. Los avisos del repartidor completan el viaje, pero el pedido sigue `CANCELLED`.
- Un aviso publicado cuando ninguna réplica del motor está conectada se pierde, porque la suscripción compartida no guarda mensajes. La app debe reenviarlo.

**Alternativa descartada:** reintentar sin límite, como en Kafka. MQTT no tiene particiones: el mensaje retenido bloquearía a repartidores sin relación con el fallo.
