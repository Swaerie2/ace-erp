import { MANAGEMENT, type StaffRole } from "@ace/core";

/**
 * The staff menu as plain data. This file is the ONE place that decides who sees which menu link.
 * It only runs on the server; the menu component gets the finished list (labels and hrefs, no roles).
 * The menu is for convenience only: every page and action still checks the role itself.
 */

/** A link. `badge` is the number of payment reports waiting (only ever set on Payments). */
export type NavLink = { kind: "link"; label: string; href: string; badge?: number };

/** A fly-out (wide screens) or accordion (narrow screens) inside a group. */
export type NavSubmenu = { kind: "submenu"; label: string; items: NavLink[] };

/** A drop-down group. `badge` repeats a count from inside it so it is not hidden while closed. */
export type NavGroup = {
  kind: "group";
  label: string;
  badge?: number;
  items: (NavLink | NavSubmenu)[];
};

export type NavEntry = NavLink | NavGroup;

const link = (label: string, href: string): NavLink => ({ kind: "link", label, href });

/** Builds a group, or nothing at all when it has no items for this person. */
function group(
  label: string,
  items: (NavLink | NavSubmenu | null)[],
  badge?: number,
): NavGroup | null {
  const kept = items.filter((item): item is NavLink | NavSubmenu => item !== null);
  if (kept.length === 0) return null;
  return badge !== undefined && badge > 0
    ? { kind: "group", label, badge, items: kept }
    : { kind: "group", label, items: kept };
}

/** `waitingReports` is the count behind the badge on Money and Payments; zero or less shows no badge. */
export function buildNav(role: StaffRole, waitingReports: number): NavEntry[] {
  const management = MANAGEMENT.includes(role);
  const owner = role === "OWNER";
  const waiting = waitingReports > 0 ? waitingReports : undefined;

  const groups = [
    group("Sales", management ? [link("Quotes", "/quotes"), link("Services", "/services")] : []),
    group(
      "Work",
      management
        ? [
            link("Jobs", "/jobs"),
            link("New job", "/jobs/new"),
            link("Missed visits", "/jobs/missed"),
            link("Teams", "/jobs/teams"),
            {
              kind: "submenu",
              label: "Routes",
              items: [
                link("Places", "/jobs/routes"),
                link("Day plan", "/jobs/routes/day"),
                link("Moves", "/jobs/routes/moves"),
              ],
            },
          ]
        : [],
    ),
    group(
      "Money",
      management
        ? [
            link("Invoices", "/invoices"),
            waiting === undefined
              ? link("Payments", "/payments")
              : { ...link("Payments", "/payments"), badge: waiting },
            link("Statements", "/statements"),
            link("Expenses", "/expenses"),
          ]
        : [],
      waiting,
    ),
    group("People", [
      management ? link("Attendance", "/attendance") : null,
      owner
        ? {
            kind: "submenu",
            label: "Wages",
            items: [
              link("Pay sheets", "/wages"),
              link("Workers and rates", "/wages/workers"),
              link("Commission", "/wages/commission"),
              link("Wages settings", "/wages/settings"),
            ],
          }
        : null,
    ]),
    // Reports has its own group by the owner's choice (it is not tucked under Money).
    group(
      "Reports",
      owner
        ? [link("Reports", "/reports"), link("Download for your accountant", "/reports/export")]
        : [],
    ),
    group(
      "Settings",
      owner
        ? [
            link("Quote wording", "/settings/quote-wording"),
            link("Invoice settings", "/settings/invoices"),
            link("Company profile", "/settings/company"),
            link("Job settings", "/settings/jobs"),
            link("Route settings", "/settings/routes"),
            link("Error alerts", "/settings/alerts"),
          ]
        : [],
    ),
  ];

  return [
    // The owner's home page comes first (owner only; the page checks for the owner itself).
    ...(owner ? [link("Dashboard", "/dashboard")] : []),
    link("My day", "/day"),
    link("Customers", "/customers"),
    ...groups.filter((entry): entry is NavGroup => entry !== null),
  ];
}
