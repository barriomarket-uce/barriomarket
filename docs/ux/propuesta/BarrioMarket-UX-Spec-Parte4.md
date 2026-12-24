# BarrioMarket — Especificación UX v0.1 · Parte 4: Comercio (desktop)

> Fichas generadas desde la fuente única de especificaciones. Convenciones, estados transversales, eventos y permisos: Parte 1. Prototipo visual: `BarrioMarket-Prototipo.html` (cada ID abre con `#ID`).

## Índice

| ID | Pantalla | Prioridad | Tipo |
|---|---|---|---|
| [MER-01](#mer-01--alta del comercio (asistente)) | Alta del comercio (asistente) | P1 | Pantalla |
| [MER-02](#mer-02--pedidos en vivo) | Pedidos en vivo | P0 | Pantalla |
| [MER-03](#mer-03--detalle de pedido (panel)) | Detalle de pedido (panel) | P0 | Pantalla |
| [MER-04](#mer-04--rechazar pedido (modal)) | Rechazar pedido (modal) | P0 | Modal/sheet |
| [MER-05](#mer-05--ajustar tiempo de preparación (modal)) | Ajustar tiempo de preparación (modal) | P1 | Modal/sheet |
| [MER-06](#mer-06--ticket e impresora) | Ticket e impresora | P1 | Modal/sheet |
| [MER-07](#mer-07--historial de pedidos) | Historial de pedidos | P1 | Pantalla |
| [MER-08](#mer-08--catálogo) | Catálogo | P0 | Pantalla |
| [MER-09](#mer-09--editor de producto) | Editor de producto | P1 | Pantalla |
| [MER-10](#mer-10--importar menú con ia) | Importar menú con IA | P1 | Pantalla |
| [MER-11](#mer-11--inventario) | Inventario | P2 | Pantalla |
| [MER-12](#mer-12--reportes) | Reportes | P1 | Pantalla |
| [MER-13](#mer-13--facturación sri) | Facturación SRI | P1 | Pantalla |
| [MER-14](#mer-14--marca) | Marca | P1 | Pantalla |
| [MER-15](#mer-15--horario y cobertura) | Horario y cobertura | P2 | Pantalla |
| [MER-16](#mer-16--repartidores propios) | Repartidores propios | P2 | Pantalla |
| [MER-17](#mer-17--personal) | Personal | P2 | Pantalla |
| [MER-18](#mer-18--automatizaciones) | Automatizaciones | P2 | Pantalla |
| [MER-19](#mer-19--disputas) | Disputas | P2 | Pantalla |
| [MER-20](#mer-20--configuración) | Configuración | P2 | Pantalla |

---

## Comercio (desktop)

### MER-01 · Alta del comercio (asistente)

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Dejar el comercio listo para vender y facturar en 5 pasos.

**Se llega desde:** SHR-01 (alta incompleta) · Invitación por correo

**Datos:** `tenant-onboarding` (n8n) + auth-tenant + billing-sri-acl (certificado) + catalog.

**Layout (de arriba abajo):**
1. Sin barra lateral; asistente centrado 720 px con pasos a la izquierda
2. 1 Negocio: nombre comercial, categoría, RUC, razón social, teléfono, dirección (mapa)
3. 2 Facturación SRI: subir firma electrónica .p12 + contraseña, establecimiento y punto de emisión (001-001), ambiente Pruebas
4. 3 Horario y cobertura: horario por día, radio de entrega en mapa, pedido mínimo, tiempo de preparación base
5. 4 Marca: logo, color (con vista previa y validación de contraste)
6. 5 Catálogo: "Importar menú con IA" o "Agregar productos a mano" o "Más tarde"
7. Pie: Atrás · Continuar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Continuar | Botón primario | Continuar | Clic / Enter | Paso siguiente |
| Atrás | Botón secundario | Atrás | Clic | Paso anterior |
| Subir firma | Zona de soltar | Arrastra tu archivo .p12 | Soltar / Clic | Valida firma y muestra titular y vencimiento |
| Color de marca | Selector de color | #C2552D | Elegir | Vista previa de botón y portada + resultado de contraste |
| Importar menú con IA | Botón primario | Importar menú con IA | Clic | MER-10 |
| Terminar | Botón primario | Abrir mi tienda | Clic | MER-02 |

**Estados:**
- Firma inválida o vencida: error en el paso 2
- RUC inválido: error en línea
- Guardado automático por paso

**Enlaces entrantes en el prototipo:** ADM-02, SHR-01

---

### MER-02 · Pedidos en vivo

**P0** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Atender pedidos sin perder ninguno: aceptar, preparar y entregar al repartidor.

**Se llega desde:** SHR-01 · SHR-02 · MER-01 · Barra lateral "Pedidos"

**Datos:** `liveOrders(tenantId)` (order-query) + WS `merchantOrders` (OrderCreated, CourierAssigned…); `todayStats`.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Cabecera: "Pedidos de hoy" · interruptor Abierto/Pausar · "Alerta sonora activa"
3. Bento 4 columnas: Pedido nuevo destacado (2×2, color del comercio) · Ventas hoy · Pedidos · Tiempo de preparación · Repartidores cerca
4. Fila inferior: columna "Preparando" (2 col) y "Listos para retiro" (2 col) con filas de pedido
5. Si hay varios nuevos: el destacado muestra el más antiguo y un contador "+2 en cola"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Pedido nuevo (tarjeta) | Tarjeta | #4825 · María P. · ítems · total | Clic | MER-03 |
| Aceptar | Botón primario + kbd A | Aceptar | Clic / tecla A | Pasa a Preparando + imprime ticket (si auto-impresión) |
| Rechazar | Botón secundario + kbd R | Rechazar | Clic / tecla R | MER-04 |
| Imprimir ticket | Botón secundario + kbd P | Imprimir ticket | Clic / tecla P | MER-06 |
| Pedido en Preparando | Fila | #4822 · Andrés · 4 productos · 6 min | Clic | MER-03 |
| Listo para retiro | Botón en fila + kbd L | Listo | Clic / tecla L | Mueve a "Listos" (order-ready-topic) |
| Pedido en Listos | Fila | #4819 · Repartidor a 2 min | Clic | MER-03 |
| Pausar | Switch | Abierto / Pausado | Clic | Diálogo: pausar 15 · 30 · 60 min o hasta reabrir |
| Barra lateral | Navegación | Pedidos · Historial · Catálogo · Inventario · Reportes · Facturación · Disputas · Marca · Ajustes | Clic | MER-02 · MER-07 · MER-08 · MER-11 · MER-12 · MER-13 · MER-19 · MER-14 · MER-20 |

**Estados:**
- Sin pedidos nuevos: el bloque destacado muestra "Todo al día" + tiempo desde el último pedido
- Pausado: banner ámbar "Tu tienda está pausada · reabre 15:30"
- WS caído: píldora "Reconectando…" y consultas cada 15 s
- Fuera de horario: banner "Cerrado"

**Tiempo real:** OrderCreated → tarjeta nueva + sonido repetido cada 10 s hasta atender + notificación del sistema. CourierAssigned → texto en la fila. OrderPickedUp → la fila sale de Listos.

**Reglas:**
- Si un pedido no se atiende en 3 min, el cliente recibe la cancelación automática; el contador se ve en la tarjeta
- MERCHANT_STAFF ve esta pantalla completa

**Accesibilidad:** Todas las acciones tienen atajo; foco visible; la alerta también es visual (borde que pulsa) para entornos ruidosos.

**Notas para Figma:** Variantes `cola=con-nuevo|todo-al-dia` × `tienda=abierta|pausada`.

**Enlaces entrantes en el prototipo:** MER-01, MER-02, MER-03, MER-04, SHR-01, SHR-08

---

### MER-03 · Detalle de pedido (panel)

**P0** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Ver todo lo de un pedido y actuar sobre él.

**Se llega desde:** MER-02 clic en pedido · MER-07 fila

**Datos:** `order(id)`.

**Layout (de arriba abajo):**
1. Panel lateral derecho 480 px sobre MER-02 (overlay)
2. Cabecera: #4825 · chip de estado · cerrar
3. Cliente: nombre, teléfono enmascarado, "3er pedido"
4. Ítems con opciones y notas resaltadas en ámbar
5. Totales y método de pago (Pagado / Cobrar en efectivo)
6. Factura: Consumidor final / RUC
7. Línea de tiempo
8. Repartidor (cuando hay): nombre, vehículo, ETA a la tienda
9. Pie de acciones según estado

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cerrar | Botón de ícono | aria-label "Cerrar" | Clic / Esc | MER-02 |
| Aceptar (PENDING) | Botón primario | Aceptar · A | Clic / A | MER-02 con pedido en Preparando |
| Rechazar (PENDING) | Botón secundario | Rechazar · R | Clic / R | MER-04 |
| Ajustar tiempo (PREPARING) | Botón secundario | + Tiempo | Clic | MER-05 |
| Listo para retiro (PREPARING) | Botón primario | Listo para retiro · L | Clic / L | MER-02 |
| Imprimir | Botón secundario | Imprimir · P | Clic / P | MER-06 |
| Cancelar (después de aceptar) | Enlace destructivo | Cancelar pedido | Clic | MER-04 (modo cancelar) |

**Notas para Figma:** Variantes por estado `PENDING|PREPARING|READY|IN_TRANSIT|DELIVERED|CANCELLED`.

**Enlaces entrantes en el prototipo:** MER-02, MER-05, MER-07

---

### MER-04 · Rechazar pedido (modal)

**P0** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900 · **modal/sheet** sobre MER-02

**Objetivo.** Rechazar con un motivo que se le explica al cliente.

**Se llega desde:** MER-02 · MER-03

**Datos:** `rejectOrder(id, reason, unavailableItems?)`.

**Layout (de arriba abajo):**
1. Modal 480 px
2. "¿Rechazar el pedido #4825?"
3. Motivos (radio): Sin stock de un producto · Estamos por cerrar · Mucha demanda · Otro
4. Si sin stock: marcar productos (y opción "Marcarlos como agotados")
5. Texto: "El cliente recibirá el reembolso completo."
6. Botones Volver · Rechazar pedido (rojo)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Motivo | Radio | Sin stock de un producto | Clic | Muestra lista de ítems |
| Marcar agotados | Checkbox | Marcarlos como agotados en el catálogo | Clic | — |
| Volver | Botón secundario | Volver | Clic / Esc | Pantalla de origen |
| Rechazar pedido | Botón destructivo | Rechazar pedido | Clic | MER-02 + toast |

**Enlaces entrantes en el prototipo:** MER-02, MER-03

---

### MER-05 · Ajustar tiempo de preparación (modal)

**P1** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900 · **modal/sheet** sobre MER-03

**Objetivo.** Avisar al cliente que el pedido tardará más.

**Se llega desde:** MER-03

**Layout (de arriba abajo):**
1. Modal 400 px
2. "¿Cuánto tiempo más?"
3. Botones grandes +5 · +10 · +15 min
4. Nuevo tiempo estimado
5. Confirmar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| +5/+10/+15 | Botones de opción | +10 min | Clic | Selecciona |
| Confirmar | Botón primario | Avisar al cliente | Clic | MER-03 + push al cliente |

**Enlaces entrantes en el prototipo:** MER-03

---

### MER-06 · Ticket e impresora

**P1** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900 · **modal/sheet** sobre MER-03

**Objetivo.** Imprimir la comanda en la impresora térmica.

**Se llega desde:** MER-02 (P) · MER-03 · MER-20

**Datos:** Electron → impresora ESC/POS por TCP/IP (puerto 9100) o USB.

**Layout (de arriba abajo):**
1. Modal 560 px dividido
2. Izquierda: vista previa del ticket 58/80 mm (logo, #pedido grande, hora, cliente, ítems con opciones y notas, total, método de pago, código QR del pedido)
3. Derecha: impresora (nombre + estado), ancho 58/80, copias, "Imprimir automáticamente al aceptar"
4. Botones Cancelar · Imprimir

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Ancho | Segmentado | 58 mm · 80 mm | Clic | Actualiza la vista previa |
| Auto-impresión | Switch | Imprimir al aceptar | Clic | Guarda preferencia |
| Imprimir | Botón primario | Imprimir | Clic / Enter | Envía e informa "Impreso" |
| Configurar impresora | Enlace | Cambiar impresora | Clic | MER-20 |

**Estados:**
- Impresora desconectada: estado rojo + "Reintentar"

**Enlaces entrantes en el prototipo:** MER-02, MER-03, MER-20

---

### MER-07 · Historial de pedidos

**P1** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica)` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Buscar y revisar pedidos pasados.

**Se llega desde:** Barra lateral

**Datos:** `orders(tenantId, filters, page)` (order-query).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Cabecera "Historial" + exportar CSV
3. Filtros: rango de fechas, estado (chips), método de pago, búsqueda por #/cliente
4. Tabla: #, fecha/hora, cliente, ítems, total, pago, estado, factura; filas 40 px; paginación

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Búsqueda | Input + kbd / | Buscar por # o cliente | Escribir | Filtra |
| Fila | Fila de tabla | #4801 · 10 dic 18:22 · $X | Clic | MER-03 |
| Exportar | Botón secundario | Exportar CSV | Clic | Descarga |

**Estados:**
- Sin resultados con filtros
- Cargando: filas skeleton

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-08 · Catálogo

**P0** · Rol: `MERCHANT_OWNER (MERCHANT_STAFF donde se indica); STAFF solo disponible/agotado` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Mantener el menú al día, sobre todo lo agotado.

**Se llega desde:** Barra lateral · MER-01 paso 5 · MER-10

**Datos:** `catalog(tenantId)` (catalog-service → Strapi); `setAvailability` invalida caché en < 1 s.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Cabecera "Catálogo" + botones "Importar con IA" · "Nuevo producto"
3. Izquierda: secciones (Panes, Dulces, Bebidas) con contador y "+ Sección"; arrastrar para ordenar
4. Derecha: tabla de productos de la sección (foto, nombre, precio, opciones, interruptor Disponible)
5. Banner si hay borradores de IA: "5 productos importados por revisar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Sección | Lista seleccionable | Panes (12) | Clic | Filtra la tabla |
| Disponible | Switch | Disponible / Agotado | Clic | Cambia al instante + toast (el cliente lo ve en < 1 s) |
| Producto | Fila | Pan de yuca · $X | Clic | MER-09 |
| Nuevo producto | Botón primario | Nuevo producto | Clic | MER-09 (vacío) |
| Importar con IA | Botón secundario | Importar con IA | Clic | MER-10 |
| Borradores | Banner-enlace | Revisar 5 borradores | Clic | Filtra borradores (chip "Borrador IA") |

**Estados:**
- Vacío: ilustración + "Importa tu menú con una foto" (→ MER-10) o "Agregar a mano"
- STAFF: botones de edición ocultos, solo el switch

**Enlaces entrantes en el prototipo:** MER-02, MER-09, MER-10

---

### MER-09 · Editor de producto

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Crear o editar un producto.

**Se llega desde:** MER-08

**Datos:** catalog-service → Strapi (borrador/publicado).

**Layout (de arriba abajo):**
1. Panel lateral 560 px o página
2. Foto (soltar o elegir) con recorte 4:3
3. Nombre, descripción, precio, sección, IVA (15% / 0%)
4. Grupos de opciones: nombre, obligatorio, mín/máx, opciones con precio
5. Stock: ilimitado / cantidad (inventory)
6. Pie: Eliminar · Cancelar · Guardar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Foto | Zona de soltar | Arrastra una foto | Soltar / Clic | Recorte |
| Agregar grupo de opciones | Botón de texto | + Grupo de opciones | Clic | Nuevo grupo |
| Guardar | Botón primario | Guardar | Clic / Ctrl+S | MER-08 + toast |
| Eliminar | Enlace destructivo | Eliminar producto | Clic | Confirmación |
| Cancelar | Botón secundario | Cancelar | Clic / Esc | MER-08 |

**Estados:**
- Borrador de IA: banner "Revisado por IA, confirma los datos" y campos con confianza baja resaltados

**Enlaces entrantes en el prototipo:** MER-08

---

### MER-10 · Importar menú con IA

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Cargar el menú desde una foto (OCR con VLM, REQ-25).

**Se llega desde:** MER-08 · MER-01 paso 5

**Datos:** Fotos → RabbitMQ (cola OCR) → ai-vision-service → productos en borrador en Strapi.

**Layout (de arriba abajo):**
1. Paso 1: soltar 1–5 fotos del menú; consejos (luz, sin reflejos)
2. Paso 2: "Leyendo tu menú…" con progreso por foto (cola)
3. Paso 3: revisión en tabla: sección, nombre, precio, confianza (alta/media/baja); editar en línea; casillas para elegir
4. Botones "Descartar" · "Crear N productos como borrador"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Soltar fotos | Zona de soltar | Arrastra fotos de tu menú | Soltar | Paso 2 |
| Fila detectada | Fila editable | Pan de yuca · $0,35 · Alta | Editar | — |
| Crear borradores | Botón primario | Crear 18 productos como borrador | Clic | MER-08 con banner de borradores |
| Descartar | Botón secundario | Descartar | Clic | MER-08 |

**Estados:**
- Foto ilegible: "No pudimos leer esta foto" + reintentar
- Procesando en segundo plano: se puede salir y llega una notificación

**Enlaces entrantes en el prototipo:** MER-01, MER-08

---

### MER-11 · Inventario

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Controlar el stock de productos con cantidad limitada.

**Se llega desde:** Barra lateral

**Datos:** inventory-service.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Tabla: producto, stock actual, mínimo, estado (OK/Bajo/Agotado), ajustar
3. Filtro "Solo stock bajo"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Ajustar | Stepper / input | ± cantidad | Editar | Guarda |
| Solo stock bajo | Chip | Stock bajo | Clic | Filtra |

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-12 · Reportes

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Entender cómo va el negocio.

**Se llega desde:** Barra lateral

**Datos:** reporting-service (GraphQL).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Selector de período (Hoy · 7 días · 30 días · personalizado) + Exportar
3. Bento: Ventas netas · Pedidos · Ticket promedio · Comisión pagada (plana)
4. Gráfico de ventas por día
5. Mapa de calor de horas pico (día × hora)
6. Top 10 productos
7. Calificación promedio y comentarios recientes

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Período | Segmentado | 7 días | Clic | Recalcula |
| Exportar | Botón secundario | Exportar PDF/CSV | Clic | Descarga |

**Estados:**
- Sin datos aún: "Tus reportes aparecerán con tus primeros pedidos"

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-13 · Facturación SRI

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Ver el estado de cada comprobante electrónico y del certificado.

**Se llega desde:** Barra lateral · Banner de certificado por vencer

**Datos:** billing-sri-acl (estados del proveedor, webhook invoice.authorized).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Tarjeta de certificado: titular, vence el 12/03/2027, días restantes, "Renovar firma"
3. Indicadores: Autorizados hoy · En cola · Rechazados
4. Tabla: # factura (001-001-000000123), pedido, cliente, total, estado (Autorizado/En cola/Rechazado), acciones (RIDE, XML, reenviar)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Renovar firma | Botón secundario | Subir nueva firma | Clic | Diálogo de subida .p12 |
| RIDE | Botón de ícono | aria-label "Descargar RIDE" | Clic | PDF |
| Reenviar | Botón de ícono | aria-label "Reenviar al cliente" | Clic | Toast "Enviado" |
| Rechazado | Fila | Motivo del SRI | Clic | Detalle con motivo y "Reintentar" |

**Estados:**
- Certificado por vencer (30/7/1 días): banner ámbar en todas las pantallas del comercio
- Certificado vencido: banner rojo; la tienda sigue vendiendo y las facturas quedan En cola

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-14 · Marca

**P1** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Aplicar el color y logo del comercio (marca blanca) sin romper la legibilidad.

**Se llega desde:** Barra lateral · MER-01 paso 4

**Datos:** Tema del tenant (auth-tenant); generación de escala y verificación de contraste.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Izquierda: logo (subir), color principal (selector + hex), resultado de contraste AA con explicación
3. Derecha: vista previa en vivo de CUS-06 (móvil) con su portada, botón y barra del carrito
4. Nota: "Los colores de estado del pedido y la tipografía no cambian"
5. Botón Guardar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Subir logo | Zona de soltar | Logo (PNG/SVG, cuadrado) | Soltar | Actualiza la vista previa |
| Color | Selector de color | #2563A8 | Elegir | Actualiza la vista previa y el contraste |
| Guardar | Botón primario | Guardar marca | Clic | Toast + caché del catálogo invalidada |

**Estados:**
- Contraste insuficiente: aviso "Usaremos un tono más oscuro en los botones" con muestra

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-15 · Horario y cobertura

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Definir cuándo y hasta dónde vende.

**Se llega desde:** MER-20

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Horario por día (abre/cierra, cerrado) + feriados
3. Mapa con radio de entrega editable + pedido mínimo + costo de envío
4. Tiempo de preparación base

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Radio | Control deslizante | 3 km | Arrastrar | Actualiza el círculo |
| Guardar | Botón primario | Guardar | Clic | Toast |

**Enlaces entrantes en el prototipo:** MER-20

---

### MER-16 · Repartidores propios

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Gestionar la flota propia del comercio.

**Se llega desde:** MER-20

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Código de invitación (copiar) + "Invitar por WhatsApp"
3. Tabla: repartidor, estado (En línea/Desconectado), viajes hoy, calificación
4. Preferencia: "Ofrecer primero a mi flota"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Copiar código | Botón | ESPIGA-7F2 | Clic | Copia |
| Quitar | Botón de texto | Quitar de mi flota | Clic | Confirmación |

**Enlaces entrantes en el prototipo:** MER-20

---

### MER-17 · Personal

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Dar acceso a cajeros con permisos limitados.

**Se llega desde:** MER-20

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Tabla: nombre, correo, rol (Dueño/Cajero), último acceso
3. Botón "Invitar" → correo + rol

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Invitar | Botón primario | Invitar | Clic | Diálogo |
| Rol | Select | Cajero | Cambiar | Guarda |

**Enlaces entrantes en el prototipo:** MER-20

---

### MER-18 · Automatizaciones

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Configurar el reporte diario por WhatsApp/Email (HU-03).

**Se llega desde:** MER-20 · MER-12

**Datos:** n8n workflow `daily-report` (23:00 hora local).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Tarjeta "Reporte diario de ventas": switch, hora (23:00), canal WhatsApp/Email, número/correo, vista previa del mensaje
3. Botón "Enviar prueba"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Activar | Switch | Reporte diario | Clic | Guarda |
| Enviar prueba | Botón secundario | Enviar prueba ahora | Clic | Toast "Enviado a +593…" |

**Enlaces entrantes en el prototipo:** MER-20

---

### MER-19 · Disputas

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Responder reclamos de clientes sobre sus pedidos.

**Se llega desde:** Barra lateral (contador) · Notificación

**Datos:** merchant-ops.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Lista: caso, pedido, motivo, estado, plazo de respuesta
3. Detalle: evidencia del cliente, foto de entrega, respuesta + adjuntar, "Aceptar reembolso" / "Responder"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Caso | Fila | #D-0193 · Falta un producto | Clic | Detalle |
| Responder | Botón primario | Enviar respuesta | Clic | Estado En revisión (admin) |

**Enlaces entrantes en el prototipo:** MER-02

---

### MER-20 · Configuración

**P2** · Rol: `MERCHANT_OWNER` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Agrupar ajustes del comercio y de la app de escritorio.

**Se llega desde:** Barra lateral

**Layout (de arriba abajo):**
1. Barra lateral 240 px: logo del comercio + "con BarrioMarket", Pedidos, Historial, Catálogo, Inventario, Reportes, Facturación SRI, Disputas, Marca, Ajustes; abajo estado Abierto/Pausado y usuario.
2. Secciones: Horario y cobertura · Impresora · Sonido de alerta (volumen, repetir) · Atajos de teclado (lista) · Repartidores propios · Personal · Automatizaciones · Cerrar sesión

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Horario y cobertura | Fila-enlace | Horario y cobertura | Clic | MER-15 |
| Impresora | Fila-enlace | Impresora | Clic | MER-06 |
| Repartidores propios | Fila-enlace | Repartidores propios | Clic | MER-16 |
| Personal | Fila-enlace | Personal | Clic | MER-17 |
| Automatizaciones | Fila-enlace | Automatizaciones | Clic | MER-18 |
| Cerrar sesión | Botón secundario | Cerrar sesión | Clic | SHR-02 |

**Enlaces entrantes en el prototipo:** MER-02, MER-06

---
