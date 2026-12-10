# ADR-002 — Arquitectura hexagonal obligatoria en todos los servicios

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-10, REQ-16

## Contexto

La plataforma se ejecuta en AWS Academy Learner Lab, donde no existen varios servicios gestionados (MSK, ElastiCache, Amazon MQ, OpenSearch) y se usan sustitutos in-cluster (ADR-005, ADR-006, ADR-013). El principio rector del Capítulo 13 es **"mismo código, distinto perfil"**: los microservicios, sus contratos y sus imágenes no cambian entre el desarrollo local con Docker Compose y los entornos QA y PROD; solo cambian los adaptadores de infraestructura, los valores Helm y el entorno de Terraform (§13.1). Además, REQ-10 exige que los principios SOLID, DRY, KISS, YAGNI, Encapsulación y GRASP sean verificables (§5.3).

## Decisión

Todos los microservicios aplican **Ports & Adapters** con la regla de dependencia `adapters → ports → domain` (§5.1):

- `domain`: entidades, agregados, objetos de valor y eventos de dominio, sin dependencias de Spring, JPA, Kafka, Redis ni gRPC.
- `ports`: puertos de entrada (casos de uso) y de salida (repositorios, publicadores, notificadores), con interfaces pequeñas (por ejemplo `GeoIndex`, `OfferNotifier`, `TripRepository`).
- `adapters`: Kafka, JPA/PostgreSQL, Redis, gRPC, REST, MQTT y AWS; se inyectan en un composition root (`BeanConfiguration` en Java, `cmd/engine/main.go` en Go).
- El adaptador concreto se elige por configuración (perfil Spring `academy`, variables de entorno en Go, Node y Python). Ejemplo: `OrderReadModelPort` se implementa con `PostgresOrderReadModelAdapter` sobre el esquema `order_read` (ADR-003).
- Las reglas se verifican en CI: ArchUnit (Java), go-arch-lint (Go), import-linter (Python) y `@nx/enforce-module-boundaries` (TypeScript).

## Alternativas consideradas

- **Arquitectura en capas tradicional (controller → service → repository) con el dominio acoplado al framework:** descartada. Cambiar un almacén o broker (por ejemplo, de un servicio gestionado no disponible en el laboratorio a su sustituto in-cluster) obligaría a modificar dominio y casos de uso.
- **Aplicar hexagonal solo en los servicios del núcleo transaccional:** descartada. Fleet, Tracking, Billing e IA también dependen de infraestructura que difiere entre local y AWS Academy (Redis, DynamoDB, MQTT, proveedor SRI, API del modelo de IA).

## Consecuencias

**Positivas**

- El mismo dominio y los mismos casos de uso corren en Docker Compose, QA y PROD; cambiar de entorno es un cambio de configuración.
- El dominio se prueba con dobles en memoria, sin contenedores, lo que acelera la pirámide de pruebas (REQ-08).
- Los principios de §5.3 (SRP, OCP, DIP, ISP) quedan respaldados por reglas automatizadas.

**Negativas**

- Más archivos y mapeos entre modelos de dominio y de persistencia por servicio.
- Las reglas de arquitectura de cada lenguaje deben configurarse y mantenerse en CI (REQ-10).
