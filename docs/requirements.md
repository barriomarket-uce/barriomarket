# Matriz de Requerimientos Técnicos
 
**Entornos:** QA y PROD se despliegan exclusivamente en **AWS Academy Learner Lab** (`us-east-1`, LabRole, crédito USD 50 por laboratorio, tope interno USD 20). Ambos son efímeros (`apply → validar → destroy`). El desarrollo diario es local con Docker Compose.
 
- **QA** = `scripts/academy/up.sh --profile integration` — rama `qa`, 2 nodos EKS t3.medium, sin NAT ni balanceador (acceso por `kubectl port-forward`), servicios del hito en curso.
- **PROD** = `scripts/academy/up.sh --profile full` — rama `main` (ver Flujo temporal de releases en CLAUDE.md mientras esté vigente), 3–4 nodos EKS t3.medium, 1 NAT, NLB público delante de Kong, los 13 servicios, HPA bajo carga.

El alcance es de 13 servicios desde el 2026-12-28 ([ADR-016](adr/ADR-016-recorte-13-servicios.md)). La facturación del SRI, `merchant-ops-service` y `bff-graphql` quedan fuera.

Los Capítulos 1–12 de `docs/architecture-proposal.md` (Karpenter, Transit Gateway, 3 AZ, MSK, ElastiCache, OpenSearch, Secrets Manager, Cloudflare) son el diseño de referencia; lo que se construye y evalúa es lo descrito en el Capítulo 13 y el Anexo C.
 
| ID | Requerimiento | Descripción / Tecnología | Verificación QA (AWS Academy) | Verificación PROD (AWS Academy) | Estado |
|---|---|---|---|---|---|
| REQ-01 | Mono Repo | Gestión unificada mediante Nx | `nx graph` sin ciclos; `nx affected` solo construye lo impactado | `main` compila hermético; caché remoto ≥ 70% | ⏳ En curso |
| REQ-02 | Lenguajes & Frameworks | Java 21 + Spring Boot, Go 1.27, Node 22 + TS, Python 3.12 | Tests de los 4 runtimes en CI | Imágenes multi-arquitectura de los 4 runtimes en EKS | ⏳ En curso |
| REQ-03 | Multiplataforma | Web (`apps/web`: cliente y comercio), Mobile, Desktop (Roles y Permisos) | E2E por rol con accesos denegados verificados | Web, emulador móvil y desktop contra el NLB de PROD | 🔴 Pendiente |
| REQ-04 | Microservicios | 13 servicios independientes (mínimo 10, ADR-016) | Servicios del hito desplegados por separado | 13 Helm releases independientes | 🔴 Pendiente |
| REQ-05 | Seguridad | JWT RS256 emitidos por Amazon Cognito (`tenant_id` agregado por una Lambda Pre Token Generation) y validados en Kong OSS con la clave pública fija del pool (ADR-014); RBAC por claims, rate limiting y CORS en Kong, NetworkPolicy IMDS, acceso a datos por port-forward; Cloudflare opcional con dominio propio | ZAP baseline sin High; 429 al exceder límite | Solo Kong expuesto en el NLB; datos sin acceso externo | ⏳ En curso |
| REQ-06 | AWS & PaaS | AWS + Strapi (Headless CMS) en EKS | Webhook Strapi invalida caché < 1 s | Catálogo desde Strapi vía gateway | 🔴 Pendiente |
| REQ-07 | DevOps & CI/CD | GitHub Actions con `nx affected`, flujo `feat/* → qa → main`, publicación a ECR | PR a `qa` bloqueado si falla lint/test/build | PR `qa → main` con aprobación; imágenes con tag de release | 🔴 Pendiente |
| REQ-08 | Testing | Unit Testing, Load Testing (k6/JMeter) en CI/CD | Cobertura ≥ 80% en `domain`; k6 smoke | k6 ≈ 50 RPS contra el NLB, errores < 0,1% | ⏳ En curso |
| REQ-09 | Contenedores | Docker Multi-stage + AWS ECR | Go < 25 MB, Java < 220 MB, Trivy sin críticos | Escaneo ECR on-push; retención 5 imágenes | 🔴 Pendiente |
| REQ-10 | Principios de Diseño | SOLID, DRY, KISS, YAGNI, Encapsulación, GRASP | Reglas de arquitectura en cada PR | `main` sin violaciones | 🟢 Requerimiento activo |
| REQ-11 | Bases de Datos | 1 RDS PostgreSQL con 13 esquemas aislados por rol (11 cuando BM-64 retire `billing` y `merchant`) + DynamoDB + Redis | Verificación devuelve todos los esquemas (13 hoy, 11 tras BM-64); aislamiento entre roles | Los 11 servicios con base relacional, cada uno con credencial propia; respaldos activos | 🔴 Pendiente |
| REQ-12 | Servicios AWS Core | EKS, RDS, DynamoDB, Lambda, Athena (LabRole); secretos como Kubernetes Secrets | `terraform plan` sin drift; EKS, RDS, DynamoDB operativos | Además Lambda y consulta Athena operativas | 🔴 Pendiente |
| REQ-13 | IaC | Terraform modular: pila persistente + pila efímera, backend S3 | validate/tflint/checkov; apply < 45 min; destroy sin huérfanos | Apply con NAT y NLB; destroy sin huérfanos | 🔴 Pendiente |
| REQ-14 | API Gateway | Kong DB-less en EKS (JWT, rate limiting, enrutamiento) | 401/403 vía port-forward | 401/403 vía NLB; latencia añadida p95 < 10 ms | 🔴 Pendiente |
| REQ-15 | Comunicaciones | gRPC, Kafka (Strimzi), RabbitMQ, WebSockets, MQTT (Mosquitto), REST, GraphQL | Pruebas de contrato; brokers operativos | HU-01 p99 < 1 s; HU-02 p95 < 300 ms; lag Kafka < 1.000 | 🔴 Pendiente |
| REQ-16 | Arquitecturas | Microservicios, Hexagonal, Event-Driven, CQRS | ArchUnit; outbox publica eventos | Proyección de lectura p95 < 500 ms | 🟢 Requerimiento activo |
| REQ-17 | Monitoreo | Prometheus + Grafana, Sentry, Site24x7 | Dashboards como código, métricas visibles | Dashboards SLO en demo; Sentry; Site24x7 contra el NLB | 🔴 Pendiente |
| REQ-18 | Alta Disponibilidad | 2 AZ (mínimo de EKS), réplicas + PDB, readiness probes | Subredes y nodos en 2 AZ; pods se recuperan solos | Pod/nodo caído durante k6 sin 5xx sostenidos | 🔴 Pendiente |
| REQ-19 | On-Premise Backup | `pg_dump` a S3 y descarga al equipo local (on-premise simulado) | CronJob genera dump en S3 | Dump previo a destroy restaurado en local | 🔴 Pendiente |
| REQ-20 | Automatización | n8n en EKS: HU-03 (reporte diario con las ventas de `reporting-service`) y, opcional, el alta de tiendas | HU-03 con WhatsApp sandbox | Workflows importados desde el pipeline y ejecutados | 🔴 Pendiente |
| REQ-21 | Documentación | OpenAPI/Swagger, Conventional Commits, READMEs, ADRs | commitlint y Spectral en CI | Swagger publicado por Kong; EVIDENCE.md al día | 🔴 Pendiente |
| REQ-22 | Orquestación | AWS EKS con Managed Node Group + HPA + Cluster Autoscaler | HPA y metrics-server desplegados | HPA escala order-command-service de 2 a 3 réplicas bajo la carga de k6; nodos 3→4 | 🔴 Pendiente |
| REQ-23 | Directorio Activo | Amazon Cognito User Pool (pila persistente) con grupos como claims y MFA TOTP para `GLOBAL_ADMIN`; federación con AD (SAML con AD FS u OIDC) documentada (ADR-014) | Tokens con grupos como claims | Login admin con grupos y MFA | ⏳ En curso |
| REQ-24 | Backups DB | Respaldos automáticos RDS + `pg_dump` diario y previo a destroy | Backups RDS y PITR DynamoDB habilitados | Restauración del dump verificada | 🔴 Pendiente |
| REQ-25 | IA / VLM | Integración con LLM/VLM en flujos del sistema | Precisión ≥ 90% en dataset | OCR y verificación de foto en flujo en vivo | 🔴 Pendiente |
