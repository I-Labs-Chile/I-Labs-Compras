# Bitácoras de sesión

Convención para documentar el trabajo realizado en cada sesión de
desarrollo: qué se hizo, qué se decidió, con qué commits y con qué evidencia.

## Cuándo crear una bitácora

- Al cerrar una sesión de implementación multi-slice.
- Ante un incidente de deploy o seguridad relevante.
- Ante una escalada STUCK o una decisión que cambia el rumbo.

Para cambios chicos, alcanza con el mensaje de commit y, si hace falta, una
ADR.

## Nombre del archivo

```
docs/sessions/YYYY-MM-DD-<slug>.md
```

- Fecha de inicio en formato ISO (`YYYY-MM-DD`).
- Slug corto en minúsculas y guiones: `2026-11-27-28-implementacion`,
  `2026-12-03-deploy-hotfix`.
- Si la sesión abarca dos días, usar el rango en el slug.

## Plantilla

```markdown
# Sesión — <título corto>

- **Fecha:** YYYY-MM-DD (o rango)
- **Objetivo:** una frase con qué se quería lograr
- **Estado final:** live / bloqueada / en pausa

## Qué se hizo

- Slice N — descripción (commit `hash`)
- …

## Decisiones

- Decisión 1 y por qué
- …

## Gates

| Gate              | Resultado | Notas |
| ----------------- | --------- | ----- |
| tester            | PASS/FAIL | …     |
| security-reviewer | PASS/FAIL | …     |

## Incidentes

- Qué pasó, cómo se detectó, cómo se resolvió (commits de fix).

## Evidencia

- URLs verificadas (health/ready 200), comandos clave, resultados de tests.

## Pendientes

- [ ] Tarea pendiente con responsable si aplica
```

## Reglas

1. **Español claro**, conciso, orientado a quién retome el trabajo después.
2. **Sin secretos**: usar `<db_name>`, `<runtime_user>`, `<host>`, `<token>`.
   Nunca passwords, tokens, IPs ni IDs de cuenta del proveedor.
3. **No pegar** el contenido de `state/loop-state.md`: se usa como insumo, no
   se copia.
4. **Commits con hash corto** y mensaje Conventional Commits.
5. Los gates (`tester`, `security-reviewer`) se registran con su resultado
   real; un FAIL debe indicar la acción tomada.
6. Los pendientes quedan como checklist para retomar.

## Índice

| Sesión                                                          | Tema                             |
| --------------------------------------------------------------- | -------------------------------- |
| [2026-11-27-28-implementacion](2026-11-27-28-implementacion.md) | Slices 1-9, deploy y estado live |
