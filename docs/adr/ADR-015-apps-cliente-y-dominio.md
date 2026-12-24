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

- Una sola tienda: el token del cliente trae un `tenant_id`, y la web se abre como la página de esa tienda. Comprar en varias tiendas llega con el catálogo, en H4.
- Usuarios de demostración. Más adelante, el registro abierto será solo para clientes; repartidores y comercios entran por invitación.
- El pago en efectivo aparece como "Próximamente", porque un pedido se acepta solo si ya está pagado.

**7. Builds y dominio**

- Desarrollo: HTTP y URL editable. Producción: solo HTTPS y dominio fijo.
- En enero, el dominio será un CNAME del profesor en Cloudflare hacia un nombre de DNS dinámico, que `up.sh` actualizará en cada ciclo.
- Workflows de build de las apps que adjuntan los artefactos a cada release. El despliegue del backend sigue siendo manual, con `up.sh` y `down.sh`.

## Alternativas consideradas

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

- La web ocupa memoria en un clúster de QA ajustado; su consumo se mide al construirla.
- Hay que mantener al día la tabla de cobertura de `docs/ux/README.md`.
- Mientras no haya HTTPS, las pruebas contra el NLB viajan en claro: solo se usan usuarios de demostración.

## Queda abierto

- **Login sin HTTPS.** Los navegadores limitan `crypto.subtle` a HTTPS y `localhost`, y Cognito exige HTTPS en las URLs de retorno, salvo `localhost`. El login del cliente y del comercio debe probarse contra el NLB por HTTP en BM-41. El de `bm-admin` solo funcionará en `localhost` hasta tener el dominio.
- **Estructura web.** Una sola app Next.js con rutas por rol, o una por actor con librerías compartidas. Se decide en el plan de BM-41.
- **DNS dinámico.** deSEC es el candidato preferido; falta verificar que acepte un CNAME hacia el NLB y pedir el CNAME al profesor.
- **App del repartidor.** Mosquitto solo es accesible dentro del clúster y usa un usuario compartido. Falta decidir cómo exponerlo, con credenciales por repartidor.
