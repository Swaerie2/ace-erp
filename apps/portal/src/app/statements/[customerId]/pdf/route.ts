import {
  DomainError,
  checkRateLimit,
  defaultStatementPeriod,
  getPortalDb,
  statementPdfFilename,
  statementPeriodProblem,
  todaySA,
} from "@ace/core";
import { getPortalStatement, needsWelcome, type PortalStatement } from "@ace/core/portal";
import { z } from "zod";
import { renderStatementPdf } from "@/lib/invoice-pdf";
import { getSession } from "@/lib/session";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => new Response("Not found", { status: 404, headers: NO_STORE });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ customerId: string }> },
) {
  const { customerId } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get nothing, and use up no allowance.
  if (visitor.isBot) return notFound();
  const db = getPortalDb();
  // A route can answer with a real 429 (a page cannot).
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) {
    return new Response("Too many requests. Please try again in a few minutes.", {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": "600" },
    });
  }
  // A route cannot redirect to a page: not signed in, or not yet welcomed, is the same 404.
  const session = await getSession();
  if (!session || needsWelcome(session.scope)) return notFound();
  if (!z.uuid().safeParse(customerId).success) return notFound();
  const search = new URL(request.url).searchParams;
  const fallback = defaultStatementPeriod(todaySA());
  const period = { from: search.get("from") ?? fallback.from, to: search.get("to") ?? fallback.to };
  if (statementPeriodProblem(period.from, period.to)) return notFound();
  // The scope is enforced inside core: a customer that is not one of the person's paying customers is null.
  let statement: PortalStatement | null;
  try {
    statement = await getPortalStatement(db, session.scope, customerId, period);
  } catch (error) {
    if (error instanceof DomainError) return notFound();
    throw error;
  }
  if (!statement) return notFound();
  // With the company logo when there is one; a bad logo falls back to a PDF without it.
  const bytes = await renderStatementPdf(statement.doc);
  return new Response(bytes, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${statementPdfFilename(statement.customer.number, period.to)}"`,
    },
  });
}
