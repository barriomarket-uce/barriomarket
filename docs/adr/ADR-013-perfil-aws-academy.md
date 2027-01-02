# ADR-013 — Ejecución en AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero

- **Estado:** Aceptada
- **Fecha:** 2026-11-17 (tamaño por perfil, HPA, Cluster Autoscaler y CI de Maven el 2026-12-11, BM-35; cierre de pods y reparto entre zonas el 2026-12-27, BM-49; límites del laboratorio y capacidad el 2027-01-01, BM-64; medido en QA el 2027-01-02, BM-65)
- **Requerimientos relacionados:** REQ-05, REQ-11, REQ-12, REQ-18, REQ-22

## Contexto

QA y PROD viven exclusivamente en AWS Academy Learner Lab; no existe otro entorno en la nube. El laboratorio impone (§13.2):

- acceso limitado a `us-east-1` (y `us-west-2`);
- imposibilidad de crear roles, usuarios, políticas IAM o proveedores OIDC; solo existen `LabRole` y `LabInstanceProfile`;
- tipos de instancia pequeños, hasta tamaño medium;
- instancias EC2 a la vez, por región (README del laboratorio en Canvas, leído el 2027-01-01):
  - máximo 9, de cualquier tamaño; si se pasa, AWS termina las que sobran;
  - máximo 32 vCPU;
  - con 20 o más instancias, la cuenta se desactiva y se borran sus recursos;
- credenciales temporales que se renuevan en cada sesión (≈ 4 h);
- recursos que siguen facturando al terminar la sesión (plano de control EKS, NAT, balanceador, RDS);
- un crédito de USD 50 por laboratorio que lo deshabilita al agotarse (hay 10 laboratorios disponibles con el mismo saldo, cada uno en una cuenta AWS distinta).

Esta decisión rige ambos entornos y es el marco del resto de ADRs.

## Decisión

> **Alcance (2026-12-28):** `billing-sri-acl` no se construye ([ADR-016](ADR-016-recorte-13-servicios.md)). Los 13 esquemas pasan a 11 en BM-64. Hecho en BM-64 (2027-01-01).

**1. Identidad y permisos (§13.3)**

- Clúster y nodos usan `LabRole` (`data "aws_iam_role" "lab" { name = "LabRole" }`).
- **Sin IRSA ni EKS Pod Identity:** no se crea proveedor OIDC (`enable_irsa` desactivado) y ningún ServiceAccount lleva la anotación `eks.amazonaws.com/role-arn`.
- Los pods que necesitan AWS heredan el perfil de instancia del nodo mediante IMDSv2 (`http_tokens = required`, `http_put_response_hop_limit = 2`).
- El add-on `aws-ebs-csi-driver` se instala sin `service_account_role_arn`.
- La identidad de la sesión del laboratorio administra el clúster (`bootstrap_cluster_creator_admin_permissions = true`).

**2. Secretos**

- Kubernetes Secrets generados por el script de despliegue a partir de las salidas de Terraform; ningún secreto se versiona y `.env.academy` está en `.gitignore`.

**3. Cómputo y red**

- Managed Node Group con HPA (ADR-007) y 1 VPC en 2 AZ con 1 NAT Gateway en PROD y sin NAT en QA (ADR-008).
- **Tamaño del node group por perfil (BM-35; PROD pasó a 6 / 6 / 7 en BM-64, [abajo](#capacidad-bm-64)):** `up.sh` escribe `node_min`, `node_desired` y `node_max` en `cycle.auto.tfvars`, todos t3.medium.

  | Perfil | min / desired / max | Motivo |
  |---|---|---|
  | QA (`integration`) | 3 / 3 / 3 | La plataforma y los 4 servicios de H2 con 1 réplica ocupaban el 96 % de la memoria asignable de 2 nodos, sin espacio para un *rolling update* ni para el HPA |
  | PROD (`full`) | 3 / 3 / 4 | Con 2 réplicas por servicio el estado estable cabe en 3 nodos; el pico del HPA (todos los Java en 3 réplicas) necesita el 4.º |

  El cálculo y las mediciones están en `docs/PROGRESS.md` (log de BM-35). `eks.tf` ignora los cambios de `desired_size` (`lifecycle.ignore_changes`), para que un `apply` posterior no deshaga lo que hizo el autoscaler, y `variables.tf` valida `min ≤ desired ≤ max`.
- **Cluster Autoscaler en PROD (BM-35, REQ-22):** chart oficial `autoscaler/cluster-autoscaler` 9.61.0 (CA 1.37.0, la misma versión menor que EKS 1.37), instalado por `deploy-platform.sh --profile full` en `kube-system` con `infra/helm/values/academy/cluster-autoscaler.yaml`.
  - Descubre el ASG del Managed Node Group por las etiquetas que EKS le pone (`k8s.io/cluster-autoscaler/enabled` y `k8s.io/cluster-autoscaler/<clúster>`), sin nombres de ASG en los values.
  - Sin IRSA, llama a las APIs de Auto Scaling y EC2 como `LabRole` por IMDS (hop limit 2). Lleva la etiqueta `aws-access: "true"`, la misma que exime a un pod de `netpol-imds.yaml`.
  - Agrega el 4.º nodo solo mientras haya pods `Pending` que no caben, y lo retira cuando ya no hace falta (tiempos por defecto: 10 min sin uso).
  - QA no lo instala: su node group es fijo. `deploy-platform.sh --with-autoscaler` lo instala en QA solo para probarlo.
  - **Verificado con `LabRole` (QA, 2026-12-11):** CA registró el ASG por las etiquetas y ejecutó `SetDesiredCapacity` (3 → 4) y la terminación del nodo vacío sin errores de permisos. Tiempos en ADR-007.
- **HPA y arranque de Java (BM-35):** el chart `bm-service` fija `spec.behavior` del HPA (`hpa.behavior`). Subida con una ventana de estabilización de 180 s y como máximo 1 pod cada 60 s; la bajada mantiene los valores por defecto.
  - **Por qué (medido en QA el 2026-12-11):** una JVM gasta ≈ 1,6–1,7 vCPU al arrancar, pero antes de la readiness, y el HPA descarta esas muestras. Un reinicio de `order-command-service` sin tráfico, con la subida por defecto, se quedó en 1 réplica. El pico que cuenta llega con las **primeras solicitudes** a un pod recién arrancado, todavía sin JIT: el smoke de `up.sh` lo llevó al 150–211 % de su request (150m) durante una muestra de 15 s. Con la subida por defecto (sin estabilización, +100 % o +4 pods cada 15 s), esa única muestra lo llevó de 1 a 3 réplicas en 18 s. Cada réplica nueva gastó ≈ 1,7 vCPU al arrancar y en QA no había memoria para ella (BM-32).
  - Con el `behavior` nuevo, el mismo caso (pod en frío + smoke, 211 %) se quedó en 1 réplica. Ningún Java pasó de 1 réplica durante el arranque de `up.sh` y los 15 min siguientes.
  - Los requests de CPU no se cambian: en reposo los Java usan 7–40m y el pico es breve.
  - Con la ventana, la recomendación que se aplica es la **menor** de los últimos 180 s, así que un pico más corto no agrega réplicas; una carga sostenida sí lo hace, a razón de un pod por minuto.
- **Réplicas en PROD (BM-35, REQ-18):** `infra/helm/values/academy/profile-full.yaml`, un solo overlay que `up.sh --profile full` agrega a los values de cada servicio:
  - 2 réplicas;
  - HPA de 2 a 3: el mínimo no puede ser 1, porque REQ-18 exige ≥ 2 réplicas con PDB;
  - PDB `minAvailable: 1`;
  - reparto entre zonas con `DoNotSchedule`.

  QA mantiene 1 réplica y sin PDB. Los consumidores ya funcionan con varias réplicas sin cambios de código:
  - grupos de consumo de Kafka compartidos;
  - suscripciones MQTT `$share`;
  - estado de ofertas y trips en Postgres con `FOR UPDATE`;
  - reaper con `SKIP LOCKED`;
  - bloqueo de repartidor en Redis;
  - advisory lock de los relevos de outbox.

- **Cierre de un pod (BM-49, REQ-18):** el chart `bm-service` espera 10 s antes de avisar al proceso (`shutdown.preStopSeconds`) y le da 45 s en total (`shutdown.gracePeriodSeconds`).
  - **Por qué:** Kong Ingress Controller aplica los cambios de direcciones cada 3 s. Sin la espera, el pod ya estaba cerrado cuando Kong todavía le enviaba solicitudes.
  - **Medido en kind con `pod-recovery.sh`** (unas 30 solicitudes/s), en los rollouts de los cuatro servicios:

    | Réplicas | Espera | Errores | Racha más larga |
    |---|---|---|---|
    | 1 | 0 s | 40 de 2.354 (1,70 %) | 2,5 s |
    | 1 | 5 s | 0 de 2.758 | — |
    | 1 | 10 s | 0 de 3.372 | — |
    | 2 | 0 s | 35 de 3.065 (1,14 %) | 0,4 s |
    | 2 | 10 s | 0 de 4.157 | — |

    Al borrar un pod con 2 réplicas: 21 errores de 2.024 (1,04 %) sin la espera y 0 de 2.520 con ella.

    Bastan 5 s en local; se usan 10 porque los nodos de AWS Academy tienen menos CPU.
  - **Los 45 s** cubren la espera más el apagado: 20 s de Spring Boot o 25 s de `tracking-service`.
  - Es la acción `sleep` de Kubernetes, estable desde la 1.34, así que la imagen no necesita shell.
  - **Costo:** cada pod tarda 10 s más en cerrarse, también en los rollouts y al drenar un nodo.
  - **WebSocket de `tracking-service`:** en un rollout con 6 clientes, cada uno recibió un solo cierre (1001) y volvió a otra réplica en 0,55–0,77 s.
  - **nginx de la web:** su imagen se cierra con SIGQUIT. Terminó de enviar un archivo de 60 MB que ya había empezado y rechazó las conexiones nuevas. A un cliente lento conectado directamente al pod le faltaron los últimos 3 MB, que seguían en el búfer de red. Detrás de Kong no ocurre: lee la respuesta enseguida, y el archivo mayor pesa 1,8 MB.
- **Reparto entre zonas después de un rollout (BM-49):** `topologySpreadConstraints` lleva `matchLabelKeys: [pod-template-hash]`. Sin él, Kubernetes también cuenta los pods de la versión anterior, que luego se borran: en kind, las dos réplicas de `web` quedaron en un mismo nodo y las de `tracking-service` en una misma zona. Con él, los 15 repartos de tres rollouts de cinco servicios quedaron bien.

### Capacidad (BM-64)

Los tamaños y los límites están en `scripts/academy/cluster-size.json`. De ahí los leen `up.sh` y `capacity.mjs`.

| Perfil | min / desired / max | Memoria pedida en uso normal, calculada | Conexiones a la RDS, en el peor caso |
|---|---|---|---|
| QA (`integration`) | 3 / 3 / 3 | 78 % | 35 de 70 |
| PROD (`full`) | 6 / 6 / 7 | 55 % | 65 de 70 |

**Medido en QA (BM-65, 2027-01-02).** PROD sigue siendo un cálculo.

| Qué | Medido |
|---|---|
| Memoria pedida en todo el clúster | 77,8 % (7.688 de 9.881 MiB) |
| Memoria pedida en cada nodo | 85, 67 y 79 %, con 0 pods en `Pending` |
| `max_connections` de la RDS | 79: alcanza para QA (35) y para PROD (74 con las 9 reservadas) |
| Apicurio | 291 y 297 MiB de 512, sin reinicios |
| Arranque | `order-command-service`, 26 s; los otros de Java, 16 a 21 s; Strapi, 48 s. Sin reinicios |
| Instancias EC2 y node group | 3 instancias; `MINIMAL`, con 1 nodo no disponible como máximo |

- **El límite del 80 % es de todo el clúster, no de cada nodo.** A un nodo solo se le exige que quepan sus pods.

- **Por qué 6 nodos:** con 4, el nodo que queda en una zona no puede alojar una réplica de cada servicio y los pods con volumen. Pasó en BM-51 al drenar uno, y el cálculo lo reproduce.
- **El autoscaler no basta para eso:** la zona del nodo nuevo la elige AWS.
- **`capacity.mjs`, en CI:** renderiza los charts y los manifiestos y simula 300 repartos por caso, siempre los mismos. Falla si no cabe algo en uso normal, con `hpa-load.sh`, en un despliegue gradual o, en PROD, con todos los HPA al máximo o al drenar un nodo. Si no puede descargar un chart, termina con otro código (3) y lo dice.
- **No garantiza que nunca quede un pod en `Pending`:** con 18.000 repartos del drenado de PROD aparecieron hasta 2. Con todos los HPA al máximo son 19 de 1.800; ese caso solo informa.
- **Instancias:** antes de Terraform, `up.sh` suma las que no son de este clúster y el máximo de nodos, y se detiene si pasan de 9. El grupo se actualiza con `MINIMAL` (confirmado en QA, aunque sin actualizar ningún nodo), que retira un nodo antes de crear el nuevo: PROD llega a 8. Con la estrategia por defecto podía llegar a 11.
- **Conexiones: 3 por réplica** en los seis servicios con PostgreSQL. Strapi sigue en 5. Con 5 por réplica, PROD necesitaba 103. Se midió con 5, 4 y 3 (log de BM-64 en `docs/PROGRESS.md`).
- **El límite de la base está medido (BM-65):** admite 79 conexiones, las que se calculaban, y se dejan libres 9. `up.sh` lee `max_connections` y se detiene si no alcanza.
- **Apicurio:** 384 MiB pedidos y 512 de límite. Con 384 de límite, la misma carga llegaba a 375. En QA usó hasta 297 (BM-65).
- **El laboratorio puede parar los nodos.** En BM-65, su rol `vocareum` paró los tres recién creados y `up.sh` falló. No se sabe por qué ni si se repetirá, tampoco en PROD. Desde BM-68, `up.sh` no espera a un nodo reemplazado y guarda los datos de la parada ([registros e hipótesis](../evidence/EVIDENCE.md#parada-de-los-nodos)).

**4. Datos y mensajería in-cluster (§13.5)**

| Necesidad | Implementación |
|---|---|
| Base relacional | 1 RDS PostgreSQL 16 `db.t4g.micro` Single-AZ, 20 GiB gp3, **13 esquemas** con un rol por servicio (`infra/sql/bm-schemas.sql`), respaldos automáticos de 1 día |
| Historial de tracking | DynamoDB `bm-tracking-history` on-demand (pila persistente). `up.sh` pasa el nombre a `tracking-service` desde la salida `tracking_table`. QA y PROD de una misma cuenta comparten la tabla; los viajes no se mezclan, porque `tripId` es un UUID |
| Catálogo de respaldos | Lambda `bm-backup-manifest` (Python 3.12, rol de ejecución `LabRole`) disparada por `s3:ObjectCreated:*` en `backups/` del bucket de artefactos; escribe un manifiesto JSON (`key`, `size_bytes`, `created_at`, `environment`) en `catalog/backups/`. Base de datos Glue `bm_backups`, tabla `backup_manifests` y workgroup de Athena `bm-academy` (resultados en `athena-results/`, límite de 10 MB escaneados por consulta). Todo en la pila persistente, sin costo en reposo |
| Caché y geoíndice | Redis standalone con imagen oficial `redis:7.4-alpine` (`infra/helm/redis-standalone`) |
| Eventos y colas | Kafka Strimzi KRaft + Apicurio; RabbitMQ Cluster Operator (ADR-005) |
| MQTT | Eclipse Mosquitto 2 (ADR-006) |
| Gateway | Kong DB-less detrás de 1 NLB (ADR-010) |

- No se usan charts ni imágenes de Bitnami.

**5. Ciclo de vida efímero**

- `bootstrap.sh` crea una vez la pila persistente (ECR, S3, DynamoDB, Lambda `bm-backup-manifest`, Glue, workgroup de Athena y estado de Terraform con `use_lockfile`).
- Cada ciclo: `up.sh` → validar → grabar evidencia → `down.sh` (respaldo `pg_dump` a S3, borrado del NLB, `terraform destroy` y verificación de recursos huérfanos). Nunca se deja el clúster encendido.
- QA: `up.sh --profile integration`; PROD: `up.sh --profile full`.
- Tope interno de **USD 20** del crédito de USD 50 de cada laboratorio; `cost-meter.sh` bloquea nuevos despliegues al superar USD 18. Si un laboratorio se agota se cambia a otro: como es otra cuenta AWS, se vuelve a ejecutar `bootstrap.sh` y se vuelven a publicar las imágenes en ECR.
- La versión de EKS debe estar en soporte estándar (el soporte extendido factura USD 0,60/h).

**6. Controles compensatorios (§13.3)**

Como todos los pods podrían heredar los permisos de `LabRole`, se aplican tres medidas para no diluir el mínimo privilegio:

1. Con `enableNetworkPolicy` del VPC CNI activo, la NetworkPolicy `deny-imds-unless-aws-access` (`infra/k8s/academy/netpol-imds.yaml`) bloquea la salida a `169.254.169.254/32` para todos los pods del namespace `bm-apps` excepto los etiquetados `aws-access: "true"`: `auth-tenant-service`, `billing-sri-acl`, `ai-vision-service`, el CronJob de respaldo y `tracking-service` (DynamoDB, BM-47). Falta comprobar en QA que `tracking-service` escribe y lee la tabla con LabRole desde el pod (BM-50).
2. Los adaptadores AWS solo existen en esos componentes.
3. Los entornos no manejan datos personales reales; solo datos sintéticos y de demostración.

## Alternativas consideradas

- **Roles IAM dedicados por clúster, nodos y servicio con IRSA o EKS Pod Identity:** descartada. El laboratorio no permite crear roles, políticas ni proveedores OIDC.
- **AWS Secrets Manager con External Secrets Operator y rotación por Lambda:** descartada. Requiere un rol IRSA para el operador y no se usa en AWS Academy.
- **Servicios gestionados (Amazon MSK, ElastiCache, Amazon MQ, OpenSearch, RDS Multi-AZ con instancias por servicio):** descartada. No están disponibles en el laboratorio o su costo por hora supera el tope de USD 20.
- **Infraestructura permanente:** descartada. El plano de control EKS y el NAT Gateway facturan aunque la sesión termine (≈ USD 3,50/día) y agotarían el crédito.
- **Karpenter / EKS Auto Mode y Transit Gateway:** descartados; ver ADR-007 y ADR-008.

## Consecuencias

**Positivas**

- Todo el sistema se construye, valida y presenta dentro del laboratorio, con un gasto proyectado de ≈ USD 18,44, de un tope de 20 (Sección 4 de `docs/PROGRESS.md`).
- Los mismos contratos, imágenes y estructura hexagonal se usan en local, QA y PROD; cambiar de entorno es configuración (ADR-002).
- *Database per Service* se mantiene con aislamiento por esquema y credencial.

**Negativas**

- Los pods con `aws-access: "true"` comparten los permisos amplios de `LabRole`; el mínimo privilegio por servicio no es posible.
- Sin redundancia en datos y brokers (RDS Single-AZ, Kafka con un broker, RabbitMQ y Redis con una réplica).
- Cada ciclo reconstruye la infraestructura (≈ 25 min de `apply` + `destroy`) y pierde el estado in-cluster.
- Las restricciones del laboratorio pueden cambiar; antes de cada hito se revisa el README del Learner Lab y se registran las diferencias en `docs/PROGRESS.md`.
- La política de control de servicios (SCP) del laboratorio deniega `s3:GetBucketObjectLockConfiguration`. El recurso `aws_s3_bucket` y el data source `data "aws_s3_bucket"` del proveedor AWS de Terraform leen esa configuración en cada lectura y fallan con `AccessDenied` (observado con el proveedor 6.74.0 el 2026-12-01, BM-17). Por eso los buckets S3 (`bm-academy-tfstate-<cuenta>` y `bm-academy-artifacts-<cuenta>`) se crean con la AWS CLI en `scripts/academy/bootstrap.sh`, de forma idempotente. Terraform gestiona solo sus subrecursos (`aws_s3_bucket_versioning`, `aws_s3_bucket_public_access_block`, `aws_s3_bucket_lifecycle_configuration`) y recibe el nombre del bucket construido con el ID de cuenta.
- La Lambda `bm-backup-manifest` usa `LabRole` como rol de ejecución (`data "aws_iam_role" "lab"`), porque el laboratorio no permite crear roles. La notificación del bucket de artefactos (`aws_s3_bucket_notification`) y el `aws_lambda_permission` lo referencian por nombre y ARN construidos con el ID de cuenta, sin `aws_s3_bucket` (BM-28).
- El job `terraform` del CI (BM-27) ejecuta checkov sin `soft_fail` ni exclusiones globales. Las excepciones propias del laboratorio se suprimen una por una dentro de cada recurso con `#checkov:skip=<ID>:<motivo>`: RDS Single-AZ, sin enhanced monitoring (requiere un rol IAM), sin exportación de logs ni IAM auth y sin deletion protection; EKS con endpoint público, sin logs del plano de control ni cifrado KMS de secretos; hop limit 2 de IMDS; ECR con tags mutables y cifrado AES-256; DynamoDB sin CMK; y la Lambda sin X-Ray, DLQ, VPC, code signing ni concurrencia reservada. **checkov no escanea el módulo VPC de terceros** (`terraform-aws-modules/vpc/aws`): `.checkov.yaml` fija `download-external-modules: false`, así que solo se analiza el código del repositorio y la configuración de ese módulo queda fuera del análisis estático.
- **CI de Maven (BM-35):** el 2026-12-10 el job `affected` falló porque `@jnxplus/nx-maven` ejecutaba `mvnw help:evaluate` (para `settings.localRepository`) al calcular el grafo de Nx, y la descarga desde Maven Central falló.
  - Con `localRepoRelativePath: ".m2/repository"` en `nx.json`, el plugin ya no ejecuta Maven para el grafo. Comprobado con una opción de Maven inválida en `NX_MAVEN_CLI_OPTS`: sin la opción el grafo falla, con ella no.
  - Todos los targets `run-task` usan `-Dmaven.repo.local` con ese repositorio.
  - Los tres workflows cachean `.m2/repository` (sin los artefactos propios `ec/barriomarket`) y `~/.m2/wrapper` con `actions/cache` fijado por SHA.
  - `.mvn/maven.config` reintenta errores de red del resolver 1.9.27 de Maven 3.9.16: 5 intentos, 3 s entre ellos, también con la solicitud ya enviada, y 60 s de *timeout* de lectura.
  - `.m2/` queda fuera de git, del grafo de Nx (`.nxignore`) y del contexto de Docker (`.dockerignore`).
- La identidad de los usuarios (Amazon Cognito User Pool) vive en la pila persistente y se recrea con `bootstrap.sh` al cambiar de laboratorio: ver [ADR-014](ADR-014-identidad-amazon-cognito.md) (Propuesta). Implementación (BM-32): pool `bm-academy-users` en plan Essentials, sin costo en reposo dentro de la capa gratuita; la Lambda `bm-pre-token-generation` usa `LabRole` como rol de ejecución, igual que `bm-backup-manifest`, y Cognito la invoca por un `aws_lambda_permission` cuyo ARN se construye con el ID de cuenta para romper el ciclo pool → Lambda → client. Las contraseñas de los usuarios semilla se guardan en **SSM Parameter Store** como `SecureString` (`/barriomarket/cognito/<usuario>/password`, clave KMS administrada por AWS), porque `LabRole` lo permite (comprobado el 2026-12-10). Si un laboratorio lo negara, `bootstrap.sh` usa `~/.barriomarket/cognito-<cuenta>.env` fuera del repositorio, con permisos 600. Es una excepción acotada a la regla "Kubernetes Secrets, no Secrets Manager": los valores no llegan al clúster, solo los leen `up.sh` (para el smoke) y quien obtiene tokens a mano.
