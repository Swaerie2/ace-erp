import { normalisePhone } from "../customers/phone";
import { formatZAR } from "../money";
import { formatDateSA, fromDateString, isValidDateString } from "../quotes/reference";

// Pure helpers for the "Send on WhatsApp" button: the number, the message text and the wa.me address.
// Nothing here reads or writes the database, and nothing is ever logged. The text goes to the staff member's
// own browser and WhatsApp only.

/** How long a private invoice link works. */
export const INVOICE_LINK_DAYS = 60;
/** The most links that can be live at once for one invoice. */
export const MAX_ACTIVE_INVOICE_LINKS = 10;
/** The longest message text, in characters (UTF-16 code units, as `String.length` counts them). */
export const MAX_WHATSAPP_MESSAGE = 600;
/** The longest first name used in the greeting. */
export const MAX_FIRST_NAME = 40;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a link made at `now` stops working. */
export function invoiceLinkExpiry(now: Date): Date {
  if (Number.isNaN(now.getTime())) throw new RangeError("invoiceLinkExpiry needs a valid date.");
  return new Date(now.getTime() + INVOICE_LINK_DAYS * DAY_MS);
}

/**
 * The WhatsApp number (digits only, `27XXXXXXXXX`) for a stored phone number, or null when it is not a
 * plausible South African mobile: nine digits after 27 and the first of them 6, 7 or 8. Landlines (1 to 5),
 * short or long numbers, foreign numbers and anything with letters give null. Contacts store `+27XXXXXXXXX`;
 * the contact reader is used first so a number typed with spaces or a leading 0 still works.
 */
export function toWhatsAppNumber(phone: string | null): string | null {
  if (phone === null) return null;
  const stored = normalisePhone(phone);
  if (stored === null) return null;
  const match = /^\+(27[678]\d{8})$/.exec(stored);
  return match?.[1] ?? null;
}

/** `https://wa.me/<digits>?text=<message>`. Refuses a number that is not digits only. */
export function whatsappUrl(number: string, text: string): string {
  if (!/^\d{1,15}$/.test(number)) throw new Error("A WhatsApp number must be digits only.");
  return `https://wa.me/${number}?text=${encodeURIComponent(wellFormed(text))}`;
}

export type InvoiceWhatsAppInput = {
  /** The contact's name as stored; only the first word is used. */
  firstName: string;
  reference: string;
  /**
   * The amount to show, in cents: the full invoice total when nothing has been paid, and the balance still
   * owed when `partPaid` is true.
   */
  amountCents: number;
  /** The due date as YYYY-MM-DD. */
  dueOn: string;
  /** The whole private link, as one web address. It is never shortened or cut. */
  link: string;
  businessName: string;
  /** The due date has passed (the wording changes from "is due" to "was due"). */
  overdue: boolean;
  /** Something has been paid already: the wording shows the balance owed. */
  partPaid: boolean;
};

/**
 * The plain-text message for one invoice, at most 600 characters. The link always survives whole: when the text
 * is too long the business name is shortened first, then the greeting, then the reference (each ending in
 * "..."). Em dashes in names are replaced by a hyphen so none ever appear in the text.
 */
export function buildInvoiceWhatsAppMessage(input: InvoiceWhatsAppInput): string {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1) {
    throw new RangeError("The amount must be a whole number of cents above zero.");
  }
  if (!isValidDateString(input.dueOn)) throw new RangeError("The due date must be YYYY-MM-DD.");
  if (!isOneWebAddress(input.link)) throw new RangeError("The link must be one web address.");
  const amount = formatZAR(input.amountCents);
  const date = formatDateSA(fromDateString(input.dueOn));

  let name = greetingName(input.firstName);
  let business = oneLine(input.businessName);
  let reference = oneLine(input.reference);

  const render = (): string => {
    const invoice = [`your`, business, `invoice`, reference].filter((p) => p !== "").join(" ");
    const when = `${input.overdue ? "was" : "is"} due ${date}.`;
    const owed = input.partPaid
      ? `${invoice} has a balance of ${amount} and ${when}`
      : `${invoice} for ${amount} ${when}`;
    return `Hi ${name}, ${owed} View or download it here: ${input.link} Thank you.`;
  };

  let text = render();
  if (text.length > MAX_WHATSAPP_MESSAGE) {
    business = shrink(business, 12, text.length - MAX_WHATSAPP_MESSAGE);
    text = render();
  }
  if (text.length > MAX_WHATSAPP_MESSAGE) {
    name = shrink(name, 10, text.length - MAX_WHATSAPP_MESSAGE);
    text = render();
  }
  if (text.length > MAX_WHATSAPP_MESSAGE) {
    reference = shrink(reference, 24, text.length - MAX_WHATSAPP_MESSAGE);
    text = render();
  }
  if (text.length > MAX_WHATSAPP_MESSAGE) {
    throw new RangeError("The link is too long to fit in a WhatsApp message.");
  }
  return text;
}

// --- text helpers -----------------------------------------------------------------------------
// The exported ones are shared with the job report message (jobs/whatsapp.ts).

/** One http or https address with no spaces or other characters that would break it apart. */
export const isOneWebAddress = (link: string): boolean => /^https?:\/\/[\x21-\x7e]+$/i.test(link);

// Em dash, horizontal bar, two-em and three-em dash (written as escapes so no such character is in this file).
const DASHES = new RegExp("[\u2014\u2015\u2E3A\u2E3B]", "g");
const BREAKS_AND_CONTROLS = /[\s\u0000-\u001f\u007f-\u009f]+/g;

/** One tidy line: breaks and control characters become single spaces, em dashes become hyphens. */
export function oneLine(value: string): string {
  return value.replace(DASHES, "-").replace(BREAKS_AND_CONTROLS, " ").trim();
}

/** The first word of the name, at most 40 characters, or "there". */
export function greetingName(contactName: string): string {
  const first = oneLine(contactName).split(" ")[0] ?? "";
  const cut = cutTo(first, MAX_FIRST_NAME);
  return cut === "" ? "there" : cut;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The longest start of `value` that is at most `max` characters, never splitting an emoji or an accent. */
function cutTo(value: string, max: number): string {
  if (value.length <= max) return value;
  let out = "";
  for (const { segment } of segmenter.segment(value)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  return out;
}

/** Takes at least `overflow` characters off `value`, ending in "...", but never below `keep` plus the dots. */
export function shrink(value: string, keep: number, overflow: number): string {
  if (value.length <= keep + 3) return value;
  const target = Math.max(keep, value.length - overflow - 3);
  return `${cutTo(value, target).trimEnd()}...`;
}

/** Swaps a lone surrogate half for the replacement character (encodeURIComponent throws on one). */
function wellFormed(text: string): string {
  return text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "�",
  );
}
