# Índice de Evidencias — BarrioMarket

Registro de los videos que evidencian cada requerimiento `[REQ-XX]`. Un requerimiento solo se marca como completado en `docs/PROGRESS.md` si referencia al menos un ID de esta tabla.

## Índice

| ID | Fecha | Hito | REQ | Entorno | Enlace | Commit | Duración ciclo | Costo estimado (USD) | Saldo Learner Lab (USD) |
|---|---|---|---|---|---|---|---|---|---|
| EV-H1-01 | 2026-12-01 | H1 | REQ-12, REQ-13, REQ-14, REQ-15, REQ-17, REQ-18, REQ-22 | QA | [video](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing) | `c94078b` (rama `infra/BM-22-first-qa-cycle`) | 1 h 27 min (`down.sh` 9 min 16 s) | 0.32 | 50.00 (sin reflejar aún la sesión; el Learner Lab actualiza el saldo con varias horas de retraso) |
| EV-H2-02 | 2026-12-10 | H2 | REQ-02, REQ-04, REQ-15, REQ-16, REQ-22 | QA | [video](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing) | `5da7059` (rama `qa`; documentado en `docs/BM-30-qa-cycle-h2`) | 1 h 44 min (`up.sh` 32 min 56 s, `down.sh` 9 min 25 s) | 0.38 | 49.70 ("Used $0.3 of $50" al cerrar; sin reflejar aún la sesión) |
| EV-H2-03 | 2026-12-10 | H2 | REQ-05, REQ-14, REQ-23 (solo checkpoints QA: NetworkPolicy, Ingress y plugins de Kong; smoke por Kong con 201, 401, 403 y 429; claims del access token) | QA | [video](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing) (`EV-H2-03_REQ-05_identidad-kong-qa_2026-12-10.mp4`) | `c5b4893` (rama `infra/BM-32-identity-cognito-kong`) | 1 h 04 min (`up.sh` 28 min 55 s, `down.sh` 10 min 0 s) | 0.24 | 49.70 ("Used $0.3 of $50" al cerrar; sin reflejar aún las sesiones 3 y 4; referencia: `cost-meter.sh`, USD 1.07 acumulado) |
| EV-H2-01 | 2026-12-24 | H2 | REQ-02, REQ-04, REQ-10, REQ-14, REQ-16, REQ-21 | PROD | [video](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing) | `7b6f2a5` (rama `qa`; documentado en `docs/BM-25-prod-cycle-h2`) | 2 h 25 min (`up.sh` 25 min 53 s, `down.sh` 13 min 2 s) | 0.82 | 48.80 ("Used $1.2 of $50" al cerrar) |
| EV-H2-04 | 2026-12-24 | H2 | REQ-08, REQ-16, REQ-22 (parcial: sin escalado del HPA) | PROD | [video](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing) (`EV-H2-04_REQ-08_carga-autoescalado-prod_2026-12-24.mp4`) | `7b6f2a5` (rama `qa`; documentado en `docs/BM-25-prod-cycle-h2`) | 2 h 25 min (`up.sh` 25 min 53 s, `down.sh` 13 min 2 s) | 0.82 | 48.80 ("Used $1.2 of $50" al cerrar) |
| EV-H3-01 | 2026-12-28 | H3 | REQ-15 (HU-01, asignación concurrente) | QA | [video](https://drive.google.com/file/d/1GkHMND-yHI-PVU0JXl-uLmI9Ut_F_raQ/view?usp=sharing) | `1ab073c` (rama `qa`; documentado en `docs/BM-50-qa-cycle-h3`) | 2 h 23 min (`up.sh` 27 min 30 s, `down.sh` 9 min 9 s) | 0.64 | 48.00 ("Used $2 of $50" al cerrar) |
| EV-H3-02 | 2026-12-28 | H3 | REQ-15 (HU-02, seguimiento en vivo) | QA | [video](https://drive.google.com/file/d/1-gVM2aGGwJMR_UfJYoxVTAtK_sQLH1wj/view?usp=sharing) | `1ab073c` (rama `qa`; documentado en `docs/BM-50-qa-cycle-h3`) | 2 h 23 min (`up.sh` 27 min 30 s, `down.sh` 9 min 9 s) | 0.64 | 48.00 ("Used $2 of $50" al cerrar) |
| EV-H3-03 | 2026-12-28 | H3 | REQ-15 (HU-01 y HU-02) | PROD | [video](https://drive.google.com/file/d/17VbmV9zWhVcEpGZVEwXaEsAoCefdRDJ1/view?usp=sharing) | `c871a47` (rama `qa`; documentado en `docs/BM-51-prod-cycle-h3`) | 2 h 6 min (`up.sh` 30 min 46 s, `down.sh` 17 min 3 s) | 0.71 | 47.80 ("Used $2.2 of $50" al cerrar) |
| EV-H4-01 | 2027-01-02 | H4 | REQ-06 (compra completa) | QA | [video](https://drive.google.com/file/d/1m-CJuccIMMR6nfFRtOWZ_vLjguqf8LKU/view?usp=sharing) | `c058177` (rama `qa`; documentado en `docs/BM-65-qa-cycle-h4`) | 2 h 42 min (`up.sh` 27 min 36 s, fallido, y 12 min 42 s; `down.sh` 8 min 57 s) | 0.73 | 46.70 ("Used $3.3 of $50" tras End Lab) |
| EV-H4-03 | 2027-01-02 | H4 | Ninguno se marca con él (stock del comercio, ADR-017) | QA | [video](https://drive.google.com/file/d/16StLLieHJZwiUs_dK_6AJwtLZn2MM2DS/view?usp=sharing) | `c058177` (rama `qa`; documentado en `docs/BM-65-qa-cycle-h4`) | 2 h 42 min (`up.sh` 27 min 36 s, fallido, y 12 min 42 s; `down.sh` 8 min 57 s) | 0.73 | 46.70 ("Used $3.3 of $50" tras End Lab) |
| EV-H4-04 | 2027-01-02 | H4 | REQ-06 (caché del catálogo) | QA | [video](https://drive.google.com/file/d/1Q8_cwZ1tjR5C1Z4fCG723kfO8C0jwKQW/view?usp=sharing) | `c058177` (rama `qa`; documentado en `docs/BM-65-qa-cycle-h4`) | 2 h 42 min (`up.sh` 27 min 36 s, fallido, y 12 min 42 s; `down.sh` 8 min 57 s) | 0.73 | 46.70 ("Used $3.3 of $50" tras End Lab) |

`EV-H4-02` está reservado para n8n e IA.

- **Entorno:** `Local` (Docker Compose), `QA` (`scripts/academy/up.sh --profile integration`) o `PROD` (`scripts/academy/up.sh --profile full`).
- **Commit:** SHA corto del commit demostrado.
- **Duración ciclo**, **Costo estimado** y **Saldo Learner Lab:** solo en QA y PROD; en Local se registra `—`, `0,00` y el saldo vigente.

## Ciclo de QA de H3 (BM-50, 2026-12-28)

- **Commit probado:** `1ab073c`, con las 6 imágenes publicadas por `academy-publish` desde `qa`.
- **Clúster:** Kubernetes 1.37, 3 nodos t3.medium: uno en `us-east-1a` y dos en `us-east-1b`.
- **Costo:** 2.38 h y USD 0.64, según `cost-meter.sh`. Es un solo ciclo para los dos videos.
- **Cierre:** los videos no incluyen `down.sh`, por decisión del desarrollador. Queda registrado aquí con la salida del script.
- **Reportes completos:** en `~/.bm-academy/` del equipo del desarrollador, fuera del repositorio.

### Pasos

Horas de Ecuador (UTC-5).

| Paso | Inicio | Fin | Duración | Resultado |
|---|---|---|---|---|
| `bootstrap.sh` | 03:51:04 | 03:52:24 | 1 min 20 s | 2 recursos nuevos |
| `academy-publish` | 03:52:36 | 03:59:12 | 6 min 36 s | 6 de 6 imágenes |
| `up.sh` | 03:59:26 | 04:26:56 | 27 min 30 s | Correcto; smoke 29 de 29 |
| Comprobación manual de la web | — | — | — | Toda la lista, correcta |
| `tracking-latency.sh`, ensayo `1228094504` | 04:45 | 04:47 | ≈ 2 min | Pasa |
| `tracking-latency.sh`, grabada `1228100121` | 05:01 | 05:03 | ≈ 2 min | Pasa |
| `assignment-burst.sh`, ensayo `1228100815` | 05:08 | 05:10 | ≈ 2 min | Pasa |
| `assignment-burst.sh`, grabada `1228101345` | 05:13 | 05:15 | ≈ 2 min | Pasa |
| `prod-load.sh`, 1.ª `1228102543` | 05:25:41 | 05:28:01 | 2 min 20 s | **Falla** (código 1) |
| `prod-load.sh`, 2.ª `1228102826` | 05:28:24 | 05:30:12 | 1 min 48 s | **Falla** (código 1) |
| `zap-scan.sh` | 05:30:32 | 05:45:54 | 15 min 22 s | Pasa |
| Reinicio de `fleet-dispatch-engine` | 05:46:12 | 05:46:31 | 19 s | Listo |
| `prod-load.sh`, 3.ª `1228104635` | 05:46:33 | 05:48:23 | 1 min 50 s | Pasa |
| `pod-recovery.sh` `1228104830` | 05:48:30 | 05:54:02 | 5 min 32 s | Pasa |
| `hpa-load.sh` `1228105413` | 05:54:12 | 05:59:52 | 5 min 40 s | Pasa; vuelve a 1 réplica a las 06:05:30 |
| `gateway-balancer.sh` `1228110955` | 06:05:41 | 06:12:40 | 6 min 59 s | Pasa |
| `down.sh` | 06:12:54 | 06:22:03 | 9 min 9 s | Código 0, sin recursos huérfanos |

Fases de `up.sh`: precondiciones 3 s, versión de EKS 1 s, Terraform 18 min 10 s, acceso al clúster 7 s, esquemas y Secrets 1 min 14 s, plataforma 5 min 26 s, identidad del gateway 27 s, microservicios 1 min 48 s y smoke 14 s.

### Comprobación manual de la web, con Cognito real

Por `port-forward` a Kong, en dos sesiones distintas. Todo correcto:

- **Login:** `demo-customer` entra en la zona del cliente y `demo-owner` en la del comercio. Una contraseña equivocada muestra el error y no entra.
- **Cliente y comercio:** compra, pago, aceptación y pedido listo, con cada cambio visible sin recargar.
- **Mapa en vivo:** el repartidor en movimiento, «Entregado» y el recorrido completo.
- **Rechazo:** el cliente ve el motivo.
- **Cerrar sesión:** el botón «atrás» no muestra datos.
- **`/docs/api`:** cargan las 4 APIs, y `Try it out` sin token responde 401.
- **Consola del navegador:** sin errores de CSP.

### HU-02, seguimiento en vivo (`EV-H3-02`)

| Medida | Ensayo | Grabada | Límite |
|---|---|---|---|
| p50 | 88 ms | 100 ms | |
| **p95** | **171 ms** | **187 ms** | < 300 ms |
| p99 | 174 ms | 188 ms | |
| Máximo | 200 ms | 189 ms | |
| Posiciones recibidas | 607 de 607 | 589 de 589 | ≥ 95 % |
| Conexiones, y cortadas | 20, 0 | 20, 0 | 0 cortadas |
| Recorrido en DynamoDB, por pedido | 31 puntos o más | 31 puntos o más | ≥ 27 |
| Hueco más largo del recorrido | 1001 ms | 1001 ms | ≤ 3000 ms |

Medido en el cliente, con un solo reloj. Incluye Internet y dos `port-forward`.

### HU-01, asignación concurrente (`EV-H3-01`)

| Medida | Ensayo | Grabada | Límite |
|---|---|---|---|
| **p99, 3 rondas de 30 pedidos** | **0,675 s** | **0,675 s** | < 1 s |
| p50, 3 rondas de 30 | 0,196 s | 0,171 s | |
| p99, ronda de 60 | 1,480 s | 1,900 s | Sin límite |
| Pedidos con repartidor | 150 de 150 | 150 de 150 | Todos |
| Repartidores con dos viajes a la vez | 0 | 0 | 0 |
| Ofertas rechazadas por ronda | 4, 7, 11 y 39 | 9, 7, 11 y 36 | ≥ 1 |

El p99 es una interpolación entre los límites del histograma. La ronda de 60 informa la capacidad con un solo comercio ([ADR-004](../adr/ADR-004-go-fleet-dispatch-tracking.md#ráfagas-de-un-mismo-comercio-bm-50)).

### Carga por Kong (`prod-load.sh`, al 20 % durante 1 min)

| Medida | 1.ª | 2.ª | 3.ª, tras el reinicio | Límite |
|---|---|---|---|---|
| Solicitudes | 607 | 602 | 607 | |
| Errores, y respuestas 429 | 0, 0 | 0, 0 | 0, 0 | < 0,1 %, 0 |
| p95 HTTP | 272,2 ms | 290,6 ms | 256,1 ms | < 500 ms |
| p95 de `X-Kong-Proxy-Latency` | 2 ms | 1 ms | 2 ms | < 10 ms |
| Pedidos con repartidor | 13 de 13 | 12 de 12 | 13 de 13 | Todos |
| **p99 de asignación** | **1,456 s** | **1,454 s** | **48,4 ms** | < 1 s |
| Observaciones de ese p99 | 355 | 367 | 13 | |
| p95 del retraso de la proyección (acumulado) | 99,5 ms | 98,8 ms | 98,0 ms | < 500 ms |
| Resultado | **Falla** | **Falla** | Pasa | |

- **Causa de los dos fallos:** el verificador lee el histograma de `fleet-dispatch-engine` acumulado desde que arrancó el pod. En la 1.ª, solo 13 de las 355 observaciones eran de la carga. El resto venía de los pasos anteriores, incluidas las rondas de 60, que no tienen límite.
- **Comprobación:** en la 2.ª se leyó la métrica antes y después. Sus 12 asignaciones tardaron 25 ms o menos.
- **Por qué se reinició `fleet-dispatch-engine` antes de la 3.ª:** para poner su contador a cero y medir solo esa carga, sin cambiar el script. Antes se guardaron sus métricas y sus logs. Fue la única intervención manual del ciclo, autorizada por el desarrollador.
- **Alcance:** el p99 de la 3.ª sale de 13 pedidos. Muestra que la carga no retrasa la asignación, pero no es una medida de capacidad: esa es la de HU-01.
- **El retraso de la proyección también es acumulado.** Sus tres valores mezclan todo lo anterior del ciclo: no miden solo la carga.

### OWASP ZAP 2.17.1

| API | High | Medium | Low | Informativos | Reglas en PASS |
|---|---|---|---|---|---|
| `order-command-service` | 0 | 0 | 1 | 2 | 120 |
| `order-query-service` | 0 | 0 | 1 | 2 | 120 |
| `auth-tenant-service` | 0 | 0 | 1 | 3 | 120 |
| `tracking-service` | 0 | 0 | 1 | 2 | 120 |

- El Low es el 100001 en las cuatro: rutas que no son de la API y que responde la web, casi todas con HTML. Ya salía en local.
- No aparecen 10021, 90004 ni 10036.
- El pedido usado siguió `DELIVERED`, con la misma versión.
- El WebSocket de `tracking-service` queda fuera del escaneo.

### Recuperación de pods (1 réplica por servicio)

| Paso | Solicitudes | Errores | Racha más larga | Réplicas listas |
|---|---|---|---|---|
| Línea base | 422 | 0 | — | — |
| Borrar `web` | 666 | 28 | 3,0 s | 13,4 s |
| Rollout de `web` | 842 | 0 | — | 19,7 s |
| Borrar `order-query-service` | 829 | 162 | 15,0 s | 17,1 s |
| Rollout de `order-query-service` | 1102 | 0 | — | 28,7 s |
| Borrar `order-command-service` | 944 | 103 | 21,0 s | 22,4 s |
| Rollout de `order-command-service` | 1266 | 0 | — | 34,4 s |
| Borrar `tracking-service` | 666 | 44 | 8,9 s | 13,4 s |
| Rollout de `tracking-service` | 847 | 0 | — | 19,7 s |

- **Rollouts:** 0 errores en 4.057 solicitudes (límite, 0,1 %).
- **Borrados:** 337 errores en 3.105 solicitudes, todos 503. Con una sola réplica no hay límite de errores, solo de tiempo: 30 s en la web y tracking, 90 s en Java.
- **Pedidos:** 1.265 aceptados, 0 perdidos y 0 duplicados.

### HPA de `order-command-service` (de 1 a 2 réplicas)

| Medida | Valor | Límite |
|---|---|---|
| Carga | 30 escrituras/s, 7.585 solicitudes | |
| Réplica nueva pedida, y lista | A los 201 s, a los 220 s | 8 min |
| CPU antes de la carga, y máxima | 9 %, 270 % del request | Objetivo del HPA: 60 % |
| Errores, y respuestas 429 | 0, 0 | < 0,1 %, 0 |
| p95 | 126,0 ms | < 500 ms |

Volvió a 1 réplica unos 5 min 40 s después de terminar la carga.

### Kong como en PROD (`gateway-balancer.sh`)

- Un pod de Kong en cada zona, `us-east-1a` y `us-east-1b`.
- Dos destinos sanos en el NLB, 1 min 53 s después de tener su dirección.
- `load_balancing.cross_zone.enabled = true`.

| Paso, por el NLB | Solicitudes | Errores | Racha más larga | Último error | Réplicas listas |
|---|---|---|---|---|---|
| Línea base | 424 | 0 | — | — | — |
| Borrar un pod de Kong | 2556 | 2 (0,08 %) | 0,1 s | 31,4 s | 34,1 s |

Los límites son 1 % de errores, racha < 1 s y ninguno después de 60 s. Los 2 errores fueron conexiones cortadas. 525 pedidos aceptados, 0 perdidos y 0 duplicados.

### Cierre (`down.sh`)

`down.sh` terminó en 9 min 9 s, con código de salida 0: limpieza de Kubernetes 56 s (respaldo previo, Kong con su NLB y volúmenes), `terraform destroy` 7 min 38 s y comprobación de huérfanos 19 s.

| Comprobación | Resultado |
|---|---|
| Clúster EKS | none |
| Instancias EC2 del clúster | none |
| Instancia RDS | none |
| NAT Gateways | none |
| Elastic IPs | none |
| Volúmenes EBS (CSI) | none |
| Volúmenes EBS (clúster) | none |
| VPC | none |
| Balanceadores en la VPC | none |
| Interfaces de red en la VPC | none |

Se repitió con consultas directas a AWS en la región, con el mismo resultado: tampoco quedan *target groups*. El costo usa la tarifa de QA, que no incluye los pocos minutos del NLB.

### Qué quedó sin medir

- **Asignación en los pods de PROD, latencia por el NLB y HPA de 2 a 3:** son de BM-51. `tracking-latency.sh` no se repitió por el NLB, porque el p95 por `port-forward` quedó por debajo de 300 ms.
- **El retraso de la proyección de esta carga,** por la causa explicada arriba.
- **Pruebas de contrato con Pact y colas de RabbitMQ con DLQ (REQ-15):** no existen todavía.
- **`terraform plan` sin drift (REQ-12) y aislamiento entre roles de la base de datos (REQ-11):** no estaban en este ciclo.

## Ciclo de PROD de H3 (BM-51, 2026-12-28)

- **Commit probado:** `c871a47`, con las 6 imágenes publicadas por `academy-publish` desde `qa`. No se cambió código, scripts ni límites.
- **Clúster:** Kubernetes 1.37, 3 nodos t3.medium sin IP pública: uno en `us-east-1a` y dos en `us-east-1b`. El Cluster Autoscaler añadió el 4.º, en `us-east-1a`.
- **Réplicas:** 2 de cada servicio y de Kong, una por zona. Entrada por el NLB, sin HTTPS.
- **Costo:** 2.10 h y USD 0.71, según `cost-meter.sh`, más ≈ USD 0.03 del 4.º nodo, que el medidor no cuenta.
- **Video:** `EV-H3-03` muestra HU-02 y HU-01. El resto del ciclo queda registrado aquí, con la salida de los scripts.
- **Reportes completos:** en `~/.bm-academy/` del equipo del desarrollador, fuera del repositorio.

### Pasos

Horas de Ecuador (UTC-5). Las credenciales se cargaron a las 11:45.

| Paso | Inicio | Fin | Duración | Resultado |
|---|---|---|---|---|
| `bootstrap.sh` | 11:46:24 | 11:47:38 | 1 min 14 s | Sin cambios |
| `academy-publish` | 11:48:04 | 11:54:46 | 6 min 42 s | 6 de 6 imágenes |
| `up.sh` | 11:54:50 | 12:25:36 | 30 min 46 s | Correcto; smoke 29 de 29 |
| Comprobaciones de lectura | 12:25:43 | ≈ 12:26 | < 1 min | Correctas |
| `tracking-latency.sh`, ensayo `1228172648` | 12:26:48 | 12:28:41 | 1 min 53 s | Pasa |
| Comprobación manual de la web | — | — | — | Toda la lista, correcta |
| `tracking-latency.sh`, ensayo `1228174445` | 12:44 | 12:46 | ≈ 2 min | Pasa |
| `assignment-burst.sh`, ensayo `1228174826` | 12:48 | 12:50 | ≈ 2 min | Pasa |
| `tracking-latency.sh`, grabada `1228175318` | 12:53 | 12:55 | ≈ 2 min | Pasa |
| `assignment-burst.sh`, grabada `1228175531` | 12:55 | 12:57 | ≈ 2 min | Pasa |
| `prod-load.sh` `1228180017` | 13:00:16 | 13:03:34 | 3 min 18 s | Pasa |
| Lag de Kafka, 1.ª lectura | 13:03:35 | 13:03:40 | 5 s | No válida: no midió nada |
| Lag de Kafka, 2.ª lectura | 13:03:56 | 13:04:03 | 7 s | 0 mensajes |
| `zap-scan.sh` | 13:03:46 | 13:16:04 | 12 min 18 s | Pasa |
| `pod-recovery.sh` `1228181613` | 13:16:12 | 13:25:34 | 9 min 22 s | Pasa |
| `hpa-load.sh` `1228182534` | 13:25:34 | 13:30:55 | 5 min 21 s | Pasa; vuelve a 2 réplicas a las 13:36:00 |
| Mover Mosquitto | 13:36:03 | 13:36:10 | 7 s | Listo en otro nodo |
| Drenado con `prod-load.sh` `1228183655` | 13:36:55 | 13:41:31 | 4 min 36 s | Código 2, aceptado |
| `uncordon` | 13:41:32 | 13:42:34 | 1 min 2 s | Todos los pods listos |
| `down.sh` | 13:43:40 | 14:00:44 | 17 min 3 s | Código 0, sin recursos huérfanos |

Fases de `up.sh`: precondiciones 4 s, versión de EKS 1 s, Terraform 20 min 55 s, acceso al clúster 7 s, esquemas y Secrets 1 min 23 s, plataforma 5 min 42 s, identidad del gateway 28 s, microservicios 1 min 53 s y smoke 13 s.

Los únicos cambios manuales fueron mover Mosquitto, el drenado y el `uncordon`.

### Estado inicial y seguridad

| Comprobación | Resultado |
|---|---|
| Réplicas de los 6 servicios y de Kong | 2 de 2, una en cada zona, con su PDB (`minAvailable: 1`) |
| Destinos del NLB | Uno sano en cada zona. El nodo sin Kong sale `unhealthy`, como está previsto |
| `load_balancing.cross_zone.enabled` | `true` |
| IP pública de los nodos, y RDS público | Ninguna, y no |
| Services de tipo `LoadBalancer` | Solo el de Kong |
| Por el NLB, sin token | 401 en pedidos y en el recorrido |
| Por el NLB, `CUSTOMER` acepta un pedido | 403 |
| Por el NLB, `/docs/api` | 200, con las 4 APIs |
| Ráfaga del smoke (300) | 32 respuestas 429 |

### Comprobación manual de la web, por el NLB

La lista de la de QA, con Cognito real y por HTTP. Todo correcto: login por rol, compra y pedido, tablero del comercio, mapa en vivo, rechazo con motivo, cierre de sesión, `/docs/api` y consola sin errores de CSP.

### HU-02, seguimiento en vivo (`EV-H3-03`)

| Medida | Ensayo 1 | Ensayo 2 | Grabada | Límite |
|---|---|---|---|---|
| p50 | 89 ms | 87 ms | 91 ms | |
| **p95** | **97 ms** | **96 ms** | **98 ms** | < 300 ms |
| p99 | 109 ms | 101 ms | 101 ms | |
| Posición más lenta | 118 ms | 408 ms | 423 ms | |
| Posiciones recibidas | 600 de 600 | 596 de 596 | 594 de 594 | ≥ 95 % |
| Conexiones, y cortadas | 20, 0 | 20, 0 | 20, 0 | 0 cortadas |
| Recorrido en DynamoDB, por pedido | 31 puntos o más | 31 puntos o más | 31 puntos o más | ≥ 27 |
| Hueco más largo del recorrido | 1001 ms | 1001 ms | 1001 ms | ≤ 3000 ms |

Medido en el cliente, con un solo reloj. Incluye Internet, el NLB y un `port-forward` hasta el broker. La posición más lenta de las dos últimas pasó de 400 ms. El límite se aplica al p95, y no se investigó la causa.

### HU-01, asignación concurrente (`EV-H3-03`)

| Medida | Ensayo | Grabada | Límite |
|---|---|---|---|
| **p99, 3 rondas de 30 pedidos** | **0,410 s** | **0,477 s** | < 1 s |
| p50, 3 rondas de 30 | 0,216 s | 0,192 s | |
| p99, ronda de 60 | 1,473 s | 1,473 s | Sin límite |
| Pedidos con repartidor | 150 de 150 | 150 de 150 | Todos |
| Repartidores con dos viajes a la vez | 0 | 0 | 0 |
| Ofertas rechazadas por ronda | 4, 7, 6 y 26 | 2, 4, 5 y 30 | ≥ 1 |

La segunda réplica no reparte la ráfaga de un solo comercio, porque sus pedidos van a la misma partición ([ADR-004](../adr/ADR-004-go-fleet-dispatch-tracking.md#ráfagas-de-un-mismo-comercio-bm-50)).

### Carga contra el NLB (`prod-load.sh`, 2 min, sin drenado)

| Medida | Valor | Límite |
|---|---|---|
| Solicitudes | 6.003 (47,80/s) | |
| Errores, y respuestas 429 | 0, 0 | < 0,1 %, 0 |
| p95 HTTP | 187,5 ms | < 500 ms |
| **`X-Kong-Proxy-Latency`:** p50, **p95**, p99 y máximo | 1, **1**, 2 y 7 ms | p95 < 10 ms |
| Pedidos con repartidor | 120 de 120 | Todos |
| p99 de asignación (120 observaciones) | 60,0 ms | < 1 s |
| p95 del retraso de la proyección (2.048 observaciones) | 88,4 ms | < 500 ms |

Las latencias son solo de esta carga. Una única réplica de `fleet-dispatch-engine` y una de `order-query-service` procesaron todos los eventos, por la misma causa: hay un solo comercio.

### Lag de Kafka

| Grupo | Tópicos | Lag |
|---|---|---|
| `fleet-dispatch-engine` | `order-ready-topic` | 0 |
| `order-query-service-projection` | `order-events`, `order-ready-topic`, `fleet-events` | 0 |
| `order-command-service-trip-progress` | `fleet-events` | 0 |
| `order-command-service-tenant-status` | `tenant-events` (sin eventos) | 0 |
| `tracking-service` | `fleet-events` | 0 |

El límite es de 1.000 mensajes. **Se leyó menos de un minuto después de terminar `prod-load.sh`, no durante la carga.** La primera lectura no fue válida: Git Bash reescribió la ruta del comando y no se ejecutó.

### OWASP ZAP 2.17.1, contra el NLB

| API | High | Medium | Low | Informativos | Reglas en PASS |
|---|---|---|---|---|---|
| `order-command-service` | 0 | 0 | 1 | 2 | 120 |
| `order-query-service` | 0 | 0 | 1 | 2 | 120 |
| `auth-tenant-service` | 0 | 0 | 1 | 3 | 120 |
| `tracking-service` | 0 | 0 | 1 | 2 | 120 |

El Low es el 100001, el mismo que en QA: rutas que no son de la API y que responde la web. No aparecen 10021, 90004 ni 10036. El pedido usado siguió `DELIVERED`, con la misma versión. El WebSocket queda fuera del escaneo.

### Recuperación de pods (2 réplicas por servicio)

| Paso | Solicitudes | Errores | Racha más larga | Réplicas listas |
|---|---|---|---|---|
| Línea base | 424 | 0 | — | — |
| Borrar `web` | 664 | 0 | — | 13,4 s |
| Rollout de `web` | 768 | 0 | — | 17,0 s |
| Borrar `order-query-service` | 1074 | 0 | — | 27,8 s |
| Rollout de `order-query-service` | 3488 | 0 | — | 112,8 s |
| Borrar `order-command-service` | 940 | 0 | — | 23,0 s |
| Rollout de `order-command-service` | 1852 | 0 | — | 55,2 s |
| Borrar `tracking-service` | 652 | 0 | — | 12,9 s |
| Rollout de `tracking-service` | 1133 | 0 | — | 29,7 s |
| Borrar un pod de Kong, tras el NLB | 2561 | 1 (0,04 %) | 0,1 s | 34,3 s |

- **Borrados y rollouts:** 0 errores en 3.330 y en 7.241 solicitudes (límite, 0,1 %).
- **Pod de Kong:** el error fue una conexión cortada a los 31,5 s, al cerrarse el pod. Los límites son 1 %, racha < 1 s y ninguno después de 60 s.
- **Pedidos:** 2.414 aceptados, 0 perdidos y 0 duplicados.
- **Rollout de `order-query-service`, 112,8 s:** su pod nuevo no cabía en `us-east-1a` y esperó al 4.º nodo.

### HPA de `order-command-service` (de 2 a 3 réplicas) y Cluster Autoscaler

| Medida | Valor | Límite |
|---|---|---|
| Carga | 60 escrituras/s, 14.295 solicitudes | |
| Réplica nueva pedida, y lista | A los 187 s, a los 206 s | 8 min |
| CPU antes de la carga, y máxima | 17 %, 278 % del request | Objetivo del HPA: 60 % |
| Errores, y respuestas 429 | 0, 0 | < 0,1 %, 0 |
| p95 | 113,7 ms | < 500 ms |

- Volvió a 2 réplicas unos 5 min después de terminar la carga.
- **Cluster Autoscaler, de 3 a 4 nodos:** el nodo se registró a las 13:19:59. Lo provocó el rollout de `order-query-service` en `pod-recovery.sh`, con tráfico constante, y no el HPA: su réplica nueva ya tenía sitio.

### Drenado de un nodo durante la carga (`prod-load.sh --duration 3m`)

- **Nodo:** uno de los dos de `us-east-1b`, sin Kafka ni Redis.
- **Pods desalojados:** `fleet-dispatch-engine` (la réplica que asignaba todos los pedidos), Kong, `order-command-service`, `auth-tenant-service`, `web`, RabbitMQ, Grafana, metrics-server y ebs-csi-controller.
- **Mosquitto** se movió antes a otro nodo. `fleet-dispatch-engine` y `tracking-service` volvieron a conectarse en unos 4 s.
- **Drenado:** de 13:38:38 a 13:39:23 (45 s), unos 50 s después de iniciar k6.

| Medida | Valor | Límite |
|---|---|---|
| Solicitudes | 9.001 (48,39/s) | |
| Errores, y respuestas 429 | 6 (0,067 %), 0 | < 0,1 %, 0 |
| p95 HTTP | 188,9 ms | < 500 ms |
| p95 de Kong | 3 ms | < 10 ms |
| Pedidos listos con repartidor | 179 de 179 | Todos |
| Flujos sin terminar | 1 de 180 | |
| Latencias de asignación y proyección | No válidas | |

| Servicio | Réplicas disponibles, mínimo | Vuelve a 2 |
|---|---|---|
| `order-query-service`, `tracking-service` | 2 | No estaban en el nodo |
| `web` | 1 | 13:38:56 |
| `fleet-dispatch-engine` | 1 | 13:39:07 |
| `order-command-service` | 1 | 13:39:17 |
| Kong | 1 | 13:39:27 |
| `auth-tenant-service` | 1 | Después del `uncordon` |

Las horas son de un muestreo cada 5 a 10 s.

- **Código 2, aceptado:** la causa es el pod de `fleet-dispatch-engine` del nodo drenado, que se llevó sus observaciones. Pedidos y HTTP pasaron.
- **Asignación:** después del desalojo, el pod nuevo de `fleet-dispatch-engine` asignó 124 pedidos. La otra réplica, que ya estaba en marcha, ninguno.
- **Los 6 errores** fueron conexiones cortadas: una a las 13:39:10 y cinco a las 13:39:22, al cerrarse el pod de Kong. Todas eran `POST` a `order-command-service`.
- **Aviso: hubo solicitudes muy lentas.** La más lenta con respuesta tardó 21,0 s, de ellos 20,9 s dentro de Kong, y una sin respuesta, 30,7 s. El p99 fue de 223,7 ms, así que son menos del 1 %.
  - **Causa probable, sin confirmar:** el controlador de Ingress del pod de Kong desalojado se apaga al momento, y su proxy sigue 30 s con la lista de pods de antes. En ella estaba la réplica de `order-command-service` que se desalojó a la vez. Los logs de ese pod se perdieron con él.
  - En `pod-recovery.sh`, donde solo se borra un pod cada vez, no hubo ningún error de este tipo.
- **`Pending` hasta el `uncordon`, unos 3 min:** `auth-tenant-service`, que debía quedarse en `us-east-1b`, y RabbitMQ, con su volumen en esa zona. Al otro nodo de la zona no le quedaba memoria suficiente. El Cluster Autoscaler no pudo ayudar: ya había 4 nodos, el máximo.

### Cierre (`down.sh`)

`down.sh` terminó en 17 min 3 s, con código de salida 0 y 32 recursos destruidos: limpieza de Kubernetes 1 min 5 s (respaldo previo, Kong con su NLB y volúmenes), `terraform destroy` 15 min 31 s y comprobación de huérfanos 17 s.

| Comprobación | Resultado |
|---|---|
| Clúster EKS | none |
| Instancias EC2 del clúster | none |
| Instancia RDS | none |
| NAT Gateways | none |
| Elastic IPs | none |
| Volúmenes EBS (CSI) | none |
| Volúmenes EBS (clúster) | none |
| VPC | none |
| Balanceadores en la VPC | none |
| Interfaces de red en la VPC | none |

Se repitió con consultas directas a AWS en la región, con el mismo resultado: tampoco quedan otros balanceadores, *target groups*, volúmenes, grupos de Auto Scaling ni *snapshots* manuales de RDS. El 4.º nodo estuvo encendido 33 min.

### Qué quedó sin medir

- **Lag de Kafka durante la carga:** solo se leyó después.
- **Asignación y proyección durante el drenado:** el pod que medía se desalojó.
- **Causa de las solicitudes de más de 20 s en el drenado:** solo hay una causa probable.
- **Payment (REQ-18):** el servicio no existe todavía.
- **Colas de RabbitMQ con DLQ, Pact y GraphQL (REQ-14 y REQ-15):** no existen todavía.
- **Plugin correlation-id de Kong (REQ-14):** no está configurado.
- **Respaldo → Lambda → Athena (REQ-12) y restauración (REQ-19 y REQ-24):** no estaban en este ciclo.

## Ciclo de QA de H4 (BM-65, 2027-01-02)

- **Commit probado:** `c058177`, con las 10 imágenes publicadas por `academy-publish` desde `qa`.
- **Clúster:** Kubernetes 1.37, 3 nodos t3.medium: dos en `us-east-1a` y uno en `us-east-1b`.
- **Costo:** 2.70 h y USD 0.73, según `cost-meter.sh`. Es un solo ciclo para los tres videos.
- **Saldo:** el laboratorio mostraba "Used $3.3 of $50" tras End Lab: quedan USD 46.70. Es lo usado en total, no el costo de esta sesión, y no cuadra con los USD 4.36 acumulados del medidor ([detalle](../PROGRESS.md#44-consumo-real)).
- **Cierre:** los videos no incluyen `down.sh`. Queda registrado aquí con la salida del script.
- **Reportes completos:** en el equipo del desarrollador, fuera del repositorio.
- **Reloj:** ninguna medición tuvo saltos de hora.

### Los tres fallos del ciclo

1. **El primer `up.sh` terminó con código 1,** a los 27 min 36 s. El laboratorio paró los tres nodos recién creados, AWS los reemplazó y el script se quedó esperando a uno que ya no existía ([detalle](#parada-de-los-nodos)). El segundo pasó en 12 min 42 s, pero encontró la infraestructura ya creada. **No hubo un `up.sh` completo en una sola ejecución.**
2. **HU-01 no cumplió su límite en la primera ejecución:** p99 de 1,275 s, con un límite de 1 s. La repetición dio 0,977 s. En BM-50 fueron 0,675 s, con otra ráfaga ([detalle](#hu-01-asignación-concurrente)).
3. **`purchase-recovery.sh --only inventory` no empezó la primera vez.** Pedía el puerto 8080 del Service de `auth-tenant-service`, que publica el 80. En kind no se usa esa parte del script, por eso el ensayo no lo vio. Se cambió esa línea en local durante el ciclo, con la aprobación del desarrollador. Las pruebas de inventario y de la base se hicieron, por tanto, con `c058177` más esa línea. El arreglo definitivo es BM-68 (PR #70).

### Pasos

Horas de Ecuador (UTC-5).

| Paso | Inicio | Fin | Duración | Resultado |
|---|---|---|---|---|
| `terraform plan` de la pila persistente y `bootstrap.sh` | — | 03:26:04 | — | 2 recursos nuevos y 6 borrados, los previstos |
| `academy-publish` | 03:26:14 | 03:36:23 | 10 min 9 s | 10 de 10 imágenes |
| End Lab y Start Lab | Después de las 03:37 | 03:41 | — | Laboratorio iniciado de nuevo |
| `up.sh`, 1.ª | 03:43:19 | 04:10:55 | 27 min 36 s | **Falla** (código 1) |
| `up.sh`, 2.ª | 04:12:11 | 04:24:53 | 12 min 42 s | Correcto; smoke completo |
| Prueba manual y videos | 04:25 | 04:58 | ≈ 33 min | Todo correcto |
| `catalog-freshness.sh`, grabada | 04:51 | — | — | Pasa |
| `catalog-freshness.sh` `0102095853` | 04:58:53 | 04:59:28 | 35 s | Pasa |
| `tracking-latency.sh` `0102095942` | 04:59:41 | 05:01:36 | 1 min 55 s | Pasa |
| `assignment-burst.sh`, 1.ª `0102100138` | 05:01:37 | 05:04:00 | 2 min 23 s | **Falla** (código 1) |
| `prod-load.sh` `0102100401` | 05:04:01 | 05:06:06 | 2 min 5 s | Pasa |
| `assignment-burst.sh`, 2.ª `0102100628` | 05:06:28 | 05:08:48 | 2 min 20 s | Pasa |
| `zap-scan.sh` | 05:08:50 | 05:27:49 | 18 min 59 s | Pasa |
| `purchase-recovery.sh --only inventory`, 1.ª | 05:27:51 | 05:29:09 | 1 min 18 s | **No empezó** (código 1) |
| `pod-recovery.sh` `0102102945` | 05:29:45 | 05:35:40 | 5 min 55 s | Pasa |
| `hpa-load.sh` `0102103542` | 05:35:42 | 05:41:11 | 5 min 29 s | Pasa; vuelve a 1 réplica a las 05:54:53 |
| `purchase-recovery.sh --only inventory`, 2.ª `0102105510` | 05:55:10 | 05:59:05 | 3 min 55 s | Pasa |
| `purchase-recovery.sh --only database` `0102105906` | 05:59:06 | 06:02:19 | 3 min 13 s | Pasa |
| `up.sh --apps`, otra vez | 06:02:34 | 06:08:23 | 5 min 49 s | Correcto; smoke completo |
| `gateway-balancer.sh` `0102111344` | 06:09:05 | 06:16:26 | 7 min 21 s | Pasa |
| `down.sh` | 06:16:41 | 06:25:38 | 8 min 57 s | Código 0, sin recursos huérfanos |

- **Cambio de orden:** la prueba de inventario va antes de `pod-recovery.sh`. Aquí fue después del HPA, porque su primer intento no empezó.
- **Fases del primer `up.sh`:** Terraform 17 min 24 s, y unos 10 min esperando a los nodos hasta el fallo.
- **Fases del segundo:** precondiciones 8 s, versión de EKS 1 s, Terraform 19 s, acceso al clúster 7 s, esquemas y Secrets 1 min 26 s, plataforma 5 min 49 s, identidad del gateway 26 s, microservicios 4 min 3 s y smoke 22 s.

### Prueba manual de la web, con Cognito real

Por `port-forward` a Kong. El desarrollador informa de que **todo salió bien, sin ningún error**. El guion:

- comprar en dos tiendas, La Espiga y El Vecino;
- un pago rechazado y otro aprobado en el mismo pedido;
- el comercio rechaza un pedido pagado y el cliente ve el reembolso;
- el comercio ajusta el stock y marca un producto como agotado, y el cliente lo ve;
- un pedido sin pagar vence y su stock vuelve.

Videos: `EV-H4-01` (compra completa), `EV-H4-03` (stock del comercio) y `EV-H4-04` (caché del catálogo).

### Capacidad y arranques

| Medida | Valor | Límite o previsión |
|---|---|---|
| Memoria pedida, en todo el clúster | 77,8 % (7.688 de 9.881 MiB) | ≤ 80 % |
| Memoria pedida en cada nodo | 85, 67 y 79 % | Sin límite propio |
| Pods en `Pending` | 0 | 0 |
| Conexiones que admite la RDS | 79 | QA necesita 35, y PROD, 74 con las 9 reservadas |
| Instancias EC2 | 3, a las 05:00 y a las 06:16 | ≤ 4 |
| Node group | `MINIMAL`, 1 nodo no disponible como máximo | Igual |
| Apicurio | 291 y 297 MiB de 512, 0 reinicios | 0 reinicios |
| Arranque de `order-command-service` | 26 s | < 300 s |
| Arranque de los otros cuatro de Java | 16 a 21 s | < 180 s |
| Arranque de Strapi | 48 s | < 300 s |
| Arranque de `catalog-service`, los dos de Go y la web | 11 s, 8 s y 4 s | |

- **El límite del 80 % es de todo el clúster, no de cada nodo.** Sale de `capacity.mjs`, que divide lo pedido entre la memoria de los tres nodos y calculaba un 78 %. Por eso un nodo al 85 % no lo incumple. A cada nodo solo se le exige que quepan sus pods, y ninguno quedó en `Pending`.
- **Ningún servicio se reinició** al arrancar.

### Caché del catálogo (`EV-H4-04`, REQ-06)

Desde la respuesta de Strapi hasta que el precio nuevo sale por Kong, con 20 cambios por ejecución. **Cada uno debe tardar menos de 1 s.**

| Ejecución | Mediana | Máximo |
|---|---|---|
| Grabada, a las 04:51 | 150,3 ms | 174,5 ms |
| `0102095853` | 133,7 ms | 174,3 ms |

### HU-02, seguimiento en vivo

| Medida | Valor | Límite |
|---|---|---|
| p50 | 95 ms | |
| **p95** | **181 ms** | < 300 ms |
| p99, y máximo | 183 y 185 ms | |
| Posiciones recibidas | 608 de 608 | ≥ 95 % |
| Conexiones, y cortadas | 20, 0 | 0 cortadas |
| Recorrido en DynamoDB, por pedido | 31 puntos o más | ≥ 27 |
| Hueco más largo del recorrido | 1001 ms | ≤ 3000 ms |

### HU-01, asignación concurrente

| Medida | 1.ª | 2.ª | Límite |
|---|---|---|---|
| **p99, 3 rondas de 30 pedidos** | **1,275 s** | **0,977 s** | < 1 s |
| p50, 3 rondas de 30 | 0,367 s | 0,281 s | |
| p99, ronda de 60 | 2,465 s | 2,440 s | Sin límite |
| Pedidos con repartidor | 150 de 150 | 150 de 150 | Todos |
| Repartidores con dos viajes a la vez | 0 | 0 | 0 |
| Resultado | **Falla** | Pasa, por 23 ms | |

**Los valores de BM-50 y BM-51 no se pueden comparar directamente con estos.** Hasta entonces cada pedido de la ráfaga llevaba su propio punto de recogida. Desde BM-58 lo pone el servidor, así que todos salen de la misma tienda. La prueba de ahora es la más realista para un comercio, y se queda como está, con el mismo límite de 1 s.

Por ronda de 30 pedidos, las dos ejecuciones de cada ciclo:

| Ronda | Media, BM-50 | Media, BM-65 | p99, BM-50 | p99, BM-65 | Rechazos, BM-50 | Rechazos, BM-65 |
|---|---|---|---|---|---|---|
| 1 | 0,191 y 0,211 s | 0,419 y 0,251 s | 0,470 y 0,675 s | **1,425** y 0,725 s | 4 y 9 | 31 y 25 |
| 2 | 0,180 y 0,213 s | 0,448 y 0,416 s | 0,390 y 0,675 s | 0,989 y 0,985 s | 7 y 7 | 50 y 63 |
| 3 | 0,245 y 0,200 s | 0,446 y 0,419 s | 0,725 y 0,675 s | 0,989 y 0,985 s | 11 y 11 | 70 y 76 |

El p99 es una interpolación entre los límites del histograma.

**Medido:**

- **El exceso viene de la primera ronda:** 2 de sus 30 pedidos tardaron entre 1 y 1,5 s. En las otras cinco rondas, ninguno pasó de 1 s.
- **Las seis rondas fueron más lentas, de media, que cualquiera de BM-50.**
- **Puntos de recogida distintos en cada ronda:** 30 en BM-50 y 1 en BM-65.
- **Con poca carga la asignación fue rápida:** p99 de 48,4 ms en `prod-load.sh`, con 13 pedidos.
- El motor no registró avisos ni errores.

**Hipótesis, sin demostrar:**

- **La principal es el punto de recogida único.** El motor ordena a los repartidores, sobre todo por cercanía, y prueba uno por uno. Si todos los pedidos salen del mismo sitio, todos empiezan por los mismos: los que ya tienen otra oferta y los que rechazan. Explicaría la subida general y los rechazos.
- El pool de conexiones del motor bajó de 5 a 3 en BM-64.
- Los créditos de CPU de los nodos eran bajos, entre 5 y 13.

**La causa del fallo no se encontró.** Ninguna hipótesis explica que la primera ejecución fallara y la segunda no. Tampoco son solo los rechazos: la ronda que falló tuvo menos que las dos siguientes. En kind, con un solo punto de recogida y el pool de 3, pasó con un p99 por ronda de hasta 0,712 s.

**Qué medir en el próximo ciclo, sin cambiar el límite ni el código:**

- el registro completo del motor en cada ráfaga: la hora de cada oferta publicada da el tiempo de cada pedido;
- la CPU y los créditos del nodo del motor, cada pocos segundos;
- la latencia de Redis durante la ráfaga;
- siempre dos ejecuciones, pase o no la primera.

Antes de PROD queda propuesta, como tarea aparte, la comparación en local con 1 y con 30 puntos de recogida ([pendientes](../planning/sprint-4.md#pendiente-antes-del-ciclo-de-prod-de-h4)).

### Carga por Kong (`prod-load.sh`, al 20 % durante 1 min)

| Medida | Valor | Límite |
|---|---|---|
| Solicitudes, errores y respuestas 429 | 594, 0 y 0 | < 0,1 % y 0 |
| p95 HTTP | 275,2 ms | < 500 ms |
| p95 de `X-Kong-Proxy-Latency` | 2 ms | < 10 ms |
| Pagos aprobados, y fallidos | 13, 0 | 0 fallidos |
| Pedidos con repartidor | 13 de 13 | Todos |
| p99 de asignación (13 observaciones) | 48,4 ms | < 1 s |
| p95 del retraso de la proyección (225 observaciones) | 23,7 ms | < 500 ms |

### OWASP ZAP 2.17.1

Ocho escaneos: las siete APIs y, aparte, la consulta de stock del cliente.

| API | High | Medium | Low | Informativos |
|---|---|---|---|---|
| `order-command-service` | 0 | 0 | 1 | 2 |
| `order-query-service` | 0 | 0 | 1 | 2 |
| `auth-tenant-service` | 0 | 0 | 1 | 3 |
| `tracking-service` | 0 | 0 | 1 | 2 |
| `catalog-service` | 0 | 0 | 1 | 3 |
| `inventory-service` | 0 | 0 | 1 | 2 |
| `payment-service` | 0 | 0 | 1 | 2 |
| `inventory-service`, como cliente | 0 | 0 | 1 | 2 |

- El Low es el 100001 en todos, el mismo de BM-50. 119 reglas en PASS en cada uno.
- El pedido usado siguió `DELIVERED`, con la misma versión.
- El WebSocket de `tracking-service` queda fuera del escaneo.

### Recuperación de pods (1 réplica por servicio)

| Paso | Solicitudes | Errores | Racha más larga | Réplicas listas |
|---|---|---|---|---|
| Línea base | 424 | 0 | — | — |
| Borrar `web` | 706 | 82 | 8,9 s | 14,6 s |
| Rollout de `web` | 822 | 0 | — | 18,9 s |
| Borrar `order-query-service` | 925 | 242 | 21,0 s | 22,3 s |
| Rollout de `order-query-service` | 1110 | 0 | — | 28,8 s |
| Borrar `order-command-service` | 1066 | 118 | 23,9 s | 27,2 s |
| Rollout de `order-command-service` | 1416 | 0 | — | 39,5 s |
| Borrar `tracking-service` | 635 | 0 | — | 12,2 s |
| Rollout de `tracking-service` | 924 | 0 | — | 22,5 s |

- **Rollouts:** 0 errores en 4.272 solicitudes (límite, 0,1 %).
- **Borrados:** 442 errores en 3.332 solicitudes, todos 503. Con una sola réplica solo hay límite de tiempo: 30 s en la web y tracking, 90 s en Java.
- **Pedidos:** 1.317 aceptados, 0 perdidos y 0 duplicados.

### HPA de `order-command-service` (de 1 a 2 réplicas)

| Medida | Valor | Límite |
|---|---|---|
| Carga | 30 escrituras/s, 4.919 solicitudes | |
| Réplica nueva pedida, y lista | A los 199 s, a los 218 s | 8 min |
| CPU antes de la carga, y máxima | 36 %, 422 % del request | Objetivo del HPA: 60 % |
| Errores, y respuestas 429 | 0, 0 | < 0,1 %, 0 |
| p95 | 155,0 ms | < 500 ms |
| Pagos aprobados, y fallidos | 2.461, 0 | 0 fallidos |
| p95 del pago | 120,0 ms | Sin límite aquí |

Pidió una tercera réplica a los 261 s, al final de la carga, y llegó a tres. Tardó 13 min 42 s en volver a una.

### Caídas durante la compra (`purchase-recovery.sh`)

| Paso | Solicitudes | Fallos | Vuelta a la normalidad | Límite |
|---|---|---|---|---|
| Rollout de `inventory-service` | 1881 | 0 | Pod listo a los 30,0 s | Racha < 1 s y ≤ 0,1 % |
| Borrar su único pod | 1570 | 344, todos 503 | Pod listo a los 18,3 s; último fallo a los 20,8 s | Solo 503, y el último a los ≤ 90 s |
| Reiniciar la RDS | 1134 | 417, todos 503 | Aceptó conexiones a los 25,3 s; último fallo, 8,9 s después | Solo 503, y todo normal a los ≤ 40 s de aceptar conexiones |

- **Respuesta más lenta durante el reinicio de la RDS, por Kong:** 2,8 s al pagar y 2,3 s en las lecturas (límite, 10 s), y 1,4 s en los cambios (15 s).
- **`auth-tenant-service` sin pasar por Kong:** 2,3 s al leer la tienda y 2,3 s al cambiar el plan (8,2 y 13,2 s).
- **Ningún pod se reinició** con la caída de la base.
- **Consistencia:** 194, 159 y 101 pedidos creados en cada paso. Pedidos, stock y dinero coinciden con la foto anterior, y la comprobación detectó los tres errores puestos a propósito en una copia.

### Aislamiento de los esquemas (REQ-11)

- **11 esquemas,** comprobados por `up.sh` a las 04:14 y otra vez en la ejecución de las 06:02.
- **Permisos, a las 06:08:** se consultó `has_schema_privilege` de los 12 roles sobre los 11 esquemas. Cada uno de los 11 roles de servicio solo puede usar el suyo y crear en él. `svc_backup`, el de las copias, tiene acceso a todos y no crea en ninguno.
- **Alcance:** se comprobó por permisos. No se entró con el rol de un servicio a leer las tablas de otro, ni se revisaron los permisos tabla por tabla.

### Terraform y segunda ejecución de `up.sh`

- **Pila efímera:** Terraform no encontró cambios a las 04:12 ni a las 06:02.
- **Pila persistente:** su único plan fue el de `bootstrap.sh`, con 2 altas y 6 bajas. **No se repitió después,** así que no se demuestra que no haya diferencias en DynamoDB, Cognito, ECR o S3 (REQ-12).
- **`up.sh --apps` otra vez:** los 31 Secrets quedaron iguales y el smoke, completo.
- **Límite de Kong en el smoke:** 28 y 12 respuestas 429 en las dos ráfagas de 150.

### Kong como en PROD (`gateway-balancer.sh`)

- Un pod de Kong en cada zona y dos destinos sanos en el NLB.
- `load_balancing.cross_zone.enabled = true`.

| Paso, por el NLB | Solicitudes | Errores | Réplicas listas |
|---|---|---|---|
| Línea base | 423 | 0 | — |
| Borrar un pod de Kong | 2549 | 0 | 35,0 s |

525 pedidos aceptados, 0 perdidos y 0 duplicados.

### Parada de los nodos

| Hora | Hecho |
|---|---|
| 03:37:42 | La preparación termina y ya se puede pulsar End Lab |
| 03:41 | Laboratorio iniciado de nuevo |
| 03:53:54 | Se crean las tres instancias |
| 03:55:03 a 03:55:05 | El rol `vocareum`, del laboratorio, llama a `StopInstances` una vez por instancia, según CloudTrail |
| 03:55:57 a 03:59:57 | Auto Scaling las retira y lanza las sustitutas |
| 04:00:32 | La última sustituta está `Ready` |
| 04:10:55 | `up.sh` agota su espera y falla |

- **Motivo que dio AWS:** `Client.UserInitiatedShutdown`. Solo dice que alguien llamó a la API. No fueron los scripts ni Auto Scaling.
- **Hipótesis principal, sin demostrar:** el cierre del laboratorio anterior siguió en segundo plano y paró los nodos del nuevo. El desarrollador pulsó End Lab y, en cuanto el laboratorio se puso en rojo, Start Lab.
  - **A favor:** las horas encajan, es un rol del laboratorio, les quitó la protección contra parada, y fueron las únicas paradas desde el 2026-12-24. Tampoco volvió a parar nodos hasta las 04:12, la última consulta.
  - **En contra:** las instancias no existían al pulsar End Lab, así que el cierre tendría que haberlas buscado después. Una rutina del arranque nuevo dejaría los mismos datos, y no hay otro reinicio rápido con el que comparar.
- **Tampoco está demostrado** que `kubectl wait` se quedara con la lista inicial de nodos: encaja con los datos, pero no se reprodujo.
- **Puede repetirse, también en PROD.** Desde BM-68, `up.sh` no espera a un nodo reemplazado y guarda los datos de la parada. Además, se deja un margen entre End Lab y Start Lab ([orden del ciclo](../testing-strategy.md#orden-en-un-ciclo)).

### Cierre (`down.sh`)

`down.sh` terminó en 8 min 57 s, con código de salida 0 y 29 recursos destruidos: limpieza de Kubernetes 1 min 6 s, `terraform destroy` 7 min 24 s y comprobación de huérfanos 17 s.

| Comprobación | Resultado |
|---|---|
| Clúster EKS | none |
| Instancias EC2 del clúster | none |
| Instancia RDS | none |
| NAT Gateways | none |
| Elastic IPs | none |
| Volúmenes EBS (CSI) | none |
| Volúmenes EBS (clúster) | none |
| VPC | none |
| Balanceadores en la VPC | none |
| Interfaces de red en la VPC | none |

Se repitió con consultas directas a AWS en `us-east-1` y `us-west-2`, con el mismo resultado. El costo usa la tarifa de QA, que no incluye los pocos minutos del NLB.

### Qué quedó sin medir

- **Registrar, suspender y reactivar tiendas durante el corte de la RDS:** lo cubre `RequestTimeLimitsIT`, no este ciclo.
- **Una RDS congelada:** solo se probó el reinicio. El caso congelado está probado en local (BM-66).
- **El WebSocket de seguimiento en ZAP:** no está en su OpenAPI.
- **`terraform plan` de la pila persistente, sin cambios (REQ-12).**
- **La consulta de stock a 50 lecturas/s en una t3.medium** ([ADR-017](../adr/ADR-017-flujo-de-compra.md)).
- **Lo propio de PROD:** 6 nodos, dos réplicas, drenado de un nodo y HPA a 60 escrituras/s. La lista está en [pendientes](../planning/sprint-4.md#pendiente-antes-del-ciclo-de-prod-de-h4).

## Convención de nombres de los videos

```text
EV-<hito>-<nn>_<req-principal>_<slug>_<AAAA-MM-DD>.mp4
```

Ejemplo: `EV-H3-01_REQ-15_asignacion-concurrente_2026-12-03.mp4`.

- Duración de 3 a 6 minutos; un objetivo por video.
- Guion: (1) objetivo y `[REQ-XX]` cubiertos; (2) estado inicial (`docker compose ps` o `kubectl get nodes,pods -A`); (3) ejecución del flujo; (4) evidencia medible (métrica, log, tabla o respuesta HTTP); (5) cierre: en QA y PROD, `down.sh` terminado y verificación de cero recursos.
- Almacenamiento fuera del repositorio (YouTube no listado o Google Drive institucional); en el repositorio solo se registra el enlace en esta tabla.

## Checklist de cierre de cada ciclo QA o PROD

- [ ] `scripts/academy/down.sh` completado sin recursos huérfanos (EKS, NLB, EBS, NAT, ENI).
- [ ] Saldo del Learner Lab anotado en esta tabla y en la Sección 4.2 de `docs/PROGRESS.md`.
- [ ] Video publicado y enlazado; `docs/PROGRESS.md` actualizado con los `[REQ-XX]` evidenciados.
