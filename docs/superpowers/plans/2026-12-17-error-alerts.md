# Error Alert Emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a page, server action or route in the staff app or the client portal fails unexpectedly, email the owner a short, fixed-words alert through the existing Resend setup (a few an hour at most), and give the owner a page with a "Send a test alert" button to prove it works on the live site.

**Architecture:** No database change and no new dependency. A new database-free folder `packages/core/src/alerts/` holds a pure throttle (in memory, injected clock), a pure formatter (fixed fields only) and one fail-safe function `reportRequestError` that decides, formats and sends through the existing `sendEmail`. It is exported on its own subpath `@ace/core/alerts` so neither app pulls the database layer in. Each app's existing `src/instrumentation.ts` gains a thin `onRequestError` that passes only the method, the route pattern and the route type. A new owner-only page `/settings/alerts` shows the masked recipient and sends a test alert.

**Tech Stack:** Next.js 16.4.6 (`instrumentation.ts` `onRequestError`, App Router, server actions), React 19, TypeScript strict, vitest, Resend over `fetch` (existing `packages/core/src/portal/email/send.ts`).

**Spec:** The owner's decision of 2026-12-16 in `docs/GO-LIVE.md` (phase G "Decided (2026-12-16): error alerts by email" and section 3 item 7) plus the controller's rulings 1 to 9 below. There is no separate design doc; the Rulings section is the spec.

## Global Constraints

- **Money:** not applicable (no money is read or shown).
- **No database change:** no migration, no schema edit, no table. The alert code never imports `db.ts`, `portal-db.ts`, Prisma or anything that does (the portal runs on a restricted database role).
- **No new npm dependencies.** No Sentry, no `@vercel/functions`. Reuse `sendEmail` from `packages/core/src/portal/email/send.ts`.
- **No client personal data in any alert:** never the error message, stack, `request.path`, query string, headers, cookies, body or any user data. Fixed fields only (Ruling 3).
- **Copy:** plain language for a non-technical owner. No em dashes or en dashes anywhere (UI, docs, tests, comments, email text).
- **Never send a real email:** no test and no implementer step sends one. Tests inject the sender and the environment; nothing in a test reaches the network.
- **Never read `.env.local`.** Tests build their own `env` objects.
- **Next.js 16 differs from older versions** (`apps/admin/AGENTS.md`, `apps/portal/AGENTS.md`). Read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md` (repo root `node_modules`) before Task 2, and `.../03-file-conventions/page.md` and `.../04-functions/redirect.md` before Task 3. `searchParams` is a Promise. `redirect()` throws, so it is never inside a `try`.
- **Tests:** unit tests only: `npx.cmd vitest run <files>` from the package folder (`packages/core` or `apps/admin`). The portal has no test script; its hook is checked by a scan test in the admin app (Task 2).
- **Windows:** use `npm.cmd` / `npx.cmd`. Stage files by explicit path (never `git add .` or `-A`). Never touch `.prettierrc.json` or `.gitattributes`.
- **No push, no PR, no server, no `next build`, no browser check.** Commits end with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Rulings (the owner may overrule any of them)

Each ruling: what, why, cost if wrong. Rulings 1 to 9 are the controller's; 10 onwards are the planner's.

1. **No database change; throttle in memory per server instance.** At most one alert per distinct error per hour (key: the error `digest`, else error class name plus route pattern) and at most 5 alerts per hour per instance. Why: the owner asked for "a few emails an hour" and no new table. Cost if wrong: on Vercel several instances could each send a few (bounded by 5 each per hour), never an unbounded flood.
2. **The hook is `onRequestError` in each app's existing `src/instrumentation.ts`, kept thin; the logic lives once in `packages/core/src/alerts/`.** How the layout was verified: both `apps/admin/src/instrumentation.ts` and `apps/portal/src/instrumentation.ts` already exist and export `register()` (the start-up settings checks), both apps use a `src` folder, and the instrumentation doc says the file goes "inside a `src` folder if using one". Neither `next.config.ts` disables or relocates it. The new export is added beside `register()`; `register()` is unchanged. Cost if wrong: none found; the start-up checks already prove the file is loaded in production.
3. **Email content is fixed fields only:** which app ("Staff app" or "Client portal"), the time in South African time, the route pattern from `context.routePath` (for example `/(staff)/invoices/[id]/page`, never `request.path`), the route type in plain words, the HTTP method, the error class name and the error `digest`. Never the message, stack, query string, headers, cookies, body or user data. Every field is also checked against a safe pattern and replaced by fixed words when it does not match (Ruling 12). Verified in `node_modules/next/dist`: `routePath` is the source page pattern (`ctx.pagePath` in `server/app-render/app-render.js`, `srcPage` in `build/templates/app-route.js` and `app-page-runtime.js`, the fixed `/proxy` in `build/templates/middleware.js`), not the visited address. Cost if wrong: an alert is less detailed; the digest still finds the full error in the Vercel logs.
4. **Fail-safe, awaited with a 3 second cap.** `reportRequestError` swallows every error and gives up after 3 seconds (`ALERT_TIMEOUT_MS = 3000`, both a `Promise.race` timer and the fetch's own `AbortSignal.timeout`). It IS awaited by the hook, not fired and forgotten. Why: Next awaits `onRequestError` itself (`server/lib/router-utils/instrumentation-globals.external.js` and `server/route-modules/route-module.js` both `await` it), the doc says "If you're running any async tasks in `onRequestError`, make sure they're awaited", and on Vercel work left running after the response may be frozen and lost. `after()` needs a request scope that `onRequestError` does not have, and `waitUntil` from `@vercel/functions` would be a new dependency. The cost of awaiting is small: only requests that already failed, only when an email is actually sent (at most 5 an hour per instance), at most 3 seconds; throttled, skipped and not-set-up cases return at once. If the recipient, the Resend key or the sender is missing, nothing is sent and one fixed line is logged. Cost if wrong: a failing page answers up to 3 seconds later a few times an hour.
5. **Recipient and sender:** a new server-only variable `ERROR_ALERT_TO` (the owner's address) in both apps, plus the existing `RESEND_API_KEY` and `EMAIL_FROM`. Documented in the root `.env.example` (the only env template in the repo), `docs/ARCHITECTURE.md` and `docs/GO-LIVE.md` phase D. Subjects are fixed: `ACE alert: something broke in the Staff app` / `ACE alert: something broke in the Client portal`; the test alert uses `ACE alert test: the Staff app can send alerts`. Cost if wrong: one setting to rename.
6. **Which errors alert:** every error that reaches `onRequestError` (render, route handler, server action, proxy). Redirects, not-found, forbidden and unauthorized never reach it: in `node_modules/next/dist/server/app-render/create-error-handler.js`, `getDigestForWellKnownError` returns early for `isNextRouterError` (redirect and the not-found/forbidden/unauthorized fallbacks), bail-out to client rendering, dynamic usage and prerender interruptions, before `onReactServerRenderError` (which calls the hook) runs. As a second guard, `reportRequestError` also skips any error whose digest starts with `NEXT_REDIRECT`, `NEXT_HTTP_ERROR_FALLBACK`, `NEXT_NOT_FOUND`, `BAILOUT_TO_CLIENT_SIDE_RENDERING` or `DYNAMIC_SERVER_USAGE` (Ruling 11). The temporary database busy error still alerts; the throttle limits it. Cost if wrong: a redirect could email the owner; the second guard and the throttle make that unlikely and bounded.
7. **Owner-only page `/settings/alerts`** ("Error alerts" in the Settings group, owner only). It shows the address as masked (`l***@gmail.com`) or "not set up", and a "Send a test alert" button: a server action guarded by `requireStaff(["OWNER"])` that sends one real email through the same sender, bypassing the throttle but not the formatter, then shows a fixed sentence for sent, not set up or failed (never raw error text). Covered by an owner-only scan test with bite tests, like `apps/admin/src/app/(staff)/dashboard/owner-only.test.ts`. Cost if wrong: layout and wording only.
8. **Tests:** pure unit tests for the throttle (injected clock), the formatter (no leakage), the decision function (missing config, throttled, skipped, sent, swallowed failure, timeout, all with an injected sender and environment); admin tests for the hooks, the owner-only page and action, and the menu. No network, no real email. The real-browser check of the page is the controller's, not an implementer task.
9. **Final task:** docs (ARCHITECTURE section and roadmap note; GO-LIVE phase D row, phase G step "press Send a test alert on /settings/alerts and confirm the email arrives", what is not covered) and full verification (typecheck, lint, format:check, admin and core tests; the portal has no unit test script, its typecheck covers its hook).
10. **(Planner) The alert code is exported on a new subpath `@ace/core/alerts`, not from the `@ace/core` or `@ace/core/portal` barrels.** Why: the main barrel pulls in Prisma and the database layer, and `@ace/core/portal` is the portal's own entry; a small separate entry keeps both apps' error hook free of the database. `packages/core/src/alerts/*` imports only `../portal/email/send` (which has no imports). A test in Task 2 reads the folder's imports to prove it. Cost if wrong: none; one line in `packages/core/package.json` `exports`.
11. **(Planner) Order of the decision:** skip expected control-flow digests, then ask the throttle, then check the settings, then send. The throttle comes before the settings check so the "not set up" line is also logged at most 5 times an hour per instance (no log flood in development, where alerts are normally not set up). Cost if wrong: none; settings only change with a new deployment, which starts new instances with a fresh throttle.
12. **(Planner) Every field is cleaned before it is used:** the route pattern must start with `/`, be at most 200 characters and use only letters, digits and `/ _ - [ ] ( ) . @`, else "(unknown)"; the route type must be one of `render`, `route`, `action`, `proxy`, else "(unknown)"; the method one of `GET HEAD POST PUT PATCH DELETE OPTIONS`, else "OTHER"; the class name must look like an identifier (letters, digits, `_`, `$`, at most 80), else "Error"; the digest letters, digits, `_` and `-` only, at most 64, else "none". The HTML part escapes every field as well. Why: proves by construction that no free text can reach the email, even if Next ever changed what it passes. Cost if wrong: a field shows fixed words instead of a value.
13. **(Planner) The thin hooks pass only `{ method }` and `{ routePath, routeType }`** to core, never the whole `request` (which holds `path` and `headers`). A scan test in Task 2 checks both hook files never mention `request.path`, `headers` or `.message`. Only the Node.js runtime alerts (`process.env.NEXT_RUNTIME === "nodejs"`, like `register()`); both apps run on Node.js (proxy defaults to Node.js in Next 16). Cost if wrong: an edge-runtime error would not alert; none exists today.
14. **(Planner) "Not set up" means any of: `ERROR_ALERT_TO` missing or not shaped like an email address, `RESEND_API_KEY` empty, `EMAIL_FROM` empty.** Alerts never use the development console printer of `sendEmail`. The fixed log line is `Error alert not sent: ERROR_ALERT_TO, RESEND_API_KEY or EMAIL_FROM is not set.`; a failed send logs `Error alert could not be sent.` (no status, no address). Cost if wrong: none.

## File map

| File                                                             | Task | Responsibility                                                             |
| ---------------------------------------------------------------- | ---- | -------------------------------------------------------------------------- |
| `packages/core/src/alerts/throttle.ts` (+ `.test.ts`)            | 1    | In-memory per-key and per-hour limit, injected clock                       |
| `packages/core/src/alerts/format.ts` (+ `.test.ts`)              | 1    | Cleans fields, builds the fixed-words email, masks the recipient           |
| `packages/core/src/alerts/report.ts` (+ `.test.ts`)              | 2    | `reportRequestError`, `sendTestAlert`, `alertSetup`: decide, send, swallow |
| `packages/core/src/alerts/index.ts`                              | 2    | The `@ace/core/alerts` entry                                               |
| `packages/core/package.json`                                     | 2    | Adds the `./alerts` export                                                 |
| `apps/admin/src/instrumentation.ts`, `apps/portal/src/instrumentation.ts` | 2 | Thin `onRequestError` hooks                                         |
| `apps/admin/src/instrumentation.test.ts`                         | 2    | Scan test for both hooks                                                   |
| `apps/admin/src/app/(staff)/settings/alerts/page.tsx`, `actions.ts`, `owner-only.test.ts` | 3 | The owner page, test button, guard test          |
| `apps/admin/src/lib/nav-items.ts` (+ `.test.ts`)                 | 3    | "Error alerts" link in Settings                                            |
| `.env.example`, `docs/ARCHITECTURE.md`, `docs/GO-LIVE.md`         | 4    | Docs                                                                       |

---

### Task 1: Throttle and formatter (pure, in core)

**Files:**
- Create: `packages/core/src/alerts/throttle.ts`
- Create: `packages/core/src/alerts/throttle.test.ts`
- Create: `packages/core/src/alerts/format.ts`
- Create: `packages/core/src/alerts/format.test.ts`

**Interfaces:**
- Consumes: `type EmailMessage` from `packages/core/src/portal/email/send.ts` (`{ to; subject; text; html; attachments? }`).
- Produces:
  - `ALERT_WINDOW_MS = 3_600_000`, `MAX_ALERTS_PER_WINDOW = 5`
  - `type Throttle = { allow(key: string, nowMs: number): boolean }`
  - `createThrottle(opts?: { windowMs?: number; max?: number }): Throttle`
  - `type AlertApp = "admin" | "portal"`, `ALERT_APP_NAMES: Record<AlertApp, string>`
  - `type AlertFacts = { app: AlertApp; at: Date; routePath: string; routeType: string; method: string; errorClass: string; digest: string }` (all already cleaned)
  - `rawDigest(error: unknown): string | null` (the digest exactly as given, for the skip rule and the throttle key)
  - `alertFacts(input: { app: AlertApp; at: Date; error: unknown; method: unknown; routePath: unknown; routeType: unknown }): AlertFacts`
  - `testAlertFacts(app: AlertApp, at: Date): AlertFacts`
  - `formatAlert(facts: AlertFacts, to: string, opts?: { test?: boolean }): EmailMessage`
  - `alertSubject(app: AlertApp, test?: boolean): string`
  - `maskEmail(address: string | undefined): string | null`
  - `looksLikeEmail(address: string | undefined): boolean`

- [ ] **Step 1: Write the failing throttle test**

```ts
// packages/core/src/alerts/throttle.test.ts
import { describe, expect, it } from "vitest";
import { ALERT_WINDOW_MS, MAX_ALERTS_PER_WINDOW, createThrottle } from "./throttle";

const HOUR = ALERT_WINDOW_MS;

describe("createThrottle", () => {
  it("allows the first alert for a key and refuses the same key within the hour", () => {
    const t = createThrottle();
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", 1)).toBe(false);
    expect(t.allow("a", HOUR - 1)).toBe(false);
  });

  it("allows the same key again once the hour has passed", () => {
    const t = createThrottle();
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", HOUR)).toBe(true);
  });

  it("allows at most 5 different alerts an hour, then frees a slot as each one ages out", () => {
    expect(MAX_ALERTS_PER_WINDOW).toBe(5);
    const t = createThrottle();
    for (let i = 0; i < 5; i++) expect(t.allow(`k${i}`, i * 1000)).toBe(true);
    expect(t.allow("k5", 10_000)).toBe(false);
    expect(t.allow("k6", HOUR - 1)).toBe(false);
    // The first one (sent at 0) is now an hour old: one slot is free.
    expect(t.allow("k7", HOUR)).toBe(true);
    expect(t.allow("k8", HOUR)).toBe(false);
  });

  it("does not use up a slot for a refused alert", () => {
    const t = createThrottle({ max: 2 });
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", 1)).toBe(false);
    expect(t.allow("a", 2)).toBe(false);
    expect(t.allow("b", 3)).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run (from `packages/core`): `npx.cmd vitest run src/alerts/throttle.test.ts`
Expected: FAIL, cannot find module `./throttle`.

- [ ] **Step 3: Write the throttle**

```ts
// packages/core/src/alerts/throttle.ts
/**
 * Limits error alert emails, in this server's memory only (no database). At most one alert per error per
 * hour, and at most a few alerts an hour in total. Several servers may each send their own few.
 * Only alerts that were allowed are remembered, so memory stays small however many errors happen.
 */
export const ALERT_WINDOW_MS = 60 * 60 * 1000;
export const MAX_ALERTS_PER_WINDOW = 5;

export type Throttle = { allow(key: string, nowMs: number): boolean };

export function createThrottle(
  opts: { windowMs?: number; max?: number } = {},
): Throttle {
  const windowMs = opts.windowMs ?? ALERT_WINDOW_MS;
  const max = opts.max ?? MAX_ALERTS_PER_WINDOW;
  const sentAt = new Map<string, number>();
  return {
    allow(key, nowMs) {
      for (const [k, at] of sentAt) {
        if (nowMs - at >= windowMs) sentAt.delete(k);
      }
      if (sentAt.has(key) || sentAt.size >= max) return false;
      sentAt.set(key, nowMs);
      return true;
    },
  };
}
```

Note: one map serves both limits. A key is only ever added when allowed, and every allowed key stays in the map for the full window, so `sentAt.size` is exactly the number sent in the last hour.

- [ ] **Step 4: Run the throttle test to see it pass**

Run: `npx.cmd vitest run src/alerts/throttle.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Write the failing formatter test**

```ts
// packages/core/src/alerts/format.test.ts
import { describe, expect, it } from "vitest";
import {
  ALERT_APP_NAMES,
  alertFacts,
  alertSubject,
  formatAlert,
  looksLikeEmail,
  maskEmail,
  rawDigest,
  testAlertFacts,
} from "./format";

const AT = new Date("2026-12-17T12:03:22Z"); // 14:03:22 in South Africa
const TO = "owner@example.com";

/** An error carrying made-up client details in every free-text place it has. */
function hostileError(): Error {
  const error = new Error("ZZ E2E Jane Client owes R1500 at 12 Secret Street, jane@example.com");
  error.stack = "Error: ZZ E2E Jane Client\n    at secretFunction (/var/task/secret-file.js:1:1)";
  return Object.assign(error, { digest: "1234567890" });
}

const all = (m: { subject: string; text: string; html: string }) =>
  `${m.subject}\n${m.text}\n${m.html}`;

const base = {
  app: "admin" as const,
  at: AT,
  error: Object.assign(new TypeError("x"), { digest: "987654321" }) as unknown,
  method: "POST" as unknown,
  routePath: "/(staff)/invoices/[id]/page" as unknown,
  routeType: "action" as unknown,
};

describe("alertFacts cleans every field", () => {
  it("keeps good values", () => {
    const facts = alertFacts(base);
    expect(facts).toEqual({
      app: "admin",
      at: AT,
      routePath: "/(staff)/invoices/[id]/page",
      routeType: "action",
      method: "POST",
      errorClass: "TypeError",
      digest: "987654321",
    });
  });

  it("replaces anything that does not match its safe shape with fixed words", () => {
    const facts = alertFacts({
      ...base,
      error: Object.assign(new Error("x"), {
        name: "Jane Client <script>",
        digest: "abc;jane@example.com",
      }),
      method: "BREW coffee",
      routePath: "/i/abc?token=secret<script>",
      routeType: "something else",
    });
    expect(facts.routePath).toBe("(unknown)");
    expect(facts.routeType).toBe("(unknown)");
    expect(facts.method).toBe("OTHER");
    expect(facts.errorClass).toBe("Error");
    expect(facts.digest).toBe("none");
    const long = alertFacts({ ...base, routePath: `/${"a".repeat(200)}` });
    expect(long.routePath).toBe("(unknown)");
  });

  it("copes with things that are not errors at all", () => {
    for (const error of [undefined, null, "a string with jane@example.com", 42, { digest: 7 }]) {
      const facts = alertFacts({
        ...base,
        error,
        method: undefined,
        routePath: undefined,
        routeType: undefined,
      });
      expect(facts.errorClass).toBe("Error");
      expect(facts.digest).toBe("none");
      expect(facts.routePath).toBe("(unknown)");
      expect(facts.method).toBe("OTHER");
    }
  });

});

describe("rawDigest", () => {
  it("returns the digest exactly as given, or null", () => {
    expect(rawDigest(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;a;b" }))).toBe(
      "NEXT_REDIRECT;a;b",
    );
    expect(rawDigest(new Error("x"))).toBeNull();
    expect(rawDigest({ digest: 5 })).toBeNull();
    expect(rawDigest("x")).toBeNull();
  });
});

describe("formatAlert never leaks", () => {
  it("leaves out the message, stack, path, query, headers and cookies", () => {
    const facts = alertFacts({
      ...base,
      app: "portal",
      error: hostileError(),
      method: "GET",
      routePath: "/i/[token]/page",
      routeType: "render",
    });
    const out = all(formatAlert(facts, TO));
    for (const secret of ["Jane", "Secret Street", "jane@example.com", "R1500", "secret"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("1234567890");
    expect(out).toContain("/i/[token]/page");
  });

  it("never contains a dash character", () => {
    const facts = testAlertFacts("admin", AT);
    expect(all(formatAlert(facts, TO, { test: true }))).not.toMatch(/[\u2013\u2014]/);
    expect(all(formatAlert({ ...facts, routeType: "render" }, TO))).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("formatAlert content", () => {
  const facts = alertFacts({
    app: "admin",
    at: AT,
    error: Object.assign(new TypeError("x"), { digest: "555" }),
    method: "GET",
    routePath: "/(staff)/jobs/[id]/page",
    routeType: "render",
  });

  it("is addressed to the owner with the fixed subject", () => {
    const m = formatAlert(facts, TO);
    expect(m.to).toBe(TO);
    expect(m.subject).toBe("ACE alert: something broke in the Staff app");
    expect(m.attachments).toBeUndefined();
  });

  it("lists every fixed field, with the time in South African time", () => {
    const { text } = formatAlert(facts, TO);
    expect(text).toContain("App: Staff app");
    expect(text).toContain("14:03:22");
    expect(text).toContain("South African time");
    expect(text).toContain("Page or action: /(staff)/jobs/[id]/page");
    expect(text).toContain("What was happening: showing a page (render)");
    expect(text).toContain("Method: GET");
    expect(text).toContain("Error type: TypeError");
    expect(text).toContain("Error code: 555");
    expect(text).toContain("Vercel");
  });

  it("escapes the fields in the HTML part", () => {
    const html = formatAlert({ ...facts, routePath: "/a/<b>" }, TO).html;
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("names the portal and marks a test alert as a test", () => {
    expect(alertSubject("portal")).toBe("ACE alert: something broke in the Client portal");
    expect(alertSubject("admin", true)).toBe("ACE alert test: the Staff app can send alerts");
    const test = formatAlert(testAlertFacts("admin", AT), TO, { test: true });
    expect(test.subject).toBe("ACE alert test: the Staff app can send alerts");
    expect(test.text).toContain("This is a test");
    expect(test.text).toContain("Error type: TestAlert");
    expect(ALERT_APP_NAMES).toEqual({ admin: "Staff app", portal: "Client portal" });
  });
});

describe("maskEmail and looksLikeEmail", () => {
  it("shows the first letter and the domain only", () => {
    expect(maskEmail("zz.owner@example.com")).toBe("z***@example.com");
    expect(maskEmail("  Owner@Example.com ")).toBe("O***@Example.com");
  });
  it("returns null for anything that is not one address", () => {
    for (const bad of [undefined, "", "   ", "no-at-sign", "a@b", "a@b.com, c@d.com", "@x.com"]) {
      expect(maskEmail(bad), String(bad)).toBeNull();
      expect(looksLikeEmail(bad), String(bad)).toBe(false);
    }
    expect(looksLikeEmail("owner@example.com")).toBe(true);
  });
});
```

Note: the visited path, query, headers and cookies cannot leak because `alertFacts` has no parameter that could carry them (the hook passes only method, route pattern and route type; Task 2 scans the hooks for that). This test proves the error's own free text never reaches the output.

- [ ] **Step 6: Run it to see it fail**

Run: `npx.cmd vitest run src/alerts/format.test.ts`
Expected: FAIL, cannot find module `./format`.

- [ ] **Step 7: Write the formatter**

```ts
// packages/core/src/alerts/format.ts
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
    : "To see the full details, open this app's logs in Vercel and search for the error code. " +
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
```

Note: `en-ZA` date formatting can differ slightly between Node versions; the tests only check the clock time `14:03:22` and the words "South African time", so they do not depend on it.

- [ ] **Step 8: Run both tests to see them pass**

Run: `npx.cmd vitest run src/alerts/throttle.test.ts src/alerts/format.test.ts`
Expected: PASS. Then `npm.cmd run typecheck -w @ace/core` from the repo root: no errors.

- [ ] **Step 9: Commit**

```bash
git add packages/core/src/alerts/throttle.ts packages/core/src/alerts/throttle.test.ts packages/core/src/alerts/format.ts packages/core/src/alerts/format.test.ts
git commit -m "feat(alerts): in-memory throttle and fixed-fields alert email

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The fail-safe sender and both apps' error hooks

**Files:**
- Create: `packages/core/src/alerts/report.ts`
- Create: `packages/core/src/alerts/report.test.ts`
- Create: `packages/core/src/alerts/index.ts`
- Modify: `packages/core/package.json` (the `exports` block)
- Modify: `apps/admin/src/instrumentation.ts` (add `onRequestError`; `register()` unchanged)
- Modify: `apps/portal/src/instrumentation.ts` (add `onRequestError`; `register()` unchanged)
- Create: `apps/admin/src/instrumentation.test.ts`

**Interfaces:**
- Consumes (Task 1): `createThrottle`, `Throttle`, `AlertApp`, `alertFacts`, `testAlertFacts`, `formatAlert`, `rawDigest`, `looksLikeEmail`, `maskEmail`; `sendEmail`, `EmailMessage` from `../portal/email/send`.
- Produces (Task 3 uses the last two):
  - `ALERT_TIMEOUT_MS = 3000`
  - `type AlertSender = (message: EmailMessage, env: NodeJS.ProcessEnv) => Promise<void>`
  - `type AlertDeps = { env?: NodeJS.ProcessEnv; now?: () => Date; throttle?: Throttle; send?: AlertSender; log?: (line: string) => void; timeoutMs?: number }`
  - `reportRequestError(app: AlertApp, error: unknown, request: { method?: unknown }, context: { routePath?: unknown; routeType?: unknown }, deps?: AlertDeps): Promise<"sent" | "skipped" | "throttled" | "not-set-up" | "failed">` (never throws)
  - `sendTestAlert(app: AlertApp, deps?: AlertDeps): Promise<"sent" | "not-set-up" | "failed">` (never throws)
  - `alertSetup(env?: NodeJS.ProcessEnv): { recipient: string | null; ready: boolean }` (`recipient` is masked)
  - `ALERT_NOT_SET_UP_LOG`, `ALERT_FAILED_LOG` (the two fixed log lines)
  - Subpath `@ace/core/alerts` exporting all of the above plus `maskEmail`.

- [ ] **Step 1: Write the failing decision test**

```ts
// packages/core/src/alerts/report.test.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "../portal/email/send";
import { createThrottle } from "./throttle";
import {
  ALERT_FAILED_LOG,
  ALERT_NOT_SET_UP_LOG,
  ALERT_TIMEOUT_MS,
  alertSetup,
  reportRequestError,
  sendTestAlert,
  type AlertDeps,
} from "./report";

const READY = {
  ERROR_ALERT_TO: "owner@example.com",
  RESEND_API_KEY: "re_test_not_real",
  EMAIL_FROM: "ACE <noreply@example.com>",
} as unknown as NodeJS.ProcessEnv;

const boom = () => Object.assign(new Error("ZZ E2E Jane at 12 Secret Street"), { digest: "111" });
const REQ = { method: "GET" };
const CTX = { routePath: "/(staff)/jobs/[id]/page", routeType: "render" };

function deps(over: Partial<AlertDeps> = {}) {
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const d: AlertDeps = {
    env: READY,
    now: () => new Date("2026-12-17T12:00:00Z"),
    throttle: createThrottle(),
    send: async (m) => {
      sent.push(m);
    },
    log: (line) => logs.push(line),
    ...over,
  };
  return { d, sent, logs };
}

describe("reportRequestError", () => {
  it("sends one alert to ERROR_ALERT_TO with the fixed fields", async () => {
    const { d, sent, logs } = deps();
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("owner@example.com");
    expect(sent[0]?.subject).toBe("ACE alert: something broke in the Staff app");
    expect(sent[0]?.text).toContain("Error code: 111");
    expect(JSON.stringify(sent)).not.toContain("Jane");
    expect(logs).toEqual([]);
  });

  it("sends the same error only once an hour, keyed by its digest", async () => {
    const { d, sent } = deps();
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("sent");
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("throttled");
    expect(sent).toHaveLength(1);
  });

  it("without a digest, keys by error type and route", async () => {
    const { d, sent } = deps();
    const plain = () => new TypeError("x");
    expect(await reportRequestError("admin", plain(), REQ, CTX, d)).toBe("sent");
    expect(await reportRequestError("admin", plain(), REQ, CTX, d)).toBe("throttled");
    expect(
      await reportRequestError("admin", plain(), REQ, { ...CTX, routePath: "/other/page" }, d),
    ).toBe("sent");
    expect(sent).toHaveLength(2);
  });

  it("skips redirects, not found and other Next control flow", async () => {
    const { d, sent } = deps();
    for (const digest of [
      "NEXT_REDIRECT;replace;/login;307;",
      "NEXT_HTTP_ERROR_FALLBACK;404",
      "NEXT_NOT_FOUND",
      "BAILOUT_TO_CLIENT_SIDE_RENDERING",
      "DYNAMIC_SERVER_USAGE",
    ]) {
      const error = Object.assign(new Error("x"), { digest });
      expect(await reportRequestError("admin", error, REQ, CTX, d), digest).toBe("skipped");
    }
    expect(sent).toHaveLength(0);
  });

  it("does nothing but log one fixed line when a setting is missing", async () => {
    for (const missing of ["ERROR_ALERT_TO", "RESEND_API_KEY", "EMAIL_FROM"]) {
      const env = { ...READY, [missing]: "" } as unknown as NodeJS.ProcessEnv;
      const { d, sent, logs } = deps({ env });
      expect(await reportRequestError("portal", boom(), REQ, CTX, d), missing).toBe("not-set-up");
      expect(sent).toHaveLength(0);
      expect(logs).toEqual([ALERT_NOT_SET_UP_LOG]);
    }
    const bad = { ...READY, ERROR_ALERT_TO: "not an address" } as unknown as NodeJS.ProcessEnv;
    expect(await reportRequestError("portal", boom(), REQ, CTX, deps({ env: bad }).d)).toBe(
      "not-set-up",
    );
  });

  it("swallows a failed send and logs a fixed line without the reason", async () => {
    const { d, logs } = deps({
      send: async () => {
        throw new Error("Resend said no for owner@example.com");
      },
    });
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("failed");
    expect(logs).toEqual([ALERT_FAILED_LOG]);
  });

  it("swallows a sender that throws synchronously", async () => {
    const { d } = deps({
      send: () => {
        throw new Error("sync");
      },
    });
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("failed");
  });

  it("gives up after the time limit", async () => {
    const { d } = deps({ send: () => new Promise<void>(() => {}), timeoutMs: 20 });
    const started = Date.now();
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("failed");
    expect(Date.now() - started).toBeLessThan(2000);
    expect(ALERT_TIMEOUT_MS).toBe(3000);
  });

  it("never throws, even when its own inputs are broken", async () => {
    const { d } = deps({
      now: () => {
        throw new Error("clock broke");
      },
    });
    await expect(reportRequestError("admin", boom(), REQ, CTX, d)).resolves.toBe("failed");
  });
});

describe("sendTestAlert", () => {
  it("sends a test alert even when the throttle is full", async () => {
    const throttle = createThrottle({ max: 0 });
    const { d, sent } = deps({ throttle });
    expect(await sendTestAlert("admin", d)).toBe("sent");
    expect(sent[0]?.subject).toBe("ACE alert test: the Staff app can send alerts");
  });

  it("reports not set up and failed without throwing", async () => {
    const env = { ...READY, ERROR_ALERT_TO: "" } as unknown as NodeJS.ProcessEnv;
    expect(await sendTestAlert("admin", deps({ env }).d)).toBe("not-set-up");
    const failing = deps({ send: vi.fn().mockRejectedValue(new Error("no")) });
    expect(await sendTestAlert("admin", failing.d)).toBe("failed");
  });
});

describe("alertSetup", () => {
  it("shows the masked address and whether everything is set", () => {
    expect(alertSetup(READY)).toEqual({ recipient: "o***@example.com", ready: true });
    const noKey = { ...READY, RESEND_API_KEY: "" } as unknown as NodeJS.ProcessEnv;
    expect(alertSetup(noKey)).toEqual({ recipient: "o***@example.com", ready: false });
    expect(alertSetup({} as NodeJS.ProcessEnv)).toEqual({ recipient: null, ready: false });
  });
});

describe("the alerts folder stays free of the database", () => {
  it("imports only its own files and the email sender", () => {
    const dir = __dirname;
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const code = readFileSync(join(dir, name), "utf8");
      const imports = [...code.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
      for (const spec of imports) {
        expect(
          spec === "../portal/email/send" || /^\.\/[a-z-]+$/.test(spec ?? ""),
          `${name} imports ${spec}`,
        ).toBe(true);
      }
    }
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run (from `packages/core`): `npx.cmd vitest run src/alerts/report.test.ts`
Expected: FAIL, cannot find module `./report`.

- [ ] **Step 3: Write the sender**

```ts
// packages/core/src/alerts/report.ts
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
    const key = digest ?? `${facts.errorClass} ${facts.routePath}`;
    if (!(deps.throttle ?? sharedThrottle).allow(`${app} ${key}`, at.getTime())) {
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
```

Note: the "never throws when its own inputs are broken" test relies on `now()` being called inside the `try`. Keep every step inside it.

- [ ] **Step 4: Add the entry and the subpath export**

```ts
// packages/core/src/alerts/index.ts
// `@ace/core/alerts`: the error alert emails. Database-free on purpose (both apps' error hooks load it).
export { maskEmail, type AlertApp } from "./format";
export {
  ALERT_FAILED_LOG,
  ALERT_NOT_SET_UP_LOG,
  ALERT_TIMEOUT_MS,
  alertSetup,
  reportRequestError,
  sendTestAlert,
  type AlertDeps,
  type AlertSender,
} from "./report";
```

In `packages/core/package.json`, add one line to `exports`, after `"./portal"`:

```json
    "./portal": "./src/portal/index.ts",
    "./alerts": "./src/alerts/index.ts"
```

(Mind the comma after the `./portal` line.) The scan in Step 1 allows `./format`, `./report` and `./throttle` imports in `index.ts`.

- [ ] **Step 5: Run the core tests to see them pass**

Run (from `packages/core`): `npx.cmd vitest run src/alerts`
Expected: PASS (all three files).

- [ ] **Step 6: Write the failing hook scan test (admin)**

```ts
// apps/admin/src/instrumentation.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Both apps' error hooks must stay thin: Node.js only, hand core the method, route pattern and route type,
// never the visited address, headers or the error's message. The portal has no test runner, so its
// hook is checked from here.
const ADMIN = join(__dirname, "instrumentation.ts");
const PORTAL = join(__dirname, "..", "..", "portal", "src", "instrumentation.ts");

function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * True when the hook is thin and safe for this app. Whitespace is collapsed first, so Prettier's line
 * breaks never matter; the hook is everything from `export async function onRequestError` to the end.
 */
function hookIsSafe(text: string, app: "admin" | "portal"): boolean {
  const flat = stripComments(text).replace(/\s+/g, " ");
  const start = flat.indexOf("export async function onRequestError");
  if (start < 0) return false;
  const hook = flat.slice(start);
  return (
    hook.includes('if (process.env.NEXT_RUNTIME !== "nodejs") return;') &&
    hook.includes('await import("@ace/core/alerts")') &&
    new RegExp(`await reportRequestError\\( ?"${app}", error,`).test(hook) &&
    hook.includes("{ method: request.method }") &&
    hook.includes("{ routePath: context.routePath, routeType: context.routeType }") &&
    !/request\.path|headers|\.message|\.stack|@ace\/core"/.test(hook)
  );
}

describe("the error alert hooks", () => {
  for (const [file, app] of [
    [ADMIN, "admin"],
    [PORTAL, "portal"],
  ] as const) {
    it(`${app}: is thin and passes no private details`, () => {
      expect(hookIsSafe(readFileSync(file, "utf8"), app)).toBe(true);
    });
    it(`${app}: keeps the start-up settings check`, () => {
      const code = readFileSync(file, "utf8");
      expect(code).toContain("export async function register()");
      expect(code).toContain("process.exit(1)");
      expect(code).not.toMatch(/[\u2013\u2014]/);
    });
  }

  it("the check bites", () => {
    const ok = `export async function onRequestError(
  error: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportRequestError } = await import("@ace/core/alerts");
  await reportRequestError("admin", error, { method: request.method }, { routePath: context.routePath, routeType: context.routeType });
}`;
    expect(hookIsSafe(ok, "admin")).toBe(true);
    expect(hookIsSafe(ok, "portal")).toBe(false);
    expect(hookIsSafe(ok.replace("{ method: request.method }", "request"), "admin")).toBe(false);
    expect(hookIsSafe(ok.replace("request.method }", "request.method, path: request.path }"), "admin")).toBe(false);
    expect(hookIsSafe(ok.replace('if (process.env.NEXT_RUNTIME !== "nodejs") return;', ""), "admin")).toBe(false);
    expect(hookIsSafe(ok.replace("@ace/core/alerts", "@ace/core"), "admin")).toBe(false);
    expect(hookIsSafe(`${ok}\nconsole.log(error.message);`, "admin")).toBe(false);
    expect(hookIsSafe(ok.replace("await reportRequestError", "void reportRequestError"), "admin")).toBe(false);
  });
});
```

Prettier will rewrap the long lines of the `ok` sample; that is fine, because `hookIsSafe` collapses whitespace before matching.

- [ ] **Step 7: Run it to see it fail**

Run (from `apps/admin`): `npx.cmd vitest run src/instrumentation.test.ts`
Expected: FAIL on the two "is thin" cases (no `onRequestError` yet); "the check bites" and "keeps the start-up settings check" pass.

- [ ] **Step 8: Add the hook to both apps**

Append to `apps/admin/src/instrumentation.ts` (keep `register()` exactly as it is):

```ts
/**
 * Runs when a page, action or route of the staff app fails on the server. Emails the owner a short alert
 * (see @ace/core/alerts): only the route pattern, the route type and the method are passed on, never the
 * visited address, headers or the error's message. It never throws and gives up after 3 seconds. It is
 * awaited because Next.js waits for it and work left running after a response can be lost on Vercel.
 */
export async function onRequestError(
  error: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportRequestError } = await import("@ace/core/alerts");
  await reportRequestError(
    "admin",
    error,
    { method: request.method },
    { routePath: context.routePath, routeType: context.routeType },
  );
}
```

Prettier puts each argument of the call on its own line; the scan collapses whitespace, so `await reportRequestError( "admin", error,` still matches. Keep the two object arguments exactly as written (each fits on one line).

Append the same function to `apps/portal/src/instrumentation.ts`, with `"portal"` in place of `"admin"` and "client portal" in place of "staff app" in the comment. The parameter types are structural: Next passes larger objects (`path`, `headers`, `routerKind`, ...), which TypeScript accepts, and the function reads only the fields named.

- [ ] **Step 9: Run the hook test and both typechecks**

Run (from `apps/admin`): `npx.cmd vitest run src/instrumentation.test.ts`
Expected: PASS.
Run (repo root): `npm.cmd run typecheck -w @ace/admin` and `npm.cmd run typecheck -w @ace/portal` and `npm.cmd run typecheck -w @ace/core`
Expected: no errors (this proves `@ace/core/alerts` resolves in both apps).

- [ ] **Step 10: Commit**

```bash
git add packages/core/src/alerts/report.ts packages/core/src/alerts/report.test.ts packages/core/src/alerts/index.ts packages/core/package.json apps/admin/src/instrumentation.ts apps/portal/src/instrumentation.ts apps/admin/src/instrumentation.test.ts
git commit -m "feat(alerts): email the owner when a page or action fails in either app

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Owner page `/settings/alerts` with "Send a test alert"

**Files:**
- Create: `apps/admin/src/app/(staff)/settings/alerts/page.tsx`
- Create: `apps/admin/src/app/(staff)/settings/alerts/actions.ts`
- Create: `apps/admin/src/app/(staff)/settings/alerts/owner-only.test.ts`
- Modify: `apps/admin/src/lib/nav-items.ts` (Settings group)
- Modify: `apps/admin/src/lib/nav-items.test.ts` (`NEW_FOR_OWNER_ONLY` and the Settings labels)

**Interfaces:**
- Consumes (Task 2): `alertSetup(env?)` and `sendTestAlert(app, deps?)` from `@ace/core/alerts`; `requireStaff` from `@/lib/auth`; `Notice`, `noticeFor` from `@/components/notice`; `secondaryButtonClass` from `@/components/form`; `first` from `@/lib/search-params`.
- Produces: `sendTestAlertAction(): Promise<void>` (server action; redirects to `/settings/alerts?test=sent|not-set-up|failed`); the menu link `{ label: "Error alerts", href: "/settings/alerts" }` as the LAST Settings item.

- [ ] **Step 1: Write the failing owner-only test**

```ts
// apps/admin/src/app/(staff)/settings/alerts/owner-only.test.ts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNav } from "@/lib/nav-items";
import { allHrefs } from "@/lib/nav-state";

// The Error alerts page shows where alerts go and can send a real email. Every page and action in this
// folder checks for the owner before it does anything, and never names the manager.

const ROOT = __dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|route\.ts|actions\.ts)$/.test(f));
const source = (f: string): string => readFileSync(f, "utf8");

function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const OWNER_CHECK = /requireStaff\(\["OWNER"\]\)/;
const READS = ["alertSetup(", "sendTestAlert(", "process.env"];

function ownerCheckedFirst(text: string): boolean {
  const code = stripComments(text);
  const check = code.search(OWNER_CHECK);
  if (check < 0 || /MANAGER|MANAGEMENT/.test(code)) return false;
  return READS.every((name) => {
    const at = code.indexOf(name);
    return at < 0 || at > check;
  });
}

describe("the Error alerts page is owner only", () => {
  it("finds exactly the page and its action", () => {
    expect(
      guarded.map((f) => f.slice(ROOT.length + 1).replaceAll("\\", "/")).sort(),
    ).toEqual(["actions.ts", "page.tsx"]);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    it(`${name} checks for the owner before anything else`, () => {
      expect(ownerCheckedFirst(source(file))).toBe(true);
    });
  }

  it("the action sends a test alert from the staff app and redirects with a fixed code only", () => {
    const code = stripComments(source(join(ROOT, "actions.ts")));
    expect(code).toContain('"use server"');
    expect(code).toContain('sendTestAlert("admin")');
    expect(code).toContain("redirect(`/settings/alerts?test=${outcome}`)");
    expect(code).not.toMatch(/\btry\b|catch/);
  });

  it("the page shows only the masked address, never the raw setting", () => {
    const code = stripComments(source(join(ROOT, "page.tsx")));
    expect(code).toContain("alertSetup()");
    expect(code).not.toContain("process.env");
    expect(code).not.toContain("ERROR_ALERT_TO }");
    expect(code).toContain("noticeFor(");
  });

  it("the staff menu shows the Error alerts link to the owner only", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      expect(allHrefs(buildNav(role, 0)).includes("/settings/alerts")).toBe(role === "OWNER");
    }
  });

  it("the check bites", () => {
    const ok = `const staff = await requireStaff(["OWNER"]);
const setup = alertSetup();`;
    expect(ownerCheckedFirst(ok)).toBe(true);
    expect(ownerCheckedFirst(ok.replace('requireStaff(["OWNER"])', "requireStaff()"))).toBe(false);
    expect(
      ownerCheckedFirst(ok.replace('requireStaff(["OWNER"])', 'requireStaff(["OWNER", "MANAGER"])')),
    ).toBe(false);
    expect(
      ownerCheckedFirst(`const outcome = await sendTestAlert("admin");
await requireStaff(["OWNER"]);`),
    ).toBe(false);
    expect(ownerCheckedFirst(`// requireStaff(["OWNER"]) only in a comment
const setup = alertSetup();`)).toBe(false);
    expect(ownerCheckedFirst(`const to = process.env.ERROR_ALERT_TO;
await requireStaff(["OWNER"]);`)).toBe(false);
  });

  it("uses no dash characters", () => {
    for (const file of files(ROOT)) {
      expect(source(file), file).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run (from `apps/admin`): `npx.cmd vitest run "src/app/(staff)/settings/alerts/owner-only.test.ts"`
Expected: FAIL ("finds exactly the page and its action" gets `[]`; the menu test fails).

- [ ] **Step 3: Write the action**

```ts
// apps/admin/src/app/(staff)/settings/alerts/actions.ts
"use server";

import { sendTestAlert } from "@ace/core/alerts";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";

/**
 * Owner only. Sends one real test alert email through the same sender as real alerts (the limit of a few
 * an hour does not apply to a test). sendTestAlert never throws; only a fixed code reaches the address bar.
 */
export async function sendTestAlertAction(): Promise<void> {
  await requireStaff(["OWNER"]);
  const outcome = await sendTestAlert("admin");
  redirect(`/settings/alerts?test=${outcome}`);
}
```

- [ ] **Step 4: Write the page**

```tsx
// apps/admin/src/app/(staff)/settings/alerts/page.tsx
import { alertSetup } from "@ace/core/alerts";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor } from "@/components/notice";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { sendTestAlertAction } from "./actions";

const NOTICES = {
  sent: {
    text: "Test alert sent. It should arrive within a few minutes. If it does not, look in the spam folder.",
    ok: true,
  },
  "not-set-up": {
    text: "Alerts are not set up yet, so nothing was sent. The address and email settings are added in the hosting dashboard.",
    ok: false,
  },
  failed: {
    text: "The test alert could not be sent. Try again in a few minutes. If it keeps failing, check the email settings in the hosting dashboard.",
    ok: false,
  },
};

const sectionClass = "mt-6 space-y-4 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10";

export default async function ErrorAlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ test?: string | string[] }>;
}) {
  await requireStaff(["OWNER"]); // owner only
  const sp = await searchParams;
  const setup = alertSetup();
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-2xl font-semibold text-forest">Error alerts</h1>
      <p className="mt-2 text-sm text-charcoal/70">
        When a page or button in the staff app or the client portal fails, you get a short email.
        It says which page and when, never any client details. At most a few are sent an hour.
      </p>
      <div className="mt-4">
        <Notice notice={noticeFor(first(sp.test), NOTICES)} />
      </div>
      <section className={sectionClass} aria-labelledby="alerts-heading">
        <h2 id="alerts-heading" className="font-display text-lg font-semibold text-forest">
          Where alerts go
        </h2>
        <p className="text-sm text-charcoal">
          {setup.recipient ? `Alerts go to ${setup.recipient}.` : "Not set up."}
        </p>
        {setup.ready ? null : (
          <p className="text-sm text-charcoal/70">
            Alerts need the alert address and the email settings in the hosting dashboard. Until
            then nothing is sent.
          </p>
        )}
        <form action={sendTestAlertAction} className="border-t border-charcoal/10 pt-4">
          <button type="submit" className={secondaryButtonClass}>
            Send a test alert
          </button>
          <p className="mt-2 text-sm text-charcoal/70">
            Sends one real email to the address above, to check alerts work.
          </p>
        </form>
      </section>
    </div>
  );
}
```

Note: this page only shows the staff app's settings. The portal has its own copy of `ERROR_ALERT_TO`; GO-LIVE (Task 4) says to set the same value in both apps.

- [ ] **Step 5: Add the menu link and update the nav test**

In `apps/admin/src/lib/nav-items.ts`, Settings group, add a last item:

```ts
            link("Route settings", "/settings/routes"),
            link("Error alerts", "/settings/alerts"),
```

In `apps/admin/src/lib/nav-items.test.ts`:
- add `"/settings/alerts",` to the end of `NEW_FOR_OWNER_ONLY`;
- in "lays out Sales, Work, Money and Reports", add `"Error alerts",` after `"Route settings",` in the Settings list.

The existing tests "never gives a manager anything under wages, reports or settings" and "finds a page.tsx for every href in the owner menu" then cover the new link with no further change.

- [ ] **Step 6: Run the admin tests and typecheck**

Run (from `apps/admin`): `npx.cmd vitest run "src/app/(staff)/settings/alerts/owner-only.test.ts" src/lib/nav-items.test.ts`
Expected: PASS.
Run (repo root): `npm.cmd run typecheck -w @ace/admin`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add "apps/admin/src/app/(staff)/settings/alerts/page.tsx" "apps/admin/src/app/(staff)/settings/alerts/actions.ts" "apps/admin/src/app/(staff)/settings/alerts/owner-only.test.ts" apps/admin/src/lib/nav-items.ts apps/admin/src/lib/nav-items.test.ts
git commit -m "feat(alerts): owner page to see where alerts go and send a test alert

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Docs and full verification

**Files:**
- Modify: `.env.example` (repo root)
- Modify: `docs/ARCHITECTURE.md` (new section before "## Staff menu"; roadmap note; Staff menu Settings list if it names the links)
- Modify: `docs/GO-LIVE.md` (phase D table and text, phase G step, section 3 item 7)

**Interfaces:**
- Consumes: the names fixed in Tasks 1 to 3 (`ERROR_ALERT_TO`, `/settings/alerts`, "Send a test alert", the subjects, `ALERT_NOT_SET_UP_LOG`).
- Produces: nothing for code.

- [ ] **Step 1: `.env.example`**

After the `EMAIL_FROM=` line in the Email section, add:

```
# The owner's address for error alert emails: a short email when a page or button fails in either app
# (no client details, at most a few an hour). Server only. LIVE: set the SAME value in the hosting dashboard
# for BOTH apps. Leave it empty in development: alerts are then not sent and one fixed line is logged.
ERROR_ALERT_TO=
```

- [ ] **Step 2: ARCHITECTURE.md**

Add a section `## Error alerts` before `## Staff menu` covering, in plain words:
- what triggers an alert (any unexpected server error in a page, server action, route or proxy of either app, through each app's `src/instrumentation.ts` `onRequestError`); redirects and not found never alert;
- what the email holds (the fixed fields of Ruling 3) and what it never holds; the error code is the `digest`, searchable in the Vercel logs;
- the limits (one per error per hour, 5 an hour per server instance, in memory; several instances may each send a few);
- fail-safe (never throws, at most 3 seconds, awaited because Next waits for the hook and Vercel may freeze unfinished work);
- settings (`ERROR_ALERT_TO`, `RESEND_API_KEY`, `EMAIL_FROM`; not set up means nothing is sent and one fixed log line);
- the owner page `/settings/alerts` (masked address, "Send a test alert", owner only);
- code lives in `packages/core/src/alerts/`, exported as `@ace/core/alerts`, needs no database (safe for the portal's restricted login).

Then a `### Known limits` list:
- errors in the browser itself (a button whose page script breaks before reaching the server) are not reported;
- an alert can land in spam; the test alert is how to check;
- the limit is per server instance, so a bad day can bring a few more than 5 an hour;
- the test button checks the staff app's settings only; the portal's copy of `ERROR_ALERT_TO` must be set to the same value by hand.

Roadmap: row 0 (Foundation) already names "error alerts"; append to its Delivers cell "(error alert emails built, see Error alerts below)". In the `## Staff menu` section, if it lists the Settings links, add "Error alerts".

- [ ] **Step 3: GO-LIVE.md**

- Phase D table: add after the `EMAIL_FROM` row:

```
| `ERROR_ALERT_TO`                | Both, the **same** value     | The owner's address for error alert emails (a short email when a page or button fails, no client details). Not secret, but private. | Your own inbox                                                        |
```

  (Align the pipes with the table; `npm.cmd run format` fixes the padding.)
- Phase G: replace the "**Decided (2026-12-16): error alerts by email.** ... **Still to build before go-live**, then check on the live site that a test failure produces the email." item with:

```
- [ ] **You:** error alerts. Sign in to the live staff app as the owner, open **Settings, Error alerts**
      (`/settings/alerts`), check it shows your address (masked), press **Send a test alert** and confirm the email
      arrives (look in spam too, and mark it "not spam"). Not covered by alerts: errors in the browser itself (a
      page script that breaks before reaching the server), and an alert landing in spam. The test checks the staff
      app's settings; make sure `ERROR_ALERT_TO` is set to the same address in the portal project too.
```

- Section 3 item 7 in the decided list: replace "**Still to build.**" with "Built: Settings, Error alerts (`/settings/alerts`)." and in the numbered list item 7 replace "which tool (phase G)" with "decided: email through Resend (phase G)".

- [ ] **Step 4: Dash and placeholder check**

Run (Grep tool, or): search the changed docs and all new files for the characters U+2013 and U+2014. Expected: none in any line this branch added. Do not "fix" dashes in lines this branch did not touch.

- [ ] **Step 5: Full verification (repo root)**

Run each and expect success:
- `npm.cmd run typecheck`
- `npm.cmd run lint`
- `npm.cmd run format:check` (if it fails on files this branch changed, run `npx.cmd prettier --write <those files>` and re-run; never touch `.prettierrc.json`)
- `npm.cmd run test -w @ace/admin`
- From `packages/core`: `npx.cmd vitest run src/alerts src/portal/email` (the alert tests and the existing email tests). Then `npm.cmd run test -w @ace/core` for the whole core unit suite, as other plans do; any failure that needs a database is not caused by this branch and is reported, not fixed.
- The portal has no unit test script; `npm.cmd run typecheck -w @ace/portal` (part of the first command) covers its hook.

Do NOT run `next build`, start a server or open a browser. Do not send an email.

- [ ] **Step 6: Commit**

```bash
git add .env.example docs/ARCHITECTURE.md docs/GO-LIVE.md
git commit -m "docs: error alert emails (settings, go-live check, limits)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

If Step 5 needed Prettier fixes on code files from earlier tasks, add those files by explicit path to this commit.

---

## Self-review

- Controller rulings 1 to 9: 1 in Task 1 (throttle) and Task 2 (key); 2 in Task 2 (hooks, layout verified in Ruling 2); 3 in Task 1 (formatter, leakage tests); 4 in Task 2 (`sendWithin`, timeout and failure tests, awaited hook); 5 in Task 2 (`recipient`) and Task 4 (docs); 6 in Task 2 (skip test) and Ruling 6 (source checked); 7 in Task 3; 8 across Tasks 1 to 3; 9 in Task 4.
- Names used across tasks: `reportRequestError`, `sendTestAlert`, `alertSetup`, `maskEmail`, `ALERT_TIMEOUT_MS`, `ALERT_NOT_SET_UP_LOG`, `ALERT_FAILED_LOG`, `createThrottle`, `alertFacts`, `testAlertFacts`, `formatAlert`, `rawDigest`, `looksLikeEmail`, `sendTestAlertAction`, `@ace/core/alerts`: same spelling everywhere.
- The hook scan (Task 2 Step 6) collapses whitespace, so it matches the Prettier-formatted hooks of Step 8.
