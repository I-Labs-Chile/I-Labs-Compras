# Sistema visual i-labs · Guía para herramientas internas

Versión 1.0 · noviembre 2026

Este sistema define cómo se ve, se mueve y se comporta todo el software interno de i-labs: panel de robots, talleres, rendiciones, inventario, leads y lo que venga. No es una página web: es un armazón de trabajo que se reutiliza en cada sistema para que todos se sientan parte de lo mismo.

Nace de dos necesidades del equipo. El lado técnico (ingeniería, operaciones, administración del backend) necesita operar rápido con teclado, ver estados exactos e IDs. El lado humanista (pedagogía, comunicaciones, talleristas) necesita entender el flujo de un vistazo, con contexto y blancos grandes. Por eso el sistema junta dos formas de trabajar sobre el mismo dato: **la lista para operar y el tablero para entender**.

---

## 1. Principios

1. **Un registro, dos vistas.** Cada módulo se puede ver como lista o como tablero. La selección, los filtros, la búsqueda y los cambios son compartidos. El inspector no se mueve al cambiar de vista.
2. **Los estados se nombran por significado.** Cada módulo tiene sus estados de negocio, pero cada uno se asigna a uno de seis significados. El color sale del significado, nunca del módulo.
3. **El color tiene trabajo, no decora.** Navy es marca y acción principal. Cian es foco. Naranja, morado, rojo, verde y gris son exclusivamente estados. Si un color no comunica algo, no va.
4. **Todo se deshace.** Cambiar estado, borrar, mover o editar muestra un aviso con Deshacer durante 5 segundos. Nada destructivo sin salida.
5. **Teclado y mano a la vez.** Cada acción tiene un atajo para quien opera todo el día y un blanco cómodo para quien usa tablet o celular en sala.
6. **El movimiento explica.** Las cosas viajan de donde estaban a donde van. Nada se anima para decorar.
7. **Español claro.** Textos en español chileno, inclusivos ("niñas y niños"), sin anglicismos en botones, sin rayas largas en los textos. Fechas como "sáb 4 dic", pesos con punto de miles ($18.500).
8. **Datos de niñas y niños, mínimos.** Las vistas muestran curso y docente, nunca nombres de estudiantes.

---

## 2. Estados semánticos

| Significado | Token | Cuándo usarlo | Robots | Talleres | Rendiciones |
|---|---|---|---|---|---|
| Inactivo | `idle` | Existe pero no está en uso ni pide nada | Libre | Borrador | Borrador |
| Activo | `active` | Está funcionando ahora | En clase | Inscripciones abiertas | |
| En espera | `waiting` | Espera a otra persona o sistema | Esperando QR | | Enviada |
| Atención | `attention` | Necesita que alguien haga algo pronto | Cargando | Por confirmar | Observada |
| Bloqueado | `blocked` | No puede seguir, error o descartado | Mantención | Cancelado | Rechazada |
| Listo | `done` | Terminó bien | | Lleno | Aprobada |

Reglas:
- Máximo 6 estados por módulo, en orden de flujo (así se ordenan las columnas del tablero).
- El chip de estado lleva **siempre texto**. El color confirma, no explica (accesibilidad y daltonismo).
- Cada estado tiene tres valores: `--s-x` (punto, borde de columna), `--s-x-bg` (fondo de chip y columna), `--s-x-ink` (texto). Usa siempre el trío, no mezcles.
- Un módulo nuevo **no inventa colores**: asigna sus estados a estos seis.

---

## 3. Color

### Marca y superficie

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--il-bg` | #F5F6F9 | #0A0E22 | Fondo de la aplicación |
| `--il-surface` | #FFFFFF | #11163A | Paneles, filas, fichas |
| `--il-sunken` | #EEF0F5 | #0D1230 | Encabezados de tabla, segmentados |
| `--il-ink` | #11152F | #E9ECFF | Texto principal |
| `--il-mut` | #5B6079 | #9AA1C7 | Texto secundario, etiquetas |
| `--il-line` | #E1E4EC | #252B55 | Bordes y divisores |
| `--il-line2` | #CDD2DD | #343B6B | Bordes de inputs y botones |
| `--il-brand` | #0D2676 | #8EA2FF | Marca, acción principal, enlaces |
| `--il-on-brand` | #FFFFFF | #0A0E22 | Texto sobre marca |
| `--il-rail` | #0D2676 | #070B1F | Barra de módulos |
| `--il-focus` | #3BE8FB | #3BE8FB | Anillo de foco |
| `--il-sel` | #E8EDFF | #1B2560 | Fila o ficha seleccionada |

El modo claro u oscuro lo decide el sistema operativo, o la app con `data-theme="light|dark"` en `<html>`. Los tokens usan `light-dark()`, así que no hay que duplicar estilos.

Los colores base vienen de la app i-bots (navy #0D2676, cian #3BE8FB, naranja #FF8B00, morado #7500DB). Pendiente: confirmar contra el manual de marca madre de i-labs; si cambia, solo se tocan `--il-brand`, `--il-rail` y `--il-rail-on`.

---

## 4. Tipografía

- **Figtree** para toda la interfaz (400 a 800). Humanista y legible, cálida sin ser infantil.
- **Geist Mono** solo para IDs, cifras, horas, porcentajes y atajos de teclado.

| Estilo | Tamaño | Peso | Uso |
|---|---|---|---|
| display | 28 | 800 | Título de página o dashboard |
| title | 20 | 800 | Título del inspector |
| section | 16 | 700 | Encabezados de grupo |
| body | 14 | 400 | Texto de interfaz (15 en densidad cómoda) |
| label | 13 | 600 | Chips, encabezados de tabla, etiquetas |
| data | 13 | 400 mono | IDs, cifras |

Reglas: nada bajo 13 px. Inputs siempre a 16 px (evita zoom en iOS). Cifras alineadas a la derecha con `tabular-nums`. Etiquetas en minúscula inicial, nunca en mayúsculas espaciadas.

---

## 5. Espacio, radios y elevación

Espacio en base 4 px: `--sp-1` 4 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-6` 24 · `--sp-8` 32 · `--sp-12` 48.

| Uso | Valor |
|---|---|
| Ícono a texto | 4 |
| Entre chips y botones | 8 |
| Celdas, interior de fichas, gap de columnas | 12 |
| Margen de vista (compacta) | 16 |
| Margen de vista (cómoda) | 20 |
| Interior de paneles | 24 |

Radios: `sm` 6 (inputs, botones, filas), `md` 10 (fichas), `lg` 14 (columnas, paneles, modales), `pill` (chips de estado y filtros).

Elevación: `e1` ficha en reposo (borde de 1 px más una sombra mínima) · `e2` hover y arrastre · `e3` modales, paleta de comandos y avisos. Nada de sombras grandes y difusas en reposo.

---

## 6. Densidad

Se cambia con `data-density="compact|comfy"` en el contenedor de la app.

| | Compacta | Cómoda |
|---|---|---|
| Para | Oficina, teclado, operar mucho | Tablet o celular en sala, revisión |
| Alto de fila | 36 px | 46 px |
| Margen de vista | 16 px | 20 px |
| Botones | 34 px | 44 px |
| Texto base | 14 px | 15 px |

Solo cambia el espaciado. Color, tipografía y componentes son los mismos. Recordar la elección por persona (localStorage).

---

## 7. Movimiento

### Tokens

| Token | Valor | Uso |
|---|---|---|
| `--d-instant` | 80 ms | Presionar botón |
| `--d-fast` | 140 ms | Hover, cambios de color, salir |
| `--d-base` | 220 ms | Avisos, mover elementos, paleta |
| `--d-slow` | 320 ms | Paneles, cambio de vista |
| `--ease-std` | cubic-bezier(.2,0,0,1) | Por defecto |
| `--ease-in` | cubic-bezier(0,0,.2,1) | Algo entra en pantalla |
| `--ease-out` | cubic-bezier(.4,0,1,1) | Algo sale |
| `--ease-spring` | cubic-bezier(.34,1.36,.64,1) | Soltar, contadores, avisos |

Con `prefers-reduced-motion: reduce` todas las duraciones bajan a 0. No hay excepciones.

### Patrones

| Momento | Qué pasa |
|---|---|
| Cambio de estado | La ficha o fila viaja a su nueva posición (FLIP, 260 ms, estándar) y deja un destello del color de fondo del estado (900 ms). |
| Ordenar o filtrar | Las filas se deslizan a su nuevo lugar; las que aparecen entran con fundido y escala 0,97 a 1. |
| Cambio de vista | El contenido entra desde 8 px abajo con fundido (lento, entrada). |
| Inspector | Se abre desde la derecha (24 px más fundido, lento, estándar). En teléfono sube como hoja inferior. |
| Arrastrar | La ficha se levanta: escala 1,03, giro 0,8°, sombra e2, opacidad 0,55 en el origen. La columna destino muestra borde del color del estado y escala 1,01. |
| Contadores | El número cae 6 px desde arriba con curva elástica cuando cambia. |
| Avisos | Suben 16 px con curva elástica; se van solos a los 5 s. |
| Paleta de comandos | Escala de 0,97 a 1 con fundido. |
| Control segmentado | La pastilla se desliza bajo la opción activa (base, estándar). |

Implementación de referencia en `examples/motion.ts`.

---

## 8. Anatomía del armazón

```
┌──────┬──────────────────────────────────────────────┐
│      │ Barra superior 52 · i-labs / Módulo · Buscar · Comandos │
│ Rail ├──────────────────────────────────────────────┤
│  56  │ Herramientas · filtros por estado · densidad · Lista|Tablero │
│      ├───────────────────────────────┬──────────────┤
│      │ Vista lista o tablero         │ Inspector    │
│      │ margen 16 / 20                │ 320          │
└──────┴───────────────────────────────┴──────────────┘
```

- **Rail:** un ícono por módulo (Lucide, trazo 2). El activo lleva fondo y una barra cian a la izquierda.
- **Barra superior:** ruta (i-labs / Módulo), búsqueda con atajo `/`, botón de comandos con `Ctrl K`. La acción principal del módulo (por ejemplo "Crear robot") va aquí, a la derecha.
- **Herramientas:** filtros por estado con contador, control de densidad y de vista.
- **Inspector:** ID en mono, título, chip de estado, campos (etiqueta y valor), "Mover a" con atajos 1 a 6, acciones del módulo. Se cierra con Esc o la X.

Bajo 760 px: el rail pasa arriba como barra horizontal; el tablero muestra una columna por pantalla con desplazamiento lateral; el inspector es una hoja inferior de hasta 62 % del alto; se ocultan los atajos.

---

## 9. Teclado

| Atajo | Acción |
|---|---|
| `Ctrl K` / `⌘ K` | Paleta de comandos (módulos, vistas, registros, acciones) |
| `/` | Ir a la búsqueda |
| `L` / `T` | Vista lista / tablero |
| `↑` `↓` | Moverse entre registros |
| `Enter` | Abrir en el inspector |
| `1` a `6` | Mover el registro seleccionado a ese estado |
| `Esc` | Cerrar paleta o inspector |

Los atajos de una letra no se activan mientras se escribe en un campo.

---

## 10. Componentes

Todos en `css/components.css` con prefijo `.il-`.

- **Botón** `.il-btn`, `.il-btn--primary`, `.il-btn--ghost`. Uno primario por pantalla como máximo.
- **Estado** `.il-state` con `data-s`. El componente más importante: siempre texto más punto.
- **Filtro** `.il-chip` con `aria-pressed` y contador `.il-count`.
- **Segmentado** `.il-seg` con `.il-seg__thumb`.
- **Búsqueda** `.il-search`, **campo** `.il-input` con `aria-invalid` y `.il-error` debajo.
- **Medidor** `.il-meter` con `--v` (porcentaje) y `--c` (color). Rojo bajo 25 % cuando es batería.
- **Tabla** `.il-table`, orden con `aria-sort`, selección con `aria-selected`, números con `.il-num`.
- **Tablero** `.il-board`, `.il-column` (con `data-s`), `.il-card`, `.il-empty`.
- **Inspector** `.il-inspector`, `.il-fields`.
- **Aviso** `.il-toast` con botón Deshacer.
- **Paleta** `.il-palette`.
- **Atajo** `.il-kbd`.

### Estados vacíos y errores

- Un vacío siempre dice qué hacer: "Arrastra aquí para dejarlo en mantención", "Nada coincide. Prueba Todos o borra la búsqueda".
- Un error dice qué pasó y cómo arreglarlo, en español simple, debajo del campo: "El monto solo puede tener números".
- Nunca "Error 500" a secas: "No pudimos guardar. Revisa tu conexión y vuelve a intentar".

---

## 11. Cómo crear un módulo nuevo

1. Define sus estados de negocio en orden de flujo (máximo 6) y asigna cada uno a un significado.
2. Define las columnas de la lista: primero el ID (mono), luego el nombre (en negrita), luego lo que se compara, el estado y una cifra o medidor.
3. Define la ficha del tablero: título, subtítulo de contexto, y un pie con medidor o cifra más el ID.
4. Define los campos del inspector y sus acciones propias.
5. Agrega el ícono al rail y la acción principal a la barra superior.

Contrato en `examples/module.example.ts`. Nada más cambia: el armazón, los filtros, la búsqueda, el deshacer, los atajos y el movimiento vienen dados.

---

## 12. Lo que no se hace

- Colores nuevos para un módulo. Se usan los seis significados.
- Estados solo con color, sin texto.
- Mayúsculas espaciadas, numeraciones decorativas (01, 02), barras de acento en tarjetas, degradados morados.
- Animaciones que no expliquen un cambio, o que no respeten reducir movimiento.
- Modales para editar un registro: se edita en el inspector.
- Acciones destructivas sin deshacer.
- Texto bajo 13 px o inputs bajo 16 px.
