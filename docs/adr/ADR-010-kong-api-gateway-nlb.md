# ADR-010 — Kong como API Gateway en EKS detrás de 1 NLB

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (rutas por método HTTP el 2026-12-10, BM-34; alta disponibilidad en PROD el 2026-12-11, BM-35; cabeceras de respuesta el 2026-12-25, BM-40; rutas públicas el 2026-12-26, BM-46; ruta del recorrido el 2026-12-26, BM-47; web y configuración pública el 2026-12-26, BM-41; límite propio de la web y Kong local el 2026-12-26, BM-48; latencia medida y Swagger UI el 2026-12-27, BM-49; cabeceras de seguridad de la API el 2026-12-27, BM-50; cierre de un pod detrás del NLB medido en QA el 2026-12-28, BM-50, y en PROD el 2026-12-28, BM-51; límite de conexión con los servicios el 2026-12-28, BM-54)
- **Requerimientos relacionados:** REQ-05, REQ-14, REQ-18

## Contexto

Los clientes web, móviles y de escritorio consumen REST, GraphQL y WebSockets. Se necesita un punto único de entrada que valide JWT RS256, aplique RBAC por claims (`role`, `tenant_id`, `scope`), limite la tasa de solicitudes y propague un identificador de correlación (§8.5). En AWS Academy no se puede instalar el AWS Load Balancer Controller (requiere IRSA) y no hay bastion EC2 con IAM Identity Center (§13.3, ADR-013).

## Decisión

> **Alcance (2026-12-28):** `bff-graphql` no se construye. GraphQL lo ofrece `reporting-service`, publicado por Kong ([ADR-016](ADR-016-recorte-13-servicios.md)).

- **Kong Gateway DB-less** instalado con el chart oficial `kong/kong` y los valores `infra/helm/values/academy/kong.yaml`, con el Ingress Controller habilitado.
- Plugins: `jwt`, `rate-limiting` con política local, CORS y correlation-id (este último pendiente; hoy cada servicio genera o propaga `X-Correlation-Id`, BM-31). Enruta REST, GraphQL (`bff-graphql`) y WebSockets.
  > Emisor de los tokens y validación con clave pública fija en Kong OSS: ver [ADR-014](ADR-014-identidad-amazon-cognito.md) (Propuesta).
- **Implementación (BM-32):** primera ruta `/api/v1/orders` (Ingress del chart `bm-service` en `order-command-service`, `strip-path: false`). Cada ruta protegida usa cinco plugins (el quinto, `bm-security-headers`, desde BM-50), definidos en un solo lugar (`infra/kong/gateway-plugins.mjs`, que `up.sh` aplica en la fase 7 y que reutiliza la prueba local `scripts/academy/test-kong-gateway.mjs` con `kong:3.9.5`):

  | Plugin | Configuración |
  |---|---|
  | `bm-jwt` (`jwt`) | RS256 con la clave pública fija del access token de Cognito; `key_claim_name: iss`, verifica `exp`; el token solo se acepta en `Authorization` (nunca en query ni cookie) |
  | `bm-claims` (`post-function`) | Lua de `infra/kong/claims-to-headers.lua`: 401 si `token_use` no es `access` o el `client_id` no es `bm-api` ni `bm-admin`; borra las cabeceras de identidad que envía el cliente y fija `X-Tenant-Id`, `X-User-Id`, `X-User-Groups` y `X-User-Scope` desde las claims |
  | `bm-rate-limit` (`rate-limiting`) | `second: 100`, `policy: local`, `limit_by: ip`. La ruta `/` de la web usa `bm-rate-limit-web`, con `second: 1000` (BM-48) |
  | `bm-security-headers` (`response-transformer`) | `X-Content-Type-Options` y `Cross-Origin-Resource-Policy` en toda respuesta de la API; ver «Cabeceras de respuesta» |
  | `<release>-cors` (`cors`) | Orígenes desde los values del servicio (`ingress.cors.origins`) |

  El sandbox de Lua de Kong necesita `untrusted_lua_sandbox_requires: cjson.safe` (en `kong.yaml`) para decodificar el payload del JWT. El plugin `jwt` (prioridad 1450) corre antes que `rate-limiting` (910): una petición sin token recibe 401 y no consume cupo.
- **Rutas por método HTTP (BM-34):** `/api/v1/orders` lo comparten dos servicios de CQRS (ADR-003). El chart `bm-service` admite `ingress.methods`, que se traduce en la anotación `konghq.com/methods` del Ingress.

  | Ingress | Path | Métodos | Servicio |
  |---|---|---|---|
  | `order-query-service` | `/api/v1/orders` (Prefix) | `GET` | lado de lectura |
  | `order-command-service` | `/api/v1/orders` (Prefix) | todos (sin anotación) | comandos (`POST`) |

  - **Por qué funciona:** el router de Kong evalúa primero la ruta con más condiciones. Las dos rutas tienen el mismo path, pero la de lectura suma el método, así que un `GET` va a `order-query-service` y el resto (`POST`, y el `OPTIONS` del *preflight* CORS) a `order-command-service`.
  - **Mínimo cambio:** la ruta de comandos no se tocó. Si un `GET` llegara a ella, `order-command-service` respondería 404 o 405 (no tiene endpoints `GET`), nunca datos.
  - **Plugins:** los dos Ingress llevan los mismos `bm-jwt`, `bm-claims`, `bm-rate-limit`, `bm-security-headers` y CORS, así que la identidad y el límite son iguales en lectura y escritura. Como cada ruta tiene su propia instancia de `rate-limiting` con política `local`, el límite de 100 solicitudes por segundo se cuenta por separado en cada una.
  - **Verificación local:** `scripts/academy/test-kong-gateway.mjs` declara las dos rutas con dos servidores *echo*. Comprueba que `GET /api/v1/orders/{id}` y `GET /api/v1/orders?…` llegan a query con las cabeceras de identidad, que `POST` llega a command, que un GET sin token recibe 401 y que el *preflight* de GET y POST pasa.
- **Límite de 100 solicitudes por segundo por IP:** la prueba de carga de REQ-08 genera ≈ 50 RPS desde una sola máquina, así que el límite la deja pasar con un margen del doble, y una ráfaga de 300 solicitudes en paralelo (`infra/k6/smoke.js`) lo supera con claridad. Con política `local`, cada réplica de Kong cuenta por separado.
- **IP real del cliente:** con `externalTrafficPolicy: Cluster` (valor por defecto), el NLB en modo instancia entrega el tráfico a cualquier nodo y kube-proxy aplica SNAT, así que Kong vería la IP de un nodo y el límite por IP sería, en la práctica, global. En PROD `kong.yaml` fija `proxy.externalTrafficPolicy: Local`: el NLB solo envía a los nodos con un pod de Kong (health check del NodePort) y se conserva la IP de origen. En QA el Service es `ClusterIP` y `deploy-platform.sh` vacía ese valor (`--set proxy.externalTrafficPolicy=`), porque un Service `ClusterIP` no lo admite; con `port-forward` todo el tráfico llega desde `127.0.0.1`.
- **Cabeceras de respuesta (BM-40, BM-50):** `kong.yaml` fija `env.headers: "latency_tokens, X-Kong-Request-Id"` (variable `KONG_HEADERS`), que es el valor por defecto de Kong sin `server_tokens`.

  | Cabecera | Decisión | Motivo |
  |---|---|---|
  | `Server`, `Via` (`server_tokens`) | Se quitan | Muestran la versión de Kong (`kong/3.9.5`), único Low de OWASP ZAP (regla 10036) en H2. Facilitan buscar vulnerabilidades de esa versión y ningún cliente las usa |
  | `X-Kong-Proxy-Latency`, `X-Kong-Upstream-Latency`, `X-Kong-Response-Latency` (`latency_tokens`) | Se conservan | Separan el tiempo de Kong del tiempo del servicio; con ellas se mide la latencia que añade el gateway (REQ-14, BM-49). No revelan la versión |
  | `X-Kong-Request-Id` | Se conserva | Relaciona una respuesta con los logs de Kong |
  | `X-Content-Type-Options: nosniff` (BM-50) | Se añade en la API | El navegador no adivina el tipo de una respuesta (regla 10021 de ZAP) |
  | `Cross-Origin-Resource-Policy: same-origin` (BM-50) | Se añade en la API | Otro sitio no puede incrustar una respuesta, por ejemplo con `<img>` o `<script>` (regla 90004 de ZAP) |

  - **`bm-security-headers` (BM-50):** pone las dos últimas en todas las rutas de la API, protegidas y públicas, y también en lo que responde Kong (401, 429 y *preflight*). La ruta `/` no lo lleva: nginx pone las cabeceras de la web.
    - **Nunca salen duplicadas:** `replace` actúa si el servicio ya envió la cabecera y `add` si no, los dos con el mismo valor. `remove` con `add` la perdería, porque el plugin decide `add` con las cabeceras de antes del borrado.
    - **Un servicio nuevo no puede olvidarlo:** el esquema del chart lo exige en toda ruta, salvo en un Ingress público cuyo único path sea `/`. Es el mecanismo de `bm-strip-identity`, y los plugins de cada ruta siguen a la vista en sus values. Si la plantilla lo añadiera sola, no se vería ahí, y la excepción de `/` estaría en dos sitios. Como el CI no ejecuta Helm, `declarative-config.test.mjs` hace la misma comprobación en cada PR.
    - **No afecta al CORS ni al WebSocket:** CORP solo bloquea peticiones `no-cors`. Una prueba en Chromium lee `/api/v1/config` y `/api/v1/orders` desde los orígenes de desarrollo, y comprueba que sin CORS no recibe nada.

  - **Verificación:** `scripts/academy/test-kong-gateway.mjs` lee el valor de `kong.yaml` y exige que `Server` y `Via` estén ausentes en respuestas reenviadas (GET y POST), 401, 404 sin ruta, 429 y *preflight*, y que se conserven las cabeceras de latencia. En las de la API exige además las dos de seguridad, una sola vez, aunque el servicio ya las envíe; en la web, que nada cambie. `infra/k6/smoke.js` lo repite contra el clúster en una respuesta reenviada y en un 401.
- **Latencia que añade Kong (BM-49, REQ-14):** `infra/k6/prod-load.js` toma `X-Kong-Proxy-Latency` de cada respuesta de la carga e informa p50, p95, p99 y máximo. Falla si el p95 llega a 10 ms. En QA, al 20 % de la carga y en tres ejecuciones, el p95 fue de 1 a 2 ms (BM-50). En PROD, por el NLB y con 47,80 solicitudes/s, fue de 1 ms, con un p99 de 2 ms y un máximo de 7 ms (BM-51).
  - **Qué mide,** según la [configuración de referencia de Kong 3.9](https://github.com/Kong/kong/blob/3.9.1/kong.conf.default) y el código de la imagen 3.9.5: los milisegundos entre que Kong empieza a procesar la petición y termina de elegir el destino. Incluye el router, todos los plugins de la fase de acceso (JWT, claims, límite y CORS) y los intentos fallidos si Kong reintenta.
  - **Qué no mide:** la conexión con el servicio, la fase de respuesta (cabeceras, cuerpo y log), ni la red entre el cliente, el NLB y Kong. Es un número entero, así que un valor de 0 significa menos de 1 ms.
  - **Las respuestas que genera Kong** (401, 429, 503) no la llevan: usan `X-Kong-Response-Latency`. Se cuentan aparte y nunca suman un 0. Si falta en una respuesta 2xx, o no hay ninguna muestra, la prueba falla.
- **Rutas públicas (BM-46):** el chart `bm-service` admite `ingress.public`, que crea un segundo Ingress, `<release>-public`, para rutas sin access token. En ellas el servicio autoriza cada petición por su cuenta. La primera es `GET /ws/v1/tracking`, con el ticket de [ADR-006](ADR-006-mqtt-mosquitto-websockets.md#seguimiento-en-vivo-bm-46); BM-41 reutilizará el mecanismo.

  | Ingress | Path | Métodos | Plugins |
  |---|---|---|---|
  | `tracking-service` | `/api/v1/tracking` (Prefix) | `GET` (BM-47), `POST`, `OPTIONS` | `bm-jwt`, `bm-claims`, `bm-rate-limit`, `bm-security-headers` y CORS |
  | `tracking-service-public` | `/ws/v1/tracking` (Exact) | `GET` | `bm-strip-identity`, `bm-rate-limit`, `bm-security-headers` |

  - **`OPTIONS` en la ruta protegida:** ninguna otra ruta cubre `/api/v1/tracking`, así que sin ese método Kong responde 404 al *preflight* CORS y el navegador no pide el ticket. Un `OPTIONS` sin token que no sea un *preflight* recibe 401.
  - **`bm-strip-identity`** (`request-transformer`) borra `X-Tenant-Id`, `X-User-Id`, `X-User-Groups` y `X-User-Scope`. En una ruta protegida las reemplaza `bm-claims`; aquí, sin este plugin, llegarían las que invente el cliente.
  - **El esquema del chart lo exige:** una ruta pública sin `bm-strip-identity`, o con `bm-jwt` o `bm-claims`, no renderiza.
  - `bm-rate-limit` cuenta las aperturas, no los mensajes de una conexión abierta.
  - **Verificación local:** `test-kong-gateway.mjs` hace un *upgrade* real por Kong con cabeceras de identidad falsas, que no llegan al servicio; un 401 al pedir el ticket sin token; y el cierre por inactividad con y sin ping.
- **Ruta del recorrido (BM-47):** `GET /api/v1/tracking/orders/{orderId}/track`, en `tracking-service`. El plan del sprint decía `GET /api/v1/orders/{id}/track`, pero `GET /api/v1/orders` (Prefix) es de `order-query-service`. Separarla pedía una ruta con expresión regular sobre el path de otro servicio, y un error en ella desviaría lecturas de pedidos. Con el prefijo propio basta añadir `GET` a los métodos.
  - `test-kong-gateway.mjs` comprueba el recorrido con token e identidad, el 401 sin token, el *preflight* y que `GET /api/v1/orders/{id}` sigue llegando a `order-query-service`.
- **Web y configuración pública (BM-41):** dos rutas públicas más.

  | Ingress | Path | Métodos | Plugins |
  |---|---|---|---|
  | `auth-tenant-service-public` | `/api/v1/config` (Exact) | `GET`, `OPTIONS` | `bm-strip-identity`, `bm-rate-limit`, `bm-security-headers` y CORS |
  | `web-public` | `/` (Prefix) | todos (sin anotación) | `bm-strip-identity`, `bm-rate-limit-web` (BM-48) |

  - **`/` no lleva métodos.** Kong prefiere la ruta con más condiciones antes que la más larga. Con `methods: [GET]`, `/` se quedaría con `GET /api/v1/tenants/{id}`, cuya ruta no declara métodos. `test-kong-gateway.mjs` falla si alguien los agrega.
  - **Router explícito:** `kong.yaml` fija `env.router_flavor: "traditional"`, que el clúster ya usaba por ser el valor por defecto del chart. La prueba local y el Kong de Compose lo leen de ahí; antes, la prueba corría con el valor por defecto de la imagen (`traditional_compatible`). Ninguna de sus 51 comprobaciones cambió de resultado.
  - **`Idempotency-Key` (BM-58):** el CORS de las rutas con token la permite, porque `POST /api/v1/orders` la exige. El CORS público no.
  - **CORS público:** `ingress.public.cors` es opcional y solo permite `GET`, sin `Authorization`. Lo usa `/api/v1/config` para los servidores de desarrollo. La web no necesita CORS, porque comparte dirección con la API.
  - **Lo que ninguna ruta toma llega a la web,** así que Kong ya no responde su propio 404. nginx devuelve 404 en JSON para `/api/*` y `/ws/*`, nunca una página.
  - **Una sola tabla de rutas fuera del clúster:** `infra/kong/declarative-config.mjs`, que usan la prueba local y el Kong de Compose. Una prueba unitaria la compara con los values de Helm y falla si difieren.
- **Swagger UI sin ruta nueva (BM-49, REQ-21):** `/docs/api` es una página estática de la imagen de la web, así que la sirve la ruta `/` que ya existía, con su límite de 1000 solicitudes por segundo. Muestra los `openapi.yaml` de los cuatro servicios.
  - **CSP sin excepciones.** Swagger UI 5.36.0 no necesita `unsafe-eval`. Solo chocaba el `<style>` de su logo, y la página lo quita.
  - **Es pública, también en PROD.** El repositorio ya publica esos contratos, y "Try it out" sigue pasando por `bm-jwt`: sin token, 401.
  - **No muestra las cabeceras de identidad:** los servicios las declaran obligatorias, pero las escribe `bm-claims`.
- **Límite propio de la web (BM-48):** la ruta `/` usa `bm-rate-limit-web`, 1000 solicitudes por segundo por IP. El resto de rutas, incluidas `/api/v1/config` y el WebSocket, sigue en 100.
  - **Por qué:** con el límite de la API, una prueba de la web falló en `qa`. En un segundo llegaron 118 solicitudes a `/`, y 17 archivos estáticos recibieron 429. Sin sus scripts, la página se queda en la pantalla de arranque hasta que se recarga.
  - **Valor:** con la caché vacía, una página hace entre 16 y 21 solicitudes. 25 personas detrás de una misma IP que la abren en el mismo segundo necesitan 525; 1000 deja casi el doble, el mismo criterio que el de la API. Con 100, de 10 cargas simultáneas solo funcionaron 2.
  - **Se cuenta en cada pod de Kong** (política `local`). En PROD, con dos réplicas, el total real de una IP puede llegar a unas 2000 solicitudes por segundo en la web, y a 200 en cada ruta de la API.
  - **Verificación:** `test-kong-gateway.mjs` lee el límite de cada ruta en la cabecera `RateLimit-Limit`, comprueba que 525 solicitudes juntas pasan y envía más hasta recibir el 429, en la web y en la API. `infra/k6/smoke.js` lee la cabecera de `/login` en el clúster.
- **Kong de Docker Compose (BM-48):** dos ajustes que solo existen en local. En el clúster, Kong Ingress Controller mantiene las direcciones y la configuración; su prueba, con pods borrados y versiones nuevas, es `scripts/academy/pod-recovery.sh` (BM-49, ADR-013).
  - **Direcciones:** Docker entrega cada dirección con un TTL de 600 s y Kong la usa hasta 3600 s más mientras pregunta otra vez, así que una dirección vieja podía llevar a otro contenedor. `dns_valid_ttl=2` la renueva cada 2 s, `dns_stale_ttl=0` impide usar una vencida y `dns_not_found_ttl=1` olvida pronto un nombre que no existía mientras se recreaba su contenedor. Solo con `dns_valid_ttl=2`, la primera petición iba al contenedor equivocado y, si el servicio faltaba unos segundos, seguían 30 s de errores.
  - **Configuración:** `deploy/compose/kong/start.sh` recarga Kong cuando cambia el contenido de `kong.json` o `kong.env`, que cada `up` vuelve a escribir. Primero la valida; si no sirve, Kong sigue con la anterior y lo dice en el log.
- **NetworkPolicy de entrada (BM-32):** `infra/k8s/academy/netpol-bm-apps-ingress.yaml` solo admite tráfico hacia `bm-apps` desde los namespaces `bm-edge` (Kong), `bm-apps` y `bm-observability` (Prometheus), de modo que Kong no se puede saltar desde otro namespace.
- **PROD:** el Service `proxy` es `type: LoadBalancer` con las anotaciones `service.beta.kubernetes.io/aws-load-balancer-type: nlb` y `aws-load-balancer-scheme: internet-facing`; el controlador de servicios integrado de Kubernetes crea **un único NLB**, el único recurso público del clúster.
- **Alta disponibilidad en PROD (BM-35, REQ-18):** `deploy-platform.sh --profile full` agrega `infra/helm/values/academy/kong-full.yaml` sobre `kong.yaml`:
  - `replicaCount: 2`, con `topologySpreadConstraints` por `topology.kubernetes.io/zone` (`maxSkew: 1`, `DoNotSchedule`): siempre hay un pod de Kong en cada AZ.
  - `matchLabelKeys: [pod-template-hash]` en el reparto (BM-50), como en los servicios ([ADR-013](ADR-013-perfil-aws-academy.md)): sin él, un despliegue nuevo de Kong también cuenta los pods que va a borrar y puede dejar las dos réplicas en la misma zona.
  - `podDisruptionBudget` con `minAvailable: 1`: drenar un nodo nunca deja el gateway sin réplicas.
  - **Por qué el reparto importa con `externalTrafficPolicy: Local`:** el NLB usa el `healthCheckNodePort` del Service y marca como sanos solo los nodos que tienen un pod de Kong. Con una réplica por zona, el NLB conserva un destino sano en cada AZ, y la caída de un nodo o de una zona no deja al NLB sin destinos.
  - **Verificación en PROD (BM-25):** `aws elbv2 describe-target-health` sobre los target groups del NLB debe mostrar un destino `healthy` en `us-east-1a` y otro en `us-east-1b` (el resto `unhealthy` por diseño).
  - Con política `local`, cada réplica cuenta su propio límite, así que una IP puede llegar a ≈ 200 solicitudes/s si el NLB reparte sus conexiones entre los dos pods. La carga de REQ-08 (≈ 50 RPS) queda por debajo del límite de un solo pod y la ráfaga de `smoke.js` (300 en paralelo) lo supera en cualquier reparto.
  - QA sigue con una réplica, sin PDB y `ClusterIP`. La excepción es el final del ciclo de QA: `gateway-balancer.sh` (BM-50) pone Kong como en PROD, con su NLB, para probar el paso antes de PROD. `down.sh` lo borra unos minutos después.
- **Cierre de un pod de Kong en PROD (BM-49, REQ-18):** `kong-full.yaml` lo ajusta para que nadie se quede sin gateway.

  | Momento | Qué pasa al borrar un pod de Kong |
  |---|---|
  | 0 s | Su nodo empieza a fallar el health check del NLB |
  | 10–20 s | El NLB lo marca como caído: 2 fallos, uno cada 10 s |
  | Hasta ≈ 80 s | Un cliente puede seguir usando la IP de esa zona, porque su registro DNS dura 60 s |

  - **`kong quit --wait=30`** (el chart espera 15 s): el pod sigue atendiendo hasta que el NLB lo descarta. `terminationGracePeriodSeconds: 45` cubre la espera y 10 s de solicitudes en curso.
  - **Balanceo entre zonas activado:** la IP de la zona sin Kong llega a la réplica de la otra. Sin él, esos clientes fallarían hasta renovar el DNS.
  - Los tiempos de la tabla salen de la documentación del NLB y del código del controlador.
  - **Medido en QA (BM-50, `gateway-balancer.sh`),** con Kong y el NLB como en PROD y el resto con 1 réplica: al borrar un pod de Kong hubo 2 errores en 2.556 solicitudes (0,08 %), con una racha de 0,1 s y el último a los 31,4 s. Los dos fueron conexiones cortadas; coinciden con el final de los 30 s de espera, cuando el pod se apaga. La réplica nueva estuvo lista a los 34,1 s.
  - El balanceo entre zonas se leyó en AWS (`true`), con un pod de Kong en cada zona y 2 destinos sanos.
  - **Medido en PROD (BM-51, `pod-recovery.sh --profile full`):** 1 error en 2.561 solicitudes (0,04 %), otra conexión cortada, a los 31,5 s. La réplica nueva estuvo lista a los 34,3 s.
  - **Drenar un nodo con Kong y otros servicios (BM-51):** 6 errores en 9.001 solicitudes (0,067 %), 5 de ellos al apagarse el pod de Kong. Además, alguna solicitud pasó 20,9 s dentro de Kong.
    - **Causa y arreglo:** en el punto siguiente (BM-54). Medidas de PROD en [`EVIDENCE.md`](../evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28).
- **Límite de conexión con los servicios (BM-54, REQ-18):** Kong espera 300 ms para conectar con un pod, no los 60 s que pone el controlador. Es `ingress.connectTimeoutMs` del chart `bm-service`, que escribe la anotación `konghq.com/connect-timeout` en el Service. Kong fuera del clúster usa el mismo valor, y una prueba unitaria falla si difieren.
  - **Causa, confirmada en kind:** `kong quit --wait=30` solo retrasa el proxy. El controlador de ese pod se apaga al empezar el drenado, y el proxy sigue 30 s con las direcciones de antes. Si el nodo tenía también un pod de `order-command-service`, Kong intenta conectar con una dirección que ya no responde.
    - En la ejecución con registro completo hubo 8 solicitudes cortadas y 8 conexiones sin respuesta hacia la IP del pod borrado, de 23 a 28 s. El otro Kong la quitó en 1,4 s.
    - No viene del cierre de `order-command-service`: terminó en 3 a 12 ms, y las solicitudes se colgaron cuando el pod ya no existía.
  - **Limita la espera, no quita la causa.** El proxy sigue con la lista vieja. Si los 6 intentos de una solicitud van al pod borrado, Kong responde 504 en unos 1,9 s. Pasó en 6 de 35.989 solicitudes, como máximo el 0,044 % de una ejecución.
  - **Por qué 300 ms y no 1000:** el reparto de Kong no evita en el reintento el destino que acaba de fallar. Con 1000 ms, dos fallos seguidos ya suman 2 s; 6 intentos de 300 ms suman 1,8 s.
  - **Un POST no se duplica:** Kong solo reintenta si la conexión no se abrió. Lo comprueba `test-kong-gateway.mjs`, con un destino que no responde y con otro que corta después de leer la solicitud.
  - **Medido en kind (2026-12-28),** con `prod-load.sh --target kind --profile full --duration 3m` y el drenado de un nodo con Kong y `order-command-service`:

    | Ejecución | Errores | Solicitud más lenta | Máximo dentro de Kong | p95 HTTP | p99 HTTP | p99 HTTP sin las reintentadas ni las fallidas |
    |---|---|---|---|---|---|---|
    | Antes 1 | 7 de 8.970 (0,078 %) | 29,4 s | sin medir | 13,2 ms | 1.171 ms | 1.105 ms |
    | Antes 2 | 7 de 8.987 (0,078 %) | 29,7 s | sin medir | 10,1 ms | 113 ms | 45 ms |
    | Antes 3 | 6 de 8.990 (0,067 %) | 29,8 s | sin medir | 9,6 ms | 17 ms | 16 ms |
    | Antes 4 | 8 de 8.988 (0,089 %) | 29,6 s | sin medir | 9,3 ms | 13 ms | 13 ms |
    | Después 1 | 1 de 8.999 (0,011 %) | 2,0 s | 1,89 s | 10,8 ms | 127 ms | 19 ms |
    | Después 2 | 4 de 8.992 (0,044 %) | 2,0 s | 1,89 s | 10,5 ms | 634 ms | 86 ms |
    | Después 3 | 0 de 8.998 | 1,8 s | 0,90 s | 10,4 ms | 25 ms | 15 ms |
    | Después 4 (repetición) | 1 de 9.000 (0,011 %) | 2,0 s | 1,89 s | 10,6 ms | 319 ms | 17 ms |

    - Ningún pedido perdido ni duplicado, y ningún 429, en las 8. Antes, los errores eran conexiones cortadas al apagarse Kong; después, los 504.
    - "Sin medir": una solicitud cortada no trae la cabecera de latencia de Kong. Las respuestas que sí llegaron no pasaron de 27 ms dentro de Kong.
    - **Máximo dentro de Kong:** en un 504 es la duración completa, porque la cabecera no cuenta el último intento (marca 1,50 s). Se descartan 8 lecturas de la cabecera mayores que la propia solicitud, 2 antes y 6 después; la más alta marcó 1,92 s en una solicitud de 0,63 s. Kong usa el reloj de la máquina de Docker, que da saltos de hasta 1,3 s.
    - Las de 2,0 s de "Después 1" y "Después 4" esperaron al servicio, con 1 ms o menos en Kong.
    - **Registro:** a "Antes 1", "Antes 2" y "Antes 3" les falta parte. La causa se apoya en "Antes 4", que lo tiene completo. Una quinta se descartó: el equipo se quedó sin memoria y se cortó a medias.
  - **Costo:** en los 45 s que siguen al inicio del drenado, el p99 HTTP es de 633 a 635 ms en las cuatro ejecuciones de después. En la ejecución entera queda entre 25 y 634 ms.
    - **Causa medida:** son las solicitudes reintentadas. Sin ellas, el p99 de cada ejecución baja a entre 15 y 86 ms.
    - No se puede decir cuánto sube respecto a antes: sin el arreglo ya variaba entre 13 y 1.171 ms, casi siempre por lentitud del servicio.
  - **¿Son pocos 300 ms?** En kind, no: los 402 avisos de tiempo agotado al conectar fueron hacia el pod borrado y ninguno hacia uno vivo. En `pod-recovery.sh` no hubo ninguno, tampoco en los rollouts con pods de Java recién creados.
  - **Excepción aceptada:** la regla admite el código 2 de `prod-load.sh` solo si la causa es un pod del nodo drenado, y **no se cumplió al pie de la letra**. Hubo un motivo válido, el pod de `fleet-dispatch-engine` de ese nodo, y dos falsos: un reinicio que no ocurrió y las asignaciones de más que resultan de él. Salieron también antes del arreglo. Se aceptó porque afecta a la medida de asignación, no a Kong ni a los pedidos. El verificador, su tolerancia y la regla no cambian; el hallazgo está en [`PROGRESS.md`](../PROGRESS.md#log-de-arquitectura).
  - **Pendiente en AWS,** en el siguiente ciclo con drenado. Los 300 ms solo se midieron en kind:
    - máximo dentro de Kong, que aquí quedó cerca del límite de 2 s;
    - número de 504;
    - avisos de tiempo agotado hacia pods vivos.
  - **Sin explicación:** los 20,9 s de BM-51. En kind las solicitudes se colgaron hasta cortarse; ninguna respondió después de unos 20 s.
- **QA:** sin balanceador; el gateway se prueba con `kubectl port-forward`.
- RDS, Redis y brokers no se exponen; el acceso administrativo a datos se hace por `kubectl port-forward`.
- `down.sh` elimina primero el Service LoadBalancer y espera el borrado del NLB antes de `terraform destroy`.

## Alternativas consideradas

- **AWS Load Balancer Controller:** descartado. Necesita un rol IRSA y un proveedor OIDC, que no se pueden crear con LabRole.
- **Cloudflare WAF y rate limiting en el borde como componente obligatorio:** descartado. Requiere un dominio propio; solo se activa de forma opcional con el plan gratuito. JWT y rate limiting en Kong cubren REQ-05 y REQ-14.
- **Kong con base de datos (`kong_db`) y `rate-limiting-advanced` sobre Redis:** descartado. La configuración declarativa DB-less evita un esquema adicional en la RDS y simplifica el ciclo efímero.
- **Bastion EC2 por SSM para acceso administrativo:** descartado; se reemplaza por `kubectl port-forward` con la identidad de la sesión del laboratorio.
- **Prefijo distinto para las lecturas (`/api/v1/order-views`):** descartado. Rompe la forma REST del recurso (`GET /orders/{id}`) y filtraría la separación CQRS, un detalle interno, en el contrato público.
- **Enrutar lecturas y comandos por un BFF:** descartado por ahora. `bff-graphql` aún no existe, y la API REST debe funcionar sin él.
- **`KONG_HEADERS=off`:** descartado. También oculta la versión, pero elimina las cabeceras de latencia y `X-Kong-Request-Id`.
- **Retrasar el cierre del controlador de Kong (BM-54):** descartado, no se puede con las versiones actuales. `CONTROLLER_TERM_DELAY` cancela la sincronización antes de esperar, y el chart de Kong solo admite `lifecycle` en el proxy, no un `preStop` en el controlador.
- **`ingress.kubernetes.io/service-upstream: "true"` (BM-54):** queda como alternativa si en AWS los 504 pasan del 0,1 %. Kong enviaría a la IP del Service en lugar de a la de cada pod, así que no dependería de su lista. **No está probada.**
- **Un balanceador por servicio:** descartado por costo (cada NLB suma ≈ USD 0,023/h) y por ampliar la superficie expuesta.

## Consecuencias

**Positivas**

- Superficie pública mínima: un solo NLB delante de Kong en PROD y ninguna exposición en QA.
- Políticas transversales (401 sin token, 403 con rol incorrecto, 429 al exceder el límite) centralizadas y verificables.
- Configuración declarativa versionada en el monorepo.

**Negativas**

- No se demuestra un WAF perimetral gestionado.
- El rate limiting con política local cuenta por réplica de Kong, no de forma global.
- Con `externalTrafficPolicy: Local` el NLB solo envía a los nodos que tienen un pod de Kong. En PROD hay 2 réplicas repartidas entre las dos AZ (BM-35), pero el tráfico se concentra en esos dos nodos y no en los 3–4 del node group.
- La clave pública de Cognito se copia a Kong en cada `up.sh`; si Cognito rota la clave, hay que volver a ejecutar la fase 7 (ADR-014).
- Al drenar un nodo que tiene Kong y un servicio, algunas solicitudes esperan uno o varios intentos de 300 ms, y unas pocas reciben un 504 (BM-54).
- Kong añade un salto de red; su latencia p95 debe mantenerse < 10 ms (REQ-14).
