import type { Prisma } from "../generated/prisma/client";

/** A monthly agreement means a priced monthly line, or an optional monthly line the client chose. */
export const MONTHLY_AGREEMENT: Prisma.QuoteLineWhereInput = {
  billing: "MONTHLY",
  OR: [{ lineKind: "PRICED" }, { lineKind: "OPTIONAL", chosen: true }],
};

/** Accepted once-off work: a priced once-off line, or an optional once-off line the client chose. */
export const ONCE_OFF_AGREEMENT: Prisma.QuoteLineWhereInput = {
  billing: "ONCE_OFF",
  OR: [{ lineKind: "PRICED" }, { lineKind: "OPTIONAL", chosen: true }],
};
