# ADR 0011 — Export CSV seguro

## Contexto

El panel admin exporta las solicitudes cerradas a CSV para análisis en
Excel/hojas de cálculo. El archivo contiene datos de usuarios y montos, y se
genera a partir de datos que pueden contener texto libre (comentarios,
proyectos, artículos). Hay dos riesgos: que Excel/Sheets interprete celdas
como **fórmulas** (inyección de fórmulas) y que el archivo se vea mal con
acentos/UTF-8.

## Decisión

- **BOM UTF-8** al inicio del archivo para que Excel reconozca la codificación.
- **Quoting RFC 4180**: campos con coma, comillas o saltos de línea entre
  comillas; comillas duplicadas escapadas.
- **Neutralización de fórmulas**: cualquier celda que empiece con `=`, `+`,
  `-`, `@`, tabulador o CR (con espacios iniciales permitidos) se prefija con
  apóstrofo (`'`).
- `Content-Disposition` con filename sanitizado (sin `/`, `\`, `.`/`..` ni
  nombres ocultos) y extensión `.csv` forzada.
- `Cache-Control: no-store` en la respuesta.
- Tope de **5000 filas**: si se excede, responde `413` en lugar de generar un
  archivo gigante.
- Rate limit propio: **5 exportaciones/hora** por usuario admin.
- Solo admin (`requireAdmin`) y con los filtros aplicados por el usuario.

## Alternativas

- **XLSX nativo:** más pesado de generar sin dependencias y no mejora el
  riesgo de fórmulas; CSV es suficiente para el caso.
- **TSV:** mismo riesgo de inyección y peor soporte de escaping; RFC 4180 es
  el estándar esperado por hojas de cálculo.
- **Escapar solo comillas, sin neutralizar fórmulas:** la celda
  `=HYPERLINK(...)` se ejecutaría al abrir el archivo (ataque de cliente).
- **Sin BOM:** Excel en Windows puede interpretar UTF-8 como Latin-1 y
  romper acentos.
- **Sin límite de filas:** un export masivo satura el plan compartido y
  amplía la fuga de datos en un solo archivo.

## Consecuencias

- Un comentario malicioso se exporta como texto inofensivo (prefijo `'`).
- El archivo abre correctamente en Excel con acentos y ñ.
- Los límites (5000 filas, 5/hora) acotan abuso y carga.
- El filename sanitizado evita path traversal en el diálogo de guardado.
- La UI revoca el object URL después de descargar.
- Deuda: forzar extensión `.csv` en todos los caminos del filename y tests
  e2e permanentes del CSV en CI.

## Estado

Aceptada

## Fecha

2026-11-28
