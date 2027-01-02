# Tablero de Avance, Trazabilidad y Control — BarrioMarket

> Tablero de control principal del monorepo **BarrioMarket / LocalDelivery Engine** (proyecto final de Programación Distribuida, UCE).
> Fuentes de verdad: `docs/architecture-proposal.md` (BM-ARCH-PROP-001) y `docs/requirements.md` (REQ-01 … REQ-25).
> Regla de oro: ningún `[REQ-XX]` se marca `[x]` sin cumplir la Definición de Hecho (Sección 6) y sin enlazar al menos un ID de evidencia registrado en `docs/evidence/EVIDENCE.md`.

---

## 1. Metadata del Proyecto

- **Documento Fuente:** Propuesta de Arquitectura v1.3 (`BM-ARCH-PROP-001`) — 28/12/2026
- **Estado Global:** H3 cerrado; Sprint 4 (H4) en curso (0/25 Requerimientos Completados). H0 cerrado sin video propio; H1 cerrado en infraestructura; H2 cerrado el 2026-12-24 (`prod-rc/01`) y H3 el 2026-12-28 (`prod-rc/06`), cada uno con su ciclo de PROD.
- **Alcance:** 13 servicios ([ADR-016](adr/ADR-016-recorte-13-servicios.md)). Existen 10, contando Kong.
- **Plataforma de ejecución:** AWS Academy Learner Lab (`us-east-1`, LabRole, crédito USD 50 por laboratorio; 10 laboratorios disponibles, ver Sección 4). QA y PROD viven aquí; no existe otro entorno en la nube.
- **Desarrollo diario:** Local con Docker Compose (`deploy/compose/`). No es un entorno de despliegue.
- **Hito en curso:** H4 — Catálogo, pagos, automatización e IA (Sprint 4, plan en [`docs/planning/sprint-4.md`](planning/sprint-4.md))
- **Rama activa:** `fix/BM-70-dispatch-latency` (PR hacia `qa`)
- **Requerimiento en curso:** REQ-04 y REQ-06 (H4). REQ-06 y REQ-11 cumplen su checkpoint de QA (BM-65). De H3 siguen abiertos en PROD REQ-15 (colas con DLQ) y REQ-18 (Payment). Ningún `[REQ-XX]` principal se marca.
- **En construcción:** BM-70, la asignación de HU-01 más rápida; medida solo en local. BM-69 (pruebas E2E, PR #72) está en `qa`. BM-65, el ciclo de QA del Sprint 4, se hizo el 2027-01-02 con `c058177` y su evidencia está en `qa` (PR #71). BM-54 a BM-64, BM-66 y BM-67 ya se probaron en QA: [qué se confirmó y qué falta en PROD](#qué-confirmó-qa-y-qué-falta-en-prod-bm-65). BM-68 (arreglos de los scripts, PR #70) está en `qa` y sin probar en AWS. Lo construido hasta H3 está validado en QA (BM-50) y en PROD (BM-51).
- **Consumo AWS Academy acumulado:** USD 4.36 (7 ciclos QA y 2 de PROD, 15.89 h, `cost-meter.sh report`; pila persistente: centavos al mes) / tope interno USD 20.00 (corte automático en USD 18.00)
- **Última Actualización:** 2027-01-02

### Decisiones pendientes

- **"App real" y apps conectadas al backend efímero:** resueltas el 2026-12-24 en [ADR-015](adr/ADR-015-apps-cliente-y-dominio.md) (BM-39).
- **Login de la web contra el Cognito real y el NLB sin HTTPS:** funciona, probado a mano en PROD (BM-51).
- **Siguen abiertas:**
  - fecha de la presentación final;
  - preguntas al profesor: qué deben mostrar los links de QA y PROD y si basta con que funcionen durante las demos;
  - dominio: pedir al profesor el CNAME en Cloudflare y verificar el DNS dinámico (enero);
  - cómo exponer MQTT a la app del repartidor;
  - decisiones de diseño marcadas como "Propuesto" o "Por decidir" en [`docs/ux/README.md`](ux/README.md);
  - lo que hay que resolver antes del ciclo de PROD de H4, en [`sprint-4.md`](planning/sprint-4.md#pendiente-antes-del-ciclo-de-prod-de-h4);
  - las del Sprint 5 y posteriores (canal del reporte diario, caso de uso de la IA, comisión, comprobante simple, dominio y HTTPS), en [`sprint-4.md`](planning/sprint-4.md#decisiones-para-más-adelante).

### Qué confirmó QA y qué falta en PROD (BM-65)

Resultados completos en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02).

| Issue | Confirmado en QA, con una réplica por servicio | Falta en PROD |
|---|---|---|
| BM-54, Kong al drenar | Solo una parte: borrar un pod de Kong detrás del NLB, con 0 errores en 2.549 solicitudes | El drenado de un nodo, que es el caso que corrige |
| BM-55 y BM-56, Strapi y `catalog-service` | Los dos arrancan y publican el catálogo por Kong. Un precio nuevo sale en 174,5 ms como máximo | El catálogo por el NLB |
| BM-57, BM-58 y BM-59, compra en varias tiendas con el catálogo real | La prueba manual, sin errores, y todas las cargas con el pedido calculado por el servidor | La compra por el NLB |
| BM-60, `inventory-service` | 0 errores al renovarlo; solo 503 al borrar su única réplica, y el stock exacto | Dos réplicas |
| BM-61 y BM-62, pagos y compra completa | 2.461 cobros bajo carga sin fallos; pedidos, stock y dinero coinciden después de cada caída | Dos réplicas y HPA a 60 escrituras/s |
| BM-63, pago y stock en la web | La prueba manual y los videos `EV-H4-01` y `EV-H4-03` | La web por el NLB |
| BM-64, capacidad | 77,8 % de memoria pedida, 0 `Pending`, 79 conexiones y las mismas contraseñas al repetir `up.sh` | 6 nodos, drenado, conexiones con el HPA y costo por hora |
| BM-66, plazos de las rutas REST | Con la RDS reiniciándose, ninguna respuesta pasó de 2,8 s | Una base congelada sigue probada solo en local |
| BM-67, scripts del ciclo | Todos se ejecutaron. `purchase-recovery.sh` necesitó el arreglo de BM-68 | Los que tienen `--profile full` |

**HU-01 no cumplió su límite en una de las dos ejecuciones** (1,275 y 0,977 s, límite de 1 s). La causa completa no está demostrada. BM-70 reduce el tiempo por pedido y falta medirlo en AWS.

### Flujo temporal de releases (2026-12-24)

El profesor no aprueba PRs durante las vacaciones. Cada hito se prueba una vez en PROD desde `qa`, la evidencia entra a `qa` y luego se cortan sus slices `release/NN-*`, congelados; el último lleva el tag `prod-rc/NN`. En enero se promueven a `main` en orden, un PR por slice. El PR #29 (H2, abierto el 2026-12-23) se cerró sin mergear; H2 se promoverá desde `release/01-h2-core` (un solo slice). Detalle en CLAUDE.md.

### Gestión del trabajo (Jira)

- **Tablero:** proyecto **BM** en https://carloz88813.atlassian.net
- **Sprint 0 (H0 — Fundación):** cerrado.
- **Sprint 1 (H1 — Plataforma AWS):** cerrado.
- **Sprint 2 (H2 — Núcleo transaccional):** cerrado el 2026-12-24 con sus 12 issues terminados.
- **Sprint 3 (H3 — Logística en vivo + web):** cerrado el 2026-12-28, con BM-37 a BM-51 terminados. Plan y corte real en [`docs/planning/sprint-3.md`](planning/sprint-3.md).
- **Sprint 4 (H4 — Catálogo, stock y pagos):** activo del 29 de diciembre de 2026 al 10 de enero de 2027, con BM-53 a BM-69. Orden, dependencias y decisiones en [`docs/planning/sprint-4.md`](planning/sprint-4.md).
- **Convención:** cada rama, PR y commit lleva la clave del issue (rama `feat/BM-23-order-command-service`, título de PR `feat(order): add command service (BM-23)`, clave al final del asunto del commit).
- **Automatización de Jira:** las reglas "PR to qa → In Review" y "PR merged to qa → Done" identifican el issue por la clave del **título** del PR, así que el título debe llevarla (por ejemplo `feat(order): add order command service (BM-23)`).
- **PR de entrega `qa → main` (BM-16):** el PR #8 se cerró sin mergear. El release de H0 + H1 se mergeó en `main` con el PR #14 (2026-12-09, *Create a merge commit*, aprobado por el profesor). Los checkpoints de PROD de REQ-18 y REQ-22 se probaron en el ciclo de PROD (BM-25); el de REQ-22 se cumplió en BM-51 y el de REQ-18 sigue abierto por Payment.

### Resumen por hito

| Hito | Nombre | Requerimientos | Completados | Cerrado (prod-rc/NN) | Promovido a main (PR) |
|---|---|---|---|---|---|
| H0 | Fundación | REQ-01, REQ-07, REQ-10, REQ-21 | 0/4 | Cerrado (sin video propio; evidencia en `EV-H1-01` y `EV-H2-01`) | #14 |
| H1 | Plataforma AWS | REQ-09, REQ-12, REQ-13, REQ-18, REQ-22 | 0/5 | Cerrado en infraestructura; en PROD se cumplen REQ-12 y REQ-13 (BM-25) y REQ-22 (BM-51), y queda pendiente REQ-18 (Payment) | #14 |
| H2 | Núcleo Transaccional | REQ-02, REQ-04, REQ-05, REQ-11, REQ-14, REQ-16, REQ-23 | 0/7 | Cerrado (prod-rc/01, 2026-12-24) | Parcial: #26 y #27; resto en release/01-h2-core (enero) |
| H3 | Logística Go | REQ-15 (+ continuación de REQ-16) | 0/1 | Cerrado (prod-rc/06, 2026-12-28) | Pendiente: release/02 a release/06 (enero) |
| H4 | Catálogo, pagos, automatización e IA | REQ-06, REQ-20, REQ-25 | 0/3 | En curso (Sprints 4 y 5) | Pendiente |
| H5 | Operación / Pruebas | REQ-03, REQ-08, REQ-17, REQ-19, REQ-24 | 0/5 | Pendiente | Pendiente |
| **Total** | | | **0/25** | | |

### Releases a PROD

| NN | Hito | Rama | Commit | Prueba PROD (commit X) | Evidencia | Tag | PR a main |
|----|------|------|--------|------------------------|-----------|-----|-----------|
| 01 | H2 | release/01-h2-core | `2ed2bb6` | 7b6f2a5 | EV-H2-01, EV-H2-04 | prod-rc/01 | pendiente (enero) |
| 02 | H3 | release/02-h3-trip-lifecycle | `bfeb0ab` | c871a47 | EV-H3-01, EV-H3-02, EV-H3-03 | — | pendiente (enero) |
| 03 | H3 | release/03-h3-grpc | `bac006d` | c871a47 | EV-H3-01, EV-H3-02, EV-H3-03 | — | pendiente (enero) |
| 04 | H3 | release/04-h3-tracking | `f841866` | c871a47 | EV-H3-01, EV-H3-02, EV-H3-03 | — | pendiente (enero) |
| 05 | H3 | release/05-h3-web | `b44c0f1` | c871a47 | EV-H3-01, EV-H3-02, EV-H3-03 | — | pendiente (enero) |
| 06 | H3 | release/06-h3-closing | `2903478` | c871a47 | EV-H3-01, EV-H3-02, EV-H3-03 | prod-rc/06 | pendiente (enero) |

Los slices 02 a 06 se probaron juntos en un solo ciclo. El tag va solo en el último.

### Log de arquitectura

- 2026-11-03: v0.1 — Documento de visión, actores, HU y DDD inicial.
- 2026-11-10: v0.5 — Matriz formal de 25 requerimientos técnicos.
- 2026-11-17: v1.0 — Aprobada propuesta de arquitectura integral y Acta de Constitución Técnica (BM-ARCH-PROP-001).
- 2026-11-17: v1.1 — Perfil AWS Academy (Capítulo 13, Anexo C, ADR-013).
- 2026-11-30: Creación de `docs/PROGRESS.md` como tablero de control del monorepo.
- 2026-11-30: Decisión — QA y PROD se despliegan exclusivamente en AWS Academy Learner Lab. Los Capítulos 1–12 de la propuesta quedan como diseño de referencia; los criterios de aceptación se miden en los entornos QA y PROD definidos en la Sección 2.
- 2026-11-30: Creada la rama `qa` desde `main` como rama de integración.
- 2026-11-30: REQ-01 (en curso, `feat/nx-workspace`) — workspace Nx 24.0.6 inicializado: `nx.json` (defaultBase `qa`, `namedInputs.production` sin tests ni `*.md`), estructura base (`apps/`, `libs/contracts/`, `infra/`, `deploy/compose/`, `scripts/academy/`, `tools/`, `docs/adr/`, `docs/evidence/`), toolchains fijados (`.nvmrc` 22, `.java-version` 21, `.python-version` 3.12, `go.work` 1.23), `.dockerignore` del §9.3 y commitlint + Husky. Decisión: `@nx-go/nx-go`, `@jnxplus/nx-maven` y `@nxlv/python` quedan instalados pero se registran en `nx.json` con el primer servicio de cada lenguaje (requieren `go`, `pom.xml` raíz y `pyproject.toml`).
- 2026-11-30: REQ-07 (en curso, `ci/github-actions-nx-affected`) — CI con `nx affected` y commitlint en PRs hacia `qa` y `main`; los setups de los demás lenguajes (Java, Go, Python) se difieren hasta el primer servicio de cada uno.
- 2026-11-30: REQ-21 (en curso, `docs/adr-and-conventions`) — ADR-001 a ADR-013 registrados en `docs/adr/`, redactados según la implementación en AWS Academy (las opciones del diseño de referencia quedan como alternativas descartadas); ADR-007 pasa a "Managed Node Group con HPA" y ADR-008 a "1 VPC en 2 AZ con 1 NAT Gateway". Convención de idioma definida: commits, PRs, ramas, código, comentarios, logs y README en inglés; `docs/`, CLAUDE.md y ADRs en español. Agregados `docs/evidence/EVIDENCE.md` y `.github/pull_request_template.md`.
- 2026-11-30: v1.2 — Propuesta de arquitectura alineada con AWS Academy Learner Lab (`docs/proposal-v1.2`): se elimina la distinción "Perfil Objetivo / Perfil AWS Academy" y se definen los entornos Local, QA (`--profile integration`) y PROD (`--profile full`). Objetivos (§1.4) iguales a las verificaciones de `docs/requirements.md`; matriz del Capítulo 2 sin columna de equivalencias y con las mismas verificaciones QA/PROD; Capítulos 7 y 8 reescritos según ADR-007, ADR-008 y ADR-013 (1 RDS con 13 esquemas, respaldos de 1 día + `pg_dump`, on-premise simulado, 1 VPC en 2 AZ, Managed Node Group + HPA, LabRole, Kubernetes Secrets, Kong detrás de 1 NLB); §12.3 igual al `ci.yml` real, sin OIDC, con aprobación de `qa → main` por protección de rama (1 aprobación del profesor) y despliegue manual a PROD; carga de 500 RPS, soak y dispatch solo en Local; Capítulo 13 renombrado "Plataforma de ejecución en AWS Academy Learner Lab"; Anexo C renombrado "Artefactos de despliegue en AWS Academy". El relevo del outbox queda como decisión abierta (ADR-003) y el mTLS con Linkerd fuera de alcance. Eliminadas las figuras de Transit Gateway, VPN on-premise y perímetro con Cloudflare.
- 2026-11-30: Diagramas pendientes de regenerar en `docs/architecture-proposal.md` (v1.2): Figura 1 — Context Map (§3.4); Figura 2 — Casos de uso general (§4.1); Figura 3 — Secuencia HU-01 (§4.2); Figura 4 — Secuencia HU-02 (§4.3); Figura 5 — Flujo HU-03 / SRI ACL (§4.4); Figura 6 — CQRS y outbox en Core Order (§5.2); Figura 7 — Topología de comunicación (§6.2); Figura 8 — Capa anticorrupción SRI (§10.3); Figura 9 — Workflow n8n HU-03 (§11.2); Figura 10 — Pipeline CI/CD (§12.3); Figura 11 — Red de QA y PROD en 1 VPC / 2 AZ (§13.6); Figura 12 — Bucles Local / QA / PROD (§13.8).
- 2026-11-30: REQ-01 (en curso, `build/nx-cloud-module-boundaries`) — Caché remoto en **Nx Cloud**: `nxCloudId` en `nx.json`; en `ci.yml`, token `read-write` (`NX_CLOUD_ACCESS_TOKEN`) solo en los push a `qa`/`main` y token `read-only` (`NX_CLOUD_ACCESS_TOKEN_READ_ONLY`) en los PRs, ambos como secretos del repositorio; acceso sin autenticar en solo lectura. Se descarta el bucket S3 de la pila persistente porque las credenciales de AWS Academy duran ≈ 4 h y el CI perdería acceso a la caché (ADR-001, Alternativas). Límites de módulo: `eslint.config.mjs` (flat config) con `@nx/enforce-module-boundaries` en `error`; cada `scope:<dominio>` del §9.1 solo depende de sí mismo, de `scope:shared` y de `type:contracts`; `scope:shared` solo de `scope:shared` y `type:contracts`; `type:contracts` de nada. Dependencias fijadas con `-E`: `@nx/eslint-plugin` 24.0.6, `eslint` 10.16.0, `@eslint/js` 10.0.1 (ESLint 10 ya no lo incluye), `typescript-eslint` 8.74.0, `typescript` 6.0.3 y `eslint-config-prettier` 10.1.9. Las convenciones de tags quedan documentadas en ADR-001.
- 2026-12-01: H0 cerrado sin video propio (`docs/BM-15-close-h0`). Con el grafo Nx aún vacío, un video de H0 no demostraría `nx affected`, ECR ni las reglas de arquitectura. La evidencia se reasigna: REQ-01 y REQ-07 → `EV-H1-01` (CI y publicación a ECR con proyectos reales); REQ-10 y REQ-21 → `EV-H2-01` (ArchUnit/go-arch-lint y OpenAPI con los primeros servicios). Se elimina `EV-H0-01` del índice de evidencias. Ningún `[REQ-XX]` se marca todavía.
- 2026-12-01: Adopción de Jira — proyecto BM en https://carloz88813.atlassian.net. Sprint 0 (H0) cerrado; Sprint 1 activo (H1 + 2 microservicios). Cada rama, PR y commit lleva la clave del issue (CLAUDE.md, "Flujo de Git").
- 2026-12-01: PR de entrega `qa → main` (BM-16) abierto, pendiente de la aprobación del profesor (protección de rama). Hito en curso: H1 — Plataforma AWS.
- 2026-12-01: REQ-09, REQ-12 y REQ-13 (en curso, `infra/BM-17-persistent-stack`) — Pila persistente aplicada en AWS Academy con `scripts/academy/bootstrap.sh`: 14 repositorios ECR `barriomarket/*` (escaneo on-push, retención de 5 imágenes), bucket `bm-academy-artifacts-<cuenta>` (versionado, sin acceso público, `backups/` expira a 30 días y sus versiones no actuales a 7) y tabla DynamoDB `bm-tracking-history` (PAY_PER_REQUEST, TTL `expiresAt`, PITR). Estado de Terraform en `bm-academy-tfstate-<cuenta>` (versionado, sin acceso público) con backend S3 y `use_lockfile=true`; un `terraform plan` posterior no muestra cambios. La pila se divide en `versions.tf`, `variables.tf`, `main.tf` y `outputs.tf` (outputs `ecr_registry`, `ecr_repository_urls`, `artifacts_bucket`, `tracking_table`); `.terraform.lock.hcl` versionado con checksums de windows_amd64, linux_amd64, darwin_amd64 y darwin_arm64. **Restricción del laboratorio:** la SCP del Learner Lab deniega `s3:GetBucketObjectLockConfiguration`, que `aws_s3_bucket` y `data "aws_s3_bucket"` leen en cada refresco (AccessDenied con el proveedor AWS 6.74.0). Decisión: los buckets se crean con la AWS CLI en `bootstrap.sh` (idempotente) y Terraform gestiona solo versionado, bloqueo de acceso público y lifecycle, con el nombre construido desde el ID de cuenta. Registrado en ADR-013 (Consecuencias) y en el Anexo C.2 de la propuesta. Se agrega el tipo `infra` a commitlint (`commitlint.config.mjs`) para los commits de las ramas `infra/*`.
- 2026-12-01: REQ-12, REQ-13, REQ-18 y REQ-22 (en curso, `infra/BM-18-BM-19-ephemeral-stack`): pila efímera y scripts del ciclo. `infra/terraform/envs/academy-ephemeral/` (`versions.tf`, `variables.tf`, `network.tf`, `eks.tf`, `rds.tf`, `outputs.tf`; `.terraform.lock.hcl` multiplataforma con aws 6.74.0 y random 3.9.1) según el Anexo C.3, sin recursos IAM (solo `data "aws_iam_role" "lab"`) y sin `aws_s3_bucket`. `infra/sql/bm-schemas.sql` (C.4) y `scripts/academy/up.sh`, `down.sh` y `cost-meter.sh` (C.8.2–C.8.4). `up.sh` acepta `--profile integration|full` e `--infra-only`; detecta la versión de EKS con `aws eks describe-cluster-versions --version-status STANDARD_SUPPORT` (1.37 el día del ciclo) y guarda las variables del ciclo en `cycle.auto.tfvars` (ignorado por git) para que `down.sh` destruya con los mismos valores. Mientras no existan `deploy-platform.sh` (BM-20), el CronJob de respaldo, el chart `bm-service` y sus values (BM-21) ni el smoke de k6, `up.sh` se salta esos pasos con un aviso. `down.sh` funciona sin plataforma y sin estado, y verifica recursos huérfanos (EKS, EC2, RDS, NAT, EIP, EBS, VPC, LB, ENI); `cost-meter.sh` usa `strftime` de awk si está disponible y si no, `date`, y agrega `is-open` para que `up.sh` retome la sesión abierta al reintentar. **Ciclo QA real (sesión 1):** `terraform apply` de 29 recursos en 18 min 36 s, 2 nodos t3.medium `Ready` en `us-east-1a`/`us-east-1b`, 14 Kubernetes Secrets en `bm-apps` y la consulta de verificación devolvió 13 esquemas; `down.sh` destruyó todo en 6 min 51 s sin recursos huérfanos; costo estimado USD 0.13 (0.59 h). Ninguna restricción de la SCP ni de LabRole bloqueó EKS, los add-ons ni RDS. **Decisiones:** (1) `bm-schemas.sql` se ejecuta en un Job de Kubernetes (ConfigMap con el SQL y Secret con las contraseñas) en lugar de `kubectl run -i`, que en Windows depende del adjunto de stdin; (2) en RDS PostgreSQL 16.13, `createrole_self_grant` no crea la membresía del creador y `CREATE SCHEMA ... AUTHORIZATION` falla con "must be able to SET ROLE", así que `bm_create_service_schema` concede `GRANT <rol> TO current_user WITH SET TRUE, INHERIT TRUE` (C.4 actualizado). Observación: el kubectl local (1.34) queda 3 versiones menores por debajo del clúster; funcionó para este ciclo, pero conviene actualizarlo.
- 2026-12-01: REQ-14, REQ-15, REQ-17, REQ-18 y REQ-22 (plataforma) y REQ-07 y REQ-09 (publicación a ECR), en curso (`infra/BM-20-BM-21-platform-and-chart`). **BM-20 — plataforma in-cluster (Anexo C.5):** `infra/k8s/academy/` (`kafka.yaml`, `rabbitmq.yaml`, `mosquitto.yaml`, `apicurio.yaml`, `netpol-imds.yaml`, `backup-cronjob.yaml`), chart interno `infra/helm/redis-standalone` (imagen oficial `redis:7.4-alpine`), values `infra/helm/values/academy/kong.yaml` y `kube-prometheus-stack.yaml`, y `scripts/academy/deploy-platform.sh` (idempotente, `--profile integration|full`, exige Helm 4, StorageClass `gp3` por defecto y metrics-server; reutiliza las contraseñas de Mosquitto y Grafana si sus Secrets ya existen; en QA el proxy de Kong es `ClusterIP` y en PROD va detrás del NLB; al final imprime los requests de memoria por namespace frente a la memoria asignable). **Versiones fijadas** (Kubernetes 1.37, Helm 4): metrics-server chart 3.14.0 (app 0.9.0), Strimzi 1.3.1 (OCI `quay.io/strimzi-helm`), RabbitMQ Cluster Operator 2.23.3 (manifiesto de la release, no `latest`), Kong chart 3.4.1 (Kong 3.9), kube-prometheus-stack 94.4.0 (Prometheus Operator 0.95.2); imágenes `eclipse-mosquitto:2.1.4-alpine`, `apicurio/apicurio-registry:3.3.6`, `postgres:16-alpine` y `amazon/aws-cli:2.43.1`. Ningún chart ni imagen de Bitnami. **Decisión:** desde Strimzi 1.0 la única API soportada es `kafka.strimzi.io/v1`; `kafka.yaml` la usa y quita las anotaciones `strimzi.io/kraft` y `strimzi.io/node-pools` del C.5.1 (KRaft y node pools ya son obligatorios). **Presupuesto de memoria QA (§13.4, requests):** sistema EKS ≈ 0,85 GiB (estimado), metrics-server 200 MiB, Kafka 768 MiB + Topic Operator 192 MiB + Strimzi 256 MiB, RabbitMQ 512 MiB + operador 128 MiB, Apicurio 320 MiB, Redis 300 MiB, Mosquitto 32 MiB, Kong 320 MiB, observabilidad ≈ 1.010 MiB → **≈ 4,8 GiB** con el sistema; con 2 microservicios Java (384 MiB c/u) **≈ 5,5 GiB de ≈ 6,4 GiB asignables** (margen ≈ 14%). Para llegar a ese margen, Kafka pide 768 MiB (límite 1 GiB, heap 512 MiB), el operador de Strimzi 256 MiB (límite 384 MiB) y el de RabbitMQ 128 MiB (el manifiesto oficial pide 500 MiB). **maxPods:** `eks.tf` no fijaba `maxPods`, así que AL2023 usaba el límite por ENI (17 pods por t3.medium) aunque el VPC CNI tenga prefix delegation; la plataforma ocupa ≈ 26 de los 34 pods de QA. El launch template agrega un `NodeConfig` de nodeadm (MIME `application/node.eks.aws`) con `kubelet.config.maxPods: 110` (variable `node_max_pods`), el valor recomendado con prefix delegation para instancias de menos de 30 vCPU. Se usa `kubelet.config.maxPods` y no `maxPodsExpression`: nodeadm sigue calculando `kubeReserved` con el valor por ENI (442 MiB), acorde con la densidad real (≈ 15–20 pods por nodo), mientras que con `maxPodsExpression` reservaría 1.465 MiB por nodo y la plataforma ya no cabría en QA. Se comprueba en vivo con `kubectl get node -o jsonpath='{.items[*].status.allocatable.pods}'` (debe mostrar `110 110`). **BM-21 — chart y publicación (C.6, C.9):** `infra/helm/bm-service` (Deployment, Service, HPA y PDB opcionales, label `aws-access`, probes de readiness, liveness y startup configurables por HTTP o TCP, `values.schema.json`, reparto entre zonas y escenarios `ci/` para lint y template) y `.github/workflows/academy-publish.yml` (`workflow_dispatch` con `projects` y `tag`, credenciales temporales del laboratorio como secretos, `sts get-caller-identity` antes de publicar, buildx con QEMU y `nx run-many`/`nx affected -t docker-push`). **Decisión:** el tag por defecto es el SHA corto (C.9 usaba el SHA completo), el mismo que despliega `up.sh`. **Validación estática:** `helm lint` y `helm template` (Helm 4.3.2) de ambos charts; kubeconform 0.8.0 en modo estricto con los esquemas de Kubernetes 1.37.0 y los CRDs de Strimzi `v1` y RabbitMQ: 180 recursos válidos (manifiestos y charts renderizados con las versiones fijadas); actionlint 1.7.12 y shellcheck 0.11.0 sin hallazgos; `bash -n` del script; `terraform validate` de la pila efímera. Sin ciclo en AWS en este PR: la prueba en vivo es BM-22.
- 2026-12-01: Presupuesto real del laboratorio: el crédito de cada Learner Lab es **USD 50** (no USD 100). El tope interno sigue en USD 20 por laboratorio, con corte automático en USD 18. Hay 10 laboratorios disponibles con el mismo saldo; cambiar de laboratorio implica una cuenta AWS nueva, por lo que hay que volver a ejecutar `bootstrap.sh` y volver a publicar las imágenes en ECR. Corregido en CLAUDE.md, en `docs/requirements.md`, en la propuesta (§1.9, §13.1, §13.2, §13.7, §13.11 y C.10) y en ADR-013.
- 2026-12-01: REQ-12, REQ-13, REQ-14, REQ-15, REQ-17, REQ-18 y REQ-22 (en curso, `infra/BM-22-first-qa-cycle`) — **Primer ciclo QA con la plataforma in-cluster completa (sesión 2)** y evidencia [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing). `up.sh --profile integration`: `terraform apply` de 29 recursos en 21 min 13 s, esquemas y Secrets en 1 min 16 s (13 esquemas); `deploy-platform.sh` necesitó 3 correcciones de implementación y 4 ejecuciones (idempotente) hasta el `[OK]`. **Correcciones (BM-20):** (1) RabbitMQ Cluster Operator 2.23.3 → **2.21.1**: desde la 2.22.0 el manifiesto de la release trae webhooks cuyos certificados emite cert-manager (`Certificate`/`Issuer` y un volumen con el Secret del webhook), que no forma parte de la plataforma, y el pod quedaba en `ContainerCreating`; 2.21.1 es la última versión sin esa dependencia (decisión: no agregar cert-manager para no sumar 3 pods al presupuesto de QA). (2) Apicurio Registry 3.3.6 expone la salud en la interfaz de administración de Quarkus (`:9000/health/ready` y `/health/live`), no en el puerto 8080; las probes devolvían 404 y el contenedor se reiniciaba (`apicurio.yaml` agrega el puerto `management` y apunta las probes a él). (3) Grafana 13 y sus dos sidecars `k8s-sidecar` 2.x terminaban en `OOMKilled` con límites de 256 MiB y 96 MiB: límites a 512 MiB y 256 MiB. **Validado en vivo:** 2 nodos `Ready` (v1.37.1) en `us-east-1a` y `us-east-1b` con `allocatable.pods` = 110 cada uno (el `NodeConfig` de nodeadm funciona) y 3.293 MiB asignables por nodo; 26 pods en `Running` sin reinicios; `bm-kafka` Ready (Kafka 4.3.2, KRaft) con `order-ready-topic` (6 particiones), `order-events` (6) y `billing-events` (3) Ready; `bm-rabbitmq` `AllReplicasReady`; Mosquitto publica y entrega un mensaje en `bm/test/qa` con el usuario del Secret desde un pod temporal; Redis `PONG`; Apicurio `UP`; Kong 3.9.5 responde `404 no Route matched with those values` por `port-forward` (proxy `ClusterIP`); `kubectl top` con metrics-server; Grafana 13.3.2 accesible por `port-forward`; Job manual desde el CronJob `pg-backup` (pod `aws-access: "true"`, credenciales de LabRole por IMDS) dejó `backups/<fecha>/barriomarket.dump` en el bucket de artefactos, y `down.sh` repitió el respaldo previo al destroy. `down.sh`: 29 recursos destruidos, 9 min 16 s, **sin recursos huérfanos**. Duración del ciclo 1 h 27 min, **USD 0.32** (1.45 h). **Memoria real medida (QA, sin microservicios):** requests por namespace — `kube-system` 1.012 MiB (sistema EKS ≈ 0,8 GiB + metrics-server), `bm-messaging` 2.080 MiB, `bm-observability` 960 MiB, `bm-edge` 320 MiB, `bm-data` 300 MiB, `rabbitmq-system` 128 MiB → **4.800 MiB de 6.588 MiB asignables (73%)**, igual al presupuesto del §13.4; uso real (`kubectl top`) 2.912 MiB en pods y nodos al 59% y 74%. Grafana usaba 292 MiB y cada sidecar ≈ 80 MiB, por encima de sus requests (128 y 32 MiB): **ajuste** de requests a 320 MiB y 96 MiB (límites sin cambios), con lo que la plataforma pide **5.120 MiB (≈ 5,0 GiB) de 6.588 MiB (≈ 6,4 GiB)**. **Quedan 1.468 MiB (≈ 1,4 GiB) para microservicios en QA:** los 2 primeros servicios Java (384 MiB c/u) dejan 700 MiB libres (≈ 11% de margen); un tercer servicio Java ya no cabría con margen, así que los hitos siguientes desplegarán en QA solo el subconjunto del hito. El kubectl local ya es 1.37.3, igual que el clúster (cierra la observación de la sesión 1). Ningún `[REQ-XX]` se marca: faltan los checkpoints de PROD; el video no cubre REQ-01, REQ-07 ni REQ-09 (aún no hay proyectos ni imágenes en ECR), que siguen pendientes de evidencia.
- 2026-12-09: Replanificación (metadata de este tablero). El PR #8 `qa → main` (BM-16) se cerró sin mergear: entregar H0 por separado no aportaba evidencia, porque el grafo Nx sigue vacío y la publicación a ECR no tiene proyectos reales. **Decisión:** al cerrar H1 se abre un solo PR de release `qa → main` con H0 + H1. Los checkpoints de PROD de REQ-18 y REQ-22 (réplicas + PDB, HPA de 1 a 3 réplicas, node group de 3 a 4) necesitan servicios reales, así que se validan con los servicios de H2 en el ciclo de PROD (BM-25). El Sprint 1 queda solo con tareas de H1; BM-25 y BM-26 pasan al Sprint 2 y `order-command-service` llega en H2 (BM-23).
- 2026-12-09: REQ-13 (en curso, `infra/BM-27-BM-28-terraform-ci-lambda-athena`) — **BM-27, CI de Terraform.** Nuevo job `terraform` en `.github/workflows/ci.yml`. Siempre informa estado, para que el check no quede pendiente en los PRs que no tocan Terraform; un filtro de rutas dentro del job (`dorny/paths-filter`) ejecuta los pasos solo si cambian `infra/terraform/**`, `infra/lambda/**`, `.tflint.hcl`, `.checkov.yaml` o el propio workflow. Pasos: `terraform fmt -check -recursive`; `terraform init -backend=false` y `validate` en las dos pilas; tflint con el ruleset de AWS (`.tflint.hcl`); pytest de la Lambda; y checkov sobre `infra/terraform` (`.checkov.yaml`). **Versiones fijadas:** actions por SHA de commit (checkout v7.0.1, paths-filter v4.0.3, setup-terraform v4.0.1, setup-tflint v6.3.2, setup-python v7.1.0), Terraform 1.14.3, tflint v0.66.0, ruleset AWS 0.50.0 y checkov 3.4.14. checkov corre en un virtualenv propio porque fija versiones de dependencias que chocan con pytest 9. **Sin `soft_fail` ni exclusiones globales.** Correcciones: una regla de lifecycle de todo el bucket aborta subidas multipart incompletas y RDS copia tags a los snapshots. Las excepciones propias de AWS Academy se suprimen una por una dentro de cada recurso con `#checkov:skip=<ID>:<motivo>`: EKS con endpoint público, sin logs del plano de control ni cifrado KMS de secretos; hop limit 2 de IMDS; zonas de disponibilidad sin fijar por nombre; RDS Single-AZ, sin enhanced monitoring (requiere un rol IAM), sin exportación de logs, query logging, IAM auth, deletion protection ni Performance Insights; egress del SG de RDS; ECR con tags mutables y cifrado AES-256; DynamoDB sin CMK; log group de la Lambda sin KMS y con retención corta; y la Lambda sin X-Ray, DLQ, VPC, KMS para variables, code signing ni concurrencia reservada. **checkov no escanea el módulo VPC de terceros** (`terraform-aws-modules/vpc/aws`) porque `.checkov.yaml` fija `download-external-modules: false`; tflint tampoco entra en módulos de registro (`call_module_type = "local"`). Validación local: `fmt` y `validate` de las dos pilas sin errores, tflint sin hallazgos y checkov con 52 checks pasados, 0 fallidos y 52 suprimidos (24 suppressions; las 2 de ECR se cuentan en cada uno de los 14 repositorios). Registrado en ADR-013 (Consecuencias).
- 2026-12-09: REQ-12 (en curso, `infra/BM-27-BM-28-terraform-ci-lambda-athena`) — **BM-28, Lambda y Athena en la pila persistente** (sin costo en reposo), aplicados con `bootstrap.sh`: 7 recursos creados y 1 modificado (lifecycle del bucket). **Ni la SCP ni LabRole bloquearon Lambda, Glue ni Athena.**
  - Lambda `bm-backup-manifest`: Python 3.12, arm64, 128 MB. Usa `LabRole` como rol de ejecución (`data "aws_iam_role" "lab"`, sin crear roles) y su código está en `infra/lambda/backup-manifest/` (dominio puro en `manifest.py`, adaptador S3 en `handler.py`, 11 pruebas con pytest). La dispara `s3:ObjectCreated:*` con prefijo `backups/` del bucket de artefactos y escribe un manifiesto JSON de una línea (`key`, `size_bytes`, `created_at`, `environment`) en `catalog/backups/<ruta con / como __>.json`. Las claves del manifiesto coinciden exactamente con las columnas de Glue, y una prueba lo verifica.
  - Notificación del bucket y `aws_lambda_permission` por nombre y ARN, sin `aws_s3_bucket` (restricción de la SCP).
  - Glue: base de datos `bm_backups` y tabla `backup_manifests` (JSON SerDe) sobre `catalog/backups/`.
  - Athena: workgroup `bm-academy` con configuración forzada, resultados en `athena-results/` (SSE-S3), métricas de CloudWatch y un límite de 10 MB escaneados por consulta.
  - Lifecycle: `catalog/backups/` expira a los 30 días, igual que `backups/`, para que no queden manifiestos de respaldos borrados; `athena-results/` expira a los 7 días.
  - El entorno del manifiesto sale del metadato `environment` del objeto. El CronJob `pg-backup` ahora lo envía (`--metadata environment=${ENVIRONMENT}`) y `up.sh` agrega `ENVIRONMENT` (`qa` o `prod` según el perfil) al Secret `db-backup`. **Validado en el ciclo QA del 2026-12-10 (BM-30).**
  - **Evidencia:** salida de terminal de la prueba en vivo del 2026-12-09 (BM-28), resumida y sin el ID de cuenta: `aws s3 cp test.txt s3://<bucket>/backups/bm27-28-smoke/test.txt --metadata environment=qa` → `catalog/backups/bm27-28-smoke__test.txt.json` (116 B) con `{"key":"backups/bm27-28-smoke/test.txt","size_bytes":40,"created_at":"2026-12-10T00:22:48.704Z","environment":"qa"}`; `aws athena start-query-execution --work-group bm-academy` con `SELECT key, size_bytes, created_at, environment FROM bm_backups.backup_manifests WHERE key LIKE 'backups/bm27-28-smoke/%'` → `SUCCEEDED`, 116 bytes escaneados, 506 ms, 1 fila `backups/bm27-28-smoke/test.txt | 40 | 2026-12-10T00:22:48.704Z | qa`, resultado en `athena-results/<query-id>.csv`. No hay video de esta prueba: la demostración en video de Lambda y Athena se hará en el ciclo de PROD (BM-25).
  - Registrado en ADR-013 (tabla de datos, ciclo de vida y Consecuencias).
- 2026-12-09: **Release H0 + H1 mergeado en `main`** (PR #14, *Create a merge commit*, aprobado por el profesor). Épicas BM-4 y BM-5 cerradas en Jira. Ningún `[REQ-XX]` se marca: los checkpoints de PROD se validan con los servicios de H2 en el ciclo de PROD (BM-25). `main` tiene protección de rama: 1 aprobación y los checks `affected`, `commitlint` y `terraform`.
- 2026-12-10: **Inicio del Sprint 2 (H2 — Núcleo transaccional)**, del 10 al 23 de diciembre de 2026, con BM-23 (`order-command-service`), BM-24, BM-25 (ciclo de PROD con los servicios de H2) y BM-26. Las reglas de Jira "PR to qa → In Review" y "PR merged to qa → Done" identifican el issue por la clave del título del PR. **Pendientes del sprint:**
  - ~~Validar en el próximo ciclo QA el metadato `environment` del CronJob de respaldo y de `up.sh` (BM-28).~~ Cerrado en BM-30 (2026-12-10).
  - ~~Medir `up.sh --profile integration` de corrido en menos de 45 min (REQ-13).~~ Cerrado en BM-30: 32 min 56 s.
  - En QA solo quedan ≈ 1,4 GiB para microservicios: caben 2 servicios Java de 384 MiB y `fleet-dispatch-engine` (64 MiB); quedan 636 MiB (BM-24).
- 2026-12-10: REQ-02, REQ-04, REQ-10, REQ-11, REQ-16 y REQ-21 (en curso, `feat/BM-23-order-command-service`) — **BM-23, `order-command-service`**, primer microservicio del monorepo.
  - **Nx + Maven:**
    - `pom.xml` raíz `ec.barriomarket:barriomarket-parent` (parent `spring-boot-starter-parent` 3.5.16, la última OSS de 3.x), con un solo módulo.
    - Maven Wrapper 3.3.4 (*only-script*) con Maven 3.9.16; `mvnw` con bit ejecutable y LF, `mvnw.cmd` con CRLF.
    - `@jnxplus/nx-maven` 2.3.0 registrado en `nx.json` y compatible con Nx 24.0.6: `nx show project order-command-service` lista el proyecto con sus targets.
  - **Hallazgos del plugin:**
    1. Con `project.json` no infiere targets, así que `project.json` define `build`, `test`, `integration-test`, `docker-build` y `docker-push`. Los de Maven van encadenados (`test` depende de `build` e `integration-test` de `test`) y cada uno tiene sus outputs: el jar, `surefire-reports` y `failsafe-reports`.
    2. Sin `graphOptions.skipProjectWithoutProjectJson`, el pom raíz sería un proyecto Nx en `.` afectado por cualquier cambio del repo. La opción lo deja fuera.
    3. Para calcular el grafo ejecuta `mvnw help:evaluate`, así que necesita Java. Por eso `academy-publish.yml` también instala Java con `actions/setup-java`.
    4. En una consola con `NoDefaultCurrentDirectoryInExePath=1`, cmd no encuentra `mvnw.cmd` en el directorio actual y el plugin falla: hay que quitar esa variable.
  - **Decisión (YAGNI):** no se crean `libs/java/shared-kernel` ni un `outbox-starter`, porque tendrían un único consumidor; se extraerán cuando llegue el segundo servicio Java.
  - **Arquitectura hexagonal** (`ec.barriomarket.order`):
    - `domain`: agregado `Order` con la máquina de estados completa del ADR-003 y versión para el bloqueo optimista; `Money` en USD con escala 2 y redondeo HALF_EVEN; `OrderPricingPolicy` (total = Σ líneas + envío − descuento, nunca negativo); eventos como *records*.
    - `ports` (5 casos de uso de entrada, `OrderRepository` y `DomainEventPublisher`).
    - `application`: un servicio por caso de uso, sin Spring.
    - Adaptadores REST, JPA y de mensajería, y en `adapters/config` decoradores transaccionales con `TransactionTemplate` (READ COMMITTED).
  - **Transactional Outbox:** cierra la decisión abierta de ADR-003; detalle en el ADR y en el §5.2.
    - El evento se guarda en `order_write.outbox_events` como JSON de Avro. Se agrega la columna `correlation_id`, que el relevo envía como cabecera.
    - El relevo es un *poller* que toma `pg_try_advisory_xact_lock`, envía el lote sin bloquear, hace `flush()` y marca hasta el primer fallo.
    - Deja de enviar si un `send()` falla de inmediato, para que el peor caso sea un solo `max.block.ms`.
    - `delivery.timeout.ms` 15 s + `max.block.ms` 5 s < 30 s de transacción, validado al arrancar.
    - Limpieza a 7 días; métricas `outbox_backlog_events` y `outbox_publish_latency_seconds`. La readiness no incluye Kafka.
  - **Avro:**
    - 5 esquemas en `libs/contracts/avro/order` (namespace `ec.barriomarket.order.events.v1`): los campos del §6.4 más `orderVersion`, y montos como texto decimal.
    - Generación con `avro-maven-plugin` 1.11.5, la versión de Avro de Confluent 7.9.
    - Serializer `io.confluent:kafka-avro-serializer` 7.9.9 contra `/apis/ccompat/v7` de Apicurio, con `TopicRecordNameStrategy`, `auto.register.schemas=true` y `avro.use.logical.type.converters=true`.
    - Se excluyen dos dependencias del serializer: `kafka-clients` (manda la versión de Boot, 3.9.2) y `swagger-annotations` 2.1.10, que duplicaba las clases de `swagger-annotations-jakarta` de springdoc y hacía fallar `/v3/api-docs` con `NoSuchMethodError`.
  - **REST:**
    - Endpoints `POST /api/v1/orders` (201 + `Location`), `/{id}/payment-confirmation` (interino hasta `PaymentCaptured`), `/{id}/acceptance`, `/{id}/ready` y `/{id}/cancellation`, sin endpoints GET.
    - El tenant y el cliente llegan por `X-Tenant-Id` y `X-Customer-Id`, resueltos en `RequestContextResolver`, que REQ-05 cambiará a claims JWT.
    - `X-Correlation-Id` se propaga al MDC y a las cabeceras Kafka. Los errores siguen RFC 9457: 400, 404 y 409.
    - `openapi.yaml` (OpenAPI 3.1, springdoc 2.8.17) va versionado en `apps/order-command-service/` según el §6.4, no en `libs/contracts/`.
  - **Configuración:** perfiles `local` (`sslmode=disable`, logs de texto) y `academy` (`sslmode=require`, logs JSON ECS); Hikari con 5 conexiones; Flyway con `create-schemas=false` y `ddl-auto=validate`.
  - **Versiones fijadas:** Spring Boot 3.5.16 (Hibernate 6.6.53, Flyway 11.7.2, kafka-clients 3.9.2, Testcontainers 1.21.4), ArchUnit 1.5.1, `actions/setup-java` v6.3.0 por SHA, e imágenes `eclipse-temurin:21.0.13.1_2-jdk-alpine` y `-jre-alpine`, `postgis/postgis:16-3.5-alpine`, `apache/kafka:4.3.2`, `apicurio/apicurio-registry:3.3.6` y `redis:7.4-alpine`.
    - Testcontainers 1.21.4 funcionó con Docker Desktop (Engine 28.5.2, API 1.51), así que no hubo que subirlo.
  - **Validación local:**
    - `./mvnw verify`: 201 pruebas unitarias (máquina de estados parametrizada con 120 casos, invariantes, `OrderPricingPolicy`, servicios con *fakes*, ida y vuelta Avro ↔ JSON, relevo con producer simulado, `@WebMvcTest` del controlador y 8 reglas de ArchUnit) y 10 pruebas de integración con Testcontainers (migraciones, repositorio y conflicto de versión, atomicidad del outbox, relevo leído con `KafkaAvroDeserializer` desde Apicurio, flujo REST hasta Kafka y drift de OpenAPI).
    - `npx nx affected -t lint test integration-test build --base=origin/qa`: OK en 1 min 8 s.
    - `docker compose --profile infra --profile apps up`: los 13 esquemas creados, la app `healthy` y arranque en 5,4 s.
    - 200 flujos REST completos dejaron 800 eventos publicados: 200 en `order-ready-topic` y 600 en `order-events`, backlog 0, latencia del outbox media 0,27 s y máxima 1,03 s, y 4 *subjects* en Apicurio.
    - **RSS medido** con límite de 512 MiB: en reposo 302 MiB (`docker stats` 278 MiB); después del flujo y en estado estable 343 MiB (`docker stats` 318 MiB). Queda por debajo del umbral de ≈ 430 MiB, así que no hubo que ajustar flags.
    - Imagen: ≈ 150 MB comprimida (gzip) por debajo del límite de 220 MB de REQ-09, con 90 MB de capa de dependencias y usuario 10001.
    - Validación estática: `helm lint` y `helm template` de `bm-service` con `infra/helm/values/academy/order-command-service.yaml`; kubeconform 0.8.0 en modo estricto con Kubernetes 1.37.0 (3 recursos válidos); actionlint 1.7.12 sin hallazgos.
  - **Corrección durante la validación:** la configuración de surefire `<skipTests>${skipUnitTests}</skipTests>` anulaba `-DskipTests`, así que `build` y el Dockerfile ejecutaban las pruebas. Ahora `skipUnitTests` toma por defecto el valor de `skipTests`.
  - **Diferencias con la propuesta:**
    1. Compose mínimo con PostGIS en lugar de `postgres:16-alpine`, porque `bm-schemas.sql` crea la extensión `postgis`. RabbitMQ, Mosquitto, DynamoDB Local y Mailpit se agregan con su primer consumidor (nota en C.7).
    2. Values de Helm con las claves reales del chart, sin `REDIS_HOST` ni `DB_SCHEMA`, con `MaxRAMPercentage=60` y `pdb.enabled=false`; las réplicas y el PDB de PROD son de BM-25 (nota en C.6).
    3. La ruta de Kong del C.7 (`/v1/orders`) se ajusta a `/api/v1/orders` cuando se configure el gateway (REQ-14).
  - **Pendiente:** despliegue en QA con publicación en ECR, dashboard de Grafana, Spectral, Trivy y la evidencia `EV-H2-01`.
- 2026-12-10: **BM-23 mergeado en `qa`** (PR #15, *Squash and merge*); el issue quedó en Done. **Pendiente para el próximo PR que toque `order-command-service`:** mover los valores por defecto de `DB_USER` y `DB_PASSWORD` de `application.yml` a `application-local.yml`.
- 2026-12-10: REQ-05, REQ-14 y REQ-23 (en curso, `docs/BM-29-adr-014-identity`) — **BM-29, decisión de identidad ([ADR-014](adr/ADR-014-identidad-amazon-cognito.md), estado Propuesta, pendiente de confirmación del profesor).**
  - **Verificación manual (Learner Lab `us-east-1`, consola web):** Cognito no figura en el Readme del laboratorio, pero se creó un user pool de prueba sin errores de permisos. Se creó el grupo `GLOBAL_ADMIN` y se activó MFA con app autenticadora (TOTP). El feature plan Essentials viene activo por defecto e incluye Lambda triggers y federación SAML/OIDC. El pool de prueba se borró.
  - **Decisión:**
    - Amazon Cognito User Pool (Essentials) en la pila persistente, sin costo en reposo y con la clave de firma estable entre ciclos.
    - Grupos `GLOBAL_ADMIN`, `TENANT_OWNER`, `TENANT_STAFF`, `CUSTOMER` y `COURIER` (nombres de la Visión, §1.6), emitidos como `cognito:groups` en el access token.
    - `tenant_id` agregado por una Lambda Pre Token Generation v2 con `LabRole`.
    - MFA TOTP obligatorio para `GLOBAL_ADMIN` y opcional para el resto. Como el MFA de Cognito es por pool, se impone al crear la cuenta y el app client no concede `aws.cognito.signin.user.admin`.
    - Kong OSS valida con el plugin `jwt` (RS256, `key_claim_name: iss`, `claims_to_verify: [exp]`) y solo la clave pública del access token, así que un ID token falla la firma. Un `post-function` copia las claims a cabeceras, que reemplazarán a `X-Tenant-Id` y `X-Customer-Id` de `RequestContextResolver`.
    - `auth-tenant-service` gestiona tenants y no emite tokens.
    - La federación con AD (SAML con AD FS u OIDC) se documenta con un diagrama y no se despliega.
    - El desarrollo local queda como decisión abierta.
  - **Alternativas descartadas:** Keycloak in-cluster (≈ 1000 MB por pod y realm con clave fija en cada ciclo), AD/AD FS en EC2 Windows, AWS Managed Microsoft AD y auth propio en `auth-tenant-service`.
  - **Primer paso de la implementación:** verificar en vivo las claims del access token y el MFA de `GLOBAL_ADMIN`. Si fallan, se vuelve a evaluar Keycloak.
  - Alineados `docs/requirements.md` (REQ-05 y REQ-23) y la propuesta (§3.2.1, filas REQ-05 y REQ-23 del Capítulo 2, fila "Autenticación" de §8.5 y comentario de `kong/kong.yml` del Anexo) sin cambiar los criterios de QA y PROD. ADR-010 y ADR-013 referencian ADR-014.
- 2026-12-10: REQ-02, REQ-04, REQ-10, REQ-11, REQ-15 y REQ-16 (en curso, `feat/BM-24-fleet-dispatch-engine`) — **BM-24, `fleet-dispatch-engine`**, segundo microservicio y primer runtime Go: asignación concurrente de repartidores para HU-01 (continuación de REQ-16, `order-ready-topic` → oferta por MQTT).
  - **Toolchain y Nx:**
    - Go 1.27 (antes 1.23): `go.work` con `go 1.27` y `use ./apps/fleet-dispatch-engine`; módulo `github.com/barriomarket/fleet-dispatch-engine`.
    - `@nx-go/nx-go` 24.0.0 registrado en `nx.json`. Crea un proyecto por cada `go.mod` y calcula el grafo con `go list -m -json`, así que necesita Go: `ci.yml` y `academy-publish.yml` instalan `actions/setup-go` v7.1.0 (por SHA, `go-version-file: go.work`) antes de `npm ci`.
    - Por eso las herramientas no van en un `tools/go.mod` (sería otro proyecto Nx), sino en `apps/fleet-dispatch-engine/tools.mod` con directivas `tool`: go-arch-lint v1.19.3 y `avrogen` (hamba/avro v2.31.0), ejecutadas con `GOWORK=off go tool -modfile=tools.mod`.
    - `project.json` (tags `scope:fleet`, `type:app`, `lang:go`) con `build`, `test` (depende de `build`), `integration-test` (depende de `test`; `-tags=integration -run=Integration`), `lint` (`go vet`, también con el tag de integración, y go-arch-lint), `generate`, `docker-build` y `docker-push`. NamedInput `goShared`: `go.work`, `go.work.sum`, `libs/contracts/avro/order`, `avro/fleet` y `mqtt`.
    - **`-race` en CI (punto 1 de la aprobación):** `test` tiene una configuración `ci` (`-race` con `CGO_ENABLED=1`) y `ci.yml` ejecuta `nx affected -t lint test integration-test build --configuration=ci`. Comprobado en local: `nx run-many -t lint test -p order-command-service --configuration=ci` no falla con "Cannot find configuration"; Nx usa la configuración por defecto en los targets que no definen `ci` (201 pruebas, BUILD SUCCESS). No hace falta un target `test-race`. En Windows sin gcc, `test:ci` no corre (`-race` requiere cgo); el runner de Ubuntu sí tiene gcc.
  - **Arquitectura hexagonal:**
    - `internal/domain`: solo stdlib. Máquina de estados de `Trip` (`SEARCHING → PROPOSED → ASSIGNED`, reoferta `PROPOSED → SEARCHING`, `FAILED_NO_COURIER`, `CANCELLED`) con versión para el bloqueo optimista, `Offer` con TTL de 20 s, disponibilidad del repartidor, `Score` del §5.1.2 e invariante de un trip activo por repartidor.
    - `internal/ports` e `internal/app`: `DispatchService` (dispatch, respuesta a la oferta y reaper) y `PresenceService`.
    - Adaptadores `kafka`, `redisgeo`, `mqtt`, `postgres`, `httpserver` y `system` (reloj y UUID; existe porque go-arch-lint, con *deep scan*, rechazaba que `cmd` inyectara un tipo propio en `app`).
    - `.go-arch-lint.yml` (versión 3): `domain` sin dependencias; `ports` → `domain`; `app` → `domain`, `ports` y `errgroup`; cada adaptador → `domain`, `ports` y sus librerías, nunca otro adaptador; `cmd` → todo. Se comprobó que una importación de `ports` desde `domain` produce un aviso. Después del primer CI, deepScan quedó desactivado solo en `app` (ver la corrección del lint, más abajo).
    - El adaptador postgres no importa kafka: el serializador del outbox se inyecta desde `cmd` (`kafka.SerializeEvent`).
  - **Flujo HU-01:**
    - **Consumidor Kafka (punto 2 de la aprobación):** franz-go, grupo `fleet-dispatch-engine`, `BlockRebalanceOnPoll` y sin autocommit. Una goroutine por partición asignada procesa sus registros en orden y hace commit de sus offsets después de procesarlos; las particiones avanzan en paralelo. Los registros mal formados o inválidos se saltan con métrica; los errores transitorios se reintentan.
    - **Dispatch:** 400 ms de presupuesto. `GEOSEARCH` 3 km, `COUNT 50`, `ASC`; puntuación con errgroup (`SetLimit`); lock `SET NX PX 20000`. El trip pasa a `PROPOSED` junto con la fila de `trip_offers`, y la oferta se publica por MQTT QoS 1 esperando el PUBACK.
    - Si todos los candidatos están bloqueados, el trip queda en `SEARCHING` y lo retoma el reaper. Sin candidatos: `FAILED_NO_COURIER` + `DispatchFailed`.
    - **Respuesta por MQTT** (`couriers/{id}/offer-responses`) en lugar de gRPC-Web. Aceptar: `ASSIGNED` + `CourierAssigned` en el outbox en la misma transacción, y en Redis `BUSY`, carga + 1 y liberación del lock. Rechazar: oferta al siguiente candidato. Una respuesta tardía se ignora.
    - **Reaper:** cada 1 s con `FOR UPDATE SKIP LOCKED`; vence ofertas y retoma trips atascados en `SEARCHING` (> 5 s).
    - **Presencia:** suscripciones compartidas `$share/fleet-dispatch-engine/...` a `status` (Last Will `OFFLINE`) y `telemetry` (QoS 0); 16 workers con reparto por repartidor para mantener su orden; ack manual después de procesar.
    - Claves Redis con prefijo `fleet:` (ADR-004 y README).
    - **Métricas:** `dispatch_assignment_seconds` (timestamp del registro Kafka → PUBACK de la primera oferta), `dispatch_offers_total{outcome}`, `dispatch_trips_failed_total`, `order_ready_queue_seconds` (cola por partición) y las del outbox.
  - **Contratos:** `CourierAssigned.avsc` y `DispatchFailed.avsc` (`ec.barriomarket.fleet.events.v1`) en el tópico nuevo `fleet-events` (6 particiones, clave `tenantId`), con `TopicRecordNameStrategy` y autorregistro. `libs/contracts/mqtt/topics.md` y 4 JSON Schemas validados en el adaptador. Pruebas de drift: fingerprints Avro de los structs generados frente a los `.avsc`, y copias embebidas de los JSON Schemas frente a `libs/contracts/mqtt`.
  - **Persistencia:** esquema `fleet`, rol `svc_fleet`, migraciones golang-migrate embebidas y aplicadas al arrancar (`trips` con `UNIQUE(order_id)` e índice único parcial de un trip `ASSIGNED` por repartidor; `trip_offers`; `outbox_events` igual que en BM-23). Sin columnas PostGIS. Pool pgx de 5 conexiones. Relevo del outbox en Go (`app.OutboxRelayService` con el `OutboxSink` de kafka) según el ADR-003 (lock consultivo `0x424D464C454554` "BMFLEET", lote ordenado, se detiene en el primer fallo, `attempts` y `last_error`).
  - **HTTP y ciclo de vida:** `/health/live`, `/health/ready` (Postgres y Redis) y `/metrics` en `:8080`; logs JSON con slog. Apagado ordenado: consumidor (termina los dispatch en curso y hace commit), reaper y relevo, MQTT y HTTP. Subcomando `healthcheck` para Compose (distroless no tiene wget).
  - **Versiones fijadas:** franz-go 1.22.4, hamba/avro 2.31.0, paho.golang 0.24.0, go-redis 9.24.1, pgx 5.13.0, golang-migrate 4.20.1, client_golang 1.25.0, jsonschema 6.0.3, goleak 1.3.0, testcontainers-go 0.45.0. Imágenes `golang:1.27-alpine` y `gcr.io/distroless/static-debian12:nonroot` fijada por digest.
  - **Pruebas:**
    - Unitarias con fakes y `goleak.VerifyTestMain`: dominio, `DispatchService` (≈ 20 casos: mejor candidato, bloqueados, timeout de 400 ms, rollback si falla MQTT, aceptar, rechazar, respuesta tardía, invariante, reaper), serde con un registry simulado, relevo con producer falso, payloads MQTT, configuración y simulador.
    - Integración (`-tags=integration`, testcontainers con `postgis/postgis:16-3.5-alpine` + `bm-schemas.sql`, `redis:7.4-alpine`, `apache/kafka:4.3.2`, `apicurio/apicurio-registry:3.3.6` y `eclipse-mosquitto:2.1.4-alpine` con la configuración y el passwd del manifiesto): (a) migraciones, dueño `svc_fleet`, idempotencia, `UNIQUE(order_id)` e índice de un trip activo; (b) HU-01 completo, **oferta a los 34–37 ms** de producir el evento y `CourierAssigned` leído con el registry; (c) oferta vencida (TTL 2 s en la prueba) → segundo candidato a los 2,1 s, y respuesta tardía ignorada; (d) sin candidatos → `DispatchFailed`; (e) evento duplicado → un solo trip. Las 5 pasan en ≈ 22 s.
    - El módulo kafka de testcontainers-go solo admite imágenes de Confluent; Kafka corre como contenedor genérico con un listener externo en un puerto fijo del host.
  - **Compose:** `mosquitto-init` (passwd de desarrollo, como el init container del manifiesto) y `mosquitto` (perfil infra, misma configuración que `mosquitto.yaml`); `fleet-events` en `kafka-init`; la app en el perfil apps con `mem_limit: 128m` y puerto 8082.
  - **Medición local (Compose, courier-sim con 120 repartidores en un radio de 2 km de Quito, modo `accept`):** 100 pedidos creados por REST en `order-command-service` (12 tenants; create → payment-confirmation → acceptance), seguidos de una ráfaga de 100 llamadas `/ready` en 294 ms.
    - `dispatch_assignment_seconds`: 100 observaciones, media 83 ms, **p50 ≈ 83 ms y p99 ≈ 200 ms** (interpolados por buckets; el máximo cae en el bucket de 200–300 ms). OBJ-01 (p99 < 1 s) se cumple en local.
    - **100 trips `ASSIGNED`**, 100 ofertas aceptadas, 0 vencidas, 0 fallidas y 0 duplicados; **100 eventos en `fleet-events`**, backlog del outbox 0 y lag del grupo 0 en todas las particiones.
    - **Cola:** sí hubo. `order_ready_queue_seconds` tuvo una media de 72 ms y todos los registros quedaron por debajo de 250 ms, así que la mayor parte de los 83 ms es espera dentro de la partición. Los 12 tenants cayeron en 5 de las 6 particiones (25/8/25/25/17/0) y cada partición procesa en orden; aun así el p99 queda muy por debajo de 1 s.
    - **Memoria (`docker stats`):** 7,6 MiB en reposo y 15,2 MiB después de la ráfaga, sobre un límite de 128 MiB (RSS 37 MB, heap en uso 10 MB).
    - Imagen: 12,2 MB comprimida (binario estático de 34,5 MB), por debajo del objetivo de 25 MB del ADR-004.
    - **Capacidad:** con la invariante de un trip activo por repartidor y sin `TripCompleted` (H3), cada repartidor recibe un solo trip; 120 repartidores atienden como máximo 120 pedidos. El caso sin repartidores lo cubre el IT (d).
  - **Infraestructura academy:** KafkaTopic `fleet-events` en `kafka.yaml`; values `infra/helm/values/academy/fleet-dispatch-engine.yaml` (requests 100m/64Mi, límite 128Mi, `GOMEMLIMIT=100MiB`, HPA 1–3, PDB desactivado, Secrets `db-fleet-dispatch-engine` y `mqtt-fleet-dispatch-engine`). `up.sh` crea `mqtt-fleet-dispatch-engine` (`MQTT_USERNAME`/`MQTT_PASSWORD`) en `bm-apps` a partir de `mosquitto-auth` de `bm-messaging`, de forma idempotente.
  - **Presupuesto de memoria QA (requests):** de los 1.468 MiB libres para microservicios, 2 servicios Java (768 MiB) y `fleet-dispatch-engine` (64 MiB) dejan **636 MiB**.
  - **Validación estática:** shellcheck 0.11.0 y `bash -n` de `up.sh`; `helm lint` y `helm template` con los values nuevos; kubeconform 0.8.0 estricto con Kubernetes 1.37.0 y el CRD de Strimzi `v1` (9 recursos válidos); actionlint 1.7.12 sin hallazgos.
  - **Pendientes de PRs anteriores cerrados aquí:** ítem redundante del Checklist quitado de la plantilla de PR; valores por defecto de `DB_USER`/`DB_PASSWORD` movidos a `application-local.yml` (IT de `order-command-service` en verde); texto de REQ-05 alineado con ADR-014; REQ-05 y REQ-23 "En curso" en `requirements.md`.
  - **Riesgo:** Redis usa `allkeys-lru`; si se llena, puede expulsar un lock o una posición (ADR-004).
  - **Corrección del lint tras el primer CI del PR #17** (run 48527955033): `fleet-dispatch-engine:lint` falló en Linux y pasaba en Windows.
    - Los dos `go vet` pasaron; falló go-arch-lint v1.19.3 con 5 avisos de *deepScan*, el análisis de inyección de dependencias. Para deepScan, que una función del componente A reciba una implementación del componente B es una dependencia de A hacia B.
    - Avisos: `redisgeo→app` y `system→app` (`app.NewPresenceService`), `app→kafka` (el consumidor recibe `app.DispatchService`), `postgres→kafka` y `system→kafka` (el relevo del outbox recibía el store de postgres y el reloj).
    - **Por qué pasaba en Windows:** no son las mayúsculas, los finales de línea ni la versión, que está fijada en `tools.mod`. En Windows, deepScan solo detecta implementaciones declaradas en el mismo paquete que la llamada, probablemente porque falla la conversión de rutas absolutas de Windows a import path. Reproducido en Linux con `docker run golang:1.27-alpine … go-arch-lint check`: los mismos 5 avisos.
    - **Corrección de raíz:**
      - La orquestación del relevo pasó a `app` (`OutboxRelayService`, con los puertos `OutboxStore`, `OutboxSink`, `Clock` y `OutboxMetrics`). El adaptador kafka solo serializa y produce (`OutboxSink`) y ya no recibe otro adaptador ni el reloj. Las métricas del outbox se movieron a `httpserver` con los mismos nombres.
      - `deepScan: false` solo en `app`: la inyección desde el composition root a través de los puertos es el patrón hexagonal, y la regla de imports de `app` sigue estricta.
      - `kafka` agrega `mayDependOn: app` porque deepScan lo necesita para aceptar el caso de uso inyectado. `mqtt` no lo necesita, porque lo recibe en un struct.
    - **Imports verificados con `go list -deps`:** `internal/adapters/kafka` y `internal/adapters/mqtt` solo importan `domain`, `ports`, `kafka/events` y `mqtt/schema`. Reciben los casos de uso como `ports.DispatchUseCase`, `ports.OfferResponseUseCase` y `ports.CourierPresenceUseCase`.
    - El target `lint` ejecuta además `scripts/check-adapter-imports.mjs` (Node, portable a Windows), que falla si kafka o mqtt importan `internal/app`. Así la condición queda verificada en CI.
    - **Pruebas negativas:**
      - `app` importa `redisgeo`: go-arch-lint lo reporta.
      - `kafka` importa `app`: go-arch-lint lo acepta (por el `mayDependOn`) y el script falla con exit 1.
      - `mqtt` importa `app`: el script falla con exit 1.
    - **Validación:** go-arch-lint en Linux `OK - No warnings found`; `go test -race ./...` en `golang:1.27` en verde; `nx affected -t lint test integration-test build --base=origin/qa` en verde en local.
  - **Pendiente:** despliegue en QA con imagen en ECR, servidor gRPC `DispatchService` (H3), `TripCompleted` (H3), dashboard de Grafana y evidencias.
- 2026-12-10: REQ-08 (en curso, `test/BM-26-release-gate`) — **BM-26, release gate `qa → main`** con las cuatro pruebas exigidas. Correspondencia y comandos en [`docs/testing-strategy.md`](testing-strategy.md).
  - **Unitarias (target `test`) con cobertura de `domain` ≥ 80 %** (criterio QA de REQ-08), medida con todas las pruebas unitarias del servicio en una sola ejecución; bajo el umbral el target falla:
    - `order-command-service`: JaCoCo 0.8.16 (`prepare-agent`, `report` y `check` en la fase `test`, regla BUNDLE de líneas sobre `ec.barriomarket.order.domain.**`); reporte HTML y XML en `target/site/jacoco`, agregado a los outputs del target. **89,3 % (167/187 líneas)**; el servicio completo, 55,9 %.
    - `fleet-dispatch-engine`: `go test -coverpkg=./internal/domain/... -coverprofile=coverage.domain.out ./...` (con `-race` en `ci`) y `scripts/check-coverage.mjs` (Node, multiplataforma, con 3 pruebas `node --test`), que cuenta una vez cada bloque repetido por los distintos binarios de prueba. **92,3 % (72/78 statements)**, igual que `go tool cover -func`.
    - No hizo falta agregar pruebas.
  - **Funcionales (target `integration-test`):** las pruebas con Testcontainers de BM-23 (`OrderFlowIT` y demás) y BM-24 (flujo HU-01 de fleet), en cada PR.
  - **E2E (`apps/e2e-tests`, nuevo):** proyecto Nx en TypeScript (tags `scope:shared`, `type:e2e`, `lang:ts`) con Vitest 5.1.2, kafkajs 2.2.4, `@kafkajs/confluent-schema-registry` 4.1.0 (Apicurio `/apis/ccompat/v7`), `kafkajs-snappy` 1.1.0 y tsx 4.23.15, versiones exactas. Targets `lint` y `typecheck` (inferidos), `test` (28 pruebas de los helpers; depende de `typecheck`), `e2e` y `load-verify`; los dos últimos no entran en el job `affected`. Casos con un tenant UUID por caso y lectura desde los offsets del inicio del caso: (a) HU-01 completo, `CourierAssigned` en menos de 5 s y los 4 eventos de la orden en orden con el tenant como clave; (b) cancelación → `OrderCancelled` y `ready` → 409 ProblemDetail; (c) `ready` sin acceptance → 409 sin eventos nuevos en 3 s. **Hallazgo:** franz-go comprime `fleet-events` con Snappy por defecto y kafkajs no trae ese códec: el consumidor se caía en silencio y la prueba (a) terminaba por timeout. Se registra `kafkajs-snappy` y un crash del consumidor ahora falla la prueba con su error.
  - **Zona de dispatch:** `apps/e2e-tests/dispatch-area.json` (centro −0,1807, −78,4678; radio 1,5 km) es la única fuente para courier-sim (el workflow y el README le pasan `-center` y `-radius-km` desde el archivo), la E2E y k6. Cualquier par repartidor–recogida queda a ≤ 3 km, dentro del radio de búsqueda; una prueba unitaria lo verifica.
  - **Carga:** `infra/k6/order-dispatch-load.js` (no `smoke.js`, que `up.sh` ejecuta contra Kong), `constant-arrival-rate` de **3 flujos/s × 60 s** (4 requests por flujo), thresholds `http_req_failed < 1 %` y `p(95) < 500 ms`; courier-sim con 200 repartidores. `nx run e2e-tests:load-verify` comprueba que cada `OrderReadyForPickup` de la corrida tenga su `CourierAssigned`, que no haya `DispatchFailed` y que el p99 de `dispatch_assignment_seconds` (interpolado por buckets) sea < 1 s; el reporte va al job summary. **El runner sostuvo la tasa pedida, así que no se ajustó.**
  - **Workflow `release-gate.yml`:** jobs `e2e` y `load` en paralelo, en `pull_request` hacia `main`, `push` a `qa` y `workflow_dispatch`; Compose con `up -d --build --wait`, courier-sim con `go run` en segundo plano (`.github/scripts/start-courier-sim.sh` espera a que todos los repartidores estén conectados), logs de Compose, del simulador, JUnit, resumen de k6 y reporte del p99 como artifact, y `down -v` al final. k6 2.4.0 con `grafana/setup-k6-action` v1.3.0 y `actions/upload-artifact` v7.0.2, por SHA. actionlint 1.7.12 y shellcheck 0.11.0 sin hallazgos.
  - **Corrida en GitHub Actions** (run 48573231740, 2026-12-10): `workflow_dispatch` exige que el workflow exista en la rama por defecto, así que se corrió con un disparador `push` temporal sobre la rama, revertido antes del PR. **e2e 3 min 57 s** (Compose 2 min 22 s, courier-sim 25 s, pruebas 31 s; caso (a) 1,9 s) y **load 5 min 36 s** (Compose 3 min 5 s, k6 61 s, verificación 25 s). Ambos por debajo de 15 min: **no se agrega caché de capas de Docker** por ahora. **k6:** 181 flujos completados y 0 fallidos, 724 requests (12,06 req/s), **0,00 % de errores, p95 18,3 ms** (p99 66,9 ms, máximo 379 ms); **181/181 `CourierAssigned`**, 0 `DispatchFailed`, **p99 de `dispatch_assignment_seconds` 129,7 ms** (181 observaciones).
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde en 1 min 23 s; E2E 3/3 en verde; k6 con 181 flujos, 0 % de errores, p95 10,6 ms, y p99 de dispatch 70,5 ms con 181/181 asignaciones.
  - **Actions con Node 20 deprecado:** en `ci.yml` y `academy-publish.yml`, `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0 y `nrwl/nx-set-shas` v5.1.0 (runtime `node24`), fijadas por SHA. Quedan sin fijar por SHA las actions de AWS y Docker de `academy-publish.yml`.
  - **Pendiente manual:** agregar `e2e` y `load` como checks obligatorios en la protección de `main` (requiere un administrador del repositorio). REQ-08 sigue en curso: faltan el k6 contra Kong en cada ciclo QA (`smoke.js`, con las rutas de Kong) y la carga de PROD (≈ 50 RPS contra el NLB, BM-25).
- 2026-12-10: REQ-02, REQ-04, REQ-11, REQ-12, REQ-13, REQ-15, REQ-16, REQ-19 y REQ-22 (en curso, `docs/BM-30-qa-cycle-h2`) — **BM-30, primer ciclo QA de H2 (sesión 3)** con `order-command-service` y `fleet-dispatch-engine` en AWS Academy; evidencia [`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing). Durante el ciclo no se cambió código de servicios ni de scripts.
  - **Precondiciones:** misma cuenta que el último `bootstrap.sh` (bucket de estado y repositorios ECR presentes), secretos `AWS_*` de GitHub cargados el mismo día y EKS 1.37 en soporte estándar hasta el 2027-11-30 (`describe-cluster-versions`; también 1.36 y 1.35).
  - **Publicación:** `academy-publish.yml` en `qa` con `projects=order-command-service,fleet-dispatch-engine` (run 48595611399, 3 min 9 s). Tag `5da7059`, el SHA corto de `qa`, igual a `origin/qa`. Las dos imágenes son índices OCI con `linux/amd64` y `linux/arm64` (más las attestations de buildx); tamaño en ECR: order ≈ 151 MiB y fleet ≈ 11,7 MiB.
  - **`up.sh --profile integration` de corrido: 32 min 56 s** (reloj de pared 1.976 s), por debajo del objetivo de 45 min de REQ-13, sin reintentos ni correcciones. Fases:
    - precondiciones 3 s;
    - versión de EKS 2 s;
    - **`terraform apply` 25 min 14 s** (la fase más lenta: plano de control EKS y node group; en BM-22 fueron 21 min 13 s);
    - acceso al clúster 9 s;
    - esquemas y Secrets 1 min 20 s;
    - plataforma 5 min 22 s;
    - microservicios 46 s;
    - smoke 0 s: se salta porque falta `infra/k6/smoke.js` (pendiente de REQ-08).
    - Con los valores por defecto, `up.sh` despliega solo las apps que tienen values (order y fleet) con el tag del HEAD.
  - **Entorno:**
    - 2 nodos `Ready` v1.37.3 en `us-east-1a` y `us-east-1b`, 30 pods en `Running` y 0 reinicios en todo el clúster.
    - `order-command-service`: Flyway aplicó la V1 en `order_write` con `svc_order_cmd`, el producer de Kafka quedó conectado (idempotente) y el servicio arrancó en 14,4 s.
    - `fleet-dispatch-engine`: `database migrated` (v1) con `svc_fleet`, `mqtt subscribed` (grupo compartido), `partitions assigned` de las 6 particiones de `order-ready-topic` y readiness con Postgres y Redis.
    - Apicurio se usa a la primera serialización; los subjects quedaron registrados con el flujo.
    - `kubectl get hpa` reporta métricas de CPU para los dos servicios (13 % y 5 % sobre un objetivo de 60 %).
  - **Memoria medida:**
    - **Requests:** 2.564 + 3.004 = **5.568 MiB de 6.588 MiB asignables (84,5 %)**, exactamente el presupuesto (plataforma 5.120 + order 384 + fleet 64). Quedan 1.020 MiB; con un segundo servicio Java de 384 MiB quedarían los 636 MiB previstos.
    - **Uso real (`kubectl top`):** order 260 MiB en reposo y 296 MiB después del flujo (límite 512 MiB); fleet 7 MiB y 14 MiB (límite 128 MiB). Nodos al 53 % y 82 %.
    - **Observación:** el scheduler concentró en el nodo de `us-east-1a` el 91 % de su memoria asignable en requests (Kafka, Apicurio, Kong, Grafana y los dos servicios). Hay que vigilarlo cuando entre el tercer servicio.
  - **Flujo HU-01 en el clúster (grabado):**
    - **Preparación:** port-forward a order (8081), fleet (8082) y Mosquitto (1883). courier-sim con 40 repartidores en modo `accept`, en la zona de `dispatch-area.json`, contra el Mosquitto del clúster, con las credenciales del Secret `mqtt-fleet-dispatch-engine` cargadas en variables de entorno sin imprimirlas.
    - **Carga:** `infra/k6/order-dispatch-load.js` sin modificar, con `RATE=1 DURATION=30s`. El script solo acepta tasas enteras por segundo (`timeUnit` fijo en `1s`), así que no se pudieron pedir 0,5 flujos/s × 60 s; se mantuvo el objetivo de unos 30 pedidos.
    - (a) **k6:** 31 flujos completados y 0 fallidos; 124 requests (4,05/s) con **0,00 % de errores**; latencia p95 323,9 ms, p99 603,9 ms y máximo 936,7 ms; thresholds aprobados. Las latencias incluyen el túnel de `port-forward` desde el equipo del desarrollador: no son la latencia del servicio (en CI, contra Compose, el p95 fue 18,3 ms).
    - (b) **`dispatch_assignment_seconds`:** 31 observaciones, media 37,5 ms, **p50 ≈ 19 ms y p99 ≈ 285 ms** (interpolado por buckets: 26 por debajo de 25 ms y todas por debajo de 300 ms). OBJ-01 (p99 < 1 s) se cumple en QA.
    - (c) **Asignaciones:**
      - offsets de `order-events` 93 (31 × 3), `order-ready-topic` 31 y `fleet-events` **31 `CourierAssigned`**, con el mismo reparto por partición (5/5/4/9/6/2);
      - lag 0 del grupo `fleet-dispatch-engine`;
      - `dispatch_offers_total{outcome="accepted"}` 31 (0 vencidas y 0 rechazadas), `dispatch_trips_failed_total` 0, `dispatch_duplicate_events_total` 0 y backlog del outbox de fleet 0;
      - courier-sim: 31 ofertas, 31 aceptadas y 0 errores.
      - No se usó psql porque la RDS no es accesible desde fuera de la VPC.
    - (d) **Traza de un pedido por Kafka** (`kafka-console-consumer` con headers):
      - Pedido `a0e11f80-…`, cuyo tenant es la clave en los tres tópicos.
      - En `order-events`: `OrderCreated`, `OrderPaid` y `OrderAccepted`, con headers `eventId`, `eventType`, `tenantId` y `correlationId`.
      - En `order-ready-topic`: `OrderReadyForPickup`.
      - En `fleet-events`: `CourierAssigned` 815 ms después (trip `2da7e9ff-…`, repartidor `sim-courier-028`).
      - La traza por logs con `correlationId` no fue posible; ver los defectos.
  - **BM-28 validado (cierra el pendiente):**
    - El Secret `db-backup` tiene `ENVIRONMENT=qa`.
    - Job desde el CronJob (`kubectl create job --from=cronjob/pg-backup`) → `backups/20261210T171808/barriomarket.dump` (26.140 B) con metadato `environment=qa`.
    - Manifiesto `catalog/backups/20261210T171808__barriomarket.dump.json` con `"environment":"qa"`.
    - Athena (`bm-academy`): `SUCCEEDED`, 130 bytes escaneados, 974 ms, una fila con `environment = qa`.
    - El respaldo previo al destroy de `down.sh` (`backups/20261210T181826/`, 53.212 B, ya con los datos del flujo) también llegó al catálogo con `environment=qa`.
    - El video no muestra esta validación (el ID de cuenta aparece en el bucket): queda como validación documentada aquí.
  - **`down.sh`: 9 min 25 s, exit 0, sin recursos huérfanos.** Fases: limpieza de Kubernetes 1 min 11 s (incluye el respaldo previo) y `terraform destroy` 7 min 45 s. Checklist del Anexo C.10 verificado aparte con `aws eks list-clusters`, `elbv2`/`elb describe-load-balancers`, volúmenes EBS `available`, NAT Gateways, ENI `available`, VPC `bm-academy-vpc`, RDS e instancias EC2: todos vacíos.
  - **Costo:** sesión de 1,73 h, USD 0,38 (`cost-meter.sh`); acumulado USD 0,83. El Learner Lab mostraba "Used $0.3 of $50" (USD 49,70) al cerrar, todavía sin reflejar la sesión.
  - **Defectos y observaciones para issues aparte** (ninguno bloqueó el ciclo):
    1. ~~`fleet-dispatch-engine` no propaga `correlationId`: el header no llega a `fleet-events` y no aparece en sus logs.~~ Cerrado en BM-31.
    2. ~~Ni `order-command-service` ni `fleet-dispatch-engine` registran a nivel INFO las transiciones de pedido o trip. "offer published" es DEBUG y el relevo del outbox de order también. Por eso un pedido no se puede seguir por logs.~~ Cerrado en BM-31.
    3. ~~Cuando el cliente no envía `X-Correlation-Id`, `order-command-service` genera uno por request, así que los eventos de un mismo pedido llevan `correlationId` distintos. k6 y la E2E no lo envían. Hay que decidir si se correlaciona por pedido (lo envía el cliente o el plugin `correlation-id` de Kong, REQ-14) o si fleet usa el del `OrderReadyForPickup`.~~ Cerrado en BM-31: se correlaciona por petición y el pedido se sigue por `orderId`; fleet hereda el `correlationId` del `OrderReadyForPickup`.
    4. ~~`order-dispatch-load.js` no admite tasas menores a 1 flujo/s (`timeUnit` fijo); conviene una variable `TIME_UNIT`.~~ Cerrado en BM-32.
    5. ~~`up.sh` no tiene `infra/k6/smoke.js` (ya pendiente en REQ-08).~~ Cerrado en BM-32.
  - **Matriz:** solo se marca el checkpoint QA de REQ-22 (HPA con métricas, visible en `EV-H2-02`). El de REQ-13 (`up.sh` < 45 min y `down.sh` sin huérfanos) se cumplió, pero el video no muestra `up.sh` ni `down.sh`. El de REQ-19 (CronJob y dump en S3) se cumplió sin video. A REQ-11 le falta la prueba de aislamiento entre roles. Ningún `[REQ-XX]` principal se marca: faltan los checkpoints de PROD.
- 2026-12-10: REQ-14 y REQ-16 (en curso, `fix/BM-31-tracing-logs`) — **BM-31, trazabilidad en `order-command-service` y `fleet-dispatch-engine`.** Cierra los defectos 1–3 del ciclo QA de BM-30; los defectos 4 (tasa < 1 en `order-dispatch-load.js`) y 5 (`smoke.js`) quedan para el issue de identidad. Sin video: la evidencia es local (pruebas, E2E y logs de Compose).
  - **Criterio** (documentado en inglés en la sección *Tracing* del README de cada servicio):
    - `correlationId` sigue **una petición**: se toma de `X-Correlation-Id` o se genera si falta (comportamiento que se conserva) y lo hereda cada evento causado por ella.
    - `orderId` sigue el **ciclo de vida** del pedido: está en todos los logs del pedido y es cabecera Kafka de todos sus eventos.
    - `causationId` = `eventId` del evento que originó otro.
    - Cada paso del pedido es una petición distinta, así que sus eventos de `order-events` tienen `correlationId` distintos: el pedido se sigue por `orderId`. `CourierAssigned` y `DispatchFailed` heredan el `correlationId` del `OrderReadyForPickup`.
  - **`order-command-service`:**
    - `application` no puede usar SLF4J (ArchUnit), así que el log de comandos sale por un puerto de salida nuevo, `OrderCommandLog` (registro `OrderCommandApplied`), que llama `OrderChangeHandler` con el estado anterior, el nuevo y la versión del último evento. El adaptador `Slf4jOrderCommandLog` registra en INFO después del commit (`TransactionSynchronization.afterCommit`), así un comando revertido nunca aparece como aplicado. El dominio no cambia.
    - MDC por petición: `CorrelationIdFilter` (sin cambios) más `OrderMdcInterceptor` con `tenantId` (cabecera) y `orderId` (ruta).
    - El relevo del outbox pone en el MDC el `correlationId`, `orderId`, `tenantId` y `eventId` de cada fila mientras la envía y la confirma, y registra en INFO cada evento publicado con tópico, partición y offset. Cabecera Kafka nueva `orderId` en todos los eventos.
    - Logs en texto plano con `[corr=… order=… tenant=…]` (`logging.pattern.correlation`); en Academy el formato ECS ya lleva todo el MDC.
  - **`fleet-dispatch-engine`** (sin tocar `domain`; go-arch-lint en Linux `OK - No warnings found` y `check-adapter-imports.mjs` OK):
    - El consumidor de `order-ready-topic` lee las cabeceras `correlationId` y `eventId` (respaldo: `eventId` del payload) y las pasa en `ports.OrderReady` (`CorrelationID`, `CausationID`). Un valor de más de 128 caracteres se descarta para que nunca bloquee la partición.
    - Migración `000002_trace` (columnas nulas, compatible hacia atrás): `trips.correlation_id`, `trips.causation_id`, `outbox_events.order_id` y `outbox_events.causation_id`. `TripRepository.CreateIfAbsent` guarda el trace, y `Get` y `ClaimDue` lo devuelven en la misma consulta.
    - Cada fila del outbox copia `order_id`, `correlation_id` y `causation_id` de su trip al insertarse, así el reaper y la aceptación, que corren fuera del evento original, publican con el trace correcto. `CourierAssigned` y `DispatchFailed` salen con las cabeceras `eventId`, `eventType`, `tenantId`, `orderId`, `correlationId` y `causationId`.
    - slog INFO con `orderId`, `tripId`, `courierId`, `tenantId` y `correlationId` en `offer published`, `offer accepted`, `offer rejected`, `offer expired`, `trip assigned` y `trip failed: no courier available`. Pasan a DEBUG el duplicado ignorado, las respuestas desconocidas, obsoletas o tardías y el despacho diferido; WARN, ERROR y los logs de arranque no cambian.
  - **Pruebas:**
    - Unitarias de order: cabecera `orderId`, MDC por fila durante el envío y restauración del MDC del llamador en `OutboxRelayTest`; línea INFO con partición y offset; `Slf4jOrderCommandLogTest` (mensaje, MDC, solo después del commit y nada si hay rollback); `OrderMdcInterceptorTest`; comando, transición y versión de los 5 comandos en `OrderApplicationServicesTest`. 213 pruebas; ArchUnit en verde.
    - Unitarias de fleet: cabeceras del sink (con y sin trace), `traceFromHeaders` y `toOrderReady` del consumidor, el relevo entrega el trace intacto al sink, el trip guarda el trace del evento y las líneas INFO del ciclo de vida llevan el trace.
    - Integración: `OutboxRelayIT` verifica la cabecera `orderId`; en fleet, el flujo HU-01 verifica que `CourierAssigned` lleva el `correlationId` y, como `causationId`, el `eventId` del `OrderReadyForPickup` publicado (también `DispatchFailed`), y la migración queda en la versión 2.
    - E2E caso (a): `CourierAssigned` tiene el mismo `correlationId` que el `OrderReadyForPickup`, `causationId` = su `eventId`, y los 5 eventos del pedido llevan la cabecera `orderId`.
    - Cobertura de `domain`: order 91,4 % de líneas (171/187) y fleet 92,3 % (72/78).
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde en 1 min 19 s. Compose con `up -d --build --wait` (fleet migró a la versión 2), courier-sim con 20 repartidores y E2E 3/3 en verde (caso (a) 1,4 s).
  - **Pedido seguido por `orderId`** (`docker compose logs order-command-service fleet-dispatch-engine | Select-String <orderId>`, un `X-Correlation-Id` por paso; extracto abreviado):

    ```text
    order  [corr=bm31-create-demo order=10acb06f-… tenant=tenant-bm31] Order command applied: command=CreateOrder … status=NONE->CREATED version=0
    order  [corr=bm31-payment-confirmation-demo …] Order command applied: command=ConfirmPayment … status=CREATED->PAID version=1
    order  [corr=bm31-acceptance-demo …] Order command applied: command=AcceptOrder … status=PAID->ACCEPTED version=2
    order  [corr=bm31-ready-demo …] Order command applied: command=MarkOrderReady … status=ACCEPTED->READY_FOR_PICKUP version=3
    order  [corr=bm31-create-demo …] Outbox event published: eventType=OrderCreated … topic=order-events partition=3 offset=2
    order  [corr=bm31-ready-demo …] Outbox event published: eventType=OrderReadyForPickup … topic=order-ready-topic partition=3 offset=0
    fleet  {"level":"INFO","msg":"offer published","orderId":"10acb06f-…","tripId":"1596d072-…","courierId":"sim-courier-016","tenantId":"tenant-bm31","correlationId":"bm31-ready-demo"}
    fleet  {"level":"INFO","msg":"offer accepted", … ,"correlationId":"bm31-ready-demo"}
    fleet  {"level":"INFO","msg":"trip assigned", … ,"correlationId":"bm31-ready-demo"}
    ```

- 2026-12-10: REQ-05, REQ-14 y REQ-23 (en curso, `infra/BM-32-identity-cognito-kong`) — **BM-32, implementación de [ADR-014](adr/ADR-014-identidad-amazon-cognito.md)** (sigue en Propuesta hasta la confirmación del profesor): Cognito en la pila persistente, validación JWT en Kong y RBAC en `order-command-service`. Cierra los defectos 4 y 5 del ciclo QA de BM-30. Evidencia de video: [`EV-H2-03`](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing).
  - **Pila persistente** (`cognito.tf`, aplicada con `bootstrap.sh` en la cuenta del laboratorio activo, verificada con `sts get-caller-identity`): pool `bm-academy-users` (Essentials, MFA `OPTIONAL` solo TOTP), 5 grupos, clients `bm-api` y `bm-admin` (managed login v2 con PKCE) y Lambda `bm-pre-token-generation` (Python 3.12, `LabRole`, V2_0). 13 recursos nuevos; tflint sin hallazgos y checkov 58/0. El proveedor AWS 6.74.0 ya soporta todo, sin subir versión.
  - **Usuarios semilla:** `demo-owner`, `demo-staff`, `demo-customer`, `demo-courier` (tenant demo `4c89b905-7152-43d5-b67d-faed95558432`) y `bm-global-admin`. Contraseñas aleatorias en **SSM Parameter Store** `SecureString` (`LabRole` lo permite); el respaldo en archivo local no se usó. `bootstrap.sh` es idempotente (segunda corrida: `No changes`, sin contraseñas nuevas). El TOTP del admin se registra con `scripts/academy/Register-AdminTotp.ps1` antes de entrar a `GLOBAL_ADMIN`.
  - **Defecto encontrado y corregido en vivo:** la primera versión de la Lambda fallaba con un usuario sin tenant ni grupos (`'NoneType' object has no attribute 'get'`): Cognito envía `claimsAndScopeOverrideDetails: null`. Ahora todos los campos anidados del evento son opcionales; 33 pruebas (16 antes), incluido el evento real. Apply solo de la Lambda (`0 added, 1 changed`).
  - **Validación escrita (no aparece en el video):**
    - Un `GLOBAL_ADMIN` sin MFA por `bm-api` (usuario temporal, borrado después) recibe `UserLambdaValidationException: … must sign in through the bm-admin client`.
    - `bm-global-admin` con TOTP por `bm-api`: reto `SOFTWARE_TOKEN_MFA` y ningún token.
    - `bm-global-admin` por `bm-admin` (managed login, PKCE y TOTP en el navegador): access token con `cognito:groups=[GLOBAL_ADMIN]`, `client_id` de `bm-admin` y `scope` = `openid profile email`, sin `aws.cognito.signin.user.admin`. Con ese token, `SetUserMFAPreference` para desactivar el TOTP responde `NotAuthorizedException`.
    - Un usuario de `bm-api` no puede cambiar su `custom:tenant_id` (`NotAuthorizedException`).
    - ID token: `token_use=id`, sin `tenant_id`, firmado con otro `kid`.
  - **Kong:** plugins `bm-jwt`, `bm-claims` (`post-function` con `infra/kong/claims-to-headers.lua`, un solo archivo para el clúster y la prueba local), `bm-rate-limit` (100/s por IP) y `cors` por servicio, definidos en `infra/kong/gateway-plugins.mjs`. `up.sh` (fase 7) carga la clave pública del access token con `cognito-access-key.mjs`, crea el consumer y la credencial y aplica la NetworkPolicy. Prueba local con `kong:3.9.5` (`scripts/academy/test-kong-gateway.mjs`): 17/17. PROD usa `externalTrafficPolicy: Local` para que Kong vea la IP real del cliente (ADR-010). Chart `bm-service` con Ingress y KongPlugin `cors` opcionales; kubeconform estricto con los CRDs de Kong: 54 recursos válidos.
  - **`order-command-service`:** lee `X-Tenant-Id`, `X-User-Id` y `X-User-Groups` (se elimina `X-Customer-Id`; el cliente de la orden es el que llama). RBAC con `@AllowedGroups` antes de leer el cuerpo: create `CUSTOMER`; acceptance y ready `TENANT_OWNER` o `TENANT_STAFF`; cancellation `CUSTOMER` o `TENANT_OWNER`; payment-confirmation solo `TENANT_OWNER`. Un grupo no permitido recibe 403 ProblemDetail. 251 pruebas unitarias, ITs y ArchUnit en verde; `openapi.yaml` regenerado.
  - **Operaciones de `GLOBAL_ADMIN` entre tenants:** fuera de BM-32. Se diseñarán aparte, con auditoría, cuando exista un caso de uso real. Kong siempre sobrescribe `X-Tenant-Id` con la claim.
  - **Local (Compose):** E2E 4/4 con el caso nuevo (d) (403 por grupo y 404 de otro tenant). k6 con las cabeceras nuevas: `RATE=1 TIME_UNIT=4s` 6/6 flujos y tasa por defecto 91/91 `CourierAssigned`, p99 de asignación 25,5 ms. `nx affected -t lint test integration-test build --base=origin/qa` en verde.
  - **Ciclo QA** (imágenes `c5b4893` publicadas con `academy-publish.yml`): `up.sh --profile integration` en **28 min 55 s** (`terraform apply` 20 min 37 s, esquemas 1 min 22 s, plataforma 5 min 29 s, identidad de Kong 20 s, microservicios 43 s, smoke 12 s). Smoke por Kong con 13 checks en verde: create 201; payment-confirmation, acceptance y ready 204; sin token 401; ID token 401; `CUSTOMER` en acceptance 403; ráfaga 144 × 429 de 300.
    - **Ráfaga del smoke:** con 300 conexiones paralelas, el `port-forward` de Windows rechazó 46. Con 150 (1,5 veces el límite): 46 × 429 y ninguna rechazada, en dos corridas. `up.sh` usa 150 en QA (`port-forward`) y 300 en PROD (NLB).
    - **NetworkPolicy:** `port-forward` a `order-command-service` responde 200 en readiness y las probes del kubelet siguen funcionando; un pod en `default` recibe timeout (`curl` exit 28).
    - **Memoria (requests):** plataforma 5.120 MiB de 6.588 MiB asignables; con los microservicios, nodos al **91 %** y **77 %**.
    - **Pendiente antes de BM-25:** el HPA de `order-command-service` escala a 3 réplicas por la CPU del arranque de Java y una queda `Pending` por memoria (nodo al 91 % de requests). Resolverlo con el perfil de PROD: réplicas, comportamiento del HPA (`behavior.scaleUp` y ventana de estabilización) o requests.
    - **`down.sh`: 10 min 0 s, exit 0, sin recursos huérfanos** (limpieza de Kubernetes 1 min 6 s, `terraform destroy` 8 min 21 s, verificación 19 s). Comprobado aparte con la AWS CLI: clústeres EKS, balanceadores (`elbv2` y `elb`), volúmenes EBS `available`, NAT Gateways, ENI `available`, VPC `bm-academy-vpc`, RDS e instancias EC2, todos en 0.
    - **Costo:** sesión de 1,07 h, USD 0,24 (`cost-meter.sh`); acumulado USD 1,07. Saldo del Learner Lab: **USD 49,70** ("Used $0.3 of $50") al cerrar, todavía sin reflejar las sesiones 3 y 4; la cifra de referencia es la de `cost-meter.sh` (USD 1,07 acumulado).
  - **Matriz:** con `EV-H2-03` se marcan los checkpoints QA de REQ-14 (401 sin token y con ID token, 403 con grupo incorrecto, por `port-forward`) y REQ-23 (tokens con grupos y `tenant_id` como claims). El de REQ-05 queda parcial: el 429 y la NetworkPolicy se ven en el video, pero falta OWASP ZAP. Ningún `[REQ-XX]` principal se marca: faltan los checkpoints de PROD.
- 2026-12-10: REQ-04, REQ-05, REQ-11 y REQ-23 (en curso, `feat/BM-33-auth-tenant-service`) — **BM-33, `auth-tenant-service`**, tercer microservicio (Java 21, Spring Boot 3.5.16, hexagonal): contexto Auth & Tenant de §3.2.1 sobre el pool de Cognito de ADR-014, que pasa a **Aceptada** con la verificación en vivo de BM-32 como fundamento. Sin ciclo en AWS en este PR: el despliegue en QA y la verificación en vivo quedan para BM-35.
  - **Extracción de código compartido (acordada en BM-23 para el segundo servicio Java).** Solo dos piezas en las que dos copias divergentes serían un defecto:
    - `libs/java/outbox` (`shared-outbox`): store, relay, métricas y limpieza del outbox de ADR-003. Es código concurrente delicado (advisory lock propio por servicio, lote ordenado, parar en el primer fallo) y lo usarán también payment e inventory. Cada servicio aporta su clave de lock (`BMORDER`, `BMTENANT`), el nombre del agregado para cabecera y MDC (`orderId` o ninguno) y su codec Avro.
    - `libs/java/web-identity` (`shared-web-identity`): cabeceras de identidad de Kong, `@AllowedGroups`, el interceptor de RBAC y `CorrelationIdFilter`. Es seguridad: dos copias que se separan son un agujero.
    - No se extraen `ProblemDetailsAdvice`, los interceptores de MDC, la resolución del contexto (las reglas de tenant difieren) ni los mappers Avro. `order-command-service` se refactorizó para usar las librerías sin cambiar su comportamiento (pruebas, ITs y `openapi.yaml` sin cambios en ese commit).
  - **Dominio:** `Tenant` (ACTIVE ↔ SUSPENDED; cambio de plan en cualquier estado, idempotente al mismo plan; versión para bloqueo optimista), `Ruc` con las tres reglas de verificación (persona natural módulo 10, sociedad privada y entidad pública módulo 11; §3.2.1 corregido), `Email`, `UserAccount`, `Actor` y las políticas `TenantAccessPolicy` y `RoleAssignmentPolicy`. Eventos `TenantRegistered`, `TenantSuspended`, `TenantReactivated` y `TenantPlanChanged` en `tenant-events` (3 particiones, clave tenantId, esquemas en `libs/contracts/avro/tenant`). Cobertura de líneas del dominio: 99,5 %.
  - **API** `/api/v1/tenants` detrás de Kong (Ingress con `bm-jwt`, `bm-claims`, `bm-rate-limit` y CORS): alta, consulta, suspensión, reactivación y plan (`GLOBAL_ADMIN`; la consulta también para `TENANT_OWNER` y `TENANT_STAFF` de su tenant) y usuarios del tenant (`GLOBAL_ADMIN` o `TENANT_OWNER` de ese tenant). Un usuario de tenant que consulta otro recibe 404. ProblemDetail 400/403/404/409/503 y `openapi.yaml` 3.1 con control de drift.
  - **Decisiones:**
    - `X-Tenant-Id` es opcional en este servicio: Kong solo la fija si existe la claim, y el token de `GLOBAL_ADMIN` no trae `tenant_id`.
    - Persistencia con `JdbcClient`, sin JPA (dos tablas pequeñas).
    - Un e-mail pertenece a un solo tenant (un usuario de Cognito tiene un solo `custom:tenant_id`); `CUSTOMER` no se asigna por esta API (no tiene tenant) y nadie asigna `GLOBAL_ADMIN`.
    - Asignar el mismo usuario dos veces responde 200 (201 la primera); con otro grupo u otro tenant, 409; si Cognito falla, 503 sin dejar filas.
    - Auditoría de ADR-014: cada operación de `GLOBAL_ADMIN`, lecturas incluidas, deja una línea INFO en el logger `audit` con actor, operación y tenant.
  - **Cognito** (`CognitoIdentityDirectory`, AWS SDK v2 con el cliente HTTP de `URLConnection`): `AdminCreateUser` con invitación por correo (sin `SUPPRESS`), `AdminAddUserToGroup` y `ListUsers`. Credenciales de `LabRole` por IMDS (etiqueta `aws-access: "true"`). Consistencia: la fila se inserta en la transacción y Cognito se llama al final; si Cognito falla, rollback; si el commit falla después, el reintento del mismo POST es seguro porque la llamada es idempotente para el mismo tenant, y `GET /users` muestra `MISSING` para una asignación incompleta. `ListUsers` no filtra por atributos custom: se pagina el pool y se filtra en el servicio.
  - **Perfil local:** directorio en memoria en lugar de Cognito, solo con el perfil `local`; con `academy` activo el contexto no arranca. El tenant demo se siembra con Flyway (placeholder `demo_tenant_id`): en AWS lo pasa `up.sh` desde la salida `demo_tenant_id` de la pila persistente; en Compose, un UUID propio de desarrollo en `docker-compose.yml`.
  - **`order-command-service`:** consume `tenant-events` (grupo `order-command-service-tenant-status`, `auto.offset.reset=earliest`) y guarda el estado por tenant en `order_write.tenant_status` con un upsert que solo aplica versiones nuevas. Crear un pedido de un tenant SUSPENDED responde 409 ProblemDetail; un tenant desconocido se trata como activo (documentado en su README y en §3.2.1). Errores del consumidor: un registro que no se puede deserializar se registra en WARN y se salta; cualquier otro error se reintenta con backoff exponencial (0,5 s doblando hasta 30 s) sin límite y nunca se salta. Pruebas: registro corrupto saltado, error transitorio reintentado hasta aplicarse y eventos publicados antes de arrancar el consumidor aplicados (earliest).
  - **Infraestructura:** servicio en Compose (puerto 8083, 512 MiB), values de Helm (384/512 MiB, HPA 1–3, `awsAccess: true`, Ingress `/api/v1/tenants`), comentario de `netpol-imds.yaml`, tópico en `kafka.yaml` y en `kafka-init`. `up.sh` (fase 7) lee `user_pool_id`, `bm_api_client_id`, `bm_admin_client_id` y `demo_tenant_id` con `terraform output` de la pila persistente (antes buscaba el pool por nombre) y pasa `USER_POOL_ID` y `DEMO_TENANT_ID` al servicio. `smoke.js` agrega `GET /api/v1/tenants/{demo}` (owner 200, customer 403) cuando se despliega el servicio.
  - **Verificación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde. `auth-tenant-service`: 142 pruebas unitarias y 15 ITs (Flyway con placeholder, repositorios, flujo REST hasta Kafka con Apicurio, atomicidad, Cognito contra WireMock con el protocolo JSON de AWS y drift de OpenAPI). `order-command-service`: 238 pruebas unitarias y 15 ITs. Compose: E2E 5/5 (casos a–d de HU-01 y el nuevo (e): tenant suspendido → 409, reactivado → 201); alta manual de un repartidor con el directorio en memoria (201, reintento 200, listado con `FORCE_CHANGE_PASSWORD`) y líneas de auditoría; RSS de `auth-tenant-service` 226 MiB de 512. Estático: `helm lint` y `helm template`, kubeconform 0.8.0 estricto con Kubernetes 1.37.0 y CRDs de Kong y Strimzi (13 recursos válidos), shellcheck sin hallazgos y `bash -n` de `up.sh`. Workflows sin cambios.
  - **Presupuesto de memoria QA (propuesta, se decide en BM-35):** los requests de BM-32 suman 5.568 MiB de 6.588 asignables (84,5 %); con `auth-tenant-service` (+384 MiB) serían 5.952 MiB (90,3 %). El nodo al 91 % no admite 384 MiB más y el otro pasaría del 77 % a ≈ 89 %: no queda espacio para el pod extra de un rolling update ni para que escale el HPA de ningún servicio Java (quedaría `Pending`, como ya pasó con `order-command-service`). **Propuesta:** 3 nodos en QA (+1 t3.medium, ≈ USD 0,04/h). Alternativas: `maxReplicas: 1` y `maxSurge: 0` en QA, o requests de 320 MiB (con el riesgo de que el RSS medido de los servicios Java, 226–343 MiB, supere el request).
  - **Pendientes:**
    - Verificar en vivo (BM-35) que `LabRole` permita `cognito-idp:AdminCreateUser`, `AdminAddUserToGroup` y `ListUsers`; sin ese permiso la asignación responde 503.
    - Baja y deshabilitación de usuarios: no se implementa porque ningún caso de uso de H2 la necesita (YAGNI); la suspensión del tenant ya detiene sus pedidos.
    - Reenvío de la invitación cuando vence la contraseña temporal (1 día) y límite de 50 correos diarios de Cognito sin SES.
  - **Matriz:** REQ-04 (tercer microservicio con proyecto, imagen y release propios), REQ-05 (RBAC del servicio nuevo y su ruta en Kong), REQ-11 (`svc_auth` en `auth_tenant`, dueño verificado por IT) y REQ-23 (ADR-014 Aceptada) avanzan. Ningún `[REQ-XX]` se marca: faltan el ciclo QA de BM-35 y los checkpoints de PROD.
- 2026-12-10: REQ-04, REQ-11 y REQ-16 (en curso, `feat/BM-34-order-query-service`) — **BM-34, `order-query-service`**, cuarto microservicio (Java 21, Spring Boot 3.5.16, hexagonal): lado de lectura de CQRS de Core Order en `order_read` (ADR-003). Sin ciclo en AWS en este PR: el despliegue en QA queda para BM-35.
  - **Librería compartida `libs/java/kafka-consumer` (`shared-kafka-consumer`).** Con este servicio, la regla de errores del consumidor (saltar solo lo que no se puede deserializar y reintentar todo lo demás sin límite) tendría dos copias. Se extrae por el mismo criterio que `shared-outbox` en BM-33: es una regla de corrección, y si una copia diverge (un `maxAttempts`, otra clasificación) se pierden eventos en silencio. Solo se extrae la fábrica del `DefaultErrorHandler`; listeners y mappers quedan en cada servicio. `order-command-service` la adopta sin cambiar su comportamiento: el mismo WARN y sus ITs sin cambios; sus 3 pruebas del handler pasan a la librería.
  - **Proyección:** tabla desnormalizada `order_read.orders`, con `JdbcClient` y Flyway. Cada evento se aplica en una transacción: `INSERT … ON CONFLICT DO NOTHING` + `SELECT … FOR UPDATE`, la regla del dominio y la escritura solo si cambió.
    - El estado del pedido sigue a `orderVersion`; la asignación, a la versión del trip y sin tocar las columnas del pedido.
    - El estado expuesto es derivado: `ASSIGNED` = `READY_FOR_PICKUP` + repartidor, así que `CANCELLED` nunca retrocede.
    - Una fila parcial (fleet antes de `OrderCreated`) no se ve, y `OrderCreated` la completa sin pisar la asignación.
    - `DispatchFailed` se guarda solo como dato.
    - Consumidores de `order-events`, `order-ready-topic` y `fleet-events` con grupo propio y `earliest`.
    - Cobertura de líneas del dominio: 100 %. `OrderViewTest` recorre las 120 permutaciones de llegada.
  - **API** (`openapi.yaml` 3.1 con control de drift):
    - `GET /api/v1/orders/{id}` y `GET /api/v1/orders` con filtros `status`, `from` y `to`, y paginación *keyset* (cursor opaco, `limit` ≤ 100).
    - `CUSTOMER` ve solo sus pedidos; `TENANT_OWNER` y `TENANT_STAFF`, los de su tenant. Lo que no puede ver responde 404.
    - La consistencia eventual (404 o el estado anterior justo después de un comando) está documentada en el README y en el OpenAPI.
  - **Kong:** el chart admite `ingress.methods` (anotación `konghq.com/methods`). El Ingress de `order-query-service` es `/api/v1/orders` solo con `GET`; la ruta de comandos no cambia y Kong prefiere la ruta con más condiciones (ADR-010). `test-kong-gateway.mjs`: 25/25, con GET → query, POST → command, GET sin token → 401 y *preflight* de GET.
  - **Métricas (ADR-003):**
    - `order_projection_lag_seconds{topic}` (registro Kafka → commit) es la que valida el gate: `load-verify` falla si su p95 es ≥ 500 ms.
    - `order_projection_end_to_end_seconds{topic}` (`occurredAt` → commit, incluye el relevo del outbox) solo se reporta en el *job summary*, junto con el p95 por tópico.
  - **Defecto encontrado en Compose y corregido:** `fleet-events` llega comprimido con Snappy (franz-go). En la imagen Alpine (musl), snappy-java no podía cargar su librería nativa y la partición quedaba detenida, reintentándose sin fin como dicta la regla. El E2E (a) lo detectó y el evento se proyectó al reiniciar con la imagen corregida. Corrección: `gcompat` en la imagen de runtime. Los ITs no lo detectaban: corren en el host (glibc) y el productor de prueba no comprimía; ahora el productor de los ITs comprime con Snappy.
  - **Verificación local:**
    - `nx affected -t lint test integration-test build --base=origin/qa` en verde (8 proyectos).
    - `order-query-service`: 201 pruebas unitarias y 15 ITs: Flyway, flujo con el serializador real, eventos repetidos y desordenados, cancelación contra asignación tardía, consumidor con `earliest`, error transitorio reintentado, registro corrupto saltado, *keyset*, métricas y drift.
    - `order-command-service`: 235 pruebas unitarias y 15 ITs.
    - Compose: E2E 5/5. El caso (a) lee `ASSIGNED` con el `courierId` del evento en < 5 s desde el *ready*, y otro cliente recibe 404.
    - RSS de `order-query-service`: 234–244 MiB de 512.
    - Estático: `helm lint` de los 5 escenarios de `ci/` y de los values de los tres servicios Java; kubeconform 0.8.0 estricto con Kubernetes 1.37.0 y CRDs de Kong (10 recursos válidos); el esquema rechaza un método inválido; shellcheck (solo el SC1091 informativo previo) y `bash -n` de `up.sh`; actionlint de `release-gate.yml` (solo cambia el comentario).
  - **Carga local (k6, 3 flujos/s, 181 pedidos, stack recién creado, 200 repartidores):**

    | Corrida | Proyección p95 (gate < 500 ms) | Por tópico (order / ready / fleet) | Extremo a extremo p95 | Dispatch p99 (gate < 1 s) | HTTP p99 |
    |---|---|---|---|---|---|
    | 1 | **82 ms** | 79 / 92 / 58 ms | 740 ms | 2,10 s | 1,13 s |
    | 2 | **190 ms** | 174 / 199 / 348 ms | 1,85 s | 2,24 s | 1,50 s |
    | 3 (sin `order-query-service`) | — | — | — | 1,60 s | 1,63 s |

    - La proyección cumple con margen.
    - El p99 de dispatch falló en las tres corridas, también con `order-query-service` detenido: la máquina de desarrollo tuvo pausas de hasta 2 s en todas las peticiones HTTP (p99 de `http_req_duration` de 1,1–1,6 s). Es un problema del entorno local en esta sesión, no de BM-34. La medición válida es la del job `load` de `release-gate` en GitHub Actions al hacer push a `qa`; `workflow_dispatch` no se puede lanzar desde la rama porque el workflow aún no está en `main`.
    - **Dato para decidir más adelante (umbral de 1 s):** el p95 de extremo a extremo superó 1 s en la corrida 2 (1,85 s; 740 ms en la 1). Con las pausas del entorno no se puede atribuir al relevo del outbox de `order-command-service` (ciclo de 500 ms). Si la medición de CI también pasa de 1 s, evaluar bajar ese intervalo (ADR-003).
  - **Smoke (`smoke.js`):** con `SMOKE_ORDER_QUERY=1`, que `up.sh` activa al desplegar el servicio, se hace un GET del pedido creado con el token del cliente y sondeo de hasta 10 s → 200. Se omite el 404 con el owner de otro tenant: todos los usuarios semilla son del tenant demo. Lo cubren los ITs y el E2E (d).
  - **Presupuesto de memoria QA (se decide en BM-35):** con 4 servicios Java, los requests serían 5.568 + 384 (`auth-tenant-service`) + 384 (`order-query-service`) = **6.336 MiB de 6.588 asignables (96,2 %)**. Quedan 252 MiB, sin espacio para un *rolling update* ni para el HPA. Refuerza la propuesta de BM-33 (3 nodos en QA) o la alternativa de desplegar en QA solo el subconjunto del hito.
  - **Diferencias con el diseño de referencia (ADR-003):** sin índices GIN ni búsqueda por texto (YAGNI), sin caché Redis, sin `processed_events` ni `SETNX` (la versión ya da idempotencia), y `JdbcOrderViewStore` en lugar de `PostgresOrderReadModelAdapter`. Además, el índice extra `(tenant_id, created_at, order_id)` cubre la lista del comercio sin filtro.
  - **Matriz:** avanzan REQ-04 (cuarto microservicio con proyecto, imagen y release propios), REQ-11 (`svc_order_qry` en `order_read`, dueño y aislamiento verificados por IT) y REQ-16 (lado de lectura de CQRS y gate de retraso de proyección). Ningún `[REQ-XX]` se marca: faltan el ciclo QA de BM-35 y los checkpoints de PROD.
- 2026-12-11: REQ-05, REQ-08, REQ-13, REQ-18 y REQ-22 (en curso, `infra/BM-35-prod-readiness`) — **BM-35, preparación de PROD y ciclo QA con los 4 servicios de H2 (sesión 5).**
  - **LabRole y Cognito desde `auth-tenant-service` (verificado en vivo):**
    - `demo-owner` asignó `TENANT_STAFF` a un email nuevo con `POST /api/v1/tenants/{tenant}/users` a través de Kong, en QA, con el pod usando `LabRole` por IMDS.
    - Respuestas: 201 y, al repetir la misma solicitud, 200 (idempotente).
    - `aws cognito-idp admin-get-user`: usuario `FORCE_CHANGE_PASSWORD`, habilitado, `email_verified` y `custom:tenant_id` del tenant demo. `admin-list-groups-for-user`: `TENANT_STAFF`.
    - **La invitación de Cognito llegó al buzón del usuario.** Es la evidencia de que `LabRole` permite `cognito-idp:AdminCreateUser` y `AdminAddUserToGroup` desde el servicio. Cierra el pendiente de BM-33; no hace falta el plan alternativo (503).
  - **Ciclo QA (sesión 5, sin video):**
    - Imágenes `b92e0ef` publicadas con `academy-publish.yml` desde la rama.
    - `up.sh --profile integration` con 3 nodos: **28 min 22 s** (`terraform apply` 19 min 11 s, plataforma 5 min 16 s, servicios 1 min 25 s), nodos en `us-east-1a` (1) y `us-east-1b` (2).
    - `down.sh`: 29 recursos destruidos en 9 min 29 s, **sin recursos huérfanos**. 1.46 h y USD 0.39.
    - Durante el ciclo no se cambió código de servicios ni scripts. Se corrigió solo el comentario del chart sobre la causa del HPA.
  - **Capacidad medida (QA, 3 × t3.medium, 9.881 MiB y 5.790 mCPU asignables):**
    - Requests de la plataforma: 5.256 MiB (53 %) y 2.510 mCPU (43 %), por namespace en `deploy-platform.sh`.
    - Con los 4 servicios: 6.472 MiB (65,5 %); por nodo, 70 %, 57 % y 68 % de memoria y 45–60 % de CPU. Uso real (`kubectl top`): 44–65 % de memoria y 18–32 % de CPU.
    - Pico teórico de QA (los 3 Java en 3 réplicas): +2.304 MiB ≈ 8,6 GiB (≈ 89 %). Cabe sin el 4.º nodo.
    - **PROD (cálculo):** estado estable ≈ 7,9 GiB de 9,6 GiB en 3 nodos (≈ 80 %), contando el 2.º Kong, 2 réplicas por servicio y Cluster Autoscaler (128 MiB). El pico del HPA (todos los Java y fleet en 3 réplicas) ≈ 9,4 GiB: necesita el 4.º nodo (≈ 72 % de 12,9 GiB).
  - **HPA y arranque de Java (medido):**
    - La JVM gasta ≈ 1,6–1,7 vCPU al arrancar, pero antes de la readiness, y el HPA descarta esas muestras. Reiniciar `order-command-service` sin tráfico, con la subida por defecto, se quedó en 1 réplica.
    - El pico que cuenta es el del primer tráfico a un pod en frío. Con `hpa.behavior=null` (comportamiento anterior), el smoke llevó el HPA al 150 % durante una muestra y **subió de 1 a 3 réplicas en 18 s** (reproduce BM-32).
    - Con el `behavior` nuevo (estabilización de 180 s, 1 pod por minuto), el mismo caso (pod en frío + smoke, 211 %) **se quedó en 1 réplica**. Ningún Java pasó de 1 réplica durante `up.sh` ni en los 15 min siguientes (muestras cada 15 s).
    - Requests de CPU sin cambios: los Java usan 7–40m en reposo.
  - **Smoke por Kong (`up.sh`):** todo `[ok]`. Flujo del pedido 201/204/204/204; 401 sin token y con ID token; 403 a un `CUSTOMER`; GET del tenant 200 (owner) y 403 (customer); GET del pedido en `order-query-service` 200; ráfaga de 150 con 28 × 429.
  - **Cluster Autoscaler con `LabRole` (verificado):**
    - Etiquetas del ASG `k8s.io/cluster-autoscaler/enabled=true` y `k8s.io/cluster-autoscaler/bm-academy=owned` presentes (las pone EKS).
    - Con `maxSize` temporal 4 y CA 1.37.0 (`scale-down-unneeded-time` y `scale-down-delay-after-add` reducidos a 1 min solo para la prueba), un pod de 2.000 MiB que no cabía disparó `3->4 (max: 4)` en 11 s y quedó `Running` en el nodo nuevo (`us-east-1a`) a los **54 s**.
    - Al borrarlo, CA retiró el nodo vacío: fuera del clúster a los **168 s**, ASG de vuelta en desired 3.
    - Sin errores de permisos. No hace falta el plan alternativo (desired 4 fijo).
    - Después se restauró `maxSize=3` y se desinstaló CA.
  - **Carga de PROD reducida (`prod-load.sh --profile integration --scale 0.2 --duration 1m`, 200 repartidores de courier-sim):**
    - 603 solicitudes de carga (9,1/s), **0 % de errores y ningún 429**, p95 296 ms y p99 323 ms.
    - 12 flujos completados, 12 pedidos `ASSIGNED` y 0 `DispatchFailed`.
    - p99 de `dispatch_assignment_seconds`: 72 ms; p95 de `order_projection_lag_seconds`: 74,5 ms (211 observaciones).
    - Verificador en verde. Al terminar no quedaron procesos de courier-sim ni port-forwards.
  - **OWASP ZAP (`zap-scan.sh --profile integration`):**
    - API scan autenticado de las 3 APIs Java: **0 High, 0 Medium** y 1 Low por API (10036, `Server: kong/3.9.5`). Ningún `IGNORE` en `infra/zap/rules.tsv`.
    - Los logs de Kong durante el escaneo muestran 403 (RBAC), 400 (validación) y 404, **ningún 401** (el token se usó) y **ningún 5xx**. Los pods, sin reinicios.
    - Reportes en `~/.bm-academy/zap/20261211T084604Z`.
  - **Decisiones:**
    1. QA con 3 nodos fijos (3/3/3) y PROD 3/3/4 con Cluster Autoscaler (ADR-007, ADR-013).
    2. PROD con HPA de 2 a 3 réplicas: REQ-18 exige ≥ 2 réplicas con PDB, así que el mínimo no puede ser 1. El checkpoint PROD de REQ-22 se reescribe como «HPA escala `order-command-service` de 2 a 3 réplicas bajo la carga de k6» (`docs/requirements.md`).
    3. `behavior.scaleUp` en el chart en lugar de subir los requests de CPU.
    4. Kong con 2 réplicas por AZ y PDB en PROD (ADR-010).
    5. Los consumidores Kafka y MQTT y los outbox ya funcionan con varias réplicas, sin cambios de código (ADR-013).
    6. CI de Maven con repositorio local del workspace, caché y reintentos (ADR-013).
  - **Pendientes para BM-25 (PROD):**
    - `prod-load.sh --profile full` (50 RPS contra el NLB);
    - `zap-scan.sh --profile full`;
    - `aws elbv2 describe-target-health` con un destino sano por AZ;
    - borrar un pod y drenar un nodo bajo k6 (PDB);
    - HPA de 2 a 3 réplicas y Cluster Autoscaler 3 → 4 bajo carga;
    - video `EV-H2-01`.
    - Opcional: ocultar la cabecera `Server` de Kong (`KONG_HEADERS=off`), único Low de ZAP.
  - **Matriz:** ningún `[REQ-XX]` se marca. Avanzan:
    - REQ-05: ZAP sin High; el checkpoint QA se cumple con reporte escrito, sin video.
    - REQ-08: carga de PROD lista.
    - REQ-13: `up.sh` < 45 min y `down.sh` sin huérfanos, sin video.
    - REQ-18 y REQ-22: overlays de HA y Cluster Autoscaler verificado.
- 2026-12-23: H2 (`infra/BM-36-ci-visible-tests`, PR #28; `infra/BM-36-separate-test-workflows`) — **BM-36, pruebas visibles en el pipeline.**
  - **PR #28:** el job `affected` de `ci.yml` se dividió en tres jobs en paralelo con el mismo setup: `lint-build` («Lint and build»), `unit-tests` («Unit tests») y `functional-tests` («Functional tests (Testcontainers)»).
  - Los jobs de pruebas publican los reportes JUnit de Surefire y Failsafe en el resumen del job y como check (`mikepenz/action-junit-report` v6.7.1, fijada por SHA). Go y Vitest no generan JUnit hoy.
  - En los PR hacia `main` los tres comandos corren con `--skip-nx-cache`.
  - **Workflows separados por tipo de prueba** (segundo PR, a pedido del profesor). Cada tipo de prueba es su propio workflow en GitHub Actions, con el mismo setup y los mismos nombres de check:
    - `Lint and Build` (`lint-build.yml`);
    - `Unit Tests` (`unit-tests.yml`);
    - `Functional Tests` (`functional-tests.yml`);
    - `E2E Tests` (`e2e-tests.yml`, job `e2e`);
    - `Load Tests` (`load-tests.yml`, job `load`);
    - `ci` queda solo con `commitlint` y `terraform`.
  - `release-gate.yml` se dividió en `e2e-tests.yml` y `load-tests.yml`, con sus mismos triggers (PR hacia `main`, push a `qa`, `workflow_dispatch`).
  - Cada workflow usa `concurrency.group: ${{ github.workflow }}-${{ github.ref }}`, así que los workflows de una misma rama no se cancelan entre sí.
  - Se eliminó el agregador `affected`. La protección de `qa` y `main` ahora exige los checks por nombre de job: «Lint and build», «Unit tests» y «Functional tests (Testcontainers)» (más `e2e` y `load` en `main`).
  - **Corrección del reporte JUnit:** `report_paths` tenía dos líneas (`apps` y `libs/java`) y un solo `check_name`. La acción creaba dos checks con el mismo nombre y el de `libs` salía vacío; además, `*.xml` tomaba `failsafe-summary.xml`. Ahora hay un solo glob por reporte (`**/target/surefire-reports/TEST-*.xml` y `**/target/failsafe-reports/TEST-*.xml`), que crea un único check con los resultados reales.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-24: REQ-05, REQ-08, REQ-12, REQ-13, REQ-14, REQ-16, REQ-18 y REQ-22 (en curso, `docs/BM-25-prod-cycle-h2`) — **BM-25, ciclo de PROD de H2 desde `qa` (sesión 6)**, commit probado X = `7b6f2a5`. Videos: [`EV-H2-01`](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing) (bloques A y F) y [`EV-H2-04`](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing) (bloque C).
  - **Excepción de BM-25: validado en PROD sin video; lo principal está en EV-H2-01 y EV-H2-04.** Se aplica solo a este ciclo y a los bloques B, D, E y G y al ciclo `up.sh`/`down.sh` (REQ-13), que tienen evidencia escrita en esta entrada.
  - Durante el ciclo no se cambió código, scripts ni workflows. Las horas son de Ecuador (UTC−5).
  - **Ciclo:**
    - `academy-publish` sobre `qa` con los 4 servicios: 4 min 11 s; los 4 tags `7b6f2a5` verificados en ECR.
    - `up.sh --profile full`: **25 min 53 s** (`terraform apply` 17 min 15 s, esquemas 1 min 15 s, plataforma 5 min 8 s, identidad 28 s, servicios 1 min 25 s, smoke 10 s). Red privada con NAT, NLB público y 3 nodos sin IP pública: 2 en `us-east-1a` y 1 en `us-east-1b`.
    - `down.sh`: **13 min 2 s**, 32 recursos destruidos, **sin recursos huérfanos**. Consultas directas a AWS (`ec2`, `elbv2`, `rds`, `eks`): 0 instancias, balanceadores, target groups, NAT, EIP, volúmenes EBS, RDS y clústeres.
    - Total: 2.41 h (04:21 a 06:45) y USD 0.82 (`cost-meter.sh`), más ≈ USD 0.02 del 4.º nodo, que el medidor no cuenta.
  - **A. Smoke por el NLB** (`infra/k6/smoke.js`, ráfaga de 300): 18 de 18 comprobaciones. Flujo 201/204/204/204, 401 sin token y con ID token, 403 a un `CUSTOMER`, lectura del pedido 200 y 67 × 429.
  - **B. Alta disponibilidad** (`aws elbv2 describe-target-health`, `kubectl get pods -o wide`, `kubectl get pdb -A`): 1 destino sano por AZ en los 2 target groups; el nodo sin Kong aparece `unhealthy` por `externalTrafficPolicy: Local`. Los 4 servicios y Kong con 2 réplicas, una por zona, y 5 PDB con `minAvailable: 1`.
  - **C. Carga contra el NLB** (`prod-load.sh --profile full --duration 7m`):

    | Medida | Base (`--scale 1`) | Repetición (`--scale 1.5`) | Límite |
    |---|---|---|---|
    | Solicitudes | 21.006 (49,26/s) | 31.505 (74,01/s) | |
    | Errores / 429 | 0 % / 0 | 0 % / 0 | < 0,1 % / 0 |
    | p95 HTTP | 176,5 ms | 180,0 ms | < 500 ms |
    | Pedidos listos / asignados / fallidos | 421 / 421 / 0 | 631 / 631 / 0 | todos asignados |
    | p99 de `dispatch_assignment_seconds` | 84,9 ms | 73,4 ms (acumulado) | < 1 s |
    | p95 de `order_projection_lag_seconds` | 70,0 ms | 85,9 ms (acumulado) | < 500 ms |

    - **El HPA no escaló:** los servicios siguieron en 2 réplicas y 3 nodos. `order-command-service` tuvo picos de 103 % (base) y 73 % (repetición), sin mantenerse 3 min sobre el 60 %.
    - Un primer intento con `--couriers 700` no llegó a enviar carga: las conexiones MQTT simultáneas saturaron `kubectl port-forward` en Windows. Se usaron los 200 repartidores del script y 3 grupos adicionales de 200, cada uno con su `port-forward`.
  - **D. Drenado bajo carga** (`prod-load.sh --profile full --duration 3m --couriers 200` con los 3 grupos adicionales; `kubectl drain ip-10-40-42-25.ec2.internal --ignore-daemonsets --delete-emptydir-data`):
    - Nodo drenado: `ip-10-40-42-25` (`us-east-1a`), con réplicas de `auth-tenant-service`, `fleet-dispatch-engine` y `order-command-service`, además de Apicurio, RabbitMQ, Grafana, el operador de Prometheus, metrics-server y una réplica de ebs-csi-controller. Mosquitto se movió antes a otro nodo. No tenía Kong, Kafka ni Redis, así que el failover de Kong no se probó.
    - Drenado en 11 s (06:19:16 a 06:19:27). **1 error en 9.007 solicitudes (0,011 %)**, p95 189,2 ms, 181 de 181 pedidos asignados. Cada servicio mantuvo al menos 1 réplica disponible.
    - **Cluster Autoscaler 3 → 4:** el nodo `ip-10-40-67-194` se registró a las 06:19:58 en `us-east-1b`. De los pods desalojados, solo Grafana se programó ahí.
    - Las réplicas nuevas de `auth-tenant-service` y `fleet-dispatch-engine` quedaron `Pending` unos 3 min, hasta el `uncordon`: el reparto entre zonas (`DoNotSchedule`) las exigía en `us-east-1a`.
  - **E. OWASP ZAP contra el NLB** (`zap-scan.sh --profile full`, 9 min 52 s): **0 High, 0 Medium**, 1 Low por API (10036, cabecera `Server`) y 119 reglas en PASS por API. El único Service `LoadBalancer` es el de Kong y RDS tiene `PubliclyAccessible = false`.
  - **F. Arquitectura y OpenAPI:** ArchUnit y go-arch-lint en verde en las corridas de CI de `f063350` (PR #29, 636 pruebas unitarias, sin caché), con el mismo código que `7b6f2a5` (solo cambian `CLAUDE.md` y `docs/`). OpenAPI 3.1.0 de los 3 servicios Java consultado por `port-forward`.
  - **G. Respaldo → Lambda → Athena** (`kubectl create job --from=cronjob/pg-backup`; consulta a `bm_backups.backup_manifests` en el workgroup `bm-academy`): volcado `backups/20261224T112301/barriomarket.dump` (5.092.629 B), manifiesto escrito por la Lambda y Athena `SUCCEEDED` (655 bytes escaneados, 688 ms), una fila con `environment = prod`.
  - **Matriz:** se marcan los checkpoints de PROD de REQ-05, REQ-08, REQ-12, REQ-13 y REQ-16. Ningún `[REQ-XX]` principal se marca: les falta su checkpoint de QA. Siguen pendientes en PROD:
    - REQ-14: falta medir la latencia añadida del gateway (401 y 403 por el NLB, comprobados en A).
    - REQ-18: Payment y Tracking aún no existen; B y D pasan con los servicios actuales.
    - REQ-21: Swagger UI no está publicado por Kong.
    - REQ-22: el Cluster Autoscaler agregó el 4.º nodo en D; **falta el escalado del HPA** de `order-command-service` de 2 a 3 réplicas.
  - **Pendientes para ramas aparte:**
    - ~~ocultar el ID de la cuenta de AWS en el log de `academy-publish` (el repositorio es público);~~ Cerrado en BM-40.
    - ~~ocultar la versión de Kong en la cabecera `Server` (`KONG_HEADERS=off`), único Low de ZAP.~~ Cerrado en BM-40, sin usar `off`.
- 2026-12-24: **Inicio del Sprint 3 (H3 — Logística en vivo + web)** y planificación (`docs/BM-39-sprint-3-planning`, BM-39).
  - [ADR-015](adr/ADR-015-apps-cliente-y-dominio.md): las apps crecen con el backend, configuración en ejecución, web servida por Kong y dominio en enero. La web de REQ-03 se adelanta de H5; el requerimiento se cierra en H5.
  - Propuesta de diseño incorporada en `docs/ux/`, con la cobertura de sus 84 piezas frente al backend: 6 cubiertas, 59 incompletas y 19 en conflicto.
  - Servicios sin hito asignados: `payment-service` e `inventory-service` a H4, `merchant-ops-service` a H5.
  - **Hallazgos de la revisión:** un `CUSTOMER` puede cancelar el pedido de otro cliente de la misma tienda si conoce su id (BM-37), y `POST /api/v1/orders` acepta el precio que envía el cliente (se corrige con el catálogo, en H4).
- 2026-12-24: REQ-05 (en curso, `fix/BM-37-order-cancellation-ownership`) — **BM-37, el cliente solo cancela sus propios pedidos y hasta que la tienda acepte.** Corrige el hallazgo de BM-39 en `order-command-service`.
  - **Regla:**
    - `CUSTOMER`: solo pedidos cuyo `customerId` es su `sub`, en CREATED o PAID. Un pedido ajeno responde el mismo 404 que uno inexistente; desde ACCEPTED, el propio responde 409. La propiedad se comprueba antes que el estado.
    - `TENANT_OWNER`: sin cambios (antes de IN_TRANSIT). Con los dos grupos se aplica su regla.
    - `TENANT_STAFF`: sigue en 403; con `CUSTOMER`, se aplica la regla del cliente.
  - **Diseño:** `CancelOrderCommand` lleva un `Canceller` del dominio (cliente con su id, o comercio) y `Order.cancel` aplica la regla; `OrderController` traduce los grupos. La tabla de transiciones, Avro, las migraciones y las reglas de `ArchitectureTest` no cambian. La comprobación usa el pedido cargado en la transacción, así que el bloqueo optimista cubre el caso en que la tienda acepta mientras el cliente cancela (probado en `OrderRepositoryIT`).
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde en 1 min 37 s: 285 pruebas unitarias y 17 de integración, 0 fallos; cobertura de líneas de `domain` 90,7 % (185/204). E2E contra Compose, sin modificarla: 5/5.
  - `openapi.yaml` regenerado (solo cambia `cancellation`), y README, ADR-014 y `docs/ux/README.md` actualizados: CUS-12.m1 pasa de Conflicto a Incompleto, porque falta el reembolso.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-25: REQ-05 y REQ-16 (en curso, `feat/BM-38-order-rejection`) — **BM-38, rechazo de pedidos con motivo.** Primer uso de `PAID → REJECTED`, que ya estaba en el dominio. Lo necesita MER-04.
  - **Regla:** `POST /api/v1/orders/{id}/rejection` con `{"reason": "…"}` (obligatorio, máximo 500 caracteres) para `TENANT_OWNER` y `TENANT_STAFF`. Solo desde PAID; en otro estado, 409. Las reglas de cancelación de BM-37 no cambian.
  - **Contrato:** `OrderRejected.avsc` nuevo, en `order-events`; los demás esquemas no cambian.
  - **Escritura:** mismo diseño que `acceptance`. `rejection_reason` en la migración V3, separado de `cancellation_reason`. Si la tienda acepta y rechaza a la vez, gana una sola operación.
  - **Lectura:** estado `REJECTED`, `rejectionReason` y `rejectedAt` (migración V2), también como filtro `status=REJECTED`.
  - **Despliegue gradual:** `order-query-service` va antes que `order-command-service`, porque la versión anterior saltaría `OrderRejected` (ADR-003). QA y PROD se crean de cero, así que hoy no les afecta.
  - **Kong no cambia:** la ruta de lectura solo admite `GET` y el resto de métodos llega a `order-command-service`.
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde (8 proyectos):
    - `order-command-service`: 319 pruebas unitarias y 22 de integración; cobertura de líneas de `domain` 93,4 % (198/212).
    - `order-query-service`: 231 unitarias y 17 de integración; `domain` 100 % (207/207).
    - `auth-tenant-service`: 142 unitarias y 15 de integración. `fleet-dispatch-engine`: unitarias y las 5 de integración. Sin cambios en su código.
    - `e2e-tests`: 55 pruebas de los helpers.
  - **E2E contra Compose** (imágenes reconstruidas, proyecto `bm38` aparte): 6/6, con el caso nuevo (f).
  - `docs/ux/README.md`: MER-04 pasa de Conflicto a Incompleto; faltan marcar productos agotados y el reembolso. Totales: 6 cubiertas, 61 incompletas y 17 en conflicto.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-25: REQ-05, REQ-07 y REQ-14 (en curso, `fix/BM-40-hide-account-id-and-kong-version`) — **BM-40, ID de la cuenta de AWS oculto en los logs de publicación y Kong sin cabeceras de versión.** Cierra los dos pendientes de BM-25.
  - **`academy-publish.yml`:**
    - `mask-aws-account-id: true` en `configure-aws-credentials`: GitHub enmascara la cuenta desde ese paso, también dentro del registry (login y logout de ECR, `ECR_REGISTRY` y buildx). Los mensajes propios solo muestran la región y el tag.
    - `NX_NO_CLOUD=true` en "Build and push to ECR", para que la salida de buildx no llegue a Nx Cloud, donde la máscara de GitHub no se aplica. `docker-push` no usa caché ni depende de otros targets. Se quita `NX_CLOUD_ACCESS_TOKEN`, porque ningún otro paso ejecuta Nx.
    - `ECR_REGISTRY` es la salida de un paso del mismo job, así que la máscara no cambia su valor.
  - **Kong:** `env.headers: "latency_tokens, X-Kong-Request-Id"` en `kong.yaml`: se quitan `Server` y `Via` y se conservan las latencias para BM-49 (ADR-010).
  - **Validación local:**
    - `test-kong-gateway.mjs` con `kong:3.9.5`: 35/35. Sin el cambio, 28/35: fallan las 7 comprobaciones de `Server` y `Via`.
    - `helm template` del chart 3.4.1 con los values de QA y de PROD: `KONG_HEADERS` con el valor correcto.
    - actionlint 1.7.12 sin hallazgos y `k6 inspect` de `smoke.js` correcto. Sus comprobaciones nuevas, ejecutadas con k6 contra un Kong local, fallan sin el cambio y pasan con él.
    - `nx affected -t lint test integration-test build --base=origin/qa`: 0 tareas, ningún proyecto afectado.
  - **Prueba en vivo de la máscara:** se ejecuta `academy-publish` desde esta rama antes del merge; su resultado queda como comentario en el PR.
  - **Pendiente para el ciclo de QA (BM-50):** comprobar las cabeceras en el clúster con `smoke.js` y repetir OWASP ZAP (regla 10036).
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-25: REQ-05, REQ-15 y REQ-16 (en curso, `feat/BM-44-trip-lifecycle`) — **BM-44, ciclo del viaje hasta la entrega.** El repartidor avisa el retiro y la entrega, el pedido llega a DELIVERED y el repartidor queda libre para otro viaje. BM-45 y BM-46 dependen de esto.
  - **Contratos nuevos:** MQTT `couriers/{id}/trip-events`; Avro `TripStarted` y `TripCompleted` (`fleet-events`), `OrderInTransit` y `OrderDelivered` (`order-events`). Los existentes no cambian.
  - **Viaje (`fleet-dispatch-engine`):** `ASSIGNED → IN_TRANSIT → DELIVERED`, migración 3. Un viaje activo por repartidor cuenta los dos estados. La liberación en Redis es atómica y solo actúa sobre el viaje entregado. Reintentos MQTT acotados a 1,5 s de espera (ADR-004).
  - **Pedido (`order-command-service`):** consume `fleet-events` y avanza con la tabla de transiciones actual, sin modificarla. `ASSIGNED` no publica evento (excepción en ADR-003). Un evento repetido o de un pedido cancelado se salta y no detiene la partición.
  - **Lectura (`order-query-service`):** `IN_TRANSIT` y `DELIVERED`, `inTransitAt` y `deliveredAt` (migración V3), también como filtro de estado.
  - **`libs/java/kafka-consumer`:** un registry caído (conexión, *timeout* o 5xx) ya no cuenta como registro corrupto: se reintenta. Los datos corruptos y el esquema desconocido (404) se saltan (ADR-003).
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde (8 proyectos):
    - `fleet-dispatch-engine`: 98 pruebas unitarias y 10 de integración; cobertura de `domain` 94,3 % (99/105). go-arch-lint también en Linux, sin avisos.
    - `order-command-service`: 340 unitarias y 26 de integración; `domain` 95,6 % de líneas (216/226).
    - `order-query-service`: 235 unitarias y 19 de integración; `domain` 100 % (227/227).
    - `auth-tenant-service`: 142 unitarias y 15 de integración, sin cambios en su código. Librerías Java: 70 unitarias. `e2e-tests`: 57 pruebas de los helpers.
  - **E2E contra Compose** (imágenes reconstruidas, proyecto `bm44` aparte): 8/8, con los casos nuevos (g) y (h). La primera corrida falló y encontró un error que las pruebas de integración no ven: la imagen Alpine de `order-command-service` no podía descomprimir `fleet-events` (Snappy). Se agregó `gcompat`, como en `order-query-service`; al arrancar la imagen corregida, los pedidos atascados llegaron solos a DELIVERED.
  - **Carga contra Compose** (200 repartidores, umbrales sin cambios): **pasa en GitHub (workflow Load Tests sobre esta rama), pero no en este equipo, tampoco con `qa` sin estos cambios.** En todas las corridas se asignó el 100 % de los pedidos, sin errores HTTP; en la primera se comprobó además que los 180 llegaron a DELIVERED.

    | Corrida | p99 de asignación (< 1 s) | p95 de proyección (< 500 ms) | Resultado |
    |---|---|---|---|
    | Rama, GitHub | 129,7 ms | 49,4 ms | **Pasa** |
    | Rama, 1.ª | 2,05 s | 128,7 ms | No pasa |
    | Rama, 2.ª | 2,10 s | 137,4 ms | No pasa |
    | `qa` (`9906b4b`) | 1,05 s | 96,1 ms | No pasa |
    | Rama, PostgreSQL sin `fsync` | 65,9 ms | 25,0 ms | Diagnóstico |
    | `qa`, PostgreSQL sin `fsync` | 64,9 ms | 24,5 ms | Diagnóstico |

    De 2 a 5 asignaciones por corrida caen en pausas de 1 a 3 s del disco, que frenan a la vez a todos los servicios; el resto tarda menos de 100 ms. Sin esperas de disco, la rama y `qa` dan lo mismo. El workflow E2E Tests también pasa sobre esta rama: 8/8.
  - `docs/ux/README.md`: CUS-13, CUR-06, CUR-08 y CUR-09 ya tienen endpoint o tópico y siguen incompletas. Totales iguales (6, 61 y 17); las incompletas sin endpoint pasan de 41 a 37.
  - **Limitaciones conocidas:** si el dueño cancela un pedido ya asignado, el viaje sigue activo hasta BM-45 (resuelto el 2026-12-26, ver la entrada siguiente). Un aviso publicado sin ninguna réplica del motor conectada se pierde y la app debe reenviarlo.
  - **Despliegue gradual:** lectura, comandos y fleet, en ese orden (ADR-003). QA y PROD se crean de cero.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-26: REQ-15 (en curso, `feat/BM-45-dispatch-grpc`) — **BM-45, gRPC `DispatchService`: consultar y cancelar viajes.** Si el dueño cancela un pedido listo o asignado, el viaje se cancela y el repartidor queda libre. Resuelve la limitación de BM-44.
  - **Contrato:** `dispatch.proto` con `GetTrip` y `CancelTrip` (diferencias con el diseño en §6.3 de la propuesta). Proyecto Nx `contracts-proto` con `buf lint`; `buf breaking` en «Lint and Build». La primera versión no tiene línea base y se salta de forma explícita; en local, renumerar un campo o borrar un archivo falla y agregar un campo pasa.
  - **Servidor (`fleet-dispatch-engine`):** puerto 9090, migración 4. `CancelTrip` es idempotente y libera al repartidor después del commit. Cubre la cancelación que llega antes que el viaje y la que llega justo después de aceptar (ADR-004).
  - **Cliente (`order-command-service`):** comprueba el pedido, detiene el viaje sin transacción abierta y después cancela el pedido, con un máximo de 3 intentos. 409 si el repartidor ya lo retiró y 503 con `Retry-After` si el motor no responde; en los dos casos el pedido no cambia (ADR-003).
  - **Versiones:** grpc-java 1.86.0 con protobuf 3.25.9 y transporte OkHttp; grpc-go 1.86.0; buf 1.76.0. La etapa de build de la imagen Java pasa de Alpine a Ubuntu, porque `protoc` necesita glibc; la final sigue en Alpine.
  - **Despliegue:** puerto gRPC opcional en el chart `bm-service`, desactivado por defecto; los demás servicios renderizan igual que antes. Sin ruta en Kong y sin cambios en la NetworkPolicy.
  - **CI:** E2E Tests y Load Tests dejan de usar Nx Cloud (`NX_NO_CLOUD: "true"`, sin token): sus targets no usan caché, cada ejecución conectada gasta 500 créditos y el plan gratuito está al 90 % (ADR-001). Los demás workflows no cambian.
  - **Validación local:** `nx affected -t lint test integration-test build --base=origin/qa` en verde (9 proyectos):
    - `fleet-dispatch-engine`: 122 pruebas unitarias y 16 de integración; cobertura de `domain` 94,4 % (102/108). `-race` y go-arch-lint también en Linux, sin avisos. Sin el arreglo de cada carrera, sus pruebas fallan.
    - `order-command-service`: 387 unitarias y 34 de integración; `domain` 96,0 % de líneas (238/248).
    - `order-query-service`: 235 unitarias y 19 de integración. `auth-tenant-service`: 142 y 15. Sin cambios en su código. Librerías Java: 70 unitarias. `e2e-tests`: 59 pruebas de los helpers..
  - **E2E contra Compose** (imágenes reconstruidas, proyecto `bm45` aparte): 9/9, con el caso nuevo (i). Con un motor modificado para no liberar al repartidor, el caso (i) falla en la lectura de Redis, como debe.
  - **Prueba manual con el motor detenido:** 503 en 2,3 s con `Retry-After: 2`, pedido y outbox sin cambios y readiness en 200. Al arrancar el motor, la misma cancelación responde 204. En Compose hay que esperar unos 10 s: el nombre de un contenedor detenido desaparece del DNS y la JVM recuerda ese fallo. En Kubernetes el nombre del Service no desaparece.
  - **Memoria** (`docker stats`, en reposo y después de la E2E): `fleet-dispatch-engine` 9,5 y 11,7 MiB de 128; `order-command-service` 291 y 326 MiB de 512.
  - **Limitaciones conocidas:** la app del repartidor no recibe aviso de la cancelación. Si el viaje se canceló y guardar el pedido falla del todo, el pedido queda activo sin viaje hasta repetir la cancelación.
  - **Despliegue gradual:** `fleet-dispatch-engine` antes que `order-command-service` (ADR-003). QA y PROD se crean de cero.
  - **Prueba inestable corregida (`fix/BM-45-grpc-client-test`):** Functional Tests falló en `qa` porque la primera llamada gRPC de la JVM agotó los dos intentos de 400 ms de `GrpcTripCancellerTest`. Con 0,5 CPU fallaba 8 de 8 veces. Ahora hay una llamada previa con plazo amplio, también para las pruebas de integración, y el plazo corto queda solo donde se comprueba. Con el mismo límite: `GrpcTripCancellerTest` 20/20 y `TripCancellationIT` 5/5. El código de producción no cambia.
  - **Matriz:** ningún `[REQ-XX]` se marca. REQ-15 espera su evidencia en QA y PROD.
- 2026-12-26: REQ-15 (en curso, `feat/BM-46-tracking-service`) — **BM-46, `tracking-service`: posición en vivo.** El dueño de un pedido `IN_TRANSIT` y el personal de su tienda reciben por WebSocket las posiciones del repartidor y el aviso de fin. Nadie más puede conectarse a ese recorrido. BM-47, BM-48 y BM-50 dependen de esto.
  - **Servicio:** Go 1.27, hexagonal, sin base relacional. MQTT → Redis (Lua y Pub/Sub) → WebSocket. Soporta eventos de viajes repetidos o en desorden y rehace la asociación si Redis la pierde (ADR-004).
  - **Acceso:** ticket de un solo uso y 30 s, pedido por REST. Las reglas son las de `GET /api/v1/orders/{id}`, consultado por REST como excepción a la regla de gRPC (ADR-004). La reconexión pide otro ticket; `lastEventId` se descarta (ADR-006).
  - **Suscripción de Pub/Sub:** si se corta, la réplica deja de estar lista aunque Redis responda a `PING`, y la métrica `tracking_dependency_up{dependency="live_feed"}` baja a 0. Al volver, relee el estado de cada viaje conectado.
  - **Kong y chart:** rutas públicas opcionales (`ingress.public`) con `bm-strip-identity`, que BM-41 reutilizará (ADR-010). Los demás valores y escenarios del chart renderizan igual que antes, comparados con `diff`.
  - **Despliegue:** `up.sh` crea el Secret MQTT de los dos servicios con un solo bucle. Por lectura, las NetworkPolicy actuales ya permiten llegar a Kafka, Redis, Mosquitto y `order-query-service`; se confirma en el próximo ciclo de QA. `awsAccess: false` hasta BM-47. No se aplicó nada en AWS.
  - **Validación local:**
    - `nx affected -t lint test integration-test build --base=origin/qa` en verde (3 proyectos). `tracking-service`: 57 pruebas unitarias y 8 de integración, cobertura de `domain` 100 % (32/32). Unitarias e integración también con `-race` en Linux, y go-arch-lint sin avisos.
    - `test-kong-gateway.mjs`: 47/47. Con un plazo de inactividad de 1,5 s, el WebSocket con ping cada 0,5 s sigue abierto después de cuatro plazos; sin ping, Kong lo cierra a los 1,7 s.
    - E2E contra Compose (proyecto `bm46` aparte): 10/10 en 108 s; el caso nuevo (j) tarda 20,6 s, con 12 posiciones por cliente.
  - **Memoria** (`docker stats`, límite 128 MiB): 7,5 MiB al arrancar, 16–17 MiB con 100 conexiones y hasta 75 MiB con 1000, el máximo por réplica. La conexión 1001 se rechaza.
  - **Latencia vista por el cliente** (local, orientativa; la medición formal es BM-50): mediana de 2 ms en la E2E; p95 de 11 ms con 100 conexiones y 44 ms con 1000, con 50 posiciones por segundo.
    - El histograma del servidor no sirve en Docker Desktop: el reloj de la VM se movió entre −0,8 y +1,1 s respecto al de Windows. BM-50 debe medir en el cliente o con relojes sincronizados.
  - **Limitaciones conocidas:** usuario MQTT compartido entre repartidores, y el mapa espera la primera telemetría al empezar el viaje. La lista completa está en ADR-006.
  - **Matriz:** ningún `[REQ-XX]` se marca. REQ-15 espera su evidencia en QA y PROD.
- 2026-12-26: REQ-11, REQ-12 y REQ-15 (en curso, `feat/BM-47-tracking-history`) — **BM-47, historial del recorrido.** Cada posición aceptada se guarda en DynamoDB en segundo plano. El cliente del pedido y el personal de su tienda consultan el recorrido durante el viaje y después de la entrega.
  - **Escritura:** cola de 4096 puntos por réplica, lotes de 25 o de un segundo, 6 intentos con espera creciente. Nunca frena la posición en vivo. Sin repartidor ni batería; caduca a los 30 días (ADR-004).
  - **Credenciales:** un token caducado o un IMDS sin respuesta se reintentan; la falta de permisos y la tabla inexistente, no. El SDK renueva el token rechazado, comprobado con un IMDS falso.
  - **Consulta:** `GET /api/v1/tracking/orders/{orderId}/track`, con el acceso del ticket (código compartido) y paginación por `after` y `nextAfter`. No va bajo `/api/v1/orders`, que en Kong es de `order-query-service` (ADR-010).
  - **DynamoDB caído:** el servicio arranca, sigue listo y transmite; baja `tracking_dependency_up{dependency="history"}`.
  - **Apagado:** el historial tiene 5 s propios para vaciar la cola. Además, el cierre de MQTT (BM-46) ya no espera sin límite cuando Redis no responde.
  - **Despliegue:** `awsAccess: true`, `GET` en la ruta de Kong y `up.sh` pasa la tabla desde la salida `tracking_table`, o falla si no existe. Terraform no cambia: la tabla ya estaba. Se quita de §7.2 un índice por repartidor que nunca existió. No se aplicó nada en AWS.
  - **Compose:** DynamoDB Local 3.3.2 y un trabajo que crea la tabla. Una prueba falla si su clave o su TTL difieren de Terraform.
  - **Validación local:**
    - `nx affected -t lint test integration-test build --base=origin/qa` en verde (2 proyectos). `tracking-service`: 80 pruebas unitarias y 12 de integración, cobertura de `domain` 100 % (35/35). Unitarias e integración también con `-race` en Linux, y go-arch-lint sin avisos. `e2e-tests`: 66 pruebas de los helpers.
    - `test-kong-gateway.mjs`: 51/51. `helm lint` y `helm template` de todos los valores, y shellcheck de `up.sh`, sin errores.
    - E2E contra Compose (proyecto `bm47` aparte): 10/10, con los tres archivos en paralelo. El caso (j), ampliado, tarda 23,2 s.
  - **Latencia vista por el cliente** (local, 50 posiciones por segundo durante 30 s; p50 y p95 en ms). El historial no la cambia:

    | Conexiones | `qa` | DynamoDB sano | DynamoDB congelado |
    |---|---|---|---|
    | 100 | 1,6 y 2,4 | 1,9 y 2,4 | 1,5 y 2,3 |
    | 1000 | 1,9 y 2,6 | 1,8 y 2,6 | 2,2 y 2,7 |

  - **Memoria** (`docker stats`, límite 128 MiB): 7,7 MiB al arrancar, 20 MiB con 100 conexiones y 67 MiB con 1000 (66 en `qa`). Con 1000 conexiones, DynamoDB congelado y la cola llena, 76 MiB. El límite no cambia.
  - **Limitaciones conocidas:** se pierden los puntos en memoria si el pod muere, y los que no caben en la cola tras unos 80 s sin DynamoDB. Durante el viaje, un lote reintentado puede aparecer detrás de puntos ya leídos.
  - **Pendiente en QA (BM-50):** que `tracking-service` escriba y lea la tabla con LabRole desde el pod.
  - **UX:** CUS-13, CUS-15 y MER-03 ganan el endpoint. ADM-06 no: `GLOBAL_ADMIN` recibe 403. Los totales no cambian.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-26: REQ-03, REQ-05 y REQ-23 (en curso, `feat/BM-41-web-base`) — **BM-41, base web.** Un usuario de demostración entra en local por Kong, y la zona de otro rol muestra "Acceso denegado". BM-42, BM-43 y BM-48 construyen sobre esto.
  - **Configuración pública:** `GET /api/v1/config` en `auth-tenant-service`, la única operación sin identidad. El perfil `academy` no arranca si falta un valor o si recibe el endpoint de desarrollo.
  - **App:** `apps/web`, Next.js exportado a archivos estáticos, con zonas `/cliente` y `/comercio` (ADR-015). Pantallas SHR-01, SHR-02, SHR-07 y SHR-08; cada zona muestra solo la sesión hasta que lleguen sus pantallas.
  - **Sesión:** access token en memoria y refresh token en `sessionStorage`; una renovación compartida; tras el login se vuelve a la ruta pedida solo si es interna y del rol.
  - **Kong:** `/` va a la web, sin métodos, para no quitarle rutas a la API; router `traditional` declarado en `kong.yaml` y leído por la prueba local y por Compose; CORS público opcional en el chart (ADR-010).
  - **Imagen:** nginx sin root, CSP con hashes por página, 31 MB. Despliegue preparado en Helm, `up.sh` y la pila persistente. No se aplicó nada en AWS.
  - **Compose:** perfil `web` en `http://localhost:8088`, con Kong y un emisor de tokens de desarrollo (ADR-014). Los otros perfiles y puertos no cambian. `mosquitto-init` ya se puede repetir sin borrar el volumen.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde para 12 proyectos; 106 pruebas unitarias en la web.
    - `test-kong-gateway.mjs`: 76/76. El router `traditional` no cambió el resultado de ninguna de las 51 comprobaciones anteriores.
    - E2E: 10/10. En la primera pasada falló el caso (j): el ticket conoce el fin del viaje por Redis, y el recorrido lo lee del read model, que puede ir atrasado. La prueba no esperaba; ahora sí. El servicio no cambió.
    - En CI falló una prueba de integración de `tracking-service` por una carrera parecida: comprobaba la métrica antes de que la réplica la sumara. También se corrigió solo la prueba.
    - Playwright por Kong: 48/48 (24 casos en móvil y escritorio) en 23–34 s, sin problemas graves de axe ni bloqueos de la CSP.
    - `helm lint` y `template` de todos los values, `terraform validate`, `actionlint`, `shellcheck` de `up.sh` y `k6 inspect` del smoke.
  - **Memoria** (`docker stats`, límite 64 MiB): 3,3 MiB en reposo y 2,7–3,0 MiB después de Playwright.
  - **Capturas:** `docs/evidence/BM-41/`.
  - **Limitaciones conocidas:** el login contra el Cognito real y el NLB queda para BM-50 y BM-51. Al salir, el access token ya emitido sirve en Kong hasta que vence (1 h como máximo). Sin HTTPS, ese token viaja en claro.
  - **Antes del próximo ciclo:** `bootstrap.sh` crea el repositorio `barriomarket/web` en ECR, y `academy-publish` debe incluir `web` y `auth-tenant-service`.
  - **UX:** SHR-01 y SHR-02 pasan a Cubierto. Total: 8 cubiertas, 61 incompletas y 15 en conflicto.
  - **Matriz:** ningún `[REQ-XX]` se marca.

- 2026-12-26: REQ-03 (en curso, `feat/BM-42-customer-web`) — **BM-42, web del cliente.** Un cliente de demostración compra en local por Kong, ve cómo cambia su pedido, lo cancela y consulta su historial. No cambió ningún servicio.
  - **Pantallas:** CUS-06, CUS-07, CUS-08, CUS-09, CUS-11, CUS-12.m1, CUS-14 y CUS-15, en móvil y escritorio, claro y oscuro. Catálogo, direcciones y pago son de demostración y la app lo indica.
  - **Estado:** consulta periódica de `GET /orders/{id}` cada 5 s, con pausa si la pestaña está oculta (ADR-015). Un solo mapa de estados, `src/orders/order-status.ts`, para BM-43 y BM-48.
  - **Pedido sin idempotencia:** un solo envío aunque se toque dos veces, sin reintento automático. Sin respuesta, avisa y lleva a Pedidos. Recargar con el envío en camino pierde la respuesta (ADR-015).
  - **Arreglo de BM-41:** un tiempo agotado ya no se muestra como "Sin conexión".
  - **Límite de Kong:** una carga de la tienda hacía 28 solicitudes, 7 de ellas de precarga de rutas de Next, y Playwright recibió 429 (100/s por IP). Se quitó la precarga; la suite final no recibió ninguno.
  - **Script de desarrollo:** `apps/web/scripts/order.mjs` mueve un pedido como la tienda, solo en `localhost`.
  - **Diseño:** cada pantalla se comparó con el prototipo a 390×844. `CLAUDE.md` incluye ahora esa regla para las pantallas siguientes.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde (solo `web`); 193 pruebas unitarias.
    - E2E de los servicios en verde con los simuladores.
    - E2E Tests en CI (`workflow_dispatch`): servicios 10/10 y web 84/84. El paso de la web pasa de 28 s a 1 min 56 s.
    - Playwright por Kong: 84/84 (42 casos en móvil y escritorio) en 1,6 min, sin problemas graves de axe ni bloqueos de la CSP.
  - **Capturas:** `docs/evidence/BM-42/`.
  - **Pendiente:** el ciclo de QA (BM-50) y el mapa en vivo (BM-48).
  - **UX:** CUS-09, CUS-11, CUS-14 y CUS-15 pasan de Conflicto a Incompleto. Total: 8 cubiertas, 65 incompletas y 11 en conflicto.
  - **Matriz:** ningún `[REQ-XX]` se marca.

- 2026-12-26: REQ-03 y REQ-15 (en curso, `feat/BM-48-live-map`) — **BM-48, mapa en vivo en la web del cliente.** El cliente ve en un mapa cómo avanza su pedido, desde que la tienda lo acepta hasta la entrega, sin recargar. No cambió ningún servicio.
  - **Pantallas:** CUS-12 entre ACCEPTED e IN_TRANSIT, con el detalle (CUS-15) a un toque. Al entregarse pasa sola a CUS-15, que muestra el recorrido guardado.
  - **Seguimiento:** ticket por REST y WebSocket con el ticket en el subprotocolo, según `libs/contracts/ws/tracking.md`. Una conexión a la vez, solo en IN_TRANSIT y con la pestaña visible.
  - **"En vivo" depende de la posición:** tras un corte, o 30 s sin una posición nueva, "Actualizando…" se mantiene hasta recibir una posterior a la última conocida. La espera entre conexiones crece hasta 30 s y solo una posición nueva la reinicia.
  - **Mapa:** Leaflet 1.9.4 con imágenes de OpenStreetMap, un servicio sin garantía. Límites, privacidad y cómo cambiarlo, en ADR-015. La CSP agrega solo ese origen.
  - **Comprobado con imágenes reales:** respuesta 200, `Referer` solo con el origen de la página, atribución visible y ningún bloqueo de la CSP.
  - **Tamaño (comprimido):** Leaflet, 45 KB, se descarga solo en la página del pedido. El JavaScript de la tienda pasa de 202,2 a 202,9 KB y el CSS común, de 8,1 a 9,0 KB.
  - **Detalles de BM-42:** al confirmar un pedido, el carrito pierde solo lo que se pidió; cada línea del pedido muestra cantidad × precio.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde (12 proyectos); 277 pruebas unitarias en `web`.
    - E2E de los servicios: 10/10. Playwright por Kong: 103/103 en 2,4 min, con una entrega real de `courier-sim`.
    - E2E Tests en CI (`workflow_dispatch`): servicios 10/10 y web 103/103. El paso de la web pasa de 1 min 56 s a 2 min 29 s.
  - **Capturas:** `docs/evidence/BM-48/`.
  - **Pendiente:** el ciclo de QA y la medición de HU-02 (BM-50).
  - **UX:** cambian las filas CUS-11, CUS-12, CUS-13 y CUS-15, sin cambio de estado. Total: 8 cubiertas, 65 incompletas y 11 en conflicto.
  - **Matriz:** ningún `[REQ-XX]` se marca.

- 2026-12-26: REQ-03 y REQ-05 (en curso, `fix/BM-48-web-gateway`) — **BM-48, límite propio de la web y Kong de Compose.** Corrige una prueba de la web que falló en `qa` (run 52021631851) y evita reiniciar Kong en local.
  - **Causa del fallo:** `bm-rate-limit` (100/s por IP) contaba también los archivos estáticos. En un segundo llegaron 118 solicitudes a `/`; 17 archivos recibieron 429 y la página se quedó en la pantalla de arranque. No era un problema de la prueba: a un usuario le pasaría lo mismo.
  - **Límite de la web:** `bm-rate-limit-web`, 1000/s por IP, solo en `/`. Con la caché vacía, una página hace entre 16 y 21 solicitudes. La API, `/api/v1/config` y el WebSocket siguen en 100/s (ADR-010).
  - **Direcciones en Compose:** Kong las renueva cada 2 s y nunca usa una vencida. Con `web`, `order-query-service` y `auth-tenant-service` recreados en otra dirección, y sus direcciones anteriores ocupadas por otros contenedores, la web respondió bien por Kong 3,1 s después de estar lista y la API, 0,1 s. Con los valores por defecto, Kong seguía enviando todo al contenedor equivocado más de 48 s después.
  - **Configuración en Compose:** Kong se recarga cuando cambia el contenido de su configuración, y conserva la anterior si la nueva no es válida. Antes, tras reiniciar el emisor de tokens, repetir `up` no bastaba y la API seguía en 401. Ahora acepta el token nuevo unos 8 s después de lanzar `up`.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde (3 proyectos). `test-kong-gateway.mjs`: 86/86.
    - E2E de los servicios: 10/10. Playwright por Kong: 103/103, sin ningún 429 y con un máximo de 157 solicitudes en un segundo.
    - 25 cargas simultáneas de `/login` en navegadores con la caché vacía: funcionan las 25, sin ningún 429.
  - **E2E Tests en CI** (`workflow_dispatch`, tres veces sobre el mismo commit): tres en verde (runs 52025609385, 52026780967 y 52027827711), con servicios 10/10, web 103/103 y ningún 429 en el log de Kong.
  - **Pendiente:** probar en el clúster los pods borrados y las versiones nuevas (BM-49).
  - **Matriz:** ningún `[REQ-XX]` se marca.

- 2026-12-26: REQ-03 (en curso, `feat/BM-43-merchant-web`) — **BM-43, web del comercio.** La tienda atiende desde la web un pedido real del cliente hasta que se asigna un repartidor; también rechaza, cancela y consulta el historial. No cambió ningún servicio.
  - **Pantallas:** MER-02 (tablero de tres columnas), MER-03 (panel), MER-04 (rechazar y cancelar) y MER-07 (historial), en móvil y escritorio, claro y oscuro.
  - **Roles:** los dos aceptan, rechazan y marcan listo; solo el dueño confirma el pago de demostración y cancela (decisión 11 de `docs/ux/README.md`).
  - **Tablero:** consulta periódica cada 5 s, 15 s con la pestaña oculta. Límites en ADR-015.
  - **Aviso de pedido nuevo:** visual, en el título de la pestaña y con sonido cada 10 s mientras el pedido siga PAID.
  - **Arreglo del aviso:** se callaba con pedidos sin atender: al pagarlos con su panel abierto, al recargar y al abrirlos y cerrarlos. Trataba "visto" como "atendido". Ahora la lista se calcula a partir del tablero, y un pedido calla solo mientras alguien está con él.
  - **Hallazgo:** un pedido sin repartidor queda parado, porque `FAILED_NO_COURIER` es final y nadie repite la búsqueda. La tienda y el cliente lo leen, y el dueño puede cancelarlo. Falta en el backend volver a buscar.
  - **Código compartido:** la consulta periódica, las acciones sobre un pedido y las piezas del pedido son ahora las mismas para el cliente y la tienda.
  - **Ubicaciones de demostración:** la tienda y las tres direcciones están ahora en esquinas reales, comprobadas en el mapa a zoom 17. Antes, dos caían en el Parque Metropolitano y otra estaba a 210 m de su calle.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde (solo `web`); 360 pruebas unitarias.
    - E2E de los servicios: 10/10. Playwright por Kong: 123/123 en 3,9 min, sin ningún 429.
    - En la primera pasada completa falló la prueba del historial: abría la lista antes de que el modelo de lectura tuviera los pedidos recién creados. Se corrigió solo la prueba, que ahora espera.
    - E2E Tests en CI (`workflow_dispatch`, run 52037673513): servicios 10/10 y web 123/123. El paso de la web pasa de 2 min 29 s a 3 min 31 s.
    - Después cambiaron dos textos (el total de la tarjeta y el aviso al cliente sin repartidor), con una prueba más por tamaño: unitarias 360/360 y Playwright de la tienda, los pedidos, el seguimiento y la accesibilidad, 74/74.
    - Con el arreglo del aviso: 367 pruebas unitarias y Playwright por Kong 129/129 en 4,2 min, sin ningún 429. Dos casos nuevos cuentan los toques reales.
    - En CI, la primera ejecución (run 52044185722) dio 128/129: una de esas pruebas filtraba una lectura del tablero cuando la página ya se cerraba. Se corrigió la prueba y la segunda (run 52045841536) dio servicios 10/10 y web 129/129. El paso de la web queda en 4 min 28 s.
  - **Capturas:** `docs/evidence/BM-43/`.
  - **Pendiente:** el ciclo de QA (BM-50).
  - **UX:** cambian las filas MER-02, MER-03, MER-04, MER-07 y CUS-12, sin cambio de estado. Total: 8 cubiertas, 65 incompletas y 11 en conflicto.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-27: REQ-14, REQ-18, REQ-21 y REQ-22 (en curso, `feat/BM-49-h2-pending-checks`) — **BM-49, pendientes de H2.** Quedan listos y probados en local los comandos que los miden en BM-50 y BM-51. No se levantó AWS y no se marca ningún checkpoint.
  - **Latencia de Kong (REQ-14):** `prod-load.js` lee `X-Kong-Proxy-Latency` solo en la carga, informa p50, p95 y p99 y falla con un p95 de 10 ms o más. Qué incluye la cabecera está en ADR-010. En Compose: p95 de 1 ms.
  - **Spectral y Swagger (REQ-21):** los cuatro `openapi.yaml` pasan Spectral en el target `lint`, sin reglas desactivadas; los avisos también fallan. Swagger UI se publica en `/docs/api`, sin rutas nuevas en Kong ni excepciones en la CSP, y no guarda el token.
  - **Recuperación de pods (REQ-18):** `scripts/academy/pod-recovery.sh`, con los límites en `docs/testing-strategy.md` §10. Resultados en kind:

    | Perfil | Espera antes de cerrar | Errores en los rollouts | Racha más larga |
    |---|---|---|---|
    | QA | 0 s (chart anterior) | 40 de 2.354 (1,70 %) | 2,5 s |
    | QA | 5 s | 0 de 2.758 | — |
    | QA | 10 s | 0 de 3.372 | — |
    | PROD | 0 s (chart anterior) | 35 de 3.065 (1,14 %) | 0,4 s |
    | PROD | 10 s | 0 de 4.157 | — |

    - Con la espera, en PROD tampoco hubo errores al borrar pods (0 de 2.520; sin ella, 21 de 2.024) ni al borrar uno de Kong (0 de 2.564, con HAProxy en lugar del NLB). En QA, el pod borrado volvió en unos 12 s como máximo.
    - En ninguna ejecución hubo respuestas de otro servicio, ni pedidos perdidos o duplicados.
    - **Dos arreglos en el chart** (ADR-013): la espera de 10 s antes de cerrar y `matchLabelKeys`, porque un rollout podía dejar las dos réplicas en la misma zona.
    - **Kong en PROD** (ADR-010): balanceo entre zonas del NLB y 30 s de espera al cerrar. Falta probarlo contra el NLB.
    - `fleet-dispatch-engine` no recibe tráfico por Kong. Lo cubre el drenado de un nodo con una de sus réplicas durante `prod-load.sh`, que exige un repartidor para cada pedido listo (181 de 181 en BM-25). Se repite en BM-51.
  - **HPA (REQ-22):** `scripts/academy/hpa-load.sh`, solo con escrituras. El umbral, la ventana y los requests de AWS no cambian. En kind, con los requests de AWS, escaló de 2 a 3 con 60 escrituras/s (lista a los 223 s) y de 1 a 2 con 30 (212 s), sin errores ni 429.
    - **Tope de 70/s:** con 80/s hubo 4 respuestas 429 de Kong en 20.829.
    - **Límite conocido:** con una JVM muy usada, 35/s en un pod se quedaron en el 47 % de CPU y no escaló. Por eso va después de `pod-recovery.sh`, que renueva los pods. La tasa se cambia con `--rate`.
  - **Espacio en QA (cálculo):** 6.568 de 9.881 MiB con tracking y web. El nodo más lleno tenía unos 988 MiB libres y el pod nuevo pide 384. El script lo comprueba antes de empezar.
  - **GitHub Actions:** `configure-aws-credentials` v6.3.3, `setup-qemu-action` v4.4.0 y `setup-buildx-action` v4.4.1, con Node 24 y fijadas por SHA. Se prueban en el `academy-publish` de BM-50.
  - **Clúster local:** `deploy/kind`, fuera del CI y con su propio kubeconfig. No prueba el NLB, el Cluster Autoscaler, RDS, Cognito ni la CPU de una t3.medium.
  - **Los scripts se niegan a actuar** si el contexto, el clúster o las réplicas no son los esperados. Comprobado con otro contexto, con el alias `bm-academy` apuntando a otra cuenta y con el perfil equivocado.

    **Qué mide cada checkpoint pendiente.** Los tiempos son los de kind con margen para el arranque de Java en AWS:

    | Checkpoint | Ciclo | Comando | Límite | Tiempo añadido |
    |---|---|---|---|---|
    | REQ-14 PROD | BM-51 | `prod-load.sh --profile full` | p95 < 10 ms | 0 (ya se ejecuta) |
    | REQ-18 QA | BM-50 | `pod-recovery.sh --profile integration` | §10: pod de vuelta en ≤ 30 s o ≤ 90 s; rollout ≤ 0,1 % y racha < 1 s | ≈ 8 min |
    | REQ-18 PROD (sin Payment, que es de H4) | BM-51 | `pod-recovery.sh --profile full` y drenado durante `prod-load.sh` | §10: ≤ 0,1 % y racha < 1 s; pod de Kong ≤ 1 % | ≈ 11 min |
    | REQ-21 QA | CI | `nx affected -t lint` | 0 errores y 0 avisos | 0 |
    | REQ-21 PROD | BM-51 | `up.sh` (smoke) y abrir `/docs/api` | Las 4 APIs cargan | ≈ 2 min |
    | REQ-22 PROD | BM-51 | `hpa-load.sh --profile full` | De 2 a 3 réplicas, sin 429, errores < 0,1 % y p95 < 500 ms | ≈ 6 min, 9 como máximo |
    | REQ-22 en QA (extra) | BM-50 | `hpa-load.sh --profile integration` | De 1 a 2, con los mismos límites | ≈ 6 min, 9 como máximo |

    **Orden en los dos ciclos,** para no llenar el tablero de la tienda antes de grabar:
    1. `up.sh` con su smoke, y revisar Swagger.
    2. Videos y medición de HU-01 y HU-02.
    3. `prod-load.sh`; en PROD, también el drenado y ZAP.
    4. `pod-recovery.sh`.
    5. `hpa-load.sh`, al final: el HPA tarda al menos 5 min en volver a su mínimo.
  - **Validación local:**
    - `nx affected -t lint typecheck test integration-test build` en verde.
    - E2E Tests en CI (`workflow_dispatch`, run 52071893677): servicios 10/10 y web por Kong 135/135.
    - `test-kong-gateway.mjs`: 86/86. `helm lint` y `helm template` de todos los values y escenarios; kubeconform estricto con Kubernetes 1.37: 113 recursos válidos. shellcheck sin hallazgos.
    - En kind, los dos scripts con los perfiles de QA y PROD, y también sus fallos: sin la espera al cerrar y con carga insuficiente.
  - **Pendiente:** los ciclos de QA (BM-50) y PROD (BM-51).
- 2026-12-27: REQ-05, REQ-15 y REQ-18 (en curso, `test/BM-50-h3-measurements`) — **BM-50, preparación del ciclo de QA de H3.** Quedan listos y probados en local las medidas de HU-01 y HU-02, el balanceador de PROD en QA, ZAP sobre `tracking-service` y la guía del ciclo. No se levantó AWS y no se marca ningún checkpoint.
  - **HU-02 (`tracking-latency.sh`):** desde el `ts` de la telemetría hasta el cliente, con un solo reloj, y comprobando el recorrido en DynamoDB. Límites en `docs/testing-strategy.md` §12.
    - En kind: p95 de 8 ms por el port-forward y de 7 ms por el balanceador, con 628 de 628 y 623 de 623 posiciones, 20 conexiones y ninguna cortada. Ahí no hay Internet: el valor real es el de QA.
    - `tracking_e2e_latency_ms` se informa como no válida, porque compara dos relojes. Ejecutar el simulador en el clúster lo evitaría, pero no compensa: el requisito se decide en el cliente.
  - **HU-01 (`assignment-burst.sh`):** 3 rondas de 30 pedidos listos a la vez, con p99 < 1 s, y una de 60 sin límite de tiempo. 75 repartidores aceptan y 15 rechazan (§13).
    - En kind, 4 ejecuciones: p99 de 0,29 a 0,46 s con 30 pedidos y de 0,73 a 1,45 s con 60. Los 600 pedidos tuvieron repartidor, ninguno con dos viajes a la vez, y no hubo 429.
    - **Causa de la espera:** los pedidos de un comercio comparten partición y se procesan en orden. Causa y opciones en ADR-004.
    - **La métrica no observa los pedidos que el motor aplaza.** El informe los cuenta como lentos. No hubo ninguno.
  - **Balanceador de PROD en QA (`gateway-balancer.sh`, §14):** Kong con 2 réplicas y NLB al final del ciclo, y solo el paso de Kong de `pod-recovery.sh`. En kind, con HAProxy: 0 errores en 2.570 y 2.564 solicitudes al borrar un pod de Kong, y ningún pedido perdido.
    - `lib/target.sh` separa la vía de entrada del perfil. La comprobación previa sigue siendo estricta: 2 réplicas a Kong y 1 al resto.
    - **Cambio en Kong de PROD:** `matchLabelKeys` en `kong-full.yaml`. Sin él, un despliegue nuevo podía dejar las dos réplicas en la misma zona (ADR-010). El script lo comprueba.
  - **OWASP ZAP:** `tracking-service` se suma al escaneo; su WebSocket queda fuera. La copia del OpenAPI la escribe `infra/zap/openapi-copy.mjs`.
    - **Pedido real:** los tres servicios con pedidos se escanean con uno `DELIVERED` de la tienda. Antes ZAP enviaba el texto `orderId` y todo respondía 404 sin leer un pedido, también en los ciclos de H2. Al terminar se comprueba que su estado y su versión no cambiaron (`docs/testing-strategy.md` §9).
    - En local, contra el Kong de kind y sin su límite de solicitudes: 0 High y 0 Medium en los tres, en 129 s. Los comandos respondieron 409 y las lecturas, 200 o 400. El pedido no cambió.
    - **Hallazgos nuevos, sin corregir:** dos Low en las respuestas 200 de `order-query-service` y `tracking-service`. Faltan `X-Content-Type-Options` (10021) y `Cross-Origin-Resource-Policy` (90004). No se veían porque el escaneo no llegaba a una respuesta 200. Corregidos en `fix/BM-50-api-security-headers` (entrada siguiente).
  - **Guía del ciclo,** con los comandos en orden, la comprobación manual de la web y los guiones de `EV-H3-01` y `EV-H3-02`. Se borró en BM-51; el orden y su motivo están en [`testing-strategy.md`](testing-strategy.md#orden-en-un-ciclo).

    **Tiempo añadido al ciclo.** Los de HU-01 y HU-02 están medidos en kind; el resto es una estimación:

    | Paso | Tiempo |
    |---|---|
    | `tracking-latency.sh` | ≈ 1,5 min |
    | `assignment-burst.sh` | ≈ 1,5 min |
    | ZAP de `tracking-service` | ≈ 3 min |
    | `gateway-balancer.sh` | ≈ 8 min |
    | Borrado del NLB en `down.sh` | ≈ 2 min |

  - **Sin probar hasta el ciclo:** la creación del NLB en las subredes públicas de QA, sus destinos sanos y su DNS, la lectura del balanceo entre zonas, su borrado con `down.sh` y las latencias reales.
  - **Validación local:** `nx affected -t lint typecheck test integration-test build` en verde (tres proyectos afectados, sin `integration-test` ni `build` propios); shellcheck sin hallazgos y `test-kong-gateway.mjs` 86/86. En kind, además, `pod-recovery.sh` y `hpa-load.sh` del perfil de QA, porque usan las piezas compartidas: 0 errores en 3.345 solicitudes de los rollouts y HPA de 1 a 2 réplicas a los 221 s.
  - **Pendiente:** el ciclo de QA y su evidencia, en una rama `docs/*`.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-27: REQ-05 (en curso, `fix/BM-50-api-security-headers`) — **BM-50, cabeceras de seguridad en la API.** Kong pone `X-Content-Type-Options: nosniff` y `Cross-Origin-Resource-Policy: same-origin` en todas las respuestas de la API, también en las que genera él (401, 429 y *preflight*). Corrige los dos avisos Low de ZAP. La web no cambia.
  - **Una sola fuente:** el plugin `bm-security-headers` de `infra/kong/gateway-plugins.mjs`, para el clúster, Compose y `test-kong-gateway.mjs`. Si el servicio ya envía una de las cabeceras, sale una sola vez.
  - **Un servicio nuevo no puede olvidarlo:** el esquema del chart lo exige en toda ruta que no sea `/`, y una prueba unitaria lo comprueba en el CI. Motivo de la elección en ADR-010.
  - **Validación local:**
    - `test-kong-gateway.mjs`: 99/99. `smoke.js` completo contra el Kong de Compose.
    - `helm lint` y `helm template` de 21 escenarios; kubeconform estricto con Kubernetes 1.37: 101 recursos válidos. El esquema rechaza una ruta protegida o pública sin el plugin y acepta la web.
    - Playwright por Kong: las 135 pruebas que ya existían, con "Try it out" y la entrega real por WebSocket. La nueva lee la API desde los orígenes de desarrollo en Chromium, en los dos tamaños.
    - OWASP ZAP en kind, con el Ingress Controller, sin límite de solicitudes y con las cuatro APIs: 0 High y 0 Medium, sin 10021 ni 90004. El pedido `DELIVERED` no cambió. Queda un Low, 100001, que ya salía antes: es el HTML que la web devuelve en `/`. `auth-tenant-service` se escaneó con su directorio en memoria, no con Cognito.
    - `nx affected -t lint typecheck test integration-test build` en verde.
  - **Pendiente:** confirmarlo en el ciclo de QA con `smoke.js` y `zap-scan.sh`.
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-28: REQ-03, REQ-05, REQ-08, REQ-13, REQ-15, REQ-18, REQ-21 y REQ-22 (en curso, `docs/BM-50-qa-cycle-h3`) — **BM-50, ciclo de QA de H3** sobre `1ab073c`, con Kubernetes 1.37 y 6 servicios. Todas las tablas están en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h3-bm-50-2026-12-28).
  - **Ciclo:** `up.sh` en 27 min 30 s con el smoke 29 de 29, y `down.sh` en 9 min 9 s sin recursos huérfanos. 2.38 h y USD 0.64.

    | Prueba | Resultado | Límite |
    |---|---|---|
    | HU-02, seguimiento (`EV-H3-02`) | p95 de 187 ms; 589 de 589 posiciones; 0 cortes | < 300 ms |
    | HU-01, asignación (`EV-H3-01`) | p99 de 0,675 s con 30 pedidos; 150 de 150 con repartidor | < 1 s |
    | Web con Cognito real | Toda la lista de la guía, correcta | — |
    | `prod-load.sh` | **Falla dos veces**; pasa la 3.ª, tras reiniciar `fleet-dispatch-engine` | p99 < 1 s |
    | OWASP ZAP, 4 APIs | 0 High y 0 Medium; sin 10021, 90004 ni 10036 | 0 High |
    | `pod-recovery.sh` | 0 errores en 4.057 solicitudes de los rollouts; pods de vuelta en ≤ 22,4 s | ≤ 0,1 %; 30 y 90 s |
    | `hpa-load.sh` | De 1 a 2 réplicas, lista a los 220 s; 0 errores | < 0,1 % |
    | `gateway-balancer.sh` | 2 errores en 2.556 solicitudes (0,08 %) al borrar un pod de Kong | ≤ 1 % |

  - **Los fallos de `prod-load.sh` son del verificador, no del sistema.** Lee el histograma de asignación acumulado desde que arrancó el pod, así que incluía las ráfagas de HU-01: p99 de 1,456 y 1,454 s. Las 12 asignaciones de la 2.ª ejecución, aisladas, tardaron 25 ms o menos.
    - Se reinició `fleet-dispatch-engine` para poner su contador a cero, sin cambiar el script. La 3.ª pasó con un p99 de 48,4 ms, que sale de solo 13 pedidos.
  - **Primera prueba real del NLB con balanceo entre zonas,** con sus destinos, su DNS y su borrado (ADR-010).
  - **DynamoDB con LabRole:** `tracking-service` escribió y leyó el recorrido de los 20 pedidos desde el pod, lo que estaba pendiente de BM-47.
  - **Videos:** no incluyen `down.sh`, por decisión del desarrollador. El cierre queda registrado con la salida del script.
  - **Guía corregida:** los comandos `bash scripts/...` van en Git Bash. Desde PowerShell, `bash` puede abrir el de WSL, donde no está `kubectl`.
  - **Pendiente, resuelto en `fix/BM-50-load-verifier-baseline` (entrada siguiente):** que `verify-prod-load.ts` reste el histograma de antes y el de después de la carga, como ya hace `assignment-burst.sh`. En PROD pasaría lo mismo.
    - **El retraso de la proyección tiene el mismo problema:** `order_projection_lag_seconds` también se lee acumulado (2.635, 2.858 y 3.087 observaciones en las tres ejecuciones). Corregidos los dos.
  - **Pendiente:** el ciclo de PROD (BM-51).
  - **Matriz:** se marcan los checkpoints de QA de REQ-05, REQ-08, REQ-13, REQ-18 y REQ-21, con reporte escrito o CI, sin video. Ningún `[REQ-XX]` principal se marca.
- 2026-12-28: REQ-08, REQ-15 y REQ-18 (en curso, `fix/BM-50-load-verifier-baseline`) — **BM-50, `prod-load.sh` mide solo su carga.** Resta, pod por pod y por su nombre, lo que cada uno había observado antes de k6, en la asignación y en la proyección. No cambian los límites ni el release gate. Detalle en `docs/testing-strategy.md` §8.
  - **Dos partes y tres códigos:** pedidos y HTTP, y latencias. 0 pasa, 1 falla y 2 (`NOT VALID`) cuando los pedidos y HTTP pasaron pero las latencias no se midieron.
  - **Para BM-51:** las latencias salen de una ejecución sin drenado y con código 0. En la del drenado se acepta un 2 solo si la causa es un pod del nodo drenado.
  - **`--target kind`** y las comprobaciones previas de `lib/target.sh`: el script ya no empieza si el contexto o las réplicas no son los del perfil. Se quita el target `prod-load-verify`, porque Nx convierte un 2 en 1.
  - **Pruebas en kind,** con el perfil de QA. Las cargas 1 y 2 van justo después de `assignment-burst.sh`, sin reiniciar nada:

    | Carga | Código | Con repartidor / observaciones | p99 de asignación | p95 de la proyección |
    |---|---|---|---|---|
    | 1. Después de las ráfagas | 1 | 13 / 13 | 2,435 s | 298,5 ms |
    | 2. Repetición, con otras ráfagas antes | 0 | 13 / 13 | 24,9 ms | 38,9 ms |
    | 3. Pod de fleet borrado a la mitad | 2 | 13 / 5 | Sin medir | Sin medir |
    | 4. Réplica nueva de `order-query-service` (3 min) | 2, falso positivo | 36 / 41 | Sin medir | Sin medir |
    | 5. Contenedor de fleet reiniciado a la mitad | 2 | 12 / 5 | Sin medir | Sin medir |
    | 6. Repetición de la 4, corregida | 0 | 37 / 37 | 24,7 ms | 24,5 ms |

    - **La carga 1 fue lenta de verdad,** y el verificador la midió bien. La causa es el disco de Docker en el equipo de desarrollo: con el clúster sin carga, un `fsync` aislado se bloqueó unos 2 s cuatro veces en un minuto.
    - **La carga 4 descubrió un error del verificador:** la hora de inicio que publica un servicio en Go se mueve cuando se corrige el reloj del nodo, hasta 2 s en 3 min, y se tomaba por un reinicio. Ahora se admiten 5 s. La carga 5 comprueba que un reinicio real se sigue detectando.
  - **Pendiente:** el ciclo de PROD (BM-51).
  - **Matriz:** ningún `[REQ-XX]` se marca.
- 2026-12-28: REQ-03, REQ-05, REQ-08, REQ-13, REQ-14, REQ-15, REQ-18, REQ-21 y REQ-22 (en curso, `docs/BM-51-prod-cycle-h3`) — **BM-51, ciclo de PROD de H3 desde `qa` (sesión 8)**, commit probado X = `c871a47`, con Kubernetes 1.37 y 6 servicios. Video: [`EV-H3-03`](https://drive.google.com/file/d/17VbmV9zWhVcEpGZVEwXaEsAoCefdRDJ1/view?usp=sharing). Todas las tablas están en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28).
  - **Ciclo:** `up.sh --profile full` en 30 min 46 s con el smoke 29 de 29, y `down.sh` en 17 min 3 s sin recursos huérfanos. 2.10 h y USD 0.71, más ≈ USD 0.03 del 4.º nodo. No se cambió código, scripts ni límites.

    | Prueba | Resultado | Límite |
    |---|---|---|
    | HU-02, seguimiento por el NLB | p95 de 98 ms; 594 de 594 posiciones; 0 cortes | < 300 ms |
    | HU-01, asignación | p99 de 0,477 s con 30 pedidos; 150 de 150 con repartidor | < 1 s |
    | Web por el NLB, con Cognito real | Toda la lista, correcta | — |
    | `prod-load.sh` | 0 errores en 6.003 solicitudes; p95 de 187,5 ms; p99 de asignación de 60,0 ms | < 0,1 %; 500 ms; 1 s |
    | Latencia que añade Kong | p95 de 1 ms | < 10 ms |
    | Lag de Kafka, después de la carga | 0 en los 5 grupos | < 1.000 |
    | OWASP ZAP, 4 APIs | 0 High y 0 Medium | 0 High |
    | `pod-recovery.sh` | 0 errores en 10.571 solicitudes; pod de Kong, 1 en 2.561 (0,04 %) | ≤ 0,1 %; ≤ 1 % |
    | `hpa-load.sh` | De 2 a 3 réplicas, lista a los 206 s; 0 errores | < 0,1 % |
    | Drenado de un nodo durante la carga | 6 errores en 9.001 (0,067 %); 179 de 179 pedidos listos con repartidor | < 0,1 % |

  - **Todas las pruebas pasaron a la primera.** El drenado dio código 2, aceptado: el pod que medía la asignación estaba en el nodo drenado.
  - **El nodo drenado tenía Kong y `fleet-dispatch-engine`.** El caso de Kong quedó sin probar en BM-25. Cada servicio mantuvo al menos 1 réplica. `auth-tenant-service` y RabbitMQ quedaron `Pending` unos 3 min, hasta el `uncordon`: no cabían en la otra máquina de su zona y ya había 4 nodos, el máximo.
  - **Hallazgo, sin corregir:** en el drenado, alguna solicitud pasó 20,9 s dentro de Kong. La causa probable es que el controlador de Ingress de un pod de Kong se apaga antes que su proxy. Detalle en [ADR-010](adr/ADR-010-kong-api-gateway-nlb.md).
  - **Cluster Autoscaler de 3 a 4 nodos:** lo provocó un rollout de `pod-recovery.sh`, no el HPA.
  - **Lag de Kafka:** la primera lectura no fue válida, porque Git Bash reescribió la ruta del comando. La segunda se hizo menos de un minuto después de la carga, no durante.
  - **Guía de QA borrada:** el orden de un ciclo y su motivo pasan a `docs/testing-strategy.md`.
  - **Sin medir:** Payment, las colas con DLQ y el lag durante la carga. La lista completa está en `EVIDENCE.md`.
  - **Pendiente:** cortar los slices de H3 con su tag, después de mergear esta evidencia.
  - **Matriz:** se marcan los checkpoints de PROD de REQ-14, REQ-21 y REQ-22, con reporte escrito. Ningún `[REQ-XX]` principal se marca: la Definición de Hecho pide, entre otras cosas, dashboards en Grafana, que no existen.
- 2026-12-28: **H3 cerrado** (`prod-rc/06`). Cortados cinco slices, de `release/02-h3-trip-lifecycle` a `release/06-h3-closing`. Commit probado: `c871a47`. `git diff c871a47 2903478 -- . ':!docs'` sale vacío. La web salió a su propio slice porque el cierre tendría 424 archivos ([`sprint-3.md`](planning/sprint-3.md#corte-de-h3)).
- 2026-12-28: **Planificación del Sprint 4 (H4 — Catálogo, stock y pagos)** (`docs/BM-53-sprint-4-planning`, BM-53). Solo documentación.
  - [ADR-016](adr/ADR-016-recorte-13-servicios.md): el alcance baja de 16 a 13 servicios. Salen `billing-sri-acl` con la facturación del SRI, `merchant-ops-service` con disputas e incidencias, y `bff-graphql`. ADR-009 queda reemplazada.
  - [ADR-017](adr/ADR-017-flujo-de-compra.md): el servidor calcula el pedido, el stock se reserva 15 minutos, solo `payment-service` confirma el pago y el reembolso es total y automático.
  - H4 pasa a llamarse "Catálogo, pagos, automatización e IA", y Catalog y Payment pasan de H2 a H4. Habrá un solo ciclo de PROD de H4, al terminar el Sprint 5.
  - **Restos hasta BM-64:** esquemas `billing` y `merchant` (hoy siguen siendo 13), tópico `billing-events` y los nombres en `up.sh`, Terraform y eslint.
  - Propuesta de arquitectura v1.3, con avisos en las secciones que describen lo retirado. En `docs/ux/README.md`, 8 de las 84 piezas quedan fuera del alcance.
  - Las entradas anteriores de este log no se modifican: nombran los servicios retirados porque entonces estaban previstos.
  - **Matriz:** ningún checkpoint cambia.
- 2026-12-28: **Solicitudes lentas en Kong al drenar un nodo** (`fix/BM-54-kong-drain-slow-requests`, BM-54). Medido en kind, sin AWS. Ningún `[REQ-XX]` se marca.
  - **Causa, solo una:** al drenar, el controlador del pod de Kong se apaga al momento y su proxy sigue 30 s con la lista de pods de antes. Las solicitudes que van a un pod ya borrado se cuelgan hasta que Kong se apaga. El cierre de `order-command-service` no influye: tarda 3 a 12 ms.
  - **Arreglo:** Kong espera 300 ms por conexión, no 60 s. Es un valor del chart `bm-service`, compartido con el Kong de Compose. **Limita la espera, no quita la causa:** quedan 504 cuando los 6 intentos van al pod borrado, por debajo del 0,1 %.
  - **Medidas, 4 ejecuciones antes y 4 después,** contando la repetida:
    - solicitud más lenta: de 29,8 a 2,0 s;
    - errores: 28 antes, 6 después; el máximo de una ejecución pasó del 0,089 al 0,044 %;
    - ningún pedido perdido ni duplicado.
  - **Registro:** a las tres primeras de antes les falta parte. La causa se apoya en la cuarta. Una quinta se descartó por falta de memoria del equipo.
  - **Costo:** el p99 HTTP queda entre 25 y 634 ms por ejecución, y en 633 a 635 ms durante los 45 s del drenado. Son las solicitudes reintentadas, medido. Antes ya variaba, de 13 a 1.171 ms, casi siempre por el servicio.
  - **Condición no cumplida al pie de la letra:** el código 2 de `prod-load.sh` solo se admite por un pod del nodo drenado. Hubo un motivo válido y dos falsos, también antes del arreglo. Se aceptó como excepción porque afecta a la medida de asignación, no a Kong ni a los pedidos. El verificador, su tolerancia y la regla no cambian.
  - **Alternativa:** `service-upstream`, si en AWS los 504 pasan del límite. No está probada.
  - **Pendiente en AWS,** en el siguiente ciclo con drenado: máximo dentro de Kong, número de 504 y avisos de tiempo agotado hacia pods vivos. Los 20,9 s de BM-51 siguen sin explicación. Detalle en [ADR-010](adr/ADR-010-kong-api-gateway-nlb.md).
- 2026-12-28: **Hallazgo aparte, sin arreglar: el verificador de carga ve un reinicio que no ocurrió** (encontrado en BM-54).
  - **Qué pasa:** en las 8 ejecuciones de kind, `prod-load.sh` marcó como reiniciado un pod de `fleet-dispatch-engine` de un nodo sin drenar, con 0 reinicios. Las latencias quedan sin medir y el código es 2.
  - **Por qué:** los servicios en Go calculan `process_start_time_seconds` con la hora de arranque del nodo, que se mueve cuando el reloj de la máquina de Docker se corrige. Entre las dos lecturas se movió 8 s, y se admiten 5.
  - **Efecto:** un pod "reiniciado" pierde su línea base y suma todo su historial, así que también aparecen asignaciones de más: 1.567 para 181 pedidos en la última. Comprobado con los reportes: sin lo que ese pod tenía antes de cada carga quedan 177 a 181, nunca más que los pedidos.
  - **Dónde:** `CLOCK_DRIFT_S` y `measureLoad`, en `apps/e2e-tests/src/load/prod-measure.ts`. En PROD no se vio en BM-51.
- 2026-12-28: **Strapi con las tiendas y sus productos** (`feat/BM-55-strapi-catalog`, BM-55). Probado en Compose y en kind, sin AWS. Ningún `[REQ-XX]` se marca: REQ-06 necesita también `catalog-service`.
  - **Qué hay:** `apps/catalog-cms`, Strapi 5.68.0 Community. Es parte de `catalog-service`, no un servicio más. Decisiones en [ADR-018](adr/ADR-018-strapi-catalogo.md).
  - **Datos:** Panadería La Espiga (12 productos, los de la web), Minimarket El Vecino (10) y Almuerzos La Cuchara (10), con ilustraciones propias. Una prueba de `apps/web` falla si La Espiga deja de coincidir con `catalog.ts`, hasta BM-59.
  - **Comprobado con la imagen de producción:**
    - en el panel, por `http://localhost`: iniciar sesión, cambiar un precio, publicar, subir una foto y recrear el contenedor. No hizo falta ajustar las cookies;
    - en kind: el chart arranca desde cero, con TLS hacia PostgreSQL, y una foto subida sobrevive a borrar el pod.
  - **Memoria** (cgroup, límite 512 MiB; request 192 MiB): 96 MiB en reposo, 142 de pico en el primer arranque y 186 al subir una foto de 12 MP. Con 24 fotos seguidas, 291. En el caso extremo (fotos de 48 MP y 4 subidas a la vez), 492, sin reinicios.
  - **Imagen:** Node distroless, sin npm ni shell. 210 MB comprimida en amd64 (100 s de construcción) y 209 MB en arm64 (92 s, sin emulación): las dos caben en los 45 min de `academy-publish`. Trivy: 0 críticas y 5 altas (`libc6`, `axios`, `domutils` y `react-router`), que dependen de versiones nuevas de Debian y de Strapi.
  - **`up.sh`:** reutiliza la contraseña de base de datos de `catalog-service` y las claves de Strapi. Repetido en kind con las funciones reales: ni los Secrets ni el pod cambian. El script completo no se ha ejecutado.
  - **`down.sh`:** el volumen de Strapi quedaba retenido, porque se borraba con el pod en marcha. Ahora se desinstala antes. Reproducido y comprobado en kind.
  - **Aviso para quien edita:** en el panel, los decimales van con coma. `1.25` se lee como 125.
  - **Pendiente antes del próximo ciclo:** ejecutar `bootstrap.sh`, porque el repositorio de ECR `catalog-cms` todavía no existe en el laboratorio, y después `academy-publish`.
  - **Encontrado, sin arreglar:** `up.sh` cambia las contraseñas de base de datos de los demás servicios en cada ejecución. Con `--apps`, los que no se vuelven a desplegar se quedan con la anterior.
  - **Para BM-56:** filtrar los productos cuya tienda no está publicada o que se quedaron sin categoría.
  - **Para BM-64:** sumar los 192 MiB de Strapi a la capacidad del clúster.
- 2026-12-29: **`catalog-service`: tiendas, menú y productos por Kong** (`feat/BM-56-catalog-service`, BM-56). BM-55 está en `qa` (PR #55). Probado en Compose y en kind, sin AWS. REQ-02 y REQ-06 siguen sin marcar: falta la evidencia en AWS.
  - **Qué hay:** `apps/catalog-service`, el primer servicio en Node. REST por Kong, gRPC interno para BM-58 y copias en Redis. Decisiones en [ADR-018](adr/ADR-018-strapi-catalogo.md).
  - **Medida del criterio (Compose, por Kong):** 20 cambios de precio publicados en Strapi, desde que Strapi responde hasta que el precio sale por la API. **Mediana 40 ms y máximo 80 ms, con un límite de 1 s para cada uno.** Se repite con `npx nx run e2e-tests:catalog-freshness`, que también sirve en AWS (BM-65).
  - **Caídas:** con Strapi caído o colgado se responde con la última copia y solo espera la primera petición, 2 s. Con Redis caído o colgado se lee Strapi. Probado con Redis real y un Strapi simulado, por HTTP y por gRPC.
  - **En kind, con 2 réplicas:** `catalog-service` está listo 8 s antes de que se cree el pod de Strapi. Diez cambios de precio se vieron en los dos pods en 57 a 113 ms. El Secret `catalog-link` no cambia al repetir su paso de `up.sh`. El smoke pasa entero por el Kong del clúster. La primera prueba encontró un error que Compose no podía mostrar: el aviso iba al puerto 8080 y el Service escucha en el 80. Corregido, con una prueba que lo vigila.
  - **Memoria** (límite 192 MiB, request 96 MiB): 78 MiB al arrancar y 136 de pico con unas 1.700 peticiones por segundo durante 30 s.
  - **Kong:** 122 comprobaciones en local. Las tres rutas nuevas no cambian los nombres de las que ya existían. La ruta del aviso no sale por Kong.
  - **OWASP ZAP** de la API nueva, en Compose: 0 High y 0 Medium. Queda el Low 100001, ya conocido.
  - **Compose:** `catalog-cms` y `catalog-service` están en el perfil `apps` y desaparece el perfil `catalog`. Strapi escucha en el puerto 1338 del equipo.
  - **CI:** una ejecución en la rama, frente a la media de las 6 anteriores de `qa`. E2E: 14,0 min frente a 11,8 (+2,2). Carga: 8,9 min frente a 6,2 (+2,8). Casi todo es construir y arrancar los dos contenedores nuevos.
  - **Pendiente antes del próximo ciclo:** `academy-publish` con la imagen nueva. `up.sh` completo no se ha ejecutado.
  - **Para BM-58:** la consulta gRPC admite 100 SKU como máximo, y hoy un pedido no limita sus líneas.
  - **Para BM-59:**
    - si Strapi está caído, una foto que el navegador no tenga guardada responde 503: la web necesita una imagen de reserva;
    - la cabecera `Cross-Origin-Resource-Policy: same-origin` de Kong impide que `localhost:3000` muestre las fotos de `localhost:8088`. En la web publicada no pasa, porque comparten dirección.
  - **Límite conocido:** reemplazar solo el archivo de una foto no genera aviso. Se ve en 60 s como máximo.
- 2026-12-29: **Un cliente compra en varias tiendas** (`feat/BM-57-multi-store-customers`, BM-57). BM-56 está en `qa` (PR #56). Probado en Compose, sin AWS. No se marca ningún REQ.
  - **Regla:** el cliente no pertenece a un tenant. Indica la tienda en cada pedido (`tenantId`, obligatorio) y ve los suyos de todas. Dueño y personal siguen atados al tenant de su token. Lo ajeno responde 404. La tabla por rol está en [ADR-014](adr/ADR-014-identidad-amazon-cognito.md#implementación-bm-57).
  - **Contratos:** cambia el cuerpo de `POST /api/v1/orders`, y `X-Tenant-Id` pasa a opcional en los tres OpenAPI. Los eventos, el gRPC de despacho y los plugins de Kong no cambian.
  - **Índice:** `(customer_id, created_at, order_id)` reemplaza al que empezaba por el tenant, que ya no servía a ninguna consulta. Una prueba comprueba con `EXPLAIN` las listas de cliente, cliente con estado y comercio.
  - **Usuarios nuevos:** `demo-owner-vecino` y `demo-owner-cuchara`, con sus tenants en `auth-tenant-service`. `demo-customer` queda sin tenant. `demo-customer-2` existe solo en el emisor de Compose.
  - **Pruebas:** la suite E2E completa (18 casos, 5 nuevos por Kong con tokens del emisor) y la de la web. El pedido de El Vecino llega a la entrega. Kong, 125 comprobaciones en local. `smoke.js` completo y versiones cortas de `prod-load.js` y `hpa-load.js` por Kong. `order-dispatch-load.js`: 181 pedidos, todos asignados, con p99 de asignación de 80 ms.
  - **Sin probar:** `bootstrap.sh` contra Cognito (sus usuarios se probaron dos veces con un `aws` simulado), los scripts que actúan sobre un clúster y un escaneo ZAP nuevo.
  - **Pendiente antes del próximo ciclo:** repetir `bootstrap.sh`, que quita el tenant a `demo-customer` y crea los dos dueños. Mientras `demo-customer` conserve su tenant en Cognito, el smoke falla, porque comprueba que su token no lo trae.
  - **Obligatorio en BM-58:** rechazar una tienda que no existe. Hoy un tenant desconocido se trata como activo, así que un cliente puede enviar un `tenantId` inventado. Se cierra al consultar el catálogo.
  - **Para BM-59:** la lista de pedidos de la web debe mostrar el nombre de cada tienda, a partir del `tenantId`.
  - **Límite conocido:** un dueño o empleado que además sea cliente no lista sus compras en otras tiendas, aunque puede abrirlas. Hoy no existe ese usuario; se decide si algún día la API permite tener los dos roles.
- 2026-12-30: **El servidor calcula el pedido** (`feat/BM-58-server-priced-orders`, BM-58). BM-57 está en `qa` (PR #57). Probado en Compose, sin AWS. No se marca ningún REQ.
  - **Regla:** el cliente envía tienda, SKU, cantidades y dirección. Nombre, precio, envío y recogida salen del catálogo por gRPC. Cada rechazo tiene un `code`, y `Idempotency-Key` es obligatoria. Detalle en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-58).
  - **Cierra** lo obligatorio que dejó BM-57: una tienda que no está en el catálogo responde 404.
  - **Contratos:** cambian el cuerpo y las cabeceras de `POST /api/v1/orders`. `catalog.proto`, los eventos y el gRPC de despacho no cambian. Migración `V4`: dos columnas en `orders`.
  - **Tiendas de prueba:** cuatro, solo con `docker-compose.e2e.yml`, que usa el proyecto `barriomarket-e2e`. No están en el seed ni en el Compose normal.
  - **Pruebas:** E2E de servicios, 22 casos; E2E de la web, sin fallos; 52 de integración de `order-command-service`; `smoke.js` completo y versiones cortas de `prod-load.js` y `hpa-load.js` por Kong.
  - **Despacho, medido en local** (200 repartidores; límite de p99 < 1 s; pila limpia, salvo la marcada):

    | Corrida | Asignados | p99 de despacho | p95 del retraso de la proyección |
    |---|---|---|---|
    | `qa` 1 | 181 de 181 | 0,260 s | 91 ms |
    | `qa` 2 (pila ya usada) | 180 de 180 | **1,778 s** | 122 ms |
    | `qa` 3 | 181 de 181 | **2,048 s** | 95 ms |
    | `qa` 4 | 181 de 181 | 0,068 s | 48 ms |
    | rama 1 | 180 de 180 | **1,420 s** | 143 ms |
    | rama 2 | 181 de 181 | **1,897 s** | 85 ms |
    | rama 3 | 180 de 180 | 0,073 s | 49 ms |

    El límite falla a veces en este equipo, también en `qa`, donde la recogida es al azar. En las corridas con detalle hay pausas sueltas de 2 a 4 s y el resto va normal. No se encontró su causa.
  - **Load Tests en CI, sobre la rama** (run 52724273754, primer intento): 181 de 181 asignados, p99 de despacho de 0,189 s y p95 del retraso de la proyección de 165 ms. En `qa` (`f2bcff1`, run 52681627485, segundo intento): 180 de 180, 0,137 s y 79 ms. Las dos cumplen. E2E Tests sobre la rama (run 52724269337) pasa: 22 casos de servicios y 141 de la web.
  - **Ráfaga** (75 repartidores que aceptan y 15 que rechazan): con la pila limpia, p99 de 0,197 s en `qa` y 0,277 s en la rama, y 150 de 150 asignados en las dos. En `qa` con la pila ya usada, 2,470 s. Con la recogida fija hay más ofertas rechazadas (305 contra 55), porque los mismos repartidores quedan siempre cerca de la tienda.
  - **Build:** Maven sale de la caché compartida entre imágenes. En `f2bcff1`, Load Tests falló al primer intento por eso (`bin/mvn: not found`) y pasó al segundo. La carrera no apareció sola en 5 intentos en local; se forzó con una copia lenta, falla antes del arreglo y pasa después.
  - **Functional Tests** también falló al primer intento en `f2bcff1` y pasó al segundo: el contenedor de Kafka de prueba dio "Text file busy". No se toca.
  - **Functional Tests en el PR** falló una vez (run 52719600772, 92 de 93): `UnfinishedStubbingException` en `TenantEventsConsumerIT`. El consumidor seguía leyendo eventos de otras clases y llamaba al spy mientras la prueba lo preparaba. Ahora la prueba detiene el contenedor, prepara el spy y lo arranca. El mismo choque era posible en `FleetEventsConsumerIT` y en `ProjectionConsumerIT` de `order-query-service`, y se corrigió igual. En `AtomicityIT` no: nada llama a su spy desde otro hilo. Las tres pasan 10 veces seguidas.
  - **Sin probar:** `pod-recovery.sh` y los demás scripts que actúan sobre un clúster, y un escaneo ZAP nuevo.
  - **Para BM-59:** la web sigue con su catálogo de demostración; el total que muestra después de comprar ya es el del servidor.

- 2026-12-30: **La web compra con el catálogo real** (`feat/BM-59-real-catalog`, BM-59). BM-58 está en `qa` (PR #58, `2379b29`, seis workflows en verde). Probado en Compose, sin AWS. No se marca ningún REQ.
  - **Qué hay:** lista de tiendas en `/cliente`, tienda en `/cliente/tienda?tienda=<slug>`, fotos del catálogo y diálogo de cambio de tienda. Un cliente compra en las tres tiendas. Decisiones en [ADR-015](adr/ADR-015-apps-cliente-y-dominio.md#implementación-bm-59).
  - **Se retira** el catálogo de demostración, con sus dibujos y su prueba contra el seed. Quedan las tres direcciones de demostración.
  - **Carrito:** de una sola tienda; guarda la tienda, los SKU y las cantidades. Lo agotado, lo retirado y la tienda cerrada se señalan y bloquean el pago. Un carrito con el formato anterior se descarta.
  - **BM-58 se conserva:** un resultado desconocido se repite igual, con su clave y su tienda, aunque el catálogo no responda, la tienda haya cerrado o el producto esté agotado. Confirmar ya no lee la tienda, así que las pruebas de esa lectura pasaron a "catálogo caído al abrir el checkout".
  - **Nombre de la tienda** en pedidos, detalle y seguimiento, y en el panel de cada comercio, que mostraba "La Espiga" a todos los dueños.
  - **Contratos:** no cambia ninguna API, ni Kong, ni Strapi, ni el seed.
  - **Tamaño comprimido por página** (`check-build.mjs`, que ahora lo informa): hasta 4,1 kB más de JS (carrito y confirmación) y entre 0,5 kB menos y 0,4 kB más de CSS. `/cliente` pasa de 214,7 a 215,4 kB; la tienda, que ahora es otra página, pesa 219,7 kB. El aumento es la lectura y validación del catálogo.
  - **Pruebas:** `nx affected -t lint typecheck test integration-test build` (solo afecta a `web`), 481 pruebas unitarias; E2E de servicios completa (22) y E2E web completa por Kong, 165 de 165 en móvil y escritorio, con axe en claro y oscuro. La primera pasada web dio 164: una prueba buscaba su pedido solo en la primera página de "Pedidos", y otra que corría a la vez crea 20 del mismo cliente. Ahora lo busca también en las siguientes.
  - **Simulado en las pruebas:** la compra en La Cuchara, que abre de 11:00 a 16:00. Se interceptan "abierta" y la respuesta a `POST /orders`; se comprueba la solicitud que sale. También lo agotado y el catálogo caído.
  - **Sin probar:** AWS y un teléfono real.

- 2026-12-30: **`inventory-service`: stock con reserva, confirmación y liberación** (`feat/BM-60-inventory-service`, BM-60). BM-59 está en `qa` (PR #59, `0595965`, seis workflows en verde). Probado en Compose, sin AWS. No se marca ningún REQ.
  - **Qué hay:** reservar, confirmar y liberar por gRPC, vencimiento a los 15 minutos, stock por Kong para el comercio y el tópico `inventory-events`. Nadie lo llama al comprar hasta BM-62. Reglas, tabla de estados, límites y notas para BM-62 en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-60).
  - **500 pedidos a la vez para 50 unidades, con dos instancias:**

    | | Apartadas | Sin stock | Errores |
    |---|---|---|---|
    | Con el bloqueo | **50** | 450 | 0 |
    | Sin `FOR UPDATE` | 50, porque la base rechaza el resto | 444 | 6, más interbloqueos |
    | Sin `FOR UPDATE` ni restricciones | **56** | 1 | 443 |

    Sin el bloqueo fallan las cuatro pruebas concurrentes. Se quitó solo en una copia.
  - **Plazo de una llamada:** 1,0 s con el pool ocupado, 2,0 s con una fila bloqueada y 2,5 s con PostgreSQL congelado. Quien llama debe esperar 3 s.
  - **`grpc-okhttp` se queda:** pasan 20.000 llamadas concurrentes, el cierre con llamadas en curso y la renovación de conexiones por edad.
  - **Un minuto a saturación** (40 clientes, 27.834 llamadas): p50 de 65 ms y p99 de 153 ms. 74 llamadas (0,27 %) recibieron `UNAVAILABLE`, casi todas en dos pausas de 1 a 2 s de este equipo.
  - **Load Tests en local, con el mismo Compose:**

    | | Asignados | p99 de despacho (límite 1 s) | p95 de la proyección |
    |---|---|---|---|
    | `qa` 1 | 180 de 180 | **1,600 s** | 50 ms |
    | rama 1 | 181 de 181 | 0,048 s | 44 ms |
    | rama 2 | 181 de 181 | 0,071 s | 43 ms |
    | `qa` 2 | 180 de 180 | 0,069 s | 63 ms |

    El fallo suelto es el que ya se conocía de este equipo, esta vez en `qa`.
  - **Pruebas:** 104 unitarias y 57 de integración del servicio (dominio: 135 de 139 líneas); E2E de servicios completa, 25 de 25; E2E web completa; prueba de Kong, 133 de 133; smoke, con el stock y las seis API de `/docs/api`.
  - **`nx affected`:** pasa. Con todos los servicios a la vez, las pruebas de integración de `tracking-service` fallaron dos veces al arrancar los contenedores de Testcontainers en este equipo; solas pasan. La rama no toca ese servicio.
  - **En GitHub, sobre la rama** (`8a3c829`, PR #60, las dos pasan al primer intento):

    | | `qa` (`0595965`) | Rama |
    |---|---|---|
    | E2E Tests (runs 52746045369 y 52760876119) | 12 min 50 s; 22 casos de servicios y 165 de la web | 15 min 22 s; 25 y 165 |
    | Load Tests (runs 52746045281 y 52760881386) | 8 min 5 s; p99 de despacho de 0,143 s y p95 de la proyección de 136 ms | 10 min 3 s; 0,097 s y 80 ms |

    Casi toda la diferencia está en levantar Compose: 104 s más en E2E Tests y 91 s más en Load Tests, donde ahora se construye una imagen más. El tiempo varía entre corridas: en `2379b29`, E2E Tests tardó 15 min 12 s.
  - **Functional Tests en el PR** falló una vez de dos (run 52763549594), en un commit de solo documentación: en la prueba de confirmar contra vencer ganó siempre el vencimiento, porque su plazo era fijo y el runner iba lento. Las 60 rondas eran coherentes. Ahora el plazo se ajusta en cada ronda y se dan los dos resultados en cualquier equipo; pasa también con todos los núcleos ocupados.
  - **Capacidad, para BM-64.** Medido en Compose: 213 MiB en reposo y 265 MiB a saturación, con límite de 512; 2 conexiones en reposo y 5 como máximo. Lo demás es cálculo, con 384 MiB y 5 conexiones por réplica. `payment-service` se supone igual, porque también es Java.

    | | Hoy | Con inventory | Con inventory y payment |
    |---|---|---|---|
    | QA, memoria reservada (3 nodos, 9.881 MiB) | 6.856 MiB (69 %) | 7.240 MiB (73 %) | 7.624 MiB (77 %) |
    | QA, conexiones | 25 | 30 | 35 |
    | PROD, memoria reservada (2 réplicas) | 87 % de 3 nodos | 95 % | 103 %: no cabe en 3 nodos |
    | PROD, conexiones | 45 | 55 | 65 |
    | PROD con todos los HPA al máximo, conexiones | 65 | 80 | 95 |

    La RDS `db.t4g.micro` admite unas 80 conexiones, cifra por confirmar: con los HPA al máximo no alcanzarían. No se cambió la capacidad.
  - **Sin probar:** AWS, el ZAP nuevo, y `up.sh` con el servicio en un clúster (solo `helm template` y `bash -n`).

- 2026-12-30: **`payment-service`: cobro con pasarela simulada y reembolso** (`feat/BM-61-payment-service`, BM-61). BM-60 está en `qa` (PR #60, `c31df5d`). Probado en Compose, sin AWS. No se marca ningún REQ.
  - **Qué hay:** el cliente paga su pedido por Kong, el reembolso es automático al cancelar o rechazar, y el tópico `payment-events`. **Hasta BM-62, un cobro aprobado no cambia el estado del pedido.** Estados, caídas, límites y notas para BM-62 y BM-63 en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-61).
  - **40 solicitudes a la vez para un pedido, con dos instancias, 10 rondas:**

    | | Cobros por pedido |
    |---|---|
    | Con el índice único y el bloqueo | **1** en todas |
    | Sin el bloqueo, con el índice | 1 en todas, pero algunas solicitudes dan 500 |
    | Sin los dos | **de 6 a 10** en todas |

    Las protecciones se quitaron solo en una copia.
  - **Caídas:** cada una de la tabla de ADR-017 termina con un solo cobro o ninguno. También con el contenedor detenido a mitad de un cobro y después de responder 202: al volver, el pago queda cobrado una vez.
  - **Plazos:** 503 en 1,0 s con el pool ocupado, en 2,0 s con el pedido bloqueado y en 7,0 s con PostgreSQL congelado. Congelado después del cobro, 202 en 7,0 s.
  - **404 tras crear un pedido:** p50 de 0,53 s y máximo de 0,57 s en 50 pedidos. Tras la muerte brusca del servicio, hasta 45 s (medido: 26 s), porque Kafka espera al consumidor muerto; con una parada normal, unos 4 s.
  - **ZAP en local**, solo esta API, contra el Kong de Compose: sin alertas altas ni medias, y ningún cobro nuevo.
  - **Load Tests en local, con el mismo Compose y 180 pedidos:**

    | | Asignados | p99 de despacho (límite 1 s) | p95 de la proyección (límite 500 ms) |
    |---|---|---|---|
    | `qa` 1 | Todos | 0,074 s | 46 ms |
    | rama 1 | Todos | 0,219 s | 90 ms |
    | rama 2 | Todos | 0,072 s | 47 ms |
    | `qa` 2 | Todos | 0,072 s | 49 ms |
  - **Pruebas:** 137 unitarias y 72 de integración del servicio (dominio: 128 de 128 líneas); E2E de servicios completa, 30 de 30; E2E web completa, 165; prueba de Kong, 140 de 140; smoke con el pago y las siete API de `/docs/api`.
  - **En GitHub, sobre la rama** (`f4ab79e`, PR #61, las dos pasan al primer intento):

    | | `qa` (`c31df5d`) | Rama |
    |---|---|---|
    | E2E Tests (runs 52771713205 y 52797834173) | 13 min 59 s | 17 min 40 s; 30 casos de servicios y 165 de la web |
    | Load Tests (runs 52771713373 y 52797839494) | 8 min 16 s; p99 de despacho de 0,260 s y p95 de la proyección de 185 ms | 9 min 6 s; 0,240 s y 96 ms |

    Casi toda la diferencia está en levantar Compose, que construye una imagen más: 161 s más en E2E Tests y 50 s más en Load Tests.
  - **Capacidad, para BM-64.** Reemplaza lo supuesto en BM-60. Medido en Compose: de 227 a 248 MiB en reposo y 269 MiB con carga (4.260 respuestas en 45 s), con límite de 512; de 2 a 3 conexiones en reposo y 5 como máximo. Con eso se mantienen los 384 MiB y las 5 conexiones por réplica, y valen los cálculos de la tabla de BM-60: PROD con 2 réplicas no cabe en 3 nodos (103 %), y con los HPA al máximo harían falta 95 conexiones.
  - **Construcción de imágenes:** la primera, con la caché de Docker vacía y las cinco de Java a la vez, falló porque Maven no encontró el POM del proyecto en su caché compartida. De una en una pasan.
  - **Sin probar:** AWS, y `up.sh` y `zap-scan.sh` completos (solo `helm template`, `bash -n` y sus partes en local).
- 2026-12-30: **Flujo de compra, primera parte: liberar el stock de los pedidos cerrados** (`feat/BM-62-stock-release`, BM-62). BM-61 está en `qa` (PR #61, `99f0de7`). Probado en Compose y en kind, sin AWS. No se marca ningún REQ. La decisión y los límites, en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-62-primera-parte).
  - **Qué hay:** `inventory-service` devuelve las unidades de un pedido cancelado o rechazado, también las ya vendidas, al leer `order-events`. Nadie reserva todavía al comprar: es la segunda parte.
  - **Imágenes de Java, el fallo de BM-61:** dos pasos del Dockerfile se pasaban el POM y las librerías del proyecto por la caché compartida, y BuildKit no garantiza que los dos vean la misma. Ahora van en una capa y la caché solo tiene descargas.

    | Construcción | Antes | Ahora |
    |---|---|---|
    | Se pierde la caché y cambia un archivo, tres a la vez | **Falla** con el mismo error | 115 s |
    | Caché vacía, cinco a la vez | 152 s | 163 s |
    | Cambia un servicio | 9 s | 16 s |
  - **Apicurio guarda los esquemas en Kafka** (`kafkasql`). En memoria, tras un reinicio asignaba los mismos ids a otros esquemas. Mismos ids y contenido tras reiniciar Apicurio y Kafka, también con el Strimzi real y los manifiestos de academy en kind. Si Kafka tarda, Apicurio termina y vuelve a empezar hasta que responde.

    | Se cierran pedidos mientras se reinician Apicurio, inventario y pagos | Stock liberado | Reembolsados | Eventos saltados |
    |---|---|---|---|
    | Registro en memoria | 16 de 16 | **6 de 8**, y los otros 2 nunca | Sí |
    | Registro en Kafka | 90 de 90 | 45 de 45 | 0 |
    | Registro en Kafka, en kind con dos réplicas y un pod de inventario borrado | 40 de 40 | 20 de 20 | 0 |
  - **Memoria de Apicurio, con el límite de 384 MiB:** 354 MiB en memoria y 356 MiB con Kafka, tras unos 150 s de carga sin pausa con los 21 esquemas reales. Con 1.050 esquemas, 50 veces más, los dos la agotan: a los 268 s y a los 162 s. Un servicio pide cada esquema una vez y lo guarda.
  - **Compose que ya estaba en marcha:** hay que detenerlo todo y levantarlo otra vez, sin borrar volúmenes ([README](../README.md#kafka-and-the-schema-registry-go-together)). Sin ese paso, los pagos no encuentran su pedido.
  - **Pruebas:** 230 de integración en los cinco servicios de Java, 65 de ellas de inventario, y las de los dos de Go. La primera vez, dos de inventario fallaron en GitHub porque dependían del orden de las clases: una nueva y `ExpirationIT`, de BM-60. Reproducidas y corregidas.
  - **En GitHub, sobre la rama** (`d320df1`, PR #62, las dos pasan al primer intento):

    | | `qa` (`99f0de7`) | Rama |
    |---|---|---|
    | E2E Tests (runs 52806086962 y 52872913987) | 17 min 37 s; 30 casos de servicios y 165 de la web | 15 min; los mismos |
    | Load Tests (runs 52806086911 y 52872918286) | 9 min 38 s; p99 de despacho de 0,137 s y p95 de la proyección de 89 ms | 11 min 3 s; 0,137 s y 91 ms |
  - **Sin probar:** AWS.
- 2026-12-31: **Flujo de compra, segunda parte: reservar, cobrar, confirmar y compensar** (`feat/BM-62-purchase-flow`, BM-62). La primera está en `qa` (PR #62, `d9eb1f2`). Probado en Compose y en kind, sin AWS. No se marca ningún REQ. Tabla del flujo, cruces, caídas, plazos y límites en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-62-segunda-parte).
  - **Qué hay:** crear un pedido aparta sus unidades 15 minutos, el pago del cliente lo pasa a PAID, y lo que nadie paga se cancela solo. Cancelar o rechazar devuelve el dinero y las unidades. `payment-confirmation` ya no existe: la web del comercio espera el pago, y las pruebas y las mediciones pagan como cliente.
  - **Hasta BM-63 no hay pantalla de pago.** Un pedido hecho en la web vence a los 15 minutos si no se paga con `node scripts/order.mjs`.
  - **Pruebas:** en `order-command-service`, 565 unitarias y 92 de integración con PostgreSQL y Kafka reales, con cada fila de la tabla, cada cruce y cada caída. En Compose, 34 casos E2E, los de la web y 2 de vencimiento.
  - **Consistencia:** una comprobación nueva cruza los tres esquemas. Encontró los 15 errores que se le pusieron en una copia, y no encontró ninguno tras toda la E2E ni tras matar inventario, pagos, pedidos y Apicurio, uno por vez, con 478 pedidos en curso.
  - **`PaymentRacesIT.twoResolversShareTheWork`:** la causa estaba en la prueba. Un reembolso sin respuesta se repite a los 5 s, y no lo esperaba. Ahora hace fallar 15 de 20 a propósito y comprueba que cada uno se reembolsa una sola vez.
  - **40 pedidos a la vez con el equipo cargado,** cinco veces en `qa` y cinco en la rama: 400 de 400 creados y ninguna conexión cortada. Matando el servicio a la mitad, las conexiones las cierra su lado. Repetir con la misma clave dio un pedido y una reserva cada vez; si el pod muere entre reservar y guardar, la primera reserva queda sin pedido hasta su vencimiento.
  - **En kind, con dos réplicas.** La comprobación de consistencia pasó después de los scripts y de la primera carga del HPA. Después se midió la versión de `qa` sobre la misma base: sus 4.942 pedidos no tienen reserva ni pago, y son los únicos 9.884 avisos de la última comprobación. No se repitió tras el último `prod-load.sh`:

    | Script | Resultado |
    |---|---|
    | `smoke.js` y el pedido de `zap-scan.sh` | Pasan |
    | `tracking-latency.sh` | p95 de 8 ms, 620 de 620 posiciones |
    | `assignment-burst.sh` | Pasa 3 de 5 veces, con p99 de 0,41 a 0,46 s. Las otras 2 se cortaron por un `ECONNRESET` que no volvió a salir y cuya causa no se conoce |
    | `prod-load.sh` | 47 solicitudes/s, 0,017 % de errores, p95 de 18,5 ms. El script la da por no válida, por el reloj de WSL. Con sus mismos datos, el p99 del despacho es de 0,95 s |
    | `pod-recovery.sh` | 0 errores en 9.713 solicitudes; 1.681 pedidos, ninguno perdido ni duplicado |
    | `hpa-load.sh`, 60/s | Escala a los 215 s. Las otras 3 de 4 fallan por paradas del disco del equipo, que `qa` tolera; una de ellas, con pods ya usados, tampoco escaló ([testing-strategy](testing-strategy.md#11-hpa-bajo-carga-req-22-bm-49)) |
  - **Load Tests en local:** `qa` y la rama fallan en el mismo límite, el p99 del despacho (1,9 y 2,5 s). En GitHub pasa.
  - **En GitHub, sobre la rama** (PR #63):

    | | `qa` (`d9eb1f2`) | Rama |
    |---|---|---|
    | E2E Tests | 17 min 8 s; 30 casos de servicios y 165 de la web | 17 min 41 s; 34, 165 y 2 de vencimiento |
    | Load Tests | 10 min 7 s; p99 de despacho de 0,160 s y p95 de la proyección de 93 ms | 8 min 32 s; 0,160 s y 76 ms |

    E2E Tests falló la primera vez: dos pruebas de la web, anteriores a esta tarea, suponían que el 31 de diciembre siempre es otro día. Corregidas.
  - **Sin probar:** AWS, el escaneo completo de ZAP con el pedido nuevo y `payment-service` caído los 15 minutos completos.
- 2026-12-31: **El cliente paga en la web** (`feat/BM-63-customer-payment`, BM-63, primera de dos PR). Probado en Compose, sin AWS. No se marca ningún REQ. Reglas, límites y mediciones en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-63-pago-en-la-web).
  - **Qué hay:** tras hacer el pedido, la web lleva a pagarlo con una tarjeta de prueba, sigue el cobro hasta saber su resultado y muestra la devolución de un pedido cancelado. `OrderCreated` y la lectura del pedido llevan el plazo para pagar, opcional.
  - **Un cobro por pedido:** cada clic envía una solicitud, y ante una respuesta perdida la web consulta antes de dejar pagar otra vez.
  - **Datos de la tarjeta:** la web no los guarda. En Linux, sin cuenta, Chrome no recordó ninguno; Edge recordó el mes y el año, no el número ni el CVC.
  - **Outbox:** el códec no leía una fila escrita antes de un campo opcional nuevo, y el relay se habría detenido. Corregido.
  - **CI:** el POM padre se instala una vez antes que las librerías de Java, y `npm ci` se repite solo si se corta una descarga. Los dos fallos de `qa` se reprodujeron antes de corregirlos.
  - **kind:** `deploy/kind` tiene su propio proyecto de Compose, `barriomarket-kind`, y `down.sh` se niega con cualquier otro. Probado sin levantar el clúster.
  - **Sin probar:** AWS, un ciclo completo de kind con el proyecto nuevo, y el pago en teléfonos reales, Firefox y Safari.
- 2027-01-01: **Functional Tests falló cinco veces en la misma PR** (`feat/BM-63-customer-payment`, BM-63). Cuatro causas existían antes; la quinta era de una prueba nueva.
  - **El relay repetía eventos si el registro de esquemas no respondía.** Esperaba 61 s, su transacción vencía a los 30 s y el ciclo siguiente publicaba otra vez lo enviado. Ahora espera 5 s. Antes y después en [ADR-003](adr/ADR-003-cqrs-outbox-order-read.md#plazos-del-registro-de-esquemas-bm-63).
  - **`TimeLimitsIT` (pagos):** la solicitud original puede guardar el cobro después de responder 202, y la prueba exigía que lo hiciera el proceso periódico. Ahora prueba los dos órdenes, con un cobro y un evento en cada uno.
  - **`service.test.ts` (catálogo):** una petición que vio la caché vacía y siguió cuando la lectura de las demás ya había terminado hace otra. Es aceptable: devuelve y guarda lo mismo. La prueba espera ahora a que las 50 coincidan.
  - **La API de inventario no tenía plazo total.** Falló después, al repetir el workflow: 3,13 s con el stock bloqueado, cuando la prueba exige menos de 3. Esperar la conexión (1 s) y el bloqueo (2 s) se sumaban; gRPC sí cortaba a los 2,5 s. Ahora GET y PUT también, con 100 solicitudes a la vez como máximo.

    | Medido en local, siempre con 503 | Antes | Después |
    |---|---|---|
    | Conexión ocupada casi 1 s y después el stock bloqueado | 3.029 ms | 2.542 ms |
    | Base de datos congelada | 10.020 ms (GET) | 2.515 ms (GET) y 1.018 ms (PUT) |

    Un PUT que vence esperando la conexión ya no cambia el stock. Si su transacción había empezado, puede guardarse después del 503: hay que volver a leer.
  - **Las pruebas de tiempo medían también el arranque.** La prueba nueva de la API de inventario falló en GitHub con 3,11 s: era la primera petición del proceso, que ejecuta código por primera vez antes de que empiece a contar su plazo. `TimeLimitsIT` de inventario y de pagos y `CreationTimeLimitsIT` de pedidos hacen ahora antes peticiones normales. Ningún límite ni plazo cambia.
- 2027-01-01: **La tienda maneja sus productos y su stock en la web** (`feat/BM-63-store-products`, BM-63, segunda de dos PR). Probado en Compose, sin AWS. No se marca ningún REQ. Reglas, medición y límites en [ADR-017](adr/ADR-017-flujo-de-compra.md#implementación-bm-63-productos-y-stock-en-la-web).
  - **Qué hay:** la pantalla "Productos". El dueño y el personal ven las unidades y marcan agotado; solo el dueño ajusta. Al rechazar un pedido sin stock se pueden marcar sus productos. El cliente ve "Agotado" y "Quedan N" antes de comprar.
  - **Agotado es una marca en `inventory-service`** (migración V3) que conserva las unidades. Ajustar avisa si otro las cambió antes.
  - **Corregido:** un cambio de stock que esperaba a otro guardaba una hora anterior a la del primero. Y si el reloj del servidor retrocedía, la web no mostraba un cambio ya guardado: pasó en local, donde el reloj de Docker salta unos 3 s. Las dos pruebas fallaron antes del cambio.
  - **Medido:** 50 consultas/s de clientes no cambian el tiempo de crear pedidos (p95 de 13 a 16 ms, con y sin ellas).
  - **Pruebas en local:** 37 casos de servicios, 214 de la web y 2 de vencimiento, con la comprobación de stock, dinero y pedidos al final. La tienda `e2e-stock` es nueva.
  - **Compose:** `POSTGRES_PORT` cambia el puerto de PostgreSQL en el equipo, por si el 5432 está ocupado.
  - **Sin probar:** AWS, y las pantallas en teléfonos reales, Firefox y Safari.

    Medido en frío en local: cada prueba sola, en un proceso nuevo, con 4 procesadores compartidos con 8 procesos de carga. Así, la prueba que falló en GitHub tarda 3,14 s. Una ejecución de cada una, y hasta cuatro de las de menos margen. Se da el peor tiempo.

    | Prueba | Antes | Después | Límite | Margen |
    |---|---|---|---|---|
    | Inventario, REST: conexión ocupada y después stock bloqueado | 3,15 s, falla | 2,71 s | 3 s | 0,29 s |
    | Inventario, REST: stock bloqueado | 3,21 s, falla | 2,33 s | 3 s | 0,67 s |
    | Inventario, REST: cambio que no llegó a empezar | 3,43 s, falla | 2,69 s | 3 s | 0,31 s |
    | Inventario, REST: base congelada | 1,38 s | 2,64 s | 3 s | 0,36 s |
    | Inventario, gRPC: 30 llamadas con el stock bloqueado | 2,81 s | 2,31 s | 3 s | 0,69 s |
    | Pedidos: el commit que nadie responde | Falla: el catálogo agota su tiempo | 12,55 s | 13,1 s | 0,55 s |
    | Pedidos: inventario colgado | 7,78 s, falla | 6,17 s | 7,5 s | 1,33 s |
    | Pagos: base congelada después del cobro | 7,71 s | 7,04 s | 8,2 s | 1,16 s |

    En frío fallaban 3 de las 8 pruebas de inventario y 4 de las 7 de pedidos; ahora ninguna por tiempo. En los servicios, la primera petición de un pod recién arrancado puede pasar algo de los 3 s en una máquina lenta. No se añadió código de arranque.

    **Sin explicar:** con esa carga, 3 de las 65 ejecuciones no llegaron a medir porque la segunda instancia no consiguió a tiempo una conexión al arrancar. No aparece en los registros de GitHub guardados.
  - **Otras rutas REST de Java que suman esperas sin plazo total.** Corregidas en BM-66. Leído en el código y la configuración, sin medir:

    | Servicio | Rutas | Lo que se suma |
    |---|---|---|
    | `order-command-service` | Aceptar, rechazar y marcar listo | 1 s de conexión y 2 s de transacción; 10 s por lectura si la base no responde |
    | `order-command-service` | Cancelar | Dos veces lo anterior, más la cancelación del viaje (dos intentos de 1 s). Si el pedido cambia mientras tanto, se repite |
    | `order-query-service` | Las dos lecturas | 5 s de conexión por consulta. La consulta no tiene límite, tampoco si la base no responde |
    | `auth-tenant-service` | Las de tiendas y usuarios | 5 s de conexión, 15 s de transacción y 5 s por cada llamada a Cognito. Sin límite si la base no responde |

    Crear un pedido, pagar y leer un pago sí tienen plazo total. `GET /api/v1/config` no usa la base.
  - **Las pruebas no se solapan más que en `qa`:** como máximo tres de integración a la vez en ambos casos, y el registro se paró cuando la de pedidos corría sola.
- 2027-01-01: **Fuera los restos del recorte, y `up.sh` ya no cambia contraseñas al repetirse** (`chore/BM-64-scope-leftovers`, BM-64, primera de dos PR). Sin AWS. No se marca ningún REQ.
  - **Retirado:** los esquemas `billing` y `merchant` con sus roles (quedan 11), el tópico `billing-events`, y los nombres de `billing-sri-acl`, `merchant-ops-service` y `bff-graphql` en `up.sh`, Terraform, Helm, manifiestos y eslint. Los servicios siguen siendo 13.
  - **Contraseñas de la base:** cada servicio conserva la de su Secret. Antes solo lo hacía `catalog-service`. El fallo era mayor que `--apps`: en una segunda ejecución completa, Helm tampoco reinicia lo que no cambió, y esos pods se quedaban con la contraseña anterior.
  - **Un fallo pasajero de `kubectl` ya no cambia ninguna contraseña.** `up.sh` y `deploy-platform.sh` lo tomaban por "no hay Secret" y creaban otra, también en Mosquitto, Grafana, `catalog-link` y Strapi. Ahora se detienen. Los dos usan `scripts/academy/lib/secrets.sh`; el paso de la base está en `lib/database.sh`.
  - **Para cambiar una contraseña:** borrar su Secret, repetir `up.sh` y reiniciar el servicio.
  - **Prueba nueva:** `npx nx run academy-scripts:test` ejecuta los dos scripts reales con un `kubectl`, un Helm y una cuenta falsos. Cubre la primera ejecución, la segunda completa, la segunda con `--apps`, un corte entre los Secrets y el SQL, un Secret borrado y siete Secrets que no se pueden leer. Falla si se devuelve cualquiera de los dos comportamientos anteriores. Tarda entre 2 y 3 min en Windows.
  - **Con piezas reales:** el paso de la base en un clúster temporal de kind, con PostgreSQL 16. Después de un corte antes del SQL y de otra ejecución más, los 12 roles entran con la contraseña de su Secret y la consulta da 11 filas.
  - **Base local ya creada:** conserva los 13 esquemas, porque el SQL solo corre en un volumen nuevo. Los 18 contenedores quedaron sanos y las lecturas por Kong responden. No se borró ningún volumen. No hace falta hacer nada.
  - **Sin probar:** AWS. Lo confirma BM-65.

    #### Antes de `bootstrap.sh` en BM-65

    `bootstrap.sh` aplica Terraform sin enseñar el plan. En el laboratorio que ya se usó, **primero se ejecuta `terraform plan`**, en Git Bash:

    ```bash
    cd infra/terraform/envs/academy-persistent
    terraform init -input=false -reconfigure -backend-config="bucket=bm-academy-tfstate-$(aws sts get-caller-identity --query Account --output text)" \
      -backend-config="key=academy-persistent/terraform.tfstate" -backend-config="region=us-east-1" -backend-config="use_lockfile=true" >/dev/null
    terraform plan -input=false -no-color | grep -E "will be|must be|^Plan:"
    ```

    - **Solo puede borrar 6 recursos:** el repositorio de ECR y la regla de limpieza de `merchant-ops-service`, `billing-sri-acl` y `bff-graphql`. Nunca tuvieron imágenes.
    - **Si aparece otro borrado, o un `must be replaced`, no se aplica.**
    - Es normal que cree el repositorio `catalog-cms` y su regla, pendientes desde BM-55.
    - **Si el laboratorio no permite borrar repositorios,** `bootstrap.sh` se detiene antes de actualizar los usuarios de Cognito. Salida: `terraform state rm` de esos 6 recursos y repetir.
    - En un laboratorio nuevo no hay nada que borrar.

- 2027-01-01: **Lo que se despliega cabe en QA y en PROD, y CI lo comprueba** (`infra/BM-64-cluster-capacity`, BM-64, segunda de dos PR). Sin AWS. No se marca ningún REQ. Decisión en [ADR-013](adr/ADR-013-perfil-aws-academy.md#capacidad-bm-64).
  - **PROD pasa a 6 nodos, con 7 de máximo; QA sigue con 3.** `scripts/academy/capacity.mjs` corre en `ci` y reproduce los dos pods que no cupieron en BM-51 con 4 nodos.
  - **`up.sh` se detiene antes de Terraform** si, con las instancias que no son de este clúster, se pasaría de 9. También si la base admite menos conexiones de las necesarias. Probado con una AWS CLI falsa, también al repetirlo con el clúster levantado.
  - **Conexiones por réplica: de 5 a 3** en los seis servicios con PostgreSQL. Strapi sigue en 5.

    Medido en local: nueve ejecuciones de 5 min y una repetición, cada una con una base nueva. Carga: crear, pagar y aceptar pedidos, leerlos y 50 lecturas de stock por segundo. Los límites se fijaron antes de medir.

    | Ejecución | Conexiones | p95 de cambios | p95 de pagar | p95 de leer pedidos | p95 de stock | Cumple |
    |---|---|---|---|---|---|---|
    | 1 | 5 | 14,1 ms | 10,9 ms | 3,4 ms | 3,7 ms | Sí |
    | 2 | 4 | 13,4 ms | 10,5 ms | 3,2 ms | 3,5 ms | Sí |
    | 3 | 3 | 13,5 ms | 10,5 ms | 3,2 ms | 3,4 ms | Sí |
    | 4 | 4 | 13,3 ms | 10,5 ms | 3,2 ms | 3,5 ms | Sí |
    | 5 | 3 | 14,0 ms | 10,9 ms | 3,4 ms | 3,6 ms | Sí |
    | 6 | 5 | 13,5 ms | 10,6 ms | 3,2 ms | 3,4 ms | **No** |
    | 7 | 3 | 13,3 ms | 10,7 ms | 3,2 ms | 3,5 ms | Sí |
    | 8 | 5 | 13,4 ms | 10,7 ms | 3,3 ms | 3,6 ms | Sí |
    | 9 | 4 | 13,7 ms | 10,9 ms | 3,4 ms | 3,7 ms | Sí |
    | 10, repetición de la 6 | 5 | 13,6 ms | 10,7 ms | 3,3 ms | 3,7 ms | Sí |

    - En las diez: 0 errores, 0 pagos fallidos, 0 esperas agotadas y 0 eventos pendientes al final. El p95 de la espera por una conexión fue de 1 ms como mucho.
    - **La 6 no cumplió, y con ella se incumplió una regla del plan:** si la referencia con 5 no cumple sus límites, la medición no vale y no se decide nada. Aun así se eligió 3, sin decirlo. Se corrigió después con una sola repetición, la 10, con su regla escrita antes: cumple todo, así que la referencia vale y el pool se queda en 3.
    - **Qué falló en la 6:** k6 no lanzó 74 iteraciones, porque varias rutas se pararon a la vez unos 1,6 s. Ese límite (0 iteraciones sin lanzar) se escribió antes de medir, pero no estaba en la tabla del plan. No es de k6, que solo las cuenta y terminó sin error.
    - **La causa de esa pausa sigue sin conocerse.** La 10 registró cada segundo la CPU, el disco y las pausas: ninguna pausa de más de 1 ms en la máquina de Docker ni de 60 ms en Windows, y ningún contenedor congelado.
    - En la 4, una lectura de stock aparece con 6,1 s. **No fue el servicio: Windows adelantó su reloj 6,109 s durante esa carga** (registro de eventos, 20:33:31 UTC), y k6 mide con la hora del sistema. También explica el pago más lento: 7,115 s = 6,109 + 1,006. Se deduce, porque no hay un registro por petición. Los p95 no cambian y la decisión tampoco (BM-66).
    - **Límites de la medición:** la base está en el mismo equipo, así que responde antes que la RDS. `auth-tenant-service` y `fleet-dispatch-engine` no pasaron de 2 conexiones: esta carga no los pone a prueba. Flota se prueba con la carga de despacho.
  - **Pruebas que ocupan el pool:** las de pedidos, inventario y pagos leen ahora su tamaño, así que lo agotan con cualquier valor. Sus límites de tiempo no cambian.
  - **Apicurio:** de 320 a 384 MiB pedidos y de 384 a 512 de límite. Con la carga de lecturas de BM-62 llegó a 372 MiB, sin reinicios; con el límite anterior, el pico fue de 375 de 384. Con una carga mucho mayor, 7.500 solicitudes por segundo que también registran, llegó a 484 sin agotarse, y 8 de 1,35 millones no respondieron en 60 s.
  - **Arranques, con solo la CPU que pide cada servicio en el clúster.** Nueve de cada uno, tres con la base vacía; ninguno falló y todos tienen su registro.

    | Servicio | Peor arranque | Plazo |
    |---|---|---|
    | Strapi, base vacía | 97 s | 300 s |
    | Strapi, base ya creada | 39 s | 300 s |
    | `order-command-service` | 105 s | De 180 a 300 s: pasaba de la mitad |
    | Los otros cuatro de Java | 80 s | 180 s |

    `catalog-cms` no volvió a fallar, así que sigue sin conocerse la causa de sus dos fallos en este equipo.
  - **Segunda instancia sin conexión al arrancar (3 de 65 en BM-63):** el mecanismo probable es la segunda conexión que pide el arranque, que debe abrirse en 1 s (`connection-timeout`); la primera no tiene ese límite. Reproducido con una base que tarda 1,2 s en aceptar. No pasó en los 45 arranques de Java. En el clúster, Kubernetes reinicia el pod. No se añadieron reintentos.
  - **Costo:** PROD pasa de USD 0.34 a 0.48 por hora ([Sección 4](#4-registro-de-consumo-presupuestario-aws-academy-learner-lab)).

    | Solo calculado o medido en local | Quién lo confirma |
    |---|---|
    | `max_connections` de la RDS, memoria de QA, actualización `MINIMAL`, memoria de Apicurio y arranques | BM-65 |
    | 6 nodos, dos réplicas, drenado, conexiones con el HPA y costo por hora | Ciclo de PROD de H4 |
- 2027-01-01: **Las rutas REST de pedidos y tiendas tienen un plazo total** (`fix/BM-66-rest-deadlines`, BM-66). Sin AWS. No se marca ningún REQ.
  - **Con la base congelada, las lecturas responden antes de 10 s y los cambios antes de 15 s, vistos desde la web.** Antes, leer un pedido no respondía nunca. Casi todo es configuración: conexión, consulta, transacción y socket. `RequestDeadline` solo está en cancelar, listar usuarios y asignar un usuario.

    | Ruta | Suma de sus esperas | Con los 1,8 s de Kong | Límite |
    |---|---|---|---|
    | Aceptar, rechazar, marcar listo | 11,5 s | 13,3 s | 15 s |
    | Cancelar | 12,5 s | 14,3 s | 15 s |
    | Leer un pedido, listar pedidos | 6,5 s | 8,3 s | 10 s |
    | Leer una tienda | 6,5 s | 8,3 s | 10 s |
    | Registrar, suspender, reactivar, cambiar plan | 9,5 s | 11,3 s | 15 s |
    | Listar usuarios | 7,5 s | 9,3 s | 10 s |
    | Asignar un usuario | 12,5 s | 14,3 s | 15 s |

  - **Una espera que nadie contaba:** al vencer una consulta, el driver pide cancelarla y espera esa respuesta hasta 10 s. Ahora espera 1 s (`cancelSignalTimeout`). Inventario y pagos conservan los 10 s, pero su `RequestDeadline` limita la respuesta.
  - **Medido** con `RequestTimeLimitsIT`, el peor tiempo de cada caso. Después: dos ejecuciones, una normal y otra en frío (cada prueba sola, en un proceso nuevo, con 4 procesadores compartidos con 8 procesos de carga). En frío se usaron tres grupos de procesadores a la vez, uno por prueba. El límite es el de la web menos los 1,8 s de Kong. "Nunca" es que no respondió en 25 s.

    | Prueba | Antes | Después | Límite | Margen |
    |---|---|---|---|---|
    | Pedidos: conexiones ocupadas | 503, 1,01 s | 1,21 s | 13,2 s | 11,99 s |
    | Pedidos: tabla bloqueada | 503, 2,02 s | 2,31 s | 13,2 s | 10,89 s |
    | Pedidos: fila bloqueada | 503, 1,12 s | 2,07 s | 13,2 s | 11,13 s |
    | Pedidos: base congelada | 503, 10,01 s | 7,01 s | 13,2 s | 6,19 s |
    | Pedidos: se congela mientras esperan | **500**, 11,03 s | 7,28 s | 13,2 s | 5,92 s |
    | Pedidos: `COMMIT` sin respuesta | 503, 10,02 s | 7,04 s | 13,2 s | 6,16 s |
    | Pedidos: cancelar con cada paso lento | **14,95 s** | 12,23 s | 13,2 s | 0,97 s |
    | Lecturas: conexiones ocupadas | **500**, 5,03 s | 2,03 s | 8,2 s | 6,17 s |
    | Lecturas: tabla bloqueada | **Nunca** | 2,05 s | 8,2 s | 6,15 s |
    | Lecturas: base congelada | **Nunca** | 4,02 s | 8,2 s | 4,18 s |
    | Lecturas: se congela mientras esperan | **Nunca** | 4,13 s | 8,2 s | 4,07 s |
    | Tiendas, leer: conexiones ocupadas | **500**, 5,02 s | 2,04 s | 8,2 s | 6,16 s |
    | Tiendas, leer: tabla bloqueada | **Nunca** | 4,09 s | 8,2 s | 4,11 s |
    | Tiendas, leer: base congelada | **Nunca** | 4,02 s | 8,2 s | 4,18 s |
    | Tiendas, listar usuarios: Cognito lento | **Nunca** | 5,05 s | 8,2 s | 3,15 s |
    | Tiendas, cambiar: conexiones ocupadas | **500**, 5,02 s | 2,27 s | 13,2 s | 10,93 s |
    | Tiendas, cambiar: tabla bloqueada | **500**, 15,02 s | 4,08 s | 13,2 s | 9,12 s |
    | Tiendas, cambiar: fila bloqueada | **500**, 15,02 s | 2,05 s | 13,2 s | 11,15 s |
    | Tiendas, cambiar: base congelada | **Nunca** | 4,01 s | 13,2 s | 9,19 s |
    | Tiendas, cambiar: se congela mientras espera | **Nunca** | 4,03 s | 13,2 s | 9,17 s |
    | Tiendas, cambiar: `COMMIT` sin respuesta | **Nunca** | 4,05 s | 13,2 s | 9,15 s |
    | Tiendas, asignar: Cognito lento | Sin medir | 5,05 s | 13,2 s | 8,15 s |

    Sin la carga, las mismas pruebas dan como mucho 11,96 s al cancelar y 7,02 s en los demás cambios. Crear un pedido no cambia: 12,54 s en su peor caso.
  - **Cada servicio se recupera solo,** en el mismo proceso: menos de 1 s en pedidos y de 0,25 s en lecturas y tiendas, también con la carga. Por Kong en Compose, con PostgreSQL congelado y las 12 rutas a la vez, todas dieron 503 en 7,03 s como mucho, y los tres servicios volvieron en menos de 0,1 s sin reiniciarse.
  - **Un 503 ya no significa "no cambió nada".** En pedidos, `code: DISPATCH_UNAVAILABLE` dice que no cambió; sin `code`, nadie lo sabe.

    | 503 | Qué muestra la web |
    |---|---|
    | Con `DISPATCH_UNAVAILABLE` | Tienda: "El pedido no cambió". Cliente: "No pudimos cancelar tu pedido y sigue activo". Deja repetir tras `Retry-After` |
    | Sin `code`, y el cambio se guardó | Espera, lee el pedido y muestra lo guardado, sin error |
    | Sin `code`, y el pedido sigue igual | "No tuvimos confirmación y el pedido sigue igual". Al cancelar: "sigue activo. Vuelve a cancelarlo para completar la cancelación" |
    | Sin `code`, y no se puede leer | No deja repetir: el siguiente clic solo lee |

    Nunca repite sola. Cancelar otra vez un pedido en READY cuyo viaje ya se detuvo termina la cancelación: probado. En la web no hay pantallas de administración.
  - **Repetir algo que sí se guardó** da 409 (aceptar, rechazar, listo, cancelar, suspender, reactivar, registrar) o el mismo resultado (plan, usuario).
  - **Lo que los plazos no cortan,** con prueba: Flyway con dos instancias a la vez, el relay con Kafka parado o la tabla bloqueada más que el socket, la limpieza y los consumidores. La transacción de la proyección baja de 10 a 2 s para vencer antes que el socket (4 s): la conexión se conserva y el evento se repite. El relay es la excepción (40 s contra 7 o 4): solo lo bloquearía un `ALTER TABLE`, y si el socket se corta, el siguiente ciclo publica.
  - **`DatabaseFailures` pasa a `libs/java/database`,** para los cinco servicios. Cambia un caso: si se corta la conexión, JPA devuelve el error del *rollback* y no el primero. Ahora también es pasajero, y da 503 en lugar de 500.
  - **Asunto de seguridad pendiente, fuera de esta PR: un usuario puede quedar en dos grupos de Cognito.**
    - Caso exacto: se asigna un correo como `TENANT_OWNER`, Cognito termina y el `COMMIT` falla. No queda la fila. Se repite la solicitud con el mismo correo y `TENANT_STAFF`.
    - Resultado: la fila dice `TENANT_STAFF`, pero el usuario está en los dos grupos y su token suma los permisos de ambos. Como dueño podría asignar y listar usuarios de su tienda, ajustar unidades de stock y cancelar pedidos.
    - Al revés pasa lo mismo, sin permisos de más. Repetir la misma solicitud, sin cambiar el grupo, lo completa bien.
    - Mientras no se corrija: revisar los grupos en Cognito tras un 503 al asignar.
  - **Dos pruebas en frío fallaron al arrancar la segunda aplicación, y pasaron al repetirlas.** En `order-query-service` y `auth-tenant-service`, la segunda conexión no llegó en sus 2 s (antes eran 5). Al repetir, el registro de la JVM muestra paradas enteras de hasta 4,9 s: con la carga artificial de Windows, un hilo no recibe procesador y los demás lo esperan. En las fallidas se deduce, porque no llevaban ese registro. Probablemente explica también las 3 de 65 de BM-63.
    - **No pasa con la CPU que piden en el clúster:** seis arranques, tres de cada servicio, entre 63 y 73 s y sin avisos del pool. El plazo es de 180 s. Si pasara, Kubernetes reinicia el pod.
  - **Reloj:** sin ajustes de hora en Windows durante estas mediciones. La revisión queda en [testing-strategy](testing-strategy.md#el-reloj-del-equipo). **En BM-65 se aplica a toda medición con k6 o con scripts:** una ejecución con un salto dentro de la carga no vale para los tiempos.
  - **Sin explicar:** la pausa de 1,6 s de la ejecución 6 de BM-64.
  - **Sin probar hasta BM-65:** estos plazos contra la RDS y el Cognito reales.
- 2027-01-02: **Scripts que faltaban para el ciclo de QA** (`test/BM-67-qa-cycle-tools`, BM-67). Sin AWS y sin cambios en los servicios. No se marca ningún REQ.
  - **`purchase-recovery.sh` (nuevo):** reinicia `inventory-service` o la base mientras hay clientes comprando, y compara pedidos, stock y dinero con una foto tomada justo antes de cada caída. Solo reinicia la RDS de este clúster. Límites y resultados en [testing-strategy](testing-strategy.md#15-caídas-durante-la-compra-adr-017-bm-67).
  - **`catalog-freshness.sh` (nuevo):** la medida de la caché del catálogo, también en AWS, sin poner variables a mano.
  - **`zap-scan.sh`:** escanea aparte la consulta de stock del cliente, con su token y una tienda real. Con las siete APIs son ocho escaneos.
  - **`tracking-latency.sh` y `assignment-burst.sh`:** reponen el stock antes de empezar. Sin eso, las 1.000 unidades iniciales no alcanzaban para repetirlos.
  - **Orden del ciclo:** inventario va antes de `pod-recovery.sh` y del HPA, y la base, cuando el HPA ya volvió a su mínimo. El HPA de QA se mide a 30 escrituras/s; las 60 son de PROD ([ADR-017](adr/ADR-017-flujo-de-compra.md)).
  - **La comprobación de consistencia detecta** un pedido perdido, un pedido cobrado dos veces y un stock que no se devuelve: en una copia de los datos en cada ejecución, y una vez con los errores hechos en la base de kind.
  - **Dos defectos que encontró el ensayo, corregidos:** Git Bash convertía la ruta que `zap-scan.sh` pasa a ZAP en una de Windows, y una señal al script no paraba la prueba hasta que terminaba. Ahora se interrumpe en 1 s, sin dejar pods ni port-forwards, y en kind deja la base en marcha.
  - **Sin probar hasta BM-65:** la comprobación y el reinicio de la RDS reales, las rutas de `auth-tenant-service` por Kong y `zap-scan.sh` completo, que necesita Cognito.
- 2027-01-02: **Arreglos de los scripts que fallaron en el ciclo de QA** (`fix/BM-68-qa-cycle-scripts`, BM-68). Ningún servicio ni límite cambia. No se marca ningún REQ.
  - **`purchase-recovery.sh` pedía el puerto 8080 de `auth-tenant-service`,** que es el del contenedor; el Service publica el 80. Solo se usa así en AWS, por eso el ensayo en kind no lo detectó. Se corrigió en local durante el ciclo.
  - **Prueba nueva, `ports.test.mjs`:** compara los puertos que piden los scripts con los que publican los Services. Falla con el 8080. El puerto de Kong está escrito en la prueba, porque su chart es externo.
  - **`up.sh` vuelve a leer los nodos cada 10 s** y termina cuando los que pide el perfil están `Ready` y con su instancia en marcha. Antes, `kubectl wait --all` agotó 10 minutos y nombró un nodo que AWS ya había reemplazado. El plazo total sigue en 20 minutos.
  - **Si se pierde un nodo,** lo avisa y guarda lo que AWS sabe de él en `~/.bm-academy/nodes`, sin la cuenta ni el usuario. Cada lectura tiene 10 s como máximo, y si falla solo se anota.
  - **Quién paró los tres nodos a las 03:55:** el rol `vocareum`, que es del laboratorio, con `StopInstances`, según CloudTrail. No fueron los scripts ni AutoScaling. El porqué no está demostrado.
  - **Hipótesis principal: el cierre del laboratorio anterior siguió en segundo plano.** Las horas encajan: End Lab entre las 03:37 y las 03:41, Start Lab a las 03:41 y la parada a las 03:55, unos 14 minutos después.
    - A favor: es un rol del laboratorio, quitó la protección contra parada y paró las instancias una por una; fueron las únicas paradas desde el 2026-12-24, y no volvió a parar las sustitutas hasta las 04:12, cuando se consultó.
    - En contra, o sin explicar: las instancias no existían al pulsar End Lab, así que el cierre tendría que haberlas buscado después. Una rutina del arranque nuevo daría los mismos datos. No hay otro reinicio rápido con el que comparar.
  - **Sin probar en AWS** hasta el próximo ciclo. Si el laboratorio para los nodos después de esta espera, `up.sh` no lo detecta aquí.
- 2027-01-02: **Ciclo de QA del Sprint 4** (`docs/BM-65-qa-cycle-h4`, BM-65), con `c058177`. 2.70 h y USD 0.73, sin recursos huérfanos. Resultados en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02).
  - **Checkpoints de QA que se marcan:** REQ-06 (caché del catálogo) y REQ-11 (aislamiento de los esquemas, comprobado por permisos). Ninguno de PROD y ningún requerimiento completo.
  - **REQ-12 no se marca:** Terraform no encontró cambios, pero solo en la pila efímera. Falta un `terraform plan` de la persistente, donde está DynamoDB. Queda como paso del ciclo.
  - **Tres fallos:** el primer `up.sh`, porque el laboratorio paró los nodos; la primera ráfaga de HU-01, con 1,275 s; y `purchase-recovery.sh`, que pedía un puerto equivocado.
  - **HU-01 no se compara directamente con BM-50 y BM-51:** desde BM-58 la ráfaga usa un solo punto de recogida en lugar de uno por pedido. Ni la prueba ni el límite cambian. La comparación en local con 1 y con 30 puntos queda propuesta, antes de PROD.
  - **Confirma lo que BM-64 solo había calculado para QA:** memoria, conexiones, `MINIMAL`, Apicurio y arranques. El límite del 80 % de memoria es de todo el clúster, no de cada nodo.
  - **Entre End Lab y Start Lab se esperan al menos 30 minutos.** Es un margen prudente, no medido.
  - **Pendiente antes de PROD:** [lista en `sprint-4.md`](planning/sprint-4.md#pendiente-antes-del-ciclo-de-prod-de-h4).
- 2027-01-02: **Dos pruebas E2E que pagan un pedido cancelado aceptan todos los finales de ADR-017** (`fix/BM-69-e2e-cancelled-payment`, BM-69). Sin AWS. Ningún servicio ni plazo cambia. No se marca ningún REQ.
  - **El fallo:** el E2E de `qa` en `84ab02f` (PR #71, solo documentación). La prueba (ac) esperaba 404 `PAYMENT_NOT_FOUND` y recibió 200 `REFUND_IN_PROGRESS`.
  - **La causa es de la prueba, no del servicio.** Suponía que un 409 al pagar un pedido cancelado significa que no hubo cobro. En ese run, `payment-service` recibió la creación y la cancelación con 10 ms de diferencia, y el cobro cayó en medio. Es un caso de [ADR-017](adr/ADR-017-flujo-de-compra.md): 409 y reembolso, que terminó unos 0,6 s después. La comprobación final (aj) pasó.
  - **(ac) ahora:** con 409 `ORDER_NOT_PAYABLE` y sin intento, 404 `PAYMENT_NOT_FOUND`. En los demás casos, el pago tiene que terminar en `PAYMENT_REFUNDED`.
  - **(ai) tenía otra suposición:** que `payment-service` ya conoce el vencimiento cuando lo muestra `order-query-service`. No se ha visto fallar. Ahora acepta también 201 y 202, si el dinero vuelve. Las unidades no cambian en esos finales: un cobro de un pedido cerrado no toca el stock.
  - **Demostrado en (ac), forzando cada caso con los servicios reales:** pasa con 409 sin intento, con 201 y reembolso, y con 409 y reembolso. Con este último, la prueba anterior falla igual que en el CI. También falla si el pago se queda en `PAYMENT_APPROVED` o en `REFUND_IN_PROGRESS`.
  - **Los finales nuevos de (ai) no se forzaron.** En la ejecución completa salió el de siempre: 409 sin intento.
  - **E2E completo en Compose:** 37 casos, 220 pruebas de la web (5 omitidas en escritorio) y la fase de vencimiento, con pedidos, stock y dinero de acuerdo.
  - **El tercer caso ya estaba cubierto de forma controlada** en `PaymentRacesIT`, así que no se añaden pruebas de integración.
- 2027-01-02: **La asignación de HU-01 es más rápida y no ofrece pedidos a quien ya tiene un viaje** (`fix/BM-70-dispatch-latency`, BM-70). Sin AWS. El límite de 1 s y la prueba del ciclo no cambian. No se marca ningún REQ. Medidas, decisión y riesgos en [ADR-004](adr/ADR-004-go-fleet-dispatch-tracking.md#asignación-más-rápida-bm-70).
  - **La causa completa de BM-65 no está demostrada.** En kind, un solo punto de recogida frente a 30 no fue concluyente (entre 1,21 y 1,33 veces), y el pool de 3 conexiones quedó descartado. Falta confirmar la mejora en AWS.
  - **Mosquitto:** `set_tcp_nodelay true`. Algunas confirmaciones tardaban unos 40 ms; ahora, ninguna pasa de 20 ms.
  - **Motor:** lee a todos los candidatos en una ida a Redis y bloquea al primero libre en un solo paso. Desaparece `DISPATCH_WORKERS`.
  - **Una carrera corregida:** el motor podía ofrecer un pedido a quien acababa de aceptar otro. La base nunca permitió dos viajes. La prueba que la fuerza falla con el código de `qa` y pasa con el nuevo.
  - **`MarkAssigned`** dura como mucho 1 s, y el bloqueo, 2 s más que la oferta. Si el viaje termina mientras tanto, el repartidor queda libre.
  - **Medido con reglas fijadas antes:** 24 ejecuciones válidas. Con 1 ms añadido a cada ida a Redis y a PostgreSQL, la media baja de 665 a 339 ms. Sin retraso, de 119 a 74 ms.
  - **`assignment-burst.sh --target kind`, dos veces:** p99 de 0,277 y 0,155 s con 30 pedidos; los 300 tuvieron repartidor y ninguno tuvo dos viajes a la vez.
  - **E2E completo en Compose:** 37 casos, 220 pruebas de la web (5 omitidas en escritorio) y la fase de vencimiento.

---

## 2. Entornos (QA y PROD en AWS Academy)

Ambos entornos son **efímeros** (`apply → validar → grabar evidencia → destroy`) y comparten la misma cuenta del Learner Lab. Nunca están encendidos a la vez.

| Dimensión | QA | PROD |
|---|---|---|
| Propósito | Integración y validación de cada hito | Ensayos generales y presentación final |
| Rama Git que se despliega | `qa` (recibe PRs de `feat/*`, `infra/*`, …) | `main` (recibe PRs desde `qa`, con aprobación) (ver Flujo temporal de releases en CLAUDE.md mientras esté vigente) |
| Comando | `scripts/academy/up.sh --profile integration` | `scripts/academy/up.sh --profile full` |
| Nodos EKS (Managed Node Group, LabRole) | 3 × t3.medium fijos (BM-35) | 6 × t3.medium (min 6 / max 7, Cluster Autoscaler; BM-64) |
| Red | 1 VPC, 2 AZ, nodos en subredes públicas, sin NAT | 1 VPC, 2 AZ, nodos en subredes privadas, 1 NAT Gateway |
| Exposición | Sin balanceador; acceso por `kubectl port-forward` | NLB público delante de Kong (ELB + autoescalado) |
| Servicios desplegados | Subconjunto del hito + sus dependencias | Los 13 servicios + plataforma completa |
| Autoescalado | HPA de 1 a 2 réplicas con `hpa-load.sh` (BM-50) | HPA de 2 a 3 réplicas bajo k6 + Cluster Autoscaler 6→7 (probado 3→4 en BM-51) |
| Datos | 1 RDS db.t4g.micro (11 esquemas), DynamoDB, Redis in-cluster; datos sintéticos | Igual que QA, con datos semilla de demostración |
| Pruebas de carga | k6 smoke; `prod-load.sh` al 20 % para validar el script | k6 `prod-load.js` (≈ 50 RPS) contra el NLB |
| Observabilidad | Prometheus (retención 6 h) + Grafana | Prometheus + Grafana + Sentry + Site24x7 contra el NLB |
| Alta disponibilidad | 1 réplica por servicio, sin PDB | 2 réplicas por servicio y 2 de Kong, PDB y reparto entre zonas (`profile-full.yaml`, `kong-full.yaml`) |
| Seguridad (DAST) | OWASP ZAP API scan por `port-forward` | OWASP ZAP API scan contra el NLB |
| Costo estimado | ≈ USD 0.27/h (3 nodos) | ≈ USD 0.48/h con 6 nodos; ≈ USD 0.52/h mientras exista el 7.º |

---

## 3. Matriz Granular de Requerimientos y Checkpoints (REQ-01 a REQ-25)

Cada requerimiento lista dos checkpoints: **QA** y **PROD**, ambos medidos en AWS Academy según la Sección 2.

### H0 — Fundación

> Entregable verificable: monorepo Nx, convenciones, CI base, ADR-001…ADR-013. Se demuestra en local (no requiere nube).
> **Cerrado sin video propio (2026-12-01):** REQ-01 y REQ-07 se evidencian en `EV-H1-01`; REQ-10 y REQ-21 en `EV-H2-01`.

- [ ] **[REQ-01] Mono Repo:** Workspace Nx raíz (`nx.json`, `apps/`, `libs/`) con plugins `@nx-go/nx-go`, `@nx/node`, `@nxlv/python`, `@jnxplus/nx-maven`, tags por dominio, `@nx/enforce-module-boundaries` y caché remoto. | Branch: `feat/nx-workspace` · `build/nx-cloud-module-boundaries` | Evidencia: `EV-H1-01` | **Estado: en curso** — hecho todo salvo la evidencia `EV-H1-01` (CI y publicación a ECR con proyectos reales): scaffold Nx 24.0.6 con plugins, convenciones de tags (`scope:*`, `type:*`, `lang:*`, ADR-001), `@nx/enforce-module-boundaries` en `error` con las `depConstraints` del §9.1 (`eslint.config.mjs`) y caché remoto en Nx Cloud (`nxCloudId` en `nx.json`, tokens de CI como secretos de GitHub). El checkpoint QA (`nx graph` sin ciclos) se valida cuando existan proyectos; hoy el grafo está vacío.
  - [ ] QA: `nx graph` sin ciclos; en cada PR hacia `qa`, `nx affected:build` ejecuta solo los proyectos impactados.
  - [ ] PROD: `main` compila de forma hermética; hit-rate de caché remoto ≥ 70%.
- [ ] **[REQ-07] DevOps & CI/CD:** GitHub Actions + Nx Cloud con `nx affected -t lint test build`, flujo `feat/* → qa → main` y publicación a ECR (`.github/workflows/ci.yml`, `academy-publish.yml`). | Branch: `ci/github-actions-nx-affected` | Evidencia: `EV-H1-01` | **Estado: en curso** — workflow de CI creado (`.github/workflows/ci.yml`, checks `affected` y `commitlint`) y `academy-publish.yml` (`workflow_dispatch`, credenciales temporales del laboratorio como secretos, `nx affected` o lista de proyectos con `docker-push`, tag = SHA corto; BM-21, validado con actionlint). Faltan la primera publicación con proyectos reales, la protección de ramas y la evidencia `EV-H1-01`.
  - [ ] QA: PR hacia `qa` bloqueado si fallan lint, test o build afectados; las imágenes del commit de `qa` se publican en ECR con `workflow_dispatch` y credenciales temporales del laboratorio.
  - [ ] PROD: PR `qa → main` requiere 1 aprobación del profesor (protección de rama); despliegue manual con `up.sh --profile full`; imágenes con tag de release en ECR; pipeline < 12 min.
- [ ] **[REQ-10] Principios de Diseño:** SOLID, DRY, KISS, YAGNI, Encapsulación y GRASP según §5.3, verificados con reglas de arquitectura automatizadas (diseño definido; falta la verificación en CI). | Branch: `ci/architecture-rules` · `feat/BM-23-order-command-service` · `feat/BM-24-fleet-dispatch-engine` | Evidencia: `EV-H2-01` | **Estado: en curso** — hecho (BM-23): `ArchitectureTest` (ArchUnit 1.5.1) en `order-command-service`. Verifica que `domain` no depende de Spring, Jakarta, Hibernate, Kafka, Avro ni Confluent, que `ports` solo depende de `domain` y que `application` solo de `domain` y `ports`, sin Spring. Además, nada fuera de `adapters` usa adaptadores ni clases Avro, y no hay ciclos entre capas ni entre adaptadores. Corre como prueba unitaria en `nx affected` de cada PR. Hecho (BM-24): go-arch-lint v1.19.3 (`.go-arch-lint.yml`) en el target `lint` de `fleet-dispatch-engine`, también en cada PR: `domain` sin dependencias, `ports` solo `domain`, `app` solo `domain`, `ports` y `errgroup`, y ningún adaptador importa otro. deepScan (inyección de dependencias) está activo salvo en `app`, y `scripts/check-adapter-imports.mjs` impide que kafka y mqtt importen `app` (ADR-004). Faltan import-linter y la verificación en QA.
  - [ ] QA: ArchUnit (Java), go-arch-lint (Go), import-linter (Python) y `@nx/enforce-module-boundaries` (TS) corren en cada PR hacia `qa`.
  - [ ] PROD: `main` sin violaciones de reglas de arquitectura; ADRs revisados por sprint.
- [ ] **[REQ-21] Documentación:** OpenAPI 3.1 (springdoc / swag / tsoa), README por app, ADRs en `docs/adr/`, Conventional Commits, PRs descritos y `docs/evidence/EVIDENCE.md`. | Branch: `docs/adr-and-conventions` · `feat/BM-23-order-command-service` | Evidencia: `EV-H2-01` | **Estado: en curso** — hecho: ADR-001 a ADR-013 en `docs/adr/` (índice y plantilla), índice de evidencias `docs/evidence/EVIDENCE.md`, plantilla de PR y convenciones de idioma y de claves Jira en CLAUDE.md; BM-23: `apps/order-command-service/openapi.yaml` (OpenAPI 3.1 generado por springdoc 2.8.17, con un IT que falla si difiere de la spec generada) y README del servicio. BM-49: Spectral en el `lint` de los cuatro servicios con OpenAPI y Swagger UI en `/docs/api`. Comprobado en los ciclos de QA (BM-50) y PROD (BM-51).
  - [x] QA: commitlint + Husky en CI; Spectral lint de OpenAPI sin errores. — BM-50 (2026-12-28, `1ab073c`), sin video: checks `commitlint` y `Lint and build` en verde en el PR #49, con Spectral en el `lint` de los cuatro servicios. En QA, `/docs/api` cargó las 4 APIs.
  - [x] PROD: Swagger UI de los servicios publicado por Kong en PROD; `EVIDENCE.md` al día por release. — BM-51 (2026-12-28, `c871a47`), con su comprobación en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28): `/docs/api` carga las 4 APIs por el NLB. Antes, en BM-25 (2026-12-24, `7b6f2a5`), no se cumplía: Kong solo exponía `/api/v1/*` y el OpenAPI se consultó por `port-forward` ([`EV-H2-01`](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing)).

### H1 — Plataforma AWS

> Entregable verificable: pila persistente (`bootstrap.sh`: ECR, S3, DynamoDB, estado Terraform) y ciclo efímero `apply → destroy` de VPC, EKS (LabRole) y RDS.

- [ ] **[REQ-09] Contenedores:** Dockerfiles multi-stage por app (Go distroless, Java temurin-jre-alpine con capas Spring Boot, Node 22-alpine, Python 3.12-slim), BuildKit con caché e imágenes multi-arquitectura en Amazon ECR. | Branch: `infra/BM-17-persistent-stack` · `infra/BM-20-BM-21-platform-and-chart` · `infra/docker-ecr` | Evidencia: `EV-H1-01` | **Estado: en curso** — hecho: 14 repositorios ECR con escaneo on-push y retención de 5 imágenes (pila persistente, BM-17); flujo de publicación `academy-publish.yml` con buildx y QEMU para imágenes multi-arquitectura (BM-21). Faltan los Dockerfiles, el target `docker-push` de cada proyecto, Trivy, la primera publicación a ECR y la evidencia `EV-H1-01`.
  - [ ] QA: imagen Go < 25 MB, Java < 220 MB; Trivy sin CVE críticos.
  - [ ] PROD: escaneo ECR on-push activo; retención de 5 imágenes por repositorio; PROD solo despliega imágenes con tag de release.
- [ ] **[REQ-12] Servicios AWS Core:** EKS, RDS PostgreSQL, DynamoDB, Lambda y Athena aprovisionados por Terraform con LabRole; secretos como Kubernetes Secrets generados desde las salidas de Terraform. | Branch: `infra/BM-17-persistent-stack` · `infra/BM-18-BM-19-ephemeral-stack` · `infra/BM-27-BM-28-terraform-ci-lambda-athena` · `feat/BM-47-tracking-history` | Evidencia: `EV-H1-01`; salida de terminal de BM-28 (2026-12-09, ver log de arquitectura) | **Estado: en curso** — hecho: DynamoDB `bm-tracking-history` (PAY_PER_REQUEST, TTL, PITR) y bucket S3 de artefactos aplicados con LabRole (pila persistente, BM-17); EKS 1.37 (LabRole, soporte estándar), RDS PostgreSQL 16 `db.t4g.micro` con los 13 esquemas y un Kubernetes Secret de credenciales por servicio, creados por `up.sh` en el ciclo QA del 2026-12-01 (BM-18/BM-19). Sesión 2 (BM-22): EKS, RDS (13 esquemas) y S3 operativos en vivo con la plataforma completa, y el `pg_dump` del CronJob subido al bucket de artefactos con LabRole; evidencia [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing) grabada. BM-28 (2026-12-09): Lambda `bm-backup-manifest` (LabRole), base de datos y tabla de Glue y workgroup de Athena `bm-academy` aplicados en la pila persistente. Prueba en vivo: subir un objeto a `backups/` generó su manifiesto en `catalog/backups/` y la consulta de Athena devolvió la fila (`SUCCEEDED`, 116 bytes escaneados). La evidencia es la salida de terminal, resumida y sin el ID de cuenta (log de arquitectura); no hay video: la demostración en video de Lambda y Athena se hará en el ciclo de PROD (BM-25). BM-30 (2026-12-10): metadato `environment=qa` del CronJob y de `up.sh` validado en S3, en el catálogo y en Athena (validación documentada en el log; no aparece en el video). BM-47: primer servicio que usa la tabla DynamoDB; el acceso con LabRole desde el pod se comprobó en QA en BM-50. BM-65: la pila efímera, sin cambios en dos ejecuciones de `up.sh`. Falta el `terraform plan` sin drift de la pila persistente.
  - [ ] QA: `terraform plan` sin drift; EKS, RDS y DynamoDB operativos. — Parcial, BM-65 (2027-01-02, `c058177`), con su detalle en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): Terraform no encontró cambios en la pila efímera (EKS y RDS) a las 04:12 ni a las 06:02, y el recorrido de tracking se guardó en DynamoDB. **No se marca:** falta un `terraform plan` sin cambios de la pila persistente, que tiene la tabla de DynamoDB. Queda como paso del próximo ciclo ([paso 12](testing-strategy.md#orden-en-un-ciclo)).
  - [x] PROD: además, Lambda (miniaturas/exportación) y una consulta Athena sobre datos en S3 operativas. — BM-25 (2026-12-24, `7b6f2a5`), excepción de BM-25: validado en PROD sin video; lo principal está en EV-H2-01 y EV-H2-04: Job de `pg-backup` → manifiesto de la Lambda → Athena `SUCCEEDED` (655 bytes, 688 ms), una fila con `environment = prod`.
- [ ] **[REQ-13] IaC:** Terraform modular con pila persistente (`academy-persistent`) y pila efímera (`academy-ephemeral`), backend S3 con `use_lockfile`; scripts `bootstrap.sh`, `up.sh`, `down.sh` y `cost-meter.sh`. | Branch: `infra/BM-17-persistent-stack` · `infra/BM-18-BM-19-ephemeral-stack` · `infra/BM-27-BM-28-terraform-ci-lambda-athena` | Evidencia: `EV-H1-01` | **Estado: en curso** — hecho: pila `academy-persistent` aplicada, backend S3 con `use_lockfile` y `bootstrap.sh` (BM-17); pila `academy-ephemeral` (VPC, EKS, RDS, sin recursos IAM ni `aws_s3_bucket`) y scripts `up.sh` (`--profile`, `--infra-only`), `down.sh` y `cost-meter.sh` (BM-18/BM-19). Ciclo QA del 2026-12-01: `up.sh --profile integration --infra-only` ≈ 20 min, `down.sh` 6 min 51 s sin recursos huérfanos. Sesión 2 (BM-22), ciclo con plataforma: `terraform apply` 21 min 13 s + esquemas 1 min 16 s + plataforma, ciclo total 1 h 27 min (con 3 correcciones de la plataforma y la grabación); `down.sh` 9 min 16 s sin recursos huérfanos (EKS, EC2, RDS, NAT, EIP, EBS, VPC, LB, ENI); evidencia [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing) grabada. BM-27 (2026-12-09): job `terraform` en CI con `fmt -check`, `init -backend=false` + `validate` de las dos pilas, tflint (ruleset AWS) y checkov sin `soft_fail`. Las excepciones de AWS Academy se suprimen una por una con su motivo; checkov no escanea el módulo VPC de terceros. BM-30 (2026-12-10): `up.sh --profile integration` de corrido con plataforma y 2 servicios en **32 min 56 s** (`terraform apply` 25 min 14 s) y `down.sh` en 9 min 25 s sin recursos huérfanos; el checkpoint QA se cumple, pero el video `EV-H2-02` no muestra `up.sh` ni `down.sh`, así que no se marca. Checkpoint PROD cumplido en BM-25 y el de QA en BM-50, con la salida de los scripts.
  - [x] QA: `terraform validate`, `tflint` y `checkov` en CI; `up.sh --profile integration` en < 45 min; `down.sh` sin recursos huérfanos. — BM-50 (2026-12-28, `1ab073c`), sin video, con la salida de los scripts en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h3-bm-50-2026-12-28): `up.sh` en 27 min 30 s, `down.sh` en 9 min 9 s sin recursos huérfanos y el check `terraform` del CI en verde. Después, BM-65 (2027-01-02, `c058177`), en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): el primer `up.sh` falló a los 27 min 36 s, porque el laboratorio paró los nodos; el segundo terminó en 12 min 42 s con la infraestructura ya creada, y `down.sh`, en 8 min 57 s sin recursos huérfanos.
  - [x] PROD: `up.sh --profile full` aplica la red privada con NAT y el NLB; `down.sh` sin recursos huérfanos (EKS, NLB, EBS, NAT, ENI). — BM-25 (2026-12-24, `7b6f2a5`), excepción de BM-25: validado en PROD sin video; lo principal está en EV-H2-01 y EV-H2-04: `up.sh --profile full` en 25 min 53 s y `down.sh` en 13 min 2 s sin recursos huérfanos, verificado con consultas directas a AWS.
- [ ] **[REQ-18] Alta Disponibilidad:** VPC con subredes en 2 AZ (mínimo de EKS), nodos repartidos entre zonas, réplicas y PodDisruptionBudget en servicios críticos, readiness probes. | Branch: `infra/BM-18-BM-19-ephemeral-stack` · `infra/eks-high-availability` | Evidencia: `EV-H1-01`, `EV-H5-01` | **Estado: en curso** — hecho: VPC con subredes públicas y privadas en 2 AZ; en el ciclo QA del 2026-12-01, los 2 nodos quedaron `Ready` en `us-east-1a` y `us-east-1b`. El chart `bm-service` (BM-21) ofrece PDB opcional, probes configurables y reparto de réplicas entre zonas (`topologySpreadConstraints`). Sesión 2 (BM-22, [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing)): 2 nodos `Ready` en `us-east-1a` y `us-east-1b` con la plataforma repartida entre ambos y 26 pods en `Running`. Réplicas, PDB y reparto entre zonas activados en BM-35 y probados en PROD en BM-25. La recuperación de pods se probó en QA (BM-50) y en PROD (BM-51), también con Tracking. `inventory-service` se probó en QA en BM-65. Falta, en PROD, Payment.
  - [x] QA: subredes y nodos en 2 AZ; los pods se recuperan solos al eliminarlos. — BM-50 (2026-12-28, `1ab073c`), sin video, con el reporte de `pod-recovery.sh` en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h3-bm-50-2026-12-28): 1 nodo en `us-east-1a` y 2 en `us-east-1b`; los 4 pods borrados volvieron en 13,4 a 22,4 s y los rollouts dieron 0 errores en 4.057 solicitudes. Repetido en BM-65 (2027-01-02, `c058177`), en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): 2 nodos en `us-east-1a` y 1 en `us-east-1b`; los pods borrados volvieron en 12,2 a 27,2 s, `inventory-service` en 18,3 s, y los rollouts dieron 0 errores en 4.272 solicitudes.
  - [ ] PROD: Order, Payment, Fleet, Tracking y Kong con ≥ 2 réplicas + PDB; borrar un pod o drenar un nodo durante k6 no produce errores 5xx sostenidos. — BM-35: `profile-full.yaml` (2 réplicas, HPA 2–3, PDB `minAvailable: 1`, reparto entre zonas con `DoNotSchedule`) y `kong-full.yaml` (2 réplicas, una por AZ, PDB) listos y validados con `helm template` y kubeconform; BM-25 (2026-12-24, `7b6f2a5`), parcial: Order, Fleet, Auth y Kong con 2 réplicas, una por zona, y PDB; drenar un nodo bajo carga dio 1 error en 9.007 solicitudes. BM-51 (2026-12-28, `c871a47`), parcial, con su reporte en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28): Order, Fleet, Tracking y Kong con 2 réplicas y PDB; 0 errores en 10.571 solicitudes al borrar y renovar pods, 1 en 2.561 al borrar uno de Kong y 6 en 9.001 (0,067 %) al drenar un nodo con Kong y Fleet. Falta Payment, que llega en H4.
- [ ] **[REQ-22] Orquestación:** Amazon EKS con Managed Node Group (LabRole) y autoescalado de pods con HPA + metrics-server. | Branch: `infra/BM-18-BM-19-ephemeral-stack` · `infra/eks-node-group-hpa` · `docs/BM-30-qa-cycle-h2` | Evidencia: `EV-H1-01`, `EV-H2-02`, `EV-H2-04` (parcial), `EV-H5-01` | **Estado: en curso** — hecho: EKS con Managed Node Group t3.medium (LabRole, launch template con IMDSv2 y hop limit 2, AL2023), add-ons vpc-cni (prefix delegation + network policy), kube-proxy, coredns y ebs-csi; validado en QA el 2026-12-01 (2 nodos `Ready`). BM-20: `maxPods: 110` por nodo mediante un `NodeConfig` de nodeadm en el launch template (prefix delegation) y metrics-server 0.9.0 en `deploy-platform.sh`; BM-21: HPA opcional en el chart `bm-service`. Validado en vivo (BM-22, [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing)): `allocatable.pods` = 110 en cada nodo y `kubectl top nodes/pods` con metrics-server 0.9.0. BM-30 ([`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing)): HPA de 1 a 3 réplicas de `order-command-service` y `fleet-dispatch-engine` en QA con métricas de CPU (13 % y 5 % sobre el 60 %); checkpoint QA cumplido. El checkpoint de PROD se reescribió en BM-35, porque REQ-18 exige ≥ 2 réplicas con PDB en PROD, y se cumplió en BM-51. BM-35: `behavior.scaleUp` del HPA (ningún Java escala sin carga) y Cluster Autoscaler 1.37.0 verificado con `LabRole` en QA (3 → 4 en 54 s y 4 → 3 en 168 s). BM-50 (QA, 2026-12-28): `hpa-load.sh` llevó `order-command-service` de 1 a 2 réplicas con 30 escrituras/s, lista a los 220 s y sin errores. BM-65 (QA, 2027-01-02): con 30 escrituras/s y pagos por evento, la segunda réplica estuvo lista a los 218 s y llegó a tres, con 0 errores en 4.919 solicitudes.
  - [x] QA: metrics-server y HPA desplegados; `kubectl get hpa` reporta métricas. — BM-30 (2026-12-10): HPA de `order-command-service` y `fleet-dispatch-engine` con métricas de CPU, [`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing).
  - [x] PROD: HPA escala `order-command-service` de 2 a 3 réplicas bajo la carga de k6; el node group escala de 3 a 4 nodos (Cluster Autoscaler). — BM-51 (2026-12-28, `c871a47`), con su reporte en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28): de 2 a 3 réplicas, lista a los 206 s, con 0 errores en 14.295 solicitudes; el Cluster Autoscaler agregó el 4.º nodo durante `pod-recovery.sh`, por un pod que no cabía. Antes, parcial (BM-25, 2026-12-24, `7b6f2a5`): el Cluster Autoscaler agregó el 4.º nodo durante el drenado (06:19:58, `us-east-1b`). Con 49 y 74 solicitudes/s, el HPA siguió en 2 réplicas ([`EV-H2-04`](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing)).

### H2 — Núcleo Transaccional

> Entregable verificable: Auth/Tenant, Order Command/Query y API Gateway. Catalog y Payment pasaron a H4. Pedido de punta a punta en local y en AWS Academy.

- [ ] **[REQ-02] Lenguajes & Frameworks:** Java 21 + Spring Boot 3.5 (Order, Payment, Inventory, Auth), Go 1.27 (Fleet, Tracking), Node 22 + TS (Catalog), Python 3.12 (Notification, Reporting, IA); interoperabilidad por contratos `.proto`/Avro. | Branch: `feat/BM-23-order-command-service` · `feat/BM-24-fleet-dispatch-engine` | Evidencia: `EV-H2-01`, `EV-H2-02` | **Estado: en curso** — hecho (BM-23): primer runtime en CI. `order-command-service` usa Java 21 + Spring Boot 3.5.16 (3.3 perdió el soporte OSS en junio de 2025) con Maven Wrapper 3.9.16; los contratos Avro van en `libs/contracts/avro/order`. CI con `actions/setup-java` (temurin, `.java-version`) y `nx affected -t lint test integration-test build`. Hecho (BM-24): segundo runtime, Go 1.27 en `fleet-dispatch-engine` (`go.work`, `@nx-go/nx-go`, `actions/setup-go` v7.1.0 y `-race` en CI con `--configuration=ci`). BM-30 ([`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing)): imágenes multi-arquitectura (amd64 + arm64) de los dos runtimes publicadas en ECR y ejecutándose en EKS en QA. BM-56: tercer runtime, Node 22 en `catalog-service`, desplegado en QA en BM-65. Faltan Python y el SBOM.
  - [ ] QA: compilación y tests de los cuatro runtimes en CI.
  - [ ] PROD: imágenes multi-arquitectura con SBOM de los cuatro runtimes ejecutándose en EKS.
- [ ] **[REQ-04] Microservicios (≥ 10):** 13 servicios independientes por Bounded Context ([ADR-016](adr/ADR-016-recorte-13-servicios.md)), cada uno con pipeline, imagen y Helm release propios (`infra/helm/bm-service`). | Branch: `feat/<nombre-microservicio>` (una rama por servicio) | Evidencia: `EV-H2-01`, `EV-H2-02` | **Estado: en curso** — hecho (BM-23): `order-command-service` con su proyecto Nx, Dockerfile, target `docker-push` y values de Helm propios (`infra/helm/values/academy/order-command-service.yaml`). BM-24: `fleet-dispatch-engine` con proyecto Nx, Dockerfile distroless, target `docker-push` y values propios. BM-30 ([`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing)): los dos servicios se despliegan en QA como releases de Helm separados. BM-33: `auth-tenant-service` (tercer servicio) con proyecto Nx, Dockerfile, target `docker-push` y values propios (`infra/helm/values/academy/auth-tenant-service.yaml`); su despliegue en QA queda para BM-35. BM-34: `order-query-service` (cuarto servicio) con proyecto Nx, Dockerfile, target `docker-push` y values propios (`infra/helm/values/academy/order-query-service.yaml`); despliegue en QA en BM-35. BM-35: los 4 servicios de H2 se despliegan en QA como releases de Helm separados (sesión 5). BM-65: en QA se despliegan 9 de los 13 servicios, contando Kong, cada uno con su release. Faltan los demás servicios y la prueba de apagar un servicio no crítico.
  - [ ] QA: los servicios del hito se despliegan por separado; apagar un servicio no crítico (p. ej. Reporting) no afecta Order ni Fleet.
  - [ ] PROD: 13 Helm releases independientes en `bm-apps`, cada uno con su versión.
  - Inventario de los 13 servicios (existen 9: del 1 al 9):
    - [ ] 1. `api-gateway` (Kong, config. declarativa) — `infra/kong-gateway`
    - [ ] 2. `auth-tenant-service` (Java 21) — `feat/auth-tenant-service`
    - [ ] 3. `order-command-service` (Java 21) — `feat/BM-23-order-command-service` (en curso)
    - [ ] 4. `order-query-service` (Java 21) — `feat/order-query-service`
    - [ ] 5. `payment-service` (Java 21) — `feat/BM-61-payment-service` (H4, Sprint 4)
    - [ ] 6. `inventory-service` (Java 21) — `feat/BM-60-inventory-service`, `feat/BM-62-stock-release` y `feat/BM-62-purchase-flow` (H4, Sprint 4)
    - [ ] 7. `catalog-service` (Node 22 / TS + Strapi) — BM-55 y BM-56 (H4, Sprint 4)
    - [ ] 8. `fleet-dispatch-engine` (Go 1.27) — `feat/BM-24-fleet-dispatch-engine` (en curso)
    - [ ] 9. `tracking-service` (Go 1.27) — `feat/BM-46-tracking-service`
    - [ ] 10. `notification-service` (Python 3.12) — `feat/notification-service` (H4, Sprint 5)
    - [ ] 11. `reporting-service` (Python 3.12) — `feat/reporting-service` (H4, Sprint 5)
    - [ ] 12. `ai-vision-service` (Python 3.12) — `feat/ai-vision-service` (H4, Sprint 5)
    - [ ] 13. `n8n-orchestrator` (n8n) — `feat/n8n-orchestrator` (H4, Sprint 5)
- [ ] **[REQ-05] Seguridad:** JWT RS256 emitidos por Amazon Cognito (`tenant_id` agregado por una Lambda Pre Token Generation) y validados en Kong OSS con la clave pública fija del pool (ADR-014), RBAC por claims (`cognito:groups`, `tenant_id`), rate limiting en Kong, CORS, NetworkPolicy que bloquea IMDS salvo pods `aws-access: "true"` (ADR-013), acceso a datos solo por `kubectl port-forward`. | Branch: `docs/BM-29-adr-014-identity` · `infra/BM-32-identity-cognito-kong` · `feat/BM-33-auth-tenant-service` | Evidencia: `EV-H2-03` | **Estado: en curso** — [ADR-014](adr/ADR-014-identidad-amazon-cognito.md) (Aceptada en BM-33). Hecho en BM-32: pool de Cognito con la Lambda `bm-pre-token-generation` (claims verificadas en vivo), Kong valida el access token y fija las cabeceras de identidad, RBAC por grupo en `order-command-service` (403), rate limiting de 100 solicitudes/s por IP con la IP real del cliente en PROD (`externalTrafficPolicy: Local`), CORS por servicio y NetworkPolicy de entrada a `bm-apps`. BM-33: RBAC de `auth-tenant-service` (`GLOBAL_ADMIN`, owner y staff de su tenant; 404 para otro tenant), su ruta `/api/v1/tenants` detrás de Kong y auditoría de las operaciones de `GLOBAL_ADMIN`. BM-50: OWASP ZAP repetido en QA sobre las 4 APIs. BM-65: ZAP en QA sobre las 7 APIs. Faltan los servicios del Sprint 5 detrás de Kong.
  - [x] QA: OWASP ZAP baseline sin hallazgos High; respuesta 429 al exceder el límite. — BM-50 (2026-12-28, `1ab073c`), ZAP sin video, con su reporte en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h3-bm-50-2026-12-28): 0 High y 0 Medium en las 4 APIs, y 11 respuestas 429 en la ráfaga de 150 del smoke. Repetido en BM-65 (2027-01-02, `c058177`), en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): 0 High y 0 Medium en los ocho escaneos de las 7 APIs, y 28 y 12 respuestas 429 en las dos ráfagas del smoke. Antes: 429 por Kong y NetworkPolicy de `bm-apps` en [`EV-H2-03`](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing) (BM-32). OWASP ZAP (BM-35, 2026-12-11): API scan de ZAP 2.17.1 (incluye las reglas pasivas del *baseline* y además el escaneo activo) sobre la OpenAPI de `order-command-service`, `order-query-service` y `auth-tenant-service` por Kong, autenticado como `demo-owner`: **0 High, 0 Medium**, 1 Low por API (10036, cabecera `Server` de Kong con versión) y 119 reglas en PASS por API; reporte escrito, sin video.
  - [x] PROD: el NLB público solo expone Kong; RDS, Redis y brokers sin acceso externo; Cloudflare WAF solo si se usa un dominio propio (plan gratuito, opcional). — BM-25 (2026-12-24, `7b6f2a5`), excepción de BM-25: validado en PROD sin video; lo principal está en EV-H2-01 y EV-H2-04: Kong es el único Service `LoadBalancer`, nodos sin IP pública y RDS con `PubliclyAccessible = false`; `zap-scan.sh --profile full` contra el NLB con 0 High y 0 Medium.
- [ ] **[REQ-11] Bases de Datos:** Database per Service: 1 RDS PostgreSQL 16 con 11 esquemas aislados, un rol por servicio (`infra/sql/bm-schemas.sql`), + DynamoDB `bm-tracking-history` + Redis. | Branch: `infra/rds-service-schemas` · `feat/BM-23-order-command-service` · `feat/BM-24-fleet-dispatch-engine` · `feat/BM-33-auth-tenant-service` · `feat/BM-34-order-query-service` · `feat/BM-47-tracking-history` | Evidencia: [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02) (QA, sin video) | **Estado: en curso** — hecho (BM-23): primer servicio con su propia credencial. `order-command-service` se conecta como `svc_order_cmd` y Flyway crea sus tablas en `order_write` sin crear el esquema (`create-schemas=false`). Los IT ejecutan el `bm-schemas.sql` real y comprueban que las tablas pertenecen a `svc_order_cmd`. BM-24: `fleet-dispatch-engine` se conecta como `svc_fleet` y golang-migrate crea sus tablas en `fleet` (IT verifica el dueño), más Redis con claves `fleet:`. BM-30 (QA, 2026-12-10): la consulta de verificación devolvió 13 esquemas; Flyway y golang-migrate migraron con `svc_order_cmd` y `svc_fleet` (validación documentada; no aparece en el video). BM-33: `auth-tenant-service` se conecta como `svc_auth` y Flyway crea sus tablas en `auth_tenant` (IT verifica el dueño). BM-34: `order-query-service` se conecta como `svc_order_qry` y Flyway crea `orders` en `order_read`; el IT verifica el dueño y que `svc_order_qry` no puede leer `order_write`. BM-47: `tracking-service` guarda y lee el recorrido en DynamoDB, comprobado en QA con LabRole (BM-50). BM-65: aislamiento entre esquemas comprobado en QA por permisos. Falta PROD.
  - [x] QA: la consulta de verificación devuelve una fila por esquema (11); un rol de servicio no puede leer el esquema de otro. — BM-65 (2027-01-02, `c058177`), sin video, con su detalle en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): la consulta dio 11 filas, y los 11 roles de servicio, comparados con los 11 esquemas, solo pueden usar el suyo. Se comprobó por permisos (`has_schema_privilege`), sin entrar con un rol a leer las tablas de otro.
  - [ ] PROD: los 11 servicios con base relacional, conectados cada uno con su propia credencial; respaldos automáticos de RDS activos.
- [ ] **[REQ-14] API Gateway:** Kong DB-less como Ingress en EKS, con plugins JWT, rate limiting, CORS y correlation-id, enrutando REST, GraphQL y WebSockets. | Branch: `infra/BM-20-BM-21-platform-and-chart` · `infra/BM-22-first-qa-cycle` · `infra/BM-32-identity-cognito-kong` | Evidencia: `EV-H1-01` (plataforma), `EV-H2-01`, `EV-H2-03` | **Estado: en curso** — hecho: Kong DB-less con Kong Ingress Controller (chart 3.4.1) instalado por `deploy-platform.sh`, `ClusterIP` en QA y NLB público en PROD (BM-20). Validado en vivo en QA (BM-22, [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing)): Kong 3.9.5 responde por `port-forward` con `404 no Route matched with those values`. BM-32: primera ruta `/api/v1/orders` con los plugins `jwt`, `post-function` (claims → cabeceras), `rate-limiting` y `cors`, definidos en `infra/kong/gateway-plugins.mjs` y probados en local con `kong:3.9.5` (17/17). Faltan el plugin correlation-id y las rutas GraphQL. El WebSocket del seguimiento pasa por Kong desde BM-46. La latencia añadida del gateway se midió en PROD en BM-51.
  - [x] QA: vía port-forward, rutas sin token responden 401 y token con rol incorrecto responde 403. — [`EV-H2-03`](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing) (BM-32): sin token 401, ID token 401, `CUSTOMER` en acceptance 403.
  - [x] PROD: las mismas pruebas contra el NLB público; latencia añadida del gateway p95 < 10 ms. — BM-51 (2026-12-28, `c871a47`), con su reporte en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28): 401 sin token, 403 a un `CUSTOMER` y p95 de 1 ms en 6.003 solicitudes por el NLB. Antes, parcial (BM-25, 2026-12-24, `7b6f2a5`, [`EV-H2-01`](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing)): 401 sin token y con ID token, y 403 a un `CUSTOMER` por el NLB.
- [ ] **[REQ-16] Arquitecturas:** Microservicios + Hexagonal (`domain`/`ports`/`adapters` en todos los servicios) + Event-Driven + CQRS con Transactional Outbox en Core Order; modelo de lectura en esquema `order_read`. | Branch: `feat/BM-23-order-command-service` · `feat/BM-24-fleet-dispatch-engine` · `feat/BM-34-order-query-service` | Evidencia: `EV-H2-01`, `EV-H2-02`, `EV-H2-04`, `EV-H3-01` | **Estado: en curso** — hecho (BM-23):
  - `order-command-service` hexagonal (ArchUnit) con la máquina de estados del ADR-003.
  - Transactional Outbox en `order_write.outbox_events` con relevo *poller* (advisory lock, una réplica, orden por id, *at-least-once*).
  - Eventos Avro en `order-events` y `order-ready-topic`, registrados en Apicurio.
  - El IT con Testcontainers lee `OrderReadyForPickup` desde Kafka a través del registry.
  - BM-24 (continuación HU-01): `fleet-dispatch-engine` hexagonal (go-arch-lint) consume `order-ready-topic` y publica `CourierAssigned`/`DispatchFailed` en `fleet-events` con su propio outbox; asignación p99 ≈ 200 ms en local con 100 pedidos.
  - BM-30 ([`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing)): flujo HU-01 en QA con 31 pedidos: 93 eventos en `order-events`, 31 `OrderReadyForPickup` y 31 `CourierAssigned`; p99 de asignación ≈ 285 ms.
  - BM-34: `order-query-service` hexagonal (ArchUnit) proyecta `order-events`, `order-ready-topic` y `fleet-events` en `order_read.orders` con reglas de versión bajo bloqueo de fila; lecturas `GET /api/v1/orders[/{id}]` por Kong (rutas por método, ADR-010). El gate de carga exige p95 de `order_projection_lag_seconds` < 500 ms (ADR-003).
  - Falta la verificación del checkpoint QA (ArchUnit + `OrderCreated` en el video).
  - [ ] QA: ArchUnit verifica que `domain` no importa adapters ni Spring; outbox publica `OrderCreated` en Kafka.
  - [x] PROD: proyección de lectura con retraso p95 < 500 ms. — BM-25 (2026-12-24, `7b6f2a5`), [`EV-H2-04`](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing): p95 de 70,0 ms (6.336 observaciones) a 49,26 solicitudes/s.
- [ ] **[REQ-23] Directorio Activo:** Amazon Cognito User Pool con grupos emitidos como claims y MFA para `GLOBAL_ADMIN`; la federación SAML/OIDC con Active Directory queda documentada. | Branch: `docs/BM-29-adr-014-identity` · `infra/BM-32-identity-cognito-kong` · `feat/BM-33-auth-tenant-service` | Evidencia: `EV-H2-03` | **Estado: en curso** — [ADR-014](adr/ADR-014-identidad-amazon-cognito.md) (Aceptada en BM-33): disponibilidad de Cognito verificada a mano en el laboratorio (2026-12-10); grupos como `cognito:groups`, MFA TOTP para `GLOBAL_ADMIN` y federación con AD documentada con diagrama. BM-32: pool con 5 grupos y usuarios semilla creado por `bootstrap.sh`; verificado en vivo que los access tokens traen `cognito:groups` y `tenant_id`, y que `GLOBAL_ADMIN` solo entra por `bm-admin` con TOTP y no puede desactivarlo. BM-33: `auth-tenant-service` asigna usuarios del pool a su tenant (`custom:tenant_id` y grupo) con `LabRole`; permiso de `cognito-idp` por verificar en vivo en BM-35. Falta el checkpoint PROD (login de administrador con grupos y MFA en el web-admin).
  - [x] QA: Cognito emite tokens con grupos como claims. — [`EV-H2-03`](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing) (BM-32): access token de `demo-customer` con `cognito:groups`, `tenant_id` y `client_id`. MFA de `GLOBAL_ADMIN` validado por escrito (log de BM-32), no en video.
  - [ ] PROD: login de administrador con grupos y MFA en el web-admin.

### H3 — Logística Go

> Entregable verificable: Fleet Dispatch Engine (Go), Tracking, MQTT/WS (HU-01, HU-02). Incluye la continuación de **[REQ-16]** (`order-ready-topic` → asignación), contabilizado en H2.

- [ ] **[REQ-15] Comunicaciones:** gRPC (`dispatch.proto`), Kafka con Strimzi (`order-ready-topic`, `order-events`, `fleet-events`, `tenant-events`), RabbitMQ (colas de trabajo con DLQ), WebSockets (tracking al cliente), MQTT 5 con Mosquitto (telemetría y ofertas), REST y GraphQL (de `reporting-service`); esquemas Avro en Apicurio. | Branch: `infra/BM-20-BM-21-platform-and-chart` · `feat/BM-24-fleet-dispatch-engine` · `feat/BM-45-dispatch-grpc` · `feat/BM-46-tracking-service` · `feat/BM-47-tracking-history` · `feat/BM-48-live-map` | Evidencia: `EV-H1-01` (brokers), `EV-H3-01`, `EV-H3-02`, `EV-H3-03` | **Estado: en curso** — hecho (BM-20): Kafka con Strimzi 1.3.1 (KRaft, 1 nodo, API `v1`) y los tópicos `order-ready-topic`, `order-events` y `billing-events`; RabbitMQ con el Cluster Operator 2.21.1 (BM-22: 2.22.0+ exige cert-manager); Mosquitto 2.1 con autenticación por contraseña; Apicurio Registry 3.3.6. Validado en vivo en QA (BM-22, [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing)): Kafka 4.3.2 Ready con los 3 tópicos Ready, RabbitMQ `AllReplicasReady`, publicación y suscripción MQTT con el usuario del Secret, Apicurio `UP`. Hecho (BM-24): tópico `fleet-events` con `CourierAssigned` y `DispatchFailed` en Apicurio; MQTT 5 con suscripciones compartidas (estado, telemetría y respuesta a ofertas) y ofertas QoS 1, con contratos en `libs/contracts/mqtt` validados por JSON Schema. BM-30 ([`EV-H2-02`](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing)): Kafka y MQTT operativos en QA con los servicios reales (31 ofertas MQTT QoS 1 aceptadas y 31 `CourierAssigned`, lag 0). Hecho en local (BM-45, BM-46 y BM-47): gRPC `DispatchService`, el WebSocket de la posición en vivo a través de Kong y la consulta REST del recorrido. BM-50 (QA, 2026-12-28): HU-01 con p99 de 0,675 s ([`EV-H3-01`](https://drive.google.com/file/d/1GkHMND-yHI-PVU0JXl-uLmI9Ut_F_raQ/view?usp=sharing)) y HU-02 con p95 de 187 ms ([`EV-H3-02`](https://drive.google.com/file/d/1-gVM2aGGwJMR_UfJYoxVTAtK_sQLH1wj/view?usp=sharing)), con Kafka, MQTT, WebSocket y REST en el clúster. BM-51 (PROD, 2026-12-28, [`EV-H3-03`](https://drive.google.com/file/d/17VbmV9zWhVcEpGZVEwXaEsAoCefdRDJ1/view?usp=sharing)): HU-01 con p99 de 0,477 s y HU-02 con p95 de 98 ms por el NLB. Faltan las colas con DLQ y las pruebas de contrato con Pact, así que ningún checkpoint se marca. BM-65 (QA, 2027-01-02, [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02)): **HU-01 no cumplió en la primera ejecución, con un p99 de 1,275 s (límite, 1 s),** y dio 0,977 s en la repetición, con un solo punto de recogida, así que no se compara directamente con las anteriores. HU-02, con p95 de 181 ms.
  - [ ] QA: pruebas de contrato (`buf breaking`, Pact); tópicos, colas y broker MQTT operativos.
  - [ ] PROD: HU-01 con asignación p99 < 1 s; HU-02 con tracking p95 < 300 ms; lag de Kafka < 1.000 mensajes; DLQ de RabbitMQ sin crecimiento. — Parcial (BM-51, 2026-12-28, `c871a47`), [`EV-H3-03`](https://drive.google.com/file/d/17VbmV9zWhVcEpGZVEwXaEsAoCefdRDJ1/view?usp=sharing) y reportes en [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-prod-de-h3-bm-51-2026-12-28): p99 de 0,477 s, p95 de 98 ms y lag 0, leído después de la carga. Falta la DLQ: las colas de RabbitMQ no existen todavía.

### H4 — Catálogo, pagos, automatización e IA

> Entregable verificable: catálogo con Strapi, Inventory, Payment y compra completa (Sprint 4); Notification, Reporting, n8n (HU-03) e IA/VLM (Sprint 5).

- [ ] **[REQ-06] AWS & PaaS:** AWS + Strapi (Headless CMS) en EKS con esquema `catalog` en la RDS, publicado por `catalog-service`. Sin factura electrónica ([ADR-016](adr/ADR-016-recorte-13-servicios.md)). | Branch: `feat/BM-55-strapi-catalog` · `feat/BM-56-catalog-service` | Evidencia: `EV-H4-01`, `EV-H4-04` | **Estado: en curso** — hecho: Strapi con las tiendas (BM-55) y `catalog-service` con el aviso firmado y la caché (BM-56), en Compose, en kind y en QA (BM-65). Falta comprobarlo en PROD.
  - [x] QA: webhook de Strapi invalida la caché Redis `catalog:{tenantId}` en < 1 s. — BM-65 (2027-01-02, `c058177`), [`EV-H4-04`](https://drive.google.com/file/d/1Q8_cwZ1tjR5C1Z4fCG723kfO8C0jwKQW/view?usp=sharing) y [`EVIDENCE.md`](evidence/EVIDENCE.md#ciclo-de-qa-de-h4-bm-65-2027-01-02): 20 cambios por ejecución, con un máximo de 174,5 y 174,3 ms hasta verse por Kong.
  - [ ] PROD: catálogo servido desde Strapi a través del gateway.
- [ ] **[REQ-20] Automatización:** n8n en EKS (modo regular, esquema `n8n` en la RDS) con el workflow HU-03 (reporte diario 23:00 con las ventas de `reporting-service`, por GraphQL; el canal se decide en el Sprint 5) y, opcional, `tenant-onboarding` (alta de tiendas), versionados en `apps/n8n-orchestrator/workflows/`. | Branch: `feat/n8n-orchestrator` | Evidencia: `EV-H4-02`
  - [ ] QA: workflow HU-03 ejecutado con WhatsApp sandbox.
  - [ ] PROD: workflows importados por CLI desde el pipeline y ejecutados sin errores durante la demostración.
- [ ] **[REQ-25] IA / VLM:** `ai-vision-service` (Python) con puerto desacoplado (`libs/py/llm-port`) para OCR de catálogos (productos en borrador en Strapi) y verificación de fotos de entrega (VERIFIED / NEEDS_REVIEW / REJECTED); inferencia vía API externa. | Branch: `feat/ai-vision-service` | Evidencia: `EV-H4-02`
  - [ ] QA: dataset de validación con precisión ≥ 90%.
  - [ ] PROD: OCR de un menú real y verificación de una foto de entrega en el flujo en vivo.

### H5 — Operación / Pruebas

> Entregable verificable: observabilidad, pruebas de carga, respaldos hacia on-premise, clientes multiplataforma.

- [ ] **[REQ-03] Multiplataforma:** `apps/web` (Next.js, cliente y comercio), `apps/mobile-customer` y `apps/mobile-courier` (Flutter), `apps/desktop-merchant` (Electron), `apps/web-admin`; RBAC por claims JWT, con REST por Kong. | Branch: `feat/BM-41-web-base` · `feat/BM-42-customer-web` · `feat/BM-48-live-map` · `feat/mobile-courier` · `feat/desktop-merchant` | Evidencia: `EV-H5-03` | **Estado: en curso** — hecho (BM-41): base de la web con login de Cognito y zonas por rol. Playwright verifica en local el acceso denegado de cliente, dueño, personal y repartidor. Hecho (BM-42): zona del cliente, con tienda, carrito, checkout, estado, cancelación e historial. Hecho (BM-48): mapa en vivo y recorrido de la entrega. Hecho (BM-43): zona del comercio. La web, probada a mano con el Cognito real en QA (BM-50) y en PROD por el NLB (BM-51). Faltan las apps móviles y el escritorio.
  - [ ] QA: matriz E2E (Playwright / Flutter integration) por rol con accesos denegados verificados.
  - [ ] PROD: web, emulador móvil y desktop operando contra el NLB de PROD; errores reportados en Sentry.
- [ ] **[REQ-08] Testing:** Pirámide de pruebas (JUnit 5 + Testcontainers, `go test -race`, Vitest, Pytest) + carga con k6 y JMeter. | Branch: `test/BM-26-release-gate` · `test/k6-load-scenarios` | Evidencia: `EV-H2-04`, `EV-H5-01` | **Estado: en curso** — hecho (BM-26): las 4 pruebas exigidas quedan definidas en [`docs/testing-strategy.md`](testing-strategy.md). Unitarias (`test`) con cobertura de `domain` ≥ 80 % que bloquea el PR: JaCoCo en `order-command-service` (89,3 % de líneas) y `-coverpkg` + `check-coverage.mjs` en `fleet-dispatch-engine` (92,3 % de statements). Funcionales (`integration-test`, Testcontainers) en cada PR. E2E de HU-01 (`apps/e2e-tests`) y carga k6 contra Docker Compose como release gate (`release-gate.yml`, jobs `e2e` y `load`). El k6 contra Kong (`infra/k6/smoke.js`) corre en cada ciclo dentro de `up.sh`. Faltan los checks `e2e` y `load` como obligatorios en la protección de `main`.
  - [x] QA: cobertura ≥ 80% en `domain`; k6 smoke en cada ciclo. — BM-50 (2026-12-28, `1ab073c`), sin video: los 5 servicios exigen el 80 % en su target `test`, que el CI ejecuta en cada PR que los afecta (en verde en `1ab073c`), y smoke con 29 de 29 comprobaciones en `up.sh`.
  - [x] PROD: k6 de carga (≈ 50 RPS) contra el NLB con errores < 0,1%; escenarios completos (500 RPS, soak, dispatch) se ejecutan en local. — BM-35: `infra/k6/prod-load.js`, verificador `prod-load-verify` y `scripts/academy/prod-load.sh` listos; validados en QA al 20 % de la tasa (0 % de errores, p95 296 ms, 12/12 pedidos asignados). BM-25 (2026-12-24, `7b6f2a5`), [`EV-H2-04`](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing): 21.006 solicitudes a 49,26/s contra el NLB, 0 % de errores y p95 176,5 ms; a 74,01/s, 0 % de errores y p95 180,0 ms.
- [ ] **[REQ-17] Monitoreo:** kube-prometheus-stack (retención 6 h, sin Alertmanager), Grafana, OpenTelemetry, Sentry (plan gratuito) y Site24x7; métricas `dispatch_assignment_seconds`, `tracking_e2e_latency_ms`. | Branch: `infra/BM-20-BM-21-platform-and-chart` · `infra/observability-stack` | Evidencia: `EV-H1-01` (stack), `EV-H5-01` | **Estado: en curso** — hecho (BM-20): kube-prometheus-stack 94.4.0 con retención de 6 h, sin Alertmanager, Grafana con sidecar de dashboards y descubrimiento de ServiceMonitors en todos los namespaces; el chart `bm-service` anota los pods para el scraping. Validado en vivo en QA (BM-22, [`EV-H1-01`](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing)): Prometheus y Grafana 13.3.2 en `Running`, Grafana accesible por `port-forward`; límites (512/256 MiB) y requests (320/96 MiB) de Grafana y sus sidecars ajustados al uso medido. Faltan los dashboards como código, las métricas de los servicios, OpenTelemetry, Sentry, Site24x7 y la evidencia `EV-H5-01`.
  - [ ] QA: dashboards desplegados como código y métricas de los servicios visibles en Grafana.
  - [ ] PROD: dashboards de SLO durante la demostración; Sentry recibiendo errores; monitor Site24x7 contra el NLB.
- [ ] **[REQ-19] On-Premise Backup:** Regla 3-2-1 simulada: CronJob `pg-backup` (`pg_dump` a S3) y descarga al equipo local como sitio on-premise. | Branch: `infra/onprem-backup` | Evidencia: `EV-H5-02` | **Estado: en curso** — BM-30 (QA, 2026-12-10): Job desde el CronJob `pg-backup` y respaldo previo al destroy en `backups/` con `environment=qa` (validación documentada en el log; no aparece en el video, así que el checkpoint QA no se marca).
  - [ ] QA: CronJob ejecutado y dump presente en `s3://bm-academy-artifacts-*/backups/`.
  - [ ] PROD: dump previo al `destroy`, descargado al equipo local y restaurado con éxito en Docker Compose.
- [ ] **[REQ-24] Backups DB:** Respaldos automáticos de RDS (retención 1 día) + `pg_dump` diario y previo a cada `destroy`; PITR en DynamoDB. | Branch: `infra/db-backups` | Evidencia: `EV-H5-02`
  - [ ] QA: respaldos automáticos de RDS y PITR de DynamoDB habilitados.
  - [ ] PROD: restauración del dump verificada (conteo de filas por esquema).

### Índice de evidencias planificadas

| ID | Hito | Contenido | Entorno | REQ que evidencia |
|---|---|---|---|---|
| EV-H1-01 | H1 | IaC efímera de punta a punta con la plataforma in-cluster ([video](https://drive.google.com/file/d/1hUMeU3cqmtVqpzZ2dtZdImcRVK2fDWdN/view?usp=sharing), grabado en BM-22); CI y publicación a ECR con proyectos reales (pendiente) | QA | REQ-01, REQ-07, REQ-09, REQ-12, REQ-13, REQ-14, REQ-15, REQ-17, REQ-18, REQ-22 |
| EV-H2-01 | H2 | Pedido de punta a punta por el NLB; ArchUnit/go-arch-lint y OpenAPI con los primeros servicios ([video](https://drive.google.com/file/d/1gw7f9G92WaDbsbcZjsHrNnojmVnZhmlH/view?usp=sharing), grabado en BM-25) | PROD | REQ-02, REQ-04, REQ-10, REQ-14, REQ-16, REQ-21 |
| EV-H2-02 | H2 | Flujo HU-01 order → Kafka → fleet → MQTT en QA con los servicios desde ECR ([video](https://drive.google.com/file/d/1kylTCq1XiUFxRbm23ny6Vd2eDlJif3Ju/view?usp=sharing), grabado en BM-30) | QA | REQ-02, REQ-04, REQ-15, REQ-16, REQ-22 |
| EV-H2-03 | H2 | Identidad en QA: NetworkPolicy, Ingress y plugins de Kong; smoke por Kong con 201, 401, 403 y 429; claims del access token ([video](https://drive.google.com/file/d/1We9AL9jJLAHpj40oFPD9MHMrSNrpDumD/view?usp=sharing), grabado en BM-32) | QA | REQ-05, REQ-14, REQ-23 |
| EV-H2-04 | H2 | Carga contra el NLB (49 y 74 solicitudes/s) con HPA y Cluster Autoscaler activos, sin escalado ([video](https://drive.google.com/file/d/1nW-rzzhH_QUJSMOYlkDINWJYB-qV_NA7/view?usp=sharing), grabado en BM-25) | PROD | REQ-08, REQ-16, REQ-22 (parcial) |
| EV-H3-01 | H3 | Asignación concurrente (HU-01): p99 de 0,675 s con 30 pedidos a la vez ([video](https://drive.google.com/file/d/1GkHMND-yHI-PVU0JXl-uLmI9Ut_F_raQ/view?usp=sharing), grabado en BM-50) | QA | REQ-15, REQ-16 |
| EV-H3-02 | H3 | Seguimiento en vivo (HU-02): p95 de 187 ms ([video](https://drive.google.com/file/d/1-gVM2aGGwJMR_UfJYoxVTAtK_sQLH1wj/view?usp=sharing), grabado en BM-50) | QA | REQ-15 |
| EV-H3-03 | H3 | HU-01 y HU-02 en PROD, por el NLB: p99 de 0,477 s y p95 de 98 ms ([video](https://drive.google.com/file/d/17VbmV9zWhVcEpGZVEwXaEsAoCefdRDJ1/view?usp=sharing), grabado en BM-51) | PROD | REQ-15 |
| EV-H4-01 | H4 | Compra completa: catálogo real, stock, pago y reembolso ([video](https://drive.google.com/file/d/1m-CJuccIMMR6nfFRtOWZ_vLjguqf8LKU/view?usp=sharing), grabado en BM-65) | QA | REQ-06 |
| EV-H4-02 | H4 | Reporte diario n8n (HU-03) e IA | Local + QA | REQ-20, REQ-25 |
| EV-H4-03 | H4 | Stock del comercio ([video](https://drive.google.com/file/d/16StLLieHJZwiUs_dK_6AJwtLZn2MM2DS/view?usp=sharing), grabado en BM-65) | QA | Ninguno se marca con él |
| EV-H4-04 | H4 | Caché del catálogo: un precio nuevo sale en menos de 1 s ([video](https://drive.google.com/file/d/1Q8_cwZ1tjR5C1Z4fCG723kfO8C0jwKQW/view?usp=sharing), grabado en BM-65) | QA | REQ-06 |
| EV-H5-01 | H5 | Elasticidad y resiliencia | PROD | REQ-08, REQ-17, REQ-18, REQ-22 |
| EV-H5-02 | H5 | Backup y restauración | PROD | REQ-19, REQ-24 |
| EV-H5-03 | H5 | Clientes multiplataforma por rol | PROD | REQ-03 |

Nomenclatura de archivos: `EV-<hito>-<nn>_<req-principal>_<slug>_<AAAA-MM-DD>.mp4` (3–6 min, un objetivo por video).

---

## 4. Registro de Consumo Presupuestario (AWS Academy Learner Lab)

- **Crédito del laboratorio:** USD 50.00 por laboratorio
- **Tope interno:** USD 20.00 por laboratorio (40% del crédito)
- **Corte automático:** `scripts/academy/cost-meter.sh` bloquea nuevos despliegues si el gasto estimado supera **USD 18.00** (`BM_ACADEMY_CAP_USD`).
- **Cifra oficial:** el saldo mostrado por el Learner Lab, anotado en `docs/evidence/EVIDENCE.md` al cerrar cada ciclo.
- **Laboratorios disponibles:** 10, cada uno con el mismo saldo de USD 50.00. Si uno se agota, se cambia de laboratorio. Cada laboratorio es una cuenta AWS distinta, así que al cambiar hay que volver a ejecutar `scripts/academy/bootstrap.sh` (pila persistente nueva: estado de Terraform, ECR, S3 y DynamoDB), cargar las nuevas credenciales como secretos de GitHub y volver a publicar las imágenes en ECR (`academy-publish.yml`). `cost-meter.sh` acumula las sesiones en `~/.bm-academy/sessions.csv`: al cambiar de laboratorio se archiva ese archivo para que el tope de USD 20 se mida sobre la cuenta nueva.

### 4.1 Tarifas de referencia (us-east-1, on-demand)

| Recurso | Tarifa | Cantidad en PROD | USD/h |
|---|---|---|---|
| Plano de control EKS (soporte estándar) | 0.10 /h | 1 | 0.100 |
| NAT Gateway | 0.045 /h + 0.045 /GB | 1 | 0.045 |
| Nodos t3.medium | 0.0416 /h | 6 | 0.250 |
| RDS db.t4g.micro Single-AZ + 20 GiB gp3 | 0.016 /h + almacenamiento | 1 | 0.019 |
| Network Load Balancer | 0.0225 /h + LCU | 1 | 0.023 |
| Direcciones IPv4 públicas | 0.005 /h | 3 | 0.015 |
| Volúmenes EBS gp3 (nodos y PVC) | 0.08 /GB-mes | ≈ 195 GB | 0.021 |
| **PROD** (`--profile full`: 6 nodos desde BM-64, NAT, NLB) | | | **≈ 0.48** |
| **PROD con el 7.º nodo** (Cluster Autoscaler, solo mientras haya pods `Pending`) | 0.0416 /h + EBS | +1 | **≈ 0.52** |
| **QA** (`--profile integration`: 3 nodos desde BM-35, sin NAT ni NLB; 3 IPv4 públicas de los nodos) | | | **≈ 0.27** |

> ⚠️ Una versión de EKS fuera de soporte estándar factura **USD 0.60/h** de plano de control. Verificar con `aws eks describe-cluster-versions` antes de cada ciclo.

### 4.2 Bitácora de sesiones (plan proyectado → registrar valores reales)

| N° Sesión | Fecha | Entorno | Horas | Costo Sesión (USD) | Costo Acumulado (USD) | Saldo Restante vs. tope (USD) | Estado |
|---|---|---|---|---|---|---|---|
| 0 | 2026-12-01 | Pila persistente (`bootstrap.sh`: ECR, S3, DynamoDB, estado Terraform) | — (permanente) | ≈ 0.00 (centavos al mes) | 0.00 | 20.00 | Aplicada |
| 1 | 2026-12-01 | QA (H1) — `up.sh --profile integration --infra-only` + `down.sh` (BM-18/BM-19) | 0.59 | 0.13 | 0.13 | 19.87 | Completada — sin recursos huérfanos |
| 2 | 2026-12-01 | QA (H1) — `up.sh --profile integration` con plataforma in-cluster + validación + grabación de `EV-H1-01` + `down.sh` (BM-22) | 1.45 | 0.32 | 0.45 | 19.55 | Completada — sin recursos huérfanos |
| 3 | 2026-12-10 | QA (H2) — `up.sh --profile integration` con `order-command-service` y `fleet-dispatch-engine` (32 min 56 s) + validación + grabación de `EV-H2-02` + `down.sh` (9 min 25 s) (BM-30) | 1.73 | 0.38 | 0.83 | 19.17 | Completada — sin recursos huérfanos |
| 4 | 2026-12-10 | QA (H2) — `up.sh --profile integration` con identidad en Kong (28 min 55 s) + validación + grabación de `EV-H2-03` + `down.sh` (10 min 0 s) (BM-32) | 1.07 | 0.24 | 1.07 | 18.93 | Completada — sin recursos huérfanos |
| 5 | 2026-12-11 | QA (H2) — `up.sh --profile integration` con 3 nodos y los 4 servicios de H2 (28 min 22 s) + HPA, Cognito, Cluster Autoscaler (3→4→3), carga reducida y OWASP ZAP + `down.sh` (9 min 29 s) (BM-35) | 1.46 | 0.39 | 1.46 | 18.54 | Completada — sin recursos huérfanos |
| 6 | 2026-12-24 | PROD (H2) — `up.sh --profile full` (25 min 53 s) + smoke, carga, drenado, ZAP y respaldo, con `EV-H2-01` y `EV-H2-04` + `down.sh` (13 min 2 s) (BM-25) | 2.41 | 0.82 | 2.28 | 17.72 | Completada — sin recursos huérfanos |
| 7 | 2026-12-28 | QA (H3) — `up.sh --profile integration` con 6 servicios (27 min 30 s) + web con Cognito, `EV-H3-01`, `EV-H3-02`, carga, ZAP, recuperación de pods, HPA y NLB + `down.sh` (9 min 9 s) (BM-50) | 2.38 | 0.64 | 2.92 | 17.08 | Completada — sin recursos huérfanos |
| 8 | 2026-12-28 | PROD (H3) — `up.sh --profile full` con 6 servicios (30 min 46 s) + web por el NLB, `EV-H3-03`, carga, ZAP, recuperación de pods, HPA y drenado + `down.sh` (17 min 3 s) (BM-51) | 2.10 | 0.71 | 3.63 | 16.37 | Completada — sin recursos huérfanos |
| 9 | 2027-01-02 | QA (H4) — `up.sh --profile integration` con 8 servicios propios, Strapi y la web (27 min 36 s, fallido, y 12 min 42 s) + prueba manual, `EV-H4-01`, `EV-H4-03`, `EV-H4-04`, carga, ZAP, recuperación de pods, HPA, caídas durante la compra y NLB + `down.sh` (8 min 57 s) (BM-65) | 2.70 | 0.73 | 4.36 | 15.64 | Completada — sin recursos huérfanos |
| 10 | — | PROD (H4, al terminar el Sprint 5) | 3.0 (est.) | 1.44 (est.) | 5.80 | 14.20 | Planificado |
| 11 | — | QA (H5) | 2.5 (est.) | 0.68 (est.) | 6.48 | 13.52 | Planificado |
| 12 | — | QA (H5) | 2.5 (est.) | 0.68 (est.) | 7.16 | 12.84 | Planificado |
| 13 | — | PROD (ensayo general, T − 2 días) | 3.0 (est.) | 1.44 (est.) | 8.60 | 11.40 | Planificado |
| 14 | — | PROD (presentación final) | 8.0 (est.) | 3.84 (est.) | 12.44 | 7.56 | Planificado |

Las horas por sesión incluyen ≈ 25 min de `apply` + `destroy`.

### 4.3 Costos no ligados a sesiones

| Concepto | Costo proyectado (USD) | Acumulado total (USD) | Saldo Restante vs. tope (USD) |
|---|---|---|---|
| Sesiones (subtotal 4.2, sesiones 1–9 reales; QA a USD 0.27/h y PROD a USD 0.48/h desde BM-64) | 12.44 | 12.44 | 7.56 |
| Pila persistente (ECR, S3, DynamoDB, estado Terraform) ≈ 2 meses | 1.50 | 13.94 | 6.06 |
| Transferencia de datos, NAT por GB, Lambda, Athena | 1.50 | 15.44 | 4.56 |
| Reserva para imprevistos (destroy fallido, reintentos) | 3.00 | 18.44 | 1.56 |
| **Total proyectado** | **18.44** | **18.44** | **1.56** |

Con el tercer nodo de QA y el 4.º nodo temporal de PROD (BM-35), la proyección sube de USD 14.03 a USD 15.14. Con el ciclo de PROD de H2 (BM-25, USD 0.82) quedó en USD 15.96, con el de QA de H3 (BM-50, USD 0.64), en USD 15.92, y con el de PROD de H3 (BM-51, USD 0.71) quedó en USD 16.63.

Con BM-64 quedó en USD 18.39, dentro del tope de USD 20: PROD pasa a 6 nodos, entra el ciclo de PROD de H4, que no estaba en la tabla, y sale un ensayo general. El corte de `cost-meter.sh` sigue en USD 18 y solo cuenta las sesiones (USD 12.39). No incluye las horas del 7.º nodo (≈ USD 0.04 cada una).

Con el ciclo de QA de H4 (BM-65, USD 0.73 en lugar de los 0.68 previstos) queda en **USD 18.44**, con USD 1.56 de margen. Las sesiones suman USD 12.44.

### 4.4 Consumo real

- Acumulado estimado (`cost-meter.sh report`): **USD 4.36** (9 sesiones, 15.89 h) / tope interno USD 20.00
- Saldo del Learner Lab: **USD 49.70** disponibles al 2026-12-09 ("Used $0.3 of $50"), después de la sesión 2 y del `bootstrap.sh` de BM-28. Al cerrar la sesión 3 (2026-12-10, BM-30) seguía en **USD 49.70** ("Used $0.3 of $50"), todavía sin reflejar esa sesión (USD 0.38 estimados). Al cerrar la sesión 4 (2026-12-10, BM-32) seguía en **USD 49.70** ("Used $0.3 of $50"), sin reflejar las sesiones 3 y 4 (USD 0.62 estimados entre ambas). El Learner Lab actualiza el saldo con varias horas de retraso; la cifra de referencia es la de `cost-meter.sh` (USD 1.07 acumulado). Al cerrar la sesión 5 (2026-12-11, BM-35) el Learner Lab mostraba **USD 49.40** disponibles ("Used $0.6 of $50"); `cost-meter.sh` estima USD 1.46 acumulados, así que el saldo oficial sigue con retraso respecto de las sesiones 3 a 5. Al cerrar la sesión 6 (2026-12-24, BM-25) mostraba **USD 48.80** disponibles ("Used $1.2 of $50"), frente a USD 2.28 estimados. Al cerrar la sesión 7 (2026-12-28, BM-50) mostraba **USD 48.00** disponibles ("Used $2 of $50"), frente a USD 2.92 estimados. Al cerrar la sesión 8 (2026-12-28, BM-51) mostraba **USD 47.80** disponibles ("Used $2.2 of $50"), frente a USD 3.63 estimados.
- **Después de la sesión 9** (2027-01-02, BM-65), el laboratorio mostraba "Used $3.3 of $50": quedan **USD 46.70**. Es lo usado en total en ese laboratorio y puede tardar en actualizarse.
  - **No cuadra con el medidor:** son USD 1.06 menos que los USD 4.36 estimados.
  - Desde la lectura anterior subió USD 1.10, y la sesión 9 se estima en USD 0.73. No se sabe qué parte es de sesiones anteriores que aún no se habían reflejado, así que no se usa como costo de la sesión.
- Lambda, Glue y Athena (BM-28) no tienen costo en reposo; la prueba en vivo del 2026-12-09 escaneó 116 bytes en Athena.

---

## 5. Matriz de Decisiones de Arquitectura (ADRs)

| ADR | Decisión | Estado | REQ relacionados |
|---|---|---|---|
| [ADR-001](adr/ADR-001-monorepo-nx-poliglota.md) | Monorepo Nx políglota | Aceptada | REQ-01, REQ-07 |
| [ADR-002](adr/ADR-002-arquitectura-hexagonal.md) | Arquitectura hexagonal obligatoria en todos los servicios | Aceptada | REQ-10, REQ-16 |
| [ADR-003](adr/ADR-003-cqrs-outbox-order-read.md) | CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema `order_read` | Aceptada | REQ-16, REQ-11 |
| [ADR-004](adr/ADR-004-go-fleet-dispatch-tracking.md) | Go para Fleet Dispatch y Tracking | Aceptada | REQ-02, REQ-15 |
| [ADR-005](adr/ADR-005-kafka-strimzi-rabbitmq-operator.md) | Kafka (Strimzi) para eventos de dominio y RabbitMQ (Cluster Operator) para colas de trabajo | Aceptada | REQ-15, REQ-16 |
| [ADR-006](adr/ADR-006-mqtt-mosquitto-websockets.md) | MQTT (Mosquitto) para repartidores y WebSockets para clientes | Aceptada | REQ-15 |
| [ADR-007](adr/ADR-007-managed-node-group-hpa.md) | Managed Node Group con HPA y Cluster Autoscaler | Aceptada | REQ-22, REQ-18 |
| [ADR-008](adr/ADR-008-vpc-2az-nat-gateway.md) | 1 VPC en 2 AZ con 1 NAT Gateway | Aceptada | REQ-13, REQ-18 |
| [ADR-009](adr/ADR-009-acl-proveedor-sri.md) | Capa anticorrupción hacia un proveedor SRI autorizado en lugar de integración SOAP directa | Reemplazada por ADR-016 | REQ-06 |
| [ADR-010](adr/ADR-010-kong-api-gateway-nlb.md) | Kong como API Gateway en EKS detrás de 1 NLB (rutas por método HTTP desde BM-34) | Aceptada | REQ-05, REQ-14 |
| [ADR-011](adr/ADR-011-n8n-orquestacion.md) | n8n para orquestación de flujos de negocio | Aceptada | REQ-20 |
| [ADR-012](adr/ADR-012-puerto-ia-desacoplado.md) | Puerto de IA desacoplado del proveedor de modelos | Aceptada | REQ-25 |
| [ADR-013](adr/ADR-013-perfil-aws-academy.md) | Ejecución en AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero (rige QA y PROD) | Aceptada | REQ-05, REQ-11, REQ-12, REQ-18, REQ-22 |
| [ADR-014](adr/ADR-014-identidad-amazon-cognito.md) | Identidad con Amazon Cognito User Pool y validación de JWT en Kong OSS | Aceptada | REQ-05, REQ-14, REQ-23 |
| [ADR-015](adr/ADR-015-apps-cliente-y-dominio.md) | Apps cliente que crecen con el backend, configuración en ejecución y dominio | Aceptada | REQ-03, REQ-05, REQ-14, REQ-15 |
| [ADR-016](adr/ADR-016-recorte-13-servicios.md) | Recorte del alcance a 13 servicios | Aceptada | REQ-02, REQ-03, REQ-04, REQ-06, REQ-11, REQ-14, REQ-15, REQ-17, REQ-20 |
| [ADR-017](adr/ADR-017-flujo-de-compra.md) | Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado | Aceptada | REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16 |
| [ADR-018](adr/ADR-018-strapi-catalogo.md) | Strapi como editor del catálogo | Aceptada | REQ-06, REQ-09, REQ-11 |

Cada ADR registra la decisión tal como se implementa en AWS Academy; las opciones del diseño de referencia figuran como alternativas descartadas. Índice y plantilla: [`docs/adr/README.md`](adr/README.md). ADR-001 a ADR-013 forman parte del entregable de H0; ADR-014 se agrega en H2 (BM-29) y pasa a Aceptada en BM-33, con la verificación en vivo de BM-32 como fundamento. ADR-015 se agrega al iniciar H3 (BM-39). ADR-016 y ADR-017 se agregan al iniciar H4 (BM-53). ADR-018 se agrega con Strapi (BM-55) y se amplía con la caché, el aviso y las fotos (BM-56).

---

## 6. Definición de Hecho (Definition of Done — DoD)

Un `[REQ-XX]` (y el microservicio o módulo que lo implementa) solo se marca `[x]` cuando cumple **todos** estos criterios (§12.5):

1. **Arquitectura hexagonal:** respeta la estructura `domain` / `ports` / `adapters`, verificada por reglas de arquitectura (ArchUnit, go-arch-lint, import-linter, `@nx/enforce-module-boundaries`).
2. **Pruebas:** incluye pruebas unitarias iniciales (`*Test.java`, `*_test.go`, `*.spec.ts`, `test_*.py`) y pruebas de integración de sus adaptadores.
3. **Build hermético:** `nx affected:test` y `nx affected:build` pasan de forma hermética en CI.
4. **Contratos y documentación:** expone OpenAPI / GraphQL / `.proto` documentado y un README con instrucciones de ejecución local.
5. **Observabilidad:** publica métricas, trazas y logs estructurados, y tiene dashboard en Grafana.
6. **Empaquetado y despliegue:** tiene Dockerfile multi-stage, imagen en ECR y Helm values en `infra/helm/values/academy/`, desplegados con éxito en QA.
7. **Datos:** su esquema está creado por `infra/sql/bm-schemas.sql` (o su tabla por Terraform) y cubierto por el plan de respaldo.
8. **Trazabilidad:** este `PROGRESS.md` se actualiza marcando el `[REQ-XX]` correspondiente, los commits siguen Conventional Commits (`feat(order): add kafka producer adapter`) y la entrada referencia al menos un ID de evidencia registrado en `docs/evidence/EVIDENCE.md`.

**Checklist de cierre de cada ciclo QA o PROD (Anexo C.10):**

- [ ] `scripts/academy/down.sh` completado sin recursos huérfanos (EKS, NLB, EBS, NAT).
- [ ] Saldo del Learner Lab anotado en `docs/evidence/EVIDENCE.md` y en la Sección 4.2.
- [ ] Video publicado y enlazado; este archivo actualizado con los `[REQ-XX]` evidenciados.
