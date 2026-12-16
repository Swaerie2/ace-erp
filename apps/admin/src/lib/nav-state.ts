import type { NavEntry, NavLink } from "./nav-items";

/**
 * Small pure helpers for the staff menu component. They live apart from nav-items.ts because the menu
 * component (which runs in the browser) imports them, and nav-items.ts pulls in the server-side core.
 */

/** Every link in the menu, in order, including the ones inside groups and sub-menus. */
export function menuLinks(entries: readonly NavEntry[]): NavLink[] {
  return entries.flatMap((entry) => {
    if (entry.kind === "link") return [entry];
    return entry.items.flatMap((item) => (item.kind === "link" ? [item] : item.items));
  });
}

export function allHrefs(entries: readonly NavEntry[]): string[] {
  return menuLinks(entries).map((link) => link.href);
}

/**
 * Which link, and so which group, the current page belongs to. A page belongs to a link when its path is the
 * link's href or starts with it followed by "/"; the longest matching href wins (so /jobs/routes/day
 * belongs to "Day plan" and to the Work group, not just to "Jobs").
 */
export function activeMatch(
  pathname: string,
  entries: readonly NavEntry[],
): { group: string | null; href: string | null } {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  let best: { group: string | null; href: string } | null = null;
  const consider = (groupLabel: string | null, link: NavLink) => {
    const matches = path === link.href || path.startsWith(`${link.href}/`);
    if (matches && (best === null || link.href.length > best.href.length)) {
      best = { group: groupLabel, href: link.href };
    }
  };
  for (const entry of entries) {
    if (entry.kind === "link") {
      consider(null, entry);
    } else {
      for (const item of entry.items) {
        if (item.kind === "link") consider(entry.label, item);
        else for (const inner of item.items) consider(entry.label, inner);
      }
    }
  }
  const found = best as { group: string | null; href: string } | null;
  return found === null ? { group: null, href: null } : found;
}

/** The number on the badge, kept short. */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** The words a screen reader says for the badge. */
export function waitingText(count: number): string {
  return `${count} payment ${count === 1 ? "report" : "reports"} waiting`;
}

/**
 * What is open. `group` is the open drop-down (only one at a time), `sub` the open sub-menu inside it.
 * `pinned` is true once the person has clicked or used the keyboard: a hover-only menu closes when the
 * pointer leaves, a pinned one stays until it is closed on purpose.
 */
export type MenuState = { group: string | null; pinned: boolean; sub: string | null };

export const CLOSED: MenuState = { group: null, pinned: false, sub: null };

export type MenuAction =
  | { type: "hover"; group: string }
  | { type: "leave" }
  | { type: "click"; group: string }
  | { type: "keyOpen"; group: string }
  | { type: "subHover"; sub: string | null }
  | { type: "subToggle"; sub: string }
  | { type: "subClose" }
  | { type: "close"; group?: string };

export function menuReducer(state: MenuState, action: MenuAction): MenuState {
  switch (action.type) {
    case "hover":
      return state.group === action.group
        ? state
        : { group: action.group, pinned: false, sub: null };
    case "leave":
      return state.pinned ? state : CLOSED;
    case "click":
      // A click on a menu that only hover opened pins it; a click on a pinned menu closes it.
      if (state.group === action.group && state.pinned) return CLOSED;
      return {
        group: action.group,
        pinned: true,
        sub: state.group === action.group ? state.sub : null,
      };
    case "keyOpen":
      return { group: action.group, pinned: true, sub: null };
    case "subHover":
      return state.group === null || state.sub === action.sub
        ? state
        : { ...state, sub: action.sub };
    case "subToggle":
      return state.group === null
        ? state
        : { ...state, sub: state.sub === action.sub ? null : action.sub };
    case "subClose":
      return state.sub === null ? state : { ...state, sub: null };
    case "close":
      // With a group given, only close if that group is the one open (a late blur must not shut another).
      return action.group !== undefined && state.group !== action.group ? state : CLOSED;
  }
}
