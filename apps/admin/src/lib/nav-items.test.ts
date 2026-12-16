import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MANAGEMENT } from "@ace/core";
import { describe, expect, it } from "vitest";
import { buildNav } from "./nav-items";
import { allHrefs } from "./nav-state";

const APP = join(__dirname, "..", "app");

const labels = (role: "OWNER" | "MANAGER" | "CREW", waiting = 0): string[] =>
  buildNav(role, waiting).map((entry) => entry.label);
const hrefs = (role: "OWNER" | "MANAGER" | "CREW", waiting = 0): string[] =>
  allHrefs(buildNav(role, waiting)).sort();

// Every link the old flat menu had, with the roles that saw it.
const OLD_FOR_EVERYONE = ["/customers", "/day"];
const OLD_FOR_MANAGEMENT = [
  "/jobs",
  "/quotes",
  "/invoices",
  "/payments",
  "/statements",
  "/services",
  "/attendance",
];
const OLD_FOR_OWNER_ONLY = [
  "/wages",
  "/reports",
  "/settings/quote-wording",
  "/settings/invoices",
  "/settings/company",
  "/settings/jobs",
  "/settings/routes",
];

const NEW_FOR_MANAGEMENT = [
  "/jobs/new",
  "/jobs/missed",
  "/jobs/teams",
  "/jobs/routes",
  "/jobs/routes/day",
  "/jobs/routes/moves",
  "/expenses",
];
const NEW_FOR_OWNER_FIRST = ["/dashboard"];
const NEW_FOR_OWNER_ONLY = [
  "/reports/export",
  "/wages/workers",
  "/wages/commission",
  "/wages/settings",
  "/settings/alerts",
];

describe("buildNav: who sees which groups", () => {
  it("gives the owner every group", () => {
    expect(labels("OWNER")).toEqual([
      "Dashboard",
      "My day",
      "Customers",
      "Sales",
      "Work",
      "Money",
      "People",
      "Reports",
      "Settings",
    ]);
  });

  it("gives the manager the management groups and nothing owner only", () => {
    expect(labels("MANAGER")).toEqual(["My day", "Customers", "Sales", "Work", "Money", "People"]);
  });

  it("gives a crew member only My day and Customers", () => {
    expect(labels("CREW")).toEqual(["My day", "Customers"]);
    expect(buildNav("CREW", 5).every((entry) => entry.kind === "link")).toBe(true);
  });

  it("never renders a group with no items", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      for (const entry of buildNav(role, 0)) {
        if (entry.kind === "group") expect(entry.items.length).toBeGreaterThan(0);
      }
    }
  });

  it("uses the same management roles as the rest of the app", () => {
    expect([...MANAGEMENT].sort()).toEqual(["MANAGER", "OWNER"]);
  });
});

describe("buildNav: which links each role can reach", () => {
  it("gives the owner every link, old and new, once each", () => {
    const expected = [
      ...OLD_FOR_EVERYONE,
      ...OLD_FOR_MANAGEMENT,
      ...OLD_FOR_OWNER_ONLY,
      ...NEW_FOR_MANAGEMENT,
      ...NEW_FOR_OWNER_FIRST,
      ...NEW_FOR_OWNER_ONLY,
    ].sort();
    expect(hrefs("OWNER")).toEqual(expected);
    expect(new Set(expected).size).toBe(expected.length);
  });

  it("gives the manager exactly the management links", () => {
    expect(hrefs("MANAGER")).toEqual(
      [...OLD_FOR_EVERYONE, ...OLD_FOR_MANAGEMENT, ...NEW_FOR_MANAGEMENT].sort(),
    );
  });

  it("gives a crew member only /day and /customers", () => {
    expect(hrefs("CREW")).toEqual(["/customers", "/day"]);
  });

  it("never gives a manager anything under wages, reports or settings", () => {
    for (const href of hrefs("MANAGER")) {
      expect(href).not.toMatch(/^\/(wages|reports|settings|dashboard)(\/|$)/);
    }
  });

  it("puts Dashboard first, as a plain link, for the owner only", () => {
    expect(buildNav("OWNER", 0)[0]).toEqual({
      kind: "link",
      label: "Dashboard",
      href: "/dashboard",
    });
    expect(hrefs("MANAGER")).not.toContain("/dashboard");
    expect(hrefs("CREW")).not.toContain("/dashboard");
  });

  it("keeps every link the old flat menu had, for the roles that had it", () => {
    for (const href of OLD_FOR_EVERYONE) {
      for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
        expect(hrefs(role)).toContain(href);
      }
    }
    for (const href of OLD_FOR_MANAGEMENT) {
      expect(hrefs("OWNER")).toContain(href);
      expect(hrefs("MANAGER")).toContain(href);
    }
    for (const href of OLD_FOR_OWNER_ONLY) {
      expect(hrefs("OWNER")).toContain(href);
    }
  });
});

describe("buildNav: the group contents", () => {
  const group = (role: "OWNER" | "MANAGER", name: string) => {
    const found = buildNav(role, 0).find((entry) => entry.label === name);
    if (found?.kind !== "group") throw new Error(`no group ${name}`);
    return found;
  };
  const linkLabels = (items: { kind: string; label: string }[]) => items.map((i) => i.label);

  it("lays out Sales, Work, Money and Reports", () => {
    expect(linkLabels(group("MANAGER", "Sales").items)).toEqual(["Quotes", "Services"]);
    expect(linkLabels(group("MANAGER", "Work").items)).toEqual([
      "Jobs",
      "New job",
      "Missed visits",
      "Teams",
      "Routes",
    ]);
    expect(linkLabels(group("MANAGER", "Money").items)).toEqual([
      "Invoices",
      "Payments",
      "Statements",
      "Expenses",
    ]);
    expect(linkLabels(group("OWNER", "Reports").items)).toEqual([
      "Reports",
      "Download for your accountant",
    ]);
    expect(linkLabels(group("OWNER", "Settings").items)).toEqual([
      "Quote wording",
      "Invoice settings",
      "Company profile",
      "Job settings",
      "Route settings",
      "Error alerts",
    ]);
  });

  it("puts Routes under Work as a sub-menu with three links", () => {
    const routes = group("MANAGER", "Work").items.find((item) => item.label === "Routes");
    expect(routes?.kind).toBe("submenu");
    if (routes?.kind !== "submenu") return;
    expect(routes.items.map((i) => [i.label, i.href])).toEqual([
      ["Places", "/jobs/routes"],
      ["Day plan", "/jobs/routes/day"],
      ["Moves", "/jobs/routes/moves"],
    ]);
  });

  it("shows People to a manager with Attendance only, and to the owner with Wages as well", () => {
    expect(linkLabels(group("MANAGER", "People").items)).toEqual(["Attendance"]);
    const owner = group("OWNER", "People");
    expect(linkLabels(owner.items)).toEqual(["Attendance", "Wages"]);
    const wages = owner.items.find((item) => item.label === "Wages");
    expect(wages?.kind).toBe("submenu");
    if (wages?.kind !== "submenu") return;
    expect(wages.items.map((i) => [i.label, i.href])).toEqual([
      ["Pay sheets", "/wages"],
      ["Workers and rates", "/wages/workers"],
      ["Commission", "/wages/commission"],
      ["Wages settings", "/wages/settings"],
    ]);
  });
});

describe("buildNav: the waiting payment reports badge", () => {
  const money = (role: "OWNER" | "MANAGER", waiting: number) => {
    const found = buildNav(role, waiting).find((entry) => entry.label === "Money");
    if (found?.kind !== "group") throw new Error("no Money group");
    return found;
  };

  it("is on the Money group and on Payments when there are reports waiting", () => {
    for (const role of ["OWNER", "MANAGER"] as const) {
      const group = money(role, 7);
      expect(group.badge).toBe(7);
      const payments = group.items.find((item) => item.label === "Payments");
      expect(payments?.kind === "link" && payments.badge).toBe(7);
      for (const item of group.items) {
        if (item.label !== "Payments") expect(item.kind === "link" && item.badge).toBeUndefined();
      }
    }
  });

  it("is on nothing when none are waiting", () => {
    for (const waiting of [0, -3]) {
      const group = money("MANAGER", waiting);
      expect(group.badge).toBeUndefined();
      for (const item of group.items) {
        expect(item.kind === "link" && item.badge).toBeUndefined();
      }
    }
  });

  it("passes a big count through untouched (the component shows 99+)", () => {
    expect(money("OWNER", 250).badge).toBe(250);
  });

  it("is nowhere else", () => {
    const json = JSON.stringify(buildNav("OWNER", 4));
    expect(json.match(/"badge"/g)).toHaveLength(2);
  });
});

describe("every menu link is a real page", () => {
  // /day and /customers sit beside the (staff) folder or inside it; every other link is under (staff).
  const roots = [join(APP, "(staff)"), APP];
  const pageFor = (href: string): string | undefined =>
    roots
      .map((root) => join(root, ...href.split("/").filter(Boolean), "page.tsx"))
      .find((candidate) => existsSync(candidate));

  it("finds a page.tsx for every href in the owner menu", () => {
    for (const href of hrefs("OWNER")) {
      expect(pageFor(href), `no page.tsx for ${href}`).toBeDefined();
    }
  });
});

describe("the menu component", () => {
  it("knows nothing about roles: it only draws the list it is given", () => {
    const text = readFileSync(join(APP, "(staff)", "main-nav.tsx"), "utf8");
    expect(text).not.toMatch(/OWNER|MANAGER|CREW|MANAGEMENT|@ace\/core/);
  });

  it("holds no dash characters in the menu files", () => {
    const files = [
      join(__dirname, "nav-items.ts"),
      join(__dirname, "nav-state.ts"),
      join(APP, "(staff)", "main-nav.tsx"),
    ];
    for (const file of files) {
      expect(readFileSync(file, "utf8")).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
