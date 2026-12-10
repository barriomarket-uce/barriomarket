# ADR-012 — Puerto de IA desacoplado del proveedor de modelos

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-25

## Contexto

`ai-vision-service` (Python 3.12) resuelve dos casos de uso con modelos de visión y lenguaje (§11.4):

- **OCR de catálogos:** a partir de la foto o PDF de un menú físico, extrae productos (nombre, descripción, precio, categoría) que se crean como borrador en Strapi.
- **Verificación de fotos de entrega:** clasifica cada foto como `VERIFIED`, `NEEDS_REVIEW` o `REJECTED` y lo registra en el esquema `ai_audit`.

El mercado de modelos cambia rápido y los precios y capacidades de los proveedores varían. En AWS Academy los nodos son t3.medium sin GPU.

## Decisión

- El dominio depende de los puertos `VisionModelPort` y `TextModelPort`, definidos en `libs/py/llm-port`; cada proveedor se implementa como adaptador y se selecciona por configuración.
- La inferencia se hace mediante la **API externa** de un modelo comercial; el servicio solo envía la imagen y un *prompt* con JSON Schema de salida.
- Validaciones deterministas posteriores al modelo (precio > 0, moneda USD, deduplicación por nombre normalizado, distancia GPS < 100 m a la dirección de entrega).
- Los trabajos de OCR llegan por la cola RabbitMQ `ai.catalog.ocr` (ADR-005).
- Salvaguardas: sin reconocimiento facial, difuminado de rostros antes de almacenar, y revisión humana para decisiones adversas al repartidor.
- La API key del proveedor se inyecta como Kubernetes Secret; `ai-vision-service` es uno de los pods con `aws-access: "true"` (ADR-013).

## Alternativas consideradas

- **Llamar al SDK de un proveedor directamente desde los casos de uso:** descartada. Acopla el dominio a un proveedor y obliga a reescribir casos de uso para cambiarlo (viola OCP y DIP).
- **Modelo autoalojado en el clúster:** descartada en AWS Academy. Los tipos de instancia permitidos (hasta tamaño medium, sin GPU) no sostienen la inferencia de un VLM con la latencia objetivo (< 20 s por página).

## Consecuencias

**Positivas**

- Cambiar de proveedor o de modelo es un cambio de adaptador y de configuración.
- Los casos de uso se prueban con un adaptador falso, sin costo de inferencia.
- El dataset de validación mide la precisión de cualquier adaptador con la misma suite (objetivo ≥ 90 % en QA).

**Negativas**

- Dependencia de un servicio externo y de su costo por solicitud.
- Las imágenes salen de la plataforma hacia el proveedor; por eso se aplican el difuminado de rostros y la eliminación de metadatos sensibles.
