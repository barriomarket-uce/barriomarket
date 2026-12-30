# ADR-015 — Apps cliente que crecen con el backend, configuración en ejecución y dominio

- **Estado:** Aceptada (2026-12-24). Los puntos sin decidir están en "Queda abierto".
- **Fecha:** 2026-12-24
- **Requerimientos relacionados:** REQ-03, REQ-05, REQ-14, REQ-15

## Contexto

- REQ-03 pide apps web, móviles y de escritorio. Estaban previstas para H5, pero la presentación final necesita que BarrioMarket funcione como una aplicación real.
- QA y PROD son efímeros (ADR-013): la dirección del NLB cambia en cada ciclo, así que ninguna app puede llevar la URL fija en el código.
- Existe una propuesta de diseño con 79 pantallas y 5 diálogos (`docs/ux/`). No es la versión final. Comparada con el código de `qa` (`2ed2bb6`), 6 piezas están cubiertas, 59 incompletas y 19 en conflicto.
- 12 de los 16 microservicios todavía no existen, entre ellos catálogo, pagos y el BFF.

## Decisión

> **Alcance (2026-12-28):** son 13 servicios y `bff-graphql` no se construye: las apps siguen con REST por Kong ([ADR-016](ADR-016-recorte-13-servicios.md)). El pago y el catálogo reales siguen [ADR-017](ADR-017-flujo-de-compra.md).

**1. Las apps crecen con el backend**

- El diseño es una propuesta viva: se adapta, se agrega y se modifica en cada hito.
- Una pantalla entra cuando existe el servicio que la alimenta. Lo simulado se indica en la propia app. No se dejan botones sin función.
- Si el diseño y la API chocan, manda el contrato: se decide cuál cambia y se registra en `docs/ux/README.md`.
- Las apps son delgadas: las reglas de negocio viven en los microservicios.
- Cada hito trae sus pantallas, y en el Figma solo se corrigen las que se van a construir.

**2. Orden y tecnología**

- Primero la web del cliente y la del comercio, con lo que ya ofrece H2. Después, la de administrador.
- Next.js para la web y Flutter para las apps móviles. El escritorio del comercio (Electron) llega cuando se necesite la impresora.
- Los colores, la tipografía y los espaciados salen de `docs/ux/propuesta/tokens.json`.

**3. Conexión con el backend**

- La URL del backend es configurable. Las builds de desarrollo tienen una pantalla "Servidor" para cambiarla.
- `GET /api/v1/config` es público y entrega la configuración de Cognito, que las apps leen al iniciar.
- La web se sirve desde el clúster por Kong, en la misma dirección que la API. Así no depende de CORS ni necesita conocer el NLB.
- Las apps consumen REST por Kong. `bff-graphql` se incorpora cuando haya varios servicios que combinar.

**4. Identidad (ADR-014)**

- La app habla directo con Cognito. `auth-tenant-service` no emite tokens: no existen `/auth/login`, `/auth/register` ni `/token/refresh`.
- El rol se lee de `cognito:groups`, con los nombres `CUSTOMER`, `TENANT_OWNER`, `TENANT_STAFF`, `COURIER` y `GLOBAL_ADMIN`.
- El administrador entra con el managed login de `bm-admin` y TOTP, sin pantalla propia de MFA.

**5. Seguimiento en vivo**

- Un navegador no puede enviar la cabecera `Authorization` al abrir un WebSocket, y Kong solo lee el token de esa cabecera. La conexión se abre con un ticket de un solo uso y corta duración, pedido antes por REST con el token. Esto precisa ADR-006 y ADR-010 solo para abrir el WebSocket: el tráfico sigue entrando por Kong y el ticket se pide por una ruta protegida con el plugin `jwt`, pero la ruta del WebSocket no lleva ese plugin; el ticket lo valida `tracking-service`.

**6. Alcance funcional por ahora**

- El cliente compra en cualquier tienda del catálogo, de una en una (BM-57 y BM-59).
- Usuarios de demostración. Más adelante, el registro abierto será solo para clientes; repartidores y comercios entran por invitación.
- El pago en efectivo aparece como "Próximamente", porque un pedido se acepta solo si ya está pagado.

**7. Builds y dominio**

- Desarrollo: HTTP y URL editable. Producción: solo HTTPS y dominio fijo.
- En enero, el dominio será un CNAME del profesor en Cloudflare hacia un nombre de DNS dinámico, que `up.sh` actualizará en cada ciclo.
- Workflows de build de las apps que adjuntan los artefactos a cada release. El despliegue del backend sigue siendo manual, con `up.sh` y `down.sh`.

## Implementación (BM-41)

- **Una sola app, `apps/web`,** con una zona por rol: `/cliente` (`CUSTOMER`) y `/comercio` (`TENANT_OWNER` y `TENANT_STAFF`). Las dos zonas comparten sesión, cliente HTTP y componentes; una app por actor los duplicaría y sumaría otro pod. La del administrador se decide cuando se construya. `COURIER` y `GLOBAL_ADMIN` ven "Acceso denegado". Esconder una pantalla no es seguridad: cada servicio sigue comprobando el rol.
- **Exportación estática servida por nginx:** no hay Node en el clúster. Medido: 3 MiB de memoria, con un límite de 64 MiB.
- **Login sin HTTPS:** `InitiateAuth` con usuario y contraseña, por `fetch` directo a Cognito, que siempre es HTTPS. No usa `crypto.subtle`, así que funciona en un origen HTTP que no es `localhost`; una prueba de Playwright lo comprueba con `isSecureContext` en `false`. Amplify se descartó: su flujo SRP necesita `crypto.subtle`.
- **Sesión:** el access token vive en memoria y el refresh token en `sessionStorage`, que se borra al cerrar la pestaña. Un ataque XSS podría leerlo; lo mitiga una CSP sin `unsafe-inline`, con el hash de cada script. Una cookie `HttpOnly` pediría un backend propio, que no existe hasta el BFF.
- **Configuración pública:** `GET /api/v1/config`, en `auth-tenant-service`, entrega región, pool, client `bm-api` y endpoint de Cognito. Nada de `bm-admin`, de la cuenta ni de secretos.
- **Servidor:** la web usa la dirección de su propia página. La pantalla "Servidor" solo existe en `next dev`; el build falla si aparece.
- **Riesgo mientras no haya HTTPS:** la contraseña viaja cifrada hasta Cognito, pero la página y el access token hacia Kong van en claro. Solo se usan usuarios de demostración.

## Implementación (BM-42)

- **Direcciones de demostración** dentro de la app: tres, con un aviso visible. El catálogo de demostración que las acompañaba se retiró en BM-59. La app envía solo los SKU; los totales del pedido son los del servidor (BM-58).
- **Consulta periódica del estado:** la app lee `GET /orders/{id}` cada 5 s mientras la pantalla está visible y el pedido sigue abierto; si falla, espera 10, 20 y 30 s. Descarta solo una `orderVersion` menor: ASSIGNED se deriva en la lectura y no la sube, así que con la misma versión vale siempre la última respuesta. El WebSocket queda para el mapa (BM-48).
- **Crear un pedido es idempotente (BM-58):** cada pedido lleva una `Idempotency-Key`, que la app guarda con la solicitud y sobrevive a una recarga. La app envía una sola vez aunque se toque dos veces o se cambie de pantalla, y nunca reintenta sola. Sin respuesta, avisa que no sabe si el pedido llegó y que puede volver a intentar sin duplicarlo. Las reglas están en [ADR-017](ADR-017-flujo-de-compra.md#implementación-bm-58).
- **Sin precarga de rutas:** cada enlace carga su pantalla al usarse. La precarga sumaba una cuarta parte de las solicitudes de una visita, y Kong las limita por IP (1000 por segundo en la web desde BM-48, ADR-010).

## Implementación (BM-48)

- **Mapa con Leaflet 1.9.4 e imágenes de OpenStreetMap.** No pide cuenta, clave ni tarjeta. Leaflet se descarga solo en la página del pedido (45 KB comprimidos); la tienda no lo carga y el build lo comprueba.
- **Límites del proveedor:** `tile.openstreetmap.org` es un servicio comunitario sin garantía y puede retirar el acceso. Exige la atribución visible, la dirección exacta y un `Referer` válido, y prohíbe la descarga anticipada. Alcanza para una demostración; un uso comercial necesita un proveedor con contrato o imágenes propias.
- **Privacidad:** el proveedor ve la IP del usuario y la zona del mapa que consulta, es decir, alrededor de la tienda y del destino. No recibe el pedido, el usuario ni las coordenadas exactas. La página sigue con `Referrer-Policy: no-referrer`; solo las imágenes del mapa envían el origen, sin ruta ni id del pedido.
- **Cómo cambiarlo:** la dirección, la atribución y el `Referer` están en `apps/web/src/map/tiles.ts`, y el origen permitido, en `img-src` de `nginx.conf`. Son dos líneas y una imagen nueva. No es configurable en ejecución: la CSP tendría que cambiar a la vez.
- **Si las imágenes no llegan,** el mapa queda con fondo liso, y la tienda, el destino, la ruta, el repartidor y el texto siguen funcionando.
- **"En vivo" depende de la posición, no del WebSocket.** Tras un corte, o 30 s sin una posición nueva, el aviso "Actualizando…" se mantiene hasta recibir una posición posterior a la última conocida. Cada reconexión pide otro ticket y espera más, hasta 30 s; solo una posición nueva reinicia esa espera. Si el teléfono del repartidor pierde la señal, la pantalla no parpadea y el servidor no recibe reconexiones seguidas.
- **El estado del pedido sigue saliendo de la consulta cada 5 s.** El WebSocket solo da posiciones; su aviso de fin adelanta la siguiente lectura.
- **Con la pestaña oculta se cierra la conexión.** Al volver se pide otro ticket y el tramo que faltó del recorrido.
- **Sin hora de llegada:** nadie la calcula. Se muestra la distancia en línea recta, que no es la de las calles, y la hora de la última posición.

## Implementación (BM-43)

- **El tablero del comercio usa consulta periódica.** Lee los cinco estados que atiende la tienda uno tras otro, en el orden del flujo, cada 5 s. Un pedido que avanza durante la lectura puede salir dos veces y se queda la versión mayor; nunca falta. Cada tienda abierta hace 5 solicitudes cada 5 s, o más si un estado pasa de 100 pedidos.
- **Límites del tablero:**
  - Muestra hasta 500 pedidos por estado. Si hay más, lo avisa: la API entrega primero los más recientes, así que los que faltan son los más antiguos.
  - Un cambio tarda unos 5 s en verse, y 15 s con la pestaña oculta. El navegador puede retrasar más una pestaña oculta, hasta un minuto en Chrome, o descargarla; el aviso llega entonces tarde o no llega.
  - Las notificaciones del sistema exigen HTTPS. Un WebSocket de pedidos resolvería la demora, pero hoy no hay servicio que lo ofrezca.
- **El sonido puede estar bloqueado** hasta el primer clic en la página. La pantalla lo dice.
- **Sin repartidor, el pedido queda parado.** `FAILED_NO_COURIER` es un estado final de `fleet-dispatch-engine` y nadie repite la búsqueda. El tablero lo distingue y el dueño puede cancelar el pedido. **Falta en el backend** volver a buscar repartidor.
- **La API no dice quién canceló un pedido.** El mensaje a la tienda solo indica que se canceló y el motivo.

## Implementación (BM-59)

- **La web lee el catálogo real.** Usa `GET /stores` y `GET /stores/{slug}/menu`. Una sola copia sirve a todas las pantallas, y dos lecturas simultáneas de lo mismo comparten la solicitud.
- **Sin consultas periódicas.** Una copia vale 30 s: al abrir una pantalla o volver a la pestaña se renueva si es más vieja, sin quitar lo que se ve. El carrito y el checkout leen siempre al abrirse. Un horario o un agotado que cambia con la pantalla abierta no se ve hasta entonces; el servidor lo comprueba al crear el pedido.
- **La tienda va en la consulta** (`/cliente/tienda?tienda=<slug>`), porque la exportación estática no tiene rutas dinámicas.
- **El carrito es de una sola tienda** y guarda su slug, su `tenantId`, los SKU y las cantidades. Nombres, precios y disponibilidad salen del menú. Lo agotado, lo retirado y la tienda cerrada se señalan y bloquean el pago; nada se borra solo.
- **Confirmar no lee nada más.** El `tenantId` es el del carrito. Un intento con resultado desconocido se repite igual aunque el catálogo no responda, la tienda haya cerrado o el producto esté agotado: la primera solicitud pudo llegar.
- **El nombre de la tienda de un pedido, y el del comercio, salen del `tenantId`.** Si el catálogo no lo tiene, se muestra un texto neutro; nunca un identificador ni otra tienda.
- **Un solo color para todas las tiendas** y la inicial como logo: el catálogo no tiene ni color ni logo.
- **Las fotos son del mismo origen,** así que la CSP no cambia. En `next dev` no se ven, por la cabecera `Cross-Origin-Resource-Policy` de Kong, y queda el dibujo de reserva.

## Alternativas consideradas

- **Leer el catálogo cada pocos segundos (BM-59):** descartada. Cambia pocas veces al día y Kong limita las solicitudes por IP.
- **Guardar nombres y precios en el carrito (BM-59):** descartada. Mostraría datos viejos como si fueran actuales.

- **Google Maps o Mapbox:** descartados por ahora. Piden una cuenta con tarjeta y una clave visible en la app.
- **MapLibre con mapas vectoriales:** descartado. Pesa varias veces más que Leaflet, necesita WebGL y un proveedor de datos.
- **Imágenes de mapa en el clúster:** descartadas. No caben en la memoria ni en el presupuesto de AWS Academy.

- **Construir todas las apps al final, en H5:** descartada. Los errores de diseño aparecerían tarde y la presentación dependería de un solo tramo de trabajo.
- **Fijar la URL del backend en cada build:** descartada. El NLB cambia en cada ciclo.
- **Web en un hosting externo:** descartada por ahora. Exige CORS y conocer la dirección del NLB en cada ciclo.
- **Construir `bff-graphql` antes que la web:** descartada. Con dos servicios de lectura no hay nada que combinar.
- **Token en la URL del WebSocket:** descartada. Quedaría en los logs de acceso.

## Consecuencias

**Positivas**

- Cada hito termina con algo que se puede usar y mostrar.
- Los conflictos entre diseño y API se detectan antes de construir la pantalla.

**Negativas**

- La web ocupa memoria en un clúster de QA ajustado: 32 MiB reservados por réplica (BM-41).
- Hay que mantener al día la tabla de cobertura de `docs/ux/README.md`.
- Mientras no haya HTTPS, las pruebas contra el NLB viajan en claro: solo se usan usuarios de demostración.

## Queda abierto

- **Login del administrador sin HTTPS.** Cognito exige HTTPS en las URLs de retorno, salvo `localhost`, así que el de `bm-admin` solo funcionará en `localhost` hasta tener el dominio. El del cliente y del comercio quedó resuelto en BM-41 y se probó con el Cognito real en QA, por `port-forward` (BM-50), y en PROD, por el NLB y sin HTTPS (BM-51).
- **DNS dinámico.** deSEC es el candidato preferido; falta verificar que acepte un CNAME hacia el NLB y pedir el CNAME al profesor.
- **App del repartidor.** Mosquitto solo es accesible dentro del clúster y usa un usuario compartido. Falta decidir cómo exponerlo, con credenciales por repartidor.
