# ADR-014 — Identidad con Amazon Cognito User Pool y validación de JWT en Kong OSS

- **Estado:** Aceptada (2026-12-10). Fundamento: la verificación en vivo de BM-32 (ver "Implementación (BM-32)") confirmó todas las claims del access token y el MFA obligatorio de `GLOBAL_ADMIN`, la condición que este ADR ponía para no volver a evaluar Keycloak.
- **Fecha:** 2026-12-10
- **Requerimientos relacionados:** REQ-05, REQ-14, REQ-23

## Contexto

- **REQ-05** exige JWT RS256 con JWKS y RBAC por claims (`role`, `tenant_id`, `scope`).
- **REQ-23** exige grupos emitidos como claims, MFA para `GLOBAL_ADMIN` y la federación con Active Directory documentada.
- El profesor pidió Keycloak o Active Directory como proveedor de identidad.
- Kong es la edición OSS (ADR-010). Su plugin `jwt` valida la firma contra una clave pública RSA fija cargada en un consumer, no contra una URL de JWKS. El plugin `openid-connect`, que sí consulta el JWKS, es de Kong Enterprise.
- En QA quedan ≈ 1,4 GiB de memoria para microservicios (§13.4 y log de arquitectura de BM-22), y los 2 primeros servicios Java ya consumen la mayor parte.
- QA y PROD son efímeros (ADR-013): todo lo que vive en el clúster se pierde en cada `down.sh`.
- Los documentos anteriores daban por hecho que `auth-tenant-service` emitía los JWT y que Kong los validaba contra su JWKS. Con Kong OSS esa validación no es posible, y emitir tokens propios obliga a construir MFA y federación.

**Verificación de disponibilidad (2026-12-10, Learner Lab `us-east-1`, consola web):** Cognito no figura en el Readme del laboratorio, pero se creó un user pool de prueba sin errores de permisos. Se creó el grupo `GLOBAL_ADMIN` y se activó MFA con app autenticadora (TOTP). El feature plan **Essentials** viene activo por defecto e incluye los Lambda triggers y la federación SAML/OIDC. El pool de prueba se borró.

## Decisión

**1. Emisor de identidad**

- **Amazon Cognito User Pool** en la pila persistente (`infra/terraform/envs/academy-persistent`), creado por `bootstrap.sh`. No cuesta nada en reposo (sin usuarios activos) y su clave de firma es estable entre ciclos: los ciclos efímeros no cambian el emisor (`iss`) ni el JWKS.
- Feature plan **Essentials**.
- `auth-tenant-service` gestiona los tenants y la relación de cada usuario del pool con su tenant (alta, plan, suspensión, asignación de grupo y del atributo `custom:tenant_id`). **No emite tokens.**

**2. Grupos y claims**

- Grupos del pool, con los roles de la Visión (§1.6) y de §3.2.1: `GLOBAL_ADMIN`, `TENANT_OWNER`, `TENANT_STAFF`, `CUSTOMER` y `COURIER`.
- Los grupos llegan como `cognito:groups` en el **access token**.
- `tenant_id` llega al access token por una **Lambda Pre Token Generation v2** (disponible en Essentials) que corre con `LabRole` como rol de ejecución (como `bm-backup-manifest`, ADR-013) y copia el atributo `custom:tenant_id` del usuario.
- Correspondencia con REQ-05: `role` ← `cognito:groups`; `scope` ← `scope` nativo del access token; `tenant_id` ← Lambda.

**3. MFA**

- En Cognito el MFA se configura por pool (OFF, OPTIONAL u ON), no por grupo. El pool queda en `OPTIONAL` y solo admite TOTP (app autenticadora).
- Para que sea **obligatorio para `GLOBAL_ADMIN`**, las cuentas de ese grupo se crean con TOTP activado y preferido (`AdminSetUserMFAPreference`). Además, el app client no concede el scope `aws.cognito.signin.user.admin`, así que el usuario no puede desactivar su propio MFA. Para el resto de grupos el MFA es opcional.
- Este mecanismo se verifica en vivo en la implementación.

**4. Validación en Kong OSS (ADR-010)**

- Un consumer de Kong con una credencial `jwt_secrets`:
  - `algorithm: RS256`;
  - `key`: la URL del emisor del pool (`https://cognito-idp.us-east-1.amazonaws.com/<user-pool-id>`);
  - `rsa_public_key`: el PEM de la clave del JWKS del pool cuyo `kid` firma los **access tokens**.
- El JWKS del pool publica 2 claves, una para los ID tokens y otra para los access tokens. **Solo se carga la del access token**, así que un ID token presentado en Kong falla la validación de la firma (401). Es el comportamiento buscado: las APIs solo aceptan access tokens.
- Configuración del plugin `jwt`:

  ```yaml
  - name: jwt
    config:
      key_claim_name: iss
      claims_to_verify: [exp]
      header_names: [authorization]
  ```

- Kong no comprueba `token_use` ni `client_id`; esas comprobaciones se definen en el issue de implementación.
- **Propagación de claims:** el plugin `jwt` de Kong OSS solo agrega `X-Consumer-*` y `X-Credential-Identifier`; no copia claims a cabeceras. Después de validar el token, el plugin OSS `post-function` (serverless functions) decodifica el payload y fija `X-Tenant-Id` (`tenant_id`), `X-User-Id` (`sub`), `X-User-Groups` (`cognito:groups`) y `X-User-Scope` (`scope`). También elimina esas cabeceras si llegan del cliente.
- Esas cabeceras reemplazan a `X-Tenant-Id` y `X-Customer-Id` que hoy lee `order-command-service` en `RequestContextResolver` (`apps/order-command-service/src/main/java/ec/barriomarket/order/adapters/in/rest/RequestContextResolver.java`).
- La clave pública se carga en el consumer en cada ciclo, desde una salida de la pila persistente. Al cambiar de laboratorio el pool es otro y su clave también.

**5. Federación con Active Directory (documentada, no desplegada)**

Un AD on-premise (o AWS Managed Microsoft AD) se conecta al user pool como proveedor de identidad externo, de una de dos formas:

- **SAML 2.0** a través de AD FS, que emite la aserción con el atributo de grupos;
- **OIDC**, si el AD se publica mediante un emisor OIDC (AD FS 2016+ o Microsoft Entra ID).

Los grupos de AD se mapean a los grupos del pool (por ejemplo, `BM-Global-Admins` → `GLOBAL_ADMIN`) con el mapeo de atributos del proveedor y una regla de asignación de grupo al primer inicio de sesión. Esta federación **no se despliega en el laboratorio**.

```text
 Usuario del dominio                AD on-premise / AWS Managed Microsoft AD
        │  1. login (Hosted UI)               │
        ▼                                     │ LDAP / Kerberos
 ┌──────────────────┐  2. redirige   ┌────────┴─────────┐
 │ Cognito User Pool│ ─────────────▶ │ AD FS (SAML 2.0) │
 │ (Essentials)     │ ◀───────────── │ u OIDC           │
 └────────┬─────────┘  3. aserción   └──────────────────┘
          │               con grupos de AD
          │ 4. mapeo de grupos AD → grupos del pool
          │ 5. Pre Token Generation v2 (LabRole): agrega tenant_id
          ▼
   access token RS256 (iss, sub, cognito:groups, scope, tenant_id)
          │ 6. Authorization: Bearer <token>
          ▼
 ┌──────────────────┐  7. jwt (clave pública fija, exp)
 │ Kong OSS         │  8. post-function: claims → X-Tenant-Id, X-User-Id,
 └────────┬─────────┘     X-User-Groups, X-User-Scope
          ▼
   Microservicios (RBAC por cabeceras de Kong)
```

**6. Desarrollo local (decisión abierta)**

No hay un emulador oficial gratuito de Cognito. Las opciones son:

- usar el pool real de la pila persistente desde Docker Compose;
- en los tests, usar un emisor de JWT de prueba (par de claves RSA generado en la prueba) sin depender de AWS.

La elección queda para el issue de implementación; este ADR no la cierra.

## Implementación (BM-32)

Rama `infra/BM-32-identity-cognito-kong`. Con BM-32 el ADR seguía en **Propuesta**; pasó a **Aceptada** en BM-33 con la verificación en vivo de esta sección como fundamento.

**Recursos**

- `infra/terraform/envs/academy-persistent/cognito.tf`: pool `bm-academy-users` (Essentials, MFA `OPTIONAL` solo TOTP, nombres de usuario sin distinción de mayúsculas, alta solo por administrador, contraseñas de 12 caracteres con las 4 clases), atributo `custom:tenant_id`, los 5 grupos, dominio `bm-academy-<cuenta>` con managed login v2 y la Lambda `bm-pre-token-generation` (Python 3.12, arm64, `LabRole`, evento V2_0).
- App clients sin secreto:

  | Client | Flujos | Uso |
  |---|---|---|
  | `bm-api` | `USER_PASSWORD_AUTH`, SRP y refresh | Clientes y scripts (smoke, pruebas). Lee `custom:tenant_id` pero **no puede escribirlo**: `UpdateUserAttributes` responde `NotAuthorizedException` (comprobado en vivo) |
  | `bm-admin` | Authorization code con PKCE en managed login, scopes `openid email profile` | Único client de `GLOBAL_ADMIN` |

- Usuarios semilla (`bootstrap.sh`, idempotente): `demo-owner`, `demo-staff`, `demo-customer`, `demo-courier` (tenant demo `4c89b905-7152-43d5-b67d-faed95558432`) y `bm-global-admin` (sin tenant). Contraseñas aleatorias en SSM Parameter Store `SecureString` (`/barriomarket/cognito/<usuario>/password`); el respaldo en archivo local no fue necesario (ADR-013).

**MFA de `GLOBAL_ADMIN` (ajuste al punto 3)**

Un token obtenido con `USER_PASSWORD_AUTH` **siempre** lleva el scope `aws.cognito.signin.user.admin`, así que no basta con que el client no lo conceda. La regla queda así:

- La Lambda falla la autenticación si el usuario está en `GLOBAL_ADMIN` y el `client_id` no es `bm-admin`. `bm-admin` usa managed login, cuyo access token no trae ese scope, así que el admin no puede llamar a `SetUserMFAPreference` para desactivar su TOTP.
- El TOTP se registra **antes** de entrar al grupo: `bootstrap.sh` crea al admin sin grupo y `scripts/academy/Register-AdminTotp.ps1` hace InitiateAuth por `bm-api` → `AssociateSoftwareToken` → `VerifySoftwareToken` → `AdminSetUserMFAPreference` → `AdminAddUserToGroup GLOBAL_ADMIN` → `AdminUserGlobalSignOut`, que revoca el token usado. `bootstrap.sh` solo agrega el admin al grupo si ya tiene `SOFTWARE_TOKEN_MFA`.
- La Lambda trata como opcionales todos los campos anidados del evento: Cognito envía `claimsAndScopeOverrideDetails: null` y `groupConfiguration` sin grupos para un usuario sin tenant ni grupo. La primera versión fallaba en ese caso (detectado al registrar el TOTP y corregido con pruebas del evento real).

**Verificación en vivo (2026-12-10)**

| Comprobación | Resultado |
|---|---|
| Access token de `demo-customer`, `demo-owner`, `demo-staff` y `demo-courier` por `bm-api` | `token_use=access`, `client_id` = `bm-api`, `iss` del pool, `cognito:groups` con su grupo, `tenant_id` = UUID demo, vigencia de 1 h |
| ID token | `token_use=id`, sin la claim `tenant_id` y firmado con otro `kid` |
| JWKS | 2 claves RS256; Kong carga solo la del access token |
| `GLOBAL_ADMIN` sin MFA por `bm-api` (usuario temporal, borrado después) | `UserLambdaValidationException: … must sign in through the bm-admin client` |
| `bm-global-admin` con TOTP por `bm-api` | Reto `SOFTWARE_TOKEN_MFA` y ningún token; si se completara, la Lambda lo rechaza |
| `bm-global-admin` por `bm-admin` (managed login, PKCE y TOTP) | `cognito:groups=[GLOBAL_ADMIN]`, `client_id` = `bm-admin`, `scope` = `openid profile email` |
| `SetUserMFAPreference` con ese access token para desactivar el TOTP | `NotAuthorizedException`; el TOTP sigue activo |

Todas las claims y el MFA obligatorio cumplen la decisión, así que no hace falta volver a evaluar Keycloak.

**Kong**

- `scripts/academy/cognito-access-key.mjs` obtiene un access token, toma su `kid` y exporta en PEM la clave correspondiente del JWKS. `up.sh` (fase 7) crea con ella el Secret `bm-cognito-jwt` (credencial `jwt` con `key` = emisor) y el `KongConsumer bm-cognito`, y aplica los plugins de `infra/kong/gateway-plugins.mjs` (ver ADR-010).
- Las comprobaciones de `token_use` y `client_id` que Kong no hace (punto 4) las hace el Lua de `infra/kong/claims-to-headers.lua`, en un solo archivo que usan el clúster y la prueba local.
- El sandbox de Lua de Kong 3.9 solo permite `require` de los módulos listados: `kong.yaml` agrega `untrusted_lua_sandbox_requires: cjson.safe`; `ngx.decode_base64` ya está disponible.

**RBAC en `order-command-service`**

| Endpoint | Grupos |
|---|---|
| `POST /api/v1/orders` | `CUSTOMER` |
| `acceptance`, `ready` | `TENANT_OWNER`, `TENANT_STAFF` |
| `rejection` | `TENANT_OWNER`, `TENANT_STAFF`: solo un pedido PAID de su tenant (409 en cualquier otro estado), con motivo obligatorio (BM-38) |
| `cancellation` | `CUSTOMER`: solo sus propios pedidos (404 si es de otro cliente) y solo en CREATED o PAID (409 desde ACCEPTED). `TENANT_OWNER`: cualquier pedido de su tenant antes de IN_TRANSIT. Con los dos grupos se aplica la regla de `TENANT_OWNER`; con `CUSTOMER` y `TENANT_STAFF`, la de `CUSTOMER`. `TENANT_STAFF` solo: 403 (BM-37) |

Un grupo no permitido recibe 403 (ProblemDetail). El cliente de la orden es siempre `X-User-Id`. Kong **siempre** sobrescribe `X-Tenant-Id` con la claim, sin excepciones.

Ningún grupo confirma un pago: lo hace el evento de `payment-service`, desde BM-62 ([ADR-017](ADR-017-flujo-de-compra.md#implementación-bm-62-segunda-parte)). `payment-confirmation`, que era del dueño, ya no existe.

**Operaciones de `GLOBAL_ADMIN` entre tenants:** fuera de BM-32. El admin no tiene `tenant_id` y no puede operar órdenes. Las primeras operaciones entre tenants, con auditoría, llegaron con BM-33 (ver la sección siguiente).

**Desarrollo local (cierra el punto 6; ampliado en "Implementación (BM-41)"):** en los perfiles `infra` y `apps` de Docker Compose no hay Kong ni Cognito. Los servicios reciben directamente las cabeceras `X-Tenant-Id`, `X-User-Id` y `X-User-Groups`, que envían las pruebas E2E y la prueba de carga. La validación JWT se prueba en local con `scripts/academy/test-kong-gateway.mjs` (`kong:3.9.5` y un par RSA de prueba, sin AWS) y en QA con `infra/k6/smoke.js` contra el pool real. Cómo obtener tokens: `docs/identidad-tokens-desarrollo.md`.

## Implementación (BM-33)

Rama `feat/BM-33-auth-tenant-service`: `auth-tenant-service` implementa el contexto Auth & Tenant (§3.2.1) sobre el pool de este ADR. No emite tokens.

**Rol del servicio**

- Ciclo de vida del tenant (alta con RUC validado, suspensión, reactivación y cambio de plan) en el esquema `auth_tenant`, con eventos en `tenant-events` por outbox (`libs/java/outbox`, la misma mecánica que ADR-003).
- Asignación de usuarios del pool a un tenant: `AdminCreateUser` (username = e-mail, `custom:tenant_id`, invitación por correo con contraseña temporal) y `AdminAddUserToGroup`. Es idempotente: si el usuario ya existe con el mismo tenant, el reintento completa la asignación; con otro tenant responde 409. El servicio llama a Cognito con `LabRole` por IMDS (etiqueta `aws-access: "true"` de `netpol-imds.yaml`, ADR-013), sin credenciales en el código.
- Un `TENANT_OWNER` asigna `TENANT_STAFF` y `COURIER` en su tenant; un `GLOBAL_ADMIN`, además, `TENANT_OWNER` en cualquier tenant. Nadie asigna `GLOBAL_ADMIN` por la API: lo siguen haciendo `bootstrap.sh` y `Register-AdminTotp.ps1` (punto 3).
- En Docker Compose (perfil `local`) un directorio en memoria reemplaza a Cognito; el servicio no arranca con ese directorio si el perfil `academy` está activo.

**Cabeceras de identidad.** Kong solo fija `X-Tenant-Id` cuando la claim existe, y el token de `GLOBAL_ADMIN` no trae `tenant_id`. Por eso en `auth-tenant-service` esa cabecera es opcional y la regla de tenant la aplica el dominio: un usuario de tenant que consulta otro tenant recibe 404, de modo que la API no revela qué tenants existen. Las cabeceras y `@AllowedGroups` se comparten con `order-command-service` en `libs/java/web-identity`.

**Auditoría entre tenants.** Cada operación de un `GLOBAL_ADMIN`, incluidas las lecturas, deja una línea INFO en el logger `audit` con el actor (`X-User-Id`), la operación y el tenant: `Audit GLOBAL_ADMIN operation: actor=… operation=SuspendTenant tenantId=…`. Los logs van a la observabilidad del clúster; un almacén de auditoría duradero queda fuera de alcance.

**Suspensión.** `order-command-service` consume `tenant-events` y responde 409 al crear un pedido de un tenant `SUSPENDED` (§3.2.1).

**Pendiente de verificar en vivo (BM-35):** que `LabRole` tenga permiso para `cognito-idp:AdminCreateUser`, `AdminAddUserToGroup` y `ListUsers`. Sin ese permiso, la asignación de usuarios responde 503 y el resto del servicio sigue funcionando.

## Implementación (BM-41)

- **La web entra directo a Cognito** con `InitiateAuth` (`USER_PASSWORD_AUTH` y `REFRESH_TOKEN_AUTH`) y cierra sesión con `RevokeToken`. Lee el client y el endpoint de `GET /api/v1/config` (`auth-tenant-service`), que es público. Detalle en [ADR-015](ADR-015-apps-cliente-y-dominio.md).
- **Mensajes del login:** contraseña incorrecta y usuario inexistente dan el mismo texto. Cognito informa el bloqueo por intentos como `NotAuthorizedException` ("Password attempts exceeded"), así que se distingue por el mensaje. `bm-global-admin` recibe primero el reto `SOFTWARE_TOKEN_MFA` y, si lo completara, el rechazo de la Lambda: los dos muestran que administración no entra por la web.
- **Desarrollo local:** el perfil `web` de Docker Compose agrega Kong, con las rutas y los plugins del clúster, y un emisor de prueba (`deploy/compose/token-issuer`) con las claims y los errores de Cognito. Crea su par RSA al arrancar. No tiene imagen, ECR ni values, y `auth-tenant-service` no arranca con un endpoint alternativo si el perfil `academy` está activo. Las pruebas E2E y de carga siguen llamando a los servicios sin pasar por Kong.

## Implementación (BM-57)

Un cliente compra en varias tiendas, así que **`CUSTOMER` no pertenece a un tenant**. Lo que ve y hace sale de su `X-User-Id`, y la tienda va en el cuerpo del pedido (`tenantId`). `TENANT_OWNER` y `TENANT_STAFF` siguen atados al tenant de su token, que es obligatorio para ellos. Lo ajeno responde 404. Esta sección reemplaza lo que las anteriores dicen de la tienda del cliente.

| Operación | `CUSTOMER` | `TENANT_OWNER` | `TENANT_STAFF` | Dueño o personal que además es `CUSTOMER` |
|---|---|---|---|---|
| Crear | En la tienda del cuerpo | 403 | 403 | En la tienda del cuerpo, como cliente |
| Leer un pedido, pedir el ticket y ver el recorrido | Los propios, de cualquier tienda | Los de su tienda | Los de su tienda | Los de su tienda y los que compró en otras |
| Listar | Los propios, de cualquier tienda | Los de su tienda | Los de su tienda | Solo los de su tienda |
| Cancelar | El propio, en CREATED o PAID | El de su tienda, antes de IN_TRANSIT | 403 | Ver abajo |
| Confirmar el pago | 403 | El de su tienda | 403 | Según su rol de comercio, solo en su tienda |
| Aceptar, rechazar y marcar listo | 403 | El de su tienda | El de su tienda | Solo en su tienda; su compra en otra da 404 |
| Cabecera `X-Tenant-Id` | Se ignora, aunque venga o esté mal formada | Obligatoria (400) | Obligatoria (400) | Obligatoria (400), también para comprar |

**Con los dos roles**

- **Cancelar, dueño y cliente:** en su tienda aplica la regla del comercio, aunque el pedido lo haya hecho él. En otra tienda, la del cliente.
- **Cancelar, personal y cliente:** solo sus propias compras, con la regla del cliente, también en su tienda.
- **Listar:** no aparecen sus compras en otras tiendas. Mezclarlas pondría en su tablero pedidos cuyas acciones dan 404. Hoy no existe ese usuario, porque la API no asigna `CUSTOMER` a quien trabaja en un comercio; se decide si algún día lo permite.

**Cómo queda**

- La regla de la cabecera está una sola vez para los servicios Java, en `IdentityHeaders.merchantTenant` (`libs/java/web-identity`). `tracking-service` la repite en Go y reenvía `X-Tenant-Id` a `order-query-service` solo si existe.
- Al cancelar, el motor de despacho recibe el tenant **del pedido**, no el de quien llama.
- Kong no cambia: ya borraba el `X-Tenant-Id` del cliente y solo lo escribe si existe la claim.
- **Usuarios semilla:** `demo-customer` queda sin tenant. `bootstrap.sh` se lo quita si ya lo tenía, sin tocar su contraseña. Se agregan `demo-owner-vecino` y `demo-owner-cuchara`, dueños de las otras dos tiendas del catálogo, cuyos tenants siembra `auth-tenant-service` con los ids de `stores.json`. El emisor de Compose tiene los mismos usuarios y, además, `demo-customer-2`, que solo existe ahí.
- **Tienda inventada:** `order-command-service` trata un tenant desconocido como activo, pero desde BM-58 el pedido necesita que la tienda esté en el catálogo; si no, responde 404 ([ADR-017](ADR-017-flujo-de-compra.md#implementación-bm-58)).

## Alternativas consideradas

- **Keycloak in-cluster:** descartada. La guía oficial de *sizing* indica ≈ 1000 MB base por pod, y no cabe con margen en los ≈ 1,4 GiB que quedan en QA. Además, como los ciclos son efímeros, habría que importar el realm con una clave de firma fija en cada ciclo para que la clave cargada en Kong siga siendo válida.
- **AD o AD FS en EC2 Windows:** descartada. AD no emite JWT sin AD FS, y promover un controlador de dominio y configurar AD FS no se automatiza dentro de un ciclo de menos de 45 min (REQ-13).
- **AWS Managed Microsoft AD:** descartada. Tarda en aprovisionarse, cobra por hora y sigue necesitando un emisor OIDC delante para producir JWT.
- **Auth propio que emita JWT en `auth-tenant-service`:** descartada. Obligaría a reinventar MFA, rotación de claves y federación (YAGNI y riesgo de seguridad).

## Consecuencias

**Positivas**

- No consume memoria del clúster.
- MFA TOTP y federación SAML/OIDC incluidos en el plan Essentials.
- La clave de firma es la misma en todos los ciclos de un laboratorio, así que Kong OSS puede validar con una clave pública fija.
- `auth-tenant-service` se centra en el dominio de tenants.

**Negativas**

- Depende de un servicio que no figura en el Readme del laboratorio, así que podría restringirse; antes de cada hito se revisa como el resto de restricciones (ADR-013).
- Al cambiar de laboratorio hay que recrear el pool con `bootstrap.sh`, cargar de nuevo los usuarios semilla y actualizar la clave pública del consumer de Kong.
- La paridad local es limitada: en Docker Compose el JWT solo se valida con el perfil `web`, contra un emisor de prueba (ver "Implementación (BM-41)").
- Cerrar sesión revoca el refresh token, pero Kong solo mira la firma y `exp`: un access token ya emitido sirve hasta que vence (1 h como máximo).
- La propagación de claims depende de un `post-function` con código Lua en la configuración de Kong, que hay que probar y mantener.
- Las claims del access token (`cognito:groups`, `tenant_id` de la Lambda v2, `scope`) y el MFA obligatorio de `GLOBAL_ADMIN` dependían de una verificación en vivo; BM-32 la hizo y todas cumplieron, así que no hubo que volver a evaluar Keycloak.
- Sin configuración de SES, Cognito envía como máximo 50 correos al día, así que las invitaciones de usuarios nuevos están limitadas (suficiente para la demostración).

Relacionados: [ADR-010](ADR-010-kong-api-gateway-nlb.md) (Kong como API Gateway) y [ADR-013](ADR-013-perfil-aws-academy.md) (restricciones de AWS Academy y pila persistente).
