# Identidad en desarrollo: cómo obtener y usar tokens

Guía práctica de ADR-014 (BM-32). Los comandos son de PowerShell y se ejecutan desde la raíz del repositorio con el laboratorio activo (`~/.aws/credentials` vigente).

## Usuarios semilla

`scripts/academy/bootstrap.sh` crea los usuarios en el pool `bm-academy-users` y guarda sus contraseñas aleatorias en SSM Parameter Store (`/barriomarket/cognito/<usuario>/password`, `SecureString`). Si el laboratorio negara SSM, quedan en `~/.barriomarket/cognito-<cuenta>.env`.

| Usuario | Grupo | Tenant | Client |
|---|---|---|---|
| `demo-customer` | `CUSTOMER` | ninguno: compra en cualquier tienda | `bm-api` |
| `demo-owner` | `TENANT_OWNER` | demo | `bm-api` |
| `demo-staff` | `TENANT_STAFF` | demo | `bm-api` |
| `demo-courier` | `COURIER` | demo | `bm-api` |
| `demo-owner-vecino` | `TENANT_OWNER` | Minimarket El Vecino | `bm-api` |
| `demo-owner-cuchara` | `TENANT_OWNER` | Almuerzos La Cuchara | `bm-api` |
| `bm-global-admin` | `GLOBAL_ADMIN` | ninguno | solo `bm-admin`, con TOTP |

Tenant demo, el de La Espiga: `4c89b905-7152-43d5-b67d-faed95558432`. Los de las otras dos tiendas están en `apps/catalog-cms/src/seed/stores.json`. No copies las contraseñas a archivos del repositorio ni a mensajes.

## Obtener un access token (bm-api)

```powershell
$pool = aws cognito-idp list-user-pools --max-results 20 --query "UserPools[?Name=='bm-academy-users'].Id | [0]" --output text
$client = aws cognito-idp list-user-pool-clients --user-pool-id $pool --query "UserPoolClients[?ClientName=='bm-api'].ClientId | [0]" --output text
$user = 'demo-customer'
$password = aws ssm get-parameter --name "/barriomarket/cognito/$user/password" --with-decryption --query Parameter.Value --output text
$token = aws cognito-idp initiate-auth --client-id $client --auth-flow USER_PASSWORD_AUTH `
  --auth-parameters "USERNAME=$user,PASSWORD=$password" --query AuthenticationResult.AccessToken --output text
Remove-Variable password
```

Usa siempre el **access token**. Kong rechaza el ID token (401): está firmado con otra clave y su `token_use` es `id`.

## Ver las claims

```powershell
$payload = $token.Split('.')[1].Replace('-', '+').Replace('_', '/')
$payload += '=' * ((4 - $payload.Length % 4) % 4)
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json |
  Select-Object token_use, client_id, tenant_id, 'cognito:groups', scope, exp
```

## Llamar a la API a través de Kong en QA

En QA no hay NLB; Kong se expone con `port-forward`:

```powershell
kubectl -n bm-edge port-forward svc/kong-kong-proxy 8000:80
```

En otra consola:

```powershell
$h = @{ Authorization = "Bearer $token" }
$store = Invoke-RestMethod http://localhost:8000/api/v1/stores/la-espiga -Headers $h
$body = @{
  tenantId = $store.tenantId
  lines = @(@{ productId = 'SKU-PAN-YUCA'; quantity = 2 })
  deliveryAddress = @{ street = 'Av. Amazonas N24-03'; reference = 'Edificio azul'; lat = -0.1865; lon = -78.4805 }
} | ConvertTo-Json -Depth 4
$key = @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/v1/orders -Headers ($h + $key) -ContentType application/json -Body $body
```

El precio, el envío y la recogida los pone el servidor con los datos del catálogo. Repetir la solicitud con la misma clave devuelve el mismo pedido (BM-58).

Kong valida la firma y la expiración, comprueba `token_use=access` y que el `client_id` sea `bm-api` o `bm-admin`, y fija `X-Tenant-Id`, `X-User-Id`, `X-User-Groups` y `X-User-Scope` desde las claims. Si el cliente envía esas cabeceras, Kong las reemplaza, o las borra si la claim no existe: el token de un cliente no trae `tenant_id`.

| Respuesta | Motivo |
|---|---|
| 401 | Sin token, token vencido, ID token o client desconocido |
| 403 | El grupo no puede ejecutar ese endpoint (RBAC del servicio) |
| 404 | La orden no existe para quien la pide: no es suya ni de su tienda. Al crear, la tienda no está en el catálogo |
| 409, 422, 503 | Al crear, el motivo está en `code` ([ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-58)) |
| 429 | Más de 100 solicitudes por segundo desde la misma IP |

La prueba completa está en `infra/k6/smoke.js`, que `up.sh` ejecuta al final del ciclo.

## Administrador global (bm-admin)

`bm-global-admin` solo inicia sesión por el managed login de `bm-admin` (authorization code con PKCE y TOTP). Si intenta usar `bm-api`, Cognito pide el TOTP y, aunque se complete, la Lambda `bm-pre-token-generation` rechaza la autenticación.

- Registrar el TOTP (una vez por laboratorio, después de `bootstrap.sh`): `powershell -ExecutionPolicy Bypass -File scripts/academy/Register-AdminTotp.ps1`.
- URL de inicio de sesión: `https://bm-academy-<cuenta>.auth.us-east-1.amazoncognito.com/oauth2/authorize` con `response_type=code`, el `client_id` de `bm-admin`, `redirect_uri=http://localhost:5173/callback`, `scope=openid email profile`, `code_challenge_method=S256` y el `code_challenge`. El `code` del callback se canjea en `/oauth2/token` con el `code_verifier`.
- El admin no tiene tenant y no puede operar órdenes: las operaciones entre tenants están fuera de BM-32.

## Desarrollo local (Docker Compose)

Hay dos formas de trabajar.

**Con tokens, por Kong (perfil `web`, BM-41).** Kong escucha en `http://localhost:8088` con las rutas y los plugins del clúster, y un emisor de prueba responde como Cognito en `/dev/cognito/`. Los usuarios son los semilla de la tabla de arriba y `demo-customer-2`, otro cliente que solo existe aquí, con la contraseña `barrio-local-1`. El tenant demo es el de Compose:

```powershell
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps --profile web up -d --build --wait
$config = Invoke-RestMethod http://localhost:8088/api/v1/config
$body = @{ AuthFlow = 'USER_PASSWORD_AUTH'; ClientId = $config.cognito.clientId
  AuthParameters = @{ USERNAME = 'demo-customer'; PASSWORD = 'barrio-local-1' } } | ConvertTo-Json
$answer = Invoke-RestMethod -Method Post -Uri http://localhost:8088/dev/cognito/ -Body $body -ContentType 'application/x-amz-json-1.1' `
  -Headers @{ 'X-Amz-Target' = 'AWSCognitoIdentityProviderService.InitiateAuth' }
Invoke-RestMethod http://localhost:8088/api/v1/orders -Headers @{ Authorization = "Bearer $($answer.AuthenticationResult.AccessToken)" }
```

El emisor vive en `deploy/compose/token-issuer`, no tiene imagen ni values, y `auth-tenant-service` no arranca si se le indica con el perfil `academy`. Su clave cambia en cada arranque: si se reinicia, hay que repetir `up`.

**Sin Kong, directo a cada servicio.** Se envían las cabeceras que Kong pondría:

```powershell
$customer = @{ 'X-User-Id' = 'customer-1'; 'X-User-Groups' = 'CUSTOMER' }
$owner = @{ 'X-Tenant-Id' = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90'; 'X-User-Id' = 'owner-1'; 'X-User-Groups' = 'TENANT_OWNER' }
```

El cliente no lleva `X-Tenant-Id`: la tienda va en `tenantId`, en el cuerpo del pedido, y tiene que ser un UUID.

Las pruebas E2E (`apps/e2e-tests`) y la prueba de carga (`infra/k6/order-dispatch-load.js`) hacen lo mismo. La validación JWT de Kong se prueba sin AWS con:

```powershell
node scripts/academy/test-kong-gateway.mjs
```

Levanta `kong:3.9.5` en Docker con los mismos plugins y el mismo Lua del clúster y un par RSA de prueba.

## Cambio de laboratorio

Cada laboratorio es otra cuenta y otro pool: ejecutar `bootstrap.sh` (usuarios y contraseñas nuevos), volver a registrar el TOTP del admin y, en el siguiente `up.sh`, Kong carga la clave pública del pool nuevo. Si Cognito rotara la clave de firma, basta con volver a ejecutar `up.sh` (fase 7).
