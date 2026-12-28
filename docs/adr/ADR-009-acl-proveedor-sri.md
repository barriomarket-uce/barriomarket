# ADR-009 — Capa anticorrupción hacia un proveedor SRI autorizado en lugar de integración SOAP directa

- **Estado:** Reemplazada por [ADR-016](ADR-016-recorte-13-servicios.md)
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-06

## Contexto

Cada pedido entregado debe generar una factura electrónica autorizada por el SRI de Ecuador. La integración directa con el SRI implica (§10.1):

- web services SOAP/WSDL que rechazan JSON/REST;
- esquemas XSD v2.32 con estructura estricta y cambios normativos;
- firma XAdES-BES con certificados `.p12` por tenant, cuya custodia es un riesgo de seguridad;
- Clave de Acceso de 49 dígitos con dígito verificador módulo 11;
- flujo en dos fases (recepción y autorización por *polling*).

Desde el 1 de enero de 2026 cada comprobante debe transmitirse en el momento de la venta, sin lotes al final del día (§10.5). En AWS Academy QA y PROD usan el **ambiente de pruebas** del proveedor (tipo de ambiente = 1).

## Decisión

`billing-sri-acl` (Node 22 + TypeScript) implementa una **Anticorruption Layer**:

- El dominio `ElectronicInvoice` depende del puerto `ElectronicInvoicingPort`; los adaptadores traducen al JSON REST de proveedores autorizados.
- Proveedor primario **Factuplan** (REST JSON + webhooks) y secundario **Invoka** (failover), seleccionados por configuración por tenant (`billing.provider`) con circuit breaker: si el primario supera 50 % de errores en 60 s, las facturas nuevas se enrutan al secundario.
- La firma XAdES-BES y la custodia del `.p12` se delegan al proveedor; BarrioMarket solo guarda la referencia del certificado.
- La emisión se dispara por el evento `OrderDelivered` (Kafka `billing-events`), con `Idempotency-Key = orderId`; ante caída del proveedor la factura queda en `PENDING_AUTHORIZATION` con reintento automático.
- La ACL valida localmente la estructura y el dígito verificador de la Clave de Acceso (`libs/ts/sri-domain`).
- Los webhooks se verifican con HMAC-SHA256, tolerancia de reloj de 5 min y registro de `event_id` procesados.
- Las API keys del proveedor se inyectan como Kubernetes Secrets (ADR-013).

## Alternativas consideradas

- **Integración SOAP directa con el SRI:** descartada. Introduce clientes SOAP y *marshalling* XML en un monorepo orientado a JSON, obliga a custodiar claves privadas por tenant y a mantener los XSD ante cada cambio normativo.
- **Un solo proveedor sin failover:** descartada. Una caída del proveedor detendría la emisión inmediata exigida por la normativa 2026.
- **Cipherbyte como proveedor:** evaluado como alternativa; se mantiene fuera del alcance inicial (§10.4).

## Consecuencias

**Positivas**

- El dominio de Billing queda protegido de cambios del XSD y de proveedores (GRASP Protected Variations); agregar un proveedor solo requiere un adaptador nuevo (OCP).
- Ninguna clave privada legible se almacena en la plataforma.
- Cumplimiento por diseño de la transmisión inmediata.

**Negativas**

- Dependencia comercial de proveedores externos y de la disponibilidad de su ambiente de pruebas durante cada ciclo.
- Dos adaptadores y sus pruebas de contrato deben mantenerse sincronizados con las APIs de cada proveedor.
