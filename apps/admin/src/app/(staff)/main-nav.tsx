"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useReducer, useRef, useState } from "react";
import type { NavEntry, NavGroup, NavLink, NavSubmenu } from "@/lib/nav-items";
import {
  activeMatch,
  badgeText,
  CLOSED,
  menuLinks,
  menuReducer,
  waitingText,
} from "@/lib/nav-state";

/** How long a hover-opened menu waits before it closes, so a small wobble does not snap it shut. */
const CLOSE_DELAY_MS = 150;

/** Tailwind's `lg` breakpoint. Fly-outs only fly out at this width and above; below it they open inline. */
const WIDE_QUERY = "(min-width: 64rem)";

const isWide = (): boolean => window.matchMedia(WIDE_QUERY).matches;

const TOP_LINK =
  "inline-flex min-h-10 items-center text-charcoal/80 hover:text-forest focus-visible:text-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest sm:min-h-0";

const ITEM =
  "flex min-h-10 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-semibold hover:bg-cream hover:text-forest focus-visible:bg-cream focus-visible:text-forest focus-visible:outline-none sm:min-h-9";

const MENU_CARD = "z-50 rounded-xl border border-charcoal/10 bg-white py-1.5 shadow-lg";

function Badge({ count }: { count: number }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-flex min-w-5 items-center justify-center rounded-full bg-forest px-1.5 text-xs font-semibold leading-5 text-cream"
      >
        {badgeText(count)}
      </span>
      <span className="sr-only">{waitingText(count)}</span>
    </>
  );
}

function Chevron({ className }: { className: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-4 w-4 shrink-0 transition-transform ${className}`}
    >
      <path d="M5 8l5 5 5-5" />
    </svg>
  );
}

/** The menu items of one list (a group panel or a sub-menu), in order, for the arrow keys. */
function itemsOf(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(':scope > li > [role="menuitem"]'));
}

/**
 * The staff top menu: plain links, and groups that drop down on hover, click or the keyboard. Gets the finished
 * list of entries (labels and hrefs only) from the server; who sees what is decided in lib/nav-items.ts.
 */
export function MainNav({ entries }: { entries: NavEntry[] }) {
  const pathname = usePathname();
  const baseId = useId();
  const navRef = useRef<HTMLElement>(null);
  const closeTimer = useRef<number | null>(null);
  const lastPointer = useRef("mouse");
  // When the keyboard opens a menu, the item to focus once it is on screen.
  const focusGroupItem = useRef<"first" | "last" | null>(null);
  const focusSubItem = useRef<string | null>(null);

  const [menu, dispatch] = useReducer(menuReducer, CLOSED);

  // Moving to another page closes any open menu.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    dispatch({ type: "close" });
  }

  const active = activeMatch(pathname, entries);

  const clearCloseTimer = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  // Click or tap outside the menu closes it. Escape closes it too when focus is somewhere else.
  useEffect(() => {
    if (menu.group === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!navRef.current?.contains(event.target as Node)) dispatch({ type: "close" });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !navRef.current?.contains(document.activeElement)) {
        dispatch({ type: "close" });
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menu.group]);

  // After the keyboard opens a group or a sub-menu, move focus into it.
  useEffect(() => {
    const want = focusGroupItem.current;
    if (want === null || menu.group === null) return;
    focusGroupItem.current = null;
    const panel = document.getElementById(`${baseId}-panel-${menu.group}`);
    if (panel) {
      const items = itemsOf(panel);
      (want === "first" ? items[0] : items[items.length - 1])?.focus();
    }
  }, [menu.group, baseId]);
  useEffect(() => {
    const want = focusSubItem.current;
    if (want === null || menu.sub === null) return;
    focusSubItem.current = null;
    const sub = document.getElementById(want);
    if (sub) itemsOf(sub)[0]?.focus();
  }, [menu.sub]);

  const panelId = (group: string) => `${baseId}-panel-${group}`;
  const buttonId = (group: string) => `${baseId}-button-${group}`;
  const subId = (group: string, sub: string) => `${baseId}-sub-${group}-${sub}`;
  const subButtonId = (group: string, sub: string) => `${baseId}-subbutton-${group}-${sub}`;

  function onGroupKeyDown(event: React.KeyboardEvent<HTMLElement>, group: NavGroup) {
    const target = event.target as HTMLElement;
    const isOpen = menu.group === group.label;

    if (event.key === "Escape") {
      if (!isOpen) return;
      event.preventDefault();
      const subList = target.closest<HTMLElement>("[data-submenu]");
      if (subList?.dataset.button && menu.sub !== null) {
        // Leave the sub-menu first, keeping the group open.
        dispatch({ type: "subClose" });
        document.getElementById(subList.dataset.button)?.focus();
        return;
      }
      dispatch({ type: "close" });
      document.getElementById(buttonId(group.label))?.focus();
      return;
    }

    if (target.id === buttonId(group.label)) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const which = event.key === "ArrowDown" ? "first" : "last";
      const panel = document.getElementById(panelId(group.label));
      if (isOpen && panel) {
        const items = itemsOf(panel);
        (which === "first" ? items[0] : items[items.length - 1])?.focus();
      } else {
        focusGroupItem.current = which;
        dispatch({ type: "keyOpen", group: group.label });
      }
      return;
    }

    const list = target.closest<HTMLElement>('[role="menu"]');
    if (!list || target.getAttribute("role") !== "menuitem") return;
    const items = itemsOf(list);
    const index = items.indexOf(target);
    if (index < 0) return;
    const inSub = list.hasAttribute("data-submenu");

    switch (event.key) {
      case "ArrowDown":
        items[(index + 1) % items.length]?.focus();
        break;
      case "ArrowUp":
        items[(index - 1 + items.length) % items.length]?.focus();
        break;
      case "Home":
        items[0]?.focus();
        break;
      case "End":
        items[items.length - 1]?.focus();
        break;
      case "ArrowRight": {
        const controls = target.getAttribute("aria-controls");
        if (target.getAttribute("aria-haspopup") !== "menu" || !controls) return;
        const sub = document.getElementById(controls);
        if (!sub) return;
        if (target.getAttribute("aria-expanded") === "true") {
          itemsOf(sub)[0]?.focus();
        } else {
          focusSubItem.current = controls;
          dispatch({ type: "subHover", sub: target.dataset.sub ?? null });
        }
        break;
      }
      case "ArrowLeft": {
        if (!inSub || !list.dataset.button) return;
        dispatch({ type: "subClose" });
        document.getElementById(list.dataset.button)?.focus();
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  function renderLink(link: NavLink, inSub: boolean) {
    const isActive = active.href === link.href;
    return (
      <li key={link.href} role="none">
        <Link
          href={link.href}
          role="menuitem"
          tabIndex={-1}
          aria-current={pathname === link.href ? "page" : undefined}
          onClick={() => dispatch({ type: "close" })}
          onFocus={inSub ? undefined : () => dispatch({ type: "subHover", sub: null })}
          onPointerEnter={
            inSub
              ? undefined
              : (event) => {
                  if (event.pointerType === "mouse" && isWide()) {
                    dispatch({ type: "subHover", sub: null });
                  }
                }
          }
          className={`${ITEM} ${isActive ? "text-forest" : "text-charcoal/80"}`}
        >
          <span className="inline-flex items-center gap-1.5">
            {link.label}
            {link.badge !== undefined && link.badge > 0 ? <Badge count={link.badge} /> : null}
          </span>
        </Link>
      </li>
    );
  }

  function renderSubmenu(item: NavSubmenu, group: NavGroup) {
    const open = menu.group === group.label && menu.sub === item.label;
    const id = subId(group.label, item.label);
    const triggerId = subButtonId(group.label, item.label);
    const hasActive = item.items.some((link) => link.href === active.href);
    return (
      <li key={item.label} role="none" className="lg:relative">
        <button
          type="button"
          id={triggerId}
          role="menuitem"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={id}
          data-sub={item.label}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse" && isWide()) {
              dispatch({ type: "subHover", sub: item.label });
            }
          }}
          onClick={(event) => {
            const byMouse = lastPointer.current === "mouse" && event.detail > 0;
            // A mouse click on a fly-out the hover already opened keeps it open.
            if (byMouse && isWide() && open) return;
            if (event.detail === 0 && !open) focusSubItem.current = id;
            dispatch({ type: "subToggle", sub: item.label });
          }}
          className={`${ITEM} ${hasActive ? "text-forest" : "text-charcoal/80"}`}
        >
          {item.label}
          <Chevron className={`${open ? "rotate-180" : ""} lg:-rotate-90`} />
        </button>
        <ul
          id={id}
          role="menu"
          aria-labelledby={triggerId}
          hidden={!open}
          data-submenu=""
          data-button={triggerId}
          className="ml-4 border-l border-charcoal/10 lg:absolute lg:-top-1.5 lg:left-full lg:z-50 lg:-ml-1 lg:w-60 lg:rounded-xl lg:border lg:bg-white lg:py-1.5 lg:shadow-lg"
        >
          {item.items.map((link) => renderLink(link, true))}
        </ul>
      </li>
    );
  }

  function renderGroup(group: NavGroup) {
    const open = menu.group === group.label;
    const current = active.group === group.label;
    return (
      <div
        key={group.label}
        className="lg:relative"
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          clearCloseTimer();
          dispatch({ type: "hover", group: group.label });
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          clearCloseTimer();
          closeTimer.current = window.setTimeout(() => {
            closeTimer.current = null;
            dispatch({ type: "leave" });
          }, CLOSE_DELAY_MS);
        }}
        onKeyDown={(event) => onGroupKeyDown(event, group)}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          // Focus moved to somewhere outside this group (for example by Tab): close it.
          if (next && !event.currentTarget.contains(next)) {
            dispatch({ type: "close", group: group.label });
          }
        }}
      >
        <button
          type="button"
          id={buttonId(group.label)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={panelId(group.label)}
          aria-current={current ? "true" : undefined}
          onClick={() => {
            clearCloseTimer();
            dispatch({ type: "click", group: group.label });
          }}
          className={`inline-flex min-h-10 items-center gap-1.5 hover:text-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest sm:min-h-0 ${
            current || open
              ? "text-forest underline decoration-forest/40 decoration-2 underline-offset-8"
              : "text-charcoal/80"
          }`}
        >
          {group.label}
          {group.badge !== undefined && group.badge > 0 ? <Badge count={group.badge} /> : null}
          <Chevron className={open ? "rotate-180" : ""} />
        </button>
        <ul
          id={panelId(group.label)}
          role="menu"
          aria-labelledby={buttonId(group.label)}
          hidden={!open}
          className={`${MENU_CARD} absolute inset-x-0 top-full mt-1 max-w-sm lg:inset-x-auto lg:left-0 lg:w-60 lg:max-w-none`}
        >
          {group.items.map((item) =>
            item.kind === "link" ? renderLink(item, false) : renderSubmenu(item, group),
          )}
        </ul>
      </div>
    );
  }

  // Without JavaScript the drop-downs cannot open, so every group link is also listed flat here.
  const groupLinks = menuLinks(entries.filter((entry) => entry.kind === "group"));

  return (
    <nav
      ref={navRef}
      aria-label="Main"
      onPointerDown={(event) => {
        lastPointer.current = event.pointerType;
      }}
      className="relative flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0 text-sm font-semibold sm:gap-x-6 sm:gap-y-2"
    >
      <span className="font-display text-forest">ACE</span>
      {entries.map((entry) =>
        entry.kind === "link" ? (
          <Link key={entry.href} href={entry.href} className={TOP_LINK}>
            {entry.label}
          </Link>
        ) : (
          renderGroup(entry)
        ),
      )}
      <noscript>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {groupLinks.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="text-charcoal/80 hover:text-forest">
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </noscript>
    </nav>
  );
}
