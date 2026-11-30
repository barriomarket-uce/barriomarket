BarrioMarket / LocalDelivery Engine

Propuesta de Arquitectura y Acta de Constitución Técnica (Architecture Proposal & Technical Charter)

Oficina de Arquitectura Empresarial — CTO Office

17 de noviembre de 2026 — Versión 1.1

Tabla de Contenidos

# Control del Documento

| **Campo** | **Valor** |
| --- | --- |
| Código del documento | BM-ARCH-PROP-001 |
| Versión | 1.1 (Línea base aprobable + Perfil AWS Academy) |
| Fecha de emisión | 17/11/2026 |
| Clasificación | Interno — Ingeniería |
| Autor | Enterprise Software Architect / CTO Office |
| Fuentes de verdad | docs/BarrioMarket Vision And Architecture.pdf; docs/requirements.md (REQ-01 … REQ-25) |
| Documentos derivados | docs/PROGRESS.md, docs/evidence/EVIDENCE.md, ADRs en docs/adr/, contratos en libs/contracts/, artefactos del Anexo C |
| Ciclo de revisión | Por hito de arquitectura o al cerrar cada épica [REQ-XX] |

## Historial de Versiones

| **Versión** | **Fecha** | **Cambio** | **Responsable** |
| --- | --- | --- | --- |
| 0.1 | 03/11/2026 | Documento de visión, actores, HU y DDD inicial | Arquitectura de Negocio |
| 0.5 | 10/11/2026 | Matriz formal de 25 requerimientos técnicos | Ingeniería de Requerimientos |
| 1.0 | 17/11/2026 | Propuesta de arquitectura integral y Acta de Constitución Técnica | CTO Office |
| 1.1 | 17/11/2026 | Perfil de Ejecución y Despliegue Efímero en AWS Academy (Capítulo 13, Anexo C), columna de equivalencias en la matriz REQ, ADR-013 | CTO Office / DevOps Lead |

## Convenciones

* Los identificadores REQ-XX refieren a la matriz docs/requirements.md.
* Los identificadores HU-XX refieren a las historias de usuario BDD del documento de visión.
* Los identificadores ADR-XXX refieren a registros de decisión de arquitectura que se versionan en docs/adr/.
* Los términos MUST / SHOULD / MAY se interpretan según RFC 2119 (DEBE / DEBERÍA / PUEDE).
* **Perfil Objetivo** designa la arquitectura de producción ideal (Capítulos 1–12); **Perfil AWS Academy** designa la adaptación ejecutable en AWS Academy Learner Lab (Capítulo 13 y Anexo C).

# 1. Resumen Ejecutivo y Acta de Constitución del Proyecto (Project Charter)

## 1.1 Propósito del Documento

Este documento constituye la línea base arquitectónica y el acta de constitución técnica de **BarrioMarket / LocalDelivery Engine**, una plataforma multi-tenant y de marca blanca para la logística de última milla y el comercio local en Ecuador. Formaliza las decisiones de diseño, la trazabilidad completa de los 25 requerimientos técnicos, los contratos de integración y el plan de verificación con el que los equipos de ingeniería, infraestructura y producto construirán el sistema dentro de un monorepo Nx políglota desplegado sobre AWS.

## 1.2 Problema de Negocio

El mercado de delivery se encuentra concentrado en pocas plataformas transnacionales que aplican comisiones de entre el **20% y el 35% por transacción**. Para el sector de alimentos y bebidas, que opera con márgenes netos de un solo dígito, esta estructura de costos es extractiva: el comercio pierde rentabilidad, pierde la propiedad de los datos de sus clientes, diluye su marca y queda sin autonomía operativa sobre sus repartidores y tiempos de entrega.

## 1.3 Justificación Económica: Tarifa Plana / Comisión Justa

BarrioMarket sustituye el modelo extractivo por dos esquemas de monetización seleccionables por cada tenant:

| **Esquema** | **Mecánica** | **Público objetivo** |
| --- | --- | --- |
| **Tarifa plana SaaS** | Suscripción mensual fija por tenant según plan (pedidos ilimitados, flota propia) | Comercios con volumen estable y flota propia |
| **Comisión justa** | Porcentaje acotado por transacción (banda objetivo 5%–8%) que cubre infraestructura, pasarela y soporte | Comercios pequeños sin flota, con demanda variable |

**Análisis comparativo de margen por pedido (ticket promedio USD 15,00, margen bruto del comercio 30%):**

| **Concepto** | **Plataforma oligopólica (30%)** | **BarrioMarket comisión justa (7%)** | **BarrioMarket tarifa plana (USD 79/mes, 1.200 pedidos)** |
| --- | --- | --- | --- |
| Margen bruto del comercio | USD 4,50 | USD 4,50 | USD 4,50 |
| Costo de intermediación por pedido | USD 4,50 | USD 1,05 | USD 0,066 |
| Margen resultante | **USD 0,00** | **USD 3,45** | **USD 4,43** |
| Propiedad de datos del cliente | Plataforma | Comercio | Comercio |

La viabilidad del modelo depende de un costo unitario de infraestructura bajo, lo que justifica arquitectónicamente: (a) autoescalado JIT con Karpenter, instancias Spot y ARM Graviton (ahorro proyectado de 20%–40% de cómputo frente a Cluster Autoscaler), (b) delegación de la facturación SRI a proveedores API-First para evitar meses de desarrollo propio, y (c) un monorepo con ejecución afectada (nx affected) que minimiza el costo de CI.

## 1.4 Objetivos de Ingeniería (SMART)

| **ID** | **Objetivo** | **Métrica** | **Umbral** | **Medición** |
| --- | --- | --- | --- | --- |
| OBJ-01 | Disponibilidad del núcleo transaccional | Uptime mensual de Order, Fleet, Payment y Gateway | **≥ 99,99%** (≤ 4,38 min/mes de indisponibilidad) | SLO en Prometheus + sondas externas Site24x7 |
| OBJ-02 | Latencia de tracking GPS | p95 entre publicación MQTT del repartidor y render WebSocket en el cliente | **< 300 ms** | Trazas OpenTelemetry con timestamp de origen |
| OBJ-03 | Latencia de asignación | p99 entre evento order-ready-topic y propuesta MQTT al repartidor | **< 1 s** | Histograma dispatch\_assignment\_seconds |
| OBJ-04 | Concurrencia del motor Go | Conexiones persistentes de repartidores por réplica | **≥ 20.000** con < 2 GiB RAM | Prueba k6 de soak (MQTT/WS) |
| OBJ-05 | Throughput de pedidos | Pedidos creados por segundo sostenidos en pico | **≥ 500 RPS** con error < 0,1% | Prueba k6 de stress en QA |
| OBJ-06 | Elasticidad | Tiempo desde pod Pending hasta nodo Ready | **< 60 s** | Métricas de Karpenter |
| OBJ-07 | Cumplimiento SRI | Comprobantes transmitidos en tiempo real tras DELIVERED | **100%**, p95 < 5 s a estado RECIBIDA | Métrica billing\_invoice\_submit\_seconds |
| OBJ-08 | Recuperación ante desastres | RPO / RTO de bases transaccionales | **RPO ≤ 5 min / RTO ≤ 30 min** | Simulacro trimestral de restauración |

## 1.5 Alcance

**Dentro del alcance (MVP + Fase 2):** registro y gestión de tenants; catálogo e inventario vía Headless CMS; carrito, checkout y pedidos con CQRS; pagos; asignación algorítmica concurrente de repartidores; tracking en tiempo real; facturación electrónica SRI vía ACL; notificaciones multicanal y reportes diarios por WhatsApp con n8n; IA/VLM para OCR de catálogos y verificación de fotos de entrega; infraestructura AWS completa con Terraform; CI/CD, observabilidad, pruebas de carga y respaldos on-premise.

**Fuera del alcance de esta línea base:** expansión multi-país (otras autoridades tributarias), marketplace de crédito para comercios, planificación de rutas multi-parada con optimización VRP completa (se deja preparado el puerto de dominio), y programas de lealtad tokenizados.

## 1.6 Matriz de Actores

| **Actor** | **Interfaz / Plataforma** | **Canal y Protocolo** | **Responsabilidades clave** | **Rol JWT (claims.role)** |
| --- | --- | --- | --- | --- |
| **Cliente Final** | App móvil iOS/Android (Flutter) y Web App (Next.js) | REST (CRUD), WebSockets (tracking en vivo), Push (FCM/APNs) | Explorar catálogo, gestionar carrito, pagar (fiat/crypto), seguir el pedido en tiempo real, recibir RIDE por email | CUSTOMER |
| **Comercio (Tenant)** | Web App y Desktop (Electron con acceso a impresoras térmicas) | GraphQL (inventario, reportes), WebSockets (alertas de pedidos), TCP/IP ESC/POS (impresoras) | Gestionar catálogo en CMS, aceptar pedidos, fijar tiempos de preparación, consultar métricas y facturación | TENANT\_OWNER, TENANT\_STAFF |
| **Repartidor (Courier)** | App móvil nativa (Flutter / Kotlin / Swift) | MQTT 5 (telemetría ligera), WebSockets, gRPC-Web hacia el motor Go | Aceptar viajes, transmitir GPS cada 5 s, gestionar ciclo de vida de la entrega y prueba fotográfica | COURIER |
| **Administrador Global** | Dashboard Desktop / Web Admin | GraphQL (mutaciones complejas), SSO con Amazon Cognito federado a Active Directory | Alta y suspensión de tenants, auditoría de transacciones y comisiones, resolución de disputas, monitoreo 24/7 | GLOBAL\_ADMIN |
| **Sistemas externos** | SRI vía proveedor (Factuplan/Invoka/Cipherbyte), WhatsApp Cloud API, pasarelas de pago, LLM/VLM | REST + Webhooks firmados (HMAC) | Autorización tributaria, mensajería, cobro, inferencia de IA | Credenciales M2M (client\_credentials) |

## 1.7 Interesados (Stakeholders) y Matriz RACI

| **Actividad** | **CTO / Arquitecto** | **Tech Lead Backend** | **Tech Lead Go** | **DevOps / SRE** | **QA Lead** | **Product Owner** |
| --- | --- | --- | --- | --- | --- | --- |
| Decisiones de arquitectura (ADR) | **A** | R | R | C | I | C |
| Microservicios Java (Order, Payment, Inventory) | C | **A/R** | I | C | C | I |
| Motor de asignación y tracking (Go) | C | I | **A/R** | C | C | I |
| Infraestructura Terraform / EKS | A | I | I | **R** | I | I |
| Pipeline CI/CD y calidad | C | R | R | **A/R** | R | I |
| Plan de pruebas y criterios de aceptación | C | C | C | C | **A/R** | R |
| Integración SRI y cumplimiento | A | R | I | C | R | **R** |

R = Responsable, A = Aprobador, C = Consultado, I = Informado.

## 1.8 Hitos del Proyecto

| **Hito** | **Entregable verificable** | **Requerimientos cubiertos** |
| --- | --- | --- |
| H0 — Fundación | Monorepo Nx, convenciones, CI base, ADR-001…ADR-010 | REQ-01, REQ-07, REQ-10, REQ-21 |
| H1 — Plataforma | Terraform VPC Multi-AZ, EKS + Karpenter, RDS, ECR, Secrets Manager | REQ-09, REQ-12, REQ-13, REQ-18, REQ-22 |
| H2 — Núcleo transaccional | Auth/Tenant, Catalog, Order Command/Query, Payment, API Gateway | REQ-02, REQ-04, REQ-05, REQ-11, REQ-14, REQ-16, REQ-23 |
| H3 — Logística en tiempo real | Fleet Dispatch Engine (Go), Tracking, MQTT/WS (HU-01, HU-02) | REQ-15, REQ-16 |
| H4 — Cumplimiento y automatización | Billing SRI ACL, Notification, n8n (HU-03), IA/VLM | REQ-06, REQ-20, REQ-25 |
| H5 — Operación productiva | Observabilidad, pruebas de carga, backups on-premise, clientes multiplataforma | REQ-03, REQ-08, REQ-17, REQ-19, REQ-24 |

## 1.9 Supuestos, Restricciones y Riesgos Principales

| **Tipo** | **Descripción** | **Mitigación** |
| --- | --- | --- |
| Restricción | Todo el código reside en un único monorepo Nx | Límites de módulo con @nx/enforce-module-boundaries y tags por dominio |
| Restricción | Base de datos por microservicio (mín. 11 + Redis) | Esquemas aislados y credenciales IAM por servicio |
| Supuesto | Los tenants poseen RUC activo y certificado .p12 vigente | Validación en onboarding y alerta 30 días antes de vencimiento |
| Riesgo alto | Indisponibilidad del SRI en horas pico tributarias | ACL con estado PENDING\_AUTHORIZATION y reintentos delegados al proveedor |
| Riesgo alto | Interrupción de instancias Spot durante pico | Spot solo para cargas tolerantes; núcleo en On-Demand con PDB |
| Riesgo medio | Conectividad intermitente de repartidores | MQTT QoS 1 con sesiones persistentes y buffer local en la app |
| Riesgo medio | Costo de Transit Gateway prematuro | Inicio con VPC Peering; umbral de migración formalizado (Capítulo 8) |

## 1.10 Criterios de Éxito y Aprobación del Acta

El proyecto se considera técnicamente constituido cuando: (1) este documento es aprobado por el CTO y el Product Owner; (2) el monorepo y el pipeline base compilan de forma hermética con nx affected:build y nx affected:test; (3) docs/PROGRESS.md existe y registra el estado de cada [REQ-XX]; (4) la infraestructura del entorno QA es reproducible desde cero con terraform apply en menos de 45 minutos; y (5) el Perfil AWS Academy completa un ciclo apply → validación → destroy sin recursos huérfanos y dentro del presupuesto definido en el Capítulo 13.

# 2. Matriz de Trazabilidad Integral de Requerimientos (REQ-01 a REQ-25)

La siguiente matriz correlaciona cada requerimiento con el componente técnico responsable, el patrón aplicado, la justificación de ingeniería y los criterios de verificación objetivos en QA y Producción. La última columna indica la equivalencia entre la **Producción Ideal** (Perfil Objetivo) y el **Perfil AWS Academy** del Capítulo 13; “Sin cambios” significa que el requerimiento se cumple de forma idéntica en ambos perfiles.

| **ID** | **Requerimiento** | **Componente técnico** | **Patrón / Tecnología aplicada** | **Justificación de ingeniería** | **Verificación QA** | **Verificación PROD** | **Equivalencia Producción Ideal → Perfil AWS Academy** |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **REQ-01** | Mono Repo | Workspace Nx raíz (nx.json, apps/, libs/) | Monorepo con grafo de dependencias, caché remoto, @nx-go/nx-go, @nx/node, @nxlv/python, @jnxplus/nx-maven | Refactorizaciones atómicas entre dominios, versiones únicas de contratos y builds incrementales | nx graph sin ciclos; nx affected:build ejecuta solo proyectos impactados | Hit-rate de caché remoto ≥ 70% en pipeline main | Sin cambios: mismo monorepo y caché remoto |
| **REQ-02** | Lenguajes & Frameworks | Order/Payment/Inventory (Java 21 + Spring Boot 3.3), Fleet/Tracking (Go 1.23), Billing ACL/BFF (Node 22 + TS), IA/Reportes (Python 3.12) | Políglota por idoneidad: JVM para transacciones ACID, Go para concurrencia, TS para integraciones, Python para IA | Cada lenguaje se asigna al problema que resuelve mejor; los contratos .proto/Avro unifican la interoperabilidad | Compilación y tests de cada runtime en CI | Imágenes firmadas por runtime en ECR con SBOM | Sin cambios: mismos runtimes e imágenes multi-arquitectura |
| **REQ-03** | Multiplataforma | apps/web-customer (Next.js), apps/mobile-customer y apps/mobile-courier (Flutter), apps/desktop-merchant (Electron), apps/web-admin | RBAC por claims JWT + BFF por canal | Cada actor opera en un dispositivo y protocolo distinto | Matriz E2E (Playwright/Flutter integration) por rol con accesos denegados verificados | Telemetría de errores Sentry por plataforma; crash-free sessions ≥ 99,5% | Sin cambios funcionales; demo con web, emulador móvil y desktop |
| **REQ-04** | Microservicios (≥ 10) | 16 microservicios independientes (Capítulo 3.3) | Microservicios por Bounded Context, despliegue independiente | Aislamiento de fallos: la caída de Reporting no afecta Order ni Fleet | Cada servicio con pipeline, imagen y Helm chart propios; prueba de caos que mata un servicio no crítico | 16 Deployments independientes en EKS con versiones semánticas distintas | Los mismos 16 microservicios, 1 réplica cada uno (HPA 1–3 en servicios de demostración) |
| **REQ-05** | Seguridad | Cloudflare WAF, API Gateway, Bastion EC2 (SSM), Auth Service | Defensa en profundidad, JWT RS256, Rate Limiting por token/IP | Superficie expuesta mínima; tokens verificables sin consultar la base de usuarios | OWASP ZAP baseline sin hallazgos High; prueba de 429 al exceder límite | Reglas WAF administradas activas; rotación de claves JWKS cada 90 días | Cloudflare WAF y bastion EC2 → rate limiting y JWT en Kong; acceso a datos por kubectl port-forward |
| **REQ-06** | AWS & PaaS | AWS + Strapi (Headless CMS) autoalojado en EKS con RDS; Supabase opcional para storage de prototipos | PaaS para capacidades no diferenciadoras | Evitar construir un panel de administración de catálogo desde cero | Webhook de Strapi invalida caché Redis en < 1 s | Disponibilidad CMS ≥ 99,9% | Strapi en EKS con esquema catalog en la RDS única |
| **REQ-07** | DevOps & CI/CD | GitHub Actions + Nx Cloud | nx affected sobre base origin/main, despliegue GitOps a EKS | CI proporcional al cambio, no al tamaño del repo | PR bloqueado si fallan lint, test o build afectados | Tiempo medio de pipeline < 12 min; frecuencia de despliegue diaria | Sin cambios en CI; publicación a ECR por workflow\_dispatch con credenciales temporales del laboratorio |
| **REQ-08** | Testing | JUnit 5 + Testcontainers, go test -race, Jest, Pytest, k6, JMeter | Pirámide de pruebas + pruebas de carga en CI | Detectar regresiones de rendimiento antes de producción | Cobertura ≥ 80% en domain; k6 smoke en cada merge | k6 stress nocturno contra staging con umbrales del Capítulo 12 | k6 500 RPS → k6 smoke y carga reducida (≈ 50 RPS) en AWS; JMeter y k6 completos en local |
| **REQ-09** | Contenedores | Dockerfiles multi-stage por app; Amazon ECR | Multi-stage, distroless/alpine, BuildKit --mount=type=cache | Imágenes delgadas, builds rápidos, menor superficie de ataque | Imagen Go < 25 MB, Java < 220 MB; Trivy sin CVE críticos | Escaneo ECR on-push habilitado; política de retención de imágenes | Sin cambios; ECR en la pila persistente con retención de 5 imágenes |
| **REQ-10** | Principios de Diseño | Todo el código | SOLID, DRY, KISS, YAGNI, Encapsulación, GRASP | Mantenibilidad a escala de ~50 servicios | ArchUnit (Java) y go-arch-lint validan dependencias de capas | Revisión de ADR y deuda técnica por sprint | Sin cambios |
| **REQ-11** | Bases de Datos | 13 almacenes dedicados + Redis Cluster (Capítulo 7) | Database per Service | Elimina acoplamiento por datos compartidos | Ningún servicio posee credenciales de otra BD (test de IAM) | Inventario de BDs en Terraform state; alarmas por BD | 13 almacenes dedicados → 1 RDS db.t4g.micro con 13 esquemas aislados por rol + DynamoDB + Redis in-cluster |
| **REQ-12** | Servicios AWS Core | EKS, RDS PostgreSQL, DynamoDB, Lambda, Athena, Secrets Manager | Servicios gestionados | Reducir carga operativa del equipo | terraform plan sin drift | AWS Config conforme; Lambda de archivado y consultas Athena operativas | EKS (LabRole), RDS Single-AZ, DynamoDB, Lambda y Athena; Secrets Manager → Kubernetes Secrets |
| **REQ-13** | IaC | infra/terraform/modules/\* y infra/terraform/envs/{qa,prod} | Terraform modular con backend S3 + bloqueo DynamoDB | Reproducibilidad y revisión por PR | terraform validate, tflint, checkov en CI | Despliegues solo vía pipeline con aprobación manual | Sin cambios de herramienta; entornos academy-persistent y academy-ephemeral (apply/destroy por ciclo) |
| **REQ-14** | API Gateway | Kong Gateway (Ingress en EKS) detrás de AWS NLB y Cloudflare | Gateway perimetral con plugin JWT, rate limiting y enrutamiento | Punto único de entrada, terminación TLS y políticas transversales | Rutas sin token responden 401; token de rol incorrecto responde 403 | Latencia añadida del gateway p95 < 10 ms | Kong detrás de 1 NLB, sin Cloudflare |
| **REQ-15** | Comunicaciones | gRPC, Kafka (MSK), RabbitMQ (Amazon MQ), WebSockets, MQTT (EMQX), REST, GraphQL | Comunicación híbrida según necesidad (Capítulo 6) | Cada protocolo se elige por latencia, garantía de entrega y tipo de cliente | Pruebas de contrato (buf breaking, Pact) | Métricas de lag Kafka < 1.000 mensajes; colas RabbitMQ sin DLQ crecientes | MSK → Kafka Strimzi; Amazon MQ → RabbitMQ Operator; EMQX → Mosquitto; Schema Registry → Apicurio |
| **REQ-16** | Arquitecturas | Order (CQRS + Event-Driven), todos los servicios (Hexagonal) | Microservicios, Hexagonal, Event-Driven, CQRS | Separación de lectura/escritura y núcleo de dominio independiente de infraestructura | ArchUnit: domain no importa adapters ni Spring | Proyección de lectura con retraso p95 < 500 ms | Sin cambios; lectura CQRS en esquema order\_read en lugar de Elasticsearch |
| **REQ-17** | Monitoreo | kube-prometheus-stack, Grafana, Sentry, Site24x7 | Observabilidad de 3 pilares (métricas, logs, trazas) + sondas externas | Detección temprana y SLO medibles | Dashboards y alertas desplegados como código | Alertas SLO burn-rate enrutadas a guardia 24/7 | kube-prometheus-stack reducido (retención 6 h, sin Alertmanager); Sentry plan gratuito; Site24x7 solo el día final |
| **REQ-18** | Alta Disponibilidad | VPC Multi-AZ (3 AZ), EKS + Karpenter, RDS Multi-AZ, MSK 3 brokers | Redundancia por zona, PDB, topology spread | Uptime 99,99% en horas pico | Prueba de caída de una AZ simulada (FIS) sin pérdida de pedidos | Uptime mensual ≥ 99,99% | 3 AZ + Karpenter → 2 AZ (mínimo de EKS), 1 NAT, RDS Single-AZ; HA demostrada a nivel de pod (réplicas y PDB) |
| **REQ-19** | On-Premise Backup | AWS Site-to-Site VPN + Storage Gateway / réplica lógica a servidor on-premise | Regla 3-2-1 de respaldo | Soberanía de datos y continuidad ante fallo regional | Restauración desde on-premise en entorno aislado | Copia diaria verificada por checksum | VPN Site-to-Site + Storage Gateway → CronJob pg\_dump a S3 y descarga al equipo local (simulación on-premise) |
| **REQ-20** | Automatización | n8n en EKS con BD propia | Orquestación visual de flujos de negocio | Flujos cambiantes sin redeploy de microservicios | Workflow HU-03 ejecutado en QA con WhatsApp sandbox | Ejecuciones exitosas ≥ 99% diarias | n8n en modo regular (1 pod) con esquema n8n en la RDS |
| **REQ-21** | Documentación | OpenAPI 3.1 (springdoc / swag / tsoa), README por app, ADRs | Docs-as-code, Conventional Commits | Onboarding rápido y contratos explícitos | commitlint en CI; Spectral lint de OpenAPI | Portal de APIs publicado en cada release | Sin cambios; se añade docs/evidence/EVIDENCE.md |
| **REQ-22** | Orquestación | Amazon EKS con HPA + KEDA + Karpenter | Autoescalado en dos niveles (pods y nodos) | Elasticidad ante picos de almuerzo/cena | HPA escala de 2 a 20 réplicas en prueba k6 | Escalado automático sin intervención en picos | HPA + KEDA + Karpenter → HPA con metrics-server; Managed Node Group 2–4 nodos con escalado manual |
| **REQ-23** | Directorio Activo | Amazon Cognito federado (SAML/OIDC) con AD para administradores | Identidad federada y SSO | Gobierno corporativo de accesos administrativos | Login SSO de admin y emisión de grupos como claims | Desactivación en AD revoca acceso en < 15 min | Cognito federado con AD → Cognito User Pool si el laboratorio lo habilita; la federación con AD solo se documenta |
| **REQ-24** | Backups DB | AWS Backup (RDS PITR, snapshots DynamoDB, EBS) | Planes de respaldo programados con retención | RPO ≤ 5 min y cumplimiento | Restauración PITR verificada en QA | Reporte mensual de cumplimiento de AWS Backup | AWS Backup PITR 35 días → respaldos automáticos RDS de 1 día + pg\_dump diario y previo a cada destroy |
| **REQ-25** | IA / VLM | ai-vision-service (Python) + flujos n8n | Puerto de IA desacoplado (adapter a proveedor LLM/VLM) | OCR de catálogos y verificación de fotos de entrega | Dataset de validación con precisión ≥ 90% | Tasa de revisión manual < 10% de entregas | Sin cambios; inferencia LLM/VLM vía API externa (costo fuera del crédito AWS) |

# 3. Modelado de Dominio y Contextos Delimitados (DDD)

## 3.1 Subdominios Estratégicos

| **Subdominio** | **Tipo** | **Justificación** |
| --- | --- | --- |
| Asignación y logística de última milla | **Core** | Ventaja competitiva: emparejamiento espacio-temporal en tiempo real |
| Gestión de pedidos | **Core** | Corazón transaccional; reglas de estado y cobro |
| Facturación tributaria SRI | **Genérico (delegado)** | Obligatorio pero no diferenciador; se compra a un proveedor autorizado |
| Catálogo e inventario | **Soporte** | Necesario; se apoya en Headless CMS |
| Identidad y tenants | **Genérico** | Resuelto con Cognito y federación AD |
| Notificaciones y automatización | **Soporte** | Orquestado con n8n |

## 3.2 Bounded Contexts

### 3.2.1 Auth & Tenant Context

* **Responsabilidad:** identidad, autenticación, emisión de JWT RS256, ciclo de vida de tenants (alta, plan, suspensión), roles y permisos.
* **Agregados:** Tenant (raíz; TenantId, Ruc, Plan, Status), UserAccount, RoleAssignment.
* **Objetos de valor:** Ruc (13 dígitos con validación módulo 11), Email, PlanTier.
* **Invariantes:** un tenant SUSPENDED no puede recibir pedidos; un TENANT\_STAFF solo opera dentro de su tenant\_id.
* **Eventos publicados:** TenantRegistered, TenantSuspended, TenantPlanChanged.
* **Persistencia:** PostgreSQL auth\_tenant\_db; identidades en Amazon Cognito.

### 3.2.2 Core Order Context

* **Responsabilidad:** carrito, checkout, máquina de estados del pedido y proyecciones de lectura (CQRS).
* **Agregado raíz:** Order (OrderId, TenantId, CustomerId, List<OrderLine>, Money total, OrderStatus, DeliveryAddress).
* **Máquina de estados:** CREATED → PAID → ACCEPTED → PREPARING → READY\_FOR\_PICKUP → ASSIGNED → IN\_TRANSIT → DELIVERED con ramas CANCELLED y REJECTED.
* **Invariantes:** total = Σ(líneas) + envío − descuentos; solo se puede cancelar antes de IN\_TRANSIT; transición a READY\_FOR\_PICKUP exige ACCEPTED/PREPARING.
* **Eventos publicados (Kafka):** OrderCreated, OrderPaid, OrderAccepted, OrderReadyForPickup (order-ready-topic), OrderDelivered, OrderCancelled.
* **Persistencia:** escritura en PostgreSQL order\_write\_db con Transactional Outbox; lectura en Elasticsearch order\_read\_idx + Redis.

### 3.2.3 Fleet & Routing Context

* **Responsabilidad:** disponibilidad de repartidores, índice geoespacial, asignación concurrente (HU-01), tracking (HU-02), cálculo de ETA.
* **Agregados:** Courier (CourierId, VehicleType, Availability), Trip (TripId, OrderId, CourierId, TripStatus, Route).
* **Objetos de valor:** GeoPoint (lat/lon WGS84), Distance, Eta.
* **Invariantes:** un repartidor tiene como máximo un Trip activo (configurable a lote en Fase 2); una propuesta expira en 20 s y se reasigna al siguiente candidato.
* **Eventos publicados:** CourierAssigned, TripStarted, CourierLocationUpdated (stream interno), TripCompleted.
* **Persistencia:** Redis Geo (estado caliente), PostgreSQL fleet\_db (repartidores y viajes), DynamoDB tracking\_history (rutas).

### 3.2.4 Catalog & Inventory Context

* **Responsabilidad:** menús, productos, precios, disponibilidad y stock por tenant.
* **Agregados:** Product (Sku, TenantId, Price, Availability), StockItem (Sku, Quantity, ReservedQuantity).
* **Invariantes:** no se puede reservar más que Quantity − ReservedQuantity; precio > 0.
* **Integración:** Strapi como fuente editorial; webhooks invalidan y reconstruyen caché Redis catalog:{tenantId}.
* **Eventos:** ProductPublished, ProductOutOfStock, StockReserved, StockReleased.
* **Persistencia:** PostgreSQL catalog\_db (Strapi), PostgreSQL inventory\_db.

### 3.2.5 Billing & SRI Context (Ecuador)

* **Responsabilidad:** generación de comprobantes electrónicos y su ciclo de autorización a través de la Capa Anticorrupción.
* **Agregado:** ElectronicInvoice (InvoiceId, OrderId, TenantRuc, AccessKey de 49 dígitos, SriStatus, RideUrl, XmlUrl).
* **Estados:** DRAFT → SUBMITTED → RECEIVED → AUTHORIZED | REJECTED | PENDING\_AUTHORIZATION.
* **Eventos consumidos:** OrderDelivered. **Publicados:** InvoiceAuthorized, InvoiceRejected.
* **Persistencia:** PostgreSQL billing\_db; XML y RIDE en S3 con cifrado SSE-KMS.

### 3.2.6 Notification & Events Context

* **Responsabilidad:** comunicación asíncrona hacia el exterior (email, push, WhatsApp, SMS) y disparo de workflows n8n.
* **Modelo:** NotificationRequest, Template, DeliveryAttempt; suscriptor pasivo de Kafka.
* **Persistencia:** DynamoDB notification\_log; n8n con PostgreSQL n8n\_db.

### 3.2.7 Contextos de Soporte Adicionales

| **Contexto** | **Responsabilidad** | **Persistencia** |
| --- | --- | --- |
| Payment | Autorización y captura de pagos fiat/crypto, conciliación de comisiones | PostgreSQL payment\_db |
| Reporting & Analytics | Ventas diarias, comisiones, KPIs por tenant (GraphQL) | PostgreSQL reporting\_db + S3/Athena |
| AI & Vision | OCR de catálogos, verificación de fotos de entrega | DynamoDB ai\_inference\_audit |
| Merchant Operations | Horarios, tiempos de preparación, impresoras, zonas de cobertura | PostgreSQL merchant\_db |

## 3.3 Inventario de Microservicios

| **#** | **Microservicio** | **Contexto** | **Lenguaje** | **Base de datos** | **Protocolos expuestos** |
| --- | --- | --- | --- | --- | --- |
| 1 | api-gateway (Kong) | Transversal | Config. declarativa | — (config en kong\_db opcional) | HTTPS REST/GraphQL/WS |
| 2 | auth-tenant-service | Auth & Tenant | Java 21 | PostgreSQL auth\_tenant\_db | REST, gRPC (validación interna) |
| 3 | order-command-service | Core Order | Java 21 | PostgreSQL order\_write\_db | REST, Kafka producer |
| 4 | order-query-service | Core Order | Java 21 | Elasticsearch order\_read\_idx + Redis | REST, GraphQL (vía BFF) |
| 5 | payment-service | Payment | Java 21 | PostgreSQL payment\_db | REST, Kafka |
| 6 | inventory-service | Catalog & Inventory | Java 21 | PostgreSQL inventory\_db | gRPC, Kafka |
| 7 | catalog-service | Catalog & Inventory | Node 22 / TS | PostgreSQL catalog\_db (Strapi) + Redis | REST, Webhooks |
| 8 | fleet-dispatch-engine | Fleet & Routing | Go 1.23 | Redis Geo + PostgreSQL fleet\_db | gRPC, MQTT, Kafka consumer |
| 9 | tracking-service | Fleet & Routing | Go 1.23 | DynamoDB tracking\_history | WebSockets, MQTT subscriber |
| 10 | billing-sri-acl | Billing & SRI | Node 22 / TS | PostgreSQL billing\_db | REST (webhooks), Kafka |
| 11 | notification-service | Notification | Python 3.12 | DynamoDB notification\_log | Kafka consumer, RabbitMQ |
| 12 | reporting-service | Reporting | Python 3.12 | PostgreSQL reporting\_db + Athena | GraphQL |
| 13 | ai-vision-service | AI & Vision | Python 3.12 | DynamoDB ai\_inference\_audit | gRPC, RabbitMQ |
| 14 | merchant-ops-service | Merchant Ops | Java 21 | PostgreSQL merchant\_db | REST, WebSockets |
| 15 | bff-graphql | Transversal (BFF) | Node 22 / TS | — | GraphQL |
| 16 | n8n-orchestrator | Automatización | n8n | PostgreSQL n8n\_db | Webhooks, cron |

## 3.4 Context Map

![Figura 1](data:image/png;base64...)

Figura 1

## 3.5 Patrones de Integración entre Contextos

| **Relación** | **Upstream** | **Downstream** | **Patrón** | **Mecanismo** |
| --- | --- | --- | --- | --- |
| Identidad | Auth & Tenant | Todos | Open Host Service + Published Language | JWT RS256 con JWKS público; claims sub, tenant\_id, role, scope |
| Pedido listo → Asignación | Core Order | Fleet & Routing | Published Language (Avro en Schema Registry) | Kafka order-ready-topic, partición por tenant\_id |
| Reserva de stock | Inventory | Core Order | Customer/Supplier | gRPC InventoryService.Reserve con idempotency key |
| Cobro | Payment | Core Order | Customer/Supplier | REST síncrono + evento PaymentCaptured |
| Facturación | Proveedor SRI | Billing | **Anticorruption Layer** | Traductor de dominio ElectronicInvoice ↔ JSON del proveedor |
| Catálogo editorial | Strapi | Catalog | Conformist | Webhooks firmados HMAC |
| Analítica | Order, Payment | Reporting | Conformist | Consumo de eventos y proyección propia |
| Notificaciones | Order, Fleet, Billing | Notification | Event subscriber pasivo | Kafka consumer groups |

**Lenguaje ubicuo (extracto):** *Tenant* (comercio afiliado), *Trip* (viaje de entrega de un repartidor), *Dispatch* (proceso de asignación), *RIDE* (Representación Impresa del Documento Electrónico), *Clave de Acceso* (identificador de 49 dígitos del comprobante), *Pickup* (recolección en el comercio), *Drop-off* (entrega al cliente).

# 4. Diagramación de Casos de Uso y Flujos Críticos

## 4.1 Diagrama de Casos de Uso General

![Figura 2](data:image/png;base64...)

Figura 2

| **Caso de uso** | **Actor primario** | **Precondición** | **Postcondición** | **Requerimientos** |
| --- | --- | --- | --- | --- |
| UC2/UC3 Checkout y pago | Cliente | Sesión JWT CUSTOMER, tenant ACTIVE | Pedido PAID, stock reservado | REQ-05, REQ-11, REQ-16 |
| UC6 Aceptar pedido | Comercio | Pedido PAID | Pedido ACCEPTED y luego READY\_FOR\_PICKUP | REQ-03, REQ-15 |
| UC14 Asignar repartidor | Sistema | Evento order-ready-topic | Trip en PROPOSED y luego ASSIGNED | REQ-02, REQ-15, REQ-16 |
| UC9 Telemetría GPS | Repartidor | Trip en IN\_TRANSIT | Posición visible al cliente < 300 ms | REQ-15, REQ-11 |
| UC13 Factura electrónica | Sistema | Pedido DELIVERED | Comprobante AUTHORIZED y RIDE enviado | REQ-06, REQ-20 |
| UC15 Reporte diario | n8n | 23:00 hora local del tenant | Mensaje WhatsApp con reporte adjunto | REQ-20, REQ-25 |

## 4.2 HU-01 — Asignación Algorítmica Concurrente de Repartidor

**Criterio Gherkin:** *Given* un pedido cambia a READY\_FOR\_PICKUP, *When* el evento entra a order-ready-topic, *Then* el motor Go dispara goroutines que calculan distancias en paralelo sobre el índice geoespacial Redis, *And* notifica al repartidor óptimo vía MQTT en menos de 1 segundo.

![Figura 3](data:image/png;base64...)

Figura 3

## 4.3 HU-02 — Tracking GPS en Tiempo Real

**Criterio Gherkin:** *Given* un repartidor en ruta con pedido IN\_TRANSIT, *When* su app emite coordenadas cada 5 s por MQTT, *Then* el servicio de Tracking las retransmite inmediatamente al cliente por WebSocket, *And* un proceso secundario guarda el historial de forma asíncrona en NoSQL.

![Figura 4](data:image/png;base64...)

Figura 4

## 4.4 HU-03 / SRI ACL — Facturación Electrónica Ecuador y RIDE

![Figura 5](data:image/png;base64...)

Figura 5

# 5. Arquitectura de Software, Patrones de Diseño y Estándares de Código

## 5.1 Arquitectura Hexagonal (Ports & Adapters)

Todos los microservicios aplican la regla de dependencia: **adapters → ports → domain**. El dominio no conoce Spring, JPA, Kafka, Redis ni gRPC.

### 5.1.1 Estructura en Java 21 / Spring Boot 3.x (order-command-service)

apps/order-command-service/src/main/java/ec/barriomarket/order/
├── domain/
│ ├── model/ Order.java, OrderLine.java, OrderStatus.java, Money.java, OrderId.java
│ ├── event/ OrderReadyForPickup.java, OrderDelivered.java, DomainEvent.java
│ ├── service/ OrderPricingPolicy.java
│ └── exception/ InvalidOrderTransitionException.java
├── ports/
│ ├── in/ CreateOrderUseCase.java, MarkOrderReadyUseCase.java
│ └── out/ OrderRepository.java, DomainEventPublisher.java, StockReservationPort.java
├── application/ MarkOrderReadyService.java (implementa el caso de uso)
└── adapters/
 ├── in/rest/ OrderController.java, dto/
 ├── out/persistence/ OrderJpaEntity.java, SpringDataOrderRepository.java, OrderRepositoryAdapter.java
 ├── out/messaging/ OutboxEventPublisherAdapter.java
 ├── out/grpc/ InventoryGrpcAdapter.java
 └── config/ BeanConfiguration.java

**Dominio puro (Java 21, sin dependencias externas):**

package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

public final class Order {

 private static final Set<OrderStatus> READY\_ALLOWED\_FROM =
 EnumSet.of(OrderStatus.ACCEPTED, OrderStatus.PREPARING);

 private final OrderId id;
 private final String tenantId;
 private final List<OrderLine> lines;
 private OrderStatus status;
 private final List<DomainEvent> pendingEvents = new ArrayList<>();

 public Order(OrderId id, String tenantId, List<OrderLine> lines, OrderStatus status) {
 this.id = Objects.requireNonNull(id);
 this.tenantId = Objects.requireNonNull(tenantId);
 this.lines = List.copyOf(lines);
 this.status = Objects.requireNonNull(status);
 }

 public void markReadyForPickup(Instant now) {
 if (!READY\_ALLOWED\_FROM.contains(status)) {
 throw new InvalidOrderTransitionException(id, status, OrderStatus.READY\_FOR\_PICKUP);
 }
 this.status = OrderStatus.READY\_FOR\_PICKUP;
 pendingEvents.add(new OrderReadyForPickup(id.value(), tenantId, now));
 }

 public Money total() {
 return lines.stream().map(OrderLine::subtotal).reduce(Money.ZERO, Money::add);
 }

 public List<DomainEvent> pullEvents() {
 List<DomainEvent> events = List.copyOf(pendingEvents);
 pendingEvents.clear();
 return Collections.unmodifiableList(events);
 }

 public OrderId id() { return id; }
 public String tenantId() { return tenantId; }
 public OrderStatus status() { return status; }
 public List<OrderLine> lines() { return lines; }
}

**Puerto de entrada y servicio de aplicación:**

package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public interface MarkOrderReadyUseCase {
 void markReady(OrderId orderId, String tenantId);
}

package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public class MarkOrderReadyService implements MarkOrderReadyUseCase {

 private final OrderRepository repository;
 private final DomainEventPublisher publisher;
 private final Clock clock;

 public MarkOrderReadyService(OrderRepository repository, DomainEventPublisher publisher, Clock clock) {
 this.repository = repository;
 this.publisher = publisher;
 this.clock = clock;
 }

 @Override
 public void markReady(OrderId orderId, String tenantId) {
 Order order = repository.findByIdAndTenant(orderId, tenantId)
 .orElseThrow(() -> new IllegalArgumentException("Order not found: " + orderId.value()));
 order.markReadyForPickup(Instant.now(clock));
 repository.save(order);
 order.pullEvents().forEach(publisher::publish);
 }
}

La transacción (@Transactional) se declara en el adaptador de configuración, no en el dominio; DomainEventPublisher se implementa con el patrón **Transactional Outbox**, garantizando que la escritura del pedido y el registro del evento sean atómicos.

**Prueba unitaria inicial (OrderTest.java):**

package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderTest {

 private Order orderIn(OrderStatus status) {
 var line = new OrderLine("SKU-1", 2, new Money(new BigDecimal("3.50")));
 return new Order(new OrderId("ord-1"), "tenant-1", List.of(line), status);
 }

 @Test
 void marksReadyAndEmitsEventWhenAccepted() {
 Order order = orderIn(OrderStatus.ACCEPTED);
 order.markReadyForPickup(Instant.parse("2026-11-17T12:00:00Z"));
 assertThat(order.status()).isEqualTo(OrderStatus.READY\_FOR\_PICKUP);
 assertThat(order.pullEvents()).singleElement().isInstanceOf(OrderReadyForPickup.class);
 }

 @Test
 void rejectsReadyTransitionFromCreated() {
 Order order = orderIn(OrderStatus.CREATED);
 assertThatThrownBy(() -> order.markReadyForPickup(Instant.now()))
 .isInstanceOf(InvalidOrderTransitionException.class);
 }
}

### 5.1.2 Estructura en Go (fleet-dispatch-engine)

apps/fleet-dispatch-engine/
├── cmd/engine/main.go # composition root (wiring de adaptadores)
├── internal/
│ ├── domain/ courier.go, trip.go, geopoint.go, scoring.go
│ ├── ports/ inbound.go (DispatchUseCase), outbound.go (GeoIndex, OfferNotifier, TripRepository, EventPublisher)
│ ├── app/ dispatch\_service.go (fan-out/fan-in con goroutines)
│ └── adapters/
│ ├── kafka/ order\_ready\_consumer.go
│ ├── redisgeo/ geo\_index.go
│ ├── mqtt/ offer\_notifier.go
│ ├── grpcserver/ dispatch\_server.go
│ └── postgres/ trip\_repository.go
└── internal/app/dispatch\_service\_test.go

**Dominio y puertos (Go):**

// internal/domain/scoring.go
package domain

import "math"

type GeoPoint struct{ Lat, Lon float64 }

type Candidate struct {
 CourierID string
 DistanceKm float64
 ActiveLoad int
 Rating float64
}

// Score: menor es mejor. Pondera distancia, carga actual y reputación.
func Score(c Candidate) float64 {
 ratingPenalty := (5.0 - math.Min(c.Rating, 5.0)) \* 0.3
 return c.DistanceKm\*1.0 + float64(c.ActiveLoad)\*0.8 + ratingPenalty
}

// internal/ports/outbound.go
package ports

import (
 "context"

 "github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

type GeoIndex interface {
 Nearby(ctx context.Context, origin domain.GeoPoint, radiusKm float64, limit int) ([]domain.Candidate, error)
 TryLock(ctx context.Context, courierID string, ttlMs int64) (bool, error)
}

type OfferNotifier interface {
 Offer(ctx context.Context, courierID, tripID, orderID string) error
}

**Servicio de aplicación con concurrencia acotada:**

// internal/app/dispatch\_service.go
package app

import (
 "context"
 "errors"
 "sort"
 "sync"
 "time"

 "github.com/barriomarket/fleet-dispatch-engine/internal/domain"
 "github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

var ErrNoCourierAvailable = errors.New("no courier available")

type DispatchService struct {
 geo ports.GeoIndex
 notifier ports.OfferNotifier
 workers int
 scoreFn func(domain.Candidate) float64
}

func NewDispatchService(geo ports.GeoIndex, n ports.OfferNotifier, workers int) \*DispatchService {
 return &DispatchService{geo: geo, notifier: n, workers: workers, scoreFn: domain.Score}
}

type scored struct {
 c domain.Candidate
 score float64
}

func (s \*DispatchService) Dispatch(ctx context.Context, orderID, tripID string, pickup domain.GeoPoint) (string, error) {
 ctx, cancel := context.WithTimeout(ctx, 400\*time.Millisecond)
 defer cancel()

 cands, err := s.geo.Nearby(ctx, pickup, 3.0, 50)
 if err != nil {
 return "", err
 }
 if len(cands) == 0 {
 return "", ErrNoCourierAvailable
 }

 jobs := make(chan domain.Candidate)
 results := make(chan scored, len(cands))
 var wg sync.WaitGroup
 for i := 0; i < s.workers; i++ {
 wg.Add(1)
 go func() {
 defer wg.Done()
 for c := range jobs {
 select {
 case results <- scored{c: c, score: s.scoreFn(c)}:
 case <-ctx.Done():
 return
 }
 }
 }()
 }
 go func() {
 defer close(jobs)
 for \_, c := range cands {
 select {
 case jobs <- c:
 case <-ctx.Done():
 return
 }
 }
 }()
 go func() { wg.Wait(); close(results) }()

 ranked := make([]scored, 0, len(cands))
 for r := range results {
 ranked = append(ranked, r)
 }
 sort.Slice(ranked, func(i, j int) bool { return ranked[i].score < ranked[j].score })

 for \_, r := range ranked {
 ok, err := s.geo.TryLock(ctx, r.c.CourierID, 20000)
 if err != nil || !ok {
 continue
 }
 if err := s.notifier.Offer(ctx, r.c.CourierID, tripID, orderID); err != nil {
 continue
 }
 return r.c.CourierID, nil
 }
 return "", ErrNoCourierAvailable
}

**Prueba unitaria inicial (dispatch\_service\_test.go):**

package app

import (
 "context"
 "testing"

 "github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

type fakeGeo struct{ cands []domain.Candidate }

func (f \*fakeGeo) Nearby(context.Context, domain.GeoPoint, float64, int) ([]domain.Candidate, error) {
 return f.cands, nil
}
func (f \*fakeGeo) TryLock(context.Context, string, int64) (bool, error) { return true, nil }

type fakeNotifier struct{ offered string }

func (f \*fakeNotifier) Offer(\_ context.Context, courierID, \_, \_ string) error {
 f.offered = courierID
 return nil
}

func TestDispatchPicksBestScoredCourier(t \*testing.T) {
 geo := &fakeGeo{cands: []domain.Candidate{
 {CourierID: "far", DistanceKm: 2.5, Rating: 5},
 {CourierID: "near", DistanceKm: 0.4, Rating: 4.8},
 {CourierID: "busy", DistanceKm: 0.3, ActiveLoad: 3, Rating: 5},
 }}
 n := &fakeNotifier{}
 svc := NewDispatchService(geo, n, 4)

 got, err := svc.Dispatch(context.Background(), "ord-1", "trip-1", domain.GeoPoint{Lat: -0.18, Lon: -78.48})
 if err != nil {
 t.Fatalf("unexpected error: %v", err)
 }
 if got != "near" || n.offered != "near" {
 t.Fatalf("expected near, got %s", got)
 }
}

## 5.2 CQRS y Arquitectura Orientada a Eventos

![Figura 6](data:image/png;base64...)

Figura 6

| **Aspecto** | **Decisión** |
| --- | --- |
| Modelo de escritura | PostgreSQL 16 con aislamiento READ COMMITTED y bloqueo optimista (@Version) |
| Publicación de eventos | Transactional Outbox + Debezium; semántica *at-least-once* |
| Idempotencia de consumidores | Tabla processed\_events(event\_id PK) o clave Redis SETNX con TTL 7 días |
| Esquemas de eventos | Avro en Confluent/Glue Schema Registry, compatibilidad BACKWARD |
| Lectura caliente | Redis para estado actual del pedido (TTL 24 h) |
| Lectura analítica/búsqueda | Elasticsearch para historial y búsqueda de comercios |
| Consistencia | Eventual en lectura, objetivo p95 < 500 ms; el cliente recibe cambios por WebSocket |
| Sagas | Coreografía para checkout: OrderCreated → StockReserved → PaymentCaptured → OrderPaid; compensaciones StockReleased, PaymentRefunded |
| Kafka vs RabbitMQ | Kafka para eventos de dominio con replay; RabbitMQ para colas de trabajo (OCR, envío de emails) con DLQ y prioridad |

## 5.3 Aplicación Práctica de Principios de Diseño (REQ-10)

| **Principio** | **Aplicación concreta en BarrioMarket** | **Mecanismo de verificación** |
| --- | --- | --- |
| **S** — Responsabilidad Única | Order solo gobierna invariantes del pedido; el cálculo de tarifas vive en OrderPricingPolicy; la publicación en OutboxEventPublisherAdapter | Revisión de PR; métricas de cohesión (LCOM) en SonarQube |
| **O** — Abierto/Cerrado | Nuevos proveedores SRI se añaden implementando ElectronicInvoicingPort sin modificar el dominio de Billing | Tests de contrato por adaptador |
| **L** — Sustitución de Liskov | Todo GeoIndex (Redis, in-memory para tests) respeta el contrato: resultados ordenados por distancia ascendente | Suite de pruebas compartida aplicada a cada implementación |
| **I** — Segregación de Interfaces | Puertos pequeños: OfferNotifier, GeoIndex, TripRepository en lugar de un FleetGateway monolítico | Lint de tamaño de interfaz |
| **D** — Inversión de Dependencias | Casos de uso dependen de puertos; adaptadores se inyectan en el composition root (BeanConfiguration, cmd/engine/main.go) | ArchUnit / go-arch-lint |
| **DRY** | Contratos .proto, Avro y tipos compartidos en libs/contracts; generación de código, nunca duplicación manual | buf generate en CI; diff limpio |
| **KISS** | Peering antes que Transit Gateway; coreografía antes que orquestador de sagas | ADR con umbral explícito de evolución |
| **YAGNI** | Sin multi-región, sin VRP multi-parada ni sharding de PostgreSQL en el MVP; solo puertos preparados | Revisión de alcance contra la matriz REQ |
| **Encapsulación** | Agregados con colecciones inmutables (List.copyOf), sin setters públicos; paquetes internal/ en Go | Compilador + lint |
| **GRASP — Information Expert** | Order.total() calcula el total porque posee las líneas | Revisión de diseño |
| **GRASP — Creator** | Order crea sus OrderLine; Trip es creado por DispatchService que posee los datos de asignación | Revisión de diseño |
| **GRASP — Controller** | OrderController y DispatchServer solo traducen y delegan al caso de uso | Tests de adaptador sin lógica de negocio |
| **GRASP — Low Coupling / High Cohesion** | Comunicación entre contextos solo por eventos o contratos versionados | @nx/enforce-module-boundaries |
| **GRASP — Indirection / Protected Variations** | ACL de SRI protege al dominio de cambios del XSD y de proveedores | Tests de traductor ACL |
| **GRASP — Polymorphism** | Estrategias de scoring intercambiables (scoreFn) para experimentar con algoritmos de asignación | Pruebas A/B en staging |

## 5.4 Estándares de Código

| **Lenguaje** | **Estilo y lint** | **Tests** | **Reglas de arquitectura** |
| --- | --- | --- | --- |
| Java 21 | Spotless (Google Java Format), Checkstyle, Error Prone | JUnit 5, AssertJ, Testcontainers, Mockito | ArchUnit: domain sin org.springframework.., jakarta.persistence.. |
| Go 1.23 | gofumpt, golangci-lint (errcheck, govet, staticcheck, revive) | go test -race -cover | go-arch-lint; dominio en internal/domain sin imports de adaptadores |
| TypeScript | ESLint (typescript-eslint strict), Prettier, strict: true | Jest / Vitest, Supertest | @nx/enforce-module-boundaries por tags scope:\*, type:\* |
| Python 3.12 | Ruff, Black, mypy --strict | Pytest, pytest-asyncio | import-linter con contratos de capas |
| Commits | Conventional Commits (feat(order): add kafka producer adapter) | — | commitlint + Husky en pre-commit |

# 6. Estrategia de Comunicación, Protocolos y Contratos de Interfaces

## 6.1 Matriz Comparativa de Protocolos

| **Protocolo** | **Patrón** | **Garantía de entrega** | **Latencia típica** | **Formato** | **Uso en BarrioMarket** | **Razón de elección** |
| --- | --- | --- | --- | --- | --- | --- |
| **gRPC** | Request/response, streaming bidireccional | Síncrona, con deadlines y reintentos | < 5 ms intra-clúster | Protobuf binario | Order ↔ Fleet, Order ↔ Inventory, AI vision | Contratos tipados, HTTP/2, baja latencia |
| **Kafka (MSK)** | Pub/Sub log persistente | At-least-once; exactly-once con transacciones | 5–20 ms | Avro + Schema Registry | Eventos de dominio (order-ready-topic, order-events, billing-events) | Replay, orden por partición, alto throughput |
| **RabbitMQ (Amazon MQ)** | Colas de trabajo, routing | At-least-once con ACK y DLQ | 1–5 ms | JSON | Jobs de OCR, envío de emails, reintentos con prioridad | Enrutamiento flexible, colas con TTL y DLQ |
| **WebSockets** | Full-duplex persistente | Sin garantía nativa (reconexión con lastEventId) | < 50 ms | JSON | Tracking al cliente, alertas de pedidos al comercio | Push en navegadores y apps |
| **MQTT 5 (EMQX)** | Pub/Sub ligero | QoS 0/1/2, sesiones persistentes | < 30 ms | JSON compacto / Protobuf | Telemetría GPS y ofertas de viaje a repartidores | Bajo consumo de batería y datos en redes móviles intermitentes |
| **REST (OpenAPI 3.1)** | Request/response | Síncrona, idempotencia por Idempotency-Key | 20–100 ms | JSON | APIs públicas de cliente, webhooks de proveedores | Universal, cacheable, documentable |
| **GraphQL** | Query/mutation/subscription | Síncrona | 30–150 ms | JSON | BFF para comercio y admin; reportes para n8n | Consultas flexibles, evita over/under-fetching |

## 6.2 Topología de Comunicación

![Figura 7](data:image/png;base64...)

Figura 7

## 6.3 Contrato gRPC: Order Context ↔ Fleet Engine

Ubicación: libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto. Se versiona con buf y se valida con buf lint y buf breaking --against '.git#branch=main'.

syntax = "proto3";

package barriomarket.fleet.v1;

import "google/protobuf/timestamp.proto";
import "google/protobuf/duration.proto";

option go\_package = "github.com/barriomarket/contracts/gen/go/fleet/v1;fleetv1";
option java\_multiple\_files = true;
option java\_package = "ec.barriomarket.contracts.fleet.v1";
option java\_outer\_classname = "DispatchProto";

// DispatchService expone el Fleet & Routing Context al Core Order Context.
// La asignación principal se dispara por Kafka (order-ready-topic); este servicio
// cubre consultas síncronas, cotización de ETA, cancelaciones y streaming de estado.
service DispatchService {
 // Cotiza tarifa de envío y ETA antes del checkout.
 rpc QuoteDelivery(QuoteDeliveryRequest) returns (QuoteDeliveryResponse);

 // Solicita despacho explícito (reintento manual o pedidos programados).
 rpc RequestDispatch(RequestDispatchRequest) returns (RequestDispatchResponse);

 // Cancela un viaje antes de IN\_TRANSIT; libera al repartidor.
 rpc CancelTrip(CancelTripRequest) returns (CancelTripResponse);

 // Obtiene el estado actual de un viaje.
 rpc GetTrip(GetTripRequest) returns (Trip);

 // Stream de cambios de estado del viaje para proyecciones del Order Context.
 rpc WatchTrip(WatchTripRequest) returns (stream TripEvent);

 // Usado por la app del repartidor (gRPC-Web vía gateway) para aceptar/rechazar ofertas.
 rpc RespondToOffer(RespondToOfferRequest) returns (RespondToOfferResponse);
}

message GeoPoint {
 double latitude = 1; // WGS84, rango [-90, 90]
 double longitude = 2; // WGS84, rango [-180, 180]
}

message Money {
 string currency\_code = 1; // ISO 4217, "USD" en Ecuador
 int64 units = 2; // parte entera
 int32 nanos = 3; // parte fraccionaria en 1e-9
}

enum VehicleType {
 VEHICLE\_TYPE\_UNSPECIFIED = 0;
 VEHICLE\_TYPE\_BICYCLE = 1;
 VEHICLE\_TYPE\_MOTORCYCLE = 2;
 VEHICLE\_TYPE\_CAR = 3;
 VEHICLE\_TYPE\_ON\_FOOT = 4;
}

enum TripStatus {
 TRIP\_STATUS\_UNSPECIFIED = 0;
 TRIP\_STATUS\_SEARCHING = 1;
 TRIP\_STATUS\_PROPOSED = 2;
 TRIP\_STATUS\_ASSIGNED = 3;
 TRIP\_STATUS\_AT\_PICKUP = 4;
 TRIP\_STATUS\_IN\_TRANSIT = 5;
 TRIP\_STATUS\_DELIVERED = 6;
 TRIP\_STATUS\_CANCELLED = 7;
 TRIP\_STATUS\_FAILED\_NO\_COURIER = 8;
}

enum CancelReason {
 CANCEL\_REASON\_UNSPECIFIED = 0;
 CANCEL\_REASON\_CUSTOMER\_REQUEST = 1;
 CANCEL\_REASON\_MERCHANT\_REJECTED = 2;
 CANCEL\_REASON\_PAYMENT\_FAILED = 3;
 CANCEL\_REASON\_ADMIN\_INTERVENTION = 4;
}

message QuoteDeliveryRequest {
 string tenant\_id = 1;
 GeoPoint pickup = 2;
 GeoPoint dropoff = 3;
 VehicleType preferred\_vehicle = 4;
}

message QuoteDeliveryResponse {
 Money delivery\_fee = 1;
 google.protobuf.Duration estimated\_pickup\_eta = 2;
 google.protobuf.Duration estimated\_delivery\_eta = 3;
 double distance\_km = 4;
 bool coverage\_available = 5;
}

message RequestDispatchRequest {
 string idempotency\_key = 1; // = order\_id + intento
 string order\_id = 2;
 string tenant\_id = 3;
 GeoPoint pickup = 4;
 GeoPoint dropoff = 5;
 VehicleType required\_vehicle = 6;
 google.protobuf.Timestamp ready\_at = 7;
 int32 max\_search\_radius\_m = 8; // por defecto 3000
}

message RequestDispatchResponse {
 string trip\_id = 1;
 TripStatus status = 2;
}

message CancelTripRequest {
 string trip\_id = 1;
 string order\_id = 2;
 CancelReason reason = 3;
}

message CancelTripResponse {
 bool cancelled = 1;
 TripStatus final\_status = 2;
}

message GetTripRequest {
 string trip\_id = 1;
}

message Trip {
 string trip\_id = 1;
 string order\_id = 2;
 string tenant\_id = 3;
 string courier\_id = 4;
 TripStatus status = 5;
 GeoPoint pickup = 6;
 GeoPoint dropoff = 7;
 GeoPoint last\_known\_position = 8;
 google.protobuf.Duration eta = 9;
 google.protobuf.Timestamp updated\_at = 10;
}

message WatchTripRequest {
 string trip\_id = 1;
}

message TripEvent {
 string event\_id = 1;
 string trip\_id = 2;
 TripStatus status = 3;
 string courier\_id = 4;
 GeoPoint position = 5;
 google.protobuf.Duration eta = 6;
 google.protobuf.Timestamp occurred\_at = 7;
}

message RespondToOfferRequest {
 string trip\_id = 1;
 string courier\_id = 2;
 bool accepted = 3;
 string rejection\_reason = 4;
}

message RespondToOfferResponse {
 TripStatus status = 1;
 bool offer\_expired = 2;
}

**Políticas del contrato:** deadline de cliente de 800 ms para QuoteDelivery y 300 ms para GetTrip; reintentos solo en UNAVAILABLE con backoff exponencial (máx. 3); RequestDispatch es idempotente por idempotency\_key; autenticación mTLS intra-clúster (malla Linkerd) más token de servicio en metadata authorization.

## 6.4 Contratos de Eventos y APIs Externas

| **Contrato** | **Ubicación en monorepo** | **Herramienta** |
| --- | --- | --- |
| Eventos Kafka (Avro) | libs/contracts/avro/order/OrderReadyForPickup.avsc | Schema Registry, compatibilidad BACKWARD |
| REST público | apps/\*/openapi.yaml generado por springdoc / tsoa | Spectral lint, publicación en portal |
| GraphQL | apps/bff-graphql/schema.graphql | GraphQL Inspector (breaking changes) |
| Tópicos MQTT | libs/contracts/mqtt/topics.md + JSON Schema | Validación en el broker (EMQX rule engine) |

**Esquema Avro OrderReadyForPickup:**

{
 "type": "record",
 "name": "OrderReadyForPickup",
 "namespace": "ec.barriomarket.order.events.v1",
 "fields": [
 {"name": "eventId", "type": "string"},
 {"name": "orderId", "type": "string"},
 {"name": "tenantId", "type": "string"},
 {"name": "pickupLat", "type": "double"},
 {"name": "pickupLon", "type": "double"},
 {"name": "dropoffLat", "type": "double"},
 {"name": "dropoffLon", "type": "double"},
 {"name": "occurredAt", "type": {"type": "long", "logicalType": "timestamp-millis"}}
 ]
}

**Tópicos MQTT:**

| **Tópico** | **Dirección** | **QoS** | **Payload** |
| --- | --- | --- | --- |
| couriers/{courierId}/telemetry | App → Broker | 0 | {lat, lon, ts, speed, heading, battery} |
| couriers/{courierId}/offers | Engine → App | 1 | {tripId, orderId, pickup, dropoff, fee, expiresAt} |
| couriers/{courierId}/status | App → Broker | 1 | {availability: ONLINE / OFFLINE / BUSY} (Last Will = OFFLINE) |

# 7. Arquitectura de Datos, Persistencia y Estrategia de Backups

## 7.1 Database per Service (REQ-11)

Cada microservicio posee de forma exclusiva su almacén. Ningún servicio lee ni escribe la base de otro; la integración ocurre por eventos o contratos. Las credenciales se emiten por servicio mediante IAM Database Authentication (RDS) o roles IRSA (DynamoDB).

| **#** | **Base de datos** | **Motor** | **Propietario** | **Tipo de datos** | **Justificación del motor** | **Backup / Retención** |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | auth\_tenant\_db | RDS PostgreSQL 16 Multi-AZ | auth-tenant-service | Tenants, roles, planes | Integridad referencial y ACID | PITR 35 días + snapshot diario |
| 2 | order\_write\_db | RDS PostgreSQL 16 Multi-AZ | order-command-service | Pedidos, líneas, outbox | ACID, bloqueo optimista, CDC | PITR 35 días + réplica on-premise |
| 3 | order\_read\_idx | Amazon OpenSearch (compatible Elasticsearch) | order-query-service | Proyecciones de lectura | Búsqueda full-text y agregaciones | Snapshot diario a S3 (reconstruible por replay) |
| 4 | payment\_db | RDS PostgreSQL 16 Multi-AZ | payment-service | Transacciones, conciliación | ACID y auditoría financiera | PITR 35 días + retención legal 7 años en S3 Glacier |
| 5 | inventory\_db | RDS PostgreSQL 16 | inventory-service | Stock y reservas | Bloqueo pesimista SELECT … FOR UPDATE en reservas | PITR 14 días |
| 6 | catalog\_db | RDS PostgreSQL 16 | catalog-service (Strapi) | Productos, medios | Requisito de Strapi | Snapshot diario |
| 7 | fleet\_db | RDS PostgreSQL 16 + PostGIS | fleet-dispatch-engine | Repartidores, viajes, zonas | Consultas geoespaciales persistentes | PITR 14 días |
| 8 | tracking\_history | DynamoDB on-demand | tracking-service | Puntos GPS por viaje | Escritura masiva, PK=tripId, SK=ts, TTL 180 días | PITR DynamoDB + export a S3/Athena |
| 9 | billing\_db | RDS PostgreSQL 16 Multi-AZ | billing-sri-acl | Comprobantes, estados SRI | Trazabilidad tributaria | PITR 35 días + retención 7 años |
| 10 | notification\_log | DynamoDB | notification-service | Intentos de entrega | Esquema flexible, alto volumen | PITR, TTL 90 días |
| 11 | reporting\_db | RDS PostgreSQL 16 | reporting-service | Agregados diarios | SQL analítico | Snapshot diario |
| 12 | ai\_inference\_audit | DynamoDB | ai-vision-service | Resultados de OCR/VLM | Auditoría de inferencias | PITR, TTL 365 días |
| 13 | merchant\_db | RDS PostgreSQL 16 | merchant-ops-service | Horarios, impresoras, cobertura | Relacional simple | Snapshot diario |
| 14 | n8n\_db | RDS PostgreSQL 16 | n8n-orchestrator | Workflows y ejecuciones | Requisito de n8n | Snapshot diario |
| + | **Redis Cluster** | Amazon ElastiCache for Redis 7 (cluster mode, Multi-AZ) | Fleet, Tracking, Catalog, Order Query | Geo index, Pub/Sub, caché de catálogo y estado | Submilisegundo, GEOSEARCH, Pub/Sub | Snapshot diario (datos reconstruibles) |

**Optimización de costo:** las bases PostgreSQL de bajo volumen (5, 6, 11, 13, 14) comparten una instancia RDS física en QA con bases lógicas y usuarios independientes; en producción las críticas (1, 2, 4, 9) poseen instancia dedicada Multi-AZ.

## 7.2 Modelo de Particionamiento y Claves

| **Almacén** | **Estrategia** |
| --- | --- |
| order\_write\_db | Particionamiento declarativo por rango mensual en created\_at; índice compuesto (tenant\_id, status, created\_at) |
| Kafka order-ready-topic | 24 particiones, clave tenant\_id (orden por comercio), réplica 3, min.insync.replicas=2 |
| Redis Geo | Clave por ciudad y tipo: couriers:available:{city}:{vehicle}; sharding por hash tag {city} |
| DynamoDB tracking\_history | PK tripId, SK ts (epoch ms); GSI courierId-ts para auditoría |

## 7.3 Estrategia de Backups Automáticos (REQ-24)

| **Capa** | **Mecanismo** | **Frecuencia** | **Retención** | **RPO** | **Verificación** |
| --- | --- | --- | --- | --- | --- |
| RDS PostgreSQL | AWS Backup + PITR (WAL continuo) | Continuo + snapshot diario 03:00 ECT | 35 días (críticas), 14 días (resto) | ≤ 5 min | Restauración automatizada semanal en cuenta aislada |
| DynamoDB | PITR + AWS Backup | Continuo + diario | 35 días | ≤ 5 min | Export a S3 y conteo de ítems |
| OpenSearch | Snapshots automáticos a S3 | Cada hora | 14 días | 1 h (reconstruible por replay Kafka) | Restore en dominio de QA |
| Kafka MSK | Retención de tópicos 7 días + MSK Connect S3 Sink | Continuo | 90 días en S3 | ≈ 0 | Replay de muestra |
| S3 (XML/RIDE) | Versionado + Object Lock (compliance) + CRR a otra región | Continuo | 7 años | 0 | Inventario S3 |
| Bóveda de backups | AWS Backup Vault Lock (WORM) en cuenta de seguridad | — | Inmutable | — | Auditoría AWS Config |

## 7.4 Canal de Conexión y Replicación con Infraestructura On-Premise (REQ-19)

![Figura 8](data:image/png;base64...)

Figura 8

* **Canal:** AWS Site-to-Site VPN con dos túneles IPsec IKEv2 y enrutamiento dinámico BGP, adjunto al Transit Gateway (o Virtual Private Gateway durante la fase de Peering). Evolución a AWS Direct Connect de 1 Gbps cuando el volumen supere 2 TB/mes.
* **Réplica de datos críticos:** replicación lógica PostgreSQL (pglogical) de order\_write\_db, payment\_db y billing\_db hacia un standby on-premise de solo lectura, con retraso objetivo < 60 s.
* **Copias de archivo:** exportación diaria de snapshots y dumps cifrados (pg\_dump -Fc + GPG/KMS) a S3, sincronizados al NAS on-premise mediante S3 File Gateway; cumple la regla **3-2-1** (3 copias, 2 medios, 1 fuera de la nube).
* **Cifrado:** en tránsito (IPsec AES-256, TLS 1.3) y en reposo (KMS CMK en AWS, LUKS en on-premise).
* **Prueba de restauración:** trimestral, levantando el stack mínimo (Order + Billing) desde las copias on-premise en un entorno aislado; resultado registrado en docs/PROGRESS.md como evidencia de [REQ-19].

# 8. Infraestructura Cloud AWS, Redes y Autoescalado

**Nota de perfil:** este capítulo describe el Perfil Objetivo de producción. Su adaptación a AWS Academy Learner Lab (LabRole, Managed Node Group en lugar de Karpenter, servicios in-cluster y una sola VPC) se define en el Capítulo 13 y se implementa en el Anexo C.

## 8.1 Organización de Cuentas y Entornos

| **Cuenta AWS (Organizations)** | **Propósito** | **VPC CIDR** |
| --- | --- | --- |
| bm-security | GuardDuty, Security Hub, CloudTrail organizacional, Backup Vault Lock | — |
| bm-shared-services | CI/CD runners, ECR, Nx Cloud cache, bastion, VPN on-premise | 10.0.0.0/16 |
| bm-qa | Entorno QA / Staging | 10.10.0.0/16 |
| bm-prod | Producción (región us-east-1, 3 AZ) | 10.20.0.0/16 |
| bm-dev | Desarrollo y sandboxes efímeros | 10.30.0.0/16 |

## 8.2 Topología de VPC Multi-AZ

Cada VPC de entorno se despliega en **3 zonas de disponibilidad** con tres capas de subred:

| **Capa** | **Subredes** | **Contenido** | **Ruta de salida** |
| --- | --- | --- | --- |
| Pública | /24 × 3 | NLB, NAT Gateway (1 por AZ en prod) | Internet Gateway |
| Privada de aplicación | /19 × 3 | Nodos EKS (Karpenter), pods (VPC CNI con prefix delegation) | NAT Gateway |
| Privada de datos | /22 × 3 | RDS, ElastiCache, MSK, OpenSearch, Amazon MQ | Sin salida a Internet |

VPC Endpoints (Gateway: S3, DynamoDB; Interface: ECR, Secrets Manager, STS, CloudWatch, SSM) eliminan tráfico a Internet y reducen costo de NAT.

## 8.3 Migración de VPC Peering a AWS Transit Gateway

**Fase 1 — Startup (< 5 VPCs):** malla de VPC Peering entre shared-services ↔ qa, shared-services ↔ prod, shared-services ↔ dev. Sin cargo por hora, latencia mínima, rutas estáticas en Terraform.

**Limitación:** el Peering no es transitivo; con *n* VPCs la malla completa requiere n(n−1)/2 conexiones (10 VPCs → 45 conexiones), y la VPN on-premise no puede compartirse a través del peering.

**Fase 2 — Escala (Hub-and-Spoke):** se adopta Transit Gateway cuando se cumpla cualquiera de los disparadores de migración:

| **Disparador** | **Umbral** |
| --- | --- |
| Número de VPCs | ≥ 5 |
| Necesidad de enrutamiento transitivo | VPN on-premise o proveedor SRI accesible desde más de una VPC |
| Multi-región | Expansión a una segunda región AWS |
| Inspección centralizada | Requisito de Network Firewall para tráfico este-oeste |

![Figura 9](data:image/png;base64...)

Figura 9

**Plan de migración sin interrupción:** (1) crear TGW y adjuntos en paralelo al peering; (2) tablas de ruteo TGW segmentadas (prod-rt, nonprod-rt, shared-rt) que impiden tráfico dev → prod; (3) mover rutas por VPC con prefijos más específicos hacia el TGW; (4) validar con Reachability Analyzer; (5) eliminar los peerings. Compartición del TGW entre cuentas vía AWS RAM.

## 8.4 Cómputo: Amazon EKS con Karpenter vs. Cluster Autoscaler

| **Criterio** | **Cluster Autoscaler (CA)** | **Karpenter (seleccionado)** |
| --- | --- | --- |
| Mecanismo | Escaneo periódico y ajuste de Auto Scaling Groups predefinidos | Observa pods Pending y llama directamente a EC2 Fleet API |
| Tiempo de aprovisionamiento | 3–5 minutos | **< 60 segundos (JIT)** |
| Selección de instancia | Fija por node group | Dinámica por requisitos del pod (CPU, memoria, arquitectura, zona) |
| Diversidad | Un tipo de instancia por ASG | Múltiples familias (c7g, m7g, r7g, c6i, m6i) y arquitecturas (x86\_64, ARM Graviton) |
| Spot | Requiere ASGs separados | Nativo, con manejo de interrupciones vía SQS/EventBridge |
| Consolidación | Pasiva (umbral de subutilización sostenido) | **Activa (bin-packing continuo)**: reubica pods y apaga nodos sobrantes |
| Ahorro estimado | Línea base | **20%–40% del costo de cómputo** |

**NodePools de Karpenter (producción):**

apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
 name: core-on-demand
spec:
 template:
 metadata:
 labels:
 workload-tier: core
 spec:
 nodeClassRef:
 group: karpenter.k8s.aws
 kind: EC2NodeClass
 name: default
 requirements:
 - key: karpenter.sh/capacity-type
 operator: In
 values: ["on-demand"]
 - key: kubernetes.io/arch
 operator: In
 values: ["arm64", "amd64"]
 - key: karpenter.k8s.aws/instance-category
 operator: In
 values: ["c", "m"]
 - key: karpenter.k8s.aws/instance-generation
 operator: Gt
 values: ["5"]
 taints:
 - key: workload-tier
 value: core
 effect: NoSchedule
 disruption:
 consolidationPolicy: WhenEmptyOrUnderutilized
 consolidateAfter: 5m
 budgets:
 - nodes: "10%"
 - nodes: "0"
 schedule: "0 17 \* \* \*" # 12:00 ECT: congelar consolidación en pico de almuerzo
 duration: 3h
 - nodes: "0"
 schedule: "0 0 \* \* \*" # 19:00 ECT: congelar consolidación en pico de cena
 duration: 4h
 limits:
 cpu: "400"
 memory: 1600Gi
---
apiVersion: karpenter.sh/v1
kind: NodePool
metadata:
 name: async-spot
spec:
 template:
 metadata:
 labels:
 workload-tier: async
 spec:
 nodeClassRef:
 group: karpenter.k8s.aws
 kind: EC2NodeClass
 name: default
 requirements:
 - key: karpenter.sh/capacity-type
 operator: In
 values: ["spot", "on-demand"]
 - key: kubernetes.io/arch
 operator: In
 values: ["arm64"]
 - key: karpenter.k8s.aws/instance-category
 operator: In
 values: ["c", "m", "r"]
 disruption:
 consolidationPolicy: WhenEmptyOrUnderutilized
 consolidateAfter: 1m
 limits:
 cpu: "200"

**Asignación de cargas:** Order, Payment, Fleet Engine, Tracking y Gateway → core-on-demand con PodDisruptionBudget minAvailable: 2 y topologySpreadConstraints por zona. Notification, Reporting, AI Vision y n8n workers → async-spot (Graviton). Los servicios Go y Node se compilan multi-arquitectura (linux/amd64,linux/arm64) para aprovechar Graviton (≈ 20% mejor precio/rendimiento).

**Autoescalado de pods (REQ-22):** HPA por CPU/memoria para servicios síncronos; **KEDA** para consumidores (lag de Kafka en fleet-dispatch, longitud de cola RabbitMQ en ai-vision, conexiones MQTT activas en tracking).

## 8.5 Seguridad Perimetral y de Plataforma (REQ-05, REQ-14, REQ-23)

![Figura 10](data:image/png;base64...)

Figura 10

| **Control** | **Implementación** | **Parámetros** |
| --- | --- | --- |
| WAF | Cloudflare Managed Rules + OWASP Core Ruleset | Paranoia nivel 2; bloqueo de geografías no operativas para endpoints admin |
| Rate Limiting (borde) | Cloudflare | 100 req/min por IP en /auth/\*; 1.000 req/min por IP global |
| Rate Limiting (aplicación) | Kong rate-limiting-advanced con Redis | Por tenant\_id y plan: Básico 50 rps, Pro 200 rps |
| Autenticación | Cognito User Pools (clientes, comercios, repartidores); Cognito federado SAML con Active Directory (administradores) | Access token 15 min, refresh 30 días, MFA obligatorio para GLOBAL\_ADMIN |
| Autorización | Claims JWT (role, tenant\_id, scope) + políticas en cada servicio | Row-level filtering por tenant\_id obligatorio en repositorios |
| Bastion | EC2 t4g.micro en subred privada, acceso solo por SSM Session Manager, sesiones registradas en S3 | Sin puerto 22 abierto; MFA + IAM Identity Center |
| Secretos | AWS Secrets Manager + External Secrets Operator; rotación automática Lambda para credenciales RDS | Rotación 30 días; secretos nunca en variables de imagen |
| Cifrado | KMS CMK por dominio de datos; TLS 1.3 en borde, mTLS intra-clúster | — |
| Postura | GuardDuty (incluye EKS Runtime), Security Hub (CIS AWS), Inspector para ECR | Hallazgos High enrutados a guardia |
| Kubernetes | Pod Security Standards restricted, NetworkPolicies default-deny, IRSA / EKS Pod Identity | Kyverno para políticas de imagen firmada (cosign) |

## 8.6 Servicios AWS Core (REQ-12)

| **Servicio** | **Uso concreto** |
| --- | --- |
| EKS | Plataforma de ejecución de los 16 microservicios, EMQX, Kong, n8n, Strapi |
| RDS PostgreSQL | Bases transaccionales (Capítulo 7) |
| DynamoDB | Tracking, notificaciones, auditoría de IA |
| Lambda | Rotación de secretos, procesamiento de imágenes de entrega (thumbnails), exportaciones programadas a S3 |
| Athena | Consultas analíticas sobre históricos de tracking y eventos Kafka en S3 (Parquet), auditoría de comisiones |
| Secrets Manager | Credenciales de BD, API keys de proveedor SRI, WhatsApp Cloud API, LLM |
| MSK / Amazon MQ / ElastiCache / OpenSearch | Mensajería, colas, caché y búsqueda gestionadas |

## 8.7 Infraestructura como Código (REQ-13)

infra/terraform/
├── modules/
│ ├── network/ # VPC Multi-AZ, subredes, NAT, endpoints, peering
│ ├── transit-gateway/ # TGW, route tables, RAM share, VPN attachments
│ ├── eks/ # Cluster, add-ons, IRSA/Pod Identity, Karpenter
│ ├── rds/ # Instancias, parameter groups, IAM auth, backups
│ ├── dynamodb/ # Tablas, PITR, TTL
│ ├── msk/ elasticache/ opensearch/ mq/
│ ├── ecr/ # Repositorios, escaneo, lifecycle
│ ├── security/ # KMS, Secrets Manager, GuardDuty, bastion
│ └── backup/ # AWS Backup plans, vault lock
└── envs/
 ├── qa/ main.tf, terraform.tfvars, backend.tf
 └── prod/ main.tf, terraform.tfvars, backend.tf

Estado remoto en S3 con versionado y bloqueo DynamoDB por entorno; terraform plan publicado como comentario de PR; apply solo tras aprobación en GitHub Environments; tflint, checkov y terraform validate obligatorios.

# 9. Estrategia Nx Monorepo Políglota y Empaquetado Docker

## 9.1 Organigrama del Monorepo

barriomarket/
├── nx.json # targetDefaults, namedInputs, caché remoto (Nx Cloud)
├── package.json # Nx, plugins, herramientas JS
├── go.work # workspace Go multi-módulo
├── pom.xml # parent Maven (Java 21, Spring Boot BOM)
├── pyproject.toml # configuración raíz Python (uv/poetry)
├── .dockerignore
├── apps/
│ ├── api-gateway/ # Kong declarativo (deck) [tags: scope:edge]
│ ├── auth-tenant-service/ # Java 21 Spring Boot [scope:auth, lang:java]
│ ├── order-command-service/ # Java 21 [scope:order, lang:java]
│ ├── order-query-service/ # Java 21 [scope:order, lang:java]
│ ├── payment-service/ # Java 21 [scope:payment, lang:java]
│ ├── inventory-service/ # Java 21 [scope:catalog, lang:java]
│ ├── merchant-ops-service/ # Java 21 [scope:merchant, lang:java]
│ ├── fleet-dispatch-engine/ # Go 1.23 [scope:fleet, lang:go]
│ ├── tracking-service/ # Go 1.23 [scope:fleet, lang:go]
│ ├── catalog-service/ # Node/TS + Strapi [scope:catalog, lang:ts]
│ ├── billing-sri-acl/ # Node/TS [scope:billing, lang:ts]
│ ├── bff-graphql/ # Node/TS (Apollo Server) [scope:edge, lang:ts]
│ ├── notification-service/ # Python 3.12 (FastAPI + aiokafka) [scope:notification, lang:py]
│ ├── reporting-service/ # Python 3.12 (Strawberry GraphQL) [scope:reporting, lang:py]
│ ├── ai-vision-service/ # Python 3.12 [scope:ai, lang:py]
│ ├── n8n-orchestrator/ # workflows JSON versionados [scope:automation]
│ ├── web-customer/ # Next.js
│ ├── web-admin/ # Next.js
│ ├── desktop-merchant/ # Electron
│ ├── mobile-customer/ # Flutter
│ └── mobile-courier/ # Flutter
├── libs/
│ ├── contracts/
│ │ ├── proto/ # .proto + buf.yaml → gen Go/Java/TS
│ │ ├── avro/ # esquemas de eventos Kafka
│ │ ├── graphql/ # esquemas federados
│ │ └── mqtt/ # JSON Schemas de tópicos
│ ├── java/
│ │ ├── shared-kernel/ # Money, TenantId, DomainEvent
│ │ └── outbox-starter/ # auto-configuración Transactional Outbox
│ ├── go/
│ │ ├── geo/ # Haversine, utilidades GeoPoint
│ │ └── observability/ # OTel, Prometheus, logger estructurado
│ ├── ts/
│ │ ├── auth-guard/ # verificación JWT/JWKS
│ │ └── sri-domain/ # tipos ElectronicInvoice, validador de Clave de Acceso
│ └── py/
│ └── llm-port/ # puerto y adaptadores LLM/VLM
├── infra/
│ ├── terraform/
│ ├── helm/ # chart genérico "bm-service" + values por app
│ └── k6/ # escenarios de carga
├── tools/ # generadores Nx propios (scaffold de servicio hexagonal)
└── docs/
 ├── architecture-proposal.md
 ├── requirements.md
 ├── PROGRESS.md
 └── adr/

**Plugins Nx:** @nx/js, @nx/node, @nx/next, @nx/eslint, @nx-go/nx-go, @jnxplus/nx-maven, @nxlv/python, @nx/docker (o targets docker-build con nx:run-commands). Cada project.json declara tags y implicitDependencies hacia libs/contracts para que un cambio en un .proto afecte a productores y consumidores.

**Reglas de límites de módulo (.eslintrc.json raíz):**

{
 "@nx/enforce-module-boundaries": ["error", {
 "depConstraints": [
 { "sourceTag": "scope:order", "onlyDependOnLibsWithTags": ["scope:order", "scope:shared", "type:contracts"] },
 { "sourceTag": "scope:fleet", "onlyDependOnLibsWithTags": ["scope:fleet", "scope:shared", "type:contracts"] },
 { "sourceTag": "scope:billing", "onlyDependOnLibsWithTags": ["scope:billing", "scope:shared", "type:contracts"] },
 { "sourceTag": "type:contracts", "onlyDependOnLibsWithTags": [] }
 ]
 }]
}

## 9.2 Construcciones Herméticas y Ejecución Afectada

* nx affected -t lint test build --base=origin/main --head=HEAD en cada PR.
* namedInputs.production excluye tests y docs para que cambios en \*.md no invaliden builds.
* Caché remoto compartido entre CI y desarrolladores (Nx Cloud o bucket S3 autogestionado): si el hash de entradas coincide, el artefacto se descarga en segundos.
* Toolchains fijados: .java-version (21), go.work (1.23), .nvmrc (22), .python-version (3.12).

## 9.3 Empaquetado Docker

**Contexto de build:** siempre la raíz del monorepo, filtrado por un .dockerignore estricto (lista de permitidos):

# .dockerignore — denegar todo y permitir solo lo necesario
\*\*
!apps/\*\*
!libs/\*\*
!package.json
!package-lock.json
!go.work
!go.work.sum
!pom.xml
!pyproject.toml
!uv.lock
apps/\*\*/node\_modules
apps/\*\*/dist
apps/\*\*/target
apps/\*\*/coverage
apps/\*\*/.venv
libs/\*\*/node\_modules
libs/\*\*/dist
\*\*/\*.md
\*\*/.git
\*\*/\*.test.\*
\*\*/\_\_pycache\_\_

**Dockerfile multi-stage — Go (apps/fleet-dispatch-engine/Dockerfile):**

# syntax=docker/dockerfile:1.7
FROM --platform=$BUILDPLATFORM golang:1.23-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.work go.work.sum ./
COPY libs/go/ libs/go/
COPY libs/contracts/gen/go/ libs/contracts/gen/go/
COPY apps/fleet-dispatch-engine/go.mod apps/fleet-dispatch-engine/go.sum apps/fleet-dispatch-engine/
RUN --mount=type=cache,target=/go/pkg/mod \
 cd apps/fleet-dispatch-engine && go mod download
COPY apps/fleet-dispatch-engine/ apps/fleet-dispatch-engine/
RUN --mount=type=cache,target=/go/pkg/mod \
 --mount=type=cache,target=/root/.cache/go-build \
 cd apps/fleet-dispatch-engine && \
 CGO\_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
 go build -trimpath -ldflags="-s -w" -o /out/engine ./cmd/engine

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/engine /engine
USER nonroot:nonroot
EXPOSE 9090 8080
ENTRYPOINT ["/engine"]

**Dockerfile multi-stage — Java 21 (apps/order-command-service/Dockerfile):**

# syntax=docker/dockerfile:1.7
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml ./
COPY libs/java/ libs/java/
COPY apps/order-command-service/pom.xml apps/order-command-service/
RUN --mount=type=cache,target=/root/.m2 \
 mvn -q -B -pl apps/order-command-service -am dependency:go-offline
COPY apps/order-command-service/src apps/order-command-service/src
RUN --mount=type=cache,target=/root/.m2 \
 mvn -q -B -pl apps/order-command-service -am package -DskipTests && \
 java -Djarmode=tools -jar apps/order-command-service/target/\*.jar extract --layers --launcher --destination /out

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY --from=build /out/dependencies/ ./
COPY --from=build /out/spring-boot-loader/ ./
COPY --from=build /out/snapshot-dependencies/ ./
COPY --from=build /out/application/ ./
USER app
ENV JAVA\_TOOL\_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+UseG1GC"
EXPOSE 8080
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]

**Dockerfile multi-stage — Node/TS (apps/billing-sri-acl/Dockerfile):**

# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM deps AS build
COPY nx.json tsconfig.base.json ./
COPY libs/ts/ libs/ts/
COPY apps/billing-sri-acl/ apps/billing-sri-acl/
RUN npx nx build billing-sri-acl --configuration=production && \
 npm prune --omit=dev

FROM node:22-alpine AS runtime
ENV NODE\_ENV=production
WORKDIR /app
COPY --from=build /src/node\_modules ./node\_modules
COPY --from=build /src/dist/apps/billing-sri-acl ./
USER node
EXPOSE 3000
CMD ["node", "main.js"]

**Dockerfile multi-stage — Python (apps/ai-vision-service/Dockerfile):**

# syntax=docker/dockerfile:1.7
FROM python:3.12-slim AS build
ENV UV\_LINK\_MODE=copy UV\_COMPILE\_BYTECODE=1
COPY --from=ghcr.io/astral-sh/uv:0.5 /uv /usr/local/bin/uv
WORKDIR /src
COPY apps/ai-vision-service/pyproject.toml apps/ai-vision-service/uv.lock apps/ai-vision-service/
RUN --mount=type=cache,target=/root/.cache/uv \
 cd apps/ai-vision-service && uv sync --frozen --no-dev --no-install-project
COPY libs/py/ libs/py/
COPY apps/ai-vision-service/ apps/ai-vision-service/
RUN --mount=type=cache,target=/root/.cache/uv \
 cd apps/ai-vision-service && uv sync --frozen --no-dev

FROM python:3.12-slim
RUN useradd --create-home app
WORKDIR /app
COPY --from=build /src/apps/ai-vision-service /app
ENV PATH="/app/.venv/bin:$PATH"
USER app
EXPOSE 8000
CMD ["uvicorn", "ai\_vision.main:app", "--host", "0.0.0.0", "--port", "8000"]

| **Runtime** | **Imagen final** | **Tamaño objetivo** | **Usuario** |
| --- | --- | --- | --- |
| Go | distroless/static:nonroot | < 25 MB | nonroot |
| Java 21 | temurin:21-jre-alpine (capas Spring Boot) | < 220 MB | app |
| Node 22 | node:22-alpine | < 180 MB | node |
| Python 3.12 | python:3.12-slim | < 250 MB | app |

Las imágenes se construyen multi-arquitectura con docker buildx, se etiquetan con el SHA del commit y la versión semántica, se firman con **cosign** y se publican en **Amazon ECR** con escaneo on-push y política de ciclo de vida (conservar 30 últimas por repositorio).

# 10. Cumplimiento Tributario SRI Ecuador (Capa Anticorrupción — ACL)

## 10.1 Desafíos Técnicos de la Integración Directa

| **Desafío** | **Detalle** | **Impacto si se implementa en casa** |
| --- | --- | --- |
| Protocolo SOAP/WSDL | Los web services del SRI (2012–2014) aceptan solo SOAP sobre HTTPS; rechazan JSON/REST | Clientes SOAP y marshalling XML que contaminan un monorepo orientado a JSON |
| Esquemas XSD v2.32 | Factura, nota de crédito, liquidación con estructura estricta de la Ficha Técnica | Mantenimiento ante cada cambio normativo |
| Firma XAdES-BES | Exigida por la Ley de Comercio Electrónico; certificado .p12/.pfx emitido por entidades como Banco Central del Ecuador o Security Data | Custodia de claves privadas por tenant, riesgo de seguridad y auditoría |
| Clave de Acceso de 49 dígitos | Fecha, tipo de comprobante, RUC, ambiente, serie, secuencial, código numérico, tipo de emisión y dígito verificador módulo 11 | Errores de cálculo provocan rechazos |
| Flujo en dos fases | RecepcionComprobantesOffline (RECIBIDA) seguido de polling a AutorizacionComprobantesOffline (AUTORIZADO) | Polling, timeouts y reintentos en horas pico tributarias |

## 10.2 Estructura de la Clave de Acceso (referencia para validación)

| **Posición** | **Longitud** | **Campo** |
| --- | --- | --- |
| 1–8 | 8 | Fecha de emisión (ddmmaaaa) |
| 9–10 | 2 | Tipo de comprobante (01 = factura) |
| 11–23 | 13 | RUC del emisor |
| 24 | 1 | Tipo de ambiente (1 = pruebas, 2 = producción) |
| 25–30 | 6 | Serie (establecimiento + punto de emisión) |
| 31–39 | 9 | Número secuencial |
| 40–47 | 8 | Código numérico |
| 48 | 1 | Tipo de emisión (1 = normal) |
| 49 | 1 | Dígito verificador (módulo 11) |

Aunque el proveedor genera la clave, el ACL valida localmente su estructura y dígito verificador como control de integridad (libs/ts/sri-domain).

## 10.3 Diseño de la Capa Anticorrupción

![Figura 11](data:image/png;base64...)

Figura 11

**Puerto de salida (TypeScript):**

// apps/billing-sri-acl/src/ports/out/electronic-invoicing.port.ts
import type { ElectronicInvoice } from '../../domain/electronic-invoice';

export interface SubmissionResult {
 providerInvoiceId: string;
 accessKey: string;
 status: 'SUBMITTED' | 'RECEIVED' | 'PENDING\_AUTHORIZATION' | 'REJECTED';
 rejectionMessages: string[];
}

export interface AuthorizedDocuments {
 xml: Buffer;
 ridePdf: Buffer;
 authorizationNumber: string;
 authorizedAt: Date;
}

export interface ElectronicInvoicingPort {
 submit(invoice: ElectronicInvoice, idempotencyKey: string): Promise<SubmissionResult>;
 fetchAuthorizedDocuments(providerInvoiceId: string): Promise<AuthorizedDocuments>;
}

**Validador de dígito verificador módulo 11 (dominio puro):**

// libs/ts/sri-domain/src/access-key.ts
export function computeModulo11CheckDigit(first48: string): number {
 if (!/^\d{48}$/.test(first48)) {
 throw new Error('Access key base must contain exactly 48 digits');
 }
 const weights = [2, 3, 4, 5, 6, 7];
 let sum = 0;
 for (let i = first48.length - 1, w = 0; i >= 0; i--, w++) {
 sum += Number(first48[i]) \* weights[w % weights.length];
 }
 const result = 11 - (sum % 11);
 if (result === 11) return 0;
 if (result === 10) return 1;
 return result;
}

export function isValidAccessKey(accessKey: string): boolean {
 if (!/^\d{49}$/.test(accessKey)) return false;
 return computeModulo11CheckDigit(accessKey.slice(0, 48)) === Number(accessKey[48]);
}

// libs/ts/sri-domain/src/access-key.spec.ts
import { computeModulo11CheckDigit, isValidAccessKey } from './access-key';

describe('SRI access key', () => {
 const base = '171120260117912345670011001001000000001123456781';

 it('computes a check digit between 0 and 9', () => {
 const digit = computeModulo11CheckDigit(base);
 expect(digit).toBeGreaterThanOrEqual(0);
 expect(digit).toBeLessThanOrEqual(9);
 });

 it('validates a key built with its own check digit', () => {
 const key = base + computeModulo11CheckDigit(base);
 expect(isValidAccessKey(key)).toBe(true);
 });

 it('rejects a key with a tampered check digit', () => {
 const digit = computeModulo11CheckDigit(base);
 const tampered = base + ((digit + 1) % 10);
 expect(isValidAccessKey(tampered)).toBe(false);
 });
});

## 10.4 Integración con APIs REST Autorizadas

| **Criterio** | **Factuplan** | **Invoka** | **Cipherbyte** |
| --- | --- | --- | --- |
| Interfaz | REST JSON + webhooks | REST JSON | REST JSON |
| Custodia de .p12 | Bóveda del proveedor, cifrado AES-256-GCM segregado por tenant | Bóveda del proveedor | Bóveda del proveedor |
| Firma XAdES-BES | Delegada (milisegundos) | Delegada | Delegada |
| Reintentos ante caída del SRI | Encolado con backoff exponencial | Encolado | Encolado |
| Rol en BarrioMarket | **Proveedor primario** | Proveedor secundario (failover) | Alternativa evaluada |

**Estrategia multi-proveedor:** el adaptador activo se selecciona por configuración por tenant (billing.provider), con circuit breaker (Resilience/opossum): si el proveedor primario acumula > 50% de errores en 60 s, las nuevas facturas se enrutan al secundario. La idempotencia (Idempotency-Key = orderId) evita duplicados ante reintentos.

**Seguridad:** BarrioMarket **nunca** almacena claves privadas legibles; solo guarda la referencia del certificado en el proveedor. Los webhooks se verifican con HMAC-SHA256, tolerancia de reloj de 5 minutos y registro de event\_id procesados para impedir replays.

## 10.5 Preparación para la Transmisión Inmediata Obligatoria (Normativa 2026)

La resolución vigente desde el **1 de enero de 2026** prohíbe la transmisión en lotes al final del día y exige que cada comprobante se transmita en el momento en que se genera la venta. BarrioMarket cumple por diseño:

1. La emisión se dispara por evento (OrderDelivered) y no por un cron de cierre.
2. El consumidor Kafka de billing se escala con KEDA según lag; objetivo de lag < 10 mensajes.
3. Métrica billing\_invoice\_submit\_seconds (p95 < 5 s desde DELIVERED hasta SUBMITTED) con alerta si p95 > 30 s.
4. Ante caída del proveedor, la factura queda en PENDING\_AUTHORIZATION con reintento automático; el comercio ve el estado en su panel y el administrador recibe alerta.
5. Conciliación diaria (job Lambda): todo pedido DELIVERED debe tener comprobante AUTHORIZED o en curso; las discrepancias generan un ticket.

# 11. Orquestación de Procesos con n8n e Integración de IA (LLM/VLM)

## 11.1 Despliegue de n8n (REQ-20)

* n8n en modo **queue** sobre EKS: un pod main (editor y webhooks) y workers escalables con KEDA (cola Redis/BullMQ), persistencia en n8n\_db.
* Workflows exportados como JSON y versionados en apps/n8n-orchestrator/workflows/; despliegue por CLI (n8n import:workflow) desde el pipeline.
* Credenciales (WhatsApp Cloud API, SMTP/SES, GraphQL service token) inyectadas desde Secrets Manager; nunca guardadas en el JSON del workflow.

## 11.2 Workflow HU-03: Reporte Diario Consolidado por WhatsApp / Email

![Figura 12](data:image/png;base64...)

Figura 12

**Consulta GraphQL utilizada por el workflow:**

query DailySales($tenantId: ID!, $date: Date!) {
 dailySales(tenantId: $tenantId, date: $date) {
 date
 ordersCount
 grossSales { amount currency }
 platformFees { amount currency }
 deliveryFees { amount currency }
 netSales { amount currency }
 invoicesAuthorized
 invoicesPending
 topProducts(limit: 5) { sku name quantity revenue { amount currency } }
 }
}

**Criterios de aceptación verificables:** ejecución a las 23:00 hora local del tenant (zona America/Guayaquil por defecto, configurable); mensaje con plantilla aprobada de WhatsApp Business y PDF adjunto; reintentos ante errores 5xx; registro de cada envío; tasa de éxito diaria ≥ 99%.

## 11.3 Otros Workflows de Negocio

| **Workflow** | **Disparador** | **Acción** |
| --- | --- | --- |
| send-ride | Evento InvoiceAuthorized | Email al cliente con RIDE PDF y XML |
| tenant-onboarding | Webhook TenantRegistered | Checklist de RUC, carga de certificado en proveedor SRI, email de bienvenida |
| certificate-expiry | Cron diario | Alerta 30/15/7 días antes del vencimiento del .p12 del tenant |
| dispute-escalation | Evento DeliveryVerificationFailed | Crea caso para el Administrador Global con evidencia fotográfica |

## 11.4 Casos de Uso de IA / VLM (REQ-25)

**Puerto desacoplado del proveedor de modelos** (libs/py/llm-port): el dominio depende de VisionModelPort y TextModelPort; los adaptadores implementan el proveedor contratado (API de un LLM/VLM comercial o un modelo autoalojado). Esto permite cambiar de proveedor sin modificar casos de uso (OCP/DIP).

### 11.4.1 OCR Inteligente de Catálogos

1. El comercio sube una foto o PDF de su menú físico desde el panel.
2. catalog-service publica un job en RabbitMQ (ai.catalog.ocr).
3. ai-vision-service envía la imagen al VLM con un prompt de extracción estructurada y JSON Schema de salida (name, description, price, category).
4. Validación determinista: precios > 0, moneda USD, deduplicación por nombre normalizado.
5. Los productos se crean en Strapi como **borrador**; el comercio revisa y publica (humano en el circuito).

| **Métrica** | **Objetivo** |
| --- | --- |
| Precisión de campos name + price | ≥ 95% sobre dataset etiquetado de 200 menús |
| Tiempo de procesamiento por página | < 20 s |
| Productos publicados sin edición humana | ≥ 80% |

### 11.4.2 Verificación de Fotos de Entrega

1. Al marcar DELIVERED, la app del repartidor sube una foto (URL prefirmada S3) con coordenadas y timestamp.
2. Lambda genera miniatura y elimina metadatos EXIF sensibles no requeridos.
3. ai-vision-service evalúa con el VLM: presencia del paquete, coherencia con un entorno de entrega (puerta, recepción), legibilidad, y detecta fotos duplicadas por hash perceptual.
4. Se contrasta la ubicación GPS de la foto con la dirección de entrega (distancia < 100 m).
5. Resultado VERIFIED, NEEDS\_REVIEW o REJECTED registrado en ai\_inference\_audit; NEEDS\_REVIEW dispara el workflow de disputa.

**Salvaguardas:** sin reconocimiento facial; difuminado automático de rostros antes de almacenar; retención de fotos 90 días; las decisiones adversas al repartidor requieren revisión humana.

# 12. Observabilidad, Seguridad, CI/CD y Plan de Pruebas (QA)

## 12.1 Stack de Observabilidad (REQ-17)

| **Pilar** | **Herramienta** | **Alcance** |
| --- | --- | --- |
| Métricas | Prometheus (kube-prometheus-stack) + Grafana | RED (Rate, Errors, Duration) por servicio, USE por nodo, métricas de negocio |
| Trazas | OpenTelemetry Collector → Grafana Tempo | Propagación W3C traceparent en HTTP, gRPC y headers Kafka |
| Logs | Fluent Bit → Grafana Loki (CloudWatch para logs de plataforma AWS) | JSON estructurado con trace\_id, tenant\_id, order\_id |
| Errores de aplicación | Sentry (backend y apps web/móvil/desktop) | Agrupación de excepciones, releases y source maps |
| Monitoreo sintético externo | Site24x7 | Sondas HTTP/WSS desde múltiples ubicaciones, incluida Sudamérica; páginas de estado |

**Métricas de negocio y SLO instrumentados:**

| **Métrica** | **Tipo** | **SLO / Alerta** |
| --- | --- | --- |
| dispatch\_assignment\_seconds | Histograma | p99 < 1 s; alerta burn-rate 2% en 1 h |
| tracking\_e2e\_latency\_ms | Histograma | p95 < 300 ms |
| orders\_created\_total{tenant} | Contador | Detección de anomalías (caída > 50% vs semana anterior en pico) |
| kafka\_consumergroup\_lag | Gauge | < 1.000 mensajes en fleet-dispatch |
| billing\_invoice\_submit\_seconds | Histograma | p95 < 5 s |
| http\_server\_requests\_seconds | Histograma | Disponibilidad 99,99% para rutas críticas |

**Alertamiento:** Alertmanager → PagerDuty/Opsgenie para guardia 24/7 en severidad crítica; Slack para advertencias. Cada alerta enlaza un runbook en docs/runbooks/.

## 12.2 Seguridad en el Ciclo de Vida (DevSecOps)

| **Etapa** | **Control** |
| --- | --- |
| Pre-commit | Husky + commitlint, gitleaks (secretos) |
| PR | SAST (Semgrep, CodeQL), SCA (Dependabot, npm audit, govulncheck, OWASP Dependency-Check), checkov para Terraform |
| Build | SBOM con Syft, escaneo de imágenes con Trivy (falla con CVE Critical), firma cosign |
| Despliegue | Kyverno verifica firma de imagen y políticas restricted |
| Runtime | GuardDuty EKS Runtime, Falco opcional, WAF y rate limiting |
| Periódico | OWASP ZAP DAST semanal contra staging; pentest externo antes del go-live |

## 12.3 Pipeline CI/CD con GitHub Actions (REQ-07)

![Figura 13](data:image/png;base64...)

Figura 13

**Workflow de referencia (.github/workflows/ci.yml):**

name: ci
on:
 pull\_request:
 push:
 branches: [main]

permissions:
 contents: read
 id-token: write # OIDC hacia AWS (sin llaves estáticas)

jobs:
 affected:
 runs-on: ubuntu-latest
 steps:
 - uses: actions/checkout@v4
 with:
 fetch-depth: 0
 - uses: nrwl/nx-set-shas@v4
 - uses: actions/setup-node@v4
 with: { node-version: 22, cache: npm }
 - uses: actions/setup-java@v4
 with: { distribution: temurin, java-version: 21, cache: maven }
 - uses: actions/setup-go@v5
 with: { go-version: '1.23' }
 - uses: actions/setup-python@v5
 with: { python-version: '3.12' }
 - run: npm ci
 - run: npx nx affected -t lint test build --parallel=4
 - run: npx nx affected -t k6-smoke --parallel=2

 publish:
 if: github.ref == 'refs/heads/main'
 needs: affected
 runs-on: ubuntu-latest
 steps:
 - uses: actions/checkout@v4
 with: { fetch-depth: 0 }
 - uses: nrwl/nx-set-shas@v4
 - uses: actions/setup-node@v4
 with: { node-version: 22, cache: npm }
 - run: npm ci
 - uses: aws-actions/configure-aws-credentials@v4
 with:
 role-to-assume: ${{ secrets.AWS\_CI\_ROLE\_ARN }}
 aws-region: us-east-1
 - uses: aws-actions/amazon-ecr-login@v2
 - uses: docker/setup-buildx-action@v3
 - run: npx nx affected -t docker-push --parallel=3
 env:
 IMAGE\_TAG: ${{ github.sha }}
 - run: npx nx affected -t deploy-qa --parallel=3

Cada proyecto define los targets docker-push (buildx + push a ECR + cosign) y deploy-qa (actualización del values.yaml en el repositorio GitOps que sincroniza Argo CD en EKS). Producción se promueve con un workflow separado protegido por GitHub Environments.

## 12.4 Plan de Pruebas (REQ-08)

### 12.4.1 Pirámide de Pruebas

| **Nivel** | **Herramientas** | **Alcance** | **Criterio de salida** |
| --- | --- | --- | --- |
| Unitarias | JUnit 5, go test, Jest, Pytest | Dominio y casos de uso con dobles de puertos | Cobertura ≥ 80% en domain/application |
| Integración | Testcontainers (PostgreSQL, Kafka, Redis), LocalStack | Adaptadores de persistencia y mensajería | 100% de adaptadores con al menos un test |
| Contrato | buf breaking, Pact, Schema Registry compatibility | gRPC, REST, Avro | Sin breaking changes no versionados |
| E2E | Playwright (web/desktop), Flutter integration\_test | Flujos HU-01, HU-02, HU-03 por rol | Escenarios Gherkin en verde |
| Carga / rendimiento | k6 (HTTP, gRPC, WebSockets, MQTT vía xk6-mqtt), JMeter (escenarios legados y reportes HTML) | Capacidad y latencia | Umbrales de la tabla 12.4.3 |
| Resiliencia | AWS Fault Injection Service, Chaos Mesh | Caída de AZ, pods, broker | Sin pérdida de pedidos; recuperación < RTO |

### 12.4.2 Escenarios de Carga

| **Escenario** | **Perfil** | **Duración** | **Objetivo** |
| --- | --- | --- | --- |
| Smoke | 5 VUs | 1 min | Validar despliegue (en cada PR afectado) |
| Load (pico almuerzo) | Rampa a 500 RPS de creación de pedidos + 5.000 RPS de lectura | 30 min | p95 < 400 ms, errores < 0,1% |
| Stress | Rampa hasta 2× pico | 20 min | Identificar punto de quiebre y verificar escalado Karpenter < 60 s |
| Spike | 0 → 1.500 RPS en 30 s | 10 min | Sin errores 5xx sostenidos; HPA/KEDA reaccionan |
| Soak tracking | 20.000 conexiones MQTT publicando cada 5 s + 20.000 WebSockets | 4 h | p95 e2e < 300 ms; sin fugas de memoria |
| Dispatch | 200 eventos/s en order-ready-topic | 30 min | p99 asignación < 1 s |

### 12.4.3 Script k6 de Referencia (pico de almuerzo)

// infra/k6/order-lunch-peak.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

export const options = {
 scenarios: {
 lunch\_peak: {
 executor: 'ramping-arrival-rate',
 startRate: 50,
 timeUnit: '1s',
 preAllocatedVUs: 200,
 maxVUs: 1500,
 stages: [
 { target: 200, duration: '5m' },
 { target: 500, duration: '10m' },
 { target: 500, duration: '10m' },
 { target: 0, duration: '5m' },
 ],
 },
 },
 thresholds: {
 http\_req\_failed: ['rate<0.001'],
 'http\_req\_duration{endpoint:create\_order}': ['p(95)<400', 'p(99)<800'],
 'http\_req\_duration{endpoint:get\_order}': ['p(95)<150'],
 },
};

const BASE\_URL = \_\_ENV.BASE\_URL;
const TOKEN = \_\_ENV.CUSTOMER\_TOKEN;
const TENANT\_ID = \_\_ENV.TENANT\_ID;

export default function () {
 const headers = {
 'Content-Type': 'application/json',
 Authorization: `Bearer ${TOKEN}`,
 'Idempotency-Key': uuidv4(),
 };
 const payload = JSON.stringify({
 tenantId: TENANT\_ID,
 lines: [{ sku: 'SKU-ALMUERZO-01', quantity: 1 }],
 deliveryAddress: { lat: -0.1807, lon: -78.4678, reference: 'Prueba de carga' },
 paymentMethod: 'CARD\_TOKEN\_TEST',
 });

 const res = http.post(`${BASE\_URL}/v1/orders`, payload, { headers, tags: { endpoint: 'create\_order' } });
 check(res, { 'order created 201': (r) => r.status === 201 });

 if (res.status === 201) {
 const id = res.json('orderId');
 const get = http.get(`${BASE\_URL}/v1/orders/${id}`, { headers, tags: { endpoint: 'get\_order' } });
 check(get, { 'order readable 200': (r) => r.status === 200 });
 }
 sleep(1);
}

### 12.4.4 Criterios de Verificación QA vs. Producción

| **Dimensión** | **QA / Staging** | **Producción** |
| --- | --- | --- |
| Datos | Sintéticos generados por fixtures; ambiente SRI de **pruebas** (tipo ambiente = 1) | Reales; SRI ambiente de **producción** (tipo ambiente = 2) |
| Escala | 1/4 de capacidad de producción; Karpenter con límites reducidos | Capacidad completa Multi-AZ |
| Pruebas | Carga y caos completos | Sondas sintéticas, canary analysis, game days trimestrales |
| Despliegue | Automático al merge | Aprobación manual + canario 10% con rollback automático |
| Evidencia | Reportes k6/JMeter adjuntos al PR de release | Dashboards SLO y reporte mensual de disponibilidad |

## 12.5 Definición de Hecho (Definition of Done) por Microservicio

Un microservicio o módulo se considera terminado cuando:

1. Respeta la estructura hexagonal domain / ports / adapters verificada por reglas de arquitectura.
2. Incluye pruebas unitarias iniciales (\*Test.java, \*\_test.go, \*.spec.ts, test\_\*.py) y pruebas de integración de sus adaptadores.
3. nx affected:test y nx affected:build pasan de forma hermética en CI.
4. Expone OpenAPI/GraphQL/proto documentado y README con ejecución local.
5. Publica métricas, trazas y logs estructurados y tiene dashboard y alertas.
6. Tiene Dockerfile multi-stage, imagen firmada en ECR y Helm values para QA y PROD.
7. Su base de datos está aprovisionada por Terraform con plan de backup.
8. docs/PROGRESS.md se actualiza marcando el requerimiento [REQ-XX] correspondiente y los commits siguen Conventional Commits.

## 12.6 Registro de Decisiones de Arquitectura (ADR) Iniciales

| **ADR** | **Decisión** | **Estado** |
| --- | --- | --- |
| ADR-001 | Monorepo Nx políglota | Aceptada |
| ADR-002 | Arquitectura hexagonal obligatoria en todos los servicios | Aceptada |
| ADR-003 | CQRS + Transactional Outbox en Core Order | Aceptada |
| ADR-004 | Go para Fleet Dispatch y Tracking | Aceptada |
| ADR-005 | Kafka para eventos de dominio, RabbitMQ para colas de trabajo | Aceptada |
| ADR-006 | MQTT (EMQX) para repartidores, WebSockets para clientes | Aceptada |
| ADR-007 | Karpenter en lugar de Cluster Autoscaler | Aceptada |
| ADR-008 | VPC Peering inicial con migración planificada a Transit Gateway | Aceptada |
| ADR-009 | ACL hacia proveedor SRI autorizado en lugar de integración SOAP directa | Aceptada |
| ADR-010 | Kong como API Gateway en EKS detrás de Cloudflare | Aceptada |
| ADR-011 | n8n para orquestación de flujos de negocio | Aceptada |
| ADR-012 | Puerto de IA desacoplado del proveedor de modelos | Aceptada |
| ADR-013 | Perfil de ejecución AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero | Aceptada (solo perfil Academy) |

# 13. Perfil de Ejecución y Despliegue Efímero en AWS Academy

## 13.1 Propósito y Principio Rector

Los capítulos 1 a 12 describen la **Arquitectura Objetivo de Producción (Enterprise Target Architecture)**, que sigue siendo el estado ideal y la referencia de diseño del sistema. Este capítulo define un segundo **perfil de ejecución**, el **Perfil AWS Academy**, que permite construir, validar, evidenciar y presentar la plataforma dentro de AWS Academy Learner Lab (acceso por Canvas), bajo sus restricciones de IAM y un presupuesto de USD 100.

**Principio rector — “mismo código, distinto perfil”:** el perfil Academy **no** introduce una arquitectura paralela. Los 16 microservicios, sus contratos (.proto, Avro, OpenAPI, GraphQL), su estructura hexagonal y sus imágenes Docker son idénticos en ambos perfiles. Solo cambian:

1. Los **adaptadores de infraestructura** seleccionados por configuración (perfil Spring academy, variables de entorno en Go/Node/Python).
2. Los **valores de Helm** (infra/helm/values/academy/).
3. El **entorno de Terraform** (infra/terraform/envs/academy-\*).

La arquitectura hexagonal (Capítulo 5) es precisamente lo que hace posible esta sustitución: por ejemplo, el puerto OrderReadModelPort tiene un adaptador Elasticsearch en el perfil objetivo y un adaptador PostgreSQL (esquema order\_read) en el perfil Academy, sin modificar el dominio ni los casos de uso.

| **Dimensión** | **Perfil Objetivo (Producción ideal)** | **Perfil AWS Academy** |
| --- | --- | --- |
| Finalidad | Operación comercial con SLO 99,99% | Desarrollo, validación académica, evidencia y presentación final |
| Ciclo de vida de la infraestructura | Permanente | **Efímero**: apply → validar → grabar evidencia → destroy |
| Presupuesto | Según demanda | Tope consumible: **USD 20** de los USD 100 asignados |
| IAM | Roles dedicados, IRSA/Pod Identity, OIDC | Solo LabRole / LabInstanceProfile preexistentes |
| Servicios de datos y mensajería | Gestionados (MSK, ElastiCache, Amazon MQ, RDS Multi-AZ, OpenSearch) | **In-cluster** vía Helm/operadores + 1 RDS Single-AZ |
| Red | Multi-VPC, 3 AZ, Transit Gateway | 1 VPC, 2 AZ (mínimo exigido por EKS), 1 NAT Gateway o ninguno |

## 13.2 Restricciones del Entorno AWS Academy Learner Lab

| **Restricción** | **Detalle** | **Consecuencia arquitectónica** |
| --- | --- | --- |
| Regiones | El acceso a servicios está limitado a us-east-1 y us-west-2 | Todo el perfil se despliega en us-east-1 |
| IAM | No se pueden crear roles, usuarios, políticas ni proveedores OIDC; existen LabRole y el perfil de instancia LabInstanceProfile preconfigurados | Clúster y nodos usan LabRole; no hay IRSA ni Pod Identity |
| vockey | Es el **par de claves EC2** del laboratorio, no un rol IAM | Solo se usa si se requiere SSH a un nodo; el acceso preferente es SSM Session Manager |
| Tipos de instancia | La documentación del laboratorio limita los tipos de instancia (familias pequeñas, hasta tamaño medium) | Nodos t3.medium (x86\_64) o t4g.medium (ARM Graviton) |
| Credenciales | Temporales; se renuevan en cada sesión del laboratorio (≈ 4 h) | Los scripts verifican aws sts get-caller-identity antes de cada operación |
| Fin de sesión | Las instancias EC2 en ejecución pueden detenerse, pero el plano de control EKS, el NAT Gateway, el balanceador y RDS **pueden seguir facturando** | Política obligatoria: **nunca dejar el clúster encendido al cerrar la sesión**; terraform destroy al final de cada ciclo |
| EKS Auto Mode / Karpenter | Requieren crear roles, iam:PassRole sobre roles específicos, colas SQS de interrupción y permisos IRSA | Se reemplazan por un **Managed Node Group** tradicional |
| Presupuesto | Al agotarse el crédito el laboratorio se deshabilita y los recursos pueden eliminarse | Tope interno de USD 20 con medidor de sesión (Anexo C) |

Las restricciones del Learner Lab cambian con el tiempo. Antes de cada hito se revisa el README del laboratorio vigente en Canvas y se registra cualquier diferencia en docs/PROGRESS.md.

## 13.3 Adaptación de IAM y Permisos (LabRole)

| **Componente** | **Perfil Objetivo** | **Perfil AWS Academy** | **Implementación** |
| --- | --- | --- | --- |
| Rol del clúster EKS | Rol dedicado bm-eks-cluster-role | LabRole | data "aws\_iam\_role" "lab" { name = "LabRole" } → role\_arn del clúster |
| Rol de nodos | Roles por NodePool de Karpenter | LabRole en el Managed Node Group | node\_role\_arn = data.aws\_iam\_role.lab.arn |
| Autoescalado de nodos | Karpenter (JIT < 60 s, bin-packing, Spot) | Managed Node Group min=2, desired=3, max=4 | Ajuste manual o por script; Cluster Autoscaler opcional solo si LabRole concede permisos de Auto Scaling |
| Permisos de pods hacia AWS | IRSA / EKS Pod Identity con un rol por servicio | **Herencia del perfil de instancia del nodo** (LabRole) mediante IMDSv2 | Launch template con http\_tokens = required y http\_put\_response\_hop\_limit = 2 para que los pods obtengan credenciales del nodo con el SDK estándar |
| Proveedor OIDC del clúster | Creado por Terraform | **No se crea** | enable\_irsa desactivado; ningún ServiceAccount lleva anotación eks.amazonaws.com/role-arn |
| Driver EBS CSI | Add-on con rol IRSA | Add-on sin rol de cuenta de servicio (usa el rol del nodo) | aws\_eks\_addon "aws-ebs-csi-driver" sin service\_account\_role\_arn |
| Exposición del gateway | AWS Load Balancer Controller (IRSA) | Controlador de servicios integrado de Kubernetes, Service type: LoadBalancer con anotación NLB | Un único NLB para Kong |
| Secretos | Secrets Manager + External Secrets Operator | **Kubernetes Secrets** generados por el script de despliegue a partir de las salidas de Terraform | Ningún secreto se versiona; .env.academy está en .gitignore |
| Acceso administrativo | IAM Identity Center + bastion por SSM | Identidad de la sesión del laboratorio como administradora del clúster (access entry del creador) | bootstrap\_cluster\_creator\_admin\_permissions = true |

**Controles compensatorios.** Como todos los pods heredan los permisos de LabRole, se aplican tres medidas para no diluir el principio de mínimo privilegio: (1) con la aplicación de políticas de red del VPC CNI habilitada (enableNetworkPolicy), una NetworkPolicy de salida bloquea 169.254.169.254/32 para todos los pods del espacio de nombres bm-apps excepto los etiquetados aws-access: "true" (tracking-service, billing-sri-acl, ai-vision-service y el CronJob de respaldo); (2) los adaptadores AWS solo existen en esos componentes; (3) el perfil Academy no maneja datos personales reales. Esta concesión se documenta como **ADR-013** y no se traslada al perfil objetivo.

## 13.4 Cómputo: Managed Node Group en Lugar de Karpenter

| **Parámetro** | **Valor Academy** | **Justificación** |
| --- | --- | --- |
| Tipo de instancia | t3.medium (2 vCPU, 4 GiB) por defecto; t4g.medium si el laboratorio lo permite | Dentro del límite de tamaño del laboratorio; t4g es ≈ 20% más barata y las imágenes ya son multi-arquitectura |
| Capacidad | ON\_DEMAND | Spot no aporta en sesiones cortas y añade interrupciones durante la grabación |
| Escalado | min 2 / desired 3 / max 4 | 3 nodos sostienen el perfil completo; el cuarto se usa en la demostración de elasticidad |
| Disco | gp3 30 GiB por nodo | Suficiente para imágenes y PVC pequeños |
| Densidad de pods | VPC CNI con *prefix delegation* (ENABLE\_PREFIX\_DELEGATION=true, maxPods=110) | Sin ella, una t3.medium admite solo 17 pods; el límite real pasa a ser la memoria |
| Subred de nodos | Privada con NAT (opción A) o pública con IP pública (opción B) | Ver 13.6 |

**Presupuesto de memoria del clúster (3 × 4 GiB = 12 GiB; ≈ 10,5 GiB asignables):**

| **Bloque** | **Componentes** | **Requests de memoria** |
| --- | --- | --- |
| Sistema EKS | CoreDNS, kube-proxy, VPC CNI, EBS CSI, metrics-server | ≈ 0,9 GiB |
| Mensajería | Kafka (Strimzi, 1 broker KRaft, heap 512 MiB) + operador + Apicurio Registry (en memoria) | ≈ 1,6 GiB |
| Datos in-cluster | Redis standalone, RabbitMQ (1 réplica), Mosquitto | ≈ 0,7 GiB |
| Borde y automatización | Kong DB-less, n8n, Strapi | ≈ 1,1 GiB |
| Observabilidad | Prometheus (retención 6 h), Grafana, kube-state-metrics, node-exporter | ≈ 1,0 GiB |
| Microservicios Java (5) | JVM con -XX:MaxRAMPercentage=75, límite 512 MiB | ≈ 2,5 GiB |
| Microservicios Go (2), Node (3), Python (3) | Límites de 64–256 MiB | ≈ 1,4 GiB |
| **Total** |  | **≈ 9,2 GiB** (margen ≈ 12%) |

Para los ciclos efímeros por hito no se despliega todo: solo el subconjunto del hito más sus dependencias (por ejemplo, para HU-01 bastan Order Command, Fleet Engine, Kafka, Redis y Mosquitto), con 2 nodos.

## 13.5 Optimización de Costos: Servicios In-Cluster

| **Servicio objetivo (gestionado)** | **Sustituto en el Perfil Academy** | **Forma de instalación** | **Configuración clave** | **Paridad funcional** |
| --- | --- | --- | --- | --- |
| Amazon MSK (Kafka) | **Apache Kafka con Strimzi** | Chart oficial oci://quay.io/strimzi-helm/strimzi-kafka-operator + CR Kafka y KafkaNodePool | 1 nodo KRaft con rol controller+broker, replication.factor=1, PVC gp3 5 GiB | Mismos tópicos, mismas claves de partición, mismos esquemas Avro |
| Schema Registry (Glue / Confluent) | **Apicurio Registry** en memoria | Manifiesto infra/k8s/academy/apicurio.yaml | API compatible con Confluent (/apis/ccompat/v7) | Los mismos serializadores Avro funcionan sin cambios |
| Amazon ElastiCache (Redis) | **Redis standalone** | Chart Helm interno infra/helm/redis-standalone con imagen oficial redis:7.4-alpine | 1 réplica, maxmemory 256mb, allkeys-lru, sin persistencia | GEOSEARCH, Pub/Sub y caché idénticos |
| Amazon MQ (RabbitMQ) | **RabbitMQ** | RabbitMQ Cluster Operator oficial + CR RabbitmqCluster | 1 réplica, 512 MiB | Mismos exchanges, colas y DLQ |
| RDS PostgreSQL Multi-AZ (instancias dedicadas) | **1 instancia RDS PostgreSQL 16 db.t4g.micro Single-AZ** | Terraform | 20 GiB gp3, **13 esquemas lógicos** con un rol por servicio, respaldos automáticos 1 día | Aislamiento por esquema y credencial en lugar de por instancia |
| Amazon OpenSearch (lectura CQRS) | Esquema order\_read en la misma RDS + Redis | Adaptador PostgresOrderReadModelAdapter (perfil Spring academy) | Índices GIN para búsqueda por texto | CQRS se conserva: modelo de lectura separado y alimentado por eventos |
| EMQX (MQTT, broker de alta capacidad) | **Eclipse Mosquitto 2** | Manifiesto infra/k8s/academy/mosquitto.yaml (≈ 10 MiB de memoria) | MQTT 5, suscripciones compartidas $share/..., autenticación por contraseña | Mismos tópicos y QoS |
| Cloudflare WAF + Bastion EC2 | Kong (JWT + rate limiting) detrás de 1 NLB; acceso a datos por kubectl port-forward | Helm kong/kong DB-less | Plugins jwt, rate-limiting (política local) | Mismas políticas de API; WAF perimetral no se demuestra |
| Secrets Manager | Kubernetes Secrets | Script de despliegue | Generados desde salidas de Terraform | Mismas variables de entorno en los pods |
| AWS Backup | Respaldos automáticos de RDS (1 día) + CronJob pg\_dump a S3 | Terraform + CronJob | Diario y bajo demanda antes de cada destroy | Evidencia de REQ-24 |
| DynamoDB (tracking\_history) | **Se mantiene** DynamoDB on-demand | Terraform (pila persistente) | Facturación por solicitud; costo despreciable al volumen de pruebas | Idéntica |

**Advertencia sobre Bitnami.** Desde el 28 de agosto de 2025 la mayoría de imágenes versionadas de docker.io/bitnami pasaron al repositorio docker.io/bitnamilegacy, que ya no recibe actualizaciones ni parches de seguridad. Por ello el perfil Academy **no utiliza charts de Bitnami**: emplea operadores y charts oficiales de cada proyecto (Strimzi, RabbitMQ Cluster Operator, Kong, prometheus-community) e imágenes oficiales (redis, eclipse-mosquitto, n8nio/n8n).

### 13.5.1 Distribución de los 13 Esquemas Lógicos en la RDS Única

| **#** | **Esquema** | **Servicio propietario** | **Rol de base de datos** | **Equivalente en el perfil objetivo** |
| --- | --- | --- | --- | --- |
| 1 | auth\_tenant | auth-tenant-service | svc\_auth | auth\_tenant\_db |
| 2 | order\_write | order-command-service | svc\_order\_cmd | order\_write\_db |
| 3 | order\_read | order-query-service | svc\_order\_qry | order\_read\_idx (OpenSearch) |
| 4 | payment | payment-service | svc\_payment | payment\_db |
| 5 | inventory | inventory-service | svc\_inventory | inventory\_db |
| 6 | catalog | catalog-service (Strapi) | svc\_catalog | catalog\_db |
| 7 | fleet | fleet-dispatch-engine (PostGIS) | svc\_fleet | fleet\_db |
| 8 | billing | billing-sri-acl | svc\_billing | billing\_db |
| 9 | notification | notification-service | svc\_notification | notification\_log (DynamoDB) |
| 10 | reporting | reporting-service | svc\_reporting | reporting\_db |
| 11 | ai\_audit | ai-vision-service | svc\_ai | ai\_inference\_audit (DynamoDB) |
| 12 | merchant | merchant-ops-service | svc\_merchant | merchant\_db |
| 13 | n8n | n8n-orchestrator | svc\_n8n | n8n\_db |

Cada rol recibe USAGE y CREATE únicamente sobre su esquema, su search\_path queda fijado a ese esquema y se revoca CREATE sobre public. Ningún rol puede leer el esquema de otro servicio, de modo que el principio *Database per Service* (REQ-11) se conserva como frontera lógica aunque físicamente exista una sola instancia. Con DynamoDB (tracking\_history) y Redis, el perfil mantiene 14 almacenes de datos más caché.

## 13.6 Reducción de Red: 1 VPC, Costo Fijo < USD 0,15/hora

EKS exige subredes en al menos **dos zonas de disponibilidad**, por lo que el mínimo viable es una VPC con 2 AZ.

![Figura 14](data:image/png;base64...)

Figura 14

| **Opción** | **Topología** | **Costo fijo de plataforma y red** | **Cuándo usarla** |
| --- | --- | --- | --- |
| **A — Recomendada** | Nodos en subredes privadas, **1 NAT Gateway** en una sola AZ | Plano de control EKS USD 0,10/h + NAT USD 0,045/h = **USD 0,145/h** | Presentación final y ciclos que demuestran la segmentación de red |
| **B — Ahorro máximo** | Nodos en subredes públicas con IP pública, sin NAT; RDS sigue en subred privada | EKS USD 0,10/h + ≈ USD 0,015/h por IPv4 públicas = **≈ USD 0,115/h** | Ciclos efímeros de validación de integración |

Se eliminan los VPC Interface Endpoints (USD 0,01/h cada uno por AZ) y se conservan solo los Gateway Endpoints de S3 y DynamoDB, que no tienen costo. La opción se selecciona con la variable Terraform nodes\_in\_public\_subnets.

## 13.7 Modelo de Costos y Presupuesto

**Tarifas de referencia on-demand en us-east-1 utilizadas para la estimación** (deben confirmarse en la calculadora de precios de AWS antes del primer despliegue):

| **Recurso** | **Tarifa** | **Cantidad (perfil completo)** | **USD/h** |
| --- | --- | --- | --- |
| Plano de control EKS (soporte estándar) | 0,10 /h | 1 | 0,100 |
| NAT Gateway (opción A) | 0,045 /h + 0,045 /GB | 1 | 0,045 |
| Nodos t3.medium | 0,0416 /h | 3 | 0,125 |
| RDS db.t4g.micro Single-AZ + 20 GiB gp3 | 0,016 /h + almacenamiento | 1 | 0,019 |
| Network Load Balancer | 0,0225 /h + LCU | 1 | 0,023 |
| Direcciones IPv4 públicas | 0,005 /h | 3 | 0,015 |
| Volúmenes EBS gp3 (nodos y PVC) | 0,08 /GB-mes | ≈ 105 GB | 0,012 |
| **Total perfil completo (opción A, 3 nodos)** |  |  | **≈ 0,34** |
| **Total ciclo de integración (opción B, 2 nodos, sin NLB)** |  |  | **≈ 0,22** |

**Advertencia de versión de Kubernetes:** una versión de EKS fuera del soporte estándar factura **USD 0,60/h** de plano de control (soporte extendido). La variable kubernetes\_version debe apuntar a una versión vigente en soporte estándar, verificada con aws eks describe-cluster-versions antes de cada hito.

**Plan de consumo del presupuesto (tope interno USD 20):**

| **Actividad** | **Sesiones** | **Horas por sesión (incluye ≈ 25 min de apply + destroy)** | **USD/h** | **Subtotal USD** |
| --- | --- | --- | --- | --- |
| Ciclos efímeros de integración por hito (H1–H5) | 8 | 2,5 | 0,22 | 4,40 |
| Ensayos generales con perfil completo | 2 | 3,0 | 0,34 | 2,04 |
| Día de presentación final | 1 | 8,0 | 0,34 | 2,72 |
| Pila persistente (ECR, S3, DynamoDB, estado Terraform) durante ≈ 2 meses | — | — | — | 1,50 |
| Transferencia de datos, NAT por GB, Lambda, Athena | — | — | — | 1,50 |
| Reserva para imprevistos (destroy fallido, reintentos) | — | — | — | 3,00 |
| **Total proyectado** |  |  |  | **≈ 15,16** |

El total proyectado (≈ USD 15) queda por debajo del tope de USD 20 y equivale a menos del 20% del crédito de USD 100. El script scripts/academy/cost-meter.sh (Anexo C) acumula horas por sesión y detiene el flujo si el gasto estimado supera USD 18.

## 13.8 Estrategia de Desarrollo Incremental

![Figura 15](data:image/png;base64...)

Figura 15

### 13.8.1 Bucle 1 — Desarrollo Local Diario con Docker Compose

* Entorno completo desacoplado de AWS en deploy/compose/docker-compose.yml (Anexo C.7), organizado por perfiles: infra (PostgreSQL+PostGIS, Redis, Kafka KRaft, Apicurio Registry, RabbitMQ, Mosquitto, DynamoDB Local, Mailpit), apps (los microservicios construidos desde el monorepo), edge (Kong, n8n), observability (Prometheus, Grafana, Kafka UI).
* Los mismos scripts SQL de esquemas (Anexo C.4) se usan localmente y en RDS, garantizando paridad.
* Requisito de hardware de referencia: 16 GiB de RAM para levantar todos los perfiles; con 8 GiB se levantan infra y los servicios del hito en curso.
* Cada entregable termina con un **video demostrativo local** (ver 13.9) y la actualización de docs/PROGRESS.md.

### 13.8.2 Bucle 2 — Ciclo de Vida Efímero en la Nube

Se ejecuta **solo** cuando un hito necesita demostrar algo que no existe localmente: EKS, RDS, NLB, autoescalado de pods, DynamoDB real, ECR o Terraform.

1. **Precondición:** imágenes del commit etiquetado en ECR (pila persistente) y sesión del Learner Lab iniciada con credenciales copiadas a ~/.aws/credentials.
2. **up.sh:** terraform apply de academy-ephemeral (≈ 15 min), update-kubeconfig, instalación de la plataforma in-cluster, creación de esquemas, despliegue de los servicios del hito.
3. **Validación de integración:** pruebas de humo k6, verificación de tópicos, consultas al gateway y paneles de Grafana.
4. **Grabación de evidencia** del hito en AWS.
5. **down.sh:** respaldo pg\_dump a S3, eliminación del servicio LoadBalancer, terraform destroy y verificación de recursos huérfanos (NLB, volúmenes EBS, NAT, ENI).
6. Registro en docs/evidence/EVIDENCE.md del costo estimado y la duración del ciclo.

### 13.8.3 Bucle 3 — Despliegue Final

El clúster completo se enciende únicamente el día de la presentación final (ver 13.10), tras dos ensayos generales previos.

### 13.8.4 Matriz de Hitos por Bucle

| **Hito** | **Demostración local (Compose)** | **Demostración en AWS Academy (efímera)** | **Evidencia en video** |
| --- | --- | --- | --- |
| H0 — Fundación | Monorepo, nx graph, nx affected, commitlint | — (no requiere nube) | EV-H0-01 Monorepo y CI |
| H1 — Plataforma | — | terraform apply completo, EKS + nodos LabRole, RDS, VPC; terraform destroy | EV-H1-01 IaC efímera de punta a punta |
| H2 — Núcleo transaccional | Checkout, CQRS, outbox, JWT en Kong | Servicios en EKS con esquemas en RDS, NLB | EV-H2-01 Pedido de punta a punta |
| H3 — Logística en tiempo real | HU-01 y HU-02 con Mosquitto y Redis | HU-01 medida con métricas Prometheus en EKS; DynamoDB real | EV-H3-01 Asignación concurrente; EV-H3-02 Tracking < 300 ms |
| H4 — Cumplimiento y automatización | ACL SRI contra ambiente de pruebas del proveedor; n8n HU-03 | n8n en EKS con WhatsApp sandbox | EV-H4-01 Factura y RIDE; EV-H4-02 Reporte diario |
| H5 — Operación | k6 local, Grafana | HPA escalando bajo k6, kill de pods con PDB, backup a S3 | EV-H5-01 Elasticidad y resiliencia; EV-H5-02 Backup y restauración |

## 13.9 Estrategia de Evidencia por Video

| **Elemento** | **Estándar** |
| --- | --- |
| Nomenclatura | EV-<hito>-<nn>\_<req-principal>\_<slug>\_<AAAA-MM-DD>.mp4, por ejemplo EV-H3-01\_REQ-15\_asignacion-concurrente\_2026-12-03.mp4 |
| Duración | 3–6 minutos por video; un objetivo por video |
| Guion obligatorio | (1) objetivo y requerimientos [REQ-XX] cubiertos; (2) estado inicial (docker compose ps o kubectl get nodes,pods -A); (3) ejecución del flujo; (4) evidencia medible (métrica, log, tabla, respuesta HTTP); (5) cierre: en la nube, mostrar terraform destroy terminado y la verificación de cero recursos |
| Herramientas | OBS Studio (1080p, 30 fps), terminal con fuente ≥ 16 pt, Grafana en modo kiosco |
| Almacenamiento | Fuera del repositorio (YouTube no listado o Google Drive institucional); en el repositorio solo el índice |
| Índice | docs/evidence/EVIDENCE.md: ID, fecha, hito, REQ, perfil (Local/Academy), enlace, commit SHA, costo estimado del ciclo |
| Vínculo con avance | Cada entrada de PROGRESS.md que marca un [REQ-XX] como completado referencia al menos un ID de evidencia |

## 13.10 Día de la Presentación Final

| **Tiempo relativo** | **Acción** | **Responsable** |
| --- | --- | --- |
| T − 2 días | Ensayo general completo #2 en AWS Academy; destroy al terminar | DevOps Lead |
| T − 1 día | Verificar versión de EKS en soporte estándar, saldo del laboratorio y que las imágenes release-final estén en ECR | DevOps Lead |
| T − 120 min | Iniciar sesión del Learner Lab, renovar credenciales, scripts/academy/up.sh --profile full | DevOps Lead |
| T − 90 min | Plataforma in-cluster lista; carga de datos semilla (tenants, catálogo, repartidores simulados) | Backend Lead |
| T − 45 min | k6 smoke y precalentamiento (JIT de la JVM, caché de catálogo); paneles de Grafana abiertos | QA Lead |
| T − 15 min | Activar monitor HTTP de Site24x7 contra el DNS del NLB; dejar listos los videos de respaldo | QA Lead |
| T | Demostración en vivo: HU-01, HU-02, HU-03, factura SRI, escalado HPA bajo k6 | Equipo |
| T + 30 min | scripts/academy/down.sh, verificación de cero recursos y registro del costo final | DevOps Lead |

**Plan de contingencia:** si el laboratorio no está disponible o apply falla dos veces, la demostración continúa con el entorno Docker Compose local y los videos de evidencia en AWS ya grabados por hito. Como la sesión del laboratorio dura ≈ 4 horas, se inicia una sesión nueva justo antes de T − 120 min para que su vencimiento no coincida con la demostración.

## 13.11 Riesgos Específicos del Perfil AWS Academy

| **Riesgo** | **Probabilidad** | **Impacto** | **Mitigación** |
| --- | --- | --- | --- |
| Olvidar destruir el clúster al cerrar la sesión | Media | Alto (EKS + NAT ≈ USD 3,50/día) | down.sh obligatorio, cost-meter.sh, recordatorio en el calendario al finalizar cada sesión |
| terraform destroy bloqueado por NLB o ENI huérfanos | Media | Medio | down.sh elimina primero el Service LoadBalancer y espera su borrado; verificación posterior con AWS CLI |
| Cambio de restricciones del laboratorio | Media | Medio | Revisión del README del laboratorio antes de cada hito; variables Terraform para tipo de instancia y región |
| Memoria insuficiente en t3.medium | Media | Medio | Presupuesto de memoria (13.4), límites estrictos, despliegue parcial por hito |
| Pérdida del estado de Terraform | Baja | Alto | Backend S3 con versionado y bloqueo nativo (use\_lockfile) en la pila persistente |
| Expiración de credenciales a mitad de un apply | Media | Medio | Iniciar operaciones con más de 60 min de sesión restante; apply es idempotente y se puede reanudar |
| Agotamiento del crédito de USD 100 | Baja | Crítico | Tope interno de USD 20 y medidor de sesión |

## 13.12 Brecha Respecto a la Arquitectura Objetivo

| **Capacidad objetivo** | **¿Se demuestra en Academy?** | **Compensación** |
| --- | --- | --- |
| Uptime 99,99% Multi-AZ (3 AZ) | No | Se demuestra resiliencia a nivel de pod (réplicas, PDB, *readiness probes*) y se documenta el diseño Multi-AZ en Terraform del perfil objetivo, validado con terraform validate y checkov |
| Karpenter (JIT < 60 s, bin-packing, Spot, Graviton) | No | Se demuestra elasticidad de pods (HPA) y el escalado manual del node group; los NodePools quedan versionados (Capítulo 8) |
| Transit Gateway y VPN on-premise | No | Respaldo pg\_dump a S3 y descarga al equipo local como simulación del sitio on-premise (REQ-19) |
| MSK, ElastiCache, Amazon MQ, OpenSearch | Sustituidos | Mismos protocolos y contratos con equivalentes in-cluster; cambiar de perfil es un cambio de configuración, no de código |
| Cloudflare WAF | No (opcional con plan gratuito y dominio propio) | Rate limiting y JWT en Kong |
| IRSA / mínimo privilegio por servicio | No | Controles compensatorios de 13.3 y ADR-013 |

# Anexo A. Glosario

| **Término** | **Definición** |
| --- | --- |
| ACL | Anti-Corruption Layer: capa que traduce un modelo externo al lenguaje del dominio propio |
| Bin-packing | Consolidación de pods en el menor número de nodos posible |
| BFF | Backend-for-Frontend: API especializada por canal de cliente |
| CQRS | Separación de responsabilidades de comando y consulta |
| ETA | Tiempo estimado de llegada |
| JIT | Just-in-Time: aprovisionamiento en el momento de la necesidad |
| KEDA | Kubernetes Event-Driven Autoscaling |
| PITR | Point-in-Time Recovery |
| RIDE | Representación Impresa del Documento Electrónico (SRI) |
| RPO / RTO | Objetivo de punto de recuperación / tiempo de recuperación |
| XAdES-BES | Estándar de firma electrónica avanzada XML exigido por el SRI |
| IMDSv2 | Servicio de metadatos de instancia EC2 con tokens de sesión; vía por la que los pods heredan credenciales del nodo en el Perfil AWS Academy |
| KRaft | Modo de Kafka sin ZooKeeper, con quórum de controladores propio |
| LabRole | Rol IAM preexistente de AWS Academy Learner Lab, único rol utilizable por clúster, nodos y servicios en el Perfil Academy |
| Learner Lab | Entorno sandbox de AWS Academy con presupuesto y sesiones temporizadas, accesible desde Canvas |

# Anexo B. Plantilla Inicial de docs/PROGRESS.md

# PROGRESS — BarrioMarket / LocalDelivery Engine

## Estado por requerimiento
- [ ] [REQ-01] Monorepo Nx — branch: feat/nx-workspace
- [ ] [REQ-13] Terraform modular — branch: infra/network-multi-az
- [x] [REQ-10] Principios de diseño — definido en architecture-proposal.md §5.3
- [x] [REQ-16] Arquitecturas — definido en architecture-proposal.md §5.1–5.2
- [ ] [REQ-13] Perfil AWS Academy — bootstrap de pila persistente (scripts/academy/bootstrap.sh)

## Microservicio en construcción
- order-command-service (feat/order-command-service)

## Log de arquitectura
- 2026-11-17: Aprobada propuesta de arquitectura v1.0 (BM-ARCH-PROP-001)
- 2026-11-17: v1.1 — Perfil AWS Academy (Capítulo 13, Anexo C, ADR-013)

## Consumo AWS Academy
- Acumulado estimado: USD 0,00 / tope interno USD 20,00

# Anexo C. Anexo de Despliegue Práctico — Perfil de Ejecución y Despliegue Efímero en AWS Academy

Este anexo contiene los artefactos ejecutables del Perfil AWS Academy definido en el Capítulo 13. Todos los archivos se versionan en el monorepo en las rutas indicadas.

## C.1 Estructura de Directorios del Perfil

barriomarket/
├── infra/
│ ├── terraform/envs/
│ │ ├── academy-persistent/ # ECR, S3 de artefactos y backups, DynamoDB (se conserva entre ciclos)
│ │ └── academy-ephemeral/ # VPC, EKS + Managed Node Group (LabRole), RDS única (apply/destroy por ciclo)
│ ├── k8s/academy/ # Kafka (Strimzi), RabbitMQ, Mosquitto, Apicurio, NetworkPolicy, CronJob de backup
│ ├── helm/
│ │ ├── bm-service/ # chart genérico de microservicio
│ │ ├── redis-standalone/ # chart interno de Redis (imagen oficial)
│ │ └── values/academy/ # valores Academy por componente
│ └── sql/bm-schemas.sql # 13 esquemas y roles (local y RDS)
├── deploy/compose/ # entorno local completo con Docker Compose
├── scripts/academy/ # bootstrap.sh, up.sh, down.sh, deploy-platform.sh, cost-meter.sh
└── docs/evidence/EVIDENCE.md # índice de videos de evidencia

## C.2 Pila Persistente (infra/terraform/envs/academy-persistent)

Se aplica una única vez por cuenta del laboratorio con scripts/academy/bootstrap.sh. Su costo en reposo es de centavos al mes (almacenamiento de imágenes y objetos).

**main.tf**

terraform {
 required\_version = ">= 1.10.0"
 required\_providers {
 aws = {
 source = "hashicorp/aws"
 version = "~> 6.0"
 }
 }
 backend "s3" {}
}

provider "aws" {
 region = var.region
 default\_tags {
 tags = {
 Project = "barriomarket"
 Profile = "aws-academy"
 Stack = "persistent"
 }
 }
}

variable "region" {
 type = string
 default = "us-east-1"
}

variable "services" {
 type = list(string)
 default = [
 "auth-tenant-service", "order-command-service", "order-query-service", "payment-service",
 "inventory-service", "merchant-ops-service", "fleet-dispatch-engine", "tracking-service",
 "catalog-service", "billing-sri-acl", "bff-graphql", "notification-service",
 "reporting-service", "ai-vision-service",
 ]
}

data "aws\_caller\_identity" "current" {}

resource "aws\_ecr\_repository" "svc" {
 for\_each = toset(var.services)
 name = "barriomarket/${each.value}"
 image\_tag\_mutability = "MUTABLE"
 force\_delete = true

 image\_scanning\_configuration {
 scan\_on\_push = true
 }
}

resource "aws\_ecr\_lifecycle\_policy" "svc" {
 for\_each = aws\_ecr\_repository.svc
 repository = each.value.name
 policy = jsonencode({
 rules = [{
 rulePriority = 1
 description = "Conservar solo las 5 imagenes mas recientes"
 selection = {
 tagStatus = "any"
 countType = "imageCountMoreThan"
 countNumber = 5
 }
 action = { type = "expire" }
 }]
 })
}

resource "aws\_s3\_bucket" "artifacts" {
 bucket = "bm-academy-artifacts-${data.aws\_caller\_identity.current.account\_id}"
 force\_destroy = true
}

resource "aws\_s3\_bucket\_versioning" "artifacts" {
 bucket = aws\_s3\_bucket.artifacts.id
 versioning\_configuration {
 status = "Enabled"
 }
}

resource "aws\_s3\_bucket\_public\_access\_block" "artifacts" {
 bucket = aws\_s3\_bucket.artifacts.id
 block\_public\_acls = true
 block\_public\_policy = true
 ignore\_public\_acls = true
 restrict\_public\_buckets = true
}

resource "aws\_s3\_bucket\_lifecycle\_configuration" "artifacts" {
 bucket = aws\_s3\_bucket.artifacts.id
 rule {
 id = "expire-backups"
 status = "Enabled"
 filter {
 prefix = "backups/"
 }
 expiration {
 days = 30
 }
 noncurrent\_version\_expiration {
 noncurrent\_days = 7
 }
 }
}

resource "aws\_dynamodb\_table" "tracking\_history" {
 name = "bm-tracking-history"
 billing\_mode = "PAY\_PER\_REQUEST"
 hash\_key = "tripId"
 range\_key = "ts"

 attribute {
 name = "tripId"
 type = "S"
 }
 attribute {
 name = "ts"
 type = "N"
 }

 ttl {
 attribute\_name = "expiresAt"
 enabled = true
 }

 point\_in\_time\_recovery {
 enabled = true
 }
}

output "ecr\_registry" {
 value = "${data.aws\_caller\_identity.current.account\_id}.dkr.ecr.${var.region}.amazonaws.com"
}

output "artifacts\_bucket" {
 value = aws\_s3\_bucket.artifacts.bucket
}

output "tracking\_table" {
 value = aws\_dynamodb\_table.tracking\_history.name
}

## C.3 Pila Efímera (infra/terraform/envs/academy-ephemeral)

**versions.tf**

terraform {
 required\_version = ">= 1.10.0"
 required\_providers {
 aws = {
 source = "hashicorp/aws"
 version = "~> 6.0"
 }
 random = {
 source = "hashicorp/random"
 version = "~> 3.6"
 }
 }
 backend "s3" {}
}

provider "aws" {
 region = var.region
 default\_tags {
 tags = {
 Project = "barriomarket"
 Profile = "aws-academy"
 Stack = "ephemeral"
 }
 }
}

**variables.tf**

variable "region" {
 type = string
 default = "us-east-1"
}

variable "name" {
 type = string
 default = "bm-academy"
}

variable "kubernetes\_version" {
 description = "Version de EKS en soporte ESTANDAR. up.sh la detecta automaticamente."
 type = string
 default = "1.35"
}

variable "node\_instance\_type" {
 description = "t3.medium (x86\_64) o t4g.medium (ARM Graviton)"
 type = string
 default = "t3.medium"
}

variable "node\_min" {
 type = number
 default = 2
}

variable "node\_desired" {
 type = number
 default = 3
}

variable "node\_max" {
 type = number
 default = 4
}

variable "nodes\_in\_public\_subnets" {
 description = "true = opcion B (sin NAT Gateway); false = opcion A (1 NAT Gateway)"
 type = bool
 default = false
}

variable "postgres\_version" {
 type = string
 default = "16"
}

**network.tf**

data "aws\_availability\_zones" "available" {
 state = "available"
}

locals {
 azs = slice(data.aws\_availability\_zones.available.names, 0, 2)
}

module "vpc" {
 source = "terraform-aws-modules/vpc/aws"
 version = "~> 6.0"

 name = "${var.name}-vpc"
 cidr = "10.40.0.0/16"
 azs = local.azs

 public\_subnets = ["10.40.0.0/20", "10.40.16.0/20"]
 private\_subnets = ["10.40.32.0/19", "10.40.64.0/19"]

 map\_public\_ip\_on\_launch = true
 enable\_nat\_gateway = !var.nodes\_in\_public\_subnets
 single\_nat\_gateway = true
 enable\_dns\_hostnames = true
 enable\_dns\_support = true

 public\_subnet\_tags = {
 "kubernetes.io/role/elb" = "1"
 }
 private\_subnet\_tags = {
 "kubernetes.io/role/internal-elb" = "1"
 }
}

resource "aws\_vpc\_endpoint" "s3" {
 vpc\_id = module.vpc.vpc\_id
 service\_name = "com.amazonaws.${var.region}.s3"
 vpc\_endpoint\_type = "Gateway"
 route\_table\_ids = concat(module.vpc.private\_route\_table\_ids, module.vpc.public\_route\_table\_ids)
}

resource "aws\_vpc\_endpoint" "dynamodb" {
 vpc\_id = module.vpc.vpc\_id
 service\_name = "com.amazonaws.${var.region}.dynamodb"
 vpc\_endpoint\_type = "Gateway"
 route\_table\_ids = concat(module.vpc.private\_route\_table\_ids, module.vpc.public\_route\_table\_ids)
}

**eks.tf**

data "aws\_iam\_role" "lab" {
 name = "LabRole"
}

resource "aws\_eks\_cluster" "this" {
 name = var.name
 version = var.kubernetes\_version
 role\_arn = data.aws\_iam\_role.lab.arn

 vpc\_config {
 subnet\_ids = concat(module.vpc.private\_subnets, module.vpc.public\_subnets)
 endpoint\_public\_access = true
 endpoint\_private\_access = true
 }

 access\_config {
 authentication\_mode = "API\_AND\_CONFIG\_MAP"
 bootstrap\_cluster\_creator\_admin\_permissions = true
 }

 # Evita el cobro de soporte extendido (USD 0,60/h)
 upgrade\_policy {
 support\_type = "STANDARD"
 }
}

resource "aws\_eks\_addon" "vpc\_cni" {
 cluster\_name = aws\_eks\_cluster.this.name
 addon\_name = "vpc-cni"
 resolve\_conflicts\_on\_create = "OVERWRITE"
 configuration\_values = jsonencode({
 enableNetworkPolicy = "true"
 env = {
 ENABLE\_PREFIX\_DELEGATION = "true"
 WARM\_PREFIX\_TARGET = "1"
 }
 })
}

resource "aws\_eks\_addon" "kube\_proxy" {
 cluster\_name = aws\_eks\_cluster.this.name
 addon\_name = "kube-proxy"
}

resource "aws\_launch\_template" "nodes" {
 name\_prefix = "${var.name}-ng-"

 metadata\_options {
 http\_endpoint = "enabled"
 http\_tokens = "required"
 http\_put\_response\_hop\_limit = 2
 }

 block\_device\_mappings {
 device\_name = "/dev/xvda"
 ebs {
 volume\_size = 30
 volume\_type = "gp3"
 encrypted = true
 delete\_on\_termination = true
 }
 }

 tag\_specifications {
 resource\_type = "instance"
 tags = {
 Name = "${var.name}-node"
 }
 }
}

resource "aws\_eks\_node\_group" "default" {
 cluster\_name = aws\_eks\_cluster.this.name
 node\_group\_name = "${var.name}-ng"
 node\_role\_arn = data.aws\_iam\_role.lab.arn
 subnet\_ids = var.nodes\_in\_public\_subnets ? module.vpc.public\_subnets : module.vpc.private\_subnets
 ami\_type = startswith(var.node\_instance\_type, "t4g") ? "AL2023\_ARM\_64\_STANDARD" : "AL2023\_x86\_64\_STANDARD"
 instance\_types = [var.node\_instance\_type]
 capacity\_type = "ON\_DEMAND"

 scaling\_config {
 min\_size = var.node\_min
 desired\_size = var.node\_desired
 max\_size = var.node\_max
 }

 update\_config {
 max\_unavailable = 1
 }

 launch\_template {
 id = aws\_launch\_template.nodes.id
 version = aws\_launch\_template.nodes.latest\_version
 }

 labels = {
 "barriomarket/profile" = "academy"
 }

 depends\_on = [aws\_eks\_addon.vpc\_cni, aws\_eks\_addon.kube\_proxy]
}

resource "aws\_eks\_addon" "coredns" {
 cluster\_name = aws\_eks\_cluster.this.name
 addon\_name = "coredns"
 depends\_on = [aws\_eks\_node\_group.default]
}

# Sin service\_account\_role\_arn: el driver usa las credenciales del nodo (LabRole)
resource "aws\_eks\_addon" "ebs\_csi" {
 cluster\_name = aws\_eks\_cluster.this.name
 addon\_name = "aws-ebs-csi-driver"
 depends\_on = [aws\_eks\_node\_group.default]
}

**rds.tf**

resource "random\_password" "db\_admin" {
 length = 24
 special = false
}

resource "aws\_db\_subnet\_group" "this" {
 name = "${var.name}-db"
 subnet\_ids = module.vpc.private\_subnets
}

resource "aws\_security\_group" "rds" {
 name = "${var.name}-rds"
 description = "PostgreSQL solo desde los nodos EKS"
 vpc\_id = module.vpc.vpc\_id

 ingress {
 description = "PostgreSQL desde el security group del cluster"
 from\_port = 5432
 to\_port = 5432
 protocol = "tcp"
 security\_groups = [aws\_eks\_cluster.this.vpc\_config[0].cluster\_security\_group\_id]
 }

 egress {
 from\_port = 0
 to\_port = 0
 protocol = "-1"
 cidr\_blocks = ["0.0.0.0/0"]
 }
}

resource "aws\_db\_instance" "this" {
 identifier = "${var.name}-pg"
 engine = "postgres"
 engine\_version = var.postgres\_version
 instance\_class = "db.t4g.micro"
 allocated\_storage = 20
 storage\_type = "gp3"
 storage\_encrypted = true
 db\_name = "barriomarket"
 username = "bm\_admin"
 password = random\_password.db\_admin.result
 multi\_az = false
 publicly\_accessible = false
 db\_subnet\_group\_name = aws\_db\_subnet\_group.this.name
 vpc\_security\_group\_ids = [aws\_security\_group.rds.id]
 backup\_retention\_period = 1
 skip\_final\_snapshot = true
 deletion\_protection = false
 apply\_immediately = true
 auto\_minor\_version\_upgrade = true
 performance\_insights\_enabled = false
}

**outputs.tf**

output "cluster\_name" {
 value = aws\_eks\_cluster.this.name
}

output "vpc\_id" {
 value = module.vpc.vpc\_id
}

output "rds\_endpoint" {
 value = aws\_db\_instance.this.address
}

output "rds\_admin\_password" {
 value = random\_password.db\_admin.result
 sensitive = true
}

## C.4 Esquemas Lógicos y Roles (infra/sql/bm-schemas.sql)

Se ejecuta con psql pasando una contraseña por servicio como variable (-v pw\_auth=...). Es idéntico para Docker Compose y para RDS.

-- PostgreSQL 16: el creador obtiene SET e INHERIT sobre los roles que crea,
-- requisito para CREATE SCHEMA ... AUTHORIZATION <rol>.
SET createrole\_self\_grant = 'set, inherit';

CREATE EXTENSION IF NOT EXISTS postgis;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.bm\_create\_service\_schema(p\_schema text, p\_role text, p\_password text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg\_roles WHERE rolname = p\_role) THEN
 EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', p\_role, p\_password);
 ELSE
 EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L', p\_role, p\_password);
 END IF;

 EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I AUTHORIZATION %I', p\_schema, p\_role);
 EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', p\_schema);
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current\_database(), p\_role);
 EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search\_path = %I, public',
 p\_role, current\_database(), p\_schema);
END;
$$;

REVOKE CONNECT ON DATABASE barriomarket FROM PUBLIC;

SELECT public.bm\_create\_service\_schema('auth\_tenant', 'svc\_auth', :'pw\_auth');
SELECT public.bm\_create\_service\_schema('order\_write', 'svc\_order\_cmd', :'pw\_order\_cmd');
SELECT public.bm\_create\_service\_schema('order\_read', 'svc\_order\_qry', :'pw\_order\_qry');
SELECT public.bm\_create\_service\_schema('payment', 'svc\_payment', :'pw\_payment');
SELECT public.bm\_create\_service\_schema('inventory', 'svc\_inventory', :'pw\_inventory');
SELECT public.bm\_create\_service\_schema('catalog', 'svc\_catalog', :'pw\_catalog');
SELECT public.bm\_create\_service\_schema('fleet', 'svc\_fleet', :'pw\_fleet');
SELECT public.bm\_create\_service\_schema('billing', 'svc\_billing', :'pw\_billing');
SELECT public.bm\_create\_service\_schema('notification', 'svc\_notification', :'pw\_notification');
SELECT public.bm\_create\_service\_schema('reporting', 'svc\_reporting', :'pw\_reporting');
SELECT public.bm\_create\_service\_schema('ai\_audit', 'svc\_ai', :'pw\_ai');
SELECT public.bm\_create\_service\_schema('merchant', 'svc\_merchant', :'pw\_merchant');
SELECT public.bm\_create\_service\_schema('n8n', 'svc\_n8n', :'pw\_n8n');

-- Rol de solo lectura para el CronJob de respaldo (pg\_dump)
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg\_roles WHERE rolname = 'svc\_backup') THEN
 CREATE ROLE svc\_backup LOGIN;
 END IF;
END;
$$;
ALTER ROLE svc\_backup WITH PASSWORD :'pw\_backup';
GRANT CONNECT ON DATABASE barriomarket TO svc\_backup;
GRANT pg\_read\_all\_data TO svc\_backup;

-- Verificación de aislamiento: debe devolver 13 filas, una por esquema y su propietario
SELECT n.nspname AS schema, r.rolname AS owner
FROM pg\_namespace n
JOIN pg\_roles r ON r.oid = n.nspowner
WHERE r.rolname LIKE 'svc\\_%'
ORDER BY n.nspname;

## C.5 Plataforma In-Cluster

### C.5.1 Kafka con Strimzi (infra/k8s/academy/kafka.yaml)

apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaNodePool
metadata:
 name: dual-role
 namespace: bm-messaging
 labels:
 strimzi.io/cluster: bm-kafka
spec:
 replicas: 1
 roles: [controller, broker]
 storage:
 type: jbod
 volumes:
 - id: 0
 type: persistent-claim
 size: 5Gi
 class: gp3
 deleteClaim: true
 kraftMetadata: shared
 resources:
 requests: { cpu: 250m, memory: 1Gi }
 limits: { memory: 1Gi }
 jvmOptions:
 "-Xms": 512m
 "-Xmx": 512m
---
apiVersion: kafka.strimzi.io/v1beta2
kind: Kafka
metadata:
 name: bm-kafka
 namespace: bm-messaging
 annotations:
 strimzi.io/node-pools: enabled
 strimzi.io/kraft: enabled
spec:
 kafka:
 listeners:
 - name: plain
 port: 9092
 type: internal
 tls: false
 config:
 offsets.topic.replication.factor: 1
 transaction.state.log.replication.factor: 1
 transaction.state.log.min.isr: 1
 default.replication.factor: 1
 min.insync.replicas: 1
 num.partitions: 6
 entityOperator:
 topicOperator:
 resources:
 requests: { cpu: 50m, memory: 192Mi }
 limits: { memory: 256Mi }
---
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
 name: order-ready-topic
 namespace: bm-messaging
 labels:
 strimzi.io/cluster: bm-kafka
spec:
 partitions: 6
 replicas: 1
 config:
 retention.ms: 86400000
---
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
 name: order-events
 namespace: bm-messaging
 labels:
 strimzi.io/cluster: bm-kafka
spec:
 partitions: 6
 replicas: 1
---
apiVersion: kafka.strimzi.io/v1beta2
kind: KafkaTopic
metadata:
 name: billing-events
 namespace: bm-messaging
 labels:
 strimzi.io/cluster: bm-kafka
spec:
 partitions: 3
 replicas: 1

### C.5.2 RabbitMQ, Mosquitto y Apicurio

**infra/k8s/academy/rabbitmq.yaml**

apiVersion: rabbitmq.com/v1beta1
kind: RabbitmqCluster
metadata:
 name: bm-rabbitmq
 namespace: bm-messaging
spec:
 replicas: 1
 resources:
 requests: { cpu: 200m, memory: 512Mi }
 limits: { memory: 512Mi }
 persistence:
 storageClassName: gp3
 storage: 2Gi

**infra/k8s/academy/mosquitto.yaml** (las credenciales provienen del Secret mosquitto-auth creado por deploy-platform.sh)

apiVersion: v1
kind: ConfigMap
metadata:
 name: mosquitto-config
 namespace: bm-messaging
data:
 mosquitto.conf: |
 listener 1883
 protocol mqtt
 allow\_anonymous false
 password\_file /mosquitto/auth/passwd
 persistence false
 max\_queued\_messages 1000
---
apiVersion: apps/v1
kind: Deployment
metadata:
 name: mosquitto
 namespace: bm-messaging
spec:
 replicas: 1
 selector:
 matchLabels: { app: mosquitto }
 template:
 metadata:
 labels: { app: mosquitto }
 spec:
 initContainers:
 - name: passwd
 image: eclipse-mosquitto:2
 command: ["sh", "-c", "mosquitto\_passwd -b -c /mosquitto/auth/passwd \"$MQTT\_USER\" \"$MQTT\_PASSWORD\" && chmod 0700 /mosquitto/auth/passwd"]
 envFrom:
 - secretRef: { name: mosquitto-auth }
 volumeMounts:
 - { name: auth, mountPath: /mosquitto/auth }
 containers:
 - name: mosquitto
 image: eclipse-mosquitto:2
 ports:
 - containerPort: 1883
 resources:
 requests: { cpu: 50m, memory: 32Mi }
 limits: { memory: 64Mi }
 volumeMounts:
 - { name: config, mountPath: /mosquitto/config/mosquitto.conf, subPath: mosquitto.conf }
 - { name: auth, mountPath: /mosquitto/auth }
 volumes:
 - name: config
 configMap: { name: mosquitto-config }
 - name: auth
 emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
 name: mosquitto
 namespace: bm-messaging
spec:
 selector: { app: mosquitto }
 ports:
 - { name: mqtt, port: 1883, targetPort: 1883 }

**infra/k8s/academy/apicurio.yaml**

apiVersion: apps/v1
kind: Deployment
metadata:
 name: apicurio-registry
 namespace: bm-messaging
spec:
 replicas: 1
 selector:
 matchLabels: { app: apicurio-registry }
 template:
 metadata:
 labels: { app: apicurio-registry }
 spec:
 containers:
 - name: registry
 image: apicurio/apicurio-registry:3.0.6
 ports:
 - containerPort: 8080
 env:
 - { name: QUARKUS\_HTTP\_CORS\_ORIGINS, value: "\*" }
 - { name: JAVA\_OPTS\_APPEND, value: "-Xms128m -Xmx256m" }
 resources:
 requests: { cpu: 100m, memory: 320Mi }
 limits: { memory: 384Mi }
---
apiVersion: v1
kind: Service
metadata:
 name: apicurio-registry
 namespace: bm-messaging
spec:
 selector: { app: apicurio-registry }
 ports:
 - { name: http, port: 8080, targetPort: 8080 }

### C.5.3 Chart Interno de Redis (infra/helm/redis-standalone)

**Chart.yaml**

apiVersion: v2
name: redis-standalone
description: Redis standalone con imagen oficial para el perfil AWS Academy
type: application
version: 0.1.0
appVersion: "7.4"

**values.yaml**

image: redis:7.4-alpine
maxmemory: 256mb
resources:
 requests: { cpu: 100m, memory: 300Mi }
 limits: { memory: 320Mi }

**templates/redis.yaml**

apiVersion: apps/v1
kind: StatefulSet
metadata:
 name: {{ .Release.Name }}
 namespace: {{ .Release.Namespace }}
spec:
 serviceName: {{ .Release.Name }}
 replicas: 1
 selector:
 matchLabels: { app: {{ .Release.Name }} }
 template:
 metadata:
 labels: { app: {{ .Release.Name }} }
 spec:
 containers:
 - name: redis
 image: {{ .Values.image }}
 args: ["--maxmemory", "{{ .Values.maxmemory }}", "--maxmemory-policy", "allkeys-lru", "--save", "", "--appendonly", "no"]
 ports:
 - containerPort: 6379
 readinessProbe:
 exec: { command: ["redis-cli", "ping"] }
 periodSeconds: 5
 resources: {{- toYaml .Values.resources | nindent 12 }}
---
apiVersion: v1
kind: Service
metadata:
 name: {{ .Release.Name }}
 namespace: {{ .Release.Namespace }}
spec:
 selector: { app: {{ .Release.Name }} }
 ports:
 - { name: redis, port: 6379, targetPort: 6379 }

### C.5.4 Política de Red y Respaldo

**infra/k8s/academy/netpol-imds.yaml**

apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
 name: deny-imds-unless-aws-access
 namespace: bm-apps
spec:
 podSelector:
 matchExpressions:
 - { key: aws-access, operator: NotIn, values: ["true"] }
 policyTypes: [Egress]
 egress:
 - to:
 - ipBlock:
 cidr: 0.0.0.0/0
 except: ["169.254.169.254/32"]

**infra/k8s/academy/backup-cronjob.yaml** (REQ-19 y REQ-24; el Secret db-backup contiene PGHOST, PGUSER, PGPASSWORD, PGDATABASE y BUCKET)

apiVersion: batch/v1
kind: CronJob
metadata:
 name: pg-backup
 namespace: bm-apps
spec:
 schedule: "0 8 \* \* \*"
 concurrencyPolicy: Forbid
 jobTemplate:
 spec:
 backoffLimit: 1
 template:
 metadata:
 labels:
 aws-access: "true"
 spec:
 restartPolicy: Never
 initContainers:
 - name: dump
 image: postgres:16-alpine
 envFrom:
 - secretRef: { name: db-backup }
 command: ["sh", "-c", "pg\_dump -Fc -f /backup/barriomarket.dump"]
 volumeMounts:
 - { name: backup, mountPath: /backup }
 containers:
 - name: upload
 image: amazon/aws-cli:2.22.0
 envFrom:
 - secretRef: { name: db-backup }
 command: ["sh", "-c", "aws s3 cp /backup/barriomarket.dump s3://$BUCKET/backups/$(date +%Y%m%dT%H%M%S)/barriomarket.dump"]
 volumeMounts:
 - { name: backup, mountPath: /backup }
 volumes:
 - name: backup
 emptyDir: {}

### C.5.5 Valores Helm de Terceros (infra/helm/values/academy/)

**kong.yaml**

env:
 database: "off"
ingressController:
 enabled: true
proxy:
 type: LoadBalancer
 annotations:
 service.beta.kubernetes.io/aws-load-balancer-type: nlb
 service.beta.kubernetes.io/aws-load-balancer-scheme: internet-facing
resources:
 requests: { cpu: 100m, memory: 256Mi }
 limits: { memory: 384Mi }

**kube-prometheus-stack.yaml**

alertmanager:
 enabled: false
prometheus:
 prometheusSpec:
 retention: 6h
 serviceMonitorSelectorNilUsesHelmValues: false
 podMonitorSelectorNilUsesHelmValues: false
 resources:
 requests: { cpu: 200m, memory: 512Mi }
 limits: { memory: 768Mi }
grafana:
 resources:
 requests: { cpu: 50m, memory: 128Mi }
 limits: { memory: 256Mi }
 sidecar:
 dashboards:
 enabled: true
 searchNamespace: ALL
prometheusOperator:
 resources:
 requests: { cpu: 50m, memory: 128Mi }
kube-state-metrics:
 resources:
 requests: { cpu: 20m, memory: 64Mi }

### C.5.6 Script de Plataforma (scripts/academy/deploy-platform.sh)

#!/usr/bin/env bash
# Instala la plataforma in-cluster del perfil AWS Academy. Idempotente.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
K8S="${ROOT}/infra/k8s/academy"
VALUES="${ROOT}/infra/helm/values/academy"

for ns in bm-messaging bm-data bm-edge bm-observability bm-apps; do
 kubectl create namespace "$ns" --dry-run=client -o yaml | kubectl apply -f -
done

kubectl apply -f - <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
 name: gp3
 annotations:
 storageclass.kubernetes.io/is-default-class: "true"
provisioner: ebs.csi.aws.com
parameters:
 type: gp3
 encrypted: "true"
reclaimPolicy: Delete
volumeBindingMode: WaitForFirstConsumer
allowVolumeExpansion: true
EOF

helm repo add metrics-server https://kubernetes-sigs.github.io/metrics-server/ >/dev/null
helm repo add kong https://charts.konghq.com >/dev/null
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null
helm repo update >/dev/null

helm upgrade --install metrics-server metrics-server/metrics-server -n kube-system --wait

# Kafka (Strimzi, KRaft)
helm upgrade --install strimzi oci://quay.io/strimzi-helm/strimzi-kafka-operator \
 -n bm-messaging --wait
kubectl apply -f "${K8S}/kafka.yaml"

# RabbitMQ Cluster Operator oficial
kubectl apply -f https://github.com/rabbitmq/cluster-operator/releases/latest/download/cluster-operator.yml
kubectl -n rabbitmq-system rollout status deploy/rabbitmq-cluster-operator --timeout=180s
kubectl apply -f "${K8S}/rabbitmq.yaml"

# MQTT y Schema Registry
MQTT\_PASSWORD="$(openssl rand -hex 16)"
kubectl -n bm-messaging create secret generic mosquitto-auth \
 --from-literal=MQTT\_USER=bm-platform --from-literal=MQTT\_PASSWORD="${MQTT\_PASSWORD}" \
 --dry-run=client -o yaml | kubectl apply -f -
kubectl -n bm-apps create secret generic mqtt-client \
 --from-literal=MQTT\_USER=bm-platform --from-literal=MQTT\_PASSWORD="${MQTT\_PASSWORD}" \
 --dry-run=client -o yaml | kubectl apply -f -
kubectl apply -f "${K8S}/mosquitto.yaml"
kubectl apply -f "${K8S}/apicurio.yaml"

# Redis (chart interno, imagen oficial)
helm upgrade --install redis "${ROOT}/infra/helm/redis-standalone" -n bm-data --wait

# Borde y observabilidad
helm upgrade --install kong kong/kong -n bm-edge -f "${VALUES}/kong.yaml" --wait --timeout 10m
helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
 -n bm-observability -f "${VALUES}/kube-prometheus-stack.yaml" \
 --set grafana.adminPassword="$(openssl rand -hex 12)" --wait --timeout 10m

kubectl apply -f "${K8S}/netpol-imds.yaml"

kubectl -n bm-messaging wait kafka/bm-kafka --for=condition=Ready --timeout=600s
kubectl -n bm-messaging wait rabbitmqcluster/bm-rabbitmq --for=condition=AllReplicasReady --timeout=600s
echo "[OK] Plataforma in-cluster lista."

## C.6 Chart Genérico de Microservicio (infra/helm/bm-service)

**Chart.yaml**

apiVersion: v2
name: bm-service
description: Chart generico para los microservicios de BarrioMarket
type: application
version: 1.0.0

**values.yaml** (valores por defecto)

image:
 repository: ""
 tag: latest
 pullPolicy: IfNotPresent
replicas: 1
containerPort: 8080
awsAccess: false
env: {}
envFromSecrets: []
resources:
 requests: { cpu: 100m, memory: 128Mi }
 limits: { memory: 256Mi }
probes:
 readinessPath: /health/ready
 livenessPath: /health/live
hpa:
 enabled: false
 minReplicas: 1
 maxReplicas: 4
 cpuUtilization: 70
pdb:
 enabled: false
 minAvailable: 1

**templates/deployment.yaml**

apiVersion: apps/v1
kind: Deployment
metadata:
 name: {{ .Release.Name }}
 labels: { app: {{ .Release.Name }} }
spec:
 {{- if not .Values.hpa.enabled }}
 replicas: {{ .Values.replicas }}
 {{- end }}
 selector:
 matchLabels: { app: {{ .Release.Name }} }
 template:
 metadata:
 labels:
 app: {{ .Release.Name }}
 aws-access: {{ ternary "true" "false" .Values.awsAccess | quote }}
 annotations:
 prometheus.io/scrape: "true"
 spec:
 containers:
 - name: app
 image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
 imagePullPolicy: {{ .Values.image.pullPolicy }}
 ports:
 - containerPort: {{ .Values.containerPort }}
 env:
 {{- range $k, $v := .Values.env }}
 - name: {{ $k }}
 value: {{ $v | quote }}
 {{- end }}
 envFrom:
 {{- range .Values.envFromSecrets }}
 - secretRef: { name: {{ . }} }
 {{- end }}
 readinessProbe:
 httpGet: { path: {{ .Values.probes.readinessPath }}, port: {{ .Values.containerPort }} }
 periodSeconds: 5
 livenessProbe:
 httpGet: { path: {{ .Values.probes.livenessPath }}, port: {{ .Values.containerPort }} }
 initialDelaySeconds: 30
 periodSeconds: 10
 resources: {{- toYaml .Values.resources | nindent 12 }}

**templates/service.yaml**, **templates/hpa.yaml** y **templates/pdb.yaml**

apiVersion: v1
kind: Service
metadata:
 name: {{ .Release.Name }}
spec:
 selector: { app: {{ .Release.Name }} }
 ports:
 - { name: http, port: 80, targetPort: {{ .Values.containerPort }} }
---
{{- if .Values.hpa.enabled }}
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
 name: {{ .Release.Name }}
spec:
 scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: {{ .Release.Name }} }
 minReplicas: {{ .Values.hpa.minReplicas }}
 maxReplicas: {{ .Values.hpa.maxReplicas }}
 metrics:
 - type: Resource
 resource:
 name: cpu
 target: { type: Utilization, averageUtilization: {{ .Values.hpa.cpuUtilization }} }
{{- end }}
---
{{- if .Values.pdb.enabled }}
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
 name: {{ .Release.Name }}
spec:
 minAvailable: {{ .Values.pdb.minAvailable }}
 selector:
 matchLabels: { app: {{ .Release.Name }} }
{{- end }}

**Ejemplo de valores Academy (infra/helm/values/academy/order-command-service.yaml)**

containerPort: 8080
env:
 SPRING\_PROFILES\_ACTIVE: academy
 KAFKA\_BOOTSTRAP\_SERVERS: bm-kafka-kafka-bootstrap.bm-messaging.svc:9092
 SCHEMA\_REGISTRY\_URL: http://apicurio-registry.bm-messaging.svc:8080/apis/ccompat/v7
 REDIS\_HOST: redis.bm-data.svc
 DB\_SCHEMA: order\_write
 JAVA\_TOOL\_OPTIONS: "-XX:MaxRAMPercentage=75 -XX:+UseSerialGC"
envFromSecrets: [db-order-command-service]
probes:
 readinessPath: /actuator/health/readiness
 livenessPath: /actuator/health/liveness
resources:
 requests: { cpu: 150m, memory: 384Mi }
 limits: { memory: 512Mi }
hpa:
 enabled: true
 minReplicas: 1
 maxReplicas: 3
 cpuUtilization: 60
pdb:
 enabled: true
 minAvailable: 1

## C.7 Entorno Local con Docker Compose (deploy/compose/)

**docker-compose.yml**

name: barriomarket

x-app: &app
 restart: unless-stopped
 profiles: [apps]
 depends\_on:
 postgres: { condition: service\_healthy }
 kafka: { condition: service\_healthy }
 redis: { condition: service\_healthy }

x-common-env: &common-env
 KAFKA\_BOOTSTRAP\_SERVERS: kafka:9092
 SCHEMA\_REGISTRY\_URL: http://apicurio:8080/apis/ccompat/v7
 REDIS\_HOST: redis
 DB\_HOST: postgres
 DB\_PORT: "5432"
 DB\_NAME: barriomarket
 RABBITMQ\_URL: amqp://bm:bm-local@rabbitmq:5672
 MQTT\_URL: mqtt://mosquitto:1883
 OTEL\_EXPORTER\_OTLP\_ENDPOINT: http://otel-collector:4317
 AWS\_REGION: us-east-1
 AWS\_ACCESS\_KEY\_ID: local
 AWS\_SECRET\_ACCESS\_KEY: local
 DYNAMODB\_ENDPOINT: http://dynamodb:8000

services:
 # ------------------------------------------------------------------ infra
 postgres:
 image: postgis/postgis:16-3.4-alpine
 profiles: [infra]
 environment:
 POSTGRES\_DB: barriomarket
 POSTGRES\_USER: bm\_admin
 POSTGRES\_PASSWORD: bm-local-admin
 ports: ["5432:5432"]
 volumes:
 - pgdata:/var/lib/postgresql/data
 - ../../infra/sql/bm-schemas.sql:/schemas/bm-schemas.sql:ro
 - ./init/01-schemas.sh:/docker-entrypoint-initdb.d/01-schemas.sh:ro
 healthcheck:
 test: ["CMD-SHELL", "pg\_isready -U bm\_admin -d barriomarket"]
 interval: 5s
 retries: 20

 redis:
 image: redis:7.4-alpine
 profiles: [infra]
 command: ["redis-server", "--maxmemory", "256mb", "--maxmemory-policy", "allkeys-lru"]
 ports: ["6379:6379"]
 healthcheck:
 test: ["CMD", "redis-cli", "ping"]
 interval: 5s

 kafka:
 image: apache/kafka:3.9.1
 profiles: [infra]
 ports: ["29092:29092"]
 environment:
 KAFKA\_NODE\_ID: 1
 KAFKA\_PROCESS\_ROLES: broker,controller
 KAFKA\_LISTENERS: PLAINTEXT://:9092,CONTROLLER://:9093,EXTERNAL://:29092
 KAFKA\_ADVERTISED\_LISTENERS: PLAINTEXT://kafka:9092,EXTERNAL://localhost:29092
 KAFKA\_CONTROLLER\_LISTENER\_NAMES: CONTROLLER
 KAFKA\_LISTENER\_SECURITY\_PROTOCOL\_MAP: CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,EXTERNAL:PLAINTEXT
 KAFKA\_CONTROLLER\_QUORUM\_VOTERS: 1@kafka:9093
 KAFKA\_OFFSETS\_TOPIC\_REPLICATION\_FACTOR: 1
 KAFKA\_TRANSACTION\_STATE\_LOG\_REPLICATION\_FACTOR: 1
 KAFKA\_TRANSACTION\_STATE\_LOG\_MIN\_ISR: 1
 KAFKA\_GROUP\_INITIAL\_REBALANCE\_DELAY\_MS: 0
 KAFKA\_NUM\_PARTITIONS: 6
 healthcheck:
 test: ["CMD-SHELL", "/opt/kafka/bin/kafka-broker-api-versions.sh --bootstrap-server localhost:9092 > /dev/null 2>&1"]
 interval: 10s
 retries: 20

 apicurio:
 image: apicurio/apicurio-registry:3.0.6
 profiles: [infra]
 ports: ["8085:8080"]

 rabbitmq:
 image: rabbitmq:4.1-management-alpine
 profiles: [infra]
 environment:
 RABBITMQ\_DEFAULT\_USER: bm
 RABBITMQ\_DEFAULT\_PASS: bm-local
 ports: ["5672:5672", "15672:15672"]

 mosquitto:
 image: eclipse-mosquitto:2
 profiles: [infra]
 ports: ["1883:1883"]
 volumes:
 - ./mosquitto/mosquitto.conf:/mosquitto/config/mosquitto.conf:ro

 dynamodb:
 image: amazon/dynamodb-local:latest
 profiles: [infra]
 command: ["-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory"]
 ports: ["8000:8000"]

 mailpit:
 image: axllent/mailpit:latest
 profiles: [infra]
 ports: ["8025:8025", "1025:1025"]

 # ------------------------------------------------------------------ edge
 kong:
 image: kong:3.9
 profiles: [edge]
 environment:
 KONG\_DATABASE: "off"
 KONG\_DECLARATIVE\_CONFIG: /kong/kong.yml
 KONG\_PROXY\_LISTEN: 0.0.0.0:8000
 KONG\_ADMIN\_LISTEN: 127.0.0.1:8001
 ports: ["8080:8000"]
 volumes:
 - ./kong/kong.yml:/kong/kong.yml:ro

 n8n:
 image: n8nio/n8n:latest
 profiles: [edge]
 environment:
 DB\_TYPE: postgresdb
 DB\_POSTGRESDB\_HOST: postgres
 DB\_POSTGRESDB\_DATABASE: barriomarket
 DB\_POSTGRESDB\_SCHEMA: n8n
 DB\_POSTGRESDB\_USER: svc\_n8n
 DB\_POSTGRESDB\_PASSWORD: dev\_n8n
 GENERIC\_TIMEZONE: America/Guayaquil
 ports: ["5678:5678"]
 depends\_on:
 postgres: { condition: service\_healthy }

 # ------------------------------------------------------------------ observability
 otel-collector:
 image: otel/opentelemetry-collector-contrib:0.115.0
 profiles: [observability]
 volumes:
 - ./observability/otel-collector.yaml:/etc/otelcol-contrib/config.yaml:ro

 prometheus:
 image: prom/prometheus:v3.1.0
 profiles: [observability]
 ports: ["9090:9090"]
 volumes:
 - ./observability/prometheus.yml:/etc/prometheus/prometheus.yml:ro

 grafana:
 image: grafana/grafana:11.4.0
 profiles: [observability]
 environment:
 GF\_SECURITY\_ADMIN\_PASSWORD: bm-local
 ports: ["3001:3000"]

 kafka-ui:
 image: kafbat/kafka-ui:latest
 profiles: [observability]
 environment:
 KAFKA\_CLUSTERS\_0\_NAME: local
 KAFKA\_CLUSTERS\_0\_BOOTSTRAPSERVERS: kafka:9092
 ports: ["8090:8080"]

 # ------------------------------------------------------------------ apps
 auth-tenant-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/auth-tenant-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: local, DB\_USER: svc\_auth, DB\_PASSWORD: dev\_auth }

 order-command-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/order-command-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: local, DB\_USER: svc\_order\_cmd, DB\_PASSWORD: dev\_order\_cmd }

 order-query-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/order-query-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: "local,academy", DB\_USER: svc\_order\_qry, DB\_PASSWORD: dev\_order\_qry }

 payment-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/payment-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: local, DB\_USER: svc\_payment, DB\_PASSWORD: dev\_payment }

 inventory-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/inventory-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: local, DB\_USER: svc\_inventory, DB\_PASSWORD: dev\_inventory }

 merchant-ops-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/merchant-ops-service/Dockerfile }
 environment: { <<: \*common-env, SPRING\_PROFILES\_ACTIVE: local, DB\_USER: svc\_merchant, DB\_PASSWORD: dev\_merchant }

 fleet-dispatch-engine:
 <<: \*app
 build: { context: ../.., dockerfile: apps/fleet-dispatch-engine/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_fleet, DB\_PASSWORD: dev\_fleet }

 tracking-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/tracking-service/Dockerfile }
 environment: { <<: \*common-env, TRACKING\_TABLE: bm-tracking-history }

 catalog-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/catalog-service/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_catalog, DB\_PASSWORD: dev\_catalog }

 billing-sri-acl:
 <<: \*app
 build: { context: ../.., dockerfile: apps/billing-sri-acl/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_billing, DB\_PASSWORD: dev\_billing, SRI\_ENVIRONMENT: "1", BILLING\_PROVIDER: factuplan-sandbox }

 bff-graphql:
 <<: \*app
 build: { context: ../.., dockerfile: apps/bff-graphql/Dockerfile }
 environment: { <<: \*common-env }

 notification-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/notification-service/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_notification, DB\_PASSWORD: dev\_notification, SMTP\_HOST: mailpit, SMTP\_PORT: "1025" }

 reporting-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/reporting-service/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_reporting, DB\_PASSWORD: dev\_reporting }

 ai-vision-service:
 <<: \*app
 build: { context: ../.., dockerfile: apps/ai-vision-service/Dockerfile }
 environment: { <<: \*common-env, DB\_USER: svc\_ai, DB\_PASSWORD: dev\_ai }

volumes:
 pgdata: {}

**init/01-schemas.sh** (contraseñas de desarrollo; nunca se usan en AWS)

#!/bin/sh
set -e
psql -v ON\_ERROR\_STOP=1 -U "$POSTGRES\_USER" -d "$POSTGRES\_DB" \
 -v pw\_auth=dev\_auth -v pw\_order\_cmd=dev\_order\_cmd -v pw\_order\_qry=dev\_order\_qry \
 -v pw\_payment=dev\_payment -v pw\_inventory=dev\_inventory -v pw\_catalog=dev\_catalog \
 -v pw\_fleet=dev\_fleet -v pw\_billing=dev\_billing -v pw\_notification=dev\_notification \
 -v pw\_reporting=dev\_reporting -v pw\_ai=dev\_ai -v pw\_merchant=dev\_merchant \
 -v pw\_n8n=dev\_n8n -v pw\_backup=dev\_backup \
 -f /schemas/bm-schemas.sql

**mosquitto/mosquitto.conf** (local, sin autenticación)

listener 1883
protocol mqtt
allow\_anonymous true
persistence false

**kong/kong.yml** (local; la validación JWT la realizan los servicios contra el JWKS de auth-tenant-service, y en EKS se activa además el plugin jwt de Kong)

\_format\_version: "3.0"
services:
 - name: orders
 url: http://order-command-service:8080
 routes:
 - { name: orders-route, paths: ["/v1/orders"], strip\_path: false }
 - name: bff
 url: http://bff-graphql:3000
 routes:
 - { name: graphql-route, paths: ["/graphql"], strip\_path: false }
 - name: tracking
 url: http://tracking-service:8080
 routes:
 - { name: tracking-route, paths: ["/v1/tracking"], strip\_path: false }
plugins:
 - name: rate-limiting
 config: { minute: 600, policy: local }
 - name: correlation-id
 config: { header\_name: X-Request-ID, generator: uuid, echo\_downstream: true }
 - name: cors
 config: { origins: ["http://localhost:3000"], credentials: true }

**observability/prometheus.yml** y **observability/otel-collector.yaml**

# prometheus.yml
global:
 scrape\_interval: 15s
scrape\_configs:
 - job\_name: java-services
 metrics\_path: /actuator/prometheus
 static\_configs:
 - targets: [order-command-service:8080, order-query-service:8080, payment-service:8080,
 inventory-service:8080, merchant-ops-service:8080, auth-tenant-service:8080]
 - job\_name: go-services
 static\_configs:
 - targets: [fleet-dispatch-engine:8080, tracking-service:8080]
 - job\_name: otel-collector
 static\_configs:
 - targets: [otel-collector:8889]

# otel-collector.yaml
receivers:
 otlp:
 protocols:
 grpc: { endpoint: 0.0.0.0:4317 }
 http: { endpoint: 0.0.0.0:4318 }
processors:
 batch: {}
exporters:
 prometheus:
 endpoint: 0.0.0.0:8889
 debug:
 verbosity: basic
service:
 pipelines:
 metrics: { receivers: [otlp], processors: [batch], exporters: [prometheus] }
 traces: { receivers: [otlp], processors: [batch], exporters: [debug] }

**Uso diario:**

cd deploy/compose
docker compose --profile infra up -d # infraestructura
docker compose --profile infra --profile apps up -d --build # + microservicios
docker compose --profile edge --profile observability up -d # + Kong, n8n, Prometheus, Grafana, Kafka UI
docker compose --profile infra --profile apps --profile edge --profile observability down -v

## C.8 Scripts del Ciclo Efímero (scripts/academy/)

### C.8.1 bootstrap.sh (una vez por cuenta del laboratorio)

#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REGION="${AWS\_REGION:-us-east-1}"
ACCOUNT\_ID="$(aws sts get-caller-identity --query Account --output text)"
STATE\_BUCKET="bm-academy-tfstate-${ACCOUNT\_ID}"

if ! aws s3api head-bucket --bucket "$STATE\_BUCKET" 2>/dev/null; then
 aws s3api create-bucket --bucket "$STATE\_BUCKET" --region "$REGION"
 aws s3api put-bucket-versioning --bucket "$STATE\_BUCKET" --versioning-configuration Status=Enabled
 aws s3api put-public-access-block --bucket "$STATE\_BUCKET" \
 --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
fi

TF\_DIR="${ROOT}/infra/terraform/envs/academy-persistent"
terraform -chdir="$TF\_DIR" init -reconfigure \
 -backend-config="bucket=${STATE\_BUCKET}" \
 -backend-config="key=academy-persistent/terraform.tfstate" \
 -backend-config="region=${REGION}" \
 -backend-config="use\_lockfile=true"
terraform -chdir="$TF\_DIR" apply -auto-approve
echo "[OK] Pila persistente lista: $(terraform -chdir="$TF\_DIR" output -raw ecr\_registry)"

### C.8.2 up.sh

#!/usr/bin/env bash
# Uso: scripts/academy/up.sh [--profile integration|full] [--apps "svc1,svc2"] [--tag <image-tag>]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PROFILE="integration"
TAG="$(git -C "$ROOT" rev-parse --short HEAD)"
ALL\_APPS="auth-tenant-service,order-command-service,order-query-service,payment-service,inventory-service,merchant-ops-service,fleet-dispatch-engine,tracking-service,catalog-service,billing-sri-acl,bff-graphql,notification-service,reporting-service,ai-vision-service,n8n-orchestrator"
APPS="$ALL\_APPS"

while [[ $# -gt 0 ]]; do
 case "$1" in
 --profile) PROFILE="$2"; shift 2 ;;
 --apps) APPS="$2"; shift 2 ;;
 --tag) TAG="$2"; shift 2 ;;
 \*) echo "Argumento desconocido: $1" >&2; exit 1 ;;
 esac
done

case "$PROFILE" in
 full) PUBLIC\_NODES=false; NODES=3 ;;
 integration) PUBLIC\_NODES=true; NODES=2 ;;
 \*) echo "Perfil invalido: $PROFILE" >&2; exit 1 ;;
esac

REGION="${AWS\_REGION:-us-east-1}"
ACCOUNT\_ID="$(aws sts get-caller-identity --query Account --output text)"
STATE\_BUCKET="bm-academy-tfstate-${ACCOUNT\_ID}"
REGISTRY="${ACCOUNT\_ID}.dkr.ecr.${REGION}.amazonaws.com"
TF\_DIR="${ROOT}/infra/terraform/envs/academy-ephemeral"

"${ROOT}/scripts/academy/cost-meter.sh" report
"${ROOT}/scripts/academy/cost-meter.sh" start "$PROFILE"

K8S\_VERSION="$(aws eks describe-cluster-versions --region "$REGION" --version-status STANDARD\_SUPPORT \
 --query 'clusterVersions[].clusterVersion' --output text 2>/dev/null | tr '\t' '\n' | sort -V | tail -1 || true)"
K8S\_VERSION="${K8S\_VERSION:-1.35}"
echo "[INFO] Perfil=${PROFILE} Kubernetes=${K8S\_VERSION} Nodos=${NODES} NodosPublicos=${PUBLIC\_NODES}"

terraform -chdir="$TF\_DIR" init -reconfigure \
 -backend-config="bucket=${STATE\_BUCKET}" \
 -backend-config="key=academy-ephemeral/terraform.tfstate" \
 -backend-config="region=${REGION}" \
 -backend-config="use\_lockfile=true"
terraform -chdir="$TF\_DIR" apply -auto-approve \
 -var "kubernetes\_version=${K8S\_VERSION}" \
 -var "nodes\_in\_public\_subnets=${PUBLIC\_NODES}" \
 -var "node\_desired=${NODES}"

CLUSTER="$(terraform -chdir="$TF\_DIR" output -raw cluster\_name)"
RDS\_HOST="$(terraform -chdir="$TF\_DIR" output -raw rds\_endpoint)"
RDS\_ADMIN\_PW="$(terraform -chdir="$TF\_DIR" output -raw rds\_admin\_password)"
ARTIFACTS\_BUCKET="bm-academy-artifacts-${ACCOUNT\_ID}"

aws eks update-kubeconfig --region "$REGION" --name "$CLUSTER"
"${ROOT}/scripts/academy/deploy-platform.sh"

# ---- Esquemas y credenciales por servicio (Kubernetes Secrets) ----
declare -A ROLE\_OF=(
 [auth-tenant-service]=svc\_auth:pw\_auth [order-command-service]=svc\_order\_cmd:pw\_order\_cmd
 [order-query-service]=svc\_order\_qry:pw\_order\_qry [payment-service]=svc\_payment:pw\_payment
 [inventory-service]=svc\_inventory:pw\_inventory [catalog-service]=svc\_catalog:pw\_catalog
 [fleet-dispatch-engine]=svc\_fleet:pw\_fleet [billing-sri-acl]=svc\_billing:pw\_billing
 [notification-service]=svc\_notification:pw\_notification [reporting-service]=svc\_reporting:pw\_reporting
 [ai-vision-service]=svc\_ai:pw\_ai [merchant-ops-service]=svc\_merchant:pw\_merchant
 [n8n-orchestrator]=svc\_n8n:pw\_n8n [backup]=svc\_backup:pw\_backup
)
PSQL\_VARS=()
for svc in "${!ROLE\_OF[@]}"; do
 role="${ROLE\_OF[$svc]%%:\*}"; var="${ROLE\_OF[$svc]##\*:}"
 pw="$(openssl rand -hex 16)"
 PSQL\_VARS+=("-v" "${var}=${pw}")
 if [[ "$svc" == "n8n-orchestrator" ]]; then
 kubectl -n bm-apps create secret generic db-n8n-orchestrator \
 --from-literal=DB\_TYPE=postgresdb --from-literal=DB\_POSTGRESDB\_HOST="$RDS\_HOST" \
 --from-literal=DB\_POSTGRESDB\_DATABASE=barriomarket --from-literal=DB\_POSTGRESDB\_SCHEMA=n8n \
 --from-literal=DB\_POSTGRESDB\_USER="$role" --from-literal=DB\_POSTGRESDB\_PASSWORD="$pw" \
 --from-literal=DB\_POSTGRESDB\_SSL\_ENABLED=true --from-literal=DB\_POSTGRESDB\_SSL\_REJECT\_UNAUTHORIZED=false \
 --dry-run=client -o yaml | kubectl apply -f -
 elif [[ "$svc" == "backup" ]]; then
 kubectl -n bm-apps create secret generic db-backup \
 --from-literal=PGHOST="$RDS\_HOST" --from-literal=PGUSER="$role" --from-literal=PGPASSWORD="$pw" \
 --from-literal=PGDATABASE=barriomarket --from-literal=BUCKET="$ARTIFACTS\_BUCKET" \
 --dry-run=client -o yaml | kubectl apply -f -
 else
 kubectl -n bm-apps create secret generic "db-${svc}" \
 --from-literal=DB\_HOST="$RDS\_HOST" --from-literal=DB\_NAME=barriomarket \
 --from-literal=DB\_USER="$role" --from-literal=DB\_PASSWORD="$pw" \
 --dry-run=client -o yaml | kubectl apply -f -
 fi
done

kubectl -n bm-apps run bm-db-init --rm -i --restart=Never --image=postgres:16-alpine \
 --env "PGPASSWORD=${RDS\_ADMIN\_PW}" -- \
 psql -h "$RDS\_HOST" -U bm\_admin -d barriomarket -v ON\_ERROR\_STOP=1 "${PSQL\_VARS[@]}" -f - \
 < "${ROOT}/infra/sql/bm-schemas.sql"

kubectl apply -f "${ROOT}/infra/k8s/academy/backup-cronjob.yaml"

# ---- Microservicios ----
IFS=',' read -r -a SELECTED <<< "$APPS"
for app in "${SELECTED[@]}"; do
 if [[ "$app" == "n8n-orchestrator" ]]; then
 IMAGE\_REPO="n8nio/n8n"; IMAGE\_TAG="latest" # imagen oficial, no se publica en ECR
 else
 IMAGE\_REPO="${REGISTRY}/barriomarket/${app}"; IMAGE\_TAG="${TAG}"
 fi
 helm upgrade --install "$app" "${ROOT}/infra/helm/bm-service" -n bm-apps \
 -f "${ROOT}/infra/helm/values/academy/${app}.yaml" \
 --set image.repository="${IMAGE\_REPO}" \
 --set image.tag="${IMAGE\_TAG}" --wait --timeout 6m
done

# ---- Prueba de humo ----
if [[ "$PROFILE" == "full" ]]; then
 LB="$(kubectl -n bm-edge get svc kong-kong-proxy -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
 echo "[INFO] Gateway publico: http://${LB}"
 k6 run -e BASE\_URL="http://${LB}" "${ROOT}/infra/k6/smoke.js"
else
 kubectl -n bm-edge port-forward svc/kong-kong-proxy 18080:80 >/dev/null 2>&1 &
 PF\_PID=$!; sleep 5
 k6 run -e BASE\_URL="http://localhost:18080" "${ROOT}/infra/k6/smoke.js" || true
 kill "$PF\_PID"
fi

echo "[OK] Entorno '${PROFILE}' operativo. Recuerde ejecutar scripts/academy/down.sh al terminar."

### C.8.3 down.sh

#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REGION="${AWS\_REGION:-us-east-1}"
TF\_DIR="${ROOT}/infra/terraform/envs/academy-ephemeral"
CLUSTER="$(terraform -chdir="$TF\_DIR" output -raw cluster\_name)"
VPC\_ID="$(terraform -chdir="$TF\_DIR" output -raw vpc\_id)"

# 1. Respaldo previo a la destrucción (evidencia REQ-19 / REQ-24)
if kubectl -n bm-apps get cronjob pg-backup >/dev/null 2>&1; then
 JOB="pg-backup-predestroy-$(date +%s)"
 kubectl -n bm-apps create job "$JOB" --from=cronjob/pg-backup
 kubectl -n bm-apps wait --for=condition=complete "job/${JOB}" --timeout=300s || echo "[WARN] Respaldo no confirmado"
fi

# 2. Liberar recursos AWS creados por Kubernetes (NLB y volúmenes EBS)
helm uninstall kong -n bm-edge --wait || true
kubectl delete kafka,kafkanodepool --all -n bm-messaging --ignore-not-found || true
kubectl delete rabbitmqcluster --all -n bm-messaging --ignore-not-found || true
kubectl delete pvc --all --all-namespaces --wait=true --timeout=300s || true
for i in $(seq 1 30); do
 [[ -z "$(kubectl get pv -o name 2>/dev/null)" ]] && break
 sleep 10
done

# 3. Destrucción de la pila efímera
terraform -chdir="$TF\_DIR" destroy -auto-approve

# 4. Verificación de recursos huérfanos
echo "[CHECK] Clusters EKS:"; aws eks list-clusters --region "$REGION" --query 'clusters' --output text
echo "[CHECK] Load balancers en la VPC:"
aws elbv2 describe-load-balancers --region "$REGION" --query "LoadBalancers[?VpcId=='${VPC\_ID}'].LoadBalancerName" --output text
echo "[CHECK] Volumenes EBS sin adjuntar del cluster:"
aws ec2 describe-volumes --region "$REGION" \
 --filters "Name=tag:kubernetes.io/cluster/${CLUSTER},Values=owned" "Name=status,Values=available" \
 --query 'Volumes[].VolumeId' --output text
echo "[CHECK] NAT Gateways activos:"
aws ec2 describe-nat-gateways --region "$REGION" --filter "Name=state,Values=available,pending" \
 --query 'NatGateways[].NatGatewayId' --output text

"${ROOT}/scripts/academy/cost-meter.sh" stop
"${ROOT}/scripts/academy/cost-meter.sh" report || true

### C.8.4 cost-meter.sh

#!/usr/bin/env bash
# Uso: cost-meter.sh start <full|integration> | stop | report
set -euo pipefail
STATE\_DIR="${HOME}/.bm-academy"
CSV="${STATE\_DIR}/sessions.csv"
CURRENT="${STATE\_DIR}/current"
CAP\_USD="${BM\_ACADEMY\_CAP\_USD:-18}"
mkdir -p "$STATE\_DIR"
[[ -f "$CSV" ]] || echo "start\_utc,end\_utc,profile,hours,usd" > "$CSV"

rate\_for() {
 case "$1" in
 full) echo "0.34" ;;
 integration) echo "0.22" ;;
 \*) echo "0.34" ;;
 esac
}

case "${1:-report}" in
 start)
 [[ -f "$CURRENT" ]] && { echo "[ERROR] Ya existe una sesion activa: $(cat "$CURRENT")" >&2; exit 1; }
 echo "$(date -u +%s),${2:-full}" > "$CURRENT"
 echo "[COST] Sesion iniciada (${2:-full})."
 ;;
 stop)
 [[ -f "$CURRENT" ]] || { echo "[WARN] No hay sesion activa."; exit 0; }
 IFS=',' read -r start profile < "$CURRENT"
 end="$(date -u +%s)"
 rate="$(rate\_for "$profile")"
 awk -v s="$start" -v e="$end" -v p="$profile" -v r="$rate" 'BEGIN {
 h = (e - s) / 3600; printf "%s,%s,%s,%.2f,%.2f\n",
 strftime("%Y-%m-%dT%H:%M:%SZ", s, 1), strftime("%Y-%m-%dT%H:%M:%SZ", e, 1), p, h, h \* r }' >> "$CSV"
 rm -f "$CURRENT"
 echo "[COST] Sesion cerrada: $(tail -1 "$CSV")"
 ;;
 report)
 total="$(awk -F',' 'NR > 1 { t += $5 } END { printf "%.2f", t }' "$CSV")"
 echo "[COST] Consumo estimado acumulado: USD ${total} (tope interno USD ${CAP\_USD})"
 awk -v t="$total" -v c="$CAP\_USD" 'BEGIN { exit (t > c) ? 2 : 0 }' || {
 echo "[STOP] Tope de presupuesto superado. No se permiten nuevos despliegues." >&2; exit 2; }
 ;;
 \*) echo "Uso: $0 start <full|integration> | stop | report" >&2; exit 1 ;;
esac

El medidor estima el gasto a partir de las tarifas del Capítulo 13.7; la cifra oficial sigue siendo el saldo mostrado por el Learner Lab, que se registra en EVIDENCE.md al final de cada ciclo.

## C.9 Publicación de Imágenes desde GitHub Actions (.github/workflows/academy-publish.yml)

Las credenciales del laboratorio son temporales; al inicio de cada sesión se cargan como secretos del repositorio con gh secret set AWS\_ACCESS\_KEY\_ID, AWS\_SECRET\_ACCESS\_KEY y AWS\_SESSION\_TOKEN, y el flujo se dispara manualmente.

name: academy-publish
on:
 workflow\_dispatch:
 inputs:
 projects:
 description: "Proyectos Nx separados por coma (vacio = afectados)"
 required: false

permissions:
 contents: read

jobs:
 publish:
 runs-on: ubuntu-latest
 steps:
 - uses: actions/checkout@v4
 with: { fetch-depth: 0 }
 - uses: nrwl/nx-set-shas@v4
 - uses: actions/setup-node@v4
 with: { node-version: 22, cache: npm }
 - run: npm ci
 - uses: aws-actions/configure-aws-credentials@v4
 with:
 aws-access-key-id: ${{ secrets.AWS\_ACCESS\_KEY\_ID }}
 aws-secret-access-key: ${{ secrets.AWS\_SECRET\_ACCESS\_KEY }}
 aws-session-token: ${{ secrets.AWS\_SESSION\_TOKEN }}
 aws-region: us-east-1
 - uses: aws-actions/amazon-ecr-login@v2
 - uses: docker/setup-buildx-action@v3
 - name: Build y push a ECR
 env:
 IMAGE\_TAG: ${{ github.sha }}
 PROJECTS: ${{ inputs.projects }}
 run: |
 if [ -n "$PROJECTS" ]; then
 npx nx run-many -t docker-push --projects="$PROJECTS" --parallel=3
 else
 npx nx affected -t docker-push --parallel=3
 fi

## C.10 Listas de Verificación y Plantilla de Evidencia

**Antes de cada ciclo efímero**

* ☐ Sesión del Learner Lab iniciada con más de 90 minutos restantes y credenciales actualizadas en ~/.aws/credentials.
* ☐ scripts/academy/cost-meter.sh report por debajo del tope.
* ☐ Imágenes del commit a demostrar publicadas en ECR.
* ☐ Guion del video del hito preparado y OBS configurado.

**Después de cada ciclo efímero**

* ☐ scripts/academy/down.sh completado sin recursos huérfanos en la verificación.
* ☐ Saldo del Learner Lab anotado en docs/evidence/EVIDENCE.md.
* ☐ Video publicado y enlazado; docs/PROGRESS.md actualizado con los [REQ-XX] evidenciados.

**Plantilla docs/evidence/EVIDENCE.md**

# Índice de Evidencias — BarrioMarket

| ID | Fecha | Hito | REQ | Perfil | Enlace | Commit | Duración ciclo | Costo estimado (USD) | Saldo Learner Lab (USD) |
|---|---|---|---|---|---|---|---|---|---|
| EV-H0-01 | 2026-11-24 | H0 | REQ-01, REQ-07 | Local | (enlace al video) | a1b2c3d | — | 0,00 | 100,00 |
| EV-H1-01 | 2026-11-28 | H1 | REQ-13, REQ-18, REQ-22 | Academy (integration) | (enlace al video) | d4e5f6a | 2 h 20 min | 0,51 | 99,45 |

# Aprobación del Acta de Constitución Técnica

| **Rol** | **Nombre** | **Firma** | **Fecha** |
| --- | --- | --- | --- |
| Chief Technology Officer / Enterprise Architect |  |  |  |
| Product Owner |  |  |  |
| Tech Lead Backend (Java) |  |  |  |
| Tech Lead Motor Logístico (Go) |  |  |  |
| DevOps / SRE Lead |  |  |  |
| QA Lead |  |  |  |
