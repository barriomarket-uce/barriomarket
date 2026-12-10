# ADR-010 — Kong como API Gateway en EKS detrás de 1 NLB

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-05, REQ-14

## Contexto

Los clientes web, móviles y de escritorio consumen REST, GraphQL y WebSockets. Se necesita un punto único de entrada que valide JWT RS256, aplique RBAC por claims (`role`, `tenant_id`, `scope`), limite la tasa de solicitudes y propague un identificador de correlación (§8.5). En AWS Academy no se puede instalar el AWS Load Balancer Controller (requiere IRSA) y no hay bastion EC2 con IAM Identity Center (§13.3, ADR-013).

## Decisión

- **Kong Gateway DB-less** instalado con el chart oficial `kong/kong` y los valores `infra/helm/values/academy/kong.yaml`, con el Ingress Controller habilitado.
- Plugins: `jwt` (validación con JWKS del `auth-tenant-service`), `rate-limiting` con política local, CORS y correlation-id. Enruta REST, GraphQL (`bff-graphql`) y WebSockets.
  > Emisor de los tokens y validación con clave pública fija en Kong OSS: ver [ADR-014](ADR-014-identidad-amazon-cognito.md) (Propuesta).
- **PROD:** el Service `proxy` es `type: LoadBalancer` con las anotaciones `service.beta.kubernetes.io/aws-load-balancer-type: nlb` y `aws-load-balancer-scheme: internet-facing`; el controlador de servicios integrado de Kubernetes crea **un único NLB**, el único recurso público del clúster.
- **QA:** sin balanceador; el gateway se prueba con `kubectl port-forward`.
- RDS, Redis y brokers no se exponen; el acceso administrativo a datos se hace por `kubectl port-forward`.
- `down.sh` elimina primero el Service LoadBalancer y espera el borrado del NLB antes de `terraform destroy`.

## Alternativas consideradas

- **AWS Load Balancer Controller:** descartado. Necesita un rol IRSA y un proveedor OIDC, que no se pueden crear con LabRole.
- **Cloudflare WAF y rate limiting en el borde como componente obligatorio:** descartado. Requiere un dominio propio; solo se activa de forma opcional con el plan gratuito. JWT y rate limiting en Kong cubren REQ-05 y REQ-14.
- **Kong con base de datos (`kong_db`) y `rate-limiting-advanced` sobre Redis:** descartado. La configuración declarativa DB-less evita un esquema adicional en la RDS y simplifica el ciclo efímero.
- **Bastion EC2 por SSM para acceso administrativo:** descartado; se reemplaza por `kubectl port-forward` con la identidad de la sesión del laboratorio.
- **Un balanceador por servicio:** descartado por costo (cada NLB suma ≈ USD 0,023/h) y por ampliar la superficie expuesta.

## Consecuencias

**Positivas**

- Superficie pública mínima: un solo NLB delante de Kong en PROD y ninguna exposición en QA.
- Políticas transversales (401 sin token, 403 con rol incorrecto, 429 al exceder el límite) centralizadas y verificables.
- Configuración declarativa versionada en el monorepo.

**Negativas**

- No se demuestra un WAF perimetral gestionado.
- El rate limiting con política local cuenta por réplica de Kong, no de forma global.
- Kong añade un salto de red; su latencia p95 debe mantenerse < 10 ms (REQ-14).
