# Registro de Decisiones de Arquitectura (ADR) — BarrioMarket

Cada ADR registra una decisión **tal como se implementa en AWS Academy Learner Lab**, donde viven los entornos QA y PROD. Las opciones del diseño de referencia de los Capítulos 1–12 de `docs/architecture-proposal.md` aparecen en "Alternativas consideradas" con el motivo de su rechazo.

## Índice

| ID | Título | Estado | REQ |
|---|---|---|---|
| [ADR-001](ADR-001-monorepo-nx-poliglota.md) | Monorepo Nx políglota | Aceptada | REQ-01, REQ-07 |
| [ADR-002](ADR-002-arquitectura-hexagonal.md) | Arquitectura hexagonal obligatoria en todos los servicios | Aceptada | REQ-10, REQ-16 |
| [ADR-003](ADR-003-cqrs-outbox-order-read.md) | CQRS con Transactional Outbox en Core Order y modelo de lectura en el esquema `order_read` | Aceptada | REQ-16, REQ-11 |
| [ADR-004](ADR-004-go-fleet-dispatch-tracking.md) | Go para Fleet Dispatch y Tracking | Aceptada | REQ-02, REQ-15 |
| [ADR-005](ADR-005-kafka-strimzi-rabbitmq-operator.md) | Kafka (Strimzi) para eventos de dominio y RabbitMQ (Cluster Operator) para colas de trabajo | Aceptada | REQ-15, REQ-16 |
| [ADR-006](ADR-006-mqtt-mosquitto-websockets.md) | MQTT (Mosquitto) para repartidores y WebSockets para clientes | Aceptada | REQ-15 |
| [ADR-007](ADR-007-managed-node-group-hpa.md) | Managed Node Group con HPA | Aceptada | REQ-22, REQ-18 |
| [ADR-008](ADR-008-vpc-2az-nat-gateway.md) | 1 VPC en 2 AZ con 1 NAT Gateway | Aceptada | REQ-13, REQ-18 |
| [ADR-009](ADR-009-acl-proveedor-sri.md) | Capa anticorrupción hacia un proveedor SRI autorizado en lugar de integración SOAP directa | Reemplazada por ADR-016 | REQ-06 |
| [ADR-010](ADR-010-kong-api-gateway-nlb.md) | Kong como API Gateway en EKS detrás de 1 NLB | Aceptada | REQ-05, REQ-14 |
| [ADR-011](ADR-011-n8n-orquestacion.md) | n8n para orquestación de flujos de negocio | Aceptada | REQ-20 |
| [ADR-012](ADR-012-puerto-ia-desacoplado.md) | Puerto de IA desacoplado del proveedor de modelos | Aceptada | REQ-25 |
| [ADR-013](ADR-013-perfil-aws-academy.md) | Ejecución en AWS Academy: LabRole sin IRSA, Managed Node Group, servicios in-cluster y ciclo de vida efímero | Aceptada | REQ-05, REQ-11, REQ-12, REQ-18, REQ-22 |
| [ADR-014](ADR-014-identidad-amazon-cognito.md) | Identidad con Amazon Cognito User Pool y validación de JWT en Kong OSS | Aceptada | REQ-05, REQ-14, REQ-23 |
| [ADR-015](ADR-015-apps-cliente-y-dominio.md) | Apps cliente que crecen con el backend, configuración en ejecución y dominio | Aceptada | REQ-03, REQ-05, REQ-14, REQ-15 |
| [ADR-016](ADR-016-recorte-13-servicios.md) | Recorte del alcance a 13 servicios | Aceptada | REQ-02, REQ-03, REQ-04, REQ-06, REQ-11, REQ-14, REQ-15, REQ-17, REQ-20 |
| [ADR-017](ADR-017-flujo-de-compra.md) | Flujo de compra: pedido calculado por el servidor, stock reservado y pago simulado | Aceptada | REQ-04, REQ-05, REQ-06, REQ-11, REQ-15, REQ-16 |
| [ADR-018](ADR-018-strapi-catalogo.md) | Strapi como editor del catálogo | Aceptada | REQ-06, REQ-09, REQ-11 |

## Convenciones

- Nombre de archivo: `ADR-XXX-<slug-en-español>.md`, con numeración correlativa de tres dígitos.
- Idioma: español.
- Estados posibles: `Propuesta`, `Aceptada`, `Rechazada`, `Reemplazada por ADR-XXX`.
- Un ADR aceptado no se reescribe: si la decisión cambia, se crea un ADR nuevo y el anterior pasa a `Reemplazada por ADR-XXX`.
- Cada ADR nuevo se agrega a este índice y a la Sección 5 de `docs/PROGRESS.md` en el mismo PR.

## Plantilla para nuevos ADRs

```markdown
# ADR-XXX — <Título de la decisión>

- **Estado:** Propuesta | Aceptada | Rechazada | Reemplazada por ADR-XXX
- **Fecha:** AAAA-MM-DD
- **Requerimientos relacionados:** REQ-XX, REQ-YY

## Contexto

<Problema, fuerzas en juego y restricciones de AWS Academy que motivan la decisión.>

## Decisión

<Qué se implementa en QA y PROD, con componentes, configuración y rutas del repositorio.>

## Alternativas consideradas

- **<Alternativa>:** descartada. <Motivo: restricciones de IAM del laboratorio, límite de instancias, costo u otro.>

## Consecuencias

**Positivas**

- <Beneficio.>

**Negativas**

- <Costo, riesgo o limitación aceptada.>
```
