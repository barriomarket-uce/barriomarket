# BarrioMarket — Especificación UX v0.1 · Parte 3: Repartidor (móvil)

> Fichas generadas desde la fuente única de especificaciones. Convenciones, estados transversales, eventos y permisos: Parte 1. Prototipo visual: `BarrioMarket-Prototipo.html` (cada ID abre con `#ID`).

## Índice

| ID | Pantalla | Prioridad | Tipo |
|---|---|---|---|
| [CUR-01](#cur-01--alta y documentos) | Alta y documentos | P1 | Pantalla |
| [CUR-02](#cur-02--permisos) | Permisos | P0 | Pantalla |
| [CUR-03](#cur-03--inicio (mapa)) | Inicio (mapa) | P0 | Pantalla |
| [CUR-04](#cur-04--nueva oferta) | Nueva oferta | P0 | Pantalla |
| [CUR-05](#cur-05--rumbo al comercio) | Rumbo al comercio | P0 | Pantalla |
| [CUR-06](#cur-06--retiro en el comercio) | Retiro en el comercio | P0 | Pantalla |
| [CUR-07](#cur-07--rumbo al cliente) | Rumbo al cliente | P0 | Pantalla |
| [CUR-08](#cur-08--entrega con foto) | Entrega con foto | P0 | Pantalla |
| [CUR-09](#cur-09--entrega completada) | Entrega completada | P0 | Pantalla |
| [CUR-10](#cur-10--reportar incidencia) | Reportar incidencia | P1 | Pantalla |
| [CUR-11](#cur-11--ganancias) | Ganancias | P1 | Pantalla |
| [CUR-12](#cur-12--historial de viajes) | Historial de viajes | P2 | Pantalla |
| [CUR-13](#cur-13--perfil y vehículo) | Perfil y vehículo | P2 | Pantalla |
| [CUR-14](#cur-14--sin señal) | Sin señal | P1 | Pantalla |

---

## Repartidor (móvil)

### CUR-01 · Alta y documentos

**P1** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Completar el perfil de repartidor para ser aprobado.

**Se llega desde:** SHR-04 (cuenta nueva) · SHR-02 (cuenta en revisión)

**Datos:** `courierProfile` (auth-tenant) + fotos a S3; revisión en ADM-04.

**Layout (de arriba abajo):**
1. Barra "Tu perfil de repartidor" + progreso 3 pasos
2. Paso 1 Vehículo: tipo (Moto · Bici · Auto · A pie), placa, color
3. Paso 2 Documentos: foto de cédula, licencia (si motor), foto de perfil
4. Paso 3 Flota: "Independiente" o "Código de invitación de un comercio"
5. Botón "Enviar para revisión"
6. Estado posterior: tarjeta "En revisión · te avisamos en 24 h"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Tipo de vehículo | Tarjetas seleccionables | Moto · Bici · Auto · A pie | Tocar | Muestra/oculta placa y licencia |
| Subir documento | Botón con cámara | Tomar foto de la licencia | Tocar | Cámara con guía de encuadre |
| Código de flota | Input | Ej.: ESPIGA-7F2 | Escribir | Valida el código |
| Enviar para revisión | Botón primario 64 | Enviar para revisión | Tocar | Estado "En revisión" |
| Automático (aprobado) | Evento | Cuenta aprobada | Push | CUR-02 |

**Estados:**
- En revisión
- Rechazado: motivo + "Corregir" (vuelve al paso con problema)

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** ADM-04, CUR-13, SHR-04

---

### CUR-02 · Permisos

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Conseguir ubicación permanente, notificaciones y cámara, explicando por qué.

**Se llega desde:** SHR-01 (faltan permisos) · CUR-01 aprobado · SHR-02

**Layout (de arriba abajo):**
1. Ilustración de mapa con pin
2. "Para recibir viajes necesitamos:"
3. 3 filas con ícono, título y por qué: Ubicación siempre (para asignarte viajes cercanos y que el cliente te siga) · Notificaciones (para avisarte de ofertas) · Cámara (para la foto de entrega)
4. Cada fila con estado ✓ o botón "Permitir"
5. Botón "Continuar" (habilitado con ubicación + notificaciones)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Permitir ubicación | Botón | Permitir | Tocar | Diálogo del sistema; luego "Siempre" en ajustes |
| Permitir notificaciones | Botón | Permitir | Tocar | Diálogo del sistema |
| Permitir cámara | Botón | Permitir | Tocar | Diálogo del sistema |
| Continuar | Botón primario 64 | Continuar | Tocar | CUR-03 |
| Abrir ajustes | Enlace | Abrir ajustes del teléfono | Tocar (si se negó) | Ajustes del sistema |

**Estados:**
- Permiso negado: la fila muestra "Necesario" en rojo + "Abrir ajustes"

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** ADM-04, CUR-01, SHR-01

---

### CUR-03 · Inicio (mapa)

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Conectarse para recibir viajes y ver cómo va el día.

**Se llega desde:** CUR-02 · CUR-09 "Seguir en línea" · CUR-04 rechazado/expirado · SHR-01

**Datos:** MQTT: sesión `courier/{id}/status`; publica GPS cada 5 s cuando está En línea; `todayStats`.

**Layout (de arriba abajo):**
1. Mapa oscuro a pantalla completa con la posición propia y zonas de demanda (manchas ámbar)
2. Arriba: botón menú (≡) · píldora de estado · ganancias de hoy
3. Abajo hoja sólida: interruptor grande "Conectarse" (deslizar), texto "6 entregas · 3 h 20 min en línea"
4. En línea: la hoja dice "Buscando viajes cerca…" con pulso

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Menú | Botón de ícono | aria-label "Menú" | Tocar | Cajón: Ganancias (CUR-11) · Historial (CUR-12) · Perfil (CUR-13) · Cerrar sesión |
| Ganancias de hoy | Píldora-botón | Hoy $X | Tocar | CUR-11 |
| Conectarse | Deslizador 64 | Desliza para conectarte | Deslizar | Estado En línea (publica GPS) |
| Desconectarse | Deslizador 64 | Desliza para desconectarte | Deslizar | Estado Desconectado |
| Automático (oferta) | Evento | Oferta MQTT | MQTT | CUR-04 |

**Estados:**
- Desconectado (mapa atenuado)
- En línea buscando
- Sin señal: banner CUR-14
- Cuenta suspendida: hoja con motivo y contacto

**Tiempo real:** Recibe ofertas por MQTT en < 1 s desde que el pedido queda listo (HU-01).

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px. Variantes `estado=desconectado|en-linea|sin-senal`.

**Enlaces entrantes en el prototipo:** CUR-02, CUR-04, CUR-09, CUR-11, CUR-12, CUR-13, SHR-01, SHR-08

---

### CUR-04 · Nueva oferta

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Decidir en ≤ 15 s si se acepta un viaje.

**Se llega desde:** CUR-03 (MQTT)

**Datos:** Payload MQTT `courier/{id}/offers`: pedido, tienda, destino (barrio, no dirección exacta hasta aceptar), monto, distancia, tiempo, método de pago.

**Layout (de arriba abajo):**
1. Pantalla completa oscura con vibración y sonido
2. Anillo de cuenta regresiva 140 px con segundos
3. "Nuevo viaje"
4. Tarjeta: monto grande + "2,4 km · 9 min"; ruta retiro → entrega (tienda + dirección del comercio; barrio del cliente); chip "Efectivo $X" si cobra en efectivo
5. Botón "Aceptar viaje" 64 px
6. Botón "Rechazar" 56 px

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Aceptar viaje | Botón primario 64 | Aceptar viaje | Tocar | CUR-05 |
| Rechazar | Botón secundario 56 | Rechazar | Tocar | CUR-03 |
| Automático (expira) | Temporizador | 0 s | Fin del tiempo | CUR-03 con toast "La oferta expiró" |
| Automático (tomada por otro) | Evento | OfferRevoked | MQTT | CUR-03 con toast "Otro repartidor tomó este viaje" |

**Estados:**
- Aceptando: botón con spinner (confirmación del motor en Go)

**Reglas:**
- No se muestra la dirección exacta del cliente hasta aceptar (privacidad)

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-03

---

### CUR-05 · Rumbo al comercio

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Llegar a la tienda a retirar.

**Se llega desde:** CUR-04 aceptar

**Datos:** Ruta (proveedor de mapas); GPS por MQTT cada 5 s.

**Layout (de arriba abajo):**
1. Mapa con ruta a la tienda
2. Arriba: instrucción de giro grande ("En 200 m gira a la derecha")
3. Hoja: logo y nombre de la tienda, dirección, "Pedido #4821 · 3 productos", botones Llamar a la tienda · Abrir en Google Maps
4. Botón "Llegué al comercio" 64 px
5. Enlace "Reportar incidencia"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Llamar a la tienda | Botón de ícono | aria-label "Llamar a la tienda" | Tocar | Llamada |
| Abrir en Maps | Botón secundario | Abrir en Maps | Tocar | App de navegación externa |
| Llegué al comercio | Botón primario 64 | Llegué al comercio | Tocar (activo a < 150 m) | CUR-06 |
| Incidencia | Enlace | Reportar incidencia | Tocar | CUR-10 |

**Tiempo real:** La tienda ve "Jorge llega en X min" en MER-02.

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-04, CUR-10

---

### CUR-06 · Retiro en el comercio

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Verificar que se lleva el pedido correcto.

**Se llega desde:** CUR-05

**Layout (de arriba abajo):**
1. "Retira el pedido"
2. Código grande "#4821" para mostrar en el mostrador
3. Lista de ítems con checkbox
4. Si es efectivo: aviso "Cobra $X al cliente"
5. Botón "Confirmar retiro" 64 px (habilitado con todos los ítems marcados)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Ítem | Checkbox grande | 2 × Pan de yuca | Tocar | Marca |
| Confirmar retiro | Botón primario 64 | Confirmar retiro | Tocar | CUR-07 (evento OrderPickedUp) |
| Pedido no está listo | Enlace | El pedido aún no está listo | Tocar | Avisa al comercio y muestra cronómetro de espera |
| Incidencia | Enlace | Reportar incidencia | Tocar | CUR-10 |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-05

---

### CUR-07 · Rumbo al cliente

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Entregar con la ruta clara mientras el cliente lo sigue en vivo (HU-02).

**Se llega desde:** CUR-06

**Datos:** GPS por MQTT cada 5 s → tracking-service → WS al cliente; historial en DynamoDB.

**Layout (de arriba abajo):**
1. Mapa con ruta al cliente
2. Instrucción de giro arriba
3. Hoja: nombre del cliente, dirección completa + referencia ("portón verde"), nota de entrega, botones Llamar · Mensaje
4. Chip "Cobrar $X en efectivo" si aplica
5. Botón "Llegué" 64 px
6. Enlace "Reportar incidencia"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Llamar al cliente | Botón de ícono | aria-label "Llamar al cliente" | Tocar | Llamada enmascarada |
| Mensaje | Botón de ícono | aria-label "Enviar mensaje" | Tocar | Mensajes rápidos ("Estoy afuera", "Llego en 2 min") |
| Llegué | Botón primario 64 | Llegué | Tocar (activo a < 100 m) | CUR-08 |
| Incidencia | Enlace | Reportar incidencia | Tocar | CUR-10 |
| Automático (sin señal) | Evento | Pérdida de red | Sistema | CUR-14 (overlay) |

**Estados:**
- Sin señal: banner CUR-14; la navegación sigue con la última ruta

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-06

---

### CUR-08 · Entrega con foto

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Dejar evidencia de la entrega verificada por IA (REQ-25).

**Se llega desde:** CUR-07

**Datos:** Foto → S3 → ai-vision-service → VERIFIED / NEEDS_REVIEW / REJECTED.

**Layout (de arriba abajo):**
1. Paso 1: si es efectivo, "¿Cobraste $X?" con botón "Sí, cobré"
2. Paso 2: cámara a pantalla completa con guía "Que se vea el pedido y la puerta"
3. Paso 3: vista previa + "Usar foto" / "Repetir"
4. Paso 4: verificación (2–4 s) y resultado con chip

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Sí, cobré | Botón primario 64 | Sí, cobré $X | Tocar | Paso 2 |
| Disparador | Botón circular 72 | aria-label "Tomar foto" | Tocar | Paso 3 |
| Repetir | Botón secundario | Repetir | Tocar | Paso 2 |
| Usar foto | Botón primario 64 | Usar foto | Tocar | Verificación |
| Automático (verificada) | Resultado | Verificada | ai-vision | CUR-09 |
| Automático (en revisión) | Resultado | En revisión · tu pago está asegurado | ai-vision | CUR-09 |
| Automático (rechazada) | Resultado | No se ve el pedido. Toma otra foto. | ai-vision | Paso 2 (máx. 3 intentos; luego En revisión) |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px. Un frame por paso + 3 variantes de resultado.

**Enlaces entrantes en el prototipo:** CUR-07

---

### CUR-09 · Entrega completada

**P0** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Confirmar el viaje y volver a estar disponible.

**Se llega desde:** CUR-08

**Layout (de arriba abajo):**
1. Check grande verde + "¡Entrega completada!"
2. Ganancia del viaje (monto grande) + propina
3. Resumen: distancia, tiempo, efectivo a rendir
4. Botón "Seguir en línea" 64 px
5. Botón "Desconectarme"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Seguir en línea | Botón primario 64 | Seguir en línea | Tocar | CUR-03 (en línea) |
| Desconectarme | Botón secundario | Desconectarme | Tocar | CUR-03 (desconectado) |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-08

---

### CUR-10 · Reportar incidencia

**P1** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Avisar un problema durante el viaje sin salir del flujo.

**Se llega desde:** CUR-05 · CUR-06 · CUR-07

**Datos:** `reportIncident(orderId, type, photo?)` → merchant-ops (+ n8n si escala).

**Layout (de arriba abajo):**
1. Hoja sobre el viaje
2. Opciones grandes: El pedido no está listo · Cliente no responde · Dirección incorrecta · Pedido dañado · Accidente o emergencia
3. Según la opción: cronómetro de espera (cliente no responde, 5 min), foto, nota
4. Botón "Enviar"

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Opción | Botón de lista 56 | Cliente no responde | Tocar | Inicia cronómetro de 5 min y llama automáticamente |
| Accidente o emergencia | Botón destructivo 56 | Accidente o emergencia | Tocar | Llama al 911 + avisa a soporte |
| Enviar | Botón primario 64 | Enviar | Tocar | Vuelve al paso del viaje con banner "Soporte fue avisado" |
| Cerrar | Botón de ícono | aria-label "Cerrar" | Tocar | Paso del viaje (CUR-05/06/07) |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-05, CUR-06, CUR-07

---

### CUR-11 · Ganancias

**P1** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Ver cuánto se ganó y el efectivo por rendir.

**Se llega desde:** CUR-03 menú o píldora

**Datos:** `courierEarnings(period)` (reporting).

**Layout (de arriba abajo):**
1. Barra: atrás + "Ganancias"
2. Segmentado Hoy · Semana
3. Total grande + gráfico de barras por día/hora
4. Tarjetas: viajes, horas en línea, propinas, efectivo por rendir
5. Lista de viajes del período

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUR-03 |
| Período | Segmentado | Hoy · Semana | Tocar | Recalcula |
| Viaje | Fila-enlace | #4821 · 12:31 · $X | Tocar | CUR-12 (detalle) |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-03

---

### CUR-12 · Historial de viajes

**P2** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Consultar viajes pasados.

**Se llega desde:** CUR-03 menú · CUR-11

**Layout (de arriba abajo):**
1. Lista por día: hora, tienda → barrio, monto, chip de foto (Verificada/En revisión)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUR-03 |
| Viaje | Fila | La Espiga → Conocoto · $X | Tocar | Detalle en sheet (ruta, foto, tiempos) |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-03, CUR-11

---

### CUR-13 · Perfil y vehículo

**P2** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Ver y editar datos, documentos y flota.

**Se llega desde:** CUR-03 menú

**Layout (de arriba abajo):**
1. Foto + nombre + calificación
2. Vehículo y placa
3. Documentos con vencimiento
4. Flota: Independiente / Flota de La Espiga
5. Tema: Oscuro · Claro
6. Cerrar sesión

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Atrás | Botón de ícono | aria-label "Volver" | Tocar | CUR-03 |
| Editar vehículo | Fila-enlace | Moto · PBX-1234 | Tocar | CUR-01 (paso 1) |
| Cerrar sesión | Botón secundario | Cerrar sesión | Tocar | SHR-02 |

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px.

**Enlaces entrantes en el prototipo:** CUR-03

---

### CUR-14 · Sin señal

**P1** · Rol: `COURIER` · Plataforma: Móvil 390 · Frame base 390×844

**Objetivo.** Seguir trabajando con conectividad intermitente.

**Se llega desde:** Cualquier pantalla de viaje al perder red

**Datos:** Cola local de posiciones GPS; se envían en lote al reconectar (MQTT QoS 1).

**Layout (de arriba abajo):**
1. Banner ámbar persistente arriba: "Sin señal · guardando tu recorrido (12 puntos)"
2. La pantalla de abajo sigue usable (botones que requieren red quedan en cola)

**Elementos e interacciones:**

| Elemento | Tipo | Texto | Acción | Resultado / destino |
|---|---|---|---|---|
| Banner | Banner informativo | Sin señal · guardando tu recorrido | Reconexión | Desaparece y muestra toast "Conectado de nuevo" |

**Reglas:**
- Las acciones (Confirmar retiro, Llegué) se encolan y se envían con su hora real

**Notas para Figma:** Tema oscuro por defecto (claro opcional en CUR-13). Acción principal 64 px, secundaria 56 px. Se dibuja como overlay sobre CUR-07.

**Enlaces entrantes en el prototipo:** CUR-07

---
