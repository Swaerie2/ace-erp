import { sendEmail, type EmailMessage } from "../portal/email/send";
import {
  alertFacts,
  formatAlert,
  looksLikeEmail,
  maskEmail,
  rawDigest,
  testAlertFacts,
  type AlertApp,
} from "./format";
import { createThrottle, type Throttle } from "./throttle";

/**
 * Emails the owner when a page, action or route fails. Never throws, never waits more than a few seconds,
 * sends at most a few an hour (see throttle.ts), and does nothing when the settings are missing.
 * Needs no database: the client portal runs with a restricted database login.
 */
export const ALERT_TIMEOUT_MS = 3000;
export const ALERT_NOT_SET_UP_LOG =
  "Error alert not sent: ERROR_ALERT_TO, RESEND_API_KEY or EMAIL_FROM is not set.";
export const ALERT_FAILED_LOG = "Error alert could not be sent.";

/** The throttle key is cut to this length so a very long digest is never stored whole. */
const MAX_KEY_LENGTH = 200;

/** Next's own control-flow signals. They normally never reach onRequestError; this is a second guard. */
const EXPECTED_DIGESTS = [
  "NEXT_REDIRECT",
  "NEXT_HTTP_ERROR_FALLBACK",
  "NEXT_NOT_FOUND",
  "BAILOUT_TO_CLIENT_SIDE_RENDERING",
  "DYNAMIC_SERVER_USAGE",
];

export type AlertSender = (message: EmailMessage, env: NodeJS.ProcessEnv) => Promise<void>;
export type AlertDeps = {
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  throttle?: Throttle;
  send?: AlertSender;
  log?: (line: string) => void;
  timeoutMs?: number;
};

/** One throttle per server instance (module memory). */
const sharedThrottle = createThrottle();

const resendSender: AlertSender = (message, env) =>
  sendEmail(message, {
    env,
    fetchImpl: (url, init) =>
      fetch(url, { ...init, signal: AbortSignal.timeout(ALERT_TIMEOUT_MS) }),
  });

/** The trimmed recipient when alerts can be sent, else null. Always use this value, never the raw setting. */
function recipient(env: NodeJS.ProcessEnv): string | null {
  const to = env.ERROR_ALERT_TO?.trim();
  if (!to || !looksLikeEmail(to)) return null;
  if (!env.RESEND_API_KEY?.trim() || !env.EMAIL_FROM?.trim()) return null;
  return to;
}

/** For the owner's settings page: the masked address (or null) and whether alerts can be sent. */
export function alertSetup(env: NodeJS.ProcessEnv = process.env): {
  recipient: string | null;
  ready: boolean;
} {
  return { recipient: maskEmail(env.ERROR_ALERT_TO), ready: recipient(env) !== null };
}

async function sendWithin(
  send: AlertSender,
  message: EmailMessage,
  env: NodeJS.ProcessEnv,
  ms: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  try {
    // Promise.resolve().then(...) also turns a sender that throws at once into a rejection.
    await Promise.race([Promise.resolve().then(() => send(message, env)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function reportRequestError(
  app: AlertApp,
  error: unknown,
  request: { method?: unknown },
  context: { routePath?: unknown; routeType?: unknown },
  deps: AlertDeps = {},
): Promise<"sent" | "skipped" | "throttled" | "not-set-up" | "failed"> {
  const log = deps.log ?? console.error;
  try {
    const digest = rawDigest(error);
    if (digest !== null && EXPECTED_DIGESTS.some((d) => digest.startsWith(d))) return "skipped";
    const at = (deps.now ?? (() => new Date()))();
    const facts = alertFacts({
      app,
      at,
      error,
      method: request.method,
      routePath: context.routePath,
      routeType: context.routeType,
    });
    const key = `${app} ${digest ?? `${facts.errorClass} ${facts.routePath}`}`.slice(
      0,
      MAX_KEY_LENGTH,
    );
    if (!(deps.throttle ?? sharedThrottle).allow(key, at.getTime())) {
      return "throttled";
    }
    const env = deps.env ?? process.env;
    const to = recipient(env);
    if (!to) {
      log(ALERT_NOT_SET_UP_LOG);
      return "not-set-up";
    }
    await sendWithin(
      deps.send ?? resendSender,
      formatAlert(facts, to),
      env,
      deps.timeoutMs ?? ALERT_TIMEOUT_MS,
    );
    return "sent";
  } catch {
    try {
      log(ALERT_FAILED_LOG);
    } catch {
      // Logging itself failed: nothing more can be done, and the request must not be harmed.
    }
    return "failed";
  }
}

/** The owner's "Send a test alert" button: bypasses the throttle, not the formatter. Never throws. */
export async function sendTestAlert(
  app: AlertApp,
  deps: AlertDeps = {},
): Promise<"sent" | "not-set-up" | "failed"> {
  try {
    const env = deps.env ?? process.env;
    const to = recipient(env);
    if (!to) return "not-set-up";
    const at = (deps.now ?? (() => new Date()))();
    await sendWithin(
      deps.send ?? resendSender,
      formatAlert(testAlertFacts(app, at), to, { test: true }),
      env,
      deps.timeoutMs ?? ALERT_TIMEOUT_MS,
    );
    return "sent";
  } catch {
    return "failed";
  }
}
