import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { authClient } from '../lib/auth-client';

type Step = 'email' | 'otp';
type MessageKind = 'error' | 'success' | 'info';

type Message = {
  kind: MessageKind;
  text: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PATTERN = /^\d{6}$/;
const RESEND_COOLDOWN_SECONDS = 60;

// Genérico a propósito: nunca confirma si el correo existe.
const GENERIC_SENT_MESSAGE = 'Si el correo pertenece a i-labs, te enviamos un código de 6 dígitos.';

function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}

function readFromPath(state: unknown): string | undefined {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return undefined;
  }

  const { from } = state as { from?: unknown };

  return typeof from === 'string' ? from : undefined;
}

const INTERNAL_PATH_PREFIXES = ['/solicitud', '/compras', '/cerradas'] as const;

/** Caracteres de control C0 (`\u0000`-`\u001f`) y DEL (`\u007f`). */
function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
}

/**
 * Defensa en profundidad: hoy `from` viene de `location.pathname`, pero no
 * asumimos esa garantía. Solo se aceptan rutas internas conocidas, sin
 * barras invertidas, sin `//` y sin caracteres de control C0 ni DEL.
 */
function isInternalPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) {
    return false;
  }

  if (value.includes('\\') || hasControlChar(value)) {
    return false;
  }

  return INTERNAL_PATH_PREFIXES.some(
    (prefix) => value === prefix || value.startsWith(`${prefix}/`),
  );
}

/** Solo acepta rutas internas: evita redirecciones abiertas a otro origen. */
function resolveTarget(state: unknown): string {
  const from = readFromPath(state);

  if (from !== undefined && isInternalPath(from)) {
    return from;
  }

  return '/solicitud';
}

const messageClass: Record<MessageKind, string> = {
  error: 'auth-error',
  success: 'auth-success',
  info: 'auth-hint',
};

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = authClient.useSession();

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const otpRef = useRef<HTMLInputElement>(null);
  const justLoggedIn = useRef(false);

  // Una sesión ya abierta no debe volver a pedir código.
  useEffect(() => {
    if (session.data && !justLoggedIn.current) {
      navigate('/solicitud', { replace: true });
    }
  }, [session.data, navigate]);

  // Cuenta regresiva del reenvío, de a un segundo.
  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      setCooldown((value) => Math.max(0, value - 1));
    }, 1000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [cooldown]);

  // Al pasar al paso OTP, el foco va directo al código.
  useEffect(() => {
    if (step === 'otp') {
      otpRef.current?.focus();
    }
  }, [step]);

  async function requestOtp(rawEmail: string): Promise<boolean> {
    setRequesting(true);
    setMessage(null);

    try {
      const response = await fetch('/api/request-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: rawEmail }),
      });

      if (response.status === 429) {
        setMessage({
          kind: 'error',
          text: 'Demasiados intentos. Esperá unos minutos y volvé a probar.',
        });

        return false;
      }

      if (response.status === 403) {
        setMessage({
          kind: 'error',
          text: 'No pudimos validar el origen. Recargá la página.',
        });

        return false;
      }

      if (!response.ok) {
        setMessage({
          kind: 'error',
          text: 'No pudimos enviar el código. Probá de nuevo en un momento.',
        });

        return false;
      }

      setMessage({ kind: 'success', text: GENERIC_SENT_MESSAGE });
      setCooldown(RESEND_COOLDOWN_SECONDS);

      return true;
    } catch {
      setMessage({
        kind: 'error',
        text: 'No pudimos conectar. Revisá tu conexión.',
      });

      return false;
    } finally {
      setRequesting(false);
    }
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (requesting) {
      return;
    }

    const normalized = email.trim().toLowerCase();

    if (!isValidEmail(normalized)) {
      setMessage({ kind: 'error', text: 'Ingresá un correo válido.' });

      return;
    }

    setEmail(normalized);

    const sent = await requestOtp(normalized);

    if (sent) {
      setStep('otp');
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (verifying) {
      return;
    }

    const code = otp.trim();

    if (!OTP_PATTERN.test(code)) {
      setMessage({ kind: 'error', text: 'Ingresá el código de 6 dígitos.' });

      return;
    }

    setVerifying(true);
    setMessage(null);

    try {
      const result = await authClient.signIn.emailOtp({ email, otp: code });

      if (result.error) {
        setMessage({ kind: 'error', text: 'Código inválido o vencido.' });

        return;
      }

      justLoggedIn.current = true;
      navigate(resolveTarget(location.state), { replace: true });
    } catch {
      setMessage({ kind: 'error', text: 'Código inválido o vencido.' });
    } finally {
      setVerifying(false);
    }
  }

  function handleBack() {
    if (verifying) {
      return;
    }

    setStep('email');
    setOtp('');
    setMessage(null);
  }

  async function handleResend() {
    if (requesting || cooldown > 0) {
      return;
    }

    await requestOtp(email);
  }

  return (
    <section className="auth-page" aria-labelledby="login-title">
      <div className="auth-card">
        <header className="auth-head">
          <p className="auth-brand">i-labs</p>
          <h1 id="login-title">Ingresar a Compras</h1>
          <p className="auth-lead">
            Acceso para el equipo de i-labs con un código de un solo uso enviado a tu correo.
          </p>
        </header>

        {step === 'email' ? (
          <form className="auth-form" onSubmit={handleEmailSubmit} noValidate>
            <label htmlFor="login-email">Correo</label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
            <p className="auth-hint">Usá tu correo @i-labs.cl</p>

            <div className="auth-actions">
              <button className="il-btn il-btn--primary" type="submit" disabled={requesting}>
                {requesting ? 'Enviando…' : 'Enviar código'}
              </button>
            </div>
          </form>
        ) : (
          <form className="auth-form" onSubmit={handleVerify} noValidate>
            <p className="auth-hint">
              Enviamos el código a <strong>{email}</strong>.
            </p>

            <label htmlFor="login-otp">Código de 6 dígitos</label>
            <input
              id="login-otp"
              ref={otpRef}
              className="auth-code"
              name="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              required
              value={otp}
              onChange={(event) => {
                setOtp(event.target.value.replace(/\D/g, '').slice(0, 6));
              }}
            />

            <div className="auth-actions">
              <button className="il-btn il-btn--primary" type="submit" disabled={verifying}>
                {verifying ? 'Verificando…' : 'Ingresar'}
              </button>
              <button className="il-btn" type="button" onClick={handleBack} disabled={verifying}>
                Volver
              </button>
              <button
                className="il-btn"
                type="button"
                onClick={() => {
                  void handleResend();
                }}
                disabled={requesting || cooldown > 0}
              >
                {cooldown > 0 ? `Reenviar en ${cooldown} s` : 'Reenviar código'}
              </button>
            </div>
          </form>
        )}

        <p
          className={message === null ? 'auth-hint' : `auth-message ${messageClass[message.kind]}`}
          role={message?.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {message?.text ?? ''}
        </p>
      </div>
    </section>
  );
}
