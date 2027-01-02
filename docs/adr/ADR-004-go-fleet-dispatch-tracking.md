# ADR-004 — Go para Fleet Dispatch y Tracking

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (ciclo del viaje el 2026-12-25, BM-44; servidor gRPC, BM-45, y `tracking-service`, BM-46, el 2026-12-26; ráfagas medidas en QA, BM-50, y en PROD, BM-51, el 2026-12-28; asignación más rápida, BM-70, el 2027-01-02)
- **Requerimientos relacionados:** REQ-02, REQ-15

## Contexto

El contexto Fleet & Routing concentra los dos flujos con requisitos de latencia más estrictos (§3.2.3, §4.2, §4.3):

- **HU-01:** al llegar un evento a `order-ready-topic`, el motor debe calcular distancias en paralelo sobre el índice geoespacial de Redis y notificar al repartidor óptimo por MQTT en **menos de 1 s** (p99).
- **HU-02:** las coordenadas que el repartidor emite cada 5 s por MQTT deben llegar al cliente por WebSocket con **p95 < 300 ms**.

En AWS Academy ambos servicios comparten nodos t3.medium (4 GiB) con la plataforma in-cluster; el presupuesto de memoria del §13.4 asigna 512 MiB por servicio Java y 64–256 MiB a los servicios Go, Node y Python.

## Decisión

`fleet-dispatch-engine` y `tracking-service` se implementan en **Go 1.27** (versión fijada en `go.work` y en la imagen `golang:1.27-alpine`; antes Go 1.23, actualizada en BM-24):

- `fleet-dispatch-engine`: consumidor Kafka de `order-ready-topic`, servidor gRPC (`dispatch.proto`), índice Redis Geo y publicación de ofertas por MQTT; la asignación (`internal/app/dispatch_service.go`) usa estrategias de puntuación intercambiables (`scoreFn`). Hasta BM-70 leía los candidatos con varias goroutines; ahora los lee en una sola ida a Redis ([BM-70](#asignación-más-rápida-bm-70)).
- `tracking-service`: suscriptor MQTT y servidor WebSocket hacia el cliente ([BM-46](#tracking-service-bm-46)); el recorrido se guarda de forma asíncrona en DynamoDB `bm-tracking-history` ([BM-47](#historial-del-recorrido-bm-47)).
- Estructura hexagonal en `internal/domain`, `internal/ports` e `internal/app` (ADR-002); verificación con go-arch-lint y `go test -race`.
- Imágenes distroless multi-arquitectura con objetivo < 25 MB (REQ-09).

## Alternativas consideradas

- **Java 21 + Spring Boot, como el resto del núcleo transaccional:** descartada para estos dos servicios. Cada servicio JVM requiere ≈ 512 MiB en el presupuesto de memoria del §13.4, y la concurrencia masiva de HU-01 y HU-02 se expresa de forma más directa con goroutines que con hilos de plataforma.
- **Node 22 + TypeScript:** descartada. El cálculo de distancias en paralelo es intensivo en CPU y el bucle de eventos de un solo hilo no lo reparte entre núcleos.

## Consecuencias

**Positivas**

- Baja huella de memoria y arranque rápido, adecuados para nodos t3.medium compartidos.
- Las particiones de HU-01, que avanzan en paralelo, y el reenvío de HU-02 se implementan con primitivas nativas del lenguaje.
- Imágenes pequeñas que reducen el tiempo de despliegue en cada ciclo efímero.

**Negativas**

- Un cuarto runtime en el monorepo, con su toolchain y reglas de arquitectura propias.
- El código gRPC se genera desde `libs/contracts/proto` para Go y para Java; los cambios de contrato se validan con `buf breaking`.

## Implementación (BM-24)

`apps/fleet-dispatch-engine` (módulo `github.com/barriomarket/fleet-dispatch-engine`) concreta la decisión para HU-01 con estas elecciones:

- **Kafka:** cliente franz-go (`kgo`), grupo `fleet-dispatch-engine` sobre `order-ready-topic`. Una goroutine por partición asignada procesa sus registros en orden y hace commit del offset después de procesarlos; las particiones avanzan en paralelo. La idempotencia la da `UNIQUE(order_id)` en `fleet.trips`.
- **Avro:** hamba/avro v2 con su cliente de registry sobre la API ccompat v7 de Apicurio (formato Confluent: byte mágico + id de esquema). Los structs se generan con `avrogen` desde `libs/contracts/avro` y una prueba compara sus fingerprints con los `.avsc`. Los eventos propios (`CourierAssigned`, `DispatchFailed` y, desde BM-44, `TripStarted` y `TripCompleted`) van al tópico `fleet-events` con `TopicRecordNameStrategy` y autorregistro.
- **Presencia por MQTT:** el estado (`couriers/{id}/status`, con Last Will `OFFLINE`) y la telemetría (`couriers/{id}/telemetry`, QoS 0) se reciben con suscripciones compartidas `$share/fleet-dispatch-engine/...`, de modo que cada mensaje lo procesa una sola réplica. Los mensajes de un mismo repartidor van siempre al mismo worker, lo que preserva su orden.
- **Respuesta a la oferta por MQTT y no por gRPC-Web:** el repartidor responde en `couriers/{id}/offer-responses` (`{tripId, accepted}`) por la misma conexión MQTT por la que recibe la oferta. El servidor gRPC `DispatchService` (`dispatch.proto`) llega en H3 con su primer cliente ([BM-45](#consulta-y-cancelación-por-grpc-bm-45)).
- **Contratos MQTT:** `libs/contracts/mqtt/topics.md` y un JSON Schema por payload, validados en el adaptador antes de llegar a los casos de uso.
- **Vencimiento de ofertas en Postgres:** un reaper (ticker de 1 s) reclama los trips con la oferta vencida o atascados en `SEARCHING` con `FOR UPDATE SKIP LOCKED`, de modo que varias réplicas no procesan el mismo trip. La oferta vence a los 20 s; sin más candidatos, el trip pasa a `FAILED_NO_COURIER` y se publica `DispatchFailed`.
- **Outbox en Go:** misma tabla que BM-23 y mismo relevo que el ADR-003 (lock consultivo propio, `0x424D464C454554` = "BMFLEET"; lote ordenado; se detiene en el primer fallo y registra `attempts` y `last_error`). La orquestación del relevo vive en `app` (`OutboxRelayService`) y recibe los puertos `OutboxStore` (postgres), `OutboxSink` (kafka: serializa con el registry y produce), `Clock` y `OutboxMetrics`. Así ningún adaptador recibe otro adaptador.
- **Claves Redis** (prefijo `fleet:`):

  | Clave | Tipo | Contenido |
  |---|---|---|
  | `fleet:geo:available` | GEO | Solo repartidores `ONLINE`; se consulta con `GEOSEARCH` (3 km, `COUNT 50`, `ASC`) |
  | `fleet:courier:{id}` | HASH | `status`, `load`, `trip` (viaje activo), `rating`, `lat`, `lon`, `lastSeen` (TTL 24 h) |
  | `fleet:lock:courier:{id}` | STRING | `tripId` de la oferta en curso, durante 22 s: la oferta (20 s) y 2 s de margen. La pone un script Lua que elige al primer repartidor sin bloqueo ni viaje activo (BM-70); se libera con compare-and-delete en Lua |

- **Invariante:** un repartidor tiene como máximo un trip activo (`ASSIGNED` o `IN_TRANSIT`), como regla de dominio y como índice único parcial. Al entregar puede recibir otro (ver [Ciclo del viaje](#ciclo-del-viaje-hasta-la-entrega-bm-44)).
- **Arquitectura:** `.go-arch-lint.yml` (go-arch-lint v1.19.3, fijado en `tools.mod`) impide que el dominio dependa de otros paquetes, que los puertos dependan de algo distinto del dominio y que un adaptador importe otro adaptador.
- **deepScan desactivado solo en `app`.** El análisis profundo de go-arch-lint trata como dependencia que una función del componente A reciba una implementación del componente B. El composition root (`cmd`) inyecta en el núcleo implementaciones de adaptadores a través de los puertos; ese es el patrón hexagonal, y deepScan lo lee como una dependencia de `app` hacia los adaptadores. Por eso `app` tiene `deepScan: false`. Su regla de imports sigue estricta: `domain` y `ports`. En el resto de componentes deepScan sigue activo y detecta, por ejemplo, un adaptador inyectado en otro.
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

- La app del repartidor no recibe aviso de una cancelación (ver [Consulta y cancelación por gRPC](#consulta-y-cancelación-por-grpc-bm-45)).
- Un aviso publicado cuando ninguna réplica del motor está conectada se pierde, porque la suscripción compartida no guarda mensajes. La app debe reenviarlo.

**Alternativa descartada:** reintentar sin límite, como en Kafka. MQTT no tiene particiones: el mensaje retenido bloquearía a repartidores sin relación con el fallo.

## Consulta y cancelación por gRPC (BM-45)

`DispatchService` (§6.3 de la propuesta) atiende `GetTrip` y `CancelTrip` en el puerto 9090. Lo usa `order-command-service` para detener el viaje antes de cancelar un pedido (ADR-003).

| Viaje al llegar `CancelTrip` | Respuesta | Efecto |
|---|---|---|
| `SEARCHING`, `PROPOSED` o `ASSIGNED` | `cancelled=true`, `CANCELLED` | Se cancela, se cierra la oferta pendiente (`CANCELLED`) y se libera al repartidor |
| `CANCELLED` | `cancelled=true`, `CANCELLED` | Solo repite la liberación |
| `IN_TRANSIT`, `DELIVERED` o `FAILED_NO_COURIER` | `cancelled=false` y su estado | Ninguno |
| No existe | `cancelled=true`, `CANCELLED` | Se anota la cancelación del pedido |
| De otra tienda | `NOT_FOUND` | Ninguno |

- **Liberación después del commit.** Se llama siempre a `ReleaseLock` y `ReleaseCourier`: en una repetición ya no se sabe si el repartidor tenía la oferta o el viaje. Las dos comparan el `tripId`, así que la que no aplica no hace nada. Si Redis falla, la respuesta es `UNAVAILABLE` y el reintento encuentra `CANCELLED` y solo libera. El viaje conserva su `courierId`.
- **Cancelación antes que el viaje.** `OrderReadyForPickup` puede seguir en el outbox o en Kafka cuando llega `CancelTrip`. La cancelación se guarda en `fleet.order_cancellations` y el motor no crea el viaje al recibir el evento. En READ COMMITTED, comprobar antes de insertar deja un hueco entre las dos transacciones; por eso ambas toman primero `pg_advisory_xact_lock` con el pedido. La clave incluye la tienda: una cancelación con otra tienda no bloquea el pedido real.
- **Cancelación justo después de aceptar.** `MarkAssigned` escribe en Redis después del commit de la aceptación. Si la cancelación libera antes de esa escritura, el repartidor quedaría ocupado con un viaje cancelado. Tras `MarkAssigned` el motor vuelve a leer el viaje y, si ya terminó (cancelado o, desde BM-70, también entregado), libera al repartidor (hasta 3 intentos).
- **Avisos tardíos.** Una aceptación, `PICKED_UP` o `DELIVERED` de un viaje `CANCELLED` no lo cambia ni publica nada. Los avisos del repartidor repiten además la liberación.
- **Sin evento nuevo:** `OrderCancelled` ya existe en `order-events`.
- **Conexiones:** `MaxConnectionAge` de 5 min con 10 s de gracia, para que las conexiones largas se repartan entre réplicas sin un Service *headless*.
- **Apagado:** el servidor gRPC es lo primero que se detiene (`GracefulStop`, con límite de 5 s), siempre antes de cerrar PostgreSQL y Redis.
- **Seguridad:** texto plano dentro del clúster. La NetworkPolicy de `bm-apps` solo admite tráfico de `bm-edge`, `bm-apps` y `bm-observability`, y Kong no tiene ruta hacia el puerto. No hay token de servicio ni mTLS: cualquier pod de esos namespaces puede llamar al motor. Se acepta porque son los del proyecto y los proxies de una malla no caben en la memoria disponible (§13.4). Las reglas de quién cancela las aplica `order-command-service`, no el motor.

**Limitaciones conocidas:**

- La app del repartidor no recibe aviso de la cancelación. Puede seguir hacia la tienda, y sus avisos de ese viaje se ignoran. El motor ya lo considera libre y puede ofrecerle otro viaje mientras conduce.
- Si Redis falla justo después de `MarkAssigned` y se agotan los 3 intentos, el repartidor queda ocupado hasta que envíe el siguiente aviso de ese viaje. Queda un WARN.

## Ráfagas de un mismo comercio (BM-50)

**La espera por un repartidor crece con la ráfaga de su comercio.** La clave de `order-ready-topic` es el comercio, así que todos sus pedidos van a la misma partición, y el motor procesa cada partición en orden, un pedido tras otro. Los pedidos de otros comercios avanzan en paralelo si caen en otra partición. Si comparten partición, también esperan.

Añadir particiones o réplicas ayuda cuando hay muchos comercios, pero no a uno solo.

**Medido** con `assignment-burst.sh`, con todos los pedidos de un comercio marcados como listos a la vez, en 4 ejecuciones en kind, 2 en QA y 2 en PROD. En las de BM-65, otras 2 en QA, los pedidos comparten además el punto de recogida:

| Entorno | Ráfaga | p99 de `dispatch_assignment_seconds` | Pedidos con repartidor |
|---|---|---|---|
| kind | 3 × 30 pedidos | 0,29–0,46 s | 360 de 360 |
| kind | 60 pedidos | 0,73–1,45 s | 240 de 240 |
| QA (t3.medium) | 3 × 30 pedidos | 0,675 s en las dos | 180 de 180 |
| QA (t3.medium) | 60 pedidos | 1,480 y 1,900 s | 120 de 120 |
| PROD (t3.medium, 2 réplicas) | 3 × 30 pedidos | 0,410 y 0,477 s | 180 de 180 |
| PROD (t3.medium, 2 réplicas) | 60 pedidos | 1,473 s en las dos | 120 de 120 |
| QA, BM-65 (un solo punto de recogida) | 3 × 30 pedidos | **1,275** y 0,977 s | 180 de 180 |
| QA, BM-65 (un solo punto de recogida) | 60 pedidos | 2,465 y 2,440 s | 120 de 120 |

El límite de OBJ-01 (p99 < 1 s) se exige con ráfagas de 30. La de 60 informa la capacidad con un solo comercio. Con un punto de recogida por pedido (BM-50 y BM-51), el límite se cumplió con 30 y no se cumpliría con 60. Con uno solo, que es el caso real de un comercio desde BM-58, en BM-65 se cumplió en una de dos ejecuciones, y con 60 la espera llegó a unos 2,5 s. La causa completa no está demostrada ([detalle](../evidence/EVIDENCE.md#hu-01-asignación-concurrente)), y los dos grupos no se comparan directamente. Medidas completas en `EVIDENCE.md`: [QA](../evidence/EVIDENCE.md#ciclo-de-qa-de-h3-bm-50-2026-12-28) y [PROD](../evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28).

**La segunda réplica de PROD no acelera la ráfaga de un comercio:** en la carga de BM-51, una sola réplica asignó los 120 pedidos. Al drenar el nodo de la réplica que asignaba, siguió el pod que la sustituyó, no la otra, y los 179 pedidos listos tuvieron repartidor.

**Opciones para mejorarlo.** La última se hizo en BM-70; las demás siguen sin implementar:

| Opción | A favor | En contra |
|---|---|---|
| Usar `orderId` como clave | Reparte la ráfaga entre todas las particiones | Los eventos de un comercio dejan de llegar en orden al tópico; hay que revisar a todos sus consumidores |
| Usar el comercio y un número de grupo, por ejemplo de 0 a 3 | Reparte la ráfaga y limita el desorden | Divide la espera como mucho por el número de grupos |
| Procesar en paralelo los pedidos de una partición | No cambia el tópico ni la clave | El offset solo se confirma hasta el último pedido seguido ya terminado, y complica el cierre y los reintentos |
| Reducir el tiempo por pedido (**hecho en BM-70**) | Mejora todos los casos | La búsqueda, la oferta y su confirmación por MQTT van en la misma transacción, que evita ofertas sin guardar |

Las tres primeras siguen sin hacerse: 30 pedidos listos en el mismo instante es mucho para un comercio local, y antes hay que medir BM-70 en AWS.

## Asignación más rápida (BM-70)

**Qué se investigó.** Por qué HU-01 fue más lenta en BM-65 que en BM-50. Todo en kind, en un solo equipo y sin AWS:

| Hipótesis | Resultado |
|---|---|
| Un solo punto de recogida en lugar de 30 | **No concluyente.** Con uno solo, la media es entre 1,21 y 1,33 veces la de 30; la regla pedía 1,5 para confirmarla |
| Pool de 3 conexiones en lugar de 5 | **Descartada** |
| Créditos de CPU de los nodos | Sin probar: no se puede en local |

**La causa completa de BM-65 no está demostrada.** La investigación mostró en qué se va el tiempo de cada pedido. Como los de un comercio van en fila, cada milisegundo lo pagan todos los siguientes:

- **Redis, muchas idas por pedido.** El motor leía los candidatos en varias idas y bloqueaba de uno en uno, probando primero a los ya ocupados: entre 4 y 14 intentos fallidos por pedido, de media.
- **MQTT, esperas de unos 40 ms.** Entre el 4 y el 7 % de las confirmaciones del broker, o cerca del 17 % con 1 ms añadido. Encaja con el algoritmo de Nagle y la confirmación retrasada de TCP.
- **Una carrera.** El motor podía ofrecer un pedido a quien acababa de aceptar otro. El repartidor lo rechazaba y se perdía una oferta. La base nunca permitió dos viajes a la vez.

**Decisión:**

- **Mosquitto con `set_tcp_nodelay true`**, en Compose y en AWS.
- **Una ida para leer** la carga y la valoración de todos los candidatos, en lugar de varias en paralelo.
- **Una ida para bloquear.** Un script Lua recibe la lista ya ordenada por el dominio y bloquea al primero sin bloqueo ni viaje activo. Comprueba las dos cosas en el mismo paso, y eso cierra la carrera. Sin nadie libre, el viaje espera en `SEARCHING` a la siguiente pasada, como antes.
- **`MarkAssigned` acotado a 1 s** y bloqueo de 22 s: la marca de ocupado llega antes de que venza el bloqueo, aunque el repartidor acepte en el último instante.

**Medido** en kind, con 1 punto de recogida, pool de 3 y tres rondas de 30 pedidos por ejecución. Cuatro ejecuciones de cada versión sin retraso y cuatro con 1 ms añadido a cada ida a Redis y a PostgreSQL:

| Versión | Media, sin retraso | p99, sin retraso | Media, con 1 ms | p99, con 1 ms | Ofertas a quien ya tenía viaje |
|---|---|---|---|---|---|
| `qa` | 119 ms | 295–419 ms | 665 ms | 1.326–1.446 ms | 56 |
| Con `set_tcp_nodelay` | 111 ms | 229–241 ms | 551 ms | 1.099–1.128 ms | 59 |
| Con `set_tcp_nodelay` y el motor nuevo | 74 ms | 142–146 ms | 339 ms | 668–692 ms | 0 |

- **Las reglas se fijaron antes de medir y se cumplieron.** Con 1 ms, el motor nuevo baja la media entre un 47 y un 51 % frente a `qa`, y entre un 36 y un 40 % frente a cambiar solo Mosquitto.
- **Mosquitto:** de 1.433 confirmaciones en `qa`, 167 pasaron de 20 ms; con `set_tcp_nodelay`, ninguna de 2.734.
- **El 1 ms es un supuesto, no la latencia de AWS.** Falta medir allí; hasta entonces no se sabe si HU-01 cumple su límite en QA.

**Riesgos conocidos:**

| Qué puede pasar | Efecto |
|---|---|
| Redis bloquea a un repartidor y la respuesta se pierde | El cliente repite y bloquea al siguiente. El primero queda reservado hasta 22 s, como antes |
| `MarkAssigned` falla del todo | El repartidor puede recibir ofertas que no podrá aceptar, cuando venza el bloqueo. La base impide el segundo viaje |
| Un `MarkAssigned` repetido llega tarde, y entre los dos intentos el viaje se cancela y el repartidor acepta otro | La marca del viaje nuevo queda con el anterior. Muy improbable: tendría que pasar todo en menos de 1 s |

**El bloqueo del mismo viaje no se reutiliza.** Un intento posterior del mismo viaje lo cuenta como ocupado. Si lo reutilizara, el primer intento, al limpiar tarde, soltaría el bloqueo que ya usa el segundo.

**Alternativas descartadas:**

- **Mantener la lectura en paralelo:** son varias idas para lo mismo que cabe en una.
- **Un identificador propio de cada intento en el bloqueo:** permitiría reutilizarlo, pero complica la liberación para ganar un caso raro.

## tracking-service (BM-46)

`apps/tracking-service` es un módulo propio, con las mismas reglas que el motor. El detalle está en su README; el ticket y el WebSocket, en [ADR-006](ADR-006-mqtt-mosquitto-websockets.md#seguimiento-en-vivo-bm-46).

- **Viajes activos en Redis.** Consume `fleet-events` con su propio grupo. Los viajes de un repartidor pueden ser de tiendas distintas y llegar por particiones distintas, así que el orden no está garantizado:
  - un viaje más antiguo no reemplaza a uno más nuevo, aunque el nuevo ya haya terminado;
  - terminar un viaje borra la asociación solo si sigue siendo ese viaje;
  - un viaje terminado deja una marca de 48 h, y un `TripStarted` tardío no lo reabre.
- **Reconstrucción.** Si Redis pierde la asociación, la siguiente petición de ticket la rehace con los datos de `order-query-service`. Los viajes se ordenan por `assignedAt`, que usa el reloj del motor igual que `TripStarted`. `inTransitAt` no sirve: lo pone `order-command-service` más tarde, y un viaje viejo podría parecer más nuevo que el siguiente.
- **Librería nueva:** `github.com/coder/websocket`, sin dependencias y con soporte de `context`.

### Excepción: consulta REST a order-query-service

La regla del proyecto es gRPC entre servicios. Para emitir un ticket o servir el recorrido (BM-47), `tracking-service` llama a `GET /api/v1/orders/{orderId}` por REST, con las cabeceras de identidad de quien pide y 1 s de plazo.

- **Motivo:** quién puede ver un pedido ya lo decide ese endpoint (cliente dueño del pedido, o personal de su tienda). Un método gRPC nuevo repetiría esas reglas en otro sitio, y una diferencia entre los dos dejaría ver un recorrido ajeno.
- **Alcance:** solo esta consulta. Las llamadas nuevas entre servicios siguen siendo gRPC.
- **Costo:** sin `order-query-service` no se emiten tickets ni se consulta el recorrido (503). Las conexiones abiertas siguen funcionando.

### Historial del recorrido (BM-47)

- **La posición en vivo no espera a DynamoDB.** El script de Redis publica la posición y devuelve el viaje. Después, el punto entra en una cola en memoria de 4096 por réplica, sin bloquear nunca. Un solo escritor guarda lotes de hasta 25 puntos, al llenarse o al cabo de un segundo.
- **Reintentos.** 6 intentos de hasta 1 s, con esperas de 100 ms a 1,6 s y variación aleatoria. Se repiten los `UnprocessedItems` y los errores temporales. La falta de permisos y la tabla inexistente no se reintentan. Lo que se descarta se cuenta por motivo.
- **Credenciales.** Un token caducado o un IMDS que no responde son temporales: se reintentan. Si DynamoDB rechaza un token por caducado, el SDK lo descarta y pide otro a IMDS en el siguiente intento; una prueba lo comprueba con un IMDS falso.
- **Qué se guarda:** viaje, hora, posición, velocidad y rumbo. Ni el repartidor ni la batería. Caduca a los 30 días de recibirse, según la hora del servidor: con la del teléfono, un reloj muy atrasado guardaría puntos ya caducados.
- **Lectura.** DynamoDB filtra los puntos caducados después de cortar la página, así que una página corta o vacía no es el final. El servicio sigue `LastEvaluatedKey` hasta reunir un punto más de los pedidos; ese punto dice si hay más.
- **Apagado:** clientes, HTTP, MQTT, historial, Kafka y Redis, en ese orden. El historial tiene 5 s propios, aparte de los 20 s que pueden gastar los clientes lentos, dentro de los 30 s del pod.
- **DynamoDB no entra en la readiness:** sin él, el seguimiento en vivo funciona igual.
- **Alternativas descartadas:**
  - escribir en DynamoDB antes de publicar: una escritura lenta retrasaría el mapa;
  - un consumidor aparte con Kafka en medio: no perdería los puntos en memoria al caer un pod, pero suma un tópico y un componente para un dato que admite huecos.

**Limitaciones conocidas:**

- Se pueden perder puntos: los que están en memoria si el pod muere, los que no caben en la cola (unos 80 s sin DynamoDB a 50 posiciones por segundo) y los que agotan sus reintentos.
- Con el pedido `IN_TRANSIT`, un lote reintentado puede guardarse después de otro más nuevo, y quien avanza con `after` no lo vería. El recorrido completo se pide tras la entrega.

### Código duplicado con el motor

No se extrajo una librería en BM-46.

| Duplicado | ¿Extraerlo? |
|---|---|
| Consumidor por partición con commit manual y serde Avro | Sí, cuando lo necesite un tercer servicio Go o cambie esa lógica: un error ahí pierde eventos. Llevaría al motor la distinción entre un esquema inexistente (se salta) y un registro caído (se reintenta) |
| Cliente MQTT con workers y validación JSON Schema | Quizá, junto con lo anterior |
| Lectura del entorno, salud y métricas HTTP | No: es poco código |
| `check-coverage.mjs` y `check-adapter-imports.mjs` | Sí, a `tools/`, en un issue de mantenimiento |
