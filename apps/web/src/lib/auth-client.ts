import { emailOTPClient, inferAdditionalFields } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

/**
 * Cliente de Better Auth para el navegador.
 *
 * En desarrollo, Vite proxya `/api` a la API en 3000; en producción la SPA y
 * la API comparten origen. Por eso `baseURL` es el origen actual y no una URL
 * fija: evita secretos y configuración por ambiente en el bundle.
 *
 * El envío del OTP no se hace desde el cliente (`sendVerificationOtp`): va por
 * `POST /api/request-otp`, que aplica allowlist, Origin y rate limit.
 */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  plugins: [
    emailOTPClient(),
    // Refleja el campo `role` que el servidor agrega al usuario. Los valores
    // vienen de la sesión, nunca del cliente.
    inferAdditionalFields({
      user: {
        role: { type: 'string', required: false, defaultValue: 'user', input: false },
      },
    }),
  ],
});
