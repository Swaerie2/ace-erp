import Link from "next/link";

const LINKS = [
  { key: "list", href: "/expenses", label: "Expenses" },
  { key: "monthly", href: "/expenses/monthly", label: "Monthly expenses" },
  { key: "categories", href: "/expenses/categories", label: "Categories" },
] as const;

/** The small menu shared by the owner's expense pages. */
export function ExpensesNav({ current }: { current: (typeof LINKS)[number]["key"] }) {
  return (
    <nav aria-label="Expenses" className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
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
