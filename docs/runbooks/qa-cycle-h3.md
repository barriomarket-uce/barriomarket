# Ciclo de QA de H3

Pasos para levantar QA, medir H3, grabar `EV-H3-01` y `EV-H3-02` y apagar todo. Lo que mide cada script y sus límites están en [`docs/testing-strategy.md`](../testing-strategy.md) (§8 a §14).

- **Quién hace cada paso:** *Desarrollador* es un paso a mano. *Script* es un comando que se lanza y se espera.
- **Dónde:** desde la raíz del repositorio, en la rama `qa` actualizada, con dos consolas abiertas. Los bloques `powershell` van en PowerShell y los bloques `bash`, en Git Bash.
- **Los comandos `bash scripts/...` van siempre en Git Bash.** Desde PowerShell, `bash` puede abrir el de WSL, donde no está `kubectl`.
- **Duración:** unas 2 h 50 min. Las credenciales del laboratorio duran unas 4 h.
- **Costo:** unos USD 0,70.
- **Reportes:** quedan en `~/.bm-academy/<script>/<ejecución>/`, fuera del repositorio.

## Orden

| # | Paso | Quién | Tiempo |
|---|---|---|---|
| 1 | Credenciales y secrets de GitHub | Desarrollador | 5 min |
| 2 | `bootstrap.sh` | Script | 2–5 min |
| 3 | `academy-publish` y comprobar los tags | Script y desarrollador | 5–8 min |
| 4 | `up.sh` y su smoke | Script | 28–33 min |
| 5 | Comprobación manual de la web | Desarrollador | 15 min |
| 6 | Video `EV-H3-02`, con `tracking-latency.sh` | Desarrollador | 25 min |
| 7 | Video `EV-H3-01`, con `assignment-burst.sh` | Desarrollador | 20 min |
| 8 | `prod-load.sh` | Script | 3 min |
| 9 | `zap-scan.sh` | Script | 13 min |
| 10 | `pod-recovery.sh` | Script | 8 min |
| 11 | `hpa-load.sh`, y 5 min para volver a 1 réplica | Script | 11–14 min |
| 12 | `gateway-balancer.sh` | Script | 8 min |
| 13 | `down.sh` | Script | 10–13 min |

**Por qué este orden:**

- `EV-H3-02` va antes que `EV-H3-01`, porque la ráfaga deja 150 pedidos en el tablero de la tienda.
- `pod-recovery.sh` y `hpa-load.sh` dejan miles de pedidos, así que van después de los videos.
- `hpa-load.sh` va después de `pod-recovery.sh`, que renueva los pods: con una JVM muy usada puede no escalar.
- El balanceador va al final porque deja Kong público y no se deshace: lo borra `down.sh`.

**Tiempo límite:** `down.sh` también necesita credenciales. El paso 12 se empieza solo si quedan al menos 45 min; si no, se salta. Hay que anotar la hora del paso 1.

## 1. Credenciales y secrets

1. Iniciar el Learner Lab y copiar *AWS Details > AWS CLI* en `~/.aws/credentials`.
2. Cargar las mismas credenciales en GitHub, para `academy-publish`:

```powershell
$gh = "C:\Program Files\GitHub CLI\gh.exe"
git switch qa; git pull --ff-only
& $gh secret set AWS_ACCESS_KEY_ID     --body (aws configure get aws_access_key_id)
& $gh secret set AWS_SECRET_ACCESS_KEY --body (aws configure get aws_secret_access_key)
& $gh secret set AWS_SESSION_TOKEN     --body (aws configure get aws_session_token)
```

**Esperado:** tres veces `Set Actions secret`. Docker Desktop debe estar en marcha para el paso 9.

## 2. `bootstrap.sh`

```bash
bash scripts/academy/bootstrap.sh
```

**Esperado:** termina sin errores y crea los repositorios de ECR que falten, entre ellos `barriomarket/tracking-service` y `barriomarket/web`. Se puede repetir.

> Imprime el ID de la cuenta en los nombres de ECR y de los buckets. No debe salir en un video.

## 3. `academy-publish`

```powershell
$apps = "order-command-service,order-query-service,auth-tenant-service,fleet-dispatch-engine,tracking-service,web"
$tag = git rev-parse --short HEAD
& $gh workflow run academy-publish.yml --ref qa -f projects="$apps" -f tag="$tag"
Start-Sleep 5
& $gh run watch (& $gh run list --workflow academy-publish.yml --limit 1 --json databaseId --jq '.[0].databaseId') --exit-status

# Los 6 tags, sin mostrar la cuenta
foreach ($app in $apps -split ',') {
  $found = aws ecr describe-images --repository-name "barriomarket/$app" --image-ids "imageTag=$tag" --query 'length(imageDetails)' --output text
  "{0,-24} {1}" -f $app, $(if ($found -eq '1') { "$tag OK" } else { 'FALTA' })
}
```

**Esperado:** el workflow en verde y las 6 líneas con `OK`. Si falta una imagen, `up.sh` no podrá desplegar ese servicio: hay que volver a publicar.

## 4. `up.sh`

```bash
bash scripts/academy/up.sh --profile integration --tag "$(git rev-parse --short HEAD)"
```

**Esperado:**

- El smoke termina con todas las comprobaciones en `✓`.
- **Hay que leer el final de la salida:** en QA, un smoke fallido solo aparece como `WARN: Smoke test failed.`, y `up.sh` termina igualmente.
- Los 6 servicios tienen su pod `Running` y listo:

```powershell
kubectl get pods -n bm-apps
```

## 5. Comprobación manual de la web

En una consola aparte, abierta hasta el paso 7:

```powershell
kubectl -n bm-edge port-forward svc/kong-kong-proxy 8088:80
```

La contraseña de cada usuario se copia al portapapeles, sin mostrarla:

```powershell
aws ssm get-parameter --name /barriomarket/cognito/demo-customer/password --with-decryption --query Parameter.Value --output text | Set-Clipboard
```

Si el laboratorio no permite SSM, `bootstrap.sh` las deja en `~/.barriomarket/`, en un archivo fuera del repositorio.

Repartidores para el mapa, en **Git Bash**. Son 3, cerca de la tienda de la demo, con un minuto por tramo:

```bash
kubectl -n bm-messaging port-forward svc/mosquitto 1884:1883 >/dev/null &
export MQTT_URL=mqtt://localhost:1884
export MQTT_USERNAME="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_USER}' | base64 -d)"
export MQTT_PASSWORD="$(kubectl -n bm-messaging get secret mosquitto-auth -o jsonpath='{.data.MQTT_PASSWORD}' | base64 -d)"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 3 -mode accept -prefix demo-courier \
  -center "-0.18229,-78.47344" -radius-km 0.5 -leg-duration 60s -telemetry-interval 2s
```

Abrir `http://localhost:8088` en dos ventanas de sesiones distintas (una normal y otra privada) y marcar:

- [ ] **Login con Cognito real:** `demo-customer` entra en la zona del cliente y `demo-owner` en la del comercio. Una contraseña equivocada muestra el error y no entra.
- [ ] **Cliente:** compra un producto y ve su pedido.
- [ ] **Comercio:** el pedido aparece en «Nuevos». Confirma el pago, acepta y marca listo. El cliente ve cada cambio sin recargar.
- [ ] **Mapa en vivo:** el cliente ve «Un repartidor va a la tienda», después el repartidor en movimiento y al final «Entregado», con el recorrido completo.
- [ ] **Rechazo:** el comercio rechaza otro pedido pagado y el cliente ve el motivo.
- [ ] **Cerrar sesión:** vuelve al login, y el botón «atrás» no muestra datos.
- [ ] **`/docs/api`:** cargan las 4 APIs, y `Try it out` sin token responde 401.
- [ ] **Consola del navegador:** sin errores de CSP.

> **Al terminar, detener estos 3 repartidores con Ctrl+C.** Si siguen conectados aceptan pedidos de los pasos 6 a 8 y estropean las medidas.

## 6. Video `EV-H3-02`: seguimiento en vivo

Nombre: `EV-H3-02_REQ-15_seguimiento-en-vivo_<AAAA-MM-DD>.mp4`. De 3 a 6 min.

**Antes de grabar:** hacer un ensayo de la medida, y volver a iniciar los 3 repartidores del paso 5.

```bash
bash scripts/academy/tracking-latency.sh --profile integration
```

| Min | Qué se hace | Qué debe verse |
|---|---|---|
| 0:00 | Objetivo: HU-02 y REQ-15, posición con un p95 menor de 300 ms | El título del requerimiento en `docs/requirements.md` |
| 0:20 | `kubectl get nodes` y `kubectl get pods -n bm-apps` | 3 nodos y los 6 servicios listos |
| 0:40 | El cliente y el comercio, con la sesión ya iniciada, lado a lado. Se compra y se lleva el pedido a listo | El pedido cambia en las dos ventanas sin recargar |
| 1:30 | Se espera al repartidor. El primer minuto, hasta la tienda, se puede cortar | El repartidor se mueve en el mapa del cliente |
| 2:45 | Llega la entrega | «Entregado» y el recorrido completo |
| 3:00 | **Se detienen los 3 repartidores** y se lanza `tracking-latency.sh` | La línea `20 of 20 connections open` |
| 4:30 | Se explica la tabla del informe | p50, p95 y p99, posiciones esperadas y recibidas, 0 conexiones cortadas y el recorrido en DynamoDB |
| 5:15 | Cierre | Que la medida es del cliente, con un solo reloj, e incluye Internet y el port-forward |

**Si el p95 llega a 300 ms por el port-forward,** no se cambia el límite: se repite por el NLB en el paso 12 y se informan las dos medidas.

## 7. Video `EV-H3-01`: asignación concurrente

Nombre: `EV-H3-01_REQ-15_asignacion-concurrente_<AAAA-MM-DD>.mp4`. De 3 a 6 min.

**Antes de grabar:** comprobar que no queda ningún `courier-sim` en marcha y hacer un ensayo.

```powershell
Get-Process *courier* -ErrorAction SilentlyContinue   # No debe listar nada
```

```bash
bash scripts/academy/assignment-burst.sh --profile integration
```

| Min | Qué se hace | Qué debe verse |
|---|---|---|
| 0:00 | Objetivo: HU-01 y REQ-15, asignación con un p99 menor de 1 s | El título del requerimiento |
| 0:20 | `kubectl get nodes` y `kubectl get pods -n bm-apps` | 3 nodos y los servicios listos |
| 0:40 | Se lanza `assignment-burst.sh` | 75 repartidores que aceptan y 15 que rechazan, conectados |
| 1:00 | Mientras corre, se explica la prueba: 30 pedidos listos a la vez, tres veces, y después 60 | Las líneas de cada ronda: pedidos con repartidor y ofertas rechazadas |
| 2:30 | Se explica la tabla | p99 de las rondas de 30 menor de 1 s, 150 pedidos con repartidor y 0 repartidores con dos viajes |
| 3:15 | Se explica la ronda de 60 | Que no tiene límite: los pedidos de un comercio se procesan en orden, así que mide la capacidad con uno solo (ADR-004) |
| 3:45 | El tablero del comercio | Los pedidos entregados |
| 4:00 | Cierre | Qué mide `dispatch_assignment_seconds`: hasta la primera oferta, no hasta que el repartidor acepta |

### Lo que no debe aparecer en ningún video

- **Contraseñas:** iniciar sesión antes de grabar. No abrir SSM ni `~/.barriomarket`.
- **Tokens y tickets:** sin las herramientas de desarrollo del navegador. No imprimir `$env:MQTT_PASSWORD` ni Secrets de Kubernetes.
- **ID de la cuenta:** está en la consola de AWS, `bootstrap.sh`, `aws sts get-caller-identity`, los ARN, las imágenes de ECR (`kubectl describe pod`, `kubectl get pods -o yaml`) y el contexto completo de `kubectl config`.
- Tampoco el correo ni notificaciones de otras aplicaciones.

Se comienza con la consola limpia (`Clear-Host`) y se revisa el video entero antes de publicarlo.

El cierre con `down.sh` que pide [`EVIDENCE.md`](../evidence/EVIDENCE.md) se graba en el paso 13 y se añade a `EV-H3-01`.

## 8. `prod-load.sh`

```bash
bash scripts/academy/prod-load.sh --profile integration --duration 1m
```

**Esperado:** `[OK] PROD load test passed.`, sin 429 y con un p95 de `X-Kong-Proxy-Latency` menor de 10 ms.

> **Falla después del paso 7, mientras no se corrija el verificador:** el p99 de asignación incluye las ráfagas de ese paso, porque lee el histograma acumulado (`docs/testing-strategy.md` §8). Repetirlo da el mismo resultado.

## 9. `zap-scan.sh`

```bash
bash scripts/academy/zap-scan.sh --profile integration
```

**Esperado:** `[OK] No High alerts without justification`, con 4 APIs, y la línea `still DELIVERED` del pedido usado. Necesita un pedido entregado: los dejan los pasos 6 a 8. Si no hay ninguno, el script termina sin escanear y dice qué ejecutar.

No deben aparecer los avisos 10021 y 90004 (los corrige `bm-security-headers`) ni el 10036 (cabecera `Server`). El WebSocket de `tracking-service` queda fuera, y el script lo indica.

## 10. `pod-recovery.sh`

```bash
bash scripts/academy/pod-recovery.sh --profile integration
```

**Esperado:** `[OK] Pod recovery test passed.` Con código 2 (`NOT VALID`) falló el port-forward: se repite.

## 11. `hpa-load.sh`

```bash
bash scripts/academy/hpa-load.sh --profile integration
kubectl -n bm-apps get hpa order-command-service -w   # Ctrl+C cuando REPLICAS vuelva a 1
```

**Esperado:** `order-command-service` pasa de 1 a 2 réplicas, sin 429. Después tarda al menos 5 min en volver a 1. El paso 12 no empieza antes.

## 12. `gateway-balancer.sh` (opcional)

Con al menos 45 min de credenciales:

```bash
bash scripts/academy/gateway-balancer.sh
# Solo si el p95 del paso 6 llegó a 300 ms
bash scripts/academy/tracking-latency.sh --profile integration --gateway balancer
```

**Esperado:**

- `One pod of Kong in each zone: us-east-1a us-east-1b`
- `Two healthy targets in the NLB: ready.`
- `load_balancing.cross_zone.enabled = true`
- `[OK] Pod recovery test passed.`, con la tabla del paso de Kong.

Desde este paso Kong es público por HTTP: no se inicia sesión en la web por esa dirección. Si algo falla, no se deshace a mano: se pasa al paso 13.

## 13. `down.sh`

```bash
bash scripts/academy/down.sh
```

**Esperado:** todas las líneas de la comprobación de huérfanos en `none` y código de salida 0.

- **Si dice `Kubernetes cleanup skipped`,** no pudo llegar al clúster y el NLB puede seguir vivo: bloquea el borrado de la VPC. Se borra y se repite `down.sh`, que se puede ejecutar varias veces:

```powershell
aws elbv2 describe-load-balancers --query 'LoadBalancers[].[LoadBalancerName,State.Code]' --output table
$arn = aws elbv2 describe-load-balancers --query 'LoadBalancers[0].LoadBalancerArn' --output text   # Solo si hay uno, el de Kong
aws elbv2 delete-load-balancer --load-balancer-arn $arn
```

```bash
bash scripts/academy/down.sh
```

- **Si las credenciales vencieron,** se copian las nuevas en `~/.aws/credentials` y se repite.

**Para cerrar:** anotar el saldo del laboratorio, las horas y el costo en `docs/PROGRESS.md` §4.2 y en `EVIDENCE.md`. La evidencia va en una rama `docs/*`.

## Si una medida falla

- **Código 2 o `NOT VALID`:** falló el port-forward o se reinició un pod. Se repite.
- **Código 1:** se guarda el reporte y no se cambia el límite. Se repite una vez para saber si es estable y se informan las dos ejecuciones.
- **`Nothing was changed`:** el clúster no es el esperado o todavía está escalando. El mensaje dice qué falta.
