# ADR-011 — n8n para orquestación de flujos de negocio

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-20

## Contexto

> **Alcance (2026-12-28):** n8n queda con HU-03 y, opcional, `tenant-onboarding`. HU-03 lee las ventas de `reporting-service` por GraphQL, sin BFF ([ADR-016](ADR-016-recorte-13-servicios.md)).

Varios procesos de negocio cambian con frecuencia y combinan servicios internos con canales externos (§11.2, §11.3):

- **HU-03:** reporte diario consolidado a las 23:00 (hora local del tenant, `America/Guayaquil` por defecto) por WhatsApp o email, a partir de una consulta GraphQL.
- `send-ride`, `tenant-onboarding`, `certificate-expiry` y `dispute-escalation`.

Implementar cada flujo como código en un microservicio obligaría a redesplegar ante cada ajuste. En AWS Academy el clúster tiene memoria limitada (§13.4) y una sola RDS.

## Decisión

- **n8n** (imagen oficial `n8nio/n8n`) desplegado en EKS en **modo regular con 1 pod**, con persistencia en el esquema `n8n` de la RDS (rol `svc_n8n`).
- Los workflows se exportan como JSON, se versionan en `apps/n8n-orchestrator/workflows/` y se importan por CLI (`n8n import:workflow`) desde el pipeline.
- Las credenciales (WhatsApp Cloud API, SMTP, token de servicio GraphQL) se inyectan como Kubernetes Secrets y nunca se guardan en el JSON del workflow.
- n8n consume datos solo a través de las APIs publicadas (GraphQL de `reporting-service` vía BFF, eventos de dominio), sin acceder a esquemas de otros servicios.
- En QA, HU-03 se ejecuta con el sandbox de WhatsApp.

## Alternativas consideradas

- **n8n en modo queue con workers escalados por KEDA sobre Redis/BullMQ:** descartada. Añade pods y un escalador que no caben en el presupuesto de memoria del §13.4; el volumen de ejecuciones de prueba lo atiende un solo pod.
- **Implementar los flujos como código en `notification-service` o en un microservicio dedicado:** descartada. Cada cambio de plantilla, horario o canal requeriría un redespliegue.
- **Credenciales en Secrets Manager:** descartada; Secrets Manager no se usa en AWS Academy (ADR-013).

## Consecuencias

**Positivas**

- Los flujos se modifican sin redesplegar microservicios y quedan versionados en Git.
- Un solo pod y un esquema en la RDS existente mantienen bajo el costo.

**Negativas**

- Sin workers, un workflow largo puede retrasar a los demás; no hay escalado horizontal de ejecuciones.
- La lógica de los workflows en JSON es menos verificable con pruebas unitarias que el código de los servicios.
