import { describe, expect, it } from "vitest";
import type { NavEntry } from "./nav-items";
import {
  activeMatch,
  allHrefs,
  badgeText,
  CLOSED,
  menuReducer,
  waitingText,
  type MenuState,
} from "./nav-state";

const entries: NavEntry[] = [
  { kind: "link", label: "My day", href: "/day" },
  {
    kind: "group",
    label: "Work",
    items: [
      { kind: "link", label: "Jobs", href: "/jobs" },
      { kind: "link", label: "New job", href: "/jobs/new" },
      {
        kind: "submenu",
        label: "Routes",
        items: [
          { kind: "link", label: "Places", href: "/jobs/routes" },
          { kind: "link", label: "Day plan", href: "/jobs/routes/day" },
        ],
      },
    ],
  },
  {
    kind: "group",
    label: "Money",
    items: [{ kind: "link", label: "Invoices", href: "/invoices" }],
  },
];

describe("allHrefs", () => {
  it("lists every link, including those in sub-menus", () => {
    expect(allHrefs(entries)).toEqual([
      "/day",
      "/jobs",
      "/jobs/new",
      "/jobs/routes",
      "/jobs/routes/day",
      "/invoices",
    ]);
  });
});

describe("activeMatch", () => {
  it("matches the exact path", () => {
    expect(activeMatch("/invoices", entries)).toEqual({ group: "Money", href: "/invoices" });
  });

  it("matches a page below a link, and the longest link wins", () => {
    expect(activeMatch("/jobs/routes/day", entries)).toEqual({
      group: "Work",
      href: "/jobs/routes/day",
    });
    expect(activeMatch("/jobs/routes/moves", entries)).toEqual({
      group: "Work",
      href: "/jobs/routes",
    });
    expect(activeMatch("/jobs/abc-123/edit", entries)).toEqual({ group: "Work", href: "/jobs" });
  });

  it("does not match a path that only shares a prefix of letters", () => {
    expect(activeMatch("/jobsite", entries)).toEqual({ group: null, href: null });
    expect(activeMatch("/invoices-old", entries)).toEqual({ group: null, href: null });
  });

  it("gives no group for a top-level link, and nothing for an unknown page", () => {
    expect(activeMatch("/day", entries)).toEqual({ group: null, href: "/day" });
    expect(activeMatch("/nowhere", entries)).toEqual({ group: null, href: null });
    expect(activeMatch("/", entries)).toEqual({ group: null, href: null });
  });

  it("ignores a trailing slash", () => {
    expect(activeMatch("/invoices/", entries).group).toBe("Money");
  });
});

describe("badgeText and waitingText", () => {
  it("shows the number up to 99 and 99+ above it", () => {
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
    expect(badgeText(1000)).toBe("99+");
  });

  it("words the screen reader text with the exact count", () => {
    expect(waitingText(1)).toBe("1 payment report waiting");
    expect(waitingText(3)).toBe("3 payment reports waiting");
    expect(waitingText(250)).toBe("250 payment reports waiting");
  });
});

describe("menuReducer", () => {
  const open = (group: string, pinned = false, sub: string | null = null): MenuState => ({
    group,
    pinned,
    sub,
  });

  it("opens a group on hover and keeps one open at a time", () => {
    expect(menuReducer(CLOSED, { type: "hover", group: "Work" })).toEqual(open("Work"));
    expect(menuReducer(open("Work"), { type: "hover", group: "Money" })).toEqual(open("Money"));
  });

  it("leaves the same state when hovering the group that is already open", () => {
    const pinned = open("Work", true, "Routes");
    expect(menuReducer(pinned, { type: "hover", group: "Work" })).toBe(pinned);
  });

  it("closes on leave unless the menu was opened by a click", () => {
    expect(menuReducer(open("Work"), { type: "leave" })).toEqual(CLOSED);
    const pinned = open("Work", true);
    expect(menuReducer(pinned, { type: "leave" })).toBe(pinned);
  });

  it("click opens and pins, a click on a pinned group closes it", () => {
    expect(menuReducer(CLOSED, { type: "click", group: "Work" })).toEqual(open("Work", true));
    expect(menuReducer(open("Work", true), { type: "click", group: "Work" })).toEqual(CLOSED);
  });

  it("a click on a group that was only hover-opened pins it instead of closing it", () => {
    expect(menuReducer(open("Work"), { type: "click", group: "Work" })).toEqual(open("Work", true));
  });

  it("click on another group switches to it and drops the sub-menu", () => {
    expect(menuReducer(open("Work", true, "Routes"), { type: "click", group: "Money" })).toEqual(
      open("Money", true),
    );
  });

  it("keyOpen opens pinned with no sub-menu", () => {
    expect(menuReducer(open("Work", false, "Routes"), { type: "keyOpen", group: "Work" })).toEqual(
      open("Work", true),
    );
  });

  it("opens, toggles and closes a sub-menu only inside an open group", () => {
    expect(menuReducer(CLOSED, { type: "subToggle", sub: "Routes" })).toBe(CLOSED);
    expect(menuReducer(CLOSED, { type: "subHover", sub: "Routes" })).toBe(CLOSED);
    const base = open("Work", true);
    const withSub = menuReducer(base, { type: "subToggle", sub: "Routes" });
    expect(withSub).toEqual(open("Work", true, "Routes"));
    expect(menuReducer(withSub, { type: "subToggle", sub: "Routes" })).toEqual(base);
    expect(menuReducer(base, { type: "subHover", sub: "Routes" })).toEqual(withSub);
    expect(menuReducer(withSub, { type: "subHover", sub: null })).toEqual(base);
    expect(menuReducer(withSub, { type: "subClose" })).toEqual(base);
  });

  it("close shuts everything", () => {
    expect(menuReducer(open("Work", true, "Routes"), { type: "close" })).toEqual(CLOSED);
  });

  it("close for a named group only shuts that group", () => {
    expect(menuReducer(open("Work", true), { type: "close", group: "Work" })).toEqual(CLOSED);
    const money = open("Money", true);
    expect(menuReducer(money, { type: "close", group: "Work" })).toBe(money);
  });
});
