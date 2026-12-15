import Link from "next/link";

const LINKS = [
  { key: "sheets", href: "/wages", label: "Pay sheets" },
  { key: "workers", href: "/wages/workers", label: "Workers and rates" },
  { key: "commission", href: "/wages/commission", label: "Commission" },
  { key: "settings", href: "/wages/settings", label: "Settings" },
] as const;

/** The small menu shared by the wages pages. */
export function WagesNav({ current }: { current: (typeof LINKS)[number]["key"] }) {
  return (
    <nav aria-label="Wages" className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {LINKS.map((link) =>
        link.key === current ? (
          <span key={link.key} aria-current="page" className="font-semibold text-forest">
            {link.label}
          </span>
        ) : (
          <Link key={link.key} href={link.href} className="text-charcoal/80 hover:text-forest">
            {link.label}
          </Link>
        ),
      )}
    </nav>
  );
}
