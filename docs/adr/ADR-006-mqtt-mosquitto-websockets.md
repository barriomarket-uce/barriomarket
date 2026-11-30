# ADR-006 — MQTT (Mosquitto) para repartidores y WebSockets para clientes

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-15

## Contexto

Los repartidores usan apps móviles en redes intermitentes y emiten su posición GPS cada 5 s; además reciben ofertas de viaje que deben llegar en menos de 1 s (HU-01). Los clientes siguen el pedido en navegadores y apps, y los comercios reciben alertas de pedidos en tiempo real; HU-02 exige p95 < 300 ms entre la publicación del repartidor y su visualización en el cliente (§4.3, §6.1). En AWS Academy el broker debe caber en nodos t3.medium junto al resto de la plataforma.

## Decisión

- **MQTT 5 con Eclipse Mosquitto 2** desplegado con `infra/k8s/academy/mosquitto.yaml` (≈ 10 MiB de memoria), con suscripciones compartidas `$share/...` y autenticación por contraseña (credenciales en Kubernetes Secrets):
  - telemetría GPS del repartidor (consumida por `tracking-service`);
  - ofertas de viaje publicadas por `fleet-dispatch-engine`.
  - Tópicos descritos con JSON Schemas en `libs/contracts/mqtt`.
- **WebSockets** hacia clientes y comercios:
  - `tracking-service` retransmite cada posición al cliente al recibirla; la reconexión usa `lastEventId`.
  - `merchant-ops-service` envía las alertas de pedidos al comercio.
  - El tráfico WebSocket entra por Kong (ADR-010).

## Alternativas consideradas

- **EMQX (broker MQTT de alta capacidad):** descartada para AWS Academy. Su capacidad de clúster no se necesita con el volumen de pruebas, y Mosquitto ocupa una fracción mínima del presupuesto de memoria de los nodos t3.medium (§13.5).
- **WebSockets también para repartidores:** descartada. MQTT ofrece QoS 0/1/2 y sesiones persistentes con menor consumo de batería y datos en redes móviles intermitentes (§6.1).
- **MQTT directo hasta el navegador del cliente:** descartada. WebSockets es el estándar de *push* en navegadores y apps y se publica a través del gateway con las mismas políticas JWT.

## Consecuencias

**Positivas**

- Mismos tópicos y QoS en local (Mosquitto en Docker Compose) y en EKS.
- Huella de memoria mínima, compatible con QA (2 nodos) y PROD.

**Negativas**

- Mosquitto corre como una sola instancia sin clúster; su reinicio desconecta a los repartidores hasta que reconecten.
- WebSockets no garantiza la entrega; el cliente debe resincronizar el estado tras reconectar.
- `tracking-service` mantiene conexiones de larga duración, lo que condiciona su escalado horizontal.
