# BarrioMarket — Catálogo de componentes (biblioteca de Figma)

> Cada componente se construye en la página **02 · Componentes** con auto layout, usando las variables de `tokens.json` (nunca colores sueltos). Las variantes se nombran `propiedad=valor`. La columna "Clase en el prototipo" indica la clase CSS equivalente en `BarrioMarket-Prototipo.html`, para copiar medidas exactas.

## 1. Fundamentos (página 01 · Fundamentos)

| Pieza | Contenido | Origen |
|---|---|---|
| Colecciones de variables | `primitives` (1 modo), `semantic` (modos `light`/`dark`), `order-status` (`light`/`dark`), `spacing`, `radius`, `size` | `tokens.json` → `collections` |
| Estilos de texto | `display/xl`, `display/lg`, `heading/lg`, `heading/md`, `heading/sm`, `body/lg`, `body/md`, `body/md-strong`, `body/sm`, `label/md`, `label/sm`, `overline`, `numeric/xl` | `tokens.json` → `typography.styles` |
| Estilos de efecto | `shadow/1`, `shadow/2`, `shadow/3`, `glass` (fondo `bg/glass` + desenfoque 16) | `tokens.json` → `effects` |
| Fuentes | Bricolage Grotesque (títulos), Nunito Sans (texto), de Google Fonts | `typography.families` |
| Iconos | Juego de trazo 2 px, 24×24, esquinas redondeadas (≈ 55 iconos: home, search, bag, user, bell, heart, tag, pin, phone, chat, camera, card, cash, moto, print…) | `proto/core.js` → objeto `P` (paths SVG) |
| Marca blanca | 4 modos extra de la colección `brand` para la demo: `barriomarket`, `espiga`, `farmacia`, `fruteria` | `tokens.json` → `brand.tenantOverride.examples` |

## 2. Componentes base

| Componente | Variantes | Medidas clave | Clase en el prototipo |
|---|---|---|---|
| `Button` | `tipo=primario\|secundario\|neutro\|texto\|destructivo\|destructivo-borde` × `tamaño=sm(36)\|md(48)\|lg(56)\|xl(64)` × `estado=default\|hover\|deshabilitado\|cargando` × `ancho=auto\|lleno` | Radio 16 (sm 12, lg/xl 20); padding horizontal 20; label/md 15 | `.btn .p/.s/.n/.g/.x/.xo .sm/.lg/.xl .w` |
| `IconButton` | `estilo=sólido\|glass\|primario\|transparente` | 44×44, radio 14, icono 22 | `.ib` |
| `Kbd` | — | 22 alto, radio 6 | `.kbd` |
| `TextField` | `estado=vacío\|lleno\|foco\|error\|deshabilitado` × `tipo=línea\|área` × `ícono=sí\|no` | 48 alto, radio 12, borde 1,5 | `.field .inp` |
| `OtpInput` | `dígitos=0…6` × `estado=default\|error` | 6 celdas de 46×56 | `.otp` |
| `Checkbox` / `Radio` / `Switch` | `on=true\|false` (+ `deshabilitado`) | 22 / 22 / 46×28 | `.check` `.radio` `.sw` |
| `Segmented` | `opciones=2\|3` × `activo=1\|2\|3` | 46 alto, radio 14 | `.seg` |
| `Chip/Status` | `estado=PENDING\|PREPARING\|READY\|TRANSIT\|DELIVERED\|CANCELLED` × `punto=sí\|no` | 28 alto, pill | `.chip.st-*` |
| `Chip/AI` | `resultado=VERIFIED\|NEEDS_REVIEW\|REJECTED` | Igual que el anterior | `.chip` |
| `Chip/Invoice` | `estado=AUTHORIZED\|QUEUED\|REJECTED` | Igual que el anterior | `.chip` |
| `Tag` (filtro) | `on=true\|false` | 40 alto, radio 12 | `.tag` |
| `Stepper` | `valor` | 40 alto | `.stepper` |
| `Banner` | `tipo=aviso\|error\|éxito\|info` | Radio 14, icono + texto | `.banner` |
| `Toast` | — | Fondo tinta, radio 14 | `.toast` |
| `Avatar/Thumb` | `tamaño=32\|40\|48\|52\|64` × `fondo=marca\|suave` | Radio 12–14, inicial | `.thumb` `.avatar` |
| `ProgressBar` | `valor` | 8 alto | `.bar` |
| `StepBar/4` | `paso=0…4` | 4 segmentos de 6 alto | `.steps4` |
| `Skeleton` | `forma=línea\|bloque\|fila` | — | `.skel` |
| `Dropzone` | `estado=vacío\|arrastrando\|listo` | Borde discontinuo 2, radio 20 | `.dropzone` |

## 3. Componentes compuestos — móvil

| Componente | Variantes | Uso | Clase / función |
|---|---|---|---|
| `TopBar` | `tipo=título\|dirección\|búsqueda` × `atrás=sí\|no` | Todas las pantallas móviles | `tb()` |
| `BottomNav` | `activo=inicio\|buscar\|pedidos\|perfil` | Cliente | `bnav()` |
| `CartBar` | `marca` (color del comercio) | CUS-03, CUS-06 | `cartbar()` |
| `BentoCard/Order` | `estado=PENDING\|PREPARING\|READY\|TRANSIT\|DELIVERED\|ninguno` | CUS-03 | `.card.brand` |
| `BentoCard/Feature` | `tipo=favoritos\|promos` | CUS-03 | `.card` |
| `StoreRow` | `estado=abierta\|cerrada` | CUS-03, CUS-05 | `storeRow()` |
| `ProductRow` | `estado=disponible\|agotado\|tienda-cerrada` | CUS-06 | — |
| `StoreHeader` | `marca` × `estado=abierta\|cerrada` | CUS-06 | — |
| `Sheet` | `alto=40%\|60%\|90%` | CUS-03.m1, CUS-07, CUR-10 | `.sheet` |
| `Dialog` | `acciones=1\|2` × `destructivo=sí\|no` | `*.m1` | `.dialog` |
| `MapCanvas` | `tema=claro\|oscuro` × `ruta=sí\|no` × `repartidor=sí\|no` × `calor=sí\|no` | CUS-02, CUS-12, CUR-03/05/07 | `mapSvg()` |
| `GlassBar` | — | Sobre mapas | `.glass` |
| `TrackingSheet` | `estado=preparando\|buscando\|en-camino` | CUS-12 | — |
| `CourierCard` | — | CUS-12 | — |
| `OfferCard` | `pago=tarjeta\|efectivo` | CUR-04 | — |
| `SlideToConnect` | `estado=desconectado\|en-línea` | CUR-03 | — |
| `NavInstruction` | — | CUR-05, CUR-07 | — |
| `CountdownRing` | `segundos` | CUR-04, CUS-11 | `.ring` |
| `ListRow` | `izquierda=icono\|thumb\|radio\|check` × `derecha=chevron\|switch\|valor\|nada` × `estilo=tarjeta\|plano` | Muchas | `lrow()` |

## 4. Componentes compuestos — desktop

| Componente | Variantes | Uso | Clase / función |
|---|---|---|---|
| `Sidebar/Merchant` | `activo=` cada sección · `marca` | Todas las MER | `merSide()` |
| `Sidebar/Admin` | `activo=` cada sección | Todas las ADM | `admSide()` |
| `PageHeader` | `acciones=0\|1\|2` | Desktop | `head()` |
| `KpiCard` | `tono=normal\|alerta\|info\|aviso\|éxito` | MER-02, MER-12, ADM-01 | `kpi()` |
| `NewOrderCard` | `cola=0\|n` | MER-02 | — |
| `QueueRow` | `columna=preparando\|listos` | MER-02 | `queueRow()` |
| `SidePanel` | `ancho=480\|560` | MER-03, MER-09 | `.panel` |
| `DataTable` | `fila=normal\|seleccionada\|hover` × `densidad=40\|44` | MER-07/08/13, ADM-* | `table()` |
| `TicketPreview` | `ancho=58\|80` | MER-06 | — |
| `Heatmap` | — | MER-12 | — |
| `BarChart` | `barras=7\|16` | MER-12, ADM-01, CUR-11 | — |
| `ServiceStatus` | `estado=ok\|degradado\|caído` | ADM-12 | — |

## 5. Reglas para construir los componentes

1. **Variables siempre:** colores, radios y espaciados enlazados a variables, para que el cambio de modo (`light`/`dark`) y de marca (`brand`) funcione en todo el archivo.
2. **Auto layout en todo:** sin posiciones absolutas, salvo en los overlays (mapas, `Sheet` y `Dialog` sobre la pantalla).
3. **Texto real:** los textos de los componentes salen de las fichas (Partes 2–5), nada de "Lorem ipsum".
4. **Estados del pedido:** el chip toma sus colores de la colección `order-status`; nunca se enlaza a `brand`.
5. **Accesibilidad:** objetivo táctil mínimo de 44 (repartidor 56/64) y contraste ≥ 4,5:1, comprobado en los dos modos.
