# ADR 0002 — Email OTP en lugar de magic link

## Contexto

El plan original era magic link por email al dominio corporativo. Al revisar
la superficie de ataque se detectó que el magic link pone el token en el
**query string**: queda en logs de hosting, historial del navegador, previews
de correo y escáneres de enlaces. Además hacía falta un login sin registro
abierto, con allowlist de dominio y rate limiting anti-abuso.

## Decisión

Autenticación con **email OTP de 6 dígitos** (Better Auth `emailOTP`):

- El código viaja en el **body** del request, nunca en URL ni en access logs.
- Expiración 5 minutos, 3 intentos, `storeOTP: 'encrypted'` y
  `verification.storeIdentifier: 'hashed'`.
- Solicitud de código solo por el wrapper propio `POST /api/request-otp`, con
  validación de `Origin`, dominio `@i-labs.cl` y allowlist opcional.
- Rate limit en tres ventanas: 3/15 min por email, 10/5 min por IP,
  100/5 min global (cuota SMTP).
- Respuesta anti-enumeración: siempre `200 {ok:true}` para emails inválidos
  o externos, sin llamar a Better Auth.
- Envío fire-and-forget: la respuesta no depende del resultado del correo.
- Endpoints de envío directo del plugin bloqueados con `404` genérico.

## Alternativas

- **Magic link:** descartado por exponer el token en query strings (logs,
  historial, escáneres). Es la razón principal de este ADR.
- **Password + MFA:** passwords implican storage, reset, fuerza bruta y
  phishing; fuera del alcance para una app interna con dominio controlado.
- **OAuth con Google/Microsoft Workspace:** no hay IdP corporativo contratado;
  agregar uno era costo y dependencia innecesarios para el alcance.
- **Cloudflare Access:** viable como alternativa sin IdP, pero agrega un
  proveedor externo en el camino de login.

## Consecuencias

- El usuario pide código, lo ingresa y queda con sesión de 12 h.
- El OTP es de un solo uso y de corta vida; si el correo demora, hay cooldown
  de 60 s en la UI.
- El rate limit por email es independiente de la IP: un atacante con muchas
  IPs no puede fuerzar un email específico.
- El limitador vive en memoria: reinicio del proceso limpia cupos (aceptable
  en una instancia única).
- **Sin MFA:** el segundo factor queda pendiente (documentado como riesgo
  aceptado hasta incorporar MFA/step-up).

## Estado

Aceptada

## Fecha

2026-11-27
