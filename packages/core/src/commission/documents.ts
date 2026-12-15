import { assertRole, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { formatZAR } from "../money";
import { formatDateSA, fromDateString, todaySA } from "../quotes/reference";
import { businessOf, type WagesBusiness } from "../wages/documents";
import { bpsToPercent } from "../wages/math";
import { loadCommissionStatement, type CommissionStatementView } from "./statement";
import type { CommissionStore } from "./store";

export type CommissionDocumentStore = CommissionStore &
  Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">;

export type CommissionStatementDocument = {
  business: WagesBusiness;
  earnerName: string;
  monthLabel: string;
  payDateLabel: string;
  statusLabel: string;
  /** Shown while the statement is still a draft. */
  draftNote: string | null;
  generatedDate: string;
  rows: {
    key: string;
    date: string;
    customer: string;
    invoice: string;
    what: string;
    paid: string;
    counted: string;
    rate: string;
    commission: string;
    isClawback: boolean;
  }[];
  totalCaption: string;
  totalLabel: string;
  basisNote: string;
};

const dayLabel = (date: string): string => formatDateSA(fromDateString(date));

export function buildCommissionStatementDocument(
  view: CommissionStatementView,
  business: WagesBusiness,
  now: Date,
): CommissionStatementDocument {
  const owedBack = view.totalCents < 0;
  return {
    business,
    earnerName: view.staffName,
    monthLabel: view.monthLabel,
    payDateLabel: dayLabel(view.payDate),
    statusLabel:
      view.status === "DRAFT"
        ? "Draft"
        : view.status === "PAID" && view.paidOn !== null
          ? `Paid on ${dayLabel(view.paidOn)}`
          : view.status === "PAID"
            ? "Paid"
            : "Approved",
    draftNote:
      view.status === "DRAFT" ? "Draft: the figures change until the statement is approved." : null,
    generatedDate: dayLabel(todaySA(now)),
    rows: view.items.map((i) => ({
      key: i.key,
      date: dayLabel(i.receivedOn),
      customer: i.customerName,
      invoice: i.invoiceReference,
      what: i.ruleWord,
      paid: formatZAR(i.allocatedCents),
      counted: formatZAR(i.baseCents),
      rate: `${bpsToPercent(i.rateBps)}%`,
      commission: formatZAR(i.commissionCents),
      isClawback: i.isClawback,
    })),
    totalCaption: owedBack ? "Owed back to ACE" : "Total commission",
    totalLabel: formatZAR(Math.abs(view.totalCents)),
    basisNote:
      "Commission is worked out on money ACE has received. Late fees are left out. A payment that is later reversed is taken back as a minus line on the next statement.",
  };
}

/** commission-2099-03-john-smith.pdf (the month and the person, in plain letters). */
export function commissionPdfFilename(month: string, staffName: string): string {
  const slug = staffName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `commission-${month.slice(0, 7)}-${slug === "" ? "manager" : slug}.pdf`;
}

/** The statement PDF's data, for a draft, approved or paid statement. Owner only. Null when there is none. */
export async function loadCommissionStatementDocument(
  store: CommissionDocumentStore,
  actor: Actor,
  statementId: string,
  now: Date = new Date(),
): Promise<{ doc: CommissionStatementDocument; filename: string } | null> {
  assertRole(actor, OWNER_ONLY);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) return null;
  const business = await businessOf(store, actor);
  return {
    doc: buildCommissionStatementDocument(view, business, now),
    filename: commissionPdfFilename(view.month, view.staffName),
  };
}
