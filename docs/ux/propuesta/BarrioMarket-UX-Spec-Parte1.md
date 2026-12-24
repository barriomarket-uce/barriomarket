# BarrioMarket — Especificación de Experiencia (UX)

**Versión:** v0.1 (borrador de trabajo)
**Parte 1 de 5:** Estructura, inventario de pantallas, mapas de navegación y flujos transversales
**Base:** Documento de visión (actores, HU-01/02/03), `requirements.md` (REQ-03, REQ-05, REQ-20, REQ-23, REQ-25), `PROGRESS.md` (16 microservicios) y la propuesta de línea de diseño "Flat cálido" (30/11/2026).

> Propósito: describir **qué ve el usuario, qué puede tocar y a dónde lo lleva cada interacción** en las 5 apps, con el detalle suficiente para que después se generen en Figma (con la línea de diseño) todas las pantallas, sus variantes de estado y los enlaces del prototipo.

---

## 0. Qué necesita este documento para que Figma pueda construirse sin adivinar

| # | Pieza | Para qué sirve en Figma | Dónde queda |
|---|---|---|---|
| 1 | Inventario de pantallas con ID único | Una página/frame por ID; nombres estables | Parte 1 (este documento) |
| 2 | Mapas de navegación por app | Enlaces del prototipo (flows) | Parte 1 |
| 3 | Flujo de punta a punta entre apps | Prototipo de la demo final | Parte 1 |
| 4 | Estados transversales (carga, vacío, error, offline, 403) | Variantes de cada frame | Parte 1 |
| 5 | Mapa de eventos en tiempo real → qué ve cada actor | Toasts, banners y cambios de estado | Parte 1 |
| 6 | Ficha detallada por pantalla (layout, elementos, interacción → destino, datos, estados, permisos) | El contenido de cada frame | Partes 2–5 |
| 7 | Catálogo de componentes y variantes | Biblioteca de componentes de Figma | Parte 5 |
| 8 | Textos (microcopy) y tono | Copys reales, no lorem ipsum | Dentro de cada ficha |
| 9 | Breakpoints y adaptación por plataforma | Frames móvil / tablet / desktop | Sección 4 + fichas |
| 10 | Matriz de permisos por rol | Qué se oculta o se bloquea | Sección 9 |

**Plan de partes**
- **Parte 1:** este documento.
- **Parte 2:** fichas de la app Cliente (web + móvil).
- **Parte 3:** fichas de la app Repartidor.
- **Parte 4:** fichas de la app Comercio (desktop).
- **Parte 5:** fichas del Admin, el catálogo de componentes y una guía de construcción en Figma (páginas, nombres, variantes y prototipo).

---

## 1. Decisiones abiertas (necesito tu visto bueno)

Cada una trae mi recomendación. Las fichas de la Parte 2 en adelante asumen la recomendación mientras no digas lo contrario.

| ID | Decisión | Opciones | Recomendación |
|---|---|---|---|
| D-01 | ¿La app Cliente es un **marketplace** (todas las tiendas en una app) o una **app por comercio** (marca blanca pura)? | A) Marketplace BarrioMarket con página de tienda que adopta el color y el logo del comercio · B) Una app por tenant · C) Ambas (marketplace + link directo a la tienda) | **C con alcance de A:** marketplace, y cada tienda tiene un enlace directo (`/t/<slug>`) que abre su página con su marca. Cumple la marca blanca sin construir N apps. |
| D-02 | ¿Dónde gestiona el comercio su catálogo: en el panel de Strapi o dentro de la app Comercio? | A) Strapi admin · B) Pantallas propias que usan Strapi por detrás | **B:** el comercio nunca ve Strapi; Strapi queda como backend headless (coherente con la visión: "interfaz pulida y amigable"). |
| D-03 | Pagos cripto | A) Incluir en la demo · B) Diseñar la pantalla pero dejarla en P2 | **B:** fiat (tarjeta en sandbox y efectivo contra entrega) en P0; cripto se diseña como opción "Próximamente" o P2. |
| D-04 | ¿Hay efectivo contra entrega? | Sí / No | **Sí:** es muy común en barrios de Quito; afecta al repartidor (cobro) y a la factura. |
| D-05 | Repartidores: ¿independientes, propios del comercio o ambos? | — | **Ambos** (lo dice la visión). En la UI del repartidor solo cambia un indicador "Flota de La Espiga" vs "Independiente". |
| D-06 | ¿El comercio tiene personal además del dueño? | A) Solo dueño · B) Dueño + cajero | **B, en P2:** rol `MERCHANT_STAFF` que solo ve pedidos, sin reportes ni facturación. |
| D-07 | Idioma de la interfaz | Español / bilingüe | **Español (es-EC)** en P0; los textos se escriben como claves i18n para añadir inglés después. |
| D-08 | Calificaciones | Calificar comercio y repartidor / Solo uno / Nada | **Ambos, 1 toque cada uno (P1)**; alimenta disputas y métricas. |
| D-09 | Alcance de la demo final | Todo / Solo P0 | **P0 completo + P1 en Figma**; en código, P0 (ver sección 3). |

---

## 2. Actores, apps y plataformas

| Actor | Rol JWT (claim `role`) | App | Plataforma | Tecnología |
|---|---|---|---|---|
| Cliente final | `CUSTOMER` | `web-customer` / `mobile-customer` | Web + iOS/Android | Next.js / Flutter |
| Repartidor | `COURIER` | `mobile-courier` | iOS/Android | Flutter |
| Dueño del comercio | `MERCHANT_OWNER` | `desktop-merchant` | Windows/macOS (Electron); también abre en el navegador | Electron + React |
| Personal del comercio | `MERCHANT_STAFF` (P2) | `desktop-merchant` | Igual | Igual |
| Administrador global | `GLOBAL_ADMIN` | `web-admin` | Web desktop | Next.js |

Todas las llamadas pasan por Kong → `bff-graphql` (GraphQL), con WebSockets para tiempo real (cliente y comercio) y MQTT para el repartidor.

---

## 3. Convenciones

- **IDs de pantalla:** `SHR-` compartidas, `CUS-` cliente, `CUR-` repartidor, `MER-` comercio, `ADM-` admin. Los modales y sheets llevan sufijo: `CUS-08.m1`.
- **Prioridad:**
  - **P0:** imprescindible para la demo de punta a punta (HU-01, HU-02 y el pedido completo).
  - **P1:** completa el producto y se diseña en Figma.
  - **P2:** se diseña si hay tiempo; no se implementa.
- **Nombres en Figma:** `CUS-03 · Home`, con variantes `estado=default | carga | vacío | error | offline` y `tema=claro | oscuro`.
- **Tamaños base:** móvil 390×844, tablet 834×1194, desktop 1440×900 (comercio y admin, mínimo 1280).

---

## 4. Plataformas y breakpoints

| App | Breakpoints | Notas |
|---|---|---|
| Cliente web | < 640 móvil (igual que la app) · 640–1024 tablet · ≥ 1024 desktop (nav superior, carrito como panel lateral) | Mismas pantallas que la app móvil; en desktop, detalle de producto y carrito son paneles, no pantallas. |
| Cliente móvil | 390 base | Navegación inferior de 4 pestañas. |
| Repartidor | 390 base, solo vertical | Oscuro por defecto; botones ≥ 56 px, acción principal 64 px. |
| Comercio | ≥ 1280 | Barra lateral fija; modales para acciones rápidas; atajos de teclado. |
| Admin | ≥ 1280 | Barra lateral; tablas densas (filas de 40 px). |

---

## 5. Inventario de pantallas

### 5.1 Compartidas (todas las apps)

| ID | Pantalla | Qué resuelve | Prioridad | Origen |
|---|---|---|---|---|
| SHR-01 | Arranque (splash) | Logo + verificación de sesión → home o login | P0 | — |
| SHR-02 | Iniciar sesión | Correo + contraseña; enlace a registro y a recuperar | P0 | REQ-05, REQ-23 |
| SHR-03 | Crear cuenta | Cliente y repartidor (el comercio entra por invitación u onboarding) | P1 | auth-tenant |
| SHR-04 | Verificar código | OTP de 6 dígitos por correo/SMS | P1 | Cognito |
| SHR-05 | Recuperar contraseña | Correo → código → nueva contraseña | P1 | Cognito |
| SHR-06 | Segundo factor (MFA) | Código TOTP, obligatorio para `GLOBAL_ADMIN` | P1 | REQ-23 |
| SHR-07 | Sin conexión / error global | Pantalla completa cuando no hay red al arrancar o hay un 5xx persistente | P1 | — |
| SHR-08 | Acceso denegado | Rol sin permiso (403): explica y ofrece cerrar sesión | P1 | REQ-03 (E2E de accesos denegados) |

### 5.2 Cliente (web + móvil) — 24 pantallas

| ID | Pantalla | Qué resuelve | Prioridad | Servicio |
|---|---|---|---|---|
| CUS-01 | Bienvenida (3 láminas) | Propuesta de valor: "del barrio, comisión justa" | P2 | — |
| CUS-02 | Elegir dirección | Mapa con pin + búsqueda; define la zona de cobertura | P0 | catalog / fleet (cobertura) |
| CUS-03 | Inicio (bento) | Pedido en curso, favoritos, promos, categorías, tiendas cerca | P0 | bff |
| CUS-04 | Búsqueda | Tiendas y productos, historial de búsqueda | P1 | catalog |
| CUS-05 | Listado por categoría | Tiendas de una categoría con filtros (abierto, tiempo, envío) | P1 | catalog |
| CUS-06 | Tienda | Página del comercio **con su marca**; menú por secciones | P0 | catalog (Strapi) |
| CUS-07 | Detalle de producto (sheet) | Foto, descripción, opciones, cantidad, nota | P0 | catalog / inventory |
| CUS-08 | Carrito | Ítems de **una sola tienda**, cantidades, subtotal | P0 | order-command |
| CUS-09 | Checkout | Dirección, pago, datos de factura, resumen | P0 | order-command / payment |
| CUS-10 | Pago | Procesando → aprobado / rechazado; efectivo sin este paso | P0 (cripto P2) | payment |
| CUS-11 | Pedido enviado | Esperando que el comercio acepte (con tiempo límite) | P0 | order-query (WS) |
| CUS-12 | Seguimiento en vivo | Mapa + glass, línea de estados, repartidor, llamar/chat | P0 | tracking (WS) — HU-02 |
| CUS-13 | Pedido entregado | Confirmación, foto de entrega, calificar comercio y repartidor | P1 | order-query / ai-vision |
| CUS-14 | Mis pedidos | Historial con estado | P1 | order-query |
| CUS-15 | Detalle de pedido | Ítems, totales, línea de tiempo, factura (RIDE PDF) | P1 | order-query / billing |
| CUS-16 | Reportar un problema | Motivo, fotos, descripción → abre disputa | P1 | merchant-ops / n8n (`dispute-escalation`) |
| CUS-17 | Favoritos | Tiendas y "repetir pedido" | P2 | — |
| CUS-18 | Promos y puntos | Puntos de fidelización por comercio | P2 | — |
| CUS-19 | Perfil | Accesos a direcciones, pagos, facturación, ajustes, cerrar sesión | P1 | auth-tenant |
| CUS-20 | Mis direcciones | Lista + agregar/editar (abre CUS-02) | P1 | auth-tenant |
| CUS-21 | Métodos de pago | Tarjetas guardadas (sandbox) | P2 | payment |
| CUS-22 | Datos de facturación | Cédula/RUC, razón social, correo; o "Consumidor final" | P1 | billing-sri-acl |
| CUS-23 | Notificaciones | Centro de avisos del pedido y promos | P2 | notification |
| CUS-24 | Ajustes | Tema claro/oscuro/sistema, notificaciones, idioma | P2 | — |

### 5.3 Repartidor (móvil) — 14 pantallas

| ID | Pantalla | Qué resuelve | Prioridad | Servicio |
|---|---|---|---|---|
| CUR-01 | Alta y documentos | Datos, vehículo, placa, licencia (foto); estado "en revisión" | P1 | auth-tenant / admin |
| CUR-02 | Permisos | Ubicación siempre, notificaciones, cámara; explica por qué | P0 | — |
| CUR-03 | Inicio (mapa) | Interruptor En línea/Desconectado, ganancias del día, zona | P0 | fleet (MQTT) |
| CUR-04 | Nueva oferta | Cuenta regresiva, retiro → entrega, monto, distancia; aceptar/rechazar | P0 | fleet — HU-01 |
| CUR-05 | Rumbo al comercio | Navegación, "Llegué al comercio" | P0 | tracking (MQTT GPS) |
| CUR-06 | Retiro en el comercio | Lista de ítems, código del pedido, "Confirmar retiro" | P0 | order-command |
| CUR-07 | Rumbo al cliente | Navegación, llamar al cliente, notas de entrega, cobro si es efectivo | P0 | tracking — HU-02 |
| CUR-08 | Entrega con foto | Cámara → foto → verificación IA (Verificada / En revisión / Rechazada) | P0 | ai-vision — REQ-25 |
| CUR-09 | Entrega completada | Resumen del viaje y ganancia; "Seguir en línea" | P0 | fleet |
| CUR-10 | Reportar incidencia | Cliente no responde, dirección incorrecta, pedido dañado, accidente | P1 | merchant-ops |
| CUR-11 | Ganancias | Día / semana, viajes, efectivo por entregar | P1 | reporting |
| CUR-12 | Historial de viajes | Lista con detalle | P2 | order-query |
| CUR-13 | Perfil y vehículo | Datos, documentos, flota (propia/independiente) | P2 | auth-tenant |
| CUR-14 | Sin señal | Banner persistente + cola local de posiciones; reintento automático | P1 | tracking |

### 5.4 Comercio (desktop) — 20 pantallas

| ID | Pantalla | Qué resuelve | Prioridad | Servicio |
|---|---|---|---|---|
| MER-01 | Alta del comercio (asistente) | RUC, datos, firma electrónica (.p12) para el SRI, horario, zona, marca | P1 | auth-tenant / billing / n8n (`tenant-onboarding`) |
| MER-02 | Pedidos en vivo (bento) | Pedido nuevo destacado, columnas Preparando / Listos, indicadores | P0 | order-query (WS) |
| MER-03 | Detalle de pedido (panel lateral) | Ítems, notas, cliente, línea de tiempo, acciones | P0 | order-query |
| MER-04 | Rechazar pedido (modal) | Motivo obligatorio (sin stock, cerrado, otro) | P0 | order-command |
| MER-05 | Ajustar tiempo de preparación (modal) | +5 / +10 / +15 min; avisa al cliente | P1 | order-command |
| MER-06 | Ticket e impresora | Vista previa 58/80 mm, impresora configurada, reimprimir | P1 | Electron (TCP/IP) |
| MER-07 | Historial de pedidos | Tabla con filtros, búsqueda, exportar | P1 | order-query |
| MER-08 | Catálogo | Productos por sección, disponible/agotado con un clic | P0 | catalog |
| MER-09 | Editor de producto | Nombre, precio, foto, opciones, impuestos (IVA) | P1 | catalog / Strapi |
| MER-10 | Importar menú con IA | Subir foto del menú → borradores → revisar y publicar | P1 | ai-vision (OCR) — REQ-25 |
| MER-11 | Inventario | Stock por producto, alertas de bajo stock | P2 | inventory |
| MER-12 | Reportes | Ventas, pedidos, horas pico, productos top; exportar | P1 | reporting |
| MER-13 | Facturación SRI | Comprobantes (Autorizado / En cola / Rechazado), RIDE, certificado y su vencimiento | P1 | billing-sri-acl / n8n (`certificate-expiry`) |
| MER-14 | Marca | Color, logo, vista previa con validación de contraste | P1 | auth-tenant (tema) |
| MER-15 | Horario y cobertura | Horario por día, pausa temporal, radio/zona en mapa | P2 | merchant-ops |
| MER-16 | Repartidores propios | Invitar repartidores a su flota, estado | P2 | fleet |
| MER-17 | Personal | Invitar cajeros (`MERCHANT_STAFF`) | P2 | auth-tenant |
| MER-18 | Automatizaciones | Reporte diario 23:00 por WhatsApp/Email: número, activar | P2 | n8n — HU-03 |
| MER-19 | Disputas | Reclamos sobre sus pedidos, responder con evidencia | P2 | merchant-ops |
| MER-20 | Configuración | Sonido de alerta, atajos, impresora, cerrar sesión | P2 | Electron |

### 5.5 Administrador (web) — 13 pantallas (+ SHR-02/SHR-06)

| ID | Pantalla | Qué resuelve | Prioridad | Servicio |
|---|---|---|---|---|
| ADM-01 | Panel global (bento) | Pedidos de hoy, GMV, comercios activos, repartidores en línea, disputas abiertas, salud | P1 | reporting |
| ADM-02 | Comercios | Tabla con estado, comisión, certificado SRI | P1 | auth-tenant |
| ADM-03 | Detalle de comercio | Datos, plan/comisión plana, suspender, historial | P1 | auth-tenant / merchant-ops |
| ADM-04 | Solicitudes de alta | Aprobar/rechazar comercios y repartidores (documentos) | P2 | auth-tenant |
| ADM-05 | Repartidores | Tabla, documentos, estado, flota | P2 | fleet |
| ADM-06 | Pedidos y auditoría | Búsqueda por ID, línea de tiempo completa con eventos | P1 | order-query |
| ADM-07 | Comisiones y liquidaciones | Por comercio y período | P2 | payment / reporting |
| ADM-08 | Disputas (cola) | Abiertas / en revisión / resueltas, prioridad | P1 | merchant-ops |
| ADM-09 | Detalle de disputa | Evidencia (fotos, foto IA, GPS), conversación, resolución (reembolso total/parcial, rechazar) | P1 | merchant-ops / payment |
| ADM-10 | Revisión de fotos IA | Cola de fotos `NEEDS_REVIEW`: aprobar/rechazar | P2 | ai-vision |
| ADM-11 | Usuarios y roles | Buscar usuarios, cambiar rol, bloquear | P2 | auth-tenant |
| ADM-12 | Salud de la plataforma | Estado por servicio, latencias SLO; enlaces a Grafana | P2 | observabilidad |
| ADM-13 | Registro de acciones | Quién hizo qué (auditoría de admin) | P2 | auth-tenant |

### 5.6 Resumen

| App | Total | P0 | P1 | P2 |
|---|---|---|---|---|
| Compartidas | 8 | 2 | 6 | 0 |
| Cliente | 24 | 9 | 9 | 6 |
| Repartidor | 14 | 8 | 4 | 2 |
| Comercio | 20 | 4 | 9 | 7 |
| Admin | 13 | 0 | 6 | 7 |
| **Total** | **79** | **23** | **34** | **22** |

A eso se suman 5 diálogos propios (`CUS-03.m1`, `CUS-08.m1`, `CUS-12.m1`, `ADM-03.m1`, `ADM-09.m1`): en total, **84 frames en Figma** sin contar las variantes de estado.

---

## 6. Mapas de navegación

> Notación: `-->` es navegación al tocar; `-.->` es un cambio automático (evento en tiempo real o resultado).

### 6.1 Cliente

```mermaid
flowchart TD
  SHR01[SHR-01 Arranque] -->|sin sesión| SHR02[SHR-02 Login]
  SHR01 -->|con sesión y sin dirección| CUS02[CUS-02 Elegir dirección]
  SHR01 -->|con sesión| CUS03[CUS-03 Inicio]
  SHR02 --> SHR03[SHR-03 Crear cuenta] --> SHR04[SHR-04 Verificar código] --> CUS02
  CUS02 --> CUS03
  CUS03 -->|buscar| CUS04[CUS-04 Búsqueda]
  CUS03 -->|categoría| CUS05[CUS-05 Categoría]
  CUS03 -->|tarjeta de tienda| CUS06[CUS-06 Tienda]
  CUS03 -->|tarjeta pedido en curso| CUS12[CUS-12 Seguimiento]
  CUS04 --> CUS06
  CUS05 --> CUS06
  CUS06 -->|producto| CUS07[CUS-07 Producto sheet]
  CUS07 -->|agregar| CUS06
  CUS06 -->|barra del carrito| CUS08[CUS-08 Carrito]
  CUS08 --> CUS09[CUS-09 Checkout]
  CUS09 -->|tarjeta| CUS10[CUS-10 Pago]
  CUS09 -->|efectivo| CUS11[CUS-11 Pedido enviado]
  CUS10 -.->|aprobado| CUS11
  CUS10 -.->|rechazado| CUS09
  CUS11 -.->|comercio acepta| CUS12
  CUS11 -.->|comercio rechaza| CUS15[CUS-15 Detalle de pedido]
  CUS12 -.->|entregado| CUS13[CUS-13 Entregado]
  CUS13 --> CUS03
  CUS13 -->|algo salió mal| CUS16[CUS-16 Reportar]
  CUS03 -->|pestaña Pedidos| CUS14[CUS-14 Mis pedidos] --> CUS15
  CUS15 --> CUS16
  CUS03 -->|pestaña Perfil| CUS19[CUS-19 Perfil]
  CUS19 --> CUS20[CUS-20 Direcciones] --> CUS02
  CUS19 --> CUS21[CUS-21 Pagos]
  CUS19 --> CUS22[CUS-22 Facturación]
  CUS19 --> CUS24[CUS-24 Ajustes]
```

**Navegación inferior (móvil):** Inicio (CUS-03) · Buscar (CUS-04) · Pedidos (CUS-14) · Perfil (CUS-19). El carrito no es pestaña: aparece como **barra flotante** cuando tiene ítems.

### 6.2 Repartidor

```mermaid
flowchart TD
  SHR02[SHR-02 Login] --> CUR02[CUR-02 Permisos] --> CUR03[CUR-03 Inicio mapa]
  SHR02 --> SHR03[SHR-03 Crear cuenta] --> CUR01[CUR-01 Alta y documentos]
  CUR01 -.->|aprobado por admin| CUR02
  CUR03 -->|En línea| CUR03
  CUR03 -.->|oferta MQTT| CUR04[CUR-04 Nueva oferta]
  CUR04 -->|aceptar| CUR05[CUR-05 Rumbo al comercio]
  CUR04 -->|rechazar o expira| CUR03
  CUR05 -->|llegué| CUR06[CUR-06 Retiro]
  CUR06 -->|confirmar retiro| CUR07[CUR-07 Rumbo al cliente]
  CUR07 -->|llegué| CUR08[CUR-08 Foto de entrega]
  CUR08 -.->|verificada| CUR09[CUR-09 Completada]
  CUR08 -.->|en revisión| CUR09
  CUR08 -.->|rechazada| CUR08
  CUR09 --> CUR03
  CUR05 & CUR06 & CUR07 -->|incidencia| CUR10[CUR-10 Incidencia]
  CUR03 -->|menú| CUR11[CUR-11 Ganancias]
  CUR03 -->|menú| CUR12[CUR-12 Historial]
  CUR03 -->|menú| CUR13[CUR-13 Perfil]
```

**Regla del repartidor:** durante un viaje (CUR-05 a CUR-08) no hay navegación libre; solo la acción del paso, "Incidencia" y llamar. Así se cumple "una tarea por pantalla".

### 6.3 Comercio

```mermaid
flowchart TD
  SHR02[SHR-02 Login] -->|primer ingreso| MER01[MER-01 Alta asistente] --> MER02
  SHR02 --> MER02[MER-02 Pedidos en vivo]
  MER02 -.->|OrderCreated por WS + sonido| MER02
  MER02 -->|clic en pedido| MER03[MER-03 Detalle panel]
  MER03 -->|Aceptar A| MER02
  MER03 -->|Rechazar R| MER04[MER-04 Rechazar modal] --> MER02
  MER03 -->|Tiempo| MER05[MER-05 Ajustar tiempo] --> MER03
  MER03 -->|Imprimir P| MER06[MER-06 Ticket]
  MER03 -->|Listo para retiro| MER02
  SB{{Barra lateral}} --> MER02 & MER07[MER-07 Historial] & MER08[MER-08 Catálogo] & MER12[MER-12 Reportes] & MER13[MER-13 Facturación] & MER14[MER-14 Marca] & MER20[MER-20 Configuración]
  MER08 --> MER09[MER-09 Editor producto]
  MER08 --> MER10[MER-10 Importar con IA] -.->|borradores| MER08
  MER07 --> MER03
```

**Atajos globales (comercio):**
- `A` acepta el pedido seleccionado.
- `R` lo rechaza.
- `P` imprime.
- `L` lo marca listo para retiro.
- `1`–`9` seleccionan un pedido de la cola.
- `/` lleva a la búsqueda.
- `Esc` cierra el panel.

### 6.4 Admin

```mermaid
flowchart TD
  SHR02[SHR-02 Login] --> SHR06[SHR-06 MFA] --> ADM01[ADM-01 Panel global]
  SB{{Barra lateral}} --> ADM01 & ADM02[ADM-02 Comercios] & ADM05[ADM-05 Repartidores] & ADM06[ADM-06 Pedidos] & ADM08[ADM-08 Disputas] & ADM12[ADM-12 Salud]
  ADM02 --> ADM03[ADM-03 Detalle comercio]
  ADM01 -->|tarjeta disputas| ADM08 --> ADM09[ADM-09 Detalle disputa]
  ADM09 -->|ver pedido| ADM06
  ADM01 -->|tarjeta solicitudes| ADM04[ADM-04 Solicitudes]
  ADM01 -->|tarjeta fotos en revisión| ADM10[ADM-10 Fotos IA]
```

---

## 7. Flujo de punta a punta (la historia de la demo)

Este es el recorrido que el prototipo de Figma debe poder reproducir. También es el guion del video de REQ-03 (`EV-H5-03`).

| # | Cliente | Comercio | Repartidor | Evento / canal |
|---|---|---|---|---|
| 1 | CUS-06: agrega 2 productos de "La Espiga" | — | CUR-03: En línea | — |
| 2 | CUS-09: paga con tarjeta (sandbox) | — | — | `payment` aprueba |
| 3 | CUS-11: "Esperando que La Espiga acepte" (contador 3 min) | MER-02: tarjeta azul "Pedido nuevo" + sonido | — | `OrderCreated` → Kafka → WS |
| 4 | CUS-11 pasa a CUS-12, estado "Preparando" | Presiona `A`; el pedido baja a la columna "Preparando" y se imprime el ticket | — | `OrderAccepted` |
| 5 | CUS-12: "Listo, buscando repartidor" | Clic en "Listo para retiro" (`L`) | — | `order-ready-topic` |
| 6 | — | — | CUR-04: oferta con 15 s de cuenta regresiva | Fleet (Go) → MQTT, < 1 s (HU-01) |
| 7 | CUS-12: "Jorge va al comercio" | MER-02: el pedido muestra "Jorge llega en 2 min" | CUR-05 | `CourierAssigned` |
| 8 | — | MER-02: el pedido sale de "Listos" | CUR-06: confirma retiro | `OrderPickedUp` |
| 9 | CUS-12: el punto del repartidor se mueve en el mapa | — | CUR-07: GPS cada 5 s | MQTT → tracking → WS, p95 < 300 ms (HU-02) |
| 10 | — | — | CUR-08: foto → "Verificada" | `ai-vision` |
| 11 | CUS-13: "¡Entregado!" + calificar | MER-02: +1 en ventas | CUR-09: ganancia del viaje | `OrderDelivered` → factura SRI → RIDE por correo |
| 12 | Recibe el correo con el RIDE | MER-13: comprobante "Autorizado" | — | `invoice.authorized` (webhook) |
| 13 | — | 23:00 → reporte por WhatsApp | — | n8n (HU-03) |

---

## 8. Estados del pedido → lo que ve cada actor

| Estado de dominio | Chip (fijo en las 5 apps) | Cliente ve | Comercio ve | Repartidor ve |
|---|---|---|---|---|
| `PENDING` | Pendiente (gris) | "Esperando que [Tienda] acepte" + contador | Tarjeta "Pedido nuevo" + sonido | — |
| `PREPARING` | Preparando (ámbar) | "[Tienda] está preparando tu pedido · ~14 min" | Columna "Preparando" con cronómetro | — |
| `READY_FOR_PICKUP` (sin repartidor) | Listo p/ retiro (azul) | "Listo · buscando repartidor" | Columna "Listos" · "Asignando repartidor…" | Oferta (CUR-04) |
| `READY_FOR_PICKUP` (asignado) | Listo p/ retiro (azul) | "[Nombre] va por tu pedido" | "[Nombre] llega en X min" | CUR-05 / CUR-06 |
| `IN_TRANSIT` | En camino (índigo) | Mapa en vivo + ETA | Desaparece de la cola (visible en historial) | CUR-07 / CUR-08 |
| `DELIVERED` | Entregado (verde) | CUS-13 | Suma en indicadores | CUR-09 |
| `CANCELLED` | Cancelado (rojo) | Motivo + reembolso (si pagó con tarjeta) | En historial con motivo | Viaje cancelado (banner) si ya estaba asignado |

> Por verificar con el modelo de dominio de `order-command-service` (BM-23): si existen `ACCEPTED` o `PICKED_UP` como estados propios o solo como eventos. La UI de arriba funciona con ambas opciones.

---

## 9. Matriz de permisos (qué ve cada rol)

| Capacidad | CUSTOMER | COURIER | MERCHANT_OWNER | MERCHANT_STAFF (P2) | GLOBAL_ADMIN |
|---|---|---|---|---|---|
| Comprar y seguir pedidos | ✔ | — | — | — | — |
| Recibir ofertas y entregar | — | ✔ | — | — | — |
| Aceptar/rechazar pedidos de su tienda | — | — | ✔ | ✔ | Solo lectura |
| Catálogo de su tienda | — | — | ✔ | Solo disponible/agotado | Solo lectura |
| Reportes y facturación de su tienda | — | — | ✔ | ✖ (menú oculto) | ✔ (todas) |
| Marca, personal y automatizaciones | — | — | ✔ | ✖ | — |
| Comercios, disputas y auditoría global | — | — | — | — | ✔ (con MFA) |

**Regla de UI:** lo que el rol no puede usar **no aparece** en el menú. Si alguien llega por enlace directo, ve SHR-08 (Acceso denegado). Eso es lo que verifica el E2E de REQ-03.

---

## 10. Estados transversales (cada pantalla los define en su ficha)

| Estado | Patrón visual | Regla |
|---|---|---|
| Cargando | *Skeleton* con la forma del contenido (nunca un spinner a pantalla completa, salvo SHR-01 y CUS-10) | Aparece si la respuesta tarda > 300 ms |
| Vacío | Ilustración propia + 1 frase + 1 acción ("Aún no tienes pedidos" → "Explorar tiendas") | Nunca una pantalla en blanco |
| Error recuperable | Bloque en línea con "Reintentar" | Mensaje humano, sin códigos técnicos |
| Sin conexión | Banner superior persistente "Sin conexión · reintentando" | El repartidor sigue guardando su GPS en cola (CUR-14) |
| Tiempo real perdido | Píldora "Actualizando…" sobre el mapa o la cola | Si el WS se cae > 10 s, cambia a consultas periódicas cada 15 s |
| Acción en curso | Botón con *spinner* interno y deshabilitado | Evita el doble pedido o el doble cobro |
| Éxito | *Toast* inferior de 3 s; en móvil con vibración ligera | — |
| Destructivo | Modal de confirmación con el verbo en el botón ("Rechazar pedido") | Siempre con el motivo cuando afecta a otro actor |

---

## 11. Notificaciones y avisos por evento

| Evento | Cliente | Comercio | Repartidor | Admin |
|---|---|---|---|---|
| `OrderCreated` | — | Sonido + tarjeta + notificación del sistema (Electron) | — | Contador del panel |
| `OrderAccepted` | Push "¡[Tienda] aceptó tu pedido!" | — | — | — |
| `OrderRejected` | Push + CUS-15 con motivo y reembolso | — | — | — |
| `PrepTimeChanged` | Push "Tu pedido tardará X min más" | — | — | — |
| Oferta de viaje | — | — | Pantalla completa + sonido + vibración | — |
| `CourierAssigned` | Push "[Nombre] va por tu pedido" | Texto en la tarjeta | — | — |
| `OrderPickedUp` | Push "Tu pedido va en camino" | — | — | — |
| Repartidor a < 200 m | Push "Tu pedido está llegando" | — | — | — |
| `OrderDelivered` | Push + CUS-13 | Indicador | CUR-09 | — |
| Foto `NEEDS_REVIEW` | — | — | "En revisión, cobro asegurado" | Cola ADM-10 |
| Disputa abierta | Confirmación por correo | Aviso en MER-19 | — | Cola ADM-08 (n8n `dispute-escalation`) |
| Certificado SRI por vencer | — | Banner en MER-13 (30, 7 y 1 días antes) | — | Columna en ADM-02 |
| Reporte diario 23:00 | — | WhatsApp/Email (HU-03) | — | — |

---

## 12. Plantilla de ficha por pantalla (se usa en las Partes 2–5)

Cada ficha tiene siempre los mismos bloques, para que se pueda construir sin interpretar:

1. **Encabezado:** ID, nombre, app, plataforma(s), prioridad, rol.
2. **Objetivo:** qué tarea resuelve, en una frase.
3. **Entradas:** desde qué pantallas se llega y con qué parámetros.
4. **Datos:** qué muestra y de dónde viene (consulta GraphQL / WS / MQTT).
5. **Layout:** regiones de arriba abajo, con el tamaño o la proporción de cada una; variante desktop si aplica.
6. **Elementos e interacciones:** tabla *elemento → tipo → texto → acción → destino/resultado*.
7. **Estados:** carga, vacío, error, offline y los propios de la pantalla.
8. **Tiempo real:** qué cambia sin que el usuario toque nada.
9. **Reglas y validaciones.**
10. **Accesibilidad:** orden de foco, etiquetas, contraste.
11. **Notas para Figma:** componentes que usa, variantes y enlaces del prototipo.

### Ejemplo completo — CUS-03 · Inicio

**1. Encabezado:** CUS-03 · Inicio · Cliente · Móvil 390 y web (responsive) · P0 · `CUSTOMER`

**2. Objetivo:** que el cliente retome su pedido en curso o empiece uno nuevo en ≤ 2 toques.

**3. Entradas:** SHR-01 (con sesión), CUS-02 (dirección elegida), CUS-13 ("Volver al inicio"), pestaña "Inicio".

**4. Datos:** consulta `homeFeed(addressId)` al BFF: pedido activo, favoritos, promos, categorías y tiendas cercanas (abiertas primero). Suscripción WS `orderStatus(orderId)` si hay pedido activo.

**5. Layout (móvil, de arriba abajo):**

| Región | Contenido | Alto aprox. |
|---|---|---|
| Barra superior | "Entregar en" + dirección (botón) · campana | 56 |
| Buscador | Campo de búsqueda falso (abre CUS-04) | 48 |
| Bento | Fila 1: pedido en curso (ancho completo). Fila 2: Favoritos · Promos del barrio | 120 + 112 |
| Categorías | Chips con desplazamiento horizontal | 40 |
| Cerca de ti | Lista de tiendas (logo, nombre, distancia, tiempo, envío, estado) | resto, con scroll |
| Navegación inferior | Inicio · Buscar · Pedidos · Perfil | 76 |

**Desktop (≥ 1024):** nav superior con logo, dirección, buscador y perfil; el bento pasa a 4 columnas (pedido en curso 2×1, favoritos, promos); "Cerca de ti" en una cuadrícula de 3 columnas.

**6. Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Destino / resultado |
|---|---|---|---|---|
| Dirección | Botón | "Conocoto, Calle 3 ▾" | Tocar | Sheet con las direcciones guardadas + "Agregar" → CUS-02 |
| Campana | Botón de ícono (`aria-label` "Notificaciones") | — | Tocar | CUS-23 (P2; en P0 se oculta) |
| Buscador | Campo de solo lectura | "Busca tiendas o productos del barrio" | Tocar | CUS-04 con el teclado abierto |
| Tarjeta "pedido en curso" | Tarjeta-enlace | Chip de estado · "Llega en 12 min" · tienda y repartidor | Tocar | CUS-12 (si `PENDING`, CUS-11) |
| Tarjeta "Tus favoritos" | Tarjeta-enlace | "Repite tu pedido en 1 toque" | Tocar | CUS-17 (P2; en P0 lleva a CUS-14) |
| Tarjeta "Promos del barrio" | Tarjeta-enlace | "Ofertas de tiendas cercanas" | Tocar | CUS-18 (P2; en P0 lleva a CUS-05 con el filtro "Con promo") |
| Chip de categoría | Botón de alternar | "Todo", "Panaderías"… | Tocar | Filtra "Cerca de ti" en la misma pantalla |
| Tarjeta de tienda | Fila-enlace | Logo, nombre, "450 m · 15–20 min · envío $X" | Tocar | CUS-06 de esa tienda |
| Tienda cerrada | Fila atenuada | "Cerrado · abre 07:00" | Tocar | CUS-06 en modo "solo ver" |
| Barra del carrito (si hay ítems) | Barra flotante sobre la nav | "Ver carrito · 3 · $X" | Tocar | CUS-08 |
| Nav inferior | Pestañas | Inicio · Buscar · Pedidos · Perfil | Tocar | CUS-03 · CUS-04 · CUS-14 · CUS-19 |

**7. Estados:**
- **Sin pedido activo:** la fila 1 del bento muestra "¿Qué se te antoja hoy?" con 3 categorías sugeridas.
- **Cargando:** *skeleton* del bento y de 3 filas de tiendas.
- **Sin tiendas en la zona:** ilustración + "Aún no llegamos a tu barrio" + "Cambiar dirección" (→ CUS-02).
- **Error:** bloque "No pudimos cargar las tiendas" + "Reintentar".
- **Sin conexión:** banner superior; se muestra la última lista guardada.

**8. Tiempo real:** la tarjeta del pedido en curso cambia de chip, texto y ETA con cada evento (sección 8). Al pasar a `DELIVERED` la tarjeta muestra "¡Entregado! Califica" y lleva a CUS-13.

**9. Reglas:**
- Las tiendas abiertas van primero, ordenadas por tiempo estimado.
- Las tiendas fuera de cobertura no aparecen.
- El carrito pertenece a una sola tienda (ver CUS-08).

**10. Accesibilidad:**
- Orden de foco: dirección → campana → buscador → bento → chips → tiendas → nav.
- Las tarjetas son enlaces reales.
- El chip de estado no depende solo del color: lleva texto y punto.

**11. Notas para Figma:**
- Componentes: `TopBar/Address`, `SearchField/Fake`, `BentoCard/Order` (variantes por estado del pedido), `BentoCard/Feature`, `Chip/Category`, `StoreRow` (abierta/cerrada), `CartBar`, `BottomNav`.
- Enlaces del prototipo según la tabla del punto 6.
- Variantes del frame: `pedido=activo|ninguno` × `estado=default|carga|vacío|error|offline` × `tema=claro|oscuro`.

---

## 13. Lo que viene

1. Validar las decisiones D-01 a D-09.
2. **Parte 2: Cliente.** Fichas completas de CUS-02 a CUS-24 y SHR-01 a SHR-05, con prioridad en las 9 pantallas P0.
3. **Parte 3: Repartidor.**
4. **Parte 4: Comercio.**
5. **Parte 5: Admin**, catálogo de componentes y guía de construcción en Figma (páginas por app, convención de nombres, componentes con variantes, *tokens* como variables de Figma y enlaces del prototipo del flujo de la sección 7).
