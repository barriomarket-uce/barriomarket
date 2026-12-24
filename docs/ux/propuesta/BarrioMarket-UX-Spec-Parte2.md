# BarrioMarket — Especificación UX v0.1 · Parte 2: Compartidas y Cliente (web + móvil)

> Fichas generadas desde la fuente única de especificaciones. Convenciones, estados transversales, eventos y permisos: Parte 1. Prototipo visual: `BarrioMarket-Prototipo.html` (cada ID abre con `#ID`).

## Índice

| ID | Pantalla | Prioridad | Tipo |
|---|---|---|---|
| [SHR-01](#shr-01--arranque) | Arranque | P0 | Pantalla |
| [SHR-02](#shr-02--iniciar sesión) | Iniciar sesión | P0 | Pantalla |
| [SHR-03](#shr-03--crear cuenta) | Crear cuenta | P1 | Pantalla |
| [SHR-04](#shr-04--verificar código) | Verificar código | P1 | Pantalla |
| [SHR-05](#shr-05--recuperar contraseña) | Recuperar contraseña | P1 | Pantalla |
| [SHR-06](#shr-06--segundo factor (mfa)) | Segundo factor (MFA) | P1 | Pantalla |
| [SHR-07](#shr-07--sin conexión / error global) | Sin conexión / error global | P1 | Pantalla |
| [SHR-08](#shr-08--acceso denegado) | Acceso denegado | P1 | Pantalla |
| [CUS-01](#cus-01--bienvenida) | Bienvenida | P2 | Pantalla |
| [CUS-02](#cus-02--elegir dirección) | Elegir dirección | P0 | Pantalla |
| [CUS-03.m1](#cus-03m1--mis direcciones (sheet)) | Mis direcciones (sheet) | P0 | Modal/sheet |
| [CUS-03](#cus-03--inicio) | Inicio | P0 | Pantalla |
| [CUS-04](#cus-04--búsqueda) | Búsqueda | P1 | Pantalla |
| [CUS-05](#cus-05--listado por categoría) | Listado por categoría | P1 | Pantalla |
| [CUS-06](#cus-06--tienda) | Tienda | P0 | Pantalla |
| [CUS-07](#cus-07--detalle de producto (sheet)) | Detalle de producto (sheet) | P0 | Modal/sheet |
| [CUS-08](#cus-08--carrito) | Carrito | P0 | Pantalla |
| [CUS-08.m1](#cus-08m1--cambiar de tienda (diálogo)) | Cambiar de tienda (diálogo) | P0 | Modal/sheet |
| [CUS-09](#cus-09--checkout) | Checkout | P0 | Pantalla |
| [CUS-10](#cus-10--pago) | Pago | P0 | Pantalla |
| [CUS-11](#cus-11--pedido enviado) | Pedido enviado | P0 | Pantalla |
| [CUS-12.m1](#cus-12m1--cancelar pedido (diálogo)) | Cancelar pedido (diálogo) | P0 | Modal/sheet |
| [CUS-12](#cus-12--seguimiento en vivo) | Seguimiento en vivo | P0 | Pantalla |
| [CUS-13](#cus-13--pedido entregado) | Pedido entregado | P1 | Pantalla |
| [CUS-14](#cus-14--mis pedidos) | Mis pedidos | P1 | Pantalla |
| [CUS-15](#cus-15--detalle de pedido) | Detalle de pedido | P1 | Pantalla |
| [CUS-16](#cus-16--reportar un problema) | Reportar un problema | P1 | Pantalla |
| [CUS-17](#cus-17--favoritos) | Favoritos | P2 | Pantalla |
| [CUS-18](#cus-18--promos y puntos) | Promos y puntos | P2 | Pantalla |
| [CUS-19](#cus-19--perfil) | Perfil | P1 | Pantalla |
| [CUS-20](#cus-20--mis direcciones) | Mis direcciones | P1 | Pantalla |
| [CUS-21](#cus-21--métodos de pago) | Métodos de pago | P2 | Pantalla |
| [CUS-22](#cus-22--datos de facturación) | Datos de facturación | P1 | Pantalla |
| [CUS-23](#cus-23--notificaciones) | Notificaciones | P2 | Pantalla |
| [CUS-24](#cus-24--ajustes) | Ajustes | P2 | Pantalla |

---

## Compartidas

### SHR-01 · Arranque

**P0** · Rol: `Todos` · Plataforma: Todas las apps · Frame base 390×844

**Objetivo.** Mostrar la marca mientras se valida la sesión y decidir la primera pantalla.

**Se llega desde:** Abrir la app · Volver tras cerrar sesión

**Datos:** Token guardado (refresh) → `auth-tenant-service` /token/refresh; claim `role`.

**Layout (de arriba abajo):**
1. Fondo crema (cliente/comercio/admin) u oscuro (repartidor)
2. Logo BarrioMarket centrado 96 px + nombre
3. Indicador de carga discreto abajo (barra 120 px)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Pantalla completa | Automático | — | Sesión válida + rol CUSTOMER | CUS-03 (o CUS-02 si no tiene dirección) |
| Pantalla completa | Automático | — | Sesión válida + rol COURIER | CUR-03 (o CUR-02 si faltan permisos) |
| Pantalla completa | Automático | — | Sesión válida + rol MERCHANT_* | MER-02 (o MER-01 si el alta está incompleta) |
| Pantalla completa | Automático | — | Sesión válida + rol GLOBAL_ADMIN | SHR-06 → ADM-01 |
| Pantalla completa | Automático | — | Sin sesión o token vencido | SHR-02 |
| Pantalla completa | Automático | — | Sin red | SHR-07 |
| Pantalla completa | Automático | — | Primer arranque de la app cliente | CUS-01 |
| Pantalla completa | Automático | — | El rol no corresponde a esta app (p. ej. repartidor en la app cliente) | SHR-08 |

**Estados:**
- Única variante: cargando. Si tarda > 4 s aparece el texto "Conectando con tu barrio…".

**Notas para Figma:** Un frame por tema: `tema=claro` (cliente/comercio/admin) y `tema=oscuro` (repartidor). En desktop, el logo va centrado en 1440×900.

**Enlaces entrantes en el prototipo:** SHR-02

---

### SHR-02 · Iniciar sesión

**P0** · Rol: `Todos` · Plataforma: Todas las apps · Frame base 390×844

**Objetivo.** Entrar con correo y contraseña en ≤ 30 s.

**Se llega desde:** SHR-01 · SHR-05 (contraseña cambiada) · Cerrar sesión

**Datos:** POST `/auth/login` → Cognito (User Pool). Devuelve JWT RS256 con `role`, `tenant_id`, `scope`.

**Layout (de arriba abajo):**
1. Logo + título "Hola de nuevo"
2. Campo correo
3. Campo contraseña con botón mostrar/ocultar
4. Enlace "¿Olvidaste tu contraseña?"
5. Botón primario "Iniciar sesión"
6. Separador + "¿No tienes cuenta? Crear cuenta"
7. En desktop (comercio/admin): tarjeta centrada de 440 px sobre fondo crema con ilustración a la izquierda

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Correo | Input email | Correo electrónico | Escribir | Valida formato al salir del campo |
| Contraseña | Input password | Contraseña | Escribir | — |
| Mostrar contraseña | Botón de ícono | aria-label "Mostrar contraseña" | Tocar | Alterna visibilidad |
| ¿Olvidaste tu contraseña? | Enlace | ¿Olvidaste tu contraseña? | Tocar | SHR-05 |
| Iniciar sesión | Botón primario 48 px | Iniciar sesión | Tocar / Enter | Éxito → SHR-01 decide destino; error → mensaje en línea |
| Crear cuenta | Enlace | Crear cuenta | Tocar | SHR-03 (solo cliente y repartidor; oculto en comercio y admin) |

**Estados:**
- Cargando: botón con spinner, campos deshabilitados
- Error credenciales: "Correo o contraseña incorrectos" sobre el botón (sin decir cuál)
- Cuenta bloqueada (429/Cognito): "Demasiados intentos. Intenta en 5 minutos."
- Repartidor en revisión: tras login muestra CUR-01 en estado "En revisión"

**Reglas:**
- Botón deshabilitado hasta que ambos campos tengan valor
- No se guarda la contraseña; el refresh token va en almacenamiento seguro (Keychain/Keystore/Electron safeStorage)

**Accesibilidad:** Labels visibles (no solo placeholder). Enter envía el formulario.

**Notas para Figma:** Variantes: `app=cliente|repartidor(oscuro)|comercio(desktop)|admin(desktop)` × `estado=default|cargando|error`.

**Enlaces entrantes en el prototipo:** CUR-13, CUS-01, CUS-19, MER-20, SHR-01, SHR-03, SHR-05, SHR-06, SHR-08

---

### SHR-03 · Crear cuenta

**P1** · Rol: `CUSTOMER, COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Registrar un cliente o repartidor con lo mínimo.

**Se llega desde:** SHR-02

**Datos:** POST `/auth/register` (Cognito sign-up) con `role` solicitado.

**Layout (de arriba abajo):**
1. Barra con flecha atrás + "Crear cuenta"
2. Selector segmentado "Quiero comprar / Quiero repartir" (solo en la app móvil cliente; la app repartidor fija el rol)
3. Nombre y apellido
4. Correo
5. Celular (+593)
6. Contraseña con medidor de fortaleza
7. Casilla de términos y privacidad
8. Botón "Crear cuenta"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | SHR-02 |
| Tipo de cuenta | Segmentado | Quiero comprar / Quiero repartir | Tocar | Cambia el rol solicitado |
| Términos | Checkbox + enlace | Acepto los términos y la política de privacidad | Tocar enlace | Abre el texto legal en navegador |
| Crear cuenta | Botón primario | Crear cuenta | Tocar | SHR-04 |

**Estados:**
- Correo ya registrado: error en línea con enlace "Iniciar sesión"
- Contraseña débil: mensaje bajo el campo (mín. 8, una mayúscula, un número)

**Reglas:**
- Celular con prefijo +593 fijo y 9 dígitos
- Repartidor: después de verificar pasa a CUR-01

**Notas para Figma:** Variantes `rol=cliente|repartidor`.

**Enlaces entrantes en el prototipo:** SHR-02

---

### SHR-04 · Verificar código

**P1** · Rol: `CUSTOMER, COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Confirmar el correo o celular con un código de 6 dígitos.

**Se llega desde:** SHR-03 · SHR-05

**Datos:** Cognito confirmSignUp / confirmForgotPassword.

**Layout (de arriba abajo):**
1. Título "Revisa tu correo" + correo enmascarado
2. 6 casillas de dígito
3. Contador "Reenviar en 0:45"
4. Botón "Verificar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Casillas | Input OTP | — | Escribir / pegar | Al completar 6 dígitos verifica solo |
| Reenviar código | Enlace | Reenviar código | Tocar (habilitado tras 45 s) | Reinicia el contador |
| Verificar | Botón primario | Verificar | Tocar | Cliente → CUS-02 · Repartidor → CUR-01 · Recuperación → nueva contraseña (SHR-05 paso 3) |

**Estados:**
- Código incorrecto: casillas en rojo + "Código incorrecto"
- Código vencido: "El código venció. Te enviamos uno nuevo."

**Accesibilidad:** autocomplete=one-time-code; el lector anuncia "Código de 6 dígitos".

**Enlaces entrantes en el prototipo:** SHR-03, SHR-05

---

### SHR-05 · Recuperar contraseña

**P1** · Rol: `Todos` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Recuperar el acceso en 3 pasos: correo → código → nueva contraseña.

**Se llega desde:** SHR-02

**Datos:** Cognito forgotPassword / confirmForgotPassword.

**Layout (de arriba abajo):**
1. Paso 1: correo + botón "Enviar código"
2. Paso 2: SHR-04
3. Paso 3: nueva contraseña + confirmar + botón "Guardar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Enviar código | Botón primario | Enviar código | Tocar | SHR-04 |
| Guardar | Botón primario | Guardar contraseña | Tocar | Toast "Contraseña actualizada" → SHR-02 |
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | SHR-02 |

**Estados:**
- Correo no existe: se muestra igual el paso 2 (no revelar cuentas)

**Notas para Figma:** Un frame por paso: `paso=1|3` (el 2 es SHR-04).

**Enlaces entrantes en el prototipo:** SHR-02, SHR-04

---

### SHR-06 · Segundo factor (MFA)

**P1** · Rol: `GLOBAL_ADMIN` · Plataforma: Web admin · Frame base 1440×900

**Objetivo.** Exigir TOTP a los administradores (REQ-23).

**Se llega desde:** SHR-02 (rol GLOBAL_ADMIN)

**Datos:** Cognito SOFTWARE_TOKEN_MFA challenge.

**Layout (de arriba abajo):**
1. Tarjeta centrada 440 px
2. Ícono escudo + "Verificación en dos pasos"
3. Texto "Ingresa el código de tu app de autenticación"
4. 6 casillas
5. Botón "Verificar"
6. Enlace "Usar otro método" (P2)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Verificar | Botón primario | Verificar | Clic / Enter | ADM-01 |
| Cancelar | Enlace | Cancelar | Clic | SHR-02 |

**Estados:**
- Primer ingreso: muestra QR para enrolar la app de autenticación + código de respaldo
- Código incorrecto: mensaje en línea

**Enlaces entrantes en el prototipo:** SHR-01

---

### SHR-07 · Sin conexión / error global

**P1** · Rol: `Todos` · Plataforma: Todas las apps · Frame base 390×844

**Objetivo.** Explicar que no hay red o el servicio no responde, sin bloquear al usuario más de lo necesario.

**Se llega desde:** SHR-01 sin red · 5xx persistente (> 3 reintentos)

**Datos:** —

**Layout (de arriba abajo):**
1. Ilustración (antena del barrio sin señal)
2. Título "Sin conexión" o "Algo no salió bien"
3. Texto breve
4. Botón "Reintentar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Reintentar | Botón primario | Reintentar | Tocar | Vuelve a la pantalla de origen si hay red |

**Estados:**
- Variante `tipo=sin-red|servidor`

**Reglas:**
- Se reintenta solo cada 10 s mientras la pantalla está abierta

**Enlaces entrantes en el prototipo:** SHR-01

---

### SHR-08 · Acceso denegado

**P1** · Rol: `Todos` · Plataforma: Todas las apps · Frame base 390×844

**Objetivo.** Informar que el rol actual no puede ver esta sección (403) — prueba E2E de REQ-03.

**Se llega desde:** Enlace directo a una ruta de otro rol · Respuesta 403 del gateway

**Datos:** Claim `role` del JWT.

**Layout (de arriba abajo):**
1. Ilustración (puerta con candado)
2. "No tienes acceso a esta sección"
3. Texto "Tu cuenta de [rol] no puede ver esta página."
4. Botón "Ir al inicio"
5. Enlace "Cerrar sesión"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Ir al inicio | Botón primario | Ir al inicio | Tocar | Inicio del rol (CUS-03 / CUR-03 / MER-02 / ADM-01) |
| Cerrar sesión | Enlace | Cerrar sesión | Tocar | SHR-02 |

**Enlaces entrantes en el prototipo:** SHR-01

---

## Cliente (web + móvil)

### CUS-01 · Bienvenida

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Presentar la propuesta de valor en 3 láminas la primera vez.

**Se llega desde:** Primer arranque sin sesión

**Layout (de arriba abajo):**
1. Ilustración grande (60% alto)
2. Título + 1 línea
3. Indicador de 3 puntos
4. Botón "Siguiente" / en la última "Empezar"
5. Enlace "Saltar" arriba a la derecha

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Siguiente | Botón primario | Siguiente | Tocar / deslizar | Siguiente lámina |
| Empezar | Botón primario | Empezar | Tocar | SHR-02 |
| Saltar | Enlace | Saltar | Tocar | SHR-02 |

**Estados:**
- Lámina 1: "Lo mejor de tu barrio, a tu puerta"
- Lámina 2: "Comisión justa: tu tienda gana más"
- Lámina 3: "Sigue tu pedido en vivo"

**Notas para Figma:** Un frame por lámina (`lamina=1|2|3`).

**Enlaces entrantes en el prototipo:** SHR-01

---

### CUS-02 · Elegir dirección

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Fijar la dirección de entrega con precisión de puerta.

**Se llega desde:** SHR-04 (cuenta nueva) · SHR-01 sin dirección · CUS-03.m1 "Agregar dirección" · CUS-20 · CUS-09 "Cambiar"

**Datos:** Geocodificación (proveedor de mapas) + `coverageCheck(lat,lng)` en BFF (¿hay tiendas que entreguen aquí?).

**Layout (de arriba abajo):**
1. Mapa a pantalla completa con pin fijo al centro
2. Arriba (glass): flecha atrás + buscador "Busca tu calle o barrio"
3. Botón flotante "Mi ubicación" (derecha)
4. Hoja inferior sólida: dirección detectada, campo "Referencia" (casa, color, piso), etiquetas Casa/Trabajo/Otro, botón "Confirmar dirección"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | Pantalla de origen |
| Buscador | Input con autocompletado | Busca tu calle o barrio | Escribir | Lista de sugerencias; al elegir mueve el mapa |
| Mi ubicación | Botón de ícono | aria-label "Usar mi ubicación" | Tocar | Pide permiso de ubicación y centra el mapa |
| Mapa | Mapa arrastrable | — | Arrastrar | Actualiza la dirección detectada al soltar |
| Referencia | Input | Ej.: casa esquinera, portón verde | Escribir | Opcional, máx. 120 caracteres |
| Etiqueta | Chips | Casa · Trabajo · Otro | Tocar | Selecciona una |
| Confirmar dirección | Botón primario 48 px | Confirmar dirección | Tocar | Con cobertura → CUS-03 (o vuelve a CUS-09) · sin cobertura → aviso |

**Estados:**
- Sin cobertura: la hoja muestra "Aún no llegamos aquí" + "Avísame cuando lleguen" y el botón cambia a "Elegir otra dirección"
- Permiso de ubicación negado: el mapa centra Quito y aparece un aviso para buscar a mano
- Cargando geocodificación: dirección en skeleton

**Reglas:**
- Glass solo en la barra superior (sobre el mapa)
- La dirección se guarda con lat/lng; la referencia es texto libre

**Notas para Figma:** Componentes: `MapCanvas`, `GlassBar/Search`, `Sheet/Address`. Variantes `cobertura=si|no`.

**Enlaces entrantes en el prototipo:** CUS-03.m1, CUS-09, CUS-20, SHR-01, SHR-04

---

### CUS-03.m1 · Mis direcciones (sheet)

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844 · **modal/sheet** sobre CUS-03

**Objetivo.** Cambiar rápidamente la dirección de entrega.

**Se llega desde:** CUS-03 botón de dirección

**Layout (de arriba abajo):**
1. Hoja inferior 60% alto
2. Título "¿Dónde entregamos?"
3. Lista de direcciones (ícono, etiqueta, línea de dirección, radio)
4. Fila "+ Agregar dirección"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Dirección guardada | Radio | Casa · Conocoto, Calle 3 | Tocar | Selecciona y cierra; CUS-03 recarga tiendas |
| Agregar dirección | Fila-botón | + Agregar dirección | Tocar | CUS-02 |
| Cerrar | Gesto / botón | aria-label "Cerrar" | Deslizar abajo | CUS-03 |

**Enlaces entrantes en el prototipo:** CUS-03

---

### CUS-03 · Inicio

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Que el cliente retome su pedido en curso o empiece uno nuevo en ≤ 2 toques.

**Se llega desde:** SHR-01 · CUS-02 · CUS-13 · Pestaña Inicio

**Datos:** `homeFeed(addressId)`: pedido activo, favoritos, promos, categorías, tiendas cercanas. WS `orderStatus(orderId)` si hay pedido activo.

**Layout (de arriba abajo):**
1. Barra superior 56: "Entregar en" + dirección ▾ · campana
2. Buscador falso 48
3. Bento: fila 1 pedido en curso (ancho completo, 120); fila 2 Favoritos · Promos del barrio (112)
4. Chips de categoría con scroll horizontal (40)
5. "Cerca de ti": filas de tienda (logo 52, nombre, distancia · tiempo · envío)
6. Barra del carrito flotante (si hay ítems)
7. Navegación inferior 76: Inicio · Buscar · Pedidos · Perfil
8. Desktop ≥ 1024: nav superior; bento en 4 columnas; tiendas en cuadrícula de 3

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Dirección | Botón | Conocoto, Calle 3 ▾ | Tocar | CUS-03.m1 |
| Campana | Botón de ícono | aria-label "Notificaciones" | Tocar | CUS-23 |
| Buscador | Campo de solo lectura | Busca tiendas o productos del barrio | Tocar | CUS-04 |
| Pedido en curso | Tarjeta-enlace | Chip estado · "Llega en 12 min" · tienda · repartidor | Tocar | CUS-12 (si PENDING → CUS-11) |
| Tus favoritos | Tarjeta-enlace | Repite tu pedido en 1 toque | Tocar | CUS-17 |
| Promos del barrio | Tarjeta-enlace | Ofertas de tiendas cercanas | Tocar | CUS-18 |
| Categoría | Chip alternable | Todo · Panaderías · Farmacias · Fruterías · Restaurantes · Tiendas | Tocar "Todo"/otra | Filtra la lista en sitio; "Ver todas" → CUS-05 |
| Tienda | Fila-enlace | Farmacia del Valle · 450 m · 15–20 min · envío $X | Tocar | CUS-06 |
| Barra del carrito | Barra flotante | Ver carrito · 3 · $X | Tocar | CUS-08 |
| Nav Inicio/Buscar/Pedidos/Perfil | Pestañas | Inicio · Buscar · Pedidos · Perfil | Tocar | CUS-03 · CUS-04 · CUS-14 · CUS-19 |

**Estados:**
- Sin pedido activo: fila 1 "¿Qué se te antoja hoy?" con 3 categorías sugeridas
- Cargando: skeleton de bento + 3 filas
- Sin tiendas en la zona: ilustración + "Aún no llegamos a tu barrio" + "Cambiar dirección" (→ CUS-02)
- Error: "No pudimos cargar las tiendas" + Reintentar
- Sin conexión: banner + última lista guardada

**Tiempo real:** La tarjeta del pedido cambia chip/texto/ETA con cada evento; al llegar DELIVERED muestra "¡Entregado! Califica" → CUS-13.

**Reglas:**
- Abiertas primero, ordenadas por tiempo estimado
- Tiendas fuera de cobertura no aparecen
- Cerradas: fila atenuada con "Cerrado · abre 07:00"

**Accesibilidad:** Orden de foco: dirección → campana → buscador → bento → chips → tiendas → nav. Tarjetas = enlaces reales.

**Notas para Figma:** Componentes: `TopBar/Address`, `SearchField/Fake`, `BentoCard/Order` (variante por estado), `BentoCard/Feature`, `Chip/Category`, `StoreRow` (abierta|cerrada), `CartBar`, `BottomNav`. Variantes `pedido=activo|ninguno` × `estado=default|carga|vacío|error|offline`.

**Enlaces entrantes en el prototipo:** CUS-02, CUS-03, CUS-03.m1, CUS-04, CUS-05, CUS-12, CUS-13, SHR-01, SHR-08

---

### CUS-04 · Búsqueda

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Encontrar una tienda o producto escribiendo.

**Se llega desde:** CUS-03 buscador · Pestaña Buscar

**Datos:** `search(q, addressId)` → tiendas y productos (catalog, caché Redis).

**Layout (de arriba abajo):**
1. Campo de búsqueda con foco y botón cancelar
2. Sin texto: "Búsquedas recientes" (chips) + "Populares en tu barrio"
3. Con texto: pestañas Tiendas · Productos con resultados
4. Producto: miniatura, nombre, precio, tienda

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cancelar | Botón de texto | Cancelar | Tocar | CUS-03 |
| Búsqueda reciente | Chip | pan de yuca | Tocar | Rellena el campo y busca |
| Pestaña | Tabs | Tiendas · Productos | Tocar | Cambia la lista |
| Resultado tienda | Fila-enlace | Panadería La Espiga | Tocar | CUS-06 |
| Resultado producto | Fila-enlace | Pan de yuca · $X · La Espiga | Tocar | CUS-06 con CUS-07 abierto |

**Estados:**
- Sin resultados: "No encontramos ‘xyz’ cerca" + sugerir categorías
- Escribiendo: resultados con 250 ms de espera (debounce)

**Notas para Figma:** Variantes `estado=vacío-inicial|resultados|sin-resultados`.

**Enlaces entrantes en el prototipo:** CUS-03

---

### CUS-05 · Listado por categoría

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Explorar todas las tiendas de una categoría con filtros.

**Se llega desde:** CUS-03 "Ver todas" · CUS-03 Promos (filtro con promo)

**Datos:** `stores(category, filters, addressId)`.

**Layout (de arriba abajo):**
1. Barra: atrás + nombre de categoría
2. Filtros en chips: Abierto ahora · Envío gratis · < 30 min · Con promo
3. Orden: "Más cerca ▾"
4. Lista de StoreRow

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-03 |
| Filtro | Chip alternable | Abierto ahora | Tocar | Filtra en sitio |
| Orden | Botón + menú | Más cerca ▾ | Tocar | Más cerca · Más rápido · Envío más bajo |
| Tienda | Fila-enlace | Frutería Doña Rosa | Tocar | CUS-06 |

**Estados:**
- Sin resultados con filtros: "Ninguna tienda cumple estos filtros" + "Quitar filtros"

**Enlaces entrantes en el prototipo:** CUS-03

---

### CUS-06 · Tienda

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Ver el menú de una tienda con su propia marca y agregar productos.

**Se llega desde:** CUS-03 · CUS-04 · CUS-05 · CUS-17 · Enlace directo /t/<slug>

**Datos:** `store(slug)` + `menu(storeId)` (Strapi vía catalog-service, caché Redis `catalog:{tenantId}`); disponibilidad de inventory.

**Layout (de arriba abajo):**
1. Portada 160 px en color del comercio (o foto) con botones glass: atrás, compartir, favorito
2. Tarjeta de tienda superpuesta: logo 56, nombre, "4,8 · 15–20 min · envío $X · 450 m", estado Abierto/Cerrado
3. Pestañas de secciones pegajosas (Panes · Dulces · Bebidas…)
4. Productos: fila con nombre, descripción 2 líneas, precio y foto 88 a la derecha; botón + sobre la foto
5. Barra del carrito flotante cuando hay ítems (color del comercio)
6. Desktop: menú a la izquierda (2/3) y carrito fijo a la derecha (1/3)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón glass | aria-label "Volver" | Tocar | Pantalla de origen |
| Compartir | Botón glass | aria-label "Compartir tienda" | Tocar | Hoja nativa de compartir con el enlace /t/<slug> |
| Favorito | Botón glass alternable | aria-label "Guardar en favoritos" | Tocar | Agrega/quita de CUS-17 + toast |
| Info de la tienda | Enlace | Ver horario y dirección | Tocar | Sheet con horario, dirección, RUC y teléfono |
| Pestaña de sección | Tabs pegajosas | Panes | Tocar | Desplaza a la sección |
| Producto | Fila-botón | Pan de yuca · $X | Tocar | CUS-07 |
| Agregar rápido (+) | Botón de ícono 36 | aria-label "Agregar Pan de yuca" | Tocar | Si no tiene opciones: suma 1 al carrito + toast; si tiene: CUS-07 |
| Barra del carrito | Barra flotante | Ver carrito · 3 · $X | Tocar | CUS-08 |
| Agregar con carrito de otra tienda | Automático | — | Tocar + o Agregar | CUS-08.m1 |

**Estados:**
- Cerrada: banner "Cerrado · abre a las 07:00"; productos visibles, botones + deshabilitados
- Producto agotado: fila atenuada con "Agotado"
- Cargando: skeleton de portada y 5 filas
- Carrito de otra tienda: al agregar → CUS-08.m1

**Tiempo real:** Si el comercio marca un producto agotado mientras se mira, la fila cambia a "Agotado" (webhook Strapi → caché → WS).

**Reglas:**
- Aquí se aplica el tema del comercio (brand/primary): portada, botón +, barra del carrito. Chips de estado y tipografía no cambian

**Notas para Figma:** Variante `marca=barriomarket|espiga|farmacia|fruteria` para demostrar marca blanca × `estado=abierta|cerrada|carga`.

**Enlaces entrantes en el prototipo:** CUS-03, CUS-04, CUS-05, CUS-07, CUS-08, CUS-08.m1, CUS-15, CUS-17, CUS-18, CUS-23

---

### CUS-07 · Detalle de producto (sheet)

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844 · **modal/sheet** sobre CUS-06

**Objetivo.** Elegir opciones y cantidad de un producto y agregarlo al carrito.

**Se llega desde:** CUS-06 producto · CUS-04 resultado producto

**Datos:** `product(id)` con grupos de opciones (requeridos/opcionales, mín/máx).

**Layout (de arriba abajo):**
1. Hoja inferior 90% alto con asa
2. Foto 4:3 a todo el ancho
3. Nombre (heading/lg), precio, descripción
4. Grupos de opciones: título + "Obligatorio"/"Opcional · hasta 2"; radios o checkboxes con precio extra
5. Nota para la tienda (input)
6. Pie fijo: selector de cantidad (− 1 +) y botón "Agregar · $X"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cerrar | Botón de ícono | aria-label "Cerrar" | Tocar / deslizar | CUS-06 |
| Opción obligatoria | Radio | Tamaño: Porción · Entera (+$X) | Tocar | Recalcula el total |
| Opción adicional | Checkbox | Extra queso (+$0,50) | Tocar | Respeta el máximo del grupo |
| Nota | Input | Ej.: sin azúcar | Escribir | Máx. 140 caracteres |
| Cantidad | Stepper | − 1 + | Tocar | 1 a 20 |
| Agregar | Botón primario (color del comercio) | Agregar · $X | Tocar | Cierra, toast "Agregado", aparece la barra del carrito en CUS-06 |

**Estados:**
- Falta una opción obligatoria: el botón queda deshabilitado y el grupo se marca
- Agotado: botón "Agotado" deshabilitado
- Editar desde el carrito: botón "Actualizar · $X"

**Notas para Figma:** Variantes `opciones=sin|con` × `modo=agregar|editar`.

**Enlaces entrantes en el prototipo:** CUS-04, CUS-06, CUS-08

---

### CUS-08 · Carrito

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Revisar los productos de una tienda antes de pagar.

**Se llega desde:** Barra del carrito (CUS-03, CUS-06)

**Datos:** Carrito en `order-command-service` (borrador) + cotización de envío `deliveryQuote(storeId, addressId)`.

**Layout (de arriba abajo):**
1. Barra: atrás + "Tu carrito" + "Vaciar"
2. Encabezado de tienda (logo, nombre, tiempo estimado)
3. Lista de ítems: nombre, opciones, nota, precio, stepper
4. "¿Algo más?" carrusel de 4 productos de la misma tienda
5. Resumen: subtotal, envío, tarifa de servicio (comisión justa), total
6. Botón fijo "Ir a pagar · $X"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-06 |
| Vaciar | Botón de texto | Vaciar | Tocar | Confirmación en línea → carrito vacío |
| Ítem | Fila-botón | Torta de chocolate · Porción | Tocar | CUS-07 en modo editar |
| Cantidad | Stepper | − 1 + | Tocar − en 1 | Quita el ítem con opción "Deshacer" 4 s |
| Sugerido | Tarjeta + botón + | Café pasado · $X | Tocar + | Agrega al carrito |
| Ir a pagar | Botón primario fijo | Ir a pagar · $X | Tocar | CUS-09 |

**Estados:**
- Vacío: ilustración "Tu carrito está vacío" + "Explorar tiendas" (→ CUS-03)
- Pedido mínimo no alcanzado: aviso "Te faltan $X para el mínimo" y botón deshabilitado
- Tienda cerró mientras tanto: banner + botón deshabilitado

**Reglas:**
- Un carrito = una tienda
- Los precios se revalidan al entrar

**Notas para Figma:** Variantes `estado=con-items|vacío|minimo-no-alcanzado`.

**Enlaces entrantes en el prototipo:** CUS-03, CUS-06, CUS-14, CUS-15, CUS-17

---

### CUS-08.m1 · Cambiar de tienda (diálogo)

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844 · **modal/sheet** sobre CUS-06

**Objetivo.** Evitar mezclar tiendas en un mismo carrito.

**Se llega desde:** CUS-06 al agregar con carrito de otra tienda

**Layout (de arriba abajo):**
1. Diálogo centrado
2. Título "¿Empezar un carrito nuevo?"
3. Texto "Tu carrito tiene productos de La Espiga. Si agregas este, lo vaciaremos."
4. Botones "Cancelar" y "Vaciar y agregar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cancelar | Botón secundario | Cancelar | Tocar | CUS-06 |
| Vaciar y agregar | Botón primario | Vaciar y agregar | Tocar | Nuevo carrito con el producto → CUS-06 |

**Enlaces entrantes en el prototipo:** CUS-06

---

### CUS-09 · Checkout

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Confirmar dirección, pago y factura y enviar el pedido.

**Se llega desde:** CUS-08 · CUS-10 (pago rechazado)

**Datos:** `checkoutSummary(cartId)`; `placeOrder` (order-command) con idempotency key.

**Layout (de arriba abajo):**
1. Barra: atrás + "Confirmar pedido"
2. Tarjeta Entrega: dirección + referencia + "Cambiar"; tiempo estimado
3. Tarjeta Pago: método elegido + "Cambiar" (Tarjeta · Efectivo · Cripto – próximamente)
4. Si efectivo: "¿Con cuánto pagas?" (para el cambio)
5. Tarjeta Factura: Consumidor final / datos guardados + "Cambiar"
6. Propina para el repartidor: 0 · $0,50 · $1 · Otro
7. Resumen de totales
8. Texto legal pequeño
9. Botón fijo "Hacer pedido · $X"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cambiar dirección | Enlace | Cambiar | Tocar | CUS-02 |
| Método de pago | Radio en sheet | Tarjeta •••• 4242 · Efectivo · Cripto (próximamente) | Tocar | Selecciona; "Agregar tarjeta" → CUS-21 |
| Monto en efectivo | Input numérico | Pago con $20 | Escribir | Calcula el cambio |
| Datos de factura | Enlace | Cambiar | Tocar | CUS-22 |
| Propina | Chips | 0 · $0,50 · $1 · Otro | Tocar | Actualiza el total |
| Hacer pedido (tarjeta) | Botón primario | Hacer pedido · $X | Tocar | CUS-10 |
| Hacer pedido (efectivo) | Botón primario | Hacer pedido · $X | Tocar | CUS-11 |

**Estados:**
- Pago rechazado (vuelve de CUS-10): banner rojo "Tu tarjeta fue rechazada. Prueba con otro método."
- Enviando: botón con spinner, pantalla bloqueada

**Reglas:**
- El botón se bloquea tras el primer toque (evita el doble pedido)
- Consumidor final solo hasta el monto que permita el SRI; si se supera, pide datos

**Notas para Figma:** Variantes `pago=tarjeta|efectivo` × `estado=default|enviando|rechazado`.

**Enlaces entrantes en el prototipo:** CUS-02, CUS-08, CUS-10

---

### CUS-10 · Pago

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Procesar el pago con tarjeta y mostrar el resultado.

**Se llega desde:** CUS-09 con tarjeta

**Datos:** `payment-service` (pasarela sandbox); 3-D Secure si aplica.

**Layout (de arriba abajo):**
1. Pantalla completa crema
2. Ilustración/animación de tarjeta
3. "Procesando tu pago…" + "No cierres la app"
4. Resultado aprobado: check verde + "Pago aprobado" (1,2 s) y avanza
5. Resultado rechazado: ícono rojo + motivo + botón "Probar otro método"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Automático (aprobado) | Automático | Pago aprobado | Respuesta OK | CUS-11 |
| Probar otro método | Botón primario | Probar otro método | Tocar | CUS-09 (con banner de rechazo) |
| Cripto (P2) | Vista alternativa | QR + dirección + contador 15 min | Pago detectado | CUS-11 |

**Estados:**
- Procesando
- Aprobado
- Rechazado
- Cripto (P2): QR de pago

**Notas para Figma:** Variantes `estado=procesando|aprobado|rechazado|cripto`.

**Enlaces entrantes en el prototipo:** CUS-09

---

### CUS-11 · Pedido enviado

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Tranquilizar mientras el comercio acepta (estado PENDING).

**Se llega desde:** CUS-10 · CUS-09 (efectivo) · CUS-03 tarjeta de pedido en PENDING

**Datos:** WS `orderStatus(orderId)`.

**Layout (de arriba abajo):**
1. Ilustración del comercio (logo grande en círculo con animación de pulso)
2. Chip "Pendiente"
3. Título "Esperando que La Espiga acepte"
4. Contador regresivo (3:00) en anillo
5. Resumen plegable del pedido
6. Botón secundario "Cancelar pedido"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Cancelar pedido | Botón secundario | Cancelar pedido | Tocar | CUS-12.m1 |
| Resumen | Acordeón | Ver pedido (3 productos) | Tocar | Expande la lista |
| Automático (aceptado) | Evento | OrderAccepted | WS | CUS-12 |
| Automático (rechazado o expirado) | Evento | OrderRejected / timeout | WS | CUS-15 con banner de motivo y reembolso |

**Tiempo real:** Cambia sola al recibir OrderAccepted / OrderRejected; si el contador llega a 0 el pedido se cancela con reembolso automático.

**Notas para Figma:** Variante `estado=esperando|rechazado`.

**Enlaces entrantes en el prototipo:** CUS-03, CUS-09, CUS-10

---

### CUS-12.m1 · Cancelar pedido (diálogo)

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844 · **modal/sheet** sobre CUS-12

**Objetivo.** Confirmar la cancelación y su consecuencia.

**Se llega desde:** CUS-11 · CUS-12 (solo antes de PREPARING)

**Layout (de arriba abajo):**
1. Diálogo
2. "¿Cancelar tu pedido?"
3. Texto según estado: "Te devolvemos el total a tu tarjeta en 3–5 días."
4. Motivo (opcional): chips
5. Botones "Volver" y "Cancelar pedido" (rojo)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Volver | Botón secundario | Volver | Tocar | Pantalla de origen |
| Cancelar pedido | Botón destructivo | Cancelar pedido | Tocar | CUS-15 con chip Cancelado |

**Reglas:**
- Después de PREPARING no se ofrece cancelar: se ofrece "Reportar un problema" (CUS-16)

**Enlaces entrantes en el prototipo:** CUS-11, CUS-12

---

### CUS-12 · Seguimiento en vivo

**P0** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Ver dónde está el pedido y cuándo llega (HU-02).

**Se llega desde:** CUS-11 · CUS-03 tarjeta de pedido · CUS-14 · Push del pedido

**Datos:** WS `tracking(orderId)`: posición del repartidor (p95 < 300 ms), ETA, estado.

**Layout (de arriba abajo):**
1. Mapa a pantalla completa: ruta terracota, tienda (círculo blanco), destino (punto oscuro), repartidor (punto terracota con halo)
2. Arriba (glass): atrás + "Pedido #4821" + chip de estado
3. Hoja inferior (glass 86%): asa, "Llegada estimada 12 min" + distancia, barra de 4 pasos (Aceptado · Preparado · En camino · Entregado), tarjeta del repartidor (avatar, nombre, vehículo, placa, botón llamar, botón chat), enlace "Ver detalle del pedido"
4. Antes de asignar repartidor: la hoja muestra la tienda y el cronómetro de preparación en lugar del repartidor

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón glass | aria-label "Volver" | Tocar | CUS-03 |
| Llamar | Botón de ícono primario | aria-label "Llamar al repartidor" | Tocar | Llamada enmascarada (número proxy) |
| Chat | Botón de ícono | aria-label "Escribir al repartidor" | Tocar | Sheet de mensajes rápidos ("Estoy en la puerta", "Toca el timbre") |
| Ver detalle | Enlace | Ver detalle del pedido | Tocar | CUS-15 |
| Cancelar | Enlace (solo PENDING) | Cancelar pedido | Tocar | CUS-12.m1 |
| Ayuda | Enlace | ¿Algún problema? | Tocar | CUS-16 |
| Automático (entregado) | Evento | OrderDelivered | WS | CUS-13 |

**Estados:**
- PREPARING: sin repartidor, mapa centrado en la tienda
- READY sin repartidor: "Buscando repartidor…" con animación
- IN_TRANSIT: repartidor moviéndose
- Conexión perdida: píldora "Actualizando…" sobre el mapa; posición en gris

**Tiempo real:** Posición cada 5 s con interpolación suave; ETA y barra de pasos se actualizan por evento.

**Reglas:**
- Glass solo sobre el mapa con opacidad ≥ 78% para contraste AA

**Notas para Figma:** Variantes `estado=preparando|buscando|en-camino` × `tema=claro|oscuro`. Componentes `GlassBar`, `TrackingSheet`, `StepBar/4`, `CourierCard`.

**Enlaces entrantes en el prototipo:** CUS-03, CUS-11, CUS-14, CUS-23

---

### CUS-13 · Pedido entregado

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Cerrar el ciclo: confirmar la entrega y calificar en 2 toques.

**Se llega desde:** CUS-12 al recibir OrderDelivered · Push "Pedido entregado"

**Datos:** `order(id)` + foto de entrega (S3, verificada por ai-vision) + `rate(orderId, store, courier)`.

**Layout (de arriba abajo):**
1. Ilustración de celebración + "¡Entregado!"
2. Miniatura de la foto de entrega (tocar para ampliar)
3. Calificar tienda: 5 caras / estrellas
4. Calificar repartidor: pulgar arriba/abajo + chips (Rápido, Amable, Cuidadoso)
5. Botón "Listo"
6. Enlace "Algo salió mal"
7. Texto "Te enviamos la factura a tu correo"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Foto de entrega | Imagen-botón | aria-label "Ver foto de entrega" | Tocar | Visor a pantalla completa |
| Calificación tienda | Rating 1–5 | ¿Qué tal La Espiga? | Tocar | Guarda |
| Calificación repartidor | Pulgares + chips | ¿Y Jorge? | Tocar | Guarda |
| Listo | Botón primario | Listo | Tocar | CUS-03 |
| Algo salió mal | Enlace | Algo salió mal | Tocar | CUS-16 |

**Estados:**
- Foto en revisión: miniatura con chip "En revisión"

**Enlaces entrantes en el prototipo:** CUS-12

---

### CUS-14 · Mis pedidos

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Ver pedidos activos y pasados.

**Se llega desde:** Pestaña Pedidos

**Datos:** `myOrders(page)` (order-query, esquema order_read).

**Layout (de arriba abajo):**
1. Título "Pedidos"
2. Sección "En curso" (tarjetas con chip y ETA)
3. Sección "Anteriores": fila con logo, tienda, fecha, total, chip y "Repetir"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Pedido en curso | Tarjeta-enlace | La Espiga · En camino · 12 min | Tocar | CUS-12 |
| Pedido anterior | Fila-enlace | Farmacia del Valle · 3 dic · $X | Tocar | CUS-15 |
| Repetir | Botón pequeño | Repetir | Tocar | Carga el carrito con los mismos productos → CUS-08 |

**Estados:**
- Vacío: "Aún no tienes pedidos" + "Explorar tiendas" (→ CUS-03)
- Cargando: skeleton

**Enlaces entrantes en el prototipo:** CUS-03, CUS-15

---

### CUS-15 · Detalle de pedido

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Consultar un pedido: qué se pidió, cuánto costó, qué pasó y la factura.

**Se llega desde:** CUS-14 · CUS-12 · CUS-11 (rechazado) · CUS-12.m1

**Datos:** `order(id)` + `invoice(orderId)` (billing-sri-acl: estado, clave de acceso, RIDE PDF).

**Layout (de arriba abajo):**
1. Barra: atrás + "Pedido #4821"
2. Chip de estado + fecha y hora
3. Tienda (logo, nombre, enlace)
4. Ítems con opciones y precios
5. Totales y método de pago
6. Línea de tiempo (Creado 12:01 · Aceptado 12:02 · …)
7. Factura: estado + "Descargar RIDE (PDF)"
8. Botones "Repetir pedido" y "Reportar un problema"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-14 |
| Tienda | Enlace | Panadería La Espiga | Tocar | CUS-06 |
| Descargar RIDE | Botón secundario | Descargar factura (PDF) | Tocar | Abre el PDF |
| Repetir pedido | Botón primario | Repetir pedido | Tocar | CUS-08 |
| Reportar un problema | Botón de texto | Reportar un problema | Tocar | CUS-16 |

**Estados:**
- Rechazado/cancelado: banner con motivo y estado del reembolso
- Factura en cola: "Tu factura se está procesando"
- Efectivo: sin reembolso, muestra "Pagado en efectivo"

**Enlaces entrantes en el prototipo:** CUS-11, CUS-12, CUS-12.m1, CUS-14, CUS-16

---

### CUS-16 · Reportar un problema

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Abrir una disputa con evidencia en < 1 min.

**Se llega desde:** CUS-13 · CUS-15 · CUS-12

**Datos:** `openDispute(orderId, reason, items, photos, text)` → merchant-ops → n8n `dispute-escalation`.

**Layout (de arriba abajo):**
1. Barra: atrás + "¿Qué pasó?"
2. Paso 1 motivos: Falta un producto · Producto dañado · Pedido equivocado · Nunca llegó · Otro
3. Paso 2: seleccionar ítems afectados (checkbox)
4. Paso 3: fotos (hasta 3) + descripción
5. Botón "Enviar reporte"
6. Confirmación: "Recibimos tu reporte" + número de caso + tiempo de respuesta

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Motivo | Lista de radio | Falta un producto | Tocar | Siguiente paso |
| Ítems | Checkbox | Pan de yuca ×2 | Tocar | — |
| Agregar foto | Botón | Agregar foto | Tocar | Cámara o galería |
| Enviar reporte | Botón primario | Enviar reporte | Tocar | Confirmación → "Volver al pedido" (CUS-15) |

**Estados:**
- Enviando
- Enviado (caso #D-0193)

**Notas para Figma:** Un frame por paso + confirmación.

**Enlaces entrantes en el prototipo:** CUS-12, CUS-13, CUS-15

---

### CUS-17 · Favoritos

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Volver a tiendas preferidas y repetir pedidos.

**Se llega desde:** CUS-03 tarjeta Favoritos

**Datos:** `favorites()` + último pedido por tienda.

**Layout (de arriba abajo):**
1. Título "Tus favoritos"
2. Cuadrícula de tiendas 2 columnas (logo, nombre, estado)
3. Bajo cada una: "Repetir último pedido"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Tienda | Tarjeta-enlace | La Espiga | Tocar | CUS-06 |
| Repetir | Botón pequeño | Repetir último pedido | Tocar | CUS-08 |
| Quitar | Botón de ícono | aria-label "Quitar de favoritos" | Tocar | Quita con Deshacer |

**Estados:**
- Vacío: "Toca el corazón en una tienda para guardarla aquí"

**Enlaces entrantes en el prototipo:** CUS-03, CUS-06

---

### CUS-18 · Promos y puntos

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Mostrar ofertas cercanas y los puntos acumulados por comercio (fidelización).

**Se llega desde:** CUS-03 tarjeta Promos

**Layout (de arriba abajo):**
1. Pestañas Promos · Mis puntos
2. Promos: tarjetas con tienda, oferta y vigencia
3. Mis puntos: lista por comercio con barra de progreso a la próxima recompensa

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Promo | Tarjeta-enlace | 2×1 en pan de yuca · hasta el domingo | Tocar | CUS-06 |
| Puntos de tienda | Fila | La Espiga · 80/100 pts | Tocar | CUS-06 |

**Estados:**
- Sin promos: "Hoy no hay promos cerca, vuelve mañana"

**Enlaces entrantes en el prototipo:** CUS-03

---

### CUS-19 · Perfil

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Concentrar la cuenta y los ajustes.

**Se llega desde:** Pestaña Perfil

**Datos:** `me()`.

**Layout (de arriba abajo):**
1. Avatar con iniciales + nombre + correo
2. Lista: Mis direcciones · Métodos de pago · Datos de facturación · Notificaciones · Ajustes · Ayuda
3. Botón "Cerrar sesión"
4. Versión de la app

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Mis direcciones | Fila-enlace | Mis direcciones | Tocar | CUS-20 |
| Métodos de pago | Fila-enlace | Métodos de pago | Tocar | CUS-21 |
| Datos de facturación | Fila-enlace | Datos de facturación | Tocar | CUS-22 |
| Notificaciones | Fila-enlace | Notificaciones | Tocar | CUS-23 |
| Ajustes | Fila-enlace | Ajustes | Tocar | CUS-24 |
| Cerrar sesión | Botón secundario | Cerrar sesión | Tocar | Confirmación → SHR-02 |

**Enlaces entrantes en el prototipo:** CUS-03, CUS-20, CUS-21, CUS-24

---

### CUS-20 · Mis direcciones

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Administrar direcciones guardadas.

**Se llega desde:** CUS-19

**Layout (de arriba abajo):**
1. Barra: atrás + "Mis direcciones"
2. Lista (ícono etiqueta, nombre, línea, menú ⋯)
3. Botón "Agregar dirección"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-19 |
| Dirección | Fila | Casa · Conocoto, Calle 3 | Tocar ⋯ | Editar (→ CUS-02) · Predeterminada · Eliminar |
| Agregar dirección | Botón primario | Agregar dirección | Tocar | CUS-02 |

**Estados:**
- Vacío: "Agrega tu primera dirección"

**Enlaces entrantes en el prototipo:** CUS-19

---

### CUS-21 · Métodos de pago

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Guardar tarjetas (tokenizadas en sandbox).

**Se llega desde:** CUS-19 · CUS-09

**Layout (de arriba abajo):**
1. Barra: atrás + "Métodos de pago"
2. Tarjetas guardadas (marca, •••• 4242, vence)
3. Efectivo (siempre disponible)
4. Botón "Agregar tarjeta" → formulario: número, vence, CVV, nombre

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-19 |
| Agregar tarjeta | Botón primario | Agregar tarjeta | Tocar | Formulario en la misma pantalla |
| Guardar tarjeta | Botón primario | Guardar | Tocar | Valida con la pasarela → lista |

**Reglas:**
- La app nunca guarda el número: solo el token de la pasarela

**Enlaces entrantes en el prototipo:** CUS-09, CUS-19

---

### CUS-22 · Datos de facturación

**P1** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Definir a nombre de quién sale la factura electrónica (SRI).

**Se llega desde:** CUS-19 · CUS-09

**Datos:** Perfil fiscal en billing-sri-acl.

**Layout (de arriba abajo):**
1. Barra: atrás + "Datos de facturación"
2. Interruptor "Consumidor final"
3. Si está apagado: tipo (Cédula · RUC · Pasaporte), número, razón social / nombre, correo, dirección, teléfono
4. Botón "Guardar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | Pantalla de origen |
| Consumidor final | Switch | Facturar como consumidor final | Tocar | Oculta/mostrar el formulario |
| Guardar | Botón primario | Guardar | Tocar | Toast "Datos guardados" → origen |

**Estados:**
- Número inválido: mensaje bajo el campo

**Reglas:**
- Valida cédula (10 dígitos, módulo 10) y RUC (13 dígitos)

**Enlaces entrantes en el prototipo:** CUS-09, CUS-19

---

### CUS-23 · Notificaciones

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Revisar avisos recientes.

**Se llega desde:** CUS-03 campana · CUS-19

**Layout (de arriba abajo):**
1. Lista agrupada Hoy / Esta semana: ícono, título, texto, hora; no leídas con punto

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Aviso de pedido | Fila-enlace | Tu pedido va en camino | Tocar | CUS-12 |
| Aviso de promo | Fila-enlace | 2×1 en La Espiga | Tocar | CUS-06 |

**Estados:**
- Vacío: "Todo al día"

**Enlaces entrantes en el prototipo:** CUS-03, CUS-19

---

### CUS-24 · Ajustes

**P2** · Rol: `CUSTOMER` · Plataforma: Móvil 390 + web responsive · Frame base 390×844

**Objetivo.** Preferencias de la app.

**Se llega desde:** CUS-19

**Layout (de arriba abajo):**
1. Tema: Claro · Oscuro · Sistema
2. Notificaciones: Pedidos (siempre) · Promos (switch)
3. Idioma: Español
4. Eliminar cuenta (enlace rojo)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Tema | Segmentado | Claro · Oscuro · Sistema | Tocar | Aplica al instante |
| Promos | Switch | Recibir promociones | Tocar | Guarda |
| Eliminar cuenta | Enlace destructivo | Eliminar mi cuenta | Tocar | Diálogo de confirmación con escritura de "ELIMINAR" |
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUS-19 |

**Enlaces entrantes en el prototipo:** CUS-19

---
