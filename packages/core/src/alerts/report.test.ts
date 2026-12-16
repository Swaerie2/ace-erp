import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "../portal/email/send";
import { createThrottle, type Throttle } from "./throttle";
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

  it("caps the throttle key so a very long digest is never stored whole", async () => {
    const keys: string[] = [];
    const throttle: Throttle = {
      allow(key) {
        keys.push(key);
        return true;
      },
    };
    const { d, sent } = deps({ throttle });
    const long = Object.assign(new Error("x"), { digest: "d".repeat(5000) });
    expect(await reportRequestError("admin", long, REQ, CTX, d)).toBe("sent");
    expect(keys).toHaveLength(1);
    expect(keys[0]?.length).toBeLessThanOrEqual(200);
    // The email itself still shows only the safe fixed words for such a digest.
    expect(sent[0]?.text).toContain("Error code: none");
  });

  it("still tells two different errors apart after the key is capped", async () => {
    const { d, sent } = deps();
    const a = Object.assign(new Error("x"), { digest: "a" + "d".repeat(50) });
    const b = Object.assign(new Error("x"), { digest: "b" + "d".repeat(50) });
    expect(await reportRequestError("admin", a, REQ, CTX, d)).toBe("sent");
    expect(await reportRequestError("admin", b, REQ, CTX, d)).toBe("sent");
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

  it("sends to the trimmed address, never the raw setting", async () => {
    const env = {
      ...READY,
      ERROR_ALERT_TO: "  owner@example.com\r\n",
    } as unknown as NodeJS.ProcessEnv;
    const { d, sent } = deps({ env });
    expect(await reportRequestError("admin", boom(), REQ, CTX, d)).toBe("sent");
    expect(sent[0]?.to).toBe("owner@example.com");
    const test = deps({ env });
    expect(await sendTestAlert("admin", test.d)).toBe("sent");
    expect(test.sent[0]?.to).toBe("owner@example.com");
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
    for (const name of readdirSync(dir).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    )) {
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
