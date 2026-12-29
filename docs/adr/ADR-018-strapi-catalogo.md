# ADR-018 — Strapi como editor del catálogo

- **Estado:** Aceptada
- **Fecha:** 2026-12-28
- **Requerimientos relacionados:** REQ-06, REQ-09, REQ-11

## Contexto

- El catálogo está fijo dentro de la web: una tienda y 12 productos que nadie puede editar.
- REQ-06 pide Strapi en EKS, con el esquema `catalog` de la RDS.
- Strapi 5 usa React 18 y la web, React 19.
- El clúster se crea y se destruye en cada ciclo.

## Decisión

**1. Strapi es el editor, y no un servicio más**

- Vive en `apps/catalog-cms` y forma parte de `catalog-service`. El total sigue en 13 ([ADR-016](ADR-016-recorte-13-servicios.md)).
- No lleva arquitectura hexagonal: es un producto configurado. Lo propio son funciones puras con pruebas.
- No tiene ruta en Kong. Se entra por `kubectl port-forward`.
- No se instala el plugin de usuarios públicos, así que no existe un rol público: sin token, la API responde 401. Las fotos de `/uploads` sí se sirven sin token a quien llegue al puerto.

**2. Proyecto separado**

- Queda fuera de los workspaces de npm, con su propio lock. Las dependencias de la web no cambian.
- El CI instala las suyas solo cuando el proyecto está afectado.

**3. Modelo**

- **Tienda:** nombre, identificador, comercio, ubicación, barrio, envío y horario.
- **Categoría:** nombre, orden y tienda.
- **Producto:** SKU, nombre, descripción, categoría, precio, foto y disponible. Su tienda es la de su categoría, para que no se contradigan.
- Precios y envío en dólares con 2 decimales, IVA incluido ([ADR-017](ADR-017-flujo-de-compra.md)).
- El horario tiene un campo por día, con varios tramos. 24 h es `00:00` a `24:00`. Un tramo no cruza la medianoche.
- Tiendas y productos tienen borrador y publicación.

**4. Validación propia**

- Strapi casi no revisa los borradores, redondea los decimales y compara los campos únicos solo con lo publicado.
- Un middleware revisa todas las escrituras, también las del panel. Al publicar, lee el borrador guardado y exige que esté completo.

**5. Fotos en un volumen**

- Un volumen gp3 de 1 GiB. Por eso hay una sola réplica, con estrategia `Recreate`.

**6. Carga inicial**

- Al arrancar, antes de abrir el puerto, y en una sola transacción que incluye la marca de terminado.
- Si se corta, no queda nada y el siguiente arranque la hace entera. Si terminó, ningún arranque vuelve a tocar el contenido.
- La Espiga usa el tenant de demostración, que cambia en cada laboratorio. `DEMO_TENANT_ID` es obligatorio: sin él, Strapi no arranca.

**7. Imagen**

- Node distroless, sin npm ni shell. Con la imagen oficial de Node había 2 vulnerabilidades críticas, en `npm` y en `esbuild`, que no se usan al ejecutar.

## Alternativas consideradas

- **Un editor propio en la web:** descartada. Habría que construir formularios, permisos, borradores y subida de fotos.
- **Dejarlo en los workspaces:** descartada. Mezclaría dos versiones de React en un mismo `node_modules`.
- **Fotos en S3:** descartada por ahora. Exige credenciales de AWS en el pod y no hace falta con una réplica.
- **Cargar los datos con un Job:** descartada. Sería otra pieza que ordenar en `up.sh`, y los datos podrían llegar después de la primera edición.
- **El chart `bm-service`:** descartada. No admite volúmenes, y el perfil de PROD le pondría 2 réplicas.

## Consecuencias

**Positivas**

- Un despliegue desde cero trae las tres tiendas con sus fotos.
- La compra no depende de que el panel esté disponible: BM-56 pondrá una API con caché delante.

**Negativas o límites**

- Las ediciones hechas en AWS se pierden con `down.sh`.
- Con una sola réplica, el panel se corta mientras su pod cambia de nodo o se actualiza.
- **Dos altas simultáneas** con el mismo SKU, identificador o comercio podrían pasar las dos: la comprobación no es una restricción de la base de datos. Lo editan pocas personas y publicar el segundo se rechaza.
- **Decimales con coma.** El panel en español lee `1.25` como 125. Cada campo lo avisa, pero no se puede impedir.
- Si se corta la carga inicial, pueden quedar en el volumen archivos de fotos sin usar.
- Borrar una categoría o despublicar una tienda no toca sus productos. BM-56 debe filtrarlos.
