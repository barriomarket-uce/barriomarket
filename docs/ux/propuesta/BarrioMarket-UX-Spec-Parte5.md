# BarrioMarket — Especificación UX v0.1 · Parte 5: Administrador (web)

> Fichas generadas desde la fuente única de especificaciones. Convenciones, estados transversales, eventos y permisos: Parte 1. Prototipo visual: `BarrioMarket-Prototipo.html` (cada ID abre con `#ID`).

## Índice

| ID | Pantalla | Prioridad | Tipo |
|---|---|---|---|
| [ADM-01](#adm-01--panel global) | Panel global | P1 | Pantalla |
| [ADM-02](#adm-02--comercios) | Comercios | P1 | Pantalla |
| [ADM-03](#adm-03--detalle de comercio) | Detalle de comercio | P1 | Pantalla |
| [ADM-03.m1](#adm-03m1--suspender comercio (diálogo)) | Suspender comercio (diálogo) | P1 | Modal/sheet |
| [ADM-04](#adm-04--solicitudes de alta) | Solicitudes de alta | P2 | Pantalla |
| [ADM-05](#adm-05--repartidores) | Repartidores | P2 | Pantalla |
| [ADM-06](#adm-06--pedidos y auditoría) | Pedidos y auditoría | P1 | Pantalla |
| [ADM-07](#adm-07--comisiones y liquidaciones) | Comisiones y liquidaciones | P2 | Pantalla |
| [ADM-08](#adm-08--disputas) | Disputas | P1 | Pantalla |
| [ADM-09](#adm-09--detalle de disputa) | Detalle de disputa | P1 | Pantalla |
| [ADM-09.m1](#adm-09m1--confirmar resolución (diálogo)) | Confirmar resolución (diálogo) | P1 | Modal/sheet |
| [ADM-10](#adm-10--revisión de fotos ia) | Revisión de fotos IA | P2 | Pantalla |
| [ADM-11](#adm-11--usuarios y roles) | Usuarios y roles | P2 | Pantalla |
| [ADM-12](#adm-12--salud de la plataforma) | Salud de la plataforma | P2 | Pantalla |
| [ADM-13](#adm-13--registro de acciones) | Registro de acciones | P2 | Pantalla |

---

## Administrador (web)

### ADM-01 · Panel global

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Ver de un vistazo la salud del negocio y lo que requiere atención.

**Se llega desde:** SHR-06 · Barra lateral

**Datos:** reporting-service + merchant-ops (contadores) + Prometheus (estado).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Cabecera "Panel" + período (Hoy/7 días)
3. Bento: Pedidos hoy · GMV · Comercios activos · Repartidores en línea (KPIs) · Disputas abiertas (tarjeta de acción) · Solicitudes pendientes · Fotos en revisión · Salud de la plataforma (semáforo por servicio) · Gráfico de pedidos por hora · Top comercios

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Disputas abiertas | Tarjeta-enlace | 7 abiertas · 2 vencen hoy | Clic | ADM-08 |
| Solicitudes | Tarjeta-enlace | 3 comercios · 5 repartidores | Clic | ADM-04 |
| Fotos en revisión | Tarjeta-enlace | 4 fotos | Clic | ADM-10 |
| Salud | Tarjeta-enlace | 15/16 servicios OK | Clic | ADM-12 |
| Top comercio | Fila-enlace | La Espiga · 38 pedidos | Clic | ADM-03 |
| Barra lateral | Navegación | Comercios · Repartidores · Pedidos · Disputas… | Clic | ADM-02 · ADM-05 · ADM-06 · ADM-08 · ADM-07 · ADM-11 · ADM-13 |

**Enlaces entrantes en el prototipo:** SHR-01, SHR-06, SHR-08

---

### ADM-02 · Comercios

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Listar y filtrar todos los comercios.

**Se llega desde:** Barra lateral · ADM-01

**Datos:** auth-tenant (tenants) + billing (certificado).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Cabecera + búsqueda + filtros (estado, categoría, certificado por vencer)
3. Tabla: comercio (logo+nombre), RUC, categoría, estado (Activo/Pausado/Suspendido), pedidos 30 d, comisión, certificado SRI (vence), acciones

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Fila | Fila de tabla | La Espiga | Clic | ADM-03 |
| Filtro certificado | Chip | Certificado por vencer | Clic | Filtra |
| Nuevo comercio | Botón primario | Invitar comercio | Clic | Diálogo: correo del dueño → envía invitación (MER-01) |

**Enlaces entrantes en el prototipo:** ADM-01, ADM-03

---

### ADM-03 · Detalle de comercio

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Revisar y administrar un comercio.

**Se llega desde:** ADM-02 · ADM-01

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Cabecera: logo, nombre, estado, botones Pausar · Suspender
3. Pestañas: Resumen (KPIs, calificación) · Datos (RUC, dirección, contacto) · Comisión (plana %/tarifa fija, historial) · Facturación (certificado, comprobantes rechazados) · Pedidos (tabla) · Disputas

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Suspender | Botón destructivo | Suspender comercio | Clic | ADM-03.m1 |
| Pestaña Pedidos → fila | Fila | #4825 | Clic | ADM-06 |
| Editar comisión | Botón secundario | Editar comisión | Clic | Diálogo con nuevo valor y fecha de vigencia |
| Volver | Enlace | ← Comercios | Clic | ADM-02 |

**Enlaces entrantes en el prototipo:** ADM-01, ADM-02, ADM-03.m1

---

### ADM-03.m1 · Suspender comercio (diálogo)

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900 · **modal/sheet** sobre ADM-03

**Objetivo.** Suspender con motivo y registro de auditoría.

**Se llega desde:** ADM-03

**Layout (de arriba abajo):**
1. Modal 480
2. "¿Suspender La Espiga?"
3. Motivo (obligatorio)
4. Texto: "La tienda dejará de aparecer y no recibirá pedidos."
5. Botones Cancelar · Suspender

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cancelar | Botón secundario | Cancelar | Clic | ADM-03 |
| Suspender | Botón destructivo | Suspender | Clic | ADM-03 con estado Suspendido + entrada en ADM-13 |

**Enlaces entrantes en el prototipo:** ADM-03

---

### ADM-04 · Solicitudes de alta

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Aprobar comercios y repartidores revisando documentos.

**Se llega desde:** ADM-01 · Barra lateral

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Pestañas Comercios · Repartidores
3. Lista a la izquierda; a la derecha el detalle con documentos (visor de imagen) y checklist
4. Botones Rechazar (con motivo) · Aprobar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Solicitud | Fila | Jorge M. · Moto | Clic | Detalle |
| Aprobar | Botón primario | Aprobar | Clic | Notifica al usuario (CUR-01 → CUR-02) |
| Rechazar | Botón destructivo | Rechazar | Clic | Diálogo de motivo |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-05 · Repartidores

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Ver la flota y su estado.

**Se llega desde:** Barra lateral

**Datos:** fleet-dispatch-engine (estado en línea) + auth-tenant.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Mapa pequeño con repartidores en línea
3. Tabla: nombre, vehículo, flota, estado, viajes 7 d, calificación, documentos

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Fila | Fila | Jorge M. | Clic | Panel lateral con detalle y "Suspender" |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-06 · Pedidos y auditoría

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Encontrar cualquier pedido y ver su historia completa de eventos.

**Se llega desde:** Barra lateral · ADM-03 · ADM-09

**Datos:** order-query + eventos (Kafka `order-events`) + tracking (DynamoDB) + payment.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Búsqueda por #pedido, cliente, comercio; filtros de estado y fecha
3. Tabla de pedidos
4. Detalle (panel ancho): resumen, pagos y reembolsos, línea de tiempo de eventos con hora exacta y servicio emisor, ruta GPS en mapa, factura, disputas relacionadas

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Fila | Fila | #4825 · La Espiga · Entregado | Clic | Abre el detalle |
| Reembolsar | Botón destructivo | Reembolsar | Clic | Diálogo total/parcial con motivo |
| Ver disputa | Enlace | Disputa #D-0193 | Clic | ADM-09 |

**Enlaces entrantes en el prototipo:** ADM-01, ADM-03, ADM-09

---

### ADM-07 · Comisiones y liquidaciones

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Calcular lo que cobra la plataforma y lo que se liquida a cada comercio.

**Se llega desde:** Barra lateral

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Período + exportar
3. KPIs: GMV · Comisiones · A liquidar · Efectivo pendiente de repartidores
4. Tabla por comercio: ventas, comisión, liquidación, estado (Pendiente/Pagado)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Marcar pagado | Botón | Marcar como pagado | Clic | Confirmación |
| Exportar | Botón secundario | Exportar CSV | Clic | Descarga |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-08 · Disputas

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Atender reclamos por prioridad y plazo.

**Se llega desde:** ADM-01 · Barra lateral

**Datos:** merchant-ops; escalado por n8n `dispute-escalation`.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Pestañas Abiertas · En revisión · Resueltas
3. Tabla: caso, pedido, comercio, cliente, motivo, monto, prioridad, vence en, asignado

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Caso | Fila | #D-0193 · Falta un producto · vence en 3 h | Clic | ADM-09 |
| Asignarme | Botón de texto | Asignarme | Clic | Asigna |

**Enlaces entrantes en el prototipo:** ADM-01, ADM-09.m1

---

### ADM-09 · Detalle de disputa

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Resolver con toda la evidencia en una sola vista.

**Se llega desde:** ADM-08 · ADM-06

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Cabecera: caso, estado, plazo
3. Columna izquierda: reclamo del cliente (motivo, ítems, fotos, texto) y respuesta del comercio
4. Columna derecha: foto de entrega con resultado IA, ruta GPS y hora de entrega, resumen del pedido
5. Conversación interna
6. Pie: Rechazar reclamo · Reembolso parcial · Reembolso total

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Ver pedido | Enlace | Ver pedido #4825 | Clic | ADM-06 |
| Reembolso parcial | Botón secundario | Reembolso parcial | Clic | ADM-09.m1 |
| Reembolso total | Botón primario | Reembolso total | Clic | ADM-09.m1 |
| Rechazar reclamo | Botón destructivo | Rechazar reclamo | Clic | ADM-09.m1 |

**Enlaces entrantes en el prototipo:** ADM-06, ADM-08, ADM-09.m1

---

### ADM-09.m1 · Confirmar resolución (diálogo)

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900 · **modal/sheet** sobre ADM-09

**Objetivo.** Confirmar la resolución y el mensaje a las partes.

**Se llega desde:** ADM-09

**Layout (de arriba abajo):**
1. Modal 520
2. Resumen de la decisión y monto
3. Mensaje al cliente (editable, con plantilla)
4. Botones Cancelar · Confirmar

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Confirmar | Botón primario | Confirmar resolución | Clic | ADM-08 con el caso en Resueltas |
| Cancelar | Botón secundario | Cancelar | Clic | ADM-09 |

**Enlaces entrantes en el prototipo:** ADM-09

---

### ADM-10 · Revisión de fotos IA

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Decidir las fotos que la IA marcó "En revisión".

**Se llega desde:** ADM-01 · Barra lateral

**Datos:** ai-vision-service (NEEDS_REVIEW).

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Cuadrícula de fotos con pedido, repartidor, motivo de la IA ("no se ve el paquete")
3. Al seleccionar: foto grande + botones Rechazar · Aprobar (atajos ← →)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Aprobar | Botón primario + kbd → | Aprobar | Clic / → | Siguiente foto |
| Rechazar | Botón destructivo + kbd ← | Rechazar | Clic / ← | Abre disputa automática |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-11 · Usuarios y roles

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Buscar cualquier usuario y gestionar su rol o bloqueo.

**Se llega desde:** Barra lateral

**Datos:** Cognito + auth-tenant.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Búsqueda
3. Tabla: nombre, correo, rol, tenant, MFA, estado, último acceso
4. Panel: cambiar rol, bloquear, forzar cierre de sesión

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Usuario | Fila | maria.p@… | Clic | Panel de usuario |
| Bloquear | Botón destructivo | Bloquear | Clic | Confirmación + ADM-13 |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-12 · Salud de la plataforma

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Saber si algo está caído durante la demo y dónde mirar.

**Se llega desde:** ADM-01 · Barra lateral

**Datos:** Prometheus (up, SLOs: dispatch_assignment_seconds, tracking_e2e_latency_ms, billing_invoice_submit_seconds), lag de Kafka, DLQ de RabbitMQ.

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Semáforo de los 16 servicios
3. Tarjetas SLO: Asignación p99 < 1 s · Tracking p95 < 300 ms · Proyección p95 < 500 ms · Factura
4. Lag de Kafka y DLQ
5. Botones "Abrir Grafana" · "Abrir Sentry"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Abrir Grafana | Botón secundario | Abrir Grafana | Clic | Nueva pestaña |
| Servicio | Fila | fleet-dispatch-engine · OK | Clic | Detalle con réplicas y latencias |

**Enlaces entrantes en el prototipo:** ADM-01

---

### ADM-13 · Registro de acciones

**P2** · Rol: `GLOBAL_ADMIN` · Plataforma: Desktop ≥ 1280 · Frame base 1440×900

**Objetivo.** Auditar quién hizo qué en el backoffice.

**Se llega desde:** Barra lateral

**Layout (de arriba abajo):**
1. Barra lateral 240 px: BarrioMarket Admin, Panel, Comercios, Repartidores, Solicitudes, Pedidos, Disputas, Fotos IA, Comisiones, Usuarios, Salud, Registro; abajo usuario + MFA activo.
2. Tabla: fecha, admin, acción, objeto, motivo, IP; filtros

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Fila | Fila | Suspendió La Espiga | Clic | Detalle del cambio (antes/después) |

**Enlaces entrantes en el prototipo:** ADM-01, ADM-03.m1, ADM-11

---
