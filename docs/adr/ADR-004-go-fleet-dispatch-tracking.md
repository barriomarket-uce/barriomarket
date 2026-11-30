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

`fleet-dispatch-engine` y `tracking-service` se implementan en **Go 1.23**:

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
