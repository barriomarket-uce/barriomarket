# ADR-008 — 1 VPC en 2 AZ con 1 NAT Gateway

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-13, REQ-18

## Contexto

QA y PROD comparten la misma cuenta del Learner Lab en `us-east-1` y nunca están encendidos a la vez. EKS exige subredes en al menos **dos zonas de disponibilidad**. El costo fijo de red y plano de control debe mantenerse bajo para que todos los ciclos efímeros quepan en el tope de USD 20 (§13.6, §13.7). No hay AWS Organizations ni varias cuentas, y no existe un sitio on-premise real.

## Decisión

Una sola VPC con subredes en **2 AZ**, aprovisionada por la pila efímera de Terraform (`infra/terraform/envs/academy-ephemeral`). La topología se selecciona con la variable `nodes_in_public_subnets`:

| | PROD (opción A) | QA (opción B) |
|---|---|---|
| Nodos EKS | Subredes privadas | Subredes públicas con IP pública |
| Salida a Internet | **1 NAT Gateway** en una sola AZ | Internet Gateway, sin NAT |
| Exposición | NLB público delante de Kong (ADR-010) | Sin balanceador; acceso por `kubectl port-forward` |
| RDS | Subred privada | Subred privada |
| Costo fijo (EKS + red) | ≈ USD 0,145/h | ≈ USD 0,115/h |

- Solo se conservan los **Gateway Endpoints** de S3 y DynamoDB (sin costo).
- Nodos, réplicas y PodDisruptionBudget se reparten entre las 2 AZ (REQ-18).
- La conexión con on-premise se simula con `pg_dump` a S3 y descarga al equipo local (REQ-19).

## Alternativas consideradas

- **Malla de VPC Peering entre cuentas (shared-services, qa, prod, dev) con migración planificada a AWS Transit Gateway:** descartada. El laboratorio ofrece una sola cuenta sin AWS Organizations, Transit Gateway no está disponible en AWS Academy, y su cargo por adjunto no cabe en el presupuesto.
- **3 AZ con un NAT Gateway por AZ:** descartada por costo (cada NAT suma USD 0,045/h más tráfico) y porque 2 AZ es el mínimo exigido por EKS.
- **VPC Interface Endpoints (ECR, STS, CloudWatch, SSM, Secrets Manager):** descartados. Cuestan ≈ USD 0,01/h cada uno por AZ y el tráfico de prueba no justifica su cargo.
- **Bastion EC2 por SSM para acceder a datos:** descartado; el acceso a RDS, Redis y brokers se hace con `kubectl port-forward`.

## Consecuencias

**Positivas**

- Costo fijo de red y plano de control < USD 0,15/h, compatible con el plan de consumo de la Sección 4 de `docs/PROGRESS.md`.
- PROD demuestra segmentación de red (nodos y datos en subredes privadas, solo el NLB es público).
- Una única variable de Terraform alterna entre QA y PROD.

**Negativas**

- Un solo NAT Gateway es un punto único de falla para la salida a Internet de los nodos de PROD.
- No se demuestra la disponibilidad Multi-AZ de 3 zonas ni el enrutamiento transitivo hacia on-premise.
- En QA los nodos tienen IP pública; los grupos de seguridad deben restringir el ingreso.
