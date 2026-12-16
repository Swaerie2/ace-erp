import type { EmailMessage } from "../portal/email/send";

/**
 * The words of an error alert email. FIXED FIELDS ONLY: the app, the time, the route pattern, the route
 * type, the method, the error class name and the error code (digest). Never the error message, stack,
 * visited address, headers, cookies or anything a user typed: database messages can hold client details.
 * Every field is checked against a safe shape and replaced by fixed words when it does not match.
 */
export type AlertApp = "admin" | "portal";

export const ALERT_APP_NAMES: Record<AlertApp, string> = {
  admin: "Staff app",
  portal: "Client portal",
};

export type AlertFacts = {
  app: AlertApp;
  at: Date;
  routePath: string;
  routeType: string;
  method: string;
  errorClass: string;
  digest: string;
};

const ROUTE_CHARS = new Set(
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/_-[]().@",
);
const ROUTE_TYPE_WORDS: Record<string, string> = {
  render: "showing a page",
  route: "a download or a link",
  action: "a button or a form",
  proxy: "the check that runs before every page",
  test: "a test from the Error alerts page",
};
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const CLASS_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/;
const DIGEST = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL = /^([^\s@,;<>]+)@([^\s@,;<>]+\.[^\s@,;<>]+)$/;

function cleanRoutePath(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 200) return "(unknown)";
  return [...value].every((c) => ROUTE_CHARS.has(c)) ? value : "(unknown)";
}

function cleanRouteType(value: unknown): string {
  return typeof value === "string" && ["render", "route", "action", "proxy"].includes(value)
    ? value
    : "(unknown)";
}

function cleanMethod(value: unknown): string {
  return typeof value === "string" && METHODS.has(value) ? value : "OTHER";
}

function cleanClass(error: unknown): string {
  const name = error instanceof Error ? error.name : undefined;
  return typeof name === "string" && CLASS_NAME.test(name) ? name : "Error";
}

/** The digest exactly as Next gave it (for the skip rule and the throttle key), or null. Never shown raw. */
export function rawDigest(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  const digest = (error as { digest: unknown }).digest;
  return typeof digest === "string" ? digest : null;
}

export function alertFacts(input: {
  app: AlertApp;
  at: Date;
  error: unknown;
  method: unknown;
  routePath: unknown;
  routeType: unknown;
}): AlertFacts {
  const digest = rawDigest(input.error);
  return {
    app: input.app,
    at: input.at,
    routePath: cleanRoutePath(input.routePath),
    routeType: cleanRouteType(input.routeType),
    method: cleanMethod(input.method),
    errorClass: cleanClass(input.error),
    digest: digest !== null && DIGEST.test(digest) ? digest : "none",
  };
}

/** The made-up facts of a test alert: real time, fixed everything else. */
export function testAlertFacts(app: AlertApp, at: Date): AlertFacts {
  return {
    app,
    at,
    routePath: "/settings/alerts",
    routeType: "test",
    method: "POST",
    errorClass: "TestAlert",
    digest: "test",
  };
}

export function alertSubject(app: AlertApp, test = false): string {
  return test
    ? `ACE alert test: the ${ALERT_APP_NAMES[app]} can send alerts`
    : `ACE alert: something broke in the ${ALERT_APP_NAMES[app]}`;
}

const SA_TIME = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatAlert(
  facts: AlertFacts,
  to: string,
  opts: { test?: boolean } = {},
): EmailMessage {
  const test = opts.test === true;
  const app = ALERT_APP_NAMES[facts.app];
  const words = ROUTE_TYPE_WORDS[facts.routeType] ?? "something else";
  const intro = test
    ? `This is a test from the Error alerts page. The ${app} can send you alerts.`
    : `Something broke in the ${app}. Someone saw an error page or a failed button.`;
  const rows: [string, string][] = [
    ["App", app],
    ["When", `${SA_TIME.format(facts.at)} (South African time)`],
    ["Page or action", facts.routePath],
    ["What was happening", `${words} (${facts.routeType})`],
    ["Method", facts.method],
    ["Error type", facts.errorClass],
    ["Error code", facts.digest],
  ];
  const outro = test
    ? "Nothing is wrong. You do not need to do anything."
    : "To see the full details, open this app's logs in Vercel and " +
      (facts.digest === "none"
        ? "look near the time and the page above, because there is no error code this time. "
        : "search for the error code. ") +
      "At most a few alerts are sent an hour, so more errors may have happened.";
  const text = [intro, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", outro].join("\n");
  const html =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#242018">` +
    `<p>${escapeHtml(intro)}</p><table>` +
    rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:2px 12px 2px 0;color:#6b6457">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`,
      )
      .join("") +
    `</table><p>${escapeHtml(outro)}</p></body></html>`;
  return { to, subject: alertSubject(facts.app, test), text, html };
}

export function looksLikeEmail(address: string | undefined): boolean {
  return typeof address === "string" && EMAIL.test(address.trim());
}

/** "lloyd@gmail.com" becomes "l***@gmail.com". Null when it is not one plain address. */
export function maskEmail(address: string | undefined): string | null {
  const match = EMAIL.exec(address?.trim() ?? "");
  if (!match || !match[1] || !match[2]) return null;
  return `${match[1].slice(0, 1)}***@${match[2]}`;
}
