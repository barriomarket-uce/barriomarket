# ADR-013 — Ejecución en AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-05, REQ-11, REQ-12, REQ-18, REQ-22

## Contexto

QA y PROD viven exclusivamente en AWS Academy Learner Lab; no existe otro entorno en la nube. El laboratorio impone (§13.2):

- acceso limitado a `us-east-1` (y `us-west-2`);
- imposibilidad de crear roles, usuarios, políticas IAM o proveedores OIDC; solo existen `LabRole` y `LabInstanceProfile`;
- tipos de instancia pequeños, hasta tamaño medium;
- credenciales temporales que se renuevan en cada sesión (≈ 4 h);
- recursos que siguen facturando al terminar la sesión (plano de control EKS, NAT, balanceador, RDS);
- un crédito de USD 50 por laboratorio que lo deshabilita al agotarse (hay 10 laboratorios disponibles con el mismo saldo, cada uno en una cuenta AWS distinta).

Esta decisión rige ambos entornos y es el marco del resto de ADRs.

## Decisión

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

**4. Datos y mensajería in-cluster (§13.5)**

| Necesidad | Implementación |
|---|---|
| Base relacional | 1 RDS PostgreSQL 16 `db.t4g.micro` Single-AZ, 20 GiB gp3, **13 esquemas** con un rol por servicio (`infra/sql/bm-schemas.sql`), respaldos automáticos de 1 día |
| Historial de tracking | DynamoDB `bm-tracking-history` on-demand (pila persistente) |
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

1. Con `enableNetworkPolicy` del VPC CNI activo, la NetworkPolicy `deny-imds-unless-aws-access` (`infra/k8s/academy/netpol-imds.yaml`) bloquea la salida a `169.254.169.254/32` para todos los pods del namespace `bm-apps` excepto los etiquetados `aws-access: "true"`: `tracking-service`, `billing-sri-acl`, `ai-vision-service` y el CronJob de respaldo.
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

- Todo el sistema se construye, valida y presenta dentro del laboratorio, con un gasto proyectado de ≈ USD 15,16 (Sección 4 de `docs/PROGRESS.md`).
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
- La identidad de los usuarios (Amazon Cognito User Pool) vive en la pila persistente y se recrea con `bootstrap.sh` al cambiar de laboratorio: ver [ADR-014](ADR-014-identidad-amazon-cognito.md) (Propuesta). Implementación (BM-32): pool `bm-academy-users` en plan Essentials, sin costo en reposo dentro de la capa gratuita; la Lambda `bm-pre-token-generation` usa `LabRole` como rol de ejecución, igual que `bm-backup-manifest`, y Cognito la invoca por un `aws_lambda_permission` cuyo ARN se construye con el ID de cuenta para romper el ciclo pool → Lambda → client. Las contraseñas de los usuarios semilla se guardan en **SSM Parameter Store** como `SecureString` (`/barriomarket/cognito/<usuario>/password`, clave KMS administrada por AWS), porque `LabRole` lo permite (comprobado el 2026-12-10). Si un laboratorio lo negara, `bootstrap.sh` usa `~/.barriomarket/cognito-<cuenta>.env` fuera del repositorio, con permisos 600. Es una excepción acotada a la regla "Kubernetes Secrets, no Secrets Manager": los valores no llegan al clúster, solo los leen `up.sh` (para el smoke) y quien obtiene tokens a mano.
