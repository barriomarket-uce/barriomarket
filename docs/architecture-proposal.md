BarrioMarket / LocalDelivery Engine

Propuesta de Arquitectura y Acta de Constitución Técnica (Architecture Proposal & Technical Charter)

Oficina de Arquitectura Empresarial — CTO Office

28 de diciembre de 2026 — Versión 1.3

> **Aviso (v1.3, 2026-12-28).** El alcance vigente es de 13 servicios ([ADR-016](adr/ADR-016-recorte-13-servicios.md)). La facturación SRI, `merchant-ops-service`, `bff-graphql`, las disputas y las incidencias **no se construyen**, aunque este documento todavía las describa.
>
> - Cada sección que describe algo retirado lleva un aviso al empezar. Su contenido no se reescribió: los Capítulos 1 a 12 son diseño de referencia.
> - El flujo de compra vigente es [ADR-017](adr/ADR-017-flujo-de-compra.md): pedido calculado por el servidor, stock reservado 15 minutos y pasarela simulada, sin efectivo por ahora.
> - El Anexo C copia los scripts actuales, que aún nombran lo retirado. Esos restos los quita BM-64.
> - Si este documento contradice a CLAUDE.md, a un ADR, al plan del sprint activo o a docs/requirements.md, valen ellos.

Tabla de Contenidos

# Control del Documento

| **Campo** | **Valor** |
| --- | --- |
| Código del documento | BM-ARCH-PROP-001 |
| Versión | 1.3 (Recorte a 13 servicios) |
| Fecha de emisión | 28/12/2026 |
| Clasificación | Interno — Ingeniería |
| Autor | Enterprise Software Architect / CTO Office |
| Fuentes de verdad | docs/BarrioMarket Vision And Architecture.pdf; docs/requirements.md (REQ-01 … REQ-25); docs/adr/ (ADR-001 … ADR-018) |
| Documentos derivados | docs/PROGRESS.md, docs/evidence/EVIDENCE.md, contratos en libs/contracts/, artefactos del Anexo C |
| Ciclo de revisión | Por hito de arquitectura o al cerrar cada épica [REQ-XX] |

## Historial de Versiones

| **Versión** | **Fecha** | **Cambio** | **Responsable** |
| --- | --- | --- | --- |
| 0.1 | 03/11/2026 | Documento de visión, actores, HU y DDD inicial | Arquitectura de Negocio |
| 0.5 | 10/11/2026 | Matriz formal de 25 requerimientos técnicos | Ingeniería de Requerimientos |
| 1.0 | 17/11/2026 | Propuesta de arquitectura integral y Acta de Constitución Técnica | CTO Office |
| 1.1 | 17/11/2026 | Perfil de Ejecución y Despliegue Efímero en AWS Academy (Capítulo 13, Anexo C), columna de equivalencias en la matriz REQ, ADR-013 | CTO Office / DevOps Lead |
| 1.2 | 30/11/2026 | Alineación integral con AWS Academy Learner Lab: QA y PROD como únicos entornos; ADR-001 a ADR-013 | CTO Office / DevOps Lead |
| 1.3 | 28/12/2026 | Recorte de 16 a 13 servicios (ADR-016) y flujo de compra (ADR-017): avisos en las secciones que describen lo retirado, hitos (§1.8), inventario (§3.3) y Capítulo 13 al día. Reemplaza a ADR-009 | CTO Office |

## Convenciones

* Los identificadores REQ-XX refieren a la matriz docs/requirements.md.
* Los identificadores HU-XX refieren a las historias de usuario BDD del documento de visión.
* Los identificadores ADR-XXX refieren a los registros de decisión de arquitectura versionados en docs/adr/ (índice en docs/adr/README.md).
* Los términos MUST / SHOULD / MAY se interpretan según RFC 2119 (DEBE / DEBERÍA / PUEDE).
* **Entornos.** El sistema tiene tres entornos y ninguno más:
  * **Local:** desarrollo diario con Docker Compose (deploy/compose/). No es un entorno de despliegue; en él se ejecutan además las pruebas de carga completas.
  * **QA:** rama qa, desplegada en AWS Academy Learner Lab con scripts/academy/up.sh --profile integration (2 nodos EKS, sin NAT ni balanceador, acceso por kubectl port-forward, servicios del hito en curso).
  * **PROD:** rama main, desplegada en AWS Academy Learner Lab con scripts/academy/up.sh --profile full (3–4 nodos EKS, 1 NAT Gateway, NLB público delante de Kong, los 13 servicios).
* QA y PROD son efímeros (apply → validar → grabar evidencia → destroy) y comparten la misma cuenta del laboratorio; nunca están encendidos a la vez.
* Cuando el documento menciona una tecnología que no se usa (por ejemplo Karpenter, MSK o Transit Gateway), lo hace como **alternativa descartada** (con el ADR que la descarta) o como **fuera de alcance**.

# 1. Resumen Ejecutivo y Acta de Constitución del Proyecto (Project Charter)

## 1.1 Propósito del Documento

Este documento constituye la línea base arquitectónica y el acta de constitución técnica de **BarrioMarket / LocalDelivery Engine**, una plataforma multi-tenant y de marca blanca para la logística de última milla y el comercio local en Ecuador. Formaliza las decisiones de diseño, la trazabilidad completa de los 25 requerimientos técnicos, los contratos de integración y el plan de verificación con el que los equipos de ingeniería, infraestructura y producto construirán el sistema dentro de un monorepo Nx políglota desplegado en AWS Academy Learner Lab, donde viven los entornos QA y PROD.

## 1.2 Problema de Negocio

El mercado de delivery se encuentra concentrado en pocas plataformas transnacionales que aplican comisiones de entre el **20% y el 35% por transacción**. Para el sector de alimentos y bebidas, que opera con márgenes netos de un solo dígito, esta estructura de costos es extractiva: el comercio pierde rentabilidad, pierde la propiedad de los datos de sus clientes, diluye su marca y queda sin autonomía operativa sobre sus repartidores y tiempos de entrega.

## 1.3 Justificación Económica: Tarifa Plana / Comisión Justa

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la facturación SRI que menciona el último párrafo.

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

La viabilidad del modelo depende de un costo unitario de infraestructura bajo, lo que justifica arquitectónicamente: (a) infraestructura efímera con un Managed Node Group de instancias medium, autoescalado de pods con HPA y servicios de mensajería y caché in-cluster en lugar de servicios gestionados (ADR-007, ADR-013); (b) delegación de la facturación SRI a proveedores API-First para evitar meses de desarrollo propio (ADR-009); y (c) un monorepo con ejecución afectada (nx affected) que minimiza el costo de CI (ADR-001).

## 1.4 Objetivos de Ingeniería (SMART)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): OBJ-08 (cumplimiento SRI).

Todos los objetivos se miden dentro de AWS Academy Learner Lab con las mismas verificaciones de docs/requirements.md. Las pruebas de carga completas (500 RPS, soak y dispatch) se ejecutan en el entorno Local (§12.4.2).

| **ID** | **Objetivo** | **Métrica** | **Umbral** | **Entorno y medición** |
| --- | --- | --- | --- | --- |
| OBJ-01 | Latencia de asignación (HU-01) | p99 entre el evento order-ready-topic y la propuesta MQTT al repartidor | **< 1 s** | PROD; histograma dispatch\_assignment\_seconds en Prometheus (REQ-15) |
| OBJ-02 | Latencia de tracking GPS (HU-02) | p95 entre la publicación MQTT del repartidor y el render WebSocket en el cliente | **< 300 ms** | PROD; métrica tracking\_e2e\_latency\_ms y trazas OpenTelemetry (REQ-15) |
| OBJ-03 | Throughput y estabilidad | Carga k6 de creación y lectura de pedidos contra el NLB | **≈ 50 RPS con errores < 0,1%** | PROD; reporte k6 (REQ-08) |
| OBJ-04 | Elasticidad | Escalado de order-command-service y del node group bajo k6 | **HPA 1 → 3 réplicas; nodos 3 → 4** | PROD; kubectl get hpa,nodes durante k6 (REQ-22) |
| OBJ-05 | Resiliencia | Errores ante la eliminación de un pod o el drenado de un nodo durante k6 | **Sin 5xx sostenidos** (≥ 2 réplicas + PDB en Order, Payment, Fleet, Tracking y Kong) | PROD (REQ-18) |
| OBJ-06 | Consistencia CQRS | Retraso de la proyección order\_read respecto del modelo de escritura | **p95 < 500 ms** | PROD (REQ-16) |
| OBJ-07 | Sobrecarga del gateway | Latencia añadida por Kong | **p95 < 10 ms** | PROD, contra el NLB (REQ-14) |
| OBJ-08 | Cumplimiento SRI | Tiempo desde DELIVERED hasta SUBMITTED en el ambiente de pruebas del proveedor | **p95 < 5 s** | QA y PROD; métrica billing\_invoice\_submit\_seconds (REQ-06) |
| OBJ-09 | Recuperación de datos | Restauración del dump previo al destroy | **Conteo de filas por esquema idéntico** | PROD → Local (REQ-19, REQ-24) |
| OBJ-10 | Reproducibilidad y costo | Duración del apply, recursos huérfanos y gasto acumulado | **up.sh --profile integration < 45 min; down.sh sin huérfanos; gasto ≤ USD 20** | QA y PROD; cost-meter.sh (REQ-13) |

## 1.5 Alcance

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la facturación electrónica SRI. El alcance vigente es de 13 servicios.

**Dentro del alcance (MVP + Fase 2):** registro y gestión de tenants; catálogo e inventario vía Headless CMS; carrito, checkout y pedidos con CQRS; pagos; asignación algorítmica concurrente de repartidores; tracking en tiempo real; facturación electrónica SRI vía ACL; notificaciones multicanal y reportes diarios por WhatsApp con n8n; IA/VLM para OCR de catálogos y verificación de fotos de entrega; infraestructura en AWS Academy Learner Lab con Terraform (pila persistente y pila efímera); CI/CD, observabilidad, pruebas de carga y respaldos con sitio on-premise simulado.

**Fuera del alcance de esta línea base:** operación comercial 24/7 con SLO de disponibilidad mensual, despliegue multi-cuenta o multi-región, expansión multi-país (otras autoridades tributarias), marketplace de crédito para comercios, planificación de rutas multi-parada con optimización VRP completa (se deja preparado el puerto de dominio), y programas de lealtad tokenizados.

## 1.6 Matriz de Actores

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el RIDE, el SRI como sistema externo y la resolución de disputas.

| **Actor** | **Interfaz / Plataforma** | **Canal y Protocolo** | **Responsabilidades clave** | **Rol JWT (claims.role)** |
| --- | --- | --- | --- | --- |
| **Cliente Final** | App móvil iOS/Android (Flutter) y Web App (Next.js) | REST (CRUD), WebSockets (tracking en vivo), Push (FCM/APNs) | Explorar catálogo, gestionar carrito, pagar (fiat/crypto), seguir el pedido en tiempo real, recibir RIDE por email | CUSTOMER |
| **Comercio (Tenant)** | Web App y Desktop (Electron con acceso a impresoras térmicas) | GraphQL (inventario, reportes), WebSockets (alertas de pedidos), TCP/IP ESC/POS (impresoras) | Gestionar catálogo en CMS, aceptar pedidos, fijar tiempos de preparación, consultar métricas y facturación | TENANT\_OWNER, TENANT\_STAFF |
| **Repartidor (Courier)** | App móvil nativa (Flutter / Kotlin / Swift) | MQTT 5 (telemetría ligera), WebSockets, gRPC-Web hacia el motor Go | Aceptar viajes, transmitir GPS cada 5 s, gestionar ciclo de vida de la entrega y prueba fotográfica | COURIER |
| **Administrador Global** | Dashboard Desktop / Web Admin | GraphQL (mutaciones complejas), Amazon Cognito User Pool con grupos y MFA (la federación con Active Directory se documenta, REQ-23) | Alta y suspensión de tenants, auditoría de transacciones y comisiones, resolución de disputas, monitoreo | GLOBAL\_ADMIN |
| **Sistemas externos** | SRI vía proveedor (Factuplan/Invoka/Cipherbyte), WhatsApp Cloud API, pasarelas de pago, LLM/VLM | REST + Webhooks firmados (HMAC) | Autorización tributaria, mensajería, cobro, inferencia de IA | Credenciales M2M (client\_credentials) |

## 1.7 Interesados (Stakeholders) y Matriz RACI

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la fila de integración SRI y cumplimiento.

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

> Actualizado el 2026-12-28 según [ADR-016](adr/ADR-016-recorte-13-servicios.md): Catalog y Payment pasan de H2 a H4, y H4 ya no incluye la facturación SRI.

| **Hito** | **Entregable verificable** | **Requerimientos cubiertos** |
| --- | --- | --- |
| H0 — Fundación | Monorepo Nx, convenciones, CI base, ADR-001…ADR-013 (se demuestra en Local) | REQ-01, REQ-07, REQ-10, REQ-21 |
| H1 — Plataforma AWS | Pila persistente (ECR, S3, DynamoDB, estado Terraform) y ciclo efímero de VPC en 2 AZ, EKS con Managed Node Group (LabRole) + HPA y RDS; secretos como Kubernetes Secrets | REQ-09, REQ-12, REQ-13, REQ-18, REQ-22 |
| H2 — Núcleo transaccional | Auth/Tenant, Order Command/Query, API Gateway | REQ-02, REQ-04, REQ-05, REQ-11, REQ-14, REQ-16, REQ-23 |
| H3 — Logística en tiempo real | Fleet Dispatch Engine (Go), Tracking, MQTT/WS (HU-01, HU-02) | REQ-15, REQ-16 |
| H4 — Catálogo, pagos, automatización e IA | Catalog con Strapi, Inventory, Payment y compra completa; Notification, Reporting, n8n (HU-03), IA/VLM | REQ-06, REQ-20, REQ-25 |
| H5 — Operación y pruebas | Observabilidad, pruebas de carga, respaldos con sitio on-premise simulado, clientes multiplataforma | REQ-03, REQ-08, REQ-17, REQ-19, REQ-24 |

## 1.9 Supuestos, Restricciones y Riesgos Principales

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el supuesto del certificado .p12 y el riesgo de indisponibilidad del SRI.

| **Tipo** | **Descripción** | **Mitigación** |
| --- | --- | --- |
| Restricción | Todo el código reside en un único monorepo Nx | Límites de módulo con @nx/enforce-module-boundaries y tags por dominio |
| Restricción | QA y PROD viven solo en AWS Academy Learner Lab: us-east-1, solo LabRole, instancias hasta medium, sin servicios gestionados de mensajería ni búsqueda | Decisiones ADR-007, ADR-008, ADR-010 y ADR-013; plataforma in-cluster (Capítulo 13) |
| Restricción | Base de datos por microservicio con una sola instancia RDS | 13 esquemas aislados por rol (infra/sql/bm-schemas.sql) + DynamoDB + Redis |
| Supuesto | Los tenants poseen RUC activo y certificado .p12 vigente | Validación en onboarding y alerta 30 días antes de vencimiento |
| Riesgo alto | Indisponibilidad del SRI en horas pico tributarias | ACL con estado PENDING\_AUTHORIZATION y reintentos delegados al proveedor |
| Riesgo alto | Olvidar destruir el clúster al cerrar la sesión del laboratorio | down.sh obligatorio y cost-meter.sh con corte en USD 18 (§13.11) |
| Riesgo alto | Agotamiento del crédito de USD 50 del laboratorio | Tope interno de USD 20 por laboratorio, plan de consumo (§13.7) y cambio a otro de los 10 laboratorios disponibles |
| Riesgo medio | Expiración de las credenciales temporales (≈ 4 h) a mitad de un apply | Iniciar con más de 60 min de sesión restante; apply idempotente (§13.11) |
| Riesgo medio | Memoria insuficiente en nodos t3.medium | Presupuesto de memoria (§13.4) y despliegue del subconjunto del hito en QA |
| Riesgo medio | NLB, ENI o volúmenes EBS huérfanos bloquean el destroy | down.sh elimina primero el Service LoadBalancer y verifica recursos huérfanos (§13.11) |
| Riesgo medio | Conectividad intermitente de repartidores | MQTT QoS 1 con sesiones persistentes y buffer local en la app |

## 1.10 Criterios de Éxito y Aprobación del Acta

El proyecto se considera técnicamente constituido cuando: (1) este documento es aprobado por el CTO y el Product Owner; (2) el monorepo y el pipeline base compilan de forma hermética con nx affected -t lint test build en cada PR hacia qa; (3) docs/PROGRESS.md existe y registra el estado de cada [REQ-XX]; (4) QA (scripts/academy/up.sh --profile integration) se levanta desde cero en menos de 45 minutos y down.sh termina sin recursos huérfanos; y (5) PROD (scripts/academy/up.sh --profile full) completa un ciclo apply → validación → destroy con las verificaciones PROD de la matriz del Capítulo 2, dentro del presupuesto definido en el Capítulo 13.

# 2. Matriz de Trazabilidad Integral de Requerimientos (REQ-01 a REQ-25)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): Merchant, Billing ACL y BFF (REQ-02 y REQ-03), los 16 servicios (REQ-04 y REQ-11) y el proveedor SRI (REQ-06). Vale docs/requirements.md.

La siguiente matriz correlaciona cada requerimiento con el componente técnico responsable, el patrón aplicado, la justificación de ingeniería y los criterios de verificación objetivos en QA y PROD, ambos en AWS Academy Learner Lab. Las columnas de verificación coinciden con docs/requirements.md.

| **ID** | **Requerimiento** | **Componente técnico** | **Patrón / Tecnología aplicada** | **Justificación de ingeniería** | **Verificación QA (AWS Academy)** | **Verificación PROD (AWS Academy)** |
| --- | --- | --- | --- | --- | --- | --- |
| **REQ-01** | Mono Repo | Workspace Nx raíz (nx.json, apps/, libs/) | Monorepo con grafo de dependencias, caché remoto, @nx-go/nx-go, @nx/node, @nxlv/python, @jnxplus/nx-maven | Refactorizaciones atómicas entre dominios, versiones únicas de contratos y builds incrementales | nx graph sin ciclos; nx affected solo construye lo impactado | main compila hermético; caché remoto ≥ 70% |
| **REQ-02** | Lenguajes & Frameworks | Order/Payment/Inventory/Auth/Merchant (Java 21 + Spring Boot 3.5), Fleet/Tracking (Go 1.27), Billing ACL/Catalog/BFF (Node 22 + TS), Notification/Reporting/IA (Python 3.12) | Políglota por idoneidad: JVM para transacciones ACID, Go para concurrencia, TS para integraciones, Python para IA | Cada lenguaje se asigna al problema que resuelve mejor; los contratos .proto/Avro unifican la interoperabilidad | Tests de los 4 runtimes en CI | Imágenes multi-arquitectura de los 4 runtimes en EKS |
| **REQ-03** | Multiplataforma | apps/web (Next.js, cliente y comercio), apps/mobile-customer y apps/mobile-courier (Flutter), apps/desktop-merchant (Electron), apps/web-admin | RBAC por claims JWT + BFF por canal | Cada actor opera en un dispositivo y protocolo distinto | E2E por rol con accesos denegados verificados | Web, emulador móvil y desktop contra el NLB de PROD |
| **REQ-04** | Microservicios (≥ 10) | 16 microservicios independientes (§3.3), cada uno con su Helm release (infra/helm/bm-service) | Microservicios por Bounded Context, despliegue independiente | Aislamiento de fallos: la caída de Reporting no afecta Order ni Fleet | Servicios del hito desplegados por separado | 16 Helm releases independientes |
| **REQ-05** | Seguridad | Amazon Cognito User Pool (emite JWT RS256 con JWKS; tenant\_id por Lambda Pre Token Generation), Kong OSS (plugin jwt con la clave pública fija del pool, rate limiting, CORS; ADR-014), NetworkPolicy de IMDS, acceso a datos por kubectl port-forward; Cloudflare opcional con dominio propio | Defensa en profundidad, RBAC por claims, mínima superficie expuesta | Un solo punto público (NLB → Kong); tokens verificables sin consultar la base de usuarios | ZAP baseline sin High; 429 al exceder límite | Solo Kong expuesto en el NLB; datos sin acceso externo |
| **REQ-06** | AWS & PaaS | Strapi (Headless CMS) en EKS con esquema catalog en la RDS; proveedor SRI API-First consumido por la ACL | PaaS para capacidades no diferenciadoras | Evitar construir un panel de administración de catálogo desde cero | Webhook Strapi invalida caché < 1 s | Catálogo desde Strapi vía gateway; factura en ambiente de pruebas SRI |
| **REQ-07** | DevOps & CI/CD | GitHub Actions (.github/workflows/ci.yml, academy-publish.yml) + Nx Cloud; Amazon ECR | nx affected, flujo feat/\* → qa → main, publicación a ECR con credenciales temporales del laboratorio | CI proporcional al cambio, no al tamaño del repo | PR a qa bloqueado si falla lint/test/build | PR qa → main con aprobación; imágenes con tag de release |
| **REQ-08** | Testing | JUnit 5 + Testcontainers, go test -race, Jest, Pytest, k6, JMeter | Pirámide de pruebas + pruebas de carga | Detectar regresiones de rendimiento antes de PROD | Cobertura ≥ 80% en domain; k6 smoke | k6 ≈ 50 RPS contra el NLB, errores < 0,1% |
| **REQ-09** | Contenedores | Dockerfiles multi-stage por app; Amazon ECR en la pila persistente | Multi-stage, distroless/alpine, BuildKit --mount=type=cache, multi-arquitectura | Imágenes delgadas, builds rápidos, menor superficie de ataque | Go < 25 MB, Java < 220 MB, Trivy sin críticos | Escaneo ECR on-push; retención 5 imágenes |
| **REQ-10** | Principios de Diseño | Todo el código | SOLID, DRY, KISS, YAGNI, Encapsulación, GRASP (§5.3) | Mantenibilidad y evolución independiente de cada servicio | Reglas de arquitectura en cada PR | main sin violaciones |
| **REQ-11** | Bases de Datos | 1 RDS PostgreSQL 16 db.t4g.micro con 13 esquemas aislados por rol (infra/sql/bm-schemas.sql) + DynamoDB bm-tracking-history + Redis in-cluster (Capítulo 7) | Database per Service como frontera lógica (esquema + rol) | Elimina acoplamiento por datos compartidos dentro del presupuesto del laboratorio | Verificación devuelve 13 esquemas; aislamiento entre roles | 16 servicios con credencial propia; respaldos activos |
| **REQ-12** | Servicios AWS Core | EKS, RDS, DynamoDB, Lambda, Athena, ECR y S3 con LabRole; secretos como Kubernetes Secrets | Servicios gestionados disponibles en el laboratorio | Reducir carga operativa sin crear roles IAM (ADR-013) | terraform plan sin drift; EKS, RDS, DynamoDB operativos | Además Lambda y consulta Athena operativas |
| **REQ-13** | IaC | infra/terraform/envs/academy-persistent y academy-ephemeral; scripts bootstrap.sh, up.sh, down.sh, cost-meter.sh | Terraform modular con backend S3 y bloqueo nativo (use\_lockfile) | Reproducibilidad, revisión por PR y ciclo apply/destroy por sesión | validate/tflint/checkov; apply < 45 min; destroy sin huérfanos | Apply con NAT y NLB; destroy sin huérfanos |
| **REQ-14** | API Gateway | Kong Gateway DB-less (Ingress en EKS) detrás de 1 NLB en PROD; port-forward en QA | Gateway perimetral con plugins jwt, rate-limiting, CORS y correlation-id | Punto único de entrada y políticas transversales | 401/403 vía port-forward | 401/403 vía NLB; latencia añadida p95 < 10 ms |
| **REQ-15** | Comunicaciones | gRPC, Kafka (Strimzi, KRaft), RabbitMQ (Cluster Operator), WebSockets, MQTT 5 (Mosquitto), REST, GraphQL; Avro en Apicurio Registry | Comunicación híbrida según necesidad (Capítulo 6) | Cada protocolo se elige por latencia, garantía de entrega y tipo de cliente | Pruebas de contrato; brokers operativos | HU-01 p99 < 1 s; HU-02 p95 < 300 ms; lag Kafka < 1.000 |
| **REQ-16** | Arquitecturas | Order (CQRS + Transactional Outbox + Event-Driven), todos los servicios (Hexagonal); lectura en el esquema order\_read | Microservicios, Hexagonal, Event-Driven, CQRS | Separación de lectura/escritura y núcleo de dominio independiente de infraestructura | ArchUnit; outbox publica eventos | Proyección de lectura p95 < 500 ms |
| **REQ-17** | Monitoreo | kube-prometheus-stack (retención 6 h, sin Alertmanager), Grafana, OpenTelemetry, Sentry (plan gratuito), Site24x7 | Métricas, trazas y errores de aplicación + sonda externa | Detección temprana y SLO medibles durante la demostración | Dashboards como código, métricas visibles | Dashboards SLO en demo; Sentry; Site24x7 contra el NLB |
| **REQ-18** | Alta Disponibilidad | VPC con subredes en 2 AZ (mínimo de EKS), nodos repartidos entre zonas, réplicas + PodDisruptionBudget, readiness probes | Redundancia a nivel de pod y de zona dentro de una VPC | Tolerar la caída de un pod o de un nodo sin errores sostenidos | Subredes y nodos en 2 AZ; pods se recuperan solos | Pod/nodo caído durante k6 sin 5xx sostenidos |
| **REQ-19** | On-Premise Backup | CronJob pg-backup (pg\_dump a S3) y descarga al equipo local como sitio on-premise simulado | Regla 3-2-1 simulada | Copia fuera de la nube verificable sin infraestructura física | CronJob genera dump en S3 | Dump previo a destroy restaurado en local |
| **REQ-20** | Automatización | n8n en EKS (modo regular, 1 pod) con esquema n8n en la RDS | Orquestación visual de flujos de negocio | Flujos cambiantes sin redeploy de microservicios | HU-03 con WhatsApp sandbox | Workflows importados desde el pipeline y ejecutados |
| **REQ-21** | Documentación | OpenAPI 3.1 (springdoc / swag / tsoa), README por app, ADRs en docs/adr/, docs/evidence/EVIDENCE.md | Docs-as-code, Conventional Commits | Onboarding rápido y contratos explícitos | commitlint y Spectral en CI | Swagger publicado por Kong; EVIDENCE.md al día |
| **REQ-22** | Orquestación | Amazon EKS con Managed Node Group (LabRole) + HPA con metrics-server | Autoescalado de pods (HPA) y escalado del node group por script | Elasticidad ante picos de almuerzo/cena dentro de las restricciones de IAM | HPA y metrics-server desplegados | HPA 1→3 réplicas bajo k6; nodos 3→4 |
| **REQ-23** | Directorio Activo | Amazon Cognito User Pool (pila persistente, plan Essentials) con grupos como claims (cognito:groups) y MFA TOTP para GLOBAL\_ADMIN; federación SAML (AD FS) u OIDC con AD documentada (ADR-014) | Identidad gestionada y grupos como claims | Gobierno de accesos administrativos | Tokens con grupos como claims | Login admin con grupos y MFA |
| **REQ-24** | Backups DB | Respaldos automáticos de RDS (1 día) + pg\_dump diario y previo a cada destroy; PITR en DynamoDB | Respaldos programados y bajo demanda | Recuperación verificable en cada ciclo efímero | Backups RDS y PITR DynamoDB habilitados | Restauración del dump verificada |
| **REQ-25** | IA / VLM | ai-vision-service (Python) con puerto desacoplado (libs/py/llm-port) + flujos n8n; inferencia vía API externa | Puerto de IA desacoplado (adapter a proveedor LLM/VLM) | OCR de catálogos y verificación de fotos de entrega | Precisión ≥ 90% en dataset | OCR y verificación de foto en flujo en vivo |

# 3. Modelado de Dominio y Contextos Delimitados (DDD)

## 3.1 Subdominios Estratégicos

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el subdominio de facturación tributaria SRI.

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

* **Responsabilidad:** ciclo de vida de tenants (alta, plan, suspensión) y relación de cada usuario del Amazon Cognito User Pool con su tenant (grupo y atributo custom:tenant\_id). No emite tokens: los JWT RS256 los emite Cognito (ADR-014).
* **Agregados:** Tenant (raíz; TenantId, Ruc, Plan, Status), UserAccount, RoleAssignment.
* **Objetos de valor:** Ruc, Email, PlanTier. El Ruc tiene 13 dígitos: los dos primeros son la provincia (01–24, o 30 para ecuatorianos en el exterior) y el tercero define el tipo de contribuyente y la regla de verificación:
  * **Persona natural** (tercer dígito 0–5): módulo 10 sobre la cédula (10 primeros dígitos), con coeficientes 2,1,2,1,2,1,2,1,2 sobre los 9 primeros; a un producto mayor que 9 se le resta 9; el verificador es (10 − suma mod 10) mod 10 y se compara con el décimo dígito. Sufijo (dígitos 11–13) `001`.
  * **Sociedad privada** (tercer dígito 9): módulo 11 con coeficientes 4,3,2,7,6,5,4,3,2 sobre los 9 primeros dígitos; verificador = 11 − (suma mod 11), donde 11 equivale a 0 y 10 no es válido; se compara con el décimo dígito. Sufijo (dígitos 11–13) distinto de `000`.
  * **Entidad pública** (tercer dígito 6): módulo 11 con coeficientes 3,2,7,6,5,4,3,2 sobre los 8 primeros dígitos; misma regla, comparada con el noveno dígito. Sufijo (dígitos 10–13) distinto de `0000`.
  * Los terceros dígitos 7 y 8 no son válidos.
* **Invariantes:** un tenant SUSPENDED no puede recibir pedidos ni usuarios nuevos; TENANT\_OWNER y TENANT\_STAFF solo operan dentro de su tenant\_id; un TENANT\_OWNER asigna TENANT\_STAFF y COURIER, un GLOBAL\_ADMIN además TENANT\_OWNER, y nadie asigna GLOBAL\_ADMIN por la API.
* **Eventos publicados:** TenantRegistered, TenantSuspended, TenantReactivated y TenantPlanChanged, en el tópico tenant-events (clave tenantId), con tenantVersion para que los consumidores ignoren eventos repetidos o anteriores.
* **Persistencia:** esquema auth\_tenant en la RDS (rol svc\_auth); identidades de todos los usuarios en Amazon Cognito User Pool, con los grupos GLOBAL\_ADMIN, TENANT\_OWNER, TENANT\_STAFF, CUSTOMER y COURIER.
* **Nota de implementación (BM-33):** `auth-tenant-service` aplica estas reglas. Core Order cumple la invariante de suspensión consumiendo tenant-events (tabla de estado por tenant en order\_write); un tenant que Core Order todavía no conoce se trata como activo, porque la identidad llega en un token validado por Kong y bloquear pedidos hasta el primer evento detendría el servicio ante cualquier retraso del tópico. La asignación de un usuario a un tenant es idempotente frente a Cognito: si el usuario ya existe con el mismo tenant, el reintento completa la asignación; con otro tenant responde 409. Las operaciones de GLOBAL\_ADMIN quedan auditadas en los logs.

### 3.2.2 Core Order Context

* **Responsabilidad:** carrito, checkout, máquina de estados del pedido y proyecciones de lectura (CQRS).
* **Agregado raíz:** Order (OrderId, TenantId, CustomerId, List<OrderLine>, Money total, OrderStatus, DeliveryAddress).
* **Máquina de estados:** CREATED → PAID → ACCEPTED → PREPARING → READY\_FOR\_PICKUP → ASSIGNED → IN\_TRANSIT → DELIVERED con ramas CANCELLED y REJECTED.
* **Invariantes:** total = Σ(líneas) + envío − descuentos; solo se puede cancelar antes de IN\_TRANSIT; transición a READY\_FOR\_PICKUP exige ACCEPTED/PREPARING.
* **Eventos publicados (Kafka):** OrderCreated, OrderPaid, OrderAccepted, OrderReadyForPickup (order-ready-topic), OrderDelivered, OrderCancelled.
* **Persistencia:** escritura en el esquema order\_write con Transactional Outbox; lectura en el esquema order\_read (índices GIN) + Redis in-cluster (ADR-003).

### 3.2.3 Fleet & Routing Context

* **Responsabilidad:** disponibilidad de repartidores, índice geoespacial, asignación concurrente (HU-01), tracking (HU-02), cálculo de ETA.
* **Agregados:** Courier (CourierId, VehicleType, Availability), Trip (TripId, OrderId, CourierId, TripStatus, Route).
* **Objetos de valor:** GeoPoint (lat/lon WGS84), Distance, Eta.
* **Invariantes:** un repartidor tiene como máximo un Trip activo (configurable a lote en Fase 2); una propuesta expira en 20 s y se reasigna al siguiente candidato.
* **Eventos publicados:** CourierAssigned, TripStarted, CourierLocationUpdated (stream interno), TripCompleted.
* **Persistencia:** Redis Geo in-cluster (estado caliente), esquema fleet con PostGIS (repartidores y viajes), DynamoDB bm-tracking-history (rutas).

### 3.2.4 Catalog & Inventory Context

* **Responsabilidad:** menús, productos, precios, disponibilidad y stock por tenant.
* **Agregados:** Product (Sku, TenantId, Price, Availability), StockItem (Sku, Quantity, ReservedQuantity).
* **Invariantes:** no se puede reservar más que Quantity − ReservedQuantity; precio > 0.
* **Integración:** Strapi como fuente editorial; webhooks invalidan y reconstruyen caché Redis catalog:{tenantId}.
* **Eventos:** ProductPublished, ProductOutOfStock, StockReserved, StockReleased.
* **Persistencia:** esquemas catalog (Strapi) e inventory en la RDS; caché Redis catalog:{tenantId}.

### 3.2.5 Billing & SRI Context (Ecuador)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): todo este contexto. No se construye.

* **Responsabilidad:** generación de comprobantes electrónicos y su ciclo de autorización a través de la Capa Anticorrupción.
* **Agregado:** ElectronicInvoice (InvoiceId, OrderId, TenantRuc, AccessKey de 49 dígitos, SriStatus, RideUrl, XmlUrl).
* **Estados:** DRAFT → SUBMITTED → RECEIVED → AUTHORIZED | REJECTED | PENDING\_AUTHORIZATION.
* **Eventos consumidos:** OrderDelivered. **Publicados:** InvoiceAuthorized, InvoiceRejected.
* **Persistencia:** esquema billing en la RDS; XML y RIDE en S3 con cifrado del lado del servidor.

### 3.2.6 Notification & Events Context

* **Responsabilidad:** comunicación asíncrona hacia el exterior (email, push, WhatsApp, SMS) y disparo de workflows n8n.
* **Modelo:** NotificationRequest, Template, DeliveryAttempt; suscriptor pasivo de Kafka.
* **Persistencia:** esquema notification en la RDS; n8n con el esquema n8n.

### 3.2.7 Contextos de Soporte Adicionales

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el contexto Merchant Operations. Los datos de la tienda viven en Strapi.

| **Contexto** | **Responsabilidad** | **Persistencia** |
| --- | --- | --- |
| Payment | Autorización y captura de pagos fiat/crypto, conciliación de comisiones | Esquema payment |
| Reporting & Analytics | Ventas diarias, comisiones, KPIs por tenant (GraphQL) | Esquema reporting + S3/Athena |
| AI & Vision | OCR de catálogos, verificación de fotos de entrega | Esquema ai\_audit |
| Merchant Operations | Horarios, tiempos de preparación, impresoras, zonas de cobertura | Esquema merchant |

## 3.3 Inventario de Microservicios

> Actualizado el 2026-12-28 según [ADR-016](adr/ADR-016-recorte-13-servicios.md): 13 servicios, sin billing-sri-acl, merchant-ops-service ni bff-graphql.

| **#** | **Microservicio** | **Contexto** | **Lenguaje** | **Base de datos** | **Protocolos expuestos** |
| --- | --- | --- | --- | --- | --- |
| 1 | api-gateway (Kong) | Transversal | Config. declarativa | — (DB-less, configuración declarativa) | HTTPS REST/GraphQL/WS |
| 2 | auth-tenant-service | Auth & Tenant | Java 21 | Esquema auth\_tenant | REST, gRPC (validación interna) |
| 3 | order-command-service | Core Order | Java 21 | Esquema order\_write | REST, Kafka producer |
| 4 | order-query-service | Core Order | Java 21 | Esquema order\_read + Redis | REST |
| 5 | payment-service | Payment | Java 21 | Esquema payment | REST, Kafka |
| 6 | inventory-service | Catalog & Inventory | Java 21 | Esquema inventory | gRPC, Kafka |
| 7 | catalog-service | Catalog & Inventory | Node 22 / TS | Esquema catalog (Strapi) + Redis | REST, Webhooks |
| 8 | fleet-dispatch-engine | Fleet & Routing | Go 1.27 | Redis Geo + esquema fleet (PostGIS) | gRPC, MQTT, Kafka consumer |
| 9 | tracking-service | Fleet & Routing | Go 1.27 | DynamoDB bm-tracking-history + Redis | WebSockets, MQTT subscriber |
| 10 | notification-service | Notification | Python 3.12 | Esquema notification | Kafka consumer, RabbitMQ |
| 11 | reporting-service | Reporting | Python 3.12 | Esquema reporting + Athena | GraphQL, publicado por Kong |
| 12 | ai-vision-service | AI & Vision | Python 3.12 | Esquema ai\_audit | gRPC, RabbitMQ |
| 13 | n8n-orchestrator | Automatización | n8n | Esquema n8n | Webhooks, cron |

## 3.4 Context Map


Figura 1 — Context Map de los Bounded Contexts y sus relaciones (§3.5).

*Diagrama pendiente de regenerar.*

## 3.5 Patrones de Integración entre Contextos

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la relación de facturación, los eventos de Billing, el RIDE y la Clave de Acceso.

| **Relación** | **Upstream** | **Downstream** | **Patrón** | **Mecanismo** |
| --- | --- | --- | --- | --- |
| Identidad | Auth & Tenant | Todos | Open Host Service + Published Language | JWT RS256 con JWKS público; claims sub, tenant\_id, role, scope |
| Pedido listo → Asignación | Core Order | Fleet & Routing | Published Language (Avro en Apicurio Registry) | Kafka order-ready-topic, partición por tenant\_id |
| Reserva de stock | Inventory | Core Order | Customer/Supplier | gRPC InventoryService.Reserve con idempotency key |
| Cobro | Payment | Core Order | Customer/Supplier | REST síncrono + evento PaymentCaptured |
| Facturación | Proveedor SRI | Billing | **Anticorruption Layer** | Traductor de dominio ElectronicInvoice ↔ JSON del proveedor |
| Catálogo editorial | Strapi | Catalog | Conformist | Webhooks firmados HMAC |
| Analítica | Order, Payment | Reporting | Conformist | Consumo de eventos y proyección propia |
| Notificaciones | Order, Fleet, Billing | Notification | Event subscriber pasivo | Kafka consumer groups |

**Lenguaje ubicuo (extracto):** *Tenant* (comercio afiliado), *Trip* (viaje de entrega de un repartidor), *Dispatch* (proceso de asignación), *RIDE* (Representación Impresa del Documento Electrónico), *Clave de Acceso* (identificador de 49 dígitos del comprobante), *Pickup* (recolección en el comercio), *Drop-off* (entrega al cliente).

# 4. Diagramación de Casos de Uso y Flujos Críticos

## 4.1 Diagrama de Casos de Uso General

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el caso de uso UC13 (factura electrónica).


Figura 2 — Diagrama de casos de uso general por actor.

*Diagrama pendiente de regenerar.*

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


Figura 3 — Secuencia HU-01: order-ready-topic (Kafka Strimzi) → fleet-dispatch-engine → oferta MQTT (Mosquitto) al repartidor.

*Diagrama pendiente de regenerar.*

## 4.3 HU-02 — Tracking GPS en Tiempo Real

**Criterio Gherkin:** *Given* un repartidor en ruta con pedido IN\_TRANSIT, *When* su app emite coordenadas cada 5 s por MQTT, *Then* el servicio de Tracking las retransmite inmediatamente al cliente por WebSocket, *And* un proceso secundario guarda el historial de forma asíncrona en NoSQL.

**Implementación (BM-46):** el cliente pide un ticket de un solo uso (`POST /api/v1/tracking/orders/{orderId}/tickets`) y abre con él `GET /ws/v1/tracking` a través de Kong. Lo obtienen el cliente dueño del pedido y el personal de su tienda. Recibe la última posición guardada, cada posición nueva y un aviso al terminar el viaje. Las posiciones pasan entre réplicas por Redis Pub/Sub (ADR-006).

**Historial (BM-47):** cada posición aceptada se guarda en DynamoDB en segundo plano, por lotes, sin retrasar la transmisión en vivo. Las mismas personas consultan el recorrido con `GET /api/v1/tracking/orders/{orderId}/track`, durante el viaje y después de la entrega. Los puntos se conservan 30 días (ADR-004).


Figura 4 — Secuencia HU-02: telemetría MQTT → tracking-service → WebSocket al cliente y escritura asíncrona en DynamoDB bm-tracking-history.

*Diagrama pendiente de regenerar.*

## 4.4 HU-03 / SRI ACL — Facturación Electrónica Ecuador y RIDE

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la facturación SRI y el RIDE. HU-03 sigue, con las ventas de reporting-service.


Figura 5 — Flujo HU-03 y facturación SRI: OrderDelivered → billing-sri-acl → proveedor SRI → RIDE.

*Diagrama pendiente de regenerar.*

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

**Implementación (BM-24).** El árbol real de `apps/fleet-dispatch-engine` es la referencia vigente. Difiere del anterior en esto:

- `internal/app` tiene, además de `dispatch_service.go`, `offer_response_service.go` (aceptar o rechazar una oferta), `offer_reaper.go` (vencimiento de ofertas con `SKIP LOCKED`) y `presence_service.go` (estado y posición del repartidor).
- El adaptador `grpcserver` llega en BM-45 (`dispatch_handler.go`, `interceptor.go` y `server.go`, con el código generado en `fleetv1/`) y su caso de uso está en `trip_control_service.go`. La respuesta a la oferta sigue llegando por MQTT (§6.3).
- Adaptadores añadidos: `httpserver` (`/health/live`, `/health/ready` y `/metrics`) y `system` (reloj y generador de UUID).
- El relevo del outbox está en `internal/app/outbox_relay.go`; `kafka/` contiene el `OutboxSink` que serializa y produce, y los structs Avro generados (`kafka/events`).
- `cmd/courier-sim` simula repartidores por MQTT; no forma parte de la imagen.
- `.go-arch-lint.yml` verifica las dependencias entre capas (go-arch-lint fijado en `tools.mod`).

La función `Score` es la de abajo, inyectable con `WithScoreFunc`. El dispatch tiene un presupuesto de 400 ms y la oferta vence a los 20 s. Las decisiones de implementación están en el ADR-004 («Implementación (BM-24)»).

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


Figura 6 — CQRS en Core Order: esquema order_write con outbox → Kafka (Strimzi) → proyección en el esquema order_read y Redis.

*Diagrama pendiente de regenerar.*

| **Aspecto** | **Decisión** |
| --- | --- |
| Modelo de escritura | PostgreSQL 16 con aislamiento READ COMMITTED y bloqueo optimista (@Version) |
| Publicación de eventos | Transactional Outbox (order\_write.outbox\_events, payload Avro JSON) con un relevo *poller* dentro de order-command-service (ADR-003, BM-23): cada 500 ms una transacción toma pg\_try\_advisory\_xact\_lock, así que publica una sola réplica aunque el HPA escale a 3, y envía en orden de id con producer idempotente y acks=all; se detiene en el primer fallo. Semántica *at-least-once*. Se descartaron Debezium/Kafka Connect (no cabe en el presupuesto del §13.4) y SKIP LOCKED con varias réplicas (rompe el orden por pedido) |
| Idempotencia de consumidores | Tabla processed\_events(event\_id PK) o clave Redis SETNX con TTL 7 días |
| Esquemas de eventos | Avro en Apicurio Registry (API compatible con Confluent, /apis/ccompat/v7), compatibilidad BACKWARD |
| Lectura caliente | Redis in-cluster para el estado actual del pedido (TTL 24 h) |
| Lectura analítica/búsqueda | Esquema order\_read en la RDS con índices GIN para historial y búsqueda de comercios (ADR-003) |
| Consistencia | Eventual en lectura, objetivo p95 < 500 ms; el cliente recibe cambios por WebSocket |
| Sagas | Coreografía para checkout: OrderCreated → StockReserved → PaymentCaptured → OrderPaid; compensaciones StockReleased, PaymentRefunded |
| Kafka vs RabbitMQ | Kafka para eventos de dominio con replay; RabbitMQ para colas de trabajo (OCR, envío de emails) con DLQ y prioridad |

## 5.3 Aplicación Práctica de Principios de Diseño (REQ-10)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los ejemplos de la ACL del SRI. Los principios siguen vigentes.

| **Principio** | **Aplicación concreta en BarrioMarket** | **Mecanismo de verificación** |
| --- | --- | --- |
| **S** — Responsabilidad Única | Order solo gobierna invariantes del pedido; el cálculo de tarifas vive en OrderPricingPolicy; la publicación en OutboxEventPublisherAdapter | Revisión de PR; métricas de cohesión (LCOM) en SonarQube |
| **O** — Abierto/Cerrado | Nuevos proveedores SRI se añaden implementando ElectronicInvoicingPort sin modificar el dominio de Billing | Tests de contrato por adaptador |
| **L** — Sustitución de Liskov | Todo GeoIndex (Redis, in-memory para tests) respeta el contrato: resultados ordenados por distancia ascendente | Suite de pruebas compartida aplicada a cada implementación |
| **I** — Segregación de Interfaces | Puertos pequeños: OfferNotifier, GeoIndex, TripRepository en lugar de un FleetGateway monolítico | Lint de tamaño de interfaz |
| **D** — Inversión de Dependencias | Casos de uso dependen de puertos; adaptadores se inyectan en el composition root (BeanConfiguration, cmd/engine/main.go) | ArchUnit / go-arch-lint |
| **DRY** | Contratos .proto, Avro y tipos compartidos en libs/contracts; generación de código, nunca duplicación manual | buf generate en CI; diff limpio |
| **KISS** | Una sola VPC en 2 AZ (ADR-008); coreografía antes que orquestador de sagas | ADR con umbral explícito de evolución |
| **YAGNI** | Sin multi-región, sin VRP multi-parada ni sharding de PostgreSQL en el MVP; solo puertos preparados | Revisión de alcance contra la matriz REQ |
| **Encapsulación** | Agregados con colecciones inmutables (List.copyOf), sin setters públicos; paquetes internal/ en Go | Compilador + lint |
| **GRASP — Information Expert** | Order.total() calcula el total porque posee las líneas | Revisión de diseño |
| **GRASP — Creator** | Order crea sus OrderLine; Trip es creado por DispatchService que posee los datos de asignación | Revisión de diseño |
| **GRASP — Controller** | OrderController y DispatchServer solo traducen y delegan al caso de uso | Tests de adaptador sin lógica de negocio |
| **GRASP — Low Coupling / High Cohesion** | Comunicación entre contextos solo por eventos o contratos versionados | @nx/enforce-module-boundaries |
| **GRASP — Indirection / Protected Variations** | ACL de SRI protege al dominio de cambios del XSD y de proveedores | Tests de traductor ACL |
| **GRASP — Polymorphism** | Estrategias de scoring intercambiables (scoreFn) para experimentar con algoritmos de asignación | Pruebas A/B en QA |

## 5.4 Estándares de Código

| **Lenguaje** | **Estilo y lint** | **Tests** | **Reglas de arquitectura** |
| --- | --- | --- | --- |
| Java 21 | Spotless (Google Java Format), Checkstyle, Error Prone | JUnit 5, AssertJ, Testcontainers, Mockito | ArchUnit: domain sin org.springframework.., jakarta.persistence.. |
| Go 1.27 | gofumpt, golangci-lint (errcheck, govet, staticcheck, revive) | go test -race -cover | go-arch-lint; dominio en internal/domain sin imports de adaptadores |
| TypeScript | ESLint (typescript-eslint strict), Prettier, strict: true | Jest / Vitest, Supertest | @nx/enforce-module-boundaries por tags scope:\*, type:\* |
| Python 3.12 | Ruff, Black, mypy --strict | Pytest, pytest-asyncio | import-linter con contratos de capas |
| Commits | Conventional Commits (feat(order): add kafka producer adapter) | — | commitlint + Husky en pre-commit |

# 6. Estrategia de Comunicación, Protocolos y Contratos de Interfaces

## 6.1 Matriz Comparativa de Protocolos

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el tópico billing-events y el BFF. GraphQL lo ofrece reporting-service por Kong.

| **Protocolo** | **Patrón** | **Garantía de entrega** | **Latencia típica** | **Formato** | **Uso en BarrioMarket** | **Razón de elección** |
| --- | --- | --- | --- | --- | --- | --- |
| **gRPC** | Request/response, streaming bidireccional | Síncrona, con deadlines y reintentos | < 5 ms intra-clúster | Protobuf binario | Order ↔ Fleet, Order ↔ Inventory, AI vision | Contratos tipados, HTTP/2, baja latencia |
| **Kafka (Strimzi, KRaft)** | Pub/Sub log persistente | At-least-once; exactly-once con transacciones | 5–20 ms | Avro + Apicurio Registry | Eventos de dominio (order-ready-topic, order-events, billing-events) | Replay, orden por partición, alto throughput |
| **RabbitMQ (Cluster Operator)** | Colas de trabajo, routing | At-least-once con ACK y DLQ | 1–5 ms | JSON | Jobs de OCR, envío de emails, reintentos con prioridad | Enrutamiento flexible, colas con TTL y DLQ |
| **WebSockets** | Full-duplex persistente | Sin garantía nativa (al reconectar se envía la última posición) | < 50 ms | JSON | Tracking al cliente, alertas de pedidos al comercio | Push en navegadores y apps |
| **MQTT 5 (Mosquitto)** | Pub/Sub ligero | QoS 0/1/2, sesiones persistentes | < 30 ms | JSON compacto / Protobuf | Telemetría GPS y ofertas de viaje a repartidores | Bajo consumo de batería y datos en redes móviles intermitentes |
| **REST (OpenAPI 3.1)** | Request/response | Síncrona, idempotencia por Idempotency-Key | 20–100 ms | JSON | APIs públicas de cliente, webhooks de proveedores | Universal, cacheable, documentable |
| **GraphQL** | Query/mutation/subscription | Síncrona | 30–150 ms | JSON | BFF para comercio y admin; reportes para n8n | Consultas flexibles, evita over/under-fetching |

## 6.2 Topología de Comunicación


Figura 7 — Topología de comunicación: gRPC, Kafka (Strimzi), RabbitMQ, MQTT (Mosquitto), WebSockets, REST y GraphQL a través de Kong.

*Diagrama pendiente de regenerar.*

## 6.3 Contrato gRPC: Order Context ↔ Fleet Engine

**Implementación (BM-45).** `fleet-dispatch-engine` sirve `DispatchService` en el puerto 9090 con dos métodos: `GetTrip` y `CancelTrip`. `order-command-service` usa `CancelTrip` para detener el viaje antes de cancelar un pedido (ADR-003). `GetTrip` está servido y probado, todavía sin consumidor. El contrato vigente es `libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto`; el que aparece más abajo es el diseño de referencia. Diferencias:

| Tema | Diseño de referencia | Implementado |
| --- | --- | --- |
| Métodos | Seis | `GetTrip` y `CancelTrip`. En H2 y H3 la asignación llega por `order-ready-topic` y el repartidor responde por MQTT (§6.4) |
| Identificador | `trip_id` | `order_id` y `tenant_id` en las dos peticiones: `order-command-service` no conoce el `tripId` y hay un viaje por pedido |
| Respuesta de `GetTrip` | `Trip` | `GetTripResponse`, con un `Trip` dentro (regla STANDARD de `buf lint`) |
| `CancelTripResponse` | `cancelled` y `final_status` | Igual |
| `CancelReason`, `eta` y `last_known_position` | Incluidos | Fuera: nadie los usa y se pueden agregar después sin romper el contrato |
| `TripStatus` | Con `AT_PICKUP` (4) | Mismos números; el 4 queda `reserved`, porque el motor no tiene ese estado |
| `go_package` | En el `.proto` | En `buf.gen.yaml` del motor: el contrato no depende de un consumidor |
| Deadline y reintentos | 300 ms en `GetTrip`; hasta 3 reintentos en `UNAVAILABLE` | `CancelTrip`: 1 s por intento y un reintento, en `UNAVAILABLE` y `DEADLINE_EXCEEDED`. Es idempotente |
| Autenticación | Token de servicio en `authorization` | Sin token: texto plano dentro del clúster, limitado por la NetworkPolicy (ADR-004) |

- **Códigos:** `NOT_FOUND` (sin viaje, o de otra tienda), `INVALID_ARGUMENT` (datos vacíos o inválidos), `UNAVAILABLE` (PostgreSQL o Redis no responden) y `DEADLINE_EXCEEDED`. Que el viaje ya esté en camino no es un error: `cancelled=false` con su `final_status`.
- **Metadatos:** `x-correlation-id`, que el motor copia en sus logs.
- **Verificación:** el proyecto Nx `contracts-proto` ejecuta `buf lint` en su target `lint`. `buf breaking` corre en CI contra la rama base del PR, o contra el último commit correcto en un push; solo se salta si la base no tiene ningún `.proto`.
- **Código generado:** en Go se versiona dentro del módulo y una prueba detecta el desfase; en Java lo genera Maven en cada build.

Ubicación del diseño de referencia y del contrato vigente: libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto.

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

**Políticas del contrato (diseño de referencia; las vigentes están al inicio de esta sección):** deadline de cliente de 800 ms para QuoteDelivery y 300 ms para GetTrip; reintentos solo en UNAVAILABLE con backoff exponencial (máx. 3); RequestDispatch es idempotente por idempotency\_key; autenticación con token de servicio en la metadata authorization y NetworkPolicies que limitan qué pods pueden llamar al servicio. El mTLS intra-clúster con una malla de servicios (Linkerd) queda **fuera de alcance en AWS Academy**: sus proxies no caben en el presupuesto de memoria del §13.4.

## 6.4 Contratos de Eventos y APIs Externas

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el contrato de bff-graphql. GraphQL lo ofrece reporting-service por Kong.

| **Contrato** | **Ubicación en monorepo** | **Herramienta** |
| --- | --- | --- |
| Eventos Kafka (Avro) | libs/contracts/avro/order/OrderReadyForPickup.avsc | Apicurio Registry, compatibilidad BACKWARD |
| REST público | apps/\*/openapi.yaml generado por springdoc / tsoa | Spectral lint, publicación en portal |
| GraphQL | apps/bff-graphql/schema.graphql | GraphQL Inspector (breaking changes) |
| Tópicos MQTT | libs/contracts/mqtt/topics.md + JSON Schema | Validación con JSON Schema en el servicio consumidor (Mosquitto no valida payloads) |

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

**Implementación (BM-24).**

- **Tópico MQTT nuevo:** `couriers/{courierId}/offer-responses` (App → Engine, QoS 1, `{tripId, accepted}`). Los contratos vigentes son `libs/contracts/mqtt/topics.md` y un JSON Schema por payload. El motor se suscribe con suscripciones compartidas (`$share/fleet-dispatch-engine/couriers/+/...`).
- **Tópico Kafka nuevo:** `fleet-events` (6 particiones, clave `tenantId`), definido en `infra/k8s/academy/kafka.yaml` y en el `kafka-init` de Compose.
- **Eventos Avro:** `libs/contracts/avro/fleet/CourierAssigned.avsc` y `DispatchFailed.avsc` (namespace `ec.barriomarket.fleet.events.v1`), registrados en Apicurio con `TopicRecordNameStrategy`.

# 7. Arquitectura de Datos, Persistencia y Estrategia de Backups

## 7.1 Database per Service (REQ-11)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los servicios de los esquemas billing y merchant, y el XML y RIDE en S3. Los 13 esquemas existen hasta BM-64; después quedan 11.

Cada microservicio posee de forma exclusiva su almacén. Ningún servicio lee ni escribe el esquema de otro; la integración ocurre por eventos o contratos. En AWS Academy la frontera es lógica: **1 instancia RDS PostgreSQL 16 db.t4g.micro Single-AZ** (20 GiB gp3) aloja **13 esquemas aislados**, cada uno con un rol de base de datos propio creado por infra/sql/bm-schemas.sql (Anexo C.4). Las credenciales de cada rol se entregan al pod como **Kubernetes Secrets** generados por up.sh a partir de las salidas de Terraform (ADR-013); no se usan IAM Database Authentication ni roles por servicio, que el laboratorio no permite crear.

| **#** | **Esquema** | **Servicio propietario** | **Rol de base de datos** | **Tipo de datos** | **Justificación** |
| --- | --- | --- | --- | --- | --- |
| 1 | auth\_tenant | auth-tenant-service | svc\_auth | Tenants, roles, planes | Integridad referencial y ACID |
| 2 | order\_write | order-command-service | svc\_order\_cmd | Pedidos, líneas, outbox | ACID, bloqueo optimista, outbox transaccional |
| 3 | order\_read | order-query-service | svc\_order\_qry | Proyecciones de lectura CQRS | Modelo de lectura separado con índices GIN (ADR-003) |
| 4 | payment | payment-service | svc\_payment | Transacciones, conciliación | ACID y auditoría financiera |
| 5 | inventory | inventory-service | svc\_inventory | Stock y reservas | Bloqueo pesimista SELECT … FOR UPDATE en reservas |
| 6 | catalog | catalog-service (Strapi) | svc\_catalog | Productos, medios | Requisito de Strapi |
| 7 | fleet | fleet-dispatch-engine | svc\_fleet | Repartidores, viajes, zonas | Consultas geoespaciales con PostGIS |
| 8 | billing | billing-sri-acl | svc\_billing | Comprobantes, estados SRI | Trazabilidad tributaria |
| 9 | notification | notification-service | svc\_notification | Intentos de entrega | Registro simple de envíos |
| 10 | reporting | reporting-service | svc\_reporting | Agregados diarios | SQL analítico |
| 11 | ai\_audit | ai-vision-service | svc\_ai | Resultados de OCR/VLM | Auditoría de inferencias |
| 12 | merchant | merchant-ops-service | svc\_merchant | Horarios, impresoras, cobertura | Relacional simple |
| 13 | n8n | n8n-orchestrator | svc\_n8n | Workflows y ejecuciones | Requisito de n8n |

Fuera de la RDS:

| **Almacén** | **Motor** | **Propietario** | **Uso** |
| --- | --- | --- | --- |
| bm-tracking-history | DynamoDB on-demand (pila persistente) | tracking-service | Puntos GPS por viaje; PK tripId, SK ts, TTL |
| Redis | Redis 7 standalone in-cluster (imagen oficial, chart interno infra/helm/redis-standalone) | Fleet, Tracking, Catalog, Order Query | Índice geoespacial, Pub/Sub, caché de catálogo y estado actual del pedido; sin persistencia (datos reconstruibles) |
| S3 (bm-academy-artifacts-\*) | Amazon S3 | billing-sri-acl, CronJob pg-backup, Athena | XML y RIDE, dumps de respaldo, datos para consultas Athena |

Cada rol recibe USAGE y CREATE solo sobre su esquema, con search\_path fijado y CREATE revocado sobre public; la verificación de QA comprueba que existen 13 esquemas y que un rol no puede leer el esquema de otro. Las alternativas de instancias dedicadas por servicio, RDS Multi-AZ, Amazon OpenSearch para la lectura CQRS y ElastiCache quedan **descartadas** por disponibilidad y presupuesto (ADR-003, ADR-013).

## 7.2 Modelo de Particionamiento y Claves

| **Almacén** | **Estrategia** |
| --- | --- |
| order\_write | Particionamiento declarativo por rango mensual en created\_at; índice compuesto (tenant\_id, status, created\_at) |
| order\_read | Índice (tenant\_id, status) e índice GIN para búsqueda por texto |
| Kafka order-ready-topic | Clave tenant\_id (orden por comercio); pocas particiones; replication.factor=1 y min.insync.replicas=1 porque Strimzi ejecuta 1 broker KRaft (Anexo C.5.1) |
| Redis Geo | Clave por ciudad y tipo: couriers:available:{city}:{vehicle}, en Redis standalone (sin sharding) |
| DynamoDB bm-tracking-history | PK tripId, SK ts (epoch ms), TTL expiresAt a 30 días. Sin índices secundarios: el historial no guarda el repartidor (BM-47) |

## 7.3 Estrategia de Backups Automáticos (REQ-24)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el XML y el RIDE en S3. Los 13 esquemas pasan a 11 en BM-64.

| **Capa** | **Mecanismo** | **Frecuencia** | **Retención** | **Verificación** |
| --- | --- | --- | --- | --- |
| RDS (13 esquemas) | Respaldos automáticos de RDS | Diario | 1 día | Respaldo activo (QA) |
| RDS (copia lógica) | CronJob pg-backup con pg\_dump -Fc hacia s3://bm-academy-artifacts-\*/backups/ | Diario y antes de cada destroy (down.sh) | Según el ciclo de vida del bucket | Restauración en Docker Compose con conteo de filas por esquema (PROD) |
| DynamoDB | PITR | Continuo | 35 días | PITR habilitado (QA) |
| S3 (XML, RIDE y dumps) | Versionado del bucket | Continuo | Según el ciclo de vida del bucket | — |
| Kafka y Redis | Sin respaldo: se reconstruyen en cada ciclo (replay de eventos o recarga de caché) | — | — | — |

AWS Backup con PITR de 35 días, Backup Vault Lock, snapshots de OpenSearch y el conector S3 Sink de MSK son **alternativas descartadas**: no están disponibles en el laboratorio o no caben en el presupuesto (ADR-013).

## 7.4 Simulación del Sitio On-Premise (REQ-19)

No existe un sitio on-premise real; la regla **3-2-1** se simula así:

1. **Copia 1 — datos vivos:** la RDS del entorno (QA o PROD).
2. **Copia 2 — nube:** el dump de pg\_dump en S3, generado por el CronJob pg-backup y por down.sh antes de cada destroy.
3. **Copia 3 — fuera de la nube:** el dump descargado al equipo local del desarrollador (aws s3 cp), que actúa como sitio on-premise.

* **Prueba de restauración:** en PROD, el dump previo al destroy se restaura en el PostgreSQL del entorno Docker Compose (Anexo C.7) y se compara el conteo de filas por esquema; el resultado se registra como evidencia EV-H5-02.
* **Cifrado:** SSE-S3 en el bucket y TLS en tránsito.
* **Fuera de alcance / descartado:** AWS Site-to-Site VPN, Storage Gateway / S3 File Gateway, réplica lógica con pglogical y Direct Connect. No hay sitio físico que conectar, el laboratorio no ofrece Transit Gateway ni varias cuentas (ADR-008) y el costo no cabe en el presupuesto.

# 8. Infraestructura Cloud AWS, Redes y Autoescalado

## 8.1 Cuenta y Entornos

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): PROD despliega 13 servicios, no 16.

QA y PROD comparten **una sola cuenta de AWS Academy Learner Lab** en us-east-1; no hay AWS Organizations ni cuentas separadas. La infraestructura se divide en dos pilas de Terraform:

| **Pila** | **Contenido** | **Ciclo de vida** |
| --- | --- | --- |
| academy-persistent | ECR, bucket S3 de artefactos y respaldos, DynamoDB bm-tracking-history, estado de Terraform | Se crea una vez con bootstrap.sh y se conserva entre ciclos |
| academy-ephemeral | VPC, EKS con Managed Node Group, RDS, plataforma in-cluster y microservicios | apply → validar → grabar evidencia → destroy en cada ciclo |

| **Dimensión** | **QA** | **PROD** |
| --- | --- | --- |
| Rama | qa | main |
| Comando | scripts/academy/up.sh --profile integration | scripts/academy/up.sh --profile full |
| Nodos EKS | 2 × t3.medium | 3 × t3.medium (min 2 / max 4) |
| Red | Nodos en subredes públicas, sin NAT | Nodos en subredes privadas, 1 NAT Gateway |
| Exposición | Sin balanceador; kubectl port-forward | NLB público delante de Kong |
| Servicios | Subconjunto del hito y sus dependencias | Los 16 microservicios |

QA y PROD nunca están encendidos a la vez.

## 8.2 VPC en 2 Zonas de Disponibilidad (ADR-008)

EKS exige subredes en al menos **dos zonas de disponibilidad**; la plataforma usa **1 VPC en 2 AZ** con subredes públicas y privadas:

| **Capa** | **Subredes** | **Contenido** | **Ruta de salida** |
| --- | --- | --- | --- |
| Pública | 1 por AZ | NLB de Kong (PROD), NAT Gateway (PROD), nodos EKS (QA) | Internet Gateway |
| Privada | 1 por AZ | Nodos EKS (PROD), RDS (QA y PROD) | 1 NAT Gateway en una sola AZ (PROD); RDS sin salida a Internet |

* La topología se elige con la variable Terraform nodes\_in\_public\_subnets: opción A (PROD) y opción B (QA), detalladas en §13.6.
* Solo se usan los **Gateway Endpoints** de S3 y DynamoDB, sin costo. Los Interface Endpoints quedan descartados por su cargo por hora.
* Nodos, réplicas y PodDisruptionBudget se reparten entre las 2 AZ (REQ-18).

## 8.3 Conectividad Externa

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la salida hacia el proveedor SRI.

La plataforma usa una sola VPC, por lo que no hay interconexión entre redes que gestionar:

* **Salida a Internet:** por el NAT Gateway en PROD y por el Internet Gateway (nodos con IP pública) en QA; la usan los adaptadores hacia el proveedor SRI, WhatsApp Cloud API, la API de LLM/VLM y la descarga de imágenes.
* **Entrada:** solo por el NLB de Kong en PROD (§8.5); en QA no hay entrada pública.
* **Sitio on-premise:** simulado con pg\_dump a S3 y descarga al equipo local (§7.4).

Alternativas descartadas (ADR-008): malla de VPC Peering entre cuentas (shared-services, qa, prod, dev), migración a AWS Transit Gateway y VPN Site-to-Site. El laboratorio ofrece una sola cuenta sin AWS Organizations, Transit Gateway no está disponible y su costo no cabe en el presupuesto. También se descartan 3 AZ con un NAT por zona.

## 8.4 Cómputo: Managed Node Group con HPA (ADR-007)

| **Parámetro** | **QA (--profile integration)** | **PROD (--profile full)** |
| --- | --- | --- |
| Rol de nodos | LabRole | LabRole |
| Instancia | t3.medium (t4g.medium si el laboratorio lo permite) | t3.medium (t4g.medium si el laboratorio lo permite) |
| Capacidad | ON\_DEMAND | ON\_DEMAND |
| Nodos | 2 | min 2 / desired 3 / max 4 |
| Disco | gp3 30 GiB por nodo | gp3 30 GiB por nodo |

* **Densidad de pods:** VPC CNI con *prefix delegation* (ENABLE\_PREFIX\_DELEGATION=true, maxPods=110); el límite real lo marca la memoria (§13.4).
* **Autoescalado de pods (REQ-22):** HPA por CPU con metrics-server. El chart genérico infra/helm/bm-service incluye HPA (por defecto minReplicas 1, maxReplicas 4, CPU 70%), PodDisruptionBudget y readiness probes.
* **Demostración de elasticidad (PROD):** bajo k6, el HPA escala order-command-service de 1 a 3 réplicas y el node group pasa de 3 a 4 nodos mediante script o ajuste manual.
* **Alta disponibilidad (REQ-18):** Order, Payment, Fleet, Tracking y Kong con ≥ 2 réplicas, PDB y topologySpreadConstraints por zona en PROD.
* Las imágenes Go y Node se compilan multi-arquitectura (linux/amd64, linux/arm64) para poder usar t4g.medium.

Alternativas descartadas (ADR-007): Karpenter y EKS Auto Mode (requieren crear roles, colas SQS de interrupción e IRSA), KEDA (no cabe en el presupuesto de memoria), capacidad Spot (sin ahorro relevante en sesiones cortas) y Cluster Autoscaler por defecto (solo si LabRole concede permisos de Auto Scaling).

## 8.5 Seguridad de Plataforma (REQ-05, REQ-14, REQ-23)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): billing-sri-acl como pod con acceso a AWS.

| **Control** | **Implementación en AWS Academy** | **Parámetros** |
| --- | --- | --- |
| Punto de entrada | Kong DB-less detrás de 1 NLB en PROD; sin exposición en QA (port-forward) (ADR-010) | El NLB es el único recurso público del clúster |
| Autenticación | Amazon Cognito User Pool emite JWT RS256 con JWKS para todos los usuarios; Kong OSS los valida con la clave pública fija del pool (ADR-014, REQ-23) | Access token 15 min, refresh 30 días, MFA obligatorio para GLOBAL\_ADMIN; federación con AD documentada |
| Autorización | Claims JWT (role, tenant\_id, scope) validados en Kong y en cada servicio | Row-level filtering por tenant\_id obligatorio en repositorios |
| Rate limiting y CORS | Plugins rate-limiting (política local), CORS y correlation-id de Kong | Respuesta 429 al exceder el límite |
| Identidad de los pods | Herencia de LabRole por IMDSv2; NetworkPolicy que bloquea 169.254.169.254/32 salvo pods aws-access: "true" (ADR-013) | Adaptadores AWS solo en tracking-service, billing-sri-acl, ai-vision-service y el CronJob de respaldo |
| Secretos | Kubernetes Secrets generados por up.sh desde las salidas de Terraform | Ningún secreto se versiona; .env.academy en .gitignore |
| Acceso a datos | RDS, Redis y brokers sin acceso externo; acceso administrativo por kubectl port-forward | RDS en subred privada |
| Kubernetes | Pod Security Standards restricted y NetworkPolicies por espacio de nombres | Aplicación de políticas de red del VPC CNI habilitada |
| Cifrado | Cifrado en reposo por defecto de RDS, EBS y S3; TLS en el NLB si se usa un dominio propio | — |
| WAF perimetral | Cloudflare (plan gratuito) **opcional**, solo si se usa un dominio propio | No forma parte de la verificación de REQ-05 |

Quedan **fuera de alcance** en AWS Academy: Secrets Manager con rotación automática, IRSA / EKS Pod Identity, bastion EC2 con IAM Identity Center, GuardDuty y Security Hub, y Kyverno con verificación de firmas. Las compensaciones se describen en §13.3.

## 8.6 Servicios AWS Core (REQ-12)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la conciliación de facturación, el XML y el RIDE. Son 13 servicios, no 16.

| **Servicio** | **Uso concreto** |
| --- | --- |
| EKS | Plataforma de ejecución de los 16 microservicios y de la plataforma in-cluster (Kafka, RabbitMQ, Mosquitto, Redis, Apicurio, Kong, n8n, Strapi, observabilidad) |
| RDS PostgreSQL | 1 instancia db.t4g.micro con 13 esquemas (Capítulo 7) |
| DynamoDB | Tabla bm-tracking-history (tracking) |
| Lambda | Procesamiento de imágenes de entrega (miniaturas), exportaciones programadas a S3 y conciliación diaria de facturación |
| Athena | Consultas analíticas sobre históricos de tracking y eventos exportados a S3 |
| ECR | Repositorios de imágenes con escaneo on-push y retención de 5 imágenes |
| S3 | Artefactos, XML/RIDE, respaldos pg\_dump y estado de Terraform |

Todos se aprovisionan con Terraform usando LabRole. MSK, Amazon MQ, ElastiCache, OpenSearch y Secrets Manager no se usan (ADR-005, ADR-013).

## 8.7 Infraestructura como Código (REQ-13)

infra/terraform/
├── modules/
│ ├── network/ # VPC en 2 AZ, subredes, NAT opcional, Gateway Endpoints
│ ├── eks/ # Clúster y Managed Node Group con LabRole, add-ons, sin IRSA
│ ├── rds/ # Instancia db.t4g.micro, parameter group, respaldos de 1 día
│ ├── dynamodb/ # bm-tracking-history, PITR, TTL
│ └── ecr/ # Repositorios, escaneo on-push, retención de 5 imágenes
└── envs/
 ├── academy-persistent/ # ECR, S3, DynamoDB, estado (bootstrap.sh)
 └── academy-ephemeral/ # VPC, EKS, RDS (up.sh / down.sh)

Estado remoto en S3 con versionado y bloqueo nativo (use\_lockfile). tflint, checkov y terraform validate se ejecutan en CI. El ciclo de vida se opera con los scripts de scripts/academy/: bootstrap.sh (una vez por cuenta), up.sh --profile integration|full, down.sh (respaldo, eliminación del NLB, destroy y verificación de huérfanos) y cost-meter.sh (corte en USD 18). La estructura completa y los archivos están en el Anexo C.

# 9. Estrategia Nx Monorepo Políglota y Empaquetado Docker

## 9.1 Organigrama del Monorepo

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): las carpetas merchant-ops-service, billing-sri-acl, bff-graphql y sri-domain, y los scopes merchant y billing.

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
│ ├── fleet-dispatch-engine/ # Go 1.27 [scope:fleet, lang:go]
│ ├── tracking-service/ # Go 1.27 [scope:fleet, lang:go]
│ ├── catalog-service/ # Node/TS + Strapi [scope:catalog, lang:ts]
│ ├── billing-sri-acl/ # Node/TS [scope:billing, lang:ts]
│ ├── bff-graphql/ # Node/TS (Apollo Server) [scope:edge, lang:ts]
│ ├── notification-service/ # Python 3.12 (FastAPI + aiokafka) [scope:notification, lang:py]
│ ├── reporting-service/ # Python 3.12 (Strawberry GraphQL) [scope:reporting, lang:py]
│ ├── ai-vision-service/ # Python 3.12 [scope:ai, lang:py]
│ ├── n8n-orchestrator/ # workflows JSON versionados [scope:automation]
│ ├── web/ # Next.js, cliente y comercio [scope:edge, lang:ts]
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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): billing-sri-acl. Su Dockerfile queda solo como ejemplo para Node.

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

Las imágenes se construyen multi-arquitectura con docker buildx, se etiquetan con el SHA del commit y la versión semántica, pueden firmarse con **cosign** (opcional) y se publican en **Amazon ECR** (pila persistente) con escaneo on-push y política de ciclo de vida que **conserva las 5 últimas imágenes por repositorio**.

# 10. Cumplimiento Tributario SRI Ecuador (Capa Anticorrupción — ACL)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): todo este capítulo. La facturación SRI no se construye; se conserva como diseño de referencia.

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


Figura 8 — Capa anticorrupción de billing-sri-acl: puerto ElectronicInvoicingPort y adaptadores por proveedor.

*Diagrama pendiente de regenerar.*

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
2. El consumidor Kafka de billing se escala con HPA por CPU (1 réplica base); el lag del grupo de consumidores se observa en Grafana con objetivo < 10 mensajes.
3. Métrica billing\_invoice\_submit\_seconds (p95 < 5 s desde DELIVERED hasta SUBMITTED) con alerta si p95 > 30 s.
4. Ante caída del proveedor, la factura queda en PENDING\_AUTHORIZATION con reintento automático; el comercio ve el estado en su panel y el administrador recibe alerta.
5. Conciliación diaria (job Lambda): todo pedido DELIVERED debe tener comprobante AUTHORIZED o en curso; las discrepancias generan un ticket.

# 11. Orquestación de Procesos con n8n e Integración de IA (LLM/VLM)

## 11.1 Despliegue de n8n (REQ-20)

* n8n (imagen oficial n8nio/n8n) en modo **regular con 1 pod** sobre EKS, con persistencia en el esquema n8n de la RDS (rol svc\_n8n) (ADR-011).
* Workflows exportados como JSON y versionados en apps/n8n-orchestrator/workflows/; despliegue por CLI (n8n import:workflow) desde el pipeline.
* Credenciales (WhatsApp Cloud API, SMTP/SES, GraphQL service token) inyectadas como Kubernetes Secrets; nunca guardadas en el JSON del workflow.

## 11.2 Workflow HU-03: Reporte Diario Consolidado por WhatsApp / Email

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los campos invoicesAuthorized e invoicesPending. El canal del reporte se decide en el Sprint 5.


Figura 9 — Workflow n8n HU-03: cron 23:00 → consulta GraphQL → WhatsApp o email.

*Diagrama pendiente de regenerar.*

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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): send-ride, certificate-expiry y dispute-escalation. Queda tenant-onboarding, opcional y sin el paso del SRI.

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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el workflow de disputa que dispara NEEDS\_REVIEW.

1. Al marcar DELIVERED, la app del repartidor sube una foto (URL prefirmada S3) con coordenadas y timestamp.
2. Lambda genera miniatura y elimina metadatos EXIF sensibles no requeridos.
3. ai-vision-service evalúa con el VLM: presencia del paquete, coherencia con un entorno de entrega (puerta, recepción), legibilidad, y detecta fotos duplicadas por hash perceptual.
4. Se contrasta la ubicación GPS de la foto con la dirección de entrega (distancia < 100 m).
5. Resultado VERIFIED, NEEDS\_REVIEW o REJECTED registrado en ai\_inference\_audit; NEEDS\_REVIEW dispara el workflow de disputa.

**Salvaguardas:** sin reconocimiento facial; difuminado automático de rostros antes de almacenar; retención de fotos 90 días; las decisiones adversas al repartidor requieren revisión humana.

# 12. Observabilidad, Seguridad, CI/CD y Plan de Pruebas (QA)

## 12.1 Stack de Observabilidad (REQ-17)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la métrica billing\_invoice\_submit\_seconds.

El stack se dimensiona para el presupuesto de memoria del §13.4 y para sesiones efímeras: los datos de observabilidad viven solo mientras dura el ciclo QA o PROD.

| **Pilar** | **Herramienta** | **Alcance** |
| --- | --- | --- |
| Métricas | kube-prometheus-stack (Prometheus con retención 6 h, sin Alertmanager) + Grafana | RED (Rate, Errors, Duration) por servicio, USE por nodo, métricas de negocio; dashboards versionados como código |
| Trazas | SDK de OpenTelemetry en los servicios → OpenTelemetry Collector | Propagación W3C traceparent en HTTP, gRPC y headers Kafka; en Local se visualizan con el stack de deploy/compose/ |
| Logs | Salida JSON estructurada a stdout, consultada con kubectl logs | Campos trace\_id, tenant\_id, order\_id |
| Errores de aplicación | Sentry (plan gratuito) para backend y apps web/móvil/desktop | Agrupación de excepciones y releases |
| Monitoreo sintético externo | Site24x7 | Monitor HTTP contra el DNS del NLB, solo en PROD durante la demostración |

**Métricas de negocio y SLO instrumentados (coinciden con §1.4):**

| **Métrica** | **Tipo** | **SLO verificado en PROD** |
| --- | --- | --- |
| dispatch\_assignment\_seconds | Histograma | p99 < 1 s (HU-01) |
| tracking\_e2e\_latency\_ms | Histograma | p95 < 300 ms (HU-02) |
| kafka\_consumergroup\_lag | Gauge | < 1.000 mensajes en fleet-dispatch |
| billing\_invoice\_submit\_seconds | Histograma | p95 < 5 s |
| http\_server\_requests\_seconds | Histograma | Errores < 0,1% bajo k6 ≈ 50 RPS |
| orders\_created\_total{tenant} | Contador | Seguimiento de throughput en el dashboard |

**Fuera de alcance:** Alertmanager con enrutamiento a PagerDuty/Opsgenie y guardia 24/7, Grafana Loki y Tempo en el clúster, y CloudWatch Container Insights. Durante la demostración las condiciones de SLO se observan en los dashboards de Grafana.

## 12.2 Seguridad en el Ciclo de Vida (DevSecOps)

| **Etapa** | **Control** |
| --- | --- |
| Pre-commit | Husky + commitlint, gitleaks (secretos) |
| PR | Checks de CI (affected, commitlint); reglas de arquitectura (REQ-10); tflint y checkov para Terraform; SCA con Dependabot, npm audit y govulncheck |
| Build | Escaneo de imágenes con Trivy (falla con CVE Critical); SBOM con Syft |
| Registro | Escaneo on-push de Amazon ECR |
| Runtime | NetworkPolicy de IMDS y Pod Security Standards (§8.5); JWT y rate limiting en Kong |
| QA | OWASP ZAP baseline contra el gateway (vía port-forward) sin hallazgos High |

**Fuera de alcance en AWS Academy:** firma obligatoria con cosign verificada por Kyverno, GuardDuty EKS Runtime, Security Hub, Falco y pentest externo.

## 12.3 Pipeline CI/CD con GitHub Actions (REQ-07)

Figura 10 — Pipeline CI/CD (feat/\* → qa → main, CI con nx affected y publicación a ECR).

*Diagrama pendiente de regenerar.*

**Workflow de integración continua (.github/workflows/ci.yml, tal como está en el repositorio):**

```yaml
name: ci

on:
  pull_request:
    branches: [qa, main]
  push:
    branches: [qa, main]

permissions:
  contents: read
  # nrwl/nx-set-shas queries workflow runs to find the last successful SHA on push
  actions: read

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  affected:
    name: affected
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm

      - run: npm ci

      - uses: nrwl/nx-set-shas@v4
        with:
          main-branch-name: ${{ github.base_ref || github.ref_name }}

      - run: npx nx affected -t lint test build --parallel=3

  commitlint:
    name: commitlint
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm

      - run: npm ci

      - run: >-
          npx commitlint
          --from ${{ github.event.pull_request.base.sha }}
          --to ${{ github.event.pull_request.head.sha }}
          --verbose
```

* **Sin OIDC:** el workflow no declara id-token: write ni asume roles en AWS; el laboratorio no permite crear el proveedor OIDC ni el rol (ADR-013).
* **Toolchains:** los pasos actions/setup-java, setup-go y setup-python se agregan al workflow con el primer servicio de cada lenguaje.
* **Publicación de imágenes:** el workflow academy-publish.yml (Anexo C.9) se dispara manualmente (workflow\_dispatch). Usa las credenciales temporales de la sesión del laboratorio, cargadas como secretos del repositorio con gh secret set, y publica en ECR con el SHA del commit como tag; las imágenes que se despliegan en PROD llevan además el tag de release.
* **Promoción:** los PR feat/\* → qa se bloquean si fallan los checks. El PR qa → main está protegido por **protección de rama** y requiere **1 aprobación del profesor**; no se usa un GitHub Environment.
* **Despliegue:** es **manual**. QA se levanta con scripts/academy/up.sh --profile integration y PROD con scripts/academy/up.sh --profile full --tag <release>; no hay GitOps ni Argo CD.
* **Objetivo:** pipeline de CI < 12 min.

## 12.4 Plan de Pruebas (REQ-08)

### 12.4.1 Pirámide de Pruebas

| **Nivel** | **Herramientas** | **Alcance** | **Criterio de salida** |
| --- | --- | --- | --- |
| Unitarias | JUnit 5, go test, Jest, Pytest | Dominio y casos de uso con dobles de puertos | Cobertura ≥ 80% en domain/application |
| Integración | Testcontainers (PostgreSQL, Kafka, Redis), LocalStack | Adaptadores de persistencia y mensajería | 100% de adaptadores con al menos un test |
| Contrato | buf breaking, Pact, compatibilidad de esquemas en Apicurio | gRPC, REST, Avro | Sin breaking changes no versionados |
| E2E | Playwright (web/desktop), Flutter integration\_test | Flujos HU-01, HU-02, HU-03 por rol | Escenarios Gherkin en verde |
| Carga / rendimiento | k6 (HTTP, gRPC, WebSockets, MQTT vía xk6-mqtt), JMeter (escenarios legados y reportes HTML) | Capacidad y latencia | Umbrales de §12.4.2 |
| Resiliencia | kubectl delete pod y kubectl drain de un nodo durante k6 (PROD); Chaos Mesh opcional en Local | Caída de pods, nodos y brokers | Sin errores 5xx sostenidos ni pérdida de pedidos |

### 12.4.2 Escenarios de Carga

| **Escenario** | **Perfil** | **Duración** | **Entorno** | **Objetivo** |
| --- | --- | --- | --- | --- |
| Smoke | 5 VUs | 1 min | QA (cada ciclo) | Validar despliegue |
| Carga reducida | ≈ 50 RPS de creación y lectura de pedidos contra el NLB | 15 min | PROD | Errores < 0,1%; HPA 1 → 3 réplicas; nodos 3 → 4 |
| Load (pico almuerzo) | Rampa a 500 RPS de creación de pedidos + lectura | 30 min | Local | p95 < 400 ms, errores < 0,1% |
| Stress | Rampa hasta 2× pico | 20 min | Local | Identificar el punto de quiebre |
| Spike | 0 → 1.500 RPS en 30 s | 10 min | Local | Sin errores 5xx sostenidos |
| Soak tracking | Conexiones MQTT publicando cada 5 s + WebSockets | 4 h | Local | p95 e2e < 300 ms; sin fugas de memoria |
| Dispatch | 200 eventos/s en order-ready-topic | 30 min | Local | p99 asignación < 1 s |

Los escenarios de 500 RPS, stress, spike, soak y dispatch completos solo se ejecutan en Local: la capacidad de 3–4 nodos t3.medium y el presupuesto de USD 20 no permiten sostenerlos en AWS Academy. En PROD, HU-01 y HU-02 se miden con el flujo de la demostración y la carga reducida.

### 12.4.3 Script k6 de Referencia (pico de almuerzo)

El mismo script se usa en Local (500 RPS) y en PROD; en PROD se ejecuta con TARGET\_RPS=50 contra el DNS del NLB y conserva los mismos umbrales.

```javascript
// infra/k6/order-lunch-peak.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const TARGET_RPS = Number(__ENV.TARGET_RPS || 500);

export const options = {
  scenarios: {
    lunch_peak: {
      executor: 'ramping-arrival-rate',
      startRate: Math.max(1, Math.round(TARGET_RPS / 10)),
      timeUnit: '1s',
      preAllocatedVUs: Math.max(10, Math.round(TARGET_RPS * 0.4)),
      maxVUs: Math.max(50, TARGET_RPS * 3),
      stages: [
        { target: Math.round(TARGET_RPS * 0.4), duration: '5m' },
        { target: TARGET_RPS, duration: '10m' },
        { target: TARGET_RPS, duration: '10m' },
        { target: 0, duration: '5m' },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    'http_req_duration{endpoint:create_order}': ['p(95)<400', 'p(99)<800'],
    'http_req_duration{endpoint:get_order}': ['p(95)<150'],
  },
};

const BASE_URL = __ENV.BASE_URL;
const TOKEN = __ENV.CUSTOMER_TOKEN;
const TENANT_ID = __ENV.TENANT_ID;

export default function () {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${TOKEN}`,
    'Idempotency-Key': uuidv4(),
  };
  const payload = JSON.stringify({
    tenantId: TENANT_ID,
    lines: [{ sku: 'SKU-ALMUERZO-01', quantity: 1 }],
    deliveryAddress: { lat: -0.1807, lon: -78.4678, reference: 'Prueba de carga' },
    paymentMethod: 'CARD_TOKEN_TEST',
  });

  const res = http.post(`${BASE_URL}/v1/orders`, payload, { headers, tags: { endpoint: 'create_order' } });
  check(res, { 'order created 201': (r) => r.status === 201 });

  if (res.status === 201) {
    const id = res.json('orderId');
    const get = http.get(`${BASE_URL}/v1/orders/${id}`, { headers, tags: { endpoint: 'get_order' } });
    check(get, { 'order readable 200': (r) => r.status === 200 });
  }
  sleep(1);
}
```

### 12.4.4 Criterios de Verificación QA vs. PROD

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): la fila SRI. Son 13 servicios, no 16, y los 13 esquemas pasan a 11 en BM-64.

Ambos entornos son efímeros (apply → validar → grabar evidencia → destroy), comparten la misma cuenta del Learner Lab y nunca están encendidos a la vez.

| **Dimensión** | **QA** | **PROD** |
| --- | --- | --- |
| Propósito | Integración y validación de cada hito | Ensayos generales y presentación final |
| Rama Git que se despliega | qa (recibe PRs de feat/\*, infra/\*, …) | main (recibe PRs desde qa, con aprobación) |
| Comando | scripts/academy/up.sh --profile integration | scripts/academy/up.sh --profile full |
| Nodos EKS (Managed Node Group, LabRole) | 2 × t3.medium | 3 × t3.medium (min 2 / max 4) |
| Red | 1 VPC, 2 AZ, nodos en subredes públicas, sin NAT | 1 VPC, 2 AZ, nodos en subredes privadas, 1 NAT Gateway |
| Exposición | Sin balanceador; acceso por kubectl port-forward | NLB público delante de Kong (ELB + autoescalado) |
| Servicios desplegados | Subconjunto del hito + sus dependencias | Los 16 microservicios + plataforma completa |
| Autoescalado | HPA configurado (sin demostración de carga) | HPA bajo k6 + escalado del node group 3→4 |
| Datos | 1 RDS db.t4g.micro (13 esquemas), DynamoDB, Redis in-cluster; datos sintéticos | Igual que QA, con datos semilla de demostración |
| SRI | Ambiente de pruebas del proveedor (tipo ambiente = 1) | Ambiente de pruebas del proveedor (tipo ambiente = 1) |
| Pruebas de carga | k6 smoke | k6 carga reducida (≈ 50 RPS) |
| Observabilidad | Prometheus (retención 6 h) + Grafana | Prometheus + Grafana + Sentry + Site24x7 contra el NLB |
| Costo estimado | ≈ USD 0.22/h | ≈ USD 0.34/h |

## 12.5 Definición de Hecho (Definition of Done) por Microservicio

Un microservicio o módulo se considera terminado cuando (criterios idénticos a la Sección 6 de docs/PROGRESS.md):

1. Respeta la estructura hexagonal domain / ports / adapters, verificada por reglas de arquitectura (ArchUnit, go-arch-lint, import-linter, @nx/enforce-module-boundaries).
2. Incluye pruebas unitarias iniciales (\*Test.java, \*\_test.go, \*.spec.ts, test\_\*.py) y pruebas de integración de sus adaptadores.
3. nx affected:test y nx affected:build pasan de forma hermética en CI.
4. Expone OpenAPI/GraphQL/proto documentado y un README con instrucciones de ejecución local.
5. Publica métricas, trazas y logs estructurados, y tiene dashboard en Grafana.
6. Tiene Dockerfile multi-stage, imagen en ECR y Helm values en infra/helm/values/academy/, desplegados con éxito en QA.
7. Su esquema está creado por infra/sql/bm-schemas.sql (o su tabla por Terraform) y cubierto por el plan de respaldo.
8. docs/PROGRESS.md se actualiza marcando el [REQ-XX] correspondiente, los commits siguen Conventional Commits y la entrada referencia al menos un ID de evidencia registrado en docs/evidence/EVIDENCE.md.

## 12.6 Registro de Decisiones de Arquitectura (ADR)

Cada ADR registra la decisión tal como se implementa en AWS Academy Learner Lab; las opciones descartadas figuran en su sección "Alternativas consideradas". Índice y plantilla: docs/adr/README.md.

| **ADR** | **Decisión** | **Estado** | **REQ** |
| --- | --- | --- | --- |
| [ADR-001](adr/ADR-001-monorepo-nx-poliglota.md) | Monorepo Nx políglota | Aceptada | REQ-01, REQ-07 |
| [ADR-002](adr/ADR-002-arquitectura-hexagonal.md) | Arquitectura hexagonal obligatoria en todos los servicios | Aceptada | REQ-10, REQ-16 |
| [ADR-003](adr/ADR-003-cqrs-outbox-order-read.md) | CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema order\_read | Aceptada | REQ-16, REQ-11 |
| [ADR-004](adr/ADR-004-go-fleet-dispatch-tracking.md) | Go para Fleet Dispatch y Tracking | Aceptada | REQ-02, REQ-15 |
| [ADR-005](adr/ADR-005-kafka-strimzi-rabbitmq-operator.md) | Kafka (Strimzi) para eventos de dominio y RabbitMQ (Cluster Operator) para colas de trabajo | Aceptada | REQ-15, REQ-16 |
| [ADR-006](adr/ADR-006-mqtt-mosquitto-websockets.md) | MQTT (Mosquitto) para repartidores y WebSockets para clientes | Aceptada | REQ-15 |
| [ADR-007](adr/ADR-007-managed-node-group-hpa.md) | Managed Node Group con HPA | Aceptada | REQ-22, REQ-18 |
| [ADR-008](adr/ADR-008-vpc-2az-nat-gateway.md) | 1 VPC en 2 AZ con 1 NAT Gateway | Aceptada | REQ-13, REQ-18 |
| [ADR-009](adr/ADR-009-acl-proveedor-sri.md) | Capa anticorrupción hacia un proveedor SRI autorizado en lugar de integración SOAP directa | Reemplazada por [ADR-016](adr/ADR-016-recorte-13-servicios.md) | REQ-06 |
| [ADR-010](adr/ADR-010-kong-api-gateway-nlb.md) | Kong como API Gateway en EKS detrás de 1 NLB | Aceptada | REQ-05, REQ-14 |
| [ADR-011](adr/ADR-011-n8n-orquestacion.md) | n8n para orquestación de flujos de negocio | Aceptada | REQ-20 |
| [ADR-012](adr/ADR-012-puerto-ia-desacoplado.md) | Puerto de IA desacoplado del proveedor de modelos | Aceptada | REQ-25 |
| [ADR-013](adr/ADR-013-perfil-aws-academy.md) | Ejecución en AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero | Aceptada | REQ-05, REQ-11, REQ-12, REQ-18, REQ-22 |

# 13. Plataforma de ejecución en AWS Academy Learner Lab

## 13.1 Propósito y Principio Rector

QA y PROD se despliegan exclusivamente en **AWS Academy Learner Lab** (acceso por Canvas), bajo sus restricciones de IAM y un crédito de USD 50 por laboratorio (hay 10 laboratorios disponibles con el mismo saldo); no existe otro entorno en la nube. El desarrollo diario se hace en Local con Docker Compose. Este capítulo define cómo se construye, valida, evidencia y presenta la plataforma dentro del laboratorio; los artefactos ejecutables están en el Anexo C.

| **Entorno** | **Rama** | **Comando** | **Infraestructura** | **Uso** |
| --- | --- | --- | --- | --- |
| Local | Cualquier rama de trabajo | docker compose (deploy/compose/) | Equipo del desarrollador | Desarrollo diario, pruebas de carga completas, restauración del sitio on-premise simulado |
| **QA** | qa | scripts/academy/up.sh --profile integration | 2 × t3.medium, nodos en subredes públicas, sin NAT ni NLB (kubectl port-forward) | Integración y validación de cada hito con el subconjunto de servicios del hito |
| **PROD** | main | scripts/academy/up.sh --profile full | 3–4 × t3.medium, subredes privadas, 1 NAT Gateway, NLB público delante de Kong | Ensayos generales y presentación final con los 13 servicios |

Ambos entornos en la nube son **efímeros** (apply → validar → grabar evidencia → destroy), comparten la misma cuenta y nunca están encendidos a la vez.

**Principio rector — "mismo código, configuración por entorno":** Local, QA y PROD ejecutan los mismos 13 servicios, contratos (.proto, Avro, OpenAPI, GraphQL), estructura hexagonal e imágenes Docker. Solo cambian:

1. Los **adaptadores de infraestructura** seleccionados por configuración (perfil Spring academy, variables de entorno en Go/Node/Python).
2. Los **valores de Helm** (infra/helm/values/academy/) y el subconjunto de servicios que despliega up.sh.
3. Las **variables de Terraform** (infra/terraform/envs/academy-\*), por ejemplo nodes\_in\_public\_subnets y el número de nodos.

La arquitectura hexagonal (Capítulo 5) es lo que permite esta sustitución sin tocar el dominio: por ejemplo, el puerto OrderReadModelPort se implementa con PostgresOrderReadModelAdapter sobre el esquema order\_read.

## 13.2 Restricciones del Entorno AWS Academy Learner Lab

| **Restricción** | **Detalle** | **Consecuencia arquitectónica** |
| --- | --- | --- |
| Regiones | El acceso a servicios está limitado a us-east-1 y us-west-2 | Todo se despliega en us-east-1 |
| IAM | No se pueden crear roles, usuarios, políticas ni proveedores OIDC; existen LabRole y el perfil de instancia LabInstanceProfile preconfigurados | Clúster y nodos usan LabRole; no hay IRSA ni Pod Identity |
| vockey | Es el **par de claves EC2** del laboratorio, no un rol IAM | Solo se usa si se requiere SSH a un nodo; el acceso preferente es SSM Session Manager |
| Tipos de instancia | La documentación del laboratorio limita los tipos de instancia (familias pequeñas, hasta tamaño medium) | Nodos t3.medium (x86\_64) o t4g.medium (ARM Graviton) |
| Credenciales | Temporales; se renuevan en cada sesión del laboratorio (≈ 4 h) | Los scripts verifican aws sts get-caller-identity antes de cada operación |
| Fin de sesión | Las instancias EC2 en ejecución pueden detenerse, pero el plano de control EKS, el NAT Gateway, el balanceador y RDS **pueden seguir facturando** | Política obligatoria: **nunca dejar el clúster encendido al cerrar la sesión**; terraform destroy al final de cada ciclo |
| EKS Auto Mode / Karpenter | Requieren crear roles, iam:PassRole sobre roles específicos, colas SQS de interrupción y permisos IRSA | Se usa un **Managed Node Group** tradicional (ADR-007) |
| Presupuesto | Crédito de USD 50 por laboratorio; al agotarse, el laboratorio se deshabilita y los recursos pueden eliminarse. Hay 10 laboratorios disponibles con el mismo saldo, cada uno en una cuenta AWS distinta | Tope interno de USD 20 por laboratorio con medidor de sesión (Anexo C). Al cambiar de laboratorio se vuelve a ejecutar bootstrap.sh (pila persistente nueva) y se vuelven a publicar las imágenes en ECR |

Las restricciones del Learner Lab cambian con el tiempo. Antes de cada hito se revisa el README del laboratorio vigente en Canvas y se registra cualquier diferencia en docs/PROGRESS.md.

## 13.3 Adaptación de IAM y Permisos (LabRole)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): billing-sri-acl como pod con acceso a AWS.

| **Componente** | **Implementación en AWS Academy** | **Detalle** |
| --- | --- | --- |
| Rol del clúster EKS | LabRole | data "aws\_iam\_role" "lab" { name = "LabRole" } → role\_arn del clúster |
| Rol de nodos | LabRole en el Managed Node Group | node\_role\_arn = data.aws\_iam\_role.lab.arn |
| Autoescalado de nodos | Managed Node Group: 2 nodos en QA; min 2 / desired 3 / max 4 en PROD | Ajuste manual o por script; Cluster Autoscaler opcional solo si LabRole concede permisos de Auto Scaling |
| Permisos de pods hacia AWS | **Herencia del perfil de instancia del nodo** (LabRole) mediante IMDSv2 | Launch template con http\_tokens = required y http\_put\_response\_hop\_limit = 2 para que los pods obtengan credenciales del nodo con el SDK estándar |
| Proveedor OIDC del clúster | **No se crea** | enable\_irsa desactivado; ningún ServiceAccount lleva anotación eks.amazonaws.com/role-arn |
| Driver EBS CSI | Add-on sin rol de cuenta de servicio (usa el rol del nodo) | aws\_eks\_addon "aws-ebs-csi-driver" sin service\_account\_role\_arn |
| Exposición del gateway | Controlador de servicios integrado de Kubernetes, Service type: LoadBalancer con anotación NLB (solo PROD) | Un único NLB para Kong |
| Secretos | **Kubernetes Secrets** generados por el script de despliegue a partir de las salidas de Terraform | Ningún secreto se versiona; .env.academy está en .gitignore |
| Acceso administrativo | Identidad de la sesión del laboratorio como administradora del clúster (access entry del creador) | bootstrap\_cluster\_creator\_admin\_permissions = true |

**Controles compensatorios.** Como todos los pods heredan los permisos de LabRole, se aplican tres medidas para no diluir el principio de mínimo privilegio: (1) con la aplicación de políticas de red del VPC CNI habilitada (enableNetworkPolicy), una NetworkPolicy de salida bloquea 169.254.169.254/32 para todos los pods del espacio de nombres bm-apps excepto los etiquetados aws-access: "true" (tracking-service, billing-sri-acl, ai-vision-service y el CronJob de respaldo); (2) los adaptadores AWS solo existen en esos componentes; (3) QA y PROD no manejan datos personales reales. Esta concesión se documenta como **ADR-013**; IRSA, EKS Pod Identity y Secrets Manager son alternativas descartadas por las restricciones de IAM del laboratorio.

## 13.4 Cómputo: Managed Node Group

| **Parámetro** | **Valor (QA / PROD)** | **Justificación** |
| --- | --- | --- |
| Tipo de instancia | t3.medium (2 vCPU, 4 GiB) por defecto; t4g.medium si el laboratorio lo permite | Dentro del límite de tamaño del laboratorio; t4g es ≈ 20% más barata y las imágenes ya son multi-arquitectura |
| Capacidad | ON\_DEMAND | Spot no aporta en sesiones cortas y añade interrupciones durante la grabación |
| Escalado | QA: 2 nodos. PROD: min 2 / desired 3 / max 4 | 3 nodos sostienen PROD completo; el cuarto se usa en la demostración de elasticidad |
| Disco | gp3 30 GiB por nodo | Suficiente para imágenes y PVC pequeños |
| Densidad de pods | VPC CNI con *prefix delegation* (ENABLE\_PREFIX\_DELEGATION=true, maxPods=110) | Sin ella, una t3.medium admite solo 17 pods; el límite real pasa a ser la memoria |
| Subred de nodos | PROD: privada con NAT (opción A). QA: pública con IP pública (opción B) | Ver 13.6 |

**Presupuesto de memoria de PROD (3 × 4 GiB = 12 GiB; ≈ 10,5 GiB asignables):**

| **Bloque** | **Componentes** | **Requests de memoria** |
| --- | --- | --- |
| Sistema EKS | CoreDNS, kube-proxy, VPC CNI, EBS CSI, metrics-server | ≈ 0,9 GiB |
| Mensajería | Kafka (Strimzi, 1 broker KRaft, heap 512 MiB) + operador + Apicurio Registry (esquemas en Kafka) | ≈ 1,6 GiB |
| Datos in-cluster | Redis standalone, RabbitMQ (1 réplica), Mosquitto | ≈ 0,7 GiB |
| Borde y automatización | Kong DB-less, n8n, Strapi | ≈ 1,1 GiB |
| Observabilidad | Prometheus (retención 6 h), Grafana, kube-state-metrics, node-exporter | ≈ 1,0 GiB |
| Microservicios Java (5) | JVM con -XX:MaxRAMPercentage=75, límite 512 MiB | ≈ 2,5 GiB |
| Microservicios Go (2), Node (3), Python (3) | Límites de 64–256 MiB | ≈ 1,4 GiB |
| **Total** |  | **≈ 9,2 GiB** (margen ≈ 12%) |

En QA no se despliega todo: solo el subconjunto del hito más sus dependencias (por ejemplo, para HU-01 bastan Order Command, Fleet Engine, Kafka, Redis y Mosquitto), con 2 nodos.

## 13.5 Optimización de Costos: Servicios In-Cluster

| **Necesidad** | **Implementación en AWS Academy** | **Forma de instalación** | **Configuración clave** | **Alternativa descartada** |
| --- | --- | --- | --- | --- |
| Eventos de dominio | **Apache Kafka con Strimzi** | Chart oficial oci://quay.io/strimzi-helm/strimzi-kafka-operator + CR Kafka y KafkaNodePool | 1 nodo KRaft con rol controller+broker, replication.factor=1, PVC gp3 5 GiB | Amazon MSK (no disponible en el laboratorio; ADR-005) |
| Registro de esquemas | **Apicurio Registry**, con los esquemas en Kafka | Manifiesto infra/k8s/academy/apicurio.yaml | API compatible con Confluent (/apis/ccompat/v7) | AWS Glue / Confluent Schema Registry |
| Caché, Geo y Pub/Sub | **Redis standalone** | Chart Helm interno infra/helm/redis-standalone con imagen oficial redis:7.4-alpine | 1 réplica, maxmemory 256mb, allkeys-lru, sin persistencia | Amazon ElastiCache |
| Colas de trabajo | **RabbitMQ** | RabbitMQ Cluster Operator oficial + CR RabbitmqCluster | 1 réplica, 512 MiB | Amazon MQ (ADR-005) |
| Bases relacionales | **1 instancia RDS PostgreSQL 16 db.t4g.micro Single-AZ** | Terraform | 20 GiB gp3, **13 esquemas lógicos** con un rol por servicio, respaldos automáticos 1 día | Instancias dedicadas por servicio y RDS Multi-AZ |
| Lectura CQRS | Esquema order\_read en la misma RDS + Redis | Adaptador PostgresOrderReadModelAdapter (perfil Spring academy) | Índices GIN para búsqueda por texto | Amazon OpenSearch / Elasticsearch (ADR-003) |
| Broker MQTT | **Eclipse Mosquitto 2** | Manifiesto infra/k8s/academy/mosquitto.yaml (≈ 10 MiB de memoria) | MQTT 5, suscripciones compartidas $share/..., autenticación por contraseña | EMQX (ADR-006) |
| Borde | Kong (JWT + rate limiting) detrás de 1 NLB en PROD; acceso a datos por kubectl port-forward | Helm kong/kong DB-less | Plugins jwt, rate-limiting (política local) | Cloudflare WAF obligatorio y bastion EC2 (Cloudflare queda opcional; ADR-010) |
| Secretos | Kubernetes Secrets | Script de despliegue | Generados desde salidas de Terraform | AWS Secrets Manager (ADR-013) |
| Respaldos | Respaldos automáticos de RDS (1 día) + CronJob pg\_dump a S3 | Terraform + CronJob | Diario y bajo demanda antes de cada destroy | AWS Backup |
| Historial de tracking | DynamoDB on-demand bm-tracking-history | Terraform (pila persistente) | Facturación por solicitud; costo despreciable al volumen de pruebas | — |

**Advertencia sobre Bitnami.** Desde el 28 de agosto de 2025 la mayoría de imágenes versionadas de docker.io/bitnami pasaron al repositorio docker.io/bitnamilegacy, que ya no recibe actualizaciones ni parches de seguridad. Por ello la plataforma **no utiliza charts de Bitnami**: emplea operadores y charts oficiales de cada proyecto (Strimzi, RabbitMQ Cluster Operator, Kong, prometheus-community) e imágenes oficiales (redis, eclipse-mosquitto, n8nio/n8n).

### 13.5.1 Distribución de los 13 Esquemas Lógicos en la RDS Única

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los servicios de los esquemas billing y merchant. Los 13 esquemas existen hasta BM-64; después quedan 11.

| **#** | **Esquema** | **Servicio propietario** | **Rol de base de datos** |
| --- | --- | --- | --- |
| 1 | auth\_tenant | auth-tenant-service | svc\_auth |
| 2 | order\_write | order-command-service | svc\_order\_cmd |
| 3 | order\_read | order-query-service | svc\_order\_qry |
| 4 | payment | payment-service | svc\_payment |
| 5 | inventory | inventory-service | svc\_inventory |
| 6 | catalog | catalog-service (Strapi) | svc\_catalog |
| 7 | fleet | fleet-dispatch-engine (PostGIS) | svc\_fleet |
| 8 | billing | billing-sri-acl | svc\_billing |
| 9 | notification | notification-service | svc\_notification |
| 10 | reporting | reporting-service | svc\_reporting |
| 11 | ai\_audit | ai-vision-service | svc\_ai |
| 12 | merchant | merchant-ops-service | svc\_merchant |
| 13 | n8n | n8n-orchestrator | svc\_n8n |

Cada rol recibe USAGE y CREATE únicamente sobre su esquema, su search\_path queda fijado a ese esquema y se revoca CREATE sobre public. Ningún rol puede leer el esquema de otro servicio, de modo que el principio *Database per Service* (REQ-11) se conserva como frontera lógica aunque físicamente exista una sola instancia. Con DynamoDB (bm-tracking-history) y Redis, la plataforma mantiene 14 almacenes de datos más caché.

## 13.6 Reducción de Red: 1 VPC, Costo Fijo < USD 0,15/hora

EKS exige subredes en al menos **dos zonas de disponibilidad**, por lo que el mínimo viable es una VPC con 2 AZ (ADR-008).

Figura 11 — Red de QA y PROD: 1 VPC en 2 AZ con subredes públicas y privadas, NAT Gateway y NLB solo en PROD.

*Diagrama pendiente de regenerar.*

| **Opción** | **Entorno** | **Topología** | **Costo fijo de plataforma y red** |
| --- | --- | --- | --- |
| **A** | PROD (--profile full) | Nodos en subredes privadas, **1 NAT Gateway** en una sola AZ, NLB público delante de Kong | Plano de control EKS USD 0,10/h + NAT USD 0,045/h = **USD 0,145/h** |
| **B** | QA (--profile integration) | Nodos en subredes públicas con IP pública, sin NAT ni NLB; RDS sigue en subred privada | EKS USD 0,10/h + ≈ USD 0,015/h por IPv4 públicas = **≈ USD 0,115/h** |

Se eliminan los VPC Interface Endpoints (USD 0,01/h cada uno por AZ) y se conservan solo los Gateway Endpoints de S3 y DynamoDB, que no tienen costo. La opción se selecciona con la variable Terraform nodes\_in\_public\_subnets, que up.sh fija según el entorno.

## 13.7 Modelo de Costos y Presupuesto

**Tarifas de referencia on-demand en us-east-1 utilizadas para la estimación** (deben confirmarse en la calculadora de precios de AWS antes del primer despliegue):

| **Recurso** | **Tarifa** | **Cantidad en PROD** | **USD/h** |
| --- | --- | --- | --- |
| Plano de control EKS (soporte estándar) | 0,10 /h | 1 | 0,100 |
| NAT Gateway (opción A) | 0,045 /h + 0,045 /GB | 1 | 0,045 |
| Nodos t3.medium | 0,0416 /h | 3 | 0,125 |
| RDS db.t4g.micro Single-AZ + 20 GiB gp3 | 0,016 /h + almacenamiento | 1 | 0,019 |
| Network Load Balancer | 0,0225 /h + LCU | 1 | 0,023 |
| Direcciones IPv4 públicas | 0,005 /h | 3 | 0,015 |
| Volúmenes EBS gp3 (nodos y PVC) | 0,08 /GB-mes | ≈ 105 GB | 0,012 |
| **PROD (--profile full: opción A, 3 nodos, NAT, NLB)** |  |  | **≈ 0,34** |
| **QA (--profile integration: opción B, 2 nodos, sin NAT ni NLB)** |  |  | **≈ 0,22** |

**Advertencia de versión de Kubernetes:** una versión de EKS fuera del soporte estándar factura **USD 0,60/h** de plano de control (soporte extendido). La variable kubernetes\_version debe apuntar a una versión vigente en soporte estándar, verificada con aws eks describe-cluster-versions antes de cada hito.

**Plan de consumo del presupuesto (tope interno USD 20):**

| **Actividad** | **Sesiones** | **Horas por sesión (incluye ≈ 25 min de apply + destroy)** | **USD/h** | **Subtotal USD** |
| --- | --- | --- | --- | --- |
| Ciclos QA por hito (H1–H5) | 8 | 2,5 | 0,22 | 4,40 |
| Ensayos generales en PROD | 2 | 3,0 | 0,34 | 2,04 |
| Día de presentación final (PROD) | 1 | 8,0 | 0,34 | 2,72 |
| Pila persistente (ECR, S3, DynamoDB, estado Terraform) durante ≈ 2 meses | — | — | — | 1,50 |
| Transferencia de datos, NAT por GB, Lambda, Athena | — | — | — | 1,50 |
| Reserva para imprevistos (destroy fallido, reintentos) | — | — | — | 3,00 |
| **Total proyectado** |  |  |  | **≈ 15,16** |

El total proyectado (≈ USD 15) queda por debajo del tope de USD 20 y equivale a ≈ 30% del crédito de USD 50 de un laboratorio. El script scripts/academy/cost-meter.sh (Anexo C) acumula horas por sesión y detiene el flujo si el gasto estimado supera USD 18.

## 13.8 Estrategia de Desarrollo Incremental

Figura 12 — Bucles de desarrollo: Local diario, ciclos QA por hito y PROD para ensayos y presentación final.

*Diagrama pendiente de regenerar.*

### 13.8.1 Bucle 1 — Local: Desarrollo Diario con Docker Compose

* Entorno completo desacoplado de AWS en deploy/compose/docker-compose.yml (Anexo C.7), organizado por perfiles: infra (PostgreSQL+PostGIS, Redis, Kafka KRaft, Apicurio Registry, RabbitMQ, Mosquitto, DynamoDB Local, Mailpit), apps (los microservicios construidos desde el monorepo), edge (Kong, n8n), observability (Prometheus, Grafana, Kafka UI).
* Los mismos scripts SQL de esquemas (Anexo C.4) se usan localmente y en RDS, garantizando paridad.
* Requisito de hardware de referencia: 16 GiB de RAM para levantar todos los perfiles; con 8 GiB se levantan infra y los servicios del hito en curso.
* Cada entregable termina con un **video demostrativo local** (ver 13.9) y la actualización de docs/PROGRESS.md.

### 13.8.2 Bucle 2 — QA: Ciclo Efímero por Hito

Se ejecuta cuando un hito necesita demostrar algo que no existe localmente: EKS, RDS, autoescalado de pods, DynamoDB real, ECR o Terraform.

1. **Precondición:** rama qa con el hito integrado, imágenes del commit en ECR (pila persistente) y sesión del Learner Lab iniciada con credenciales copiadas a ~/.aws/credentials.
2. **up.sh --profile integration:** terraform apply de academy-ephemeral (≈ 15 min), update-kubeconfig, instalación de la plataforma in-cluster, creación de esquemas y despliegue de los servicios del hito.
3. **Validación de integración:** pruebas de humo k6, verificación de tópicos, consultas al gateway por port-forward y paneles de Grafana.
4. **Grabación de evidencia** del hito.
5. **down.sh:** respaldo pg\_dump a S3, terraform destroy y verificación de recursos huérfanos (volúmenes EBS, ENI).
6. Registro en docs/evidence/EVIDENCE.md del costo estimado y la duración del ciclo.

### 13.8.3 Bucle 3 — PROD: Ensayos Generales y Presentación Final

PROD se levanta desde main con up.sh --profile full únicamente para los dos ensayos generales y el día de la presentación final (ver 13.10). El ciclo es el mismo del bucle 2, con red privada, NAT, NLB, los 13 servicios y la demostración de carga y elasticidad; down.sh elimina además el Service LoadBalancer y verifica que no queden NLB ni NAT.

### 13.8.4 Matriz de Hitos por Entorno

| **Hito** | **Local (Compose)** | **QA (efímero)** | **PROD** | **Evidencia en video** |
| --- | --- | --- | --- | --- |
| H0 — Fundación | Monorepo, nx graph, nx affected, commitlint | — (no requiere nube) | — | EV-H0-01 Monorepo y CI |
| H1 — Plataforma AWS | — | terraform apply completo, EKS + nodos LabRole, RDS, VPC; terraform destroy | — | EV-H1-01 IaC efímera de punta a punta |
| H2 — Núcleo transaccional | Checkout, CQRS, outbox, JWT en Kong | Servicios en EKS con esquemas en RDS; Kong por port-forward | — | EV-H2-01 Pedido de punta a punta |
| H3 — Logística en tiempo real | HU-01 y HU-02 con Mosquitto y Redis | HU-01 medida con métricas Prometheus en EKS; DynamoDB real | — | EV-H3-01 Asignación concurrente; EV-H3-02 Tracking < 300 ms |
| H4 — Catálogo, pagos, automatización e IA | Compra completa con catálogo, stock y pago simulado; n8n HU-03 | Compra completa en EKS; n8n en EKS con WhatsApp sandbox | Un solo ciclo, al terminar el Sprint 5 | EV-H4-01 Compra completa; EV-H4-02 Reporte diario e IA |
| H5 — Operación y pruebas | k6 completo (500 RPS, soak, dispatch), Grafana | HPA configurado, CronJob de respaldo | HPA escalando bajo k6 ≈ 50 RPS, kill de pods con PDB, backup y restauración, clientes contra el NLB | EV-H5-01 Elasticidad y resiliencia; EV-H5-02 Backup y restauración; EV-H5-03 Clientes por rol |

## 13.9 Estrategia de Evidencia por Video

| **Elemento** | **Estándar** |
| --- | --- |
| Nomenclatura | EV-<hito>-<nn>\_<req-principal>\_<slug>\_<AAAA-MM-DD>.mp4, por ejemplo EV-H3-01\_REQ-15\_asignacion-concurrente\_2026-12-03.mp4 |
| Duración | 3–6 minutos por video; un objetivo por video |
| Guion obligatorio | (1) objetivo y requerimientos [REQ-XX] cubiertos; (2) estado inicial (docker compose ps o kubectl get nodes,pods -A); (3) ejecución del flujo; (4) evidencia medible (métrica, log, tabla, respuesta HTTP); (5) cierre: en QA o PROD, mostrar terraform destroy terminado y la verificación de cero recursos |
| Herramientas | OBS Studio (1080p, 30 fps), terminal con fuente ≥ 16 pt, Grafana en modo kiosco |
| Almacenamiento | Fuera del repositorio (YouTube no listado o Google Drive institucional); en el repositorio solo el índice |
| Índice | docs/evidence/EVIDENCE.md: ID, fecha, hito, REQ, entorno (Local / QA / PROD), enlace, commit SHA, duración y costo estimado del ciclo, saldo del laboratorio |
| Vínculo con avance | Cada entrada de PROGRESS.md que marca un [REQ-XX] como completado referencia al menos un ID de evidencia |

## 13.10 Día de la Presentación Final

| **Tiempo relativo** | **Acción** | **Responsable** |
| --- | --- | --- |
| T − 2 días | Ensayo general completo #2 en PROD; destroy al terminar | DevOps Lead |
| T − 1 día | Verificar versión de EKS en soporte estándar, saldo del laboratorio y que las imágenes release-final estén en ECR | DevOps Lead |
| T − 120 min | Iniciar sesión del Learner Lab, renovar credenciales, levantar PROD con scripts/academy/up.sh --profile full | DevOps Lead |
| T − 90 min | Plataforma in-cluster lista; carga de datos semilla (tenants, catálogo, repartidores simulados) | Backend Lead |
| T − 45 min | k6 smoke y precalentamiento (JIT de la JVM, caché de catálogo); paneles de Grafana abiertos | QA Lead |
| T − 15 min | Activar monitor HTTP de Site24x7 contra el DNS del NLB; dejar listos los videos de respaldo | QA Lead |
| T | Demostración en vivo: HU-01, HU-02, HU-03, compra completa, escalado HPA bajo k6 | Equipo |
| T + 30 min | scripts/academy/down.sh, verificación de cero recursos y registro del costo final | DevOps Lead |

**Plan de contingencia:** si el laboratorio no está disponible o apply falla dos veces, la demostración continúa con el entorno Docker Compose local y los videos de evidencia de QA y PROD ya grabados por hito. Como la sesión del laboratorio dura ≈ 4 horas, se inicia una sesión nueva justo antes de T − 120 min para que su vencimiento no coincida con la demostración.

## 13.11 Riesgos Específicos de AWS Academy

| **Riesgo** | **Probabilidad** | **Impacto** | **Mitigación** |
| --- | --- | --- | --- |
| Olvidar destruir el clúster al cerrar la sesión | Media | Alto (EKS + NAT ≈ USD 3,50/día) | down.sh obligatorio, cost-meter.sh, recordatorio en el calendario al finalizar cada sesión |
| terraform destroy bloqueado por NLB o ENI huérfanos | Media | Medio | down.sh elimina primero el Service LoadBalancer y espera su borrado; verificación posterior con AWS CLI |
| Cambio de restricciones del laboratorio | Media | Medio | Revisión del README del laboratorio antes de cada hito; variables Terraform para tipo de instancia y región |
| Memoria insuficiente en t3.medium | Media | Medio | Presupuesto de memoria (13.4), límites estrictos, despliegue parcial por hito en QA |
| Pérdida del estado de Terraform | Baja | Alto | Backend S3 con versionado y bloqueo nativo (use\_lockfile) en la pila persistente |
| Expiración de credenciales a mitad de un apply | Media | Medio | Iniciar operaciones con más de 60 min de sesión restante; apply es idempotente y se puede reanudar |
| Agotamiento del crédito de USD 50 del laboratorio | Baja | Crítico | Tope interno de USD 20 y medidor de sesión; si ocurre, cambio a otro de los 10 laboratorios, nuevo bootstrap.sh y nueva publicación de imágenes en ECR |

## 13.12 Alternativas Descartadas y Fuera de Alcance

| **Capacidad** | **Estado** | **Motivo** | **Compensación en QA y PROD** | **ADR** |
| --- | --- | --- | --- | --- |
| 3 AZ, RDS Multi-AZ y uptime 99,99% | Descartada | 2 AZ es el mínimo de EKS; costo y una sola instancia RDS | Resiliencia a nivel de pod y de nodo (réplicas, PDB, readiness probes) en 2 AZ | ADR-008 |
| Karpenter, EKS Auto Mode y capacidad Spot | Descartada | Requieren crear roles, colas SQS e IRSA; Spot no aporta en sesiones cortas | Managed Node Group 2–4 nodos con escalado por script | ADR-007 |
| KEDA | Descartada | No cabe en el presupuesto de memoria (§13.4) | HPA por CPU con metrics-server | ADR-007 |
| Transit Gateway, VPC Peering multi-cuenta y VPN on-premise | Descartada | Una sola cuenta; Transit Gateway no disponible; sin sitio físico | 1 VPC en 2 AZ; pg\_dump a S3 y descarga local (REQ-19) | ADR-008 |
| Amazon MSK, ElastiCache, Amazon MQ, OpenSearch y EMQX | Descartada | No disponibles en el laboratorio o fuera del presupuesto | Strimzi, Redis, RabbitMQ Cluster Operator, esquema order\_read y Mosquitto; mismos protocolos y contratos | ADR-003, ADR-005, ADR-006 |
| AWS Secrets Manager | Descartada | Se usan Kubernetes Secrets por decisión del proyecto | Secrets generados por up.sh desde las salidas de Terraform | ADR-013 |
| IRSA / EKS Pod Identity (mínimo privilegio por servicio) | Descartada | No se pueden crear roles ni proveedores OIDC | Controles compensatorios de 13.3 | ADR-013 |
| Cloudflare WAF | Opcional | Requiere dominio propio | JWT y rate limiting en Kong; Cloudflare plan gratuito solo con dominio propio | ADR-010 |
| mTLS intra-clúster con malla de servicios (Linkerd) | Fuera de alcance | Los proxies de la malla no caben en el presupuesto de memoria | NetworkPolicies: solo `bm-edge`, `bm-apps` y `bm-observability` alcanzan los pods. Sin token de servicio en gRPC (BM-45) | ADR-004 |
| Alertmanager con guardia 24/7, Loki y Tempo | Fuera de alcance | Entornos efímeros sin operación continua | Dashboards de Grafana, Sentry y Site24x7 durante la demostración | — |

# Anexo A. Glosario

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): BFF, RIDE y XAdES-BES. Los términos quedan para leer el diseño de referencia.

| **Término** | **Definición** |
| --- | --- |
| ACL | Anti-Corruption Layer: capa que traduce un modelo externo al lenguaje del dominio propio |
| Bin-packing | Consolidación de pods en el menor número de nodos posible |
| BFF | Backend-for-Frontend: API especializada por canal de cliente |
| CQRS | Separación de responsabilidades de comando y consulta |
| ETA | Tiempo estimado de llegada |
| JIT | Just-in-Time: aprovisionamiento en el momento de la necesidad |
| KEDA | Kubernetes Event-Driven Autoscaling; alternativa descartada en favor de HPA (ADR-007) |
| PITR | Point-in-Time Recovery |
| RIDE | Representación Impresa del Documento Electrónico (SRI) |
| RPO / RTO | Objetivo de punto de recuperación / tiempo de recuperación |
| XAdES-BES | Estándar de firma electrónica avanzada XML exigido por el SRI |
| IMDSv2 | Servicio de metadatos de instancia EC2 con tokens de sesión; vía por la que los pods heredan credenciales del nodo (LabRole) en QA y PROD |
| KRaft | Modo de Kafka sin ZooKeeper, con quórum de controladores propio |
| LabRole | Rol IAM preexistente de AWS Academy Learner Lab, único rol utilizable por clúster, nodos y servicios en QA y PROD |
| Learner Lab | Entorno sandbox de AWS Academy con presupuesto y sesiones temporizadas, accesible desde Canvas |

# Anexo B. Tablero de Avance (docs/PROGRESS.md)

La plantilla inicial de este anexo quedó reemplazada por docs/PROGRESS.md, que es el tablero vigente del proyecto: metadata, entornos QA y PROD (Sección 2), matriz de requerimientos con checkpoints QA y PROD (Sección 3), registro de consumo del laboratorio (Sección 4), matriz de ADRs (Sección 5) y Definición de Hecho (Sección 6). Este documento no duplica su contenido.

# Anexo C. Artefactos de despliegue en AWS Academy

Este anexo contiene los artefactos ejecutables de la plataforma descrita en el Capítulo 13. Con ellos se levantan los dos entornos en la nube: **QA**, desde la rama qa con scripts/academy/up.sh --profile integration, y **PROD**, desde la rama main con scripts/academy/up.sh --profile full. Ambos se destruyen con scripts/academy/down.sh al terminar cada ciclo. Todos los archivos se versionan en el monorepo en las rutas indicadas.

## C.1 Estructura de Directorios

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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los repositorios de merchant-ops-service, billing-sri-acl y bff-graphql. Los quita BM-64.

Se aplica una única vez por cuenta del laboratorio con scripts/academy/bootstrap.sh. Su costo en reposo es de centavos al mes (almacenamiento de imágenes y objetos).

**Restricción del laboratorio (BM-17, 2026-12-01):** la política de control de servicios (SCP) del Learner Lab deniega s3:GetBucketObjectLockConfiguration. El recurso aws\_s3\_bucket y el data source data "aws\_s3\_bucket" leen esa configuración en cada lectura y fallan con AccessDenied. Por eso el bucket de artefactos bm-academy-artifacts-<cuenta> lo crea bootstrap.sh con la AWS CLI (igual que el bucket de estado, de forma idempotente). Terraform gestiona solo su versionado, el bloqueo de acceso público y el lifecycle, y construye el nombre con el ID de cuenta (ADR-013, Consecuencias). En el repositorio la pila se divide en versions.tf, variables.tf, main.tf y outputs.tf. El listado siguiente la muestra en un solo archivo.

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

# The bucket is created by bootstrap.sh with the AWS CLI: the lab SCP denies
# s3:GetBucketObjectLockConfiguration, which aws\_s3\_bucket reads on every refresh.
locals {
 artifacts\_bucket = "bm-academy-artifacts-${data.aws\_caller\_identity.current.account\_id}"
}

resource "aws\_s3\_bucket\_versioning" "artifacts" {
 bucket = local.artifacts\_bucket
 versioning\_configuration {
 status = "Enabled"
 }
}

resource "aws\_s3\_bucket\_public\_access\_block" "artifacts" {
 bucket = local.artifacts\_bucket
 block\_public\_acls = true
 block\_public\_policy = true
 ignore\_public\_acls = true
 restrict\_public\_buckets = true
}

resource "aws\_s3\_bucket\_lifecycle\_configuration" "artifacts" {
 bucket = local.artifacts\_bucket
 depends\_on = [aws\_s3\_bucket\_versioning.artifacts]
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
 value = aws\_s3\_bucket\_versioning.artifacts.bucket
}

output "tracking\_table" {
 value = aws\_dynamodb\_table.tracking\_history.name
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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los esquemas billing y merchant y sus roles. Los quita BM-64; hasta entonces siguen siendo 13.

Se ejecuta con psql pasando una contraseña por servicio como variable (-v pw\_auth=...). Es idéntico para Docker Compose y para RDS.

**Comportamiento de RDS (BM-18, 2026-12-01):** en RDS PostgreSQL 16.13, createrole\_self\_grant no crea la membresía del usuario creador sobre el rol nuevo, y CREATE SCHEMA ... AUTHORIZATION falla con "must be able to SET ROLE". Por eso la función concede de forma explícita GRANT <rol> TO current\_user WITH SET TRUE, INHERIT TRUE. En la nube, up.sh ejecuta el script en un Job de Kubernetes (ConfigMap con el SQL y Secret con las contraseñas) en lugar de kubectl run -i.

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

 -- RDS PostgreSQL 16 ignores createrole\_self\_grant: SET is granted explicitly
 EXECUTE format('GRANT %I TO %I WITH SET TRUE, INHERIT TRUE', p\_role, current\_user);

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

**Implementación (BM-20).** Los archivos del repositorio son la referencia vigente; respecto de los fragmentos de esta sección cambian: (1) desde Strimzi 1.0 la única API soportada es kafka.strimzi.io/v1, así que kafka.yaml usa v1 y no lleva las anotaciones strimzi.io/kraft ni strimzi.io/node-pools; (2) deploy-platform.sh fija versiones exactas (metrics-server chart 3.14.0, Strimzi 1.3.1, RabbitMQ Cluster Operator 2.23.3, Kong chart 3.4.1, kube-prometheus-stack 94.4.0) y las imágenes eclipse-mosquitto:2.1.4-alpine, apicurio/apicurio-registry:3.3.6 y amazon/aws-cli:2.43.1; (3) para que la plataforma quepa en QA con 2 microservicios, Kafka pide 768 MiB (límite 1 GiB), el operador de Strimzi 256 MiB y el de RabbitMQ 128 MiB; (4) en QA el proxy de Kong es ClusterIP (sin NLB); (5) el launch template de los nodos fija maxPods 110 con un NodeConfig de nodeadm (C.3).

### C.5.1 Kafka con Strimzi (infra/k8s/academy/kafka.yaml)

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): el tópico billing-events. Lo quita BM-64.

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
description: Standalone Redis with the official image for AWS Academy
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
# Installs the in-cluster platform on AWS Academy. Idempotent.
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

**Implementación (BM-21, BM-23).** Los archivos del repositorio son la referencia vigente (`infra/helm/bm-service` con su `values.schema.json` e `infra/helm/values/academy/order-command-service.yaml`). Respecto de los fragmentos de esta sección cambian:
1. **Probes:** se configuran como `probes.readiness`, `probes.liveness` y `probes.startup`, cada una con `enabled`, `type` (http/tcp), `path` y tiempos. Ya no se usan `readinessPath` ni `livenessPath`. order-command-service usa una probe de startup sobre `/actuator/health/liveness` de ≈ 3 min (5 + 36 × 5 s).
2. **Métricas:** las anotaciones de Prometheus salen de `metrics.enabled` y `metrics.path` (`/actuator/prometheus`).
3. **Variables:** no se define `REDIS_HOST` (order-command-service no usa Redis) ni `DB_SCHEMA` (Flyway e Hibernate fijan `order_write`). `SCHEMA_REGISTRY_URL` apunta a `/apis/ccompat/v7`. El Secret `db-order-command-service` no trae `DB_PORT`, que vale 5432 por defecto.
4. **JVM:** `JAVA_TOOL_OPTIONS` usa `-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:ReservedCodeCacheSize=64m`, porque con el 75 % queda muy poco margen fuera del heap con el límite de 512 MiB.
5. **PDB:** `pdb.enabled=false`, porque con 1 réplica `minAvailable: 1` bloquea el drenado de nodos. Las réplicas y el PDB de PROD se definen en BM-25.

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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): merchant-ops-service, billing-sri-acl, bff-graphql, la ruta /graphql hacia el BFF y billing-events. Los restos los quita BM-64.

**Implementación (BM-23).** Los archivos del repositorio (`deploy/compose/docker-compose.yml` e `init/01-schemas.sh`) son la referencia vigente. El Compose es mínimo y crece con cada servicio:
- **Perfil `infra`:**
  - `postgis/postgis:16-3.5-alpine`: `bm-schemas.sql` crea la extensión `postgis`, que la imagen `postgres:16-alpine` no trae. Su healthcheck espera a que exista el rol `svc_order_cmd`.
  - `apache/kafka:4.3.2` en KRaft con `auto.create.topics.enable=false`, más el servicio de un solo uso `kafka-init`, que crea `order-ready-topic` (6 particiones, retención de 1 día), `order-events` (6) y `billing-events` (3), igual que `infra/k8s/academy/kafka.yaml`.
  - `apicurio/apicurio-registry:3.3.6`, con salud en el puerto de administración 9000.
  - `redis:7.4-alpine`.
  - Healthchecks en todos los servicios.
- **Perfil `apps`:** solo `order-command-service` (`SPRING_PROFILES_ACTIVE=local`, `mem_limit` 512m, puerto de host 8081).
- **DynamoDB Local (BM-47):** `amazon/dynamodb-local:3.3.2`, en memoria y con `-sharedDb`; sin esa opción cada credencial y región ve sus propias tablas. El trabajo `dynamodb-init` (`amazon/aws-cli:2.44.8`) crea `bm-tracking-history` con la clave y el TTL de Terraform, y una prueba de `tracking-service` falla si las dos definiciones difieren. Credenciales ficticias.
- **Pendiente:** RabbitMQ y Mailpit, y los perfiles `edge` y `observability`, se agregan cuando llegue su primer consumidor.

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

**kong/kong.yml** (local; la validación JWT en local es una decisión abierta de ADR-014; en EKS el plugin jwt de Kong valida los access tokens de Cognito con la clave pública fija del pool, ADR-014)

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

> Retirado por [ADR-016](adr/ADR-016-recorte-13-servicios.md): los nombres de merchant-ops-service, billing-sri-acl y bff-graphql en up.sh. Los quita BM-64.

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

# Artifacts bucket: created with the CLI (lab SCP, see C.2); Terraform manages its settings
ARTIFACTS\_BUCKET="bm-academy-artifacts-${ACCOUNT\_ID}"
if ! aws s3api head-bucket --bucket "$ARTIFACTS\_BUCKET" 2>/dev/null; then
 aws s3api create-bucket --bucket "$ARTIFACTS\_BUCKET" --region "$REGION"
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

Las credenciales del laboratorio son temporales; al inicio de cada sesión se cargan como secretos del repositorio con gh secret set AWS\_ACCESS\_KEY\_ID, AWS\_SECRET\_ACCESS\_KEY y AWS\_SESSION\_TOKEN, y el flujo se dispara manualmente. **Implementación (BM-21):** el workflow del repositorio agrega el input tag (por defecto el SHA corto, el mismo que despliega up.sh, en lugar de github.sha), verifica la sesión con aws sts get-caller-identity antes de publicar, prepara QEMU para las imágenes multi-arquitectura y documenta en su cabecera los comandos gh secret set de PowerShell. Al cambiar de laboratorio (otra cuenta AWS) se cargan las credenciales nuevas y se vuelve a publicar.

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

**Antes de cada ciclo QA o PROD**

* ☐ Entorno y rama correctos: QA despliega la rama qa con scripts/academy/up.sh --profile integration; PROD despliega la rama main con scripts/academy/up.sh --profile full --tag <release>.
* ☐ Sesión del Learner Lab iniciada con más de 90 minutos restantes y credenciales actualizadas en ~/.aws/credentials.
* ☐ Versión de EKS (kubernetes\_version) en soporte estándar, verificada con aws eks describe-cluster-versions.
* ☐ scripts/academy/cost-meter.sh report por debajo del tope.
* ☐ Imágenes del commit a demostrar publicadas en ECR (con tag de release en PROD).
* ☐ Guion del video del hito preparado y OBS configurado.

**Después de cada ciclo QA o PROD**

* ☐ scripts/academy/down.sh completado sin recursos huérfanos en la verificación (EKS, EBS y ENI en QA; además NLB y NAT en PROD).
* ☐ Saldo del Learner Lab anotado en docs/evidence/EVIDENCE.md y en la Sección 4.2 de docs/PROGRESS.md.
* ☐ Video publicado y enlazado; docs/PROGRESS.md actualizado con los [REQ-XX] evidenciados.

**Plantilla docs/evidence/EVIDENCE.md** (columna Entorno: Local, QA o PROD)

# Índice de Evidencias — BarrioMarket

| ID | Fecha | Hito | REQ | Entorno | Enlace | Commit | Duración ciclo | Costo estimado (USD) | Saldo Learner Lab (USD) |
|---|---|---|---|---|---|---|---|---|---|
| EV-H0-01 | 2026-11-24 | H0 | REQ-01, REQ-07 | Local | (enlace al video) | a1b2c3d | — | 0,00 | 50,00 |
| EV-H1-01 | 2026-11-28 | H1 | REQ-13, REQ-18, REQ-22 | QA | (enlace al video) | d4e5f6a | 2 h 20 min | 0,51 | 99,45 |

# Aprobación del Acta de Constitución Técnica

| **Rol** | **Nombre** | **Firma** | **Fecha** |
| --- | --- | --- | --- |
| Chief Technology Officer / Enterprise Architect |  |  |  |
| Product Owner |  |  |  |
| Tech Lead Backend (Java) |  |  |  |
| Tech Lead Motor Logístico (Go) |  |  |  |
| DevOps / SRE Lead |  |  |  |
| QA Lead |  |  |  |
