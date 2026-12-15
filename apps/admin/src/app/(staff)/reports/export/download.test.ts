// Calls each export route with a made-up owner and a stand-in core, and checks what the browser receives.

import { beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "zz@example.com",
  name: "ZZ E2E Owner",
  role: "OWNER",
};

const core = vi.hoisted(() => {
  class DomainError extends Error {}
  const file = (kind: string) =>
    vi.fn(
      async (
        _store: unknown,
        _actor: unknown,
        input: { from: string | null; to: string | null },
      ) => ({
        kind,
        range: { from: input.from, to: input.to },
        filename: `ace-${kind}-${input.from}-to-${input.to}.csv`,
        csv: "\uFEFFA\r\n",
        rows: 0,
      }),
    );
  return {
    DomainError,
    getDb: vi.fn(() => ({})),
    exportInvoicesCsv: file("invoices"),
    exportPaymentsCsv: file("payments"),
    exportWagesCsv: file("wages"),
    exportCommissionCsv: file("commission"),
  };
});
const requireStaff = vi.hoisted(() => vi.fn());

vi.mock("@ace/core", () => core);
vi.mock("@/lib/auth", () => ({ requireStaff }));
vi.mock("@/lib/actor", () => ({
  toActor: vi.fn(async (s: { id: string; role: string }) => ({ id: s.id, role: s.role })),
}));

const routes = {
  invoices: () => import("./invoices/route"),
  payments: () => import("./payments/route"),
  wages: () => import("./wages/route"),
  commission: () => import("./commission/route"),
} as const;

const url = (kind: string, query: string) => `http://localhost/reports/export/${kind}?${query}`;

beforeEach(() => {
  requireStaff.mockReset();
  requireStaff.mockResolvedValue(OWNER);
});

describe("the export downloads", () => {
  for (const [kind, load] of Object.entries(routes)) {
    it(`${kind}: checks for the owner and sends an attachment that is never cached`, async () => {
      const { GET } = await load();
      const res = await GET(new Request(url(kind, "from=2099-08-01&to=2099-08-31")));
      expect(requireStaff).toHaveBeenCalledWith(["OWNER"]);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
      expect(res.headers.get("Content-Disposition")).toBe(
        `attachment; filename="ace-${kind}-2099-08-01-to-2099-08-31.csv"`,
      );
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      // The byte order mark survives into the body.
      expect(new Uint8Array(await res.arrayBuffer()).slice(0, 3)).toEqual(
        new Uint8Array([0xef, 0xbb, 0xbf]),
      );
    });
  }

  it("does not export at all when the owner check fails", async () => {
    requireStaff.mockRejectedValue(new Error("redirect to /forbidden"));
    const { GET } = await routes.wages();
    core.exportWagesCsv.mockClear();
    await expect(GET(new Request(url("wages", "from=2099-08-01&to=2099-08-31")))).rejects.toThrow();
    expect(core.exportWagesCsv).not.toHaveBeenCalled();
  });

  it("passes a repeated date on as missing", async () => {
    const { GET } = await routes.invoices();
    core.exportInvoicesCsv.mockClear();
    await GET(new Request(url("invoices", "from=2099-08-01&from=2099-08-02&to=2099-08-31")));
    expect(core.exportInvoicesCsv.mock.calls[0]?.[2]).toEqual({ from: null, to: "2099-08-31" });
  });

  it("answers a refused range with a plain message, never cached", async () => {
    core.exportPaymentsCsv.mockRejectedValueOnce(
      new core.DomainError(
        "This range holds more than 20,000 rows for this file. Pick a shorter range.",
      ),
    );
    const { GET } = await routes.payments();
    const res = await GET(new Request(url("payments", "from=2099-01-01&to=2099-08-31")));
    expect(res.status).toBe(400);
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(await res.text()).toMatch(/Pick a shorter range/);
  });
});
