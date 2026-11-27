import nodemailer, { type Transporter } from 'nodemailer';
import { getEnv, type Env } from '../config/env.js';

/** Hostinger SMTP: 465 con TLS implícito. */
const HOSTINGER_SMTP_PORT = 465;
const SMTP_TIMEOUT_MS = 10_000;
const DEFAULT_FROM = 'Compras i-labs <no-reply@i-labs.cl>';
const OTP_TTL_MINUTES = 5;

let transporter: Transporter | null = null;

/**
 * Transporte perezoso. Con SMTP configurado usa Hostinger; sin SMTP (dev/test)
 * usa `jsonTransport`, que renderiza el mensaje en memoria y permite verificar
 * el flujo sin enviar correo. El OTP nunca se imprime en consola.
 */
function createTransport(env: Env): Transporter {
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD) {
    return nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === HOSTINGER_SMTP_PORT,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASSWORD,
      },
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  }

  // Sink de desarrollo: no entrega, no loguea y no requiere red.
  return nodemailer.createTransport({ jsonTransport: true });
}

function getTransport(): Transporter {
  transporter ??= createTransport(getEnv());

  return transporter;
}

/**
 * Envía el código OTP en texto plano. No captura errores para que el llamador
 * decida (el flujo de auth los absorbe); nunca incluye OTP/email en un log.
 */
export async function sendOtpEmail({ to, otp }: { to: string; otp: string }): Promise<void> {
  const env = getEnv();
  const from = env.SMTP_FROM ?? DEFAULT_FROM;

  await getTransport().sendMail({
    from,
    to,
    subject: 'Código de acceso a Compras i-labs',
    text: [
      'Hola,',
      '',
      `Tu código de acceso a Compras i-labs es: ${otp}`,
      '',
      `El código vence en ${OTP_TTL_MINUTES} minutos.`,
      'Si no lo pediste, ignorá este mensaje.',
      '',
      'Compras i-labs',
    ].join('\n'),
  });
}
