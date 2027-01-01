# ADR-016 — Recorte del alcance a 13 servicios

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-02, REQ-03, REQ-04, REQ-06, REQ-11, REQ-14, REQ-15, REQ-17, REQ-20
- **Reemplaza a:** [ADR-009](ADR-009-acl-proveedor-sri.md)

## Contexto

- El diseño inicial tenía 16 microservicios. REQ-04 pide un mínimo de 10.
- Al cerrar H3 existen 6, contando Kong: Kong, `auth-tenant-service`, `order-command-service`, `order-query-service`, `fleet-dispatch-engine` y `tracking-service`.
- `billing-sri-acl`, `merchant-ops-service` y `bff-graphql` los propuso el equipo. El profesor no los exige, y solo añaden complejidad a un proyecto universitario.
- El clúster ya está ajustado: en el drenado de BM-51, dos pods no cupieron en su zona con 4 nodos, el máximo.

## Decisión

**1. Salen del alcance**

- `billing-sri-acl`, y con él toda la facturación electrónica del SRI.
- `merchant-ops-service`, y con él las disputas y las incidencias.
- `bff-graphql`.

No se construyen, aunque otro documento, el diseño de pantallas o un script los nombre.

**2. Quedan 13 servicios**

| # | Servicio | Tecnología | Estado al 2026-12-28 |
|---|---|---|---|
| 1 | Kong (`api-gateway`) | Configuración declarativa | Existe |
| 2 | `auth-tenant-service` | Java 21 | Existe |
| 3 | `order-command-service` | Java 21 | Existe |
| 4 | `order-query-service` | Java 21 | Existe |
| 5 | `payment-service` | Java 21 | Sprint 4 (BM-61, hecho el 2026-12-30) |
| 6 | `inventory-service` | Java 21 | Sprint 4 (BM-60, hecho el 2026-12-30) |
| 7 | `catalog-service` | Node 22 + TypeScript, con Strapi | Sprint 4 (BM-55 y BM-56) |
| 8 | `fleet-dispatch-engine` | Go 1.27 | Existe |
| 9 | `tracking-service` | Go 1.27 | Existe |
| 10 | `notification-service` | Python 3.12 | Sprint 5 |
| 11 | `reporting-service` | Python 3.12 | Sprint 5 |
| 12 | `ai-vision-service` | Python 3.12 | Sprint 5 |
| 13 | `n8n-orchestrator` | n8n | Sprint 5 |

**3. Quién asume lo que sigue en el alcance**

- **GraphQL:** lo ofrece `reporting-service`, publicado por Kong.
- **HU-03 (reporte diario):** usa las ventas de `reporting-service`.
- **Datos de la tienda** (nombre, ubicación, horario y costo de envío): viven en Strapi.
- **n8n:** queda con HU-03 y, opcional, el alta de tiendas. Salen `send-ride`, `certificate-expiry` y `dispute-escalation`.

**4. Los restos se retiran en BM-64, no ahora**

> **Hecho en BM-64 (2027-01-01):** quedan 11 esquemas, sin `billing-events` ni los nombres de los tres servicios. Lo que sigue es el texto de la decisión.

- **Hoy siguen siendo 13 esquemas.** `infra/sql/bm-schemas.sql` crea también `billing` y `merchant`, y su comprobación espera 13 filas. Cuando BM-64 los retire quedarán 11, uno por cada servicio con base relacional.
- También siguen el tópico `billing-events` y los nombres de los tres servicios en `up.sh`, Terraform y `eslint.config.mjs`.

## Alternativas consideradas

- **Mantener los 16 servicios:** descartada. Suma tres servicios, un proveedor externo y más memoria sin cubrir ningún requisito del profesor.
- **Quedarse en el mínimo de 10:** descartada. Obligaría a quitar servicios que sí cubren un requisito o una historia de usuario.
- **Mover las disputas y las incidencias a otro servicio:** descartada. Es el mismo trabajo en otro sitio.

## Consecuencias

**Positivas**

- El tiempo de los Sprints 4 y 5 va a la compra real, los reportes, n8n y la IA.
- Menos memoria, menos imágenes y ninguna dependencia de un proveedor del SRI.

**Negativas**

- Un pedido entregado no genera factura. El comprobante simple se decide en el Sprint 5.
- 8 de las 84 piezas del diseño quedan fuera del alcance (`docs/ux/README.md`).
- Las calificaciones se quedan sin servicio dueño y no se construyen por ahora.
- Hasta BM-64, el código y los documentos no coinciden en el número de esquemas, tópicos y repositorios de ECR.
