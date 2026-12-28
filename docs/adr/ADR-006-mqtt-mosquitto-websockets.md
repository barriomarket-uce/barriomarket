# ADR-006 — MQTT (Mosquitto) para repartidores y WebSockets para clientes

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (ticket, reconexión y Pub/Sub el 2026-12-26, BM-46)
- **Requerimientos relacionados:** REQ-15

## Contexto

Los repartidores usan apps móviles en redes intermitentes y emiten su posición GPS cada 5 s; además reciben ofertas de viaje que deben llegar en menos de 1 s (HU-01). Los clientes siguen el pedido en navegadores y apps, y los comercios reciben alertas de pedidos en tiempo real; HU-02 exige p95 < 300 ms entre la publicación del repartidor y su visualización en el cliente (§4.3, §6.1). En AWS Academy el broker debe caber en nodos t3.medium junto al resto de la plataforma.

## Decisión

> **Alcance (2026-12-28):** `merchant-ops-service` no se construye ([ADR-016](ADR-016-recorte-13-servicios.md)). El tablero del comercio usa consulta periódica (ADR-015, BM-43).

- **MQTT 5 con Eclipse Mosquitto 2** desplegado con `infra/k8s/academy/mosquitto.yaml` (≈ 10 MiB de memoria), con suscripciones compartidas `$share/...` y autenticación por contraseña (credenciales en Kubernetes Secrets):
  - telemetría GPS del repartidor (consumida por `tracking-service`);
  - ofertas de viaje publicadas por `fleet-dispatch-engine`.
  - Tópicos descritos con JSON Schemas en `libs/contracts/mqtt`.
- **WebSockets** hacia clientes y comercios:
  - `tracking-service` retransmite cada posición al cliente al recibirla. La conexión se abre con un ticket de un solo uso, y para reconectar se pide otro ([BM-46](#seguimiento-en-vivo-bm-46)).
  - `merchant-ops-service` envía las alertas de pedidos al comercio.
  - El tráfico WebSocket entra por Kong (ADR-010).

## Alternativas consideradas

- **EMQX (broker MQTT de alta capacidad):** descartada para AWS Academy. Su capacidad de clúster no se necesita con el volumen de pruebas, y Mosquitto ocupa una fracción mínima del presupuesto de memoria de los nodos t3.medium (§13.5).
- **WebSockets también para repartidores:** descartada. MQTT ofrece QoS 0/1/2 y sesiones persistentes con menor consumo de batería y datos en redes móviles intermitentes (§6.1).
- **MQTT directo hasta el navegador del cliente:** descartada. WebSockets es el estándar de *push* en navegadores y apps y entra por el mismo gateway.

## Consecuencias

**Positivas**

- Mismos tópicos y QoS en local (Mosquitto en Docker Compose) y en EKS.
- Huella de memoria mínima, compatible con QA (2 nodos) y PROD.

**Negativas**

- Mosquitto corre como una sola instancia sin clúster; su reinicio desconecta a los repartidores hasta que reconecten.
- WebSockets no garantiza la entrega; el cliente debe resincronizar el estado tras reconectar.
- `tracking-service` mantiene conexiones de larga duración: una réplica nueva solo recibe conexiones nuevas, y el HPA mira la CPU, no las conexiones abiertas.

## Seguimiento en vivo (BM-46)

Contrato en `libs/contracts/ws/` (guía y JSON Schema). Reemplaza dos ideas anteriores de este ADR: usar las políticas JWT del gateway en el WebSocket y reconectar con `lastEventId`.

- **Ticket.** Un navegador no puede enviar `Authorization` al abrir un WebSocket (ADR-015). El cliente pide antes un ticket por REST con su token. Son 256 bits aleatorios, vale 30 s y una sola conexión, y queda ligado al pedido y al viaje. Redis guarda su hash y lo consume con `GETDEL`: de dos usos simultáneos solo entra uno.
- **Dónde viaja.** En `Sec-WebSocket-Protocol`, junto a `bm.tracking.v1`, y nunca en la URL, que acaba en los logs de acceso. El servidor no lo devuelve ni lo registra.
- **Cualquier origen.** La ruta no usa cookies ni cabeceras de identidad, así que otra página no puede aprovechar la sesión de nadie: sin ticket no hay conexión.
- **Reconexión.** Ticket nuevo y última posición guardada. No se reenvían las posiciones perdidas: para un mapa en vivo solo importa la última. El recorrido completo se consulta por REST (BM-47, [ADR-004](ADR-004-go-fleet-dispatch-tracking.md#historial-del-recorrido-bm-47)).
- **Pub/Sub de Redis entre réplicas.** Cada telemetría llega a una sola réplica y el cliente puede estar en otra. Un script Lua guarda la posición y la publica en un único canal; cada réplica filtra por sus viajes conectados.
  - Pub/Sub no guarda mensajes. Si la suscripción se corta, la réplica deja de estar lista, aunque Redis responda a `PING`. Al volver, relee el estado de cada viaje conectado antes de estar lista, y así no pierde un fin de viaje.
- **Cliente lento.** Cada conexión guarda solo la posición más reciente sin enviar, así que no frena a las demás.
- **Conexiones largas y Kong.** Kong cierra una conexión tras 60 s sin tráfico. El servidor envía un ping cada 20 s. `test-kong-gateway.mjs` lo comprueba con un plazo corto: con ping sigue abierta después de cuatro plazos y sin ping se cierra en el primero.

**Alternativas descartadas:**

- **Token en la URL del WebSocket:** queda en logs e historiales, y vale mucho más de 30 s.
- **Un canal de Pub/Sub por viaje:** obliga a suscribirse y cancelar por cada conexión. Con el volumen del proyecto, un solo canal con filtro local es más simple.
- **Sesiones fijas (*sticky*) por viaje en Kong:** la telemetría seguiría llegando a cualquier réplica.

**Limitaciones conocidas:**

- Todas las apps de repartidor usan el mismo usuario MQTT: quien lo tenga puede publicar posiciones de otro. Hay que resolverlo antes de exponer Mosquitto fuera del clúster.
- Al empezar el viaje, el mapa espera hasta la siguiente telemetría.
- Entre la entrega real y la llegada de `TripCompleted` (outbox de hasta 500 ms) aún puede salir alguna posición.
- La latencia se mide desde la hora del teléfono: un reloj atrasado la aumenta. Las posiciones con más de 1 minuto de adelanto se descartan.
- Redis usa `allkeys-lru` y puede expulsar claves: la asociación se reconstruye con el siguiente ticket; un ticket perdido se vuelve a pedir.
