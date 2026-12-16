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
    const dash = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]");
    expect(all(formatAlert(facts, TO, { test: true }))).not.toMatch(dash);
    expect(all(formatAlert({ ...facts, routeType: "render" }, TO))).not.toMatch(dash);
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

  it("tells the owner to search for the code, or to use the time and page when there is none", () => {
    expect(formatAlert(facts, TO).text).toContain("search for the error code");
    const none = formatAlert({ ...facts, digest: "none" }, TO).text;
    expect(none).toContain("Error code: none");
    expect(none).toContain("look near the time and the page above");
    expect(none).not.toContain("search for the error code");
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
