# CLAUDE.md — BarrioMarket / LocalDelivery Engine

Proyecto final de Programación Distribuida (UCE). Plataforma multi-tenant de delivery de última milla para comercios locales en Ecuador. Monorepo Nx políglota.

## Alcance vigente

- **13 servicios (ADR-016).**
  - Existen: Kong, `auth-tenant-service`, `order-command-service`, `order-query-service`, `fleet-dispatch-engine`, `tracking-service`, `catalog-service` (con Strapi), `inventory-service` y `payment-service`.
  - Faltan: `notification-service`, `reporting-service`, `ai-vision-service` y n8n (Sprint 5).
- **Fuera del alcance:** `billing-sri-acl` y la facturación SRI, `merchant-ops-service`, `bff-graphql`, disputas e incidencias. No se construyen ni se proponen, aunque otro documento, el diseño o un script los nombre.
- **Si dos documentos se contradicen,** vale el primero de esta lista: CLAUDE.md, el ADR más reciente, el plan del sprint activo, `docs/requirements.md` y, al final, `docs/architecture-proposal.md` y `docs/ux/propuesta`.

## Fuentes de verdad (leer antes de decidir, no pedir que se repitan)

- `docs/PROGRESS.md` — estado real del avance. **Leerlo al iniciar cada sesión** para saber qué hito, requerimiento y rama están en curso.
- `docs/requirements.md` — matriz de los 25 requerimientos (REQ-01 … REQ-25) con su verificación en QA y PROD.
- `docs/architecture-proposal.md` (BM-ARCH-PROP-001) — diseño técnico. Los Capítulos 1–12 son diseño de referencia; lo que se construye y despliega es el **Capítulo 13 y el Anexo C**. Consultar solo la sección necesaria, no el documento completo.
- `docs/planning/sprint-4.md` — plan del sprint activo: orden, dependencias, decisiones técnicas y decisiones para más adelante.
- `docs/adr/ADR-017-flujo-de-compra.md` — reglas de la compra: precio, stock, pago y reembolso.
- `docs/ux/README.md` — diseño de las apps cliente: cobertura de cada pantalla y decisiones. Leerlo antes de construir una pantalla y actualizar su fila en el mismo PR (ADR-015).

## Entornos: QA y PROD viven en AWS Academy Learner Lab

No existe otro entorno en la nube. Todo lo que se construye debe funcionar dentro de AWS Academy.

| | QA | PROD |
|---|---|---|
| Rama | `qa` | `main` (ver Flujo temporal de releases mientras esté vigente) |
| Comando | `scripts/academy/up.sh --profile integration` | `scripts/academy/up.sh --profile full` |
| Nodos EKS | 3 × t3.medium, subredes públicas, sin NAT ni NLB (acceso por `kubectl port-forward`) | 6 × t3.medium (7 con el autoscaler), subredes privadas, 1 NAT, NLB público delante de Kong |
| Servicios | Subconjunto del hito | Los 13 servicios |

- Ambos entornos son **efímeros**: `up.sh` → validar → grabar evidencia → `down.sh`. Nunca dejar el clúster encendido.
- Tope de gasto: USD 20 de los USD 50 de crédito de cada laboratorio (`scripts/academy/cost-meter.sh` corta en USD 18).
- Hay 10 laboratorios disponibles con el mismo saldo. Si uno se agota se cambia de laboratorio; como cada laboratorio es una cuenta AWS distinta, hay que volver a ejecutar `scripts/academy/bootstrap.sh` (pila persistente nueva) y volver a publicar las imágenes en ECR.
- Desarrollo diario: local con Docker Compose (`deploy/compose/`).

## Restricciones de AWS Academy (obligatorias en todo Terraform, Helm y código)

- Región `us-east-1`.
- No se pueden crear roles, usuarios, políticas IAM ni proveedores OIDC. Clúster, nodos y pods usan `LabRole` (`data "aws_iam_role" "lab" { name = "LabRole" }`). Sin IRSA ni Pod Identity (ADR-013).
- Secretos como Kubernetes Secrets. No usar Secrets Manager.
- Instancias hasta tamaño medium (t3.medium / t4g.medium). Managed Node Group, sin Karpenter.
- Máximo de 9 instancias EC2 y 32 vCPU a la vez por región; AWS termina las que sobran. `scripts/academy/capacity.mjs` comprueba en CI que lo desplegado cabe (ADR-013).
- Sin Transit Gateway, MSK, ElastiCache, Amazon MQ ni OpenSearch. Sustitutos in-cluster: Kafka (Strimzi, KRaft), RabbitMQ (Cluster Operator), Mosquitto, Redis (imagen oficial), Apicurio Registry.
- No usar charts ni imágenes de Bitnami.
- Datos: 1 RDS PostgreSQL 16 `db.t4g.micro` con 11 esquemas aislados por rol (`infra/sql/bm-schemas.sql`), uno por cada servicio con base relacional, + DynamoDB + Redis.

## Arquitectura obligatoria

- **Lenguajes:** Java 21 + Spring Boot 3.x (Order, Payment, Inventory, Auth), Go 1.27 (Fleet Dispatch, Tracking), Node 22 + TypeScript (Catalog), Python 3.12 (Notification, Reporting, AI Vision), n8n.
- **Comunicación:** gRPC entre servicios (`libs/contracts/proto`), Kafka para eventos de dominio (`order-ready-topic`, `order-events`, `fleet-events`, `tenant-events`, `inventory-events`, `payment-events`), RabbitMQ para colas de trabajo con DLQ, MQTT para repartidores, WebSockets para clientes, REST y GraphQL (de `reporting-service`) a través de Kong.
- **Compra (ADR-017):** un pedido pasa a PAID solo con un `PaymentCaptured` de `payment-service`. Ningún otro servicio, web o script confirma un pago: las pruebas pagan como cliente. En la web, el cobro se envía una sola vez por clic y la web no guarda los datos de la tarjeta ni los pasa a ningún sitio más que esa solicitud. Edge recuerda el vencimiento por su cuenta: es un límite aceptado, porque solo valen tarjetas de prueba.
- **Estilos:** Microservicios, Hexagonal, Event-Driven, CQRS con Transactional Outbox en Core Order.
- **Hexagonal en todos los servicios:** `domain` (sin dependencias externas) / `ports` (in y out) / `adapters` (Kafka, JPA, Redis, gRPC, REST). El dominio nunca importa frameworks ni adaptadores.
- **Principios:** SOLID, DRY, KISS, YAGNI, Encapsulación, GRASP.

## Flujo de Git

- Ramas: `feat/*`, `infra/*`, `ci/*`, `docs/*`, `test/*` → PR a `qa` → PR a `main`.
- Una rama por microservicio, módulo de infraestructura o feature (`feat/order-command-service`, `infra/academy-terraform`).
- Commits con Conventional Commits: `feat(order): add kafka producer adapter`.
- Jira: cada rama, PR y commit lleva la clave del issue de Jira (proyecto BM): rama `feat/BM-23-order-command-service`, título de PR `feat(order): add command service (BM-23)` y la clave al final del asunto del commit.
- Nunca hacer commit directo a `qa` ni a `main`.
- Idioma: commits, títulos y descripciones de PR, nombres de ramas, código, comentarios (incluidos YAML, Terraform y Dockerfiles), mensajes de log y README en inglés. La documentación en `docs/`, CLAUDE.md y los ADRs va en español. Responder al desarrollador en español.
- Sin atribución de IA: no agregar Co-Authored-By, "Generated with Claude Code", enlaces de sesión ni ninguna mención a Claude o a IA en commits, descripciones de PR, código, comentarios ni documentación.

## Flujo temporal de releases (vacaciones dic 2026 – ene 2027)

Vigente mientras el profesor no aprueba PRs (vacaciones de Navidad y Año Nuevo). Autorizado por el profesor. Mientras esté vigente, reemplaza la regla "PROD despliega `main`".

1. **Desarrollo:** sin cambios. Ramas `feat/*`, `infra/*`, `fix/*`, `docs/*` → PR a `qa` → Squash and merge. Cada PR a `qa` es un bloque coherente.
2. **Prueba de PROD, una por hito:** cuando el hito está completo en `qa` (commit X):
   - `academy-publish` sobre `qa` (tag = SHA corto de X);
   - `git switch qa` en X y `up.sh --profile full`;
   - validación y evidencia `EV-<hito>-<nn>`: smoke por el NLB, salud de los destinos del NLB por AZ, carga con HPA, Cluster Autoscaler, drenado con PDB y ZAP contra el NLB;
   - `down.sh` sin recursos huérfanos.
   Hasta enero las pruebas van por HTTP contra el DNS del NLB del ciclo. Si la prueba encuentra un bug, el arreglo entra a `qa` por una rama `fix/*` y la prueba se repite en el nuevo commit.
3. **Evidencia a `qa`:** rama `docs/*` → PR a `qa` → squash (commit Y). Solo documentación: PROGRESS, evidencia y REQ marcados.
4. **Corte de slices del hito, todos después de la evidencia:**
   - verificación: `git diff X Y -- . ':!docs'` debe salir vacío; si no, no se corta y se repite la prueba en el commit actual;
   - el hito se divide en slices `release/NN-<hito>-<bloque>`. NN es el orden global de promoción a `main`, con dos dígitos y contando todos los slices. Los slices intermedios se cortan en los commits de `qa` donde termina cada bloque (ya pasaron CI, E2E y carga en `qa`); el último se corta en Y;
   - tamaño de referencia: unos 150 archivos por slice. Prima la coherencia del bloque, y un bloque grande puede ir solo en su slice, con la organización explicada en la descripción del PR;
   - tag anotado `prod-rc/NN` solo en el último slice del hito (mensaje: hito, commit probado X, fecha del ciclo, evidencia y REQ cubiertos);
   - las ramas `release/*` y los tags `prod-rc/*` quedan congelados por rulesets de GitHub (actualizaciones, borrados y force push bloqueados). Ningún slice cambia después de cortado; `qa` sigue avanzando.
5. **Jira:** el hito se cierra cuando se corta su último slice con el tag `prod-rc/NN`. La promoción a `main` es un paso posterior.
6. **REQ:** se marcan como cumplidos cuando su checkpoint de QA y el de PROD tienen evidencia; PROGRESS indica el tag `prod-rc/NN`.
7. **AWS Academy:** un ciclo de PROD por hito. Se cambia de cuenta (nuevo `bootstrap.sh`) cuando el crédito restante baja de unos USD 10.
8. **Promoción en enero:** un PR por slice, en orden de NN, `main` ← `release/NN-…`, con "Create a merge commit". El siguiente se abre después de mergear el anterior. Tras mergear el último slice de cada hito: `git diff origin/main prod-rc/NN -- . ':!docs'` debe salir vacío. Las ramas ya promovidas pueden borrarse; los tags quedan como registro. Para borrarlas hay que desactivar un momento el ruleset `Freeze release branches`.
9. **Fin del período:** cuando se promueva el último slice, se borra esta sección y PROD vuelve a desplegar `main`.

## Diseño de las pantallas

- Cada pantalla parte de `docs/ux/propuesta` (prototipo, especificación, componentes y tokens). Antes de darla por terminada se compara con el prototipo a 390×844 y, en escritorio, con lo que indica la especificación.
- Solo se aparta del diseño por el contrato de la API, una decisión de `docs/ux/README.md`, accesibilidad o una función sin servicio. Cada diferencia va en el PR con su motivo.

## Al cerrar cada paso

1. Ejecutar `npx nx affected -t lint test integration-test build` y que pase (las pruebas de integración usan Testcontainers y necesitan Docker en marcha).
2. Actualizar `docs/PROGRESS.md` en el mismo PR: marcar `[REQ-XX]` solo si cumple la Definición de Hecho (Sección 6), registrar rama, evidencia y log de arquitectura.
3. Commit con Conventional Commits y PR hacia `qa`.

## Reglas al generar código

- Sin código parcial ni placeholders: archivos completos, con imports y tipos.
- Cada microservicio o adaptador nuevo incluye su prueba unitaria inicial (`*Test.java`, `*_test.go`, `*.spec.ts`, `test_*.py`).
- Contratos (`.proto`, Avro, OpenAPI, GraphQL) en `libs/contracts/`; generar código, no duplicarlo.

## Entorno de desarrollo (Windows)

- El desarrollador trabaja en Windows nativo con PowerShell y Git Bash.
- Los scripts `.sh`, `.tf`, YAML y Dockerfiles deben quedar con fin de línea LF (`.gitattributes`). No introducir CRLF.
- Ofrecer comandos de PowerShell cuando el usuario deba ejecutar algo a mano; los scripts del proyecto se ejecutan con Git Bash.
