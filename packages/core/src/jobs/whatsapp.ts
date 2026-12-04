// The message text behind "Send on WhatsApp" for a job report. Pure; nothing is read, written or logged.
// The number and the wa.me address come from the invoice helpers.

import {
  MAX_WHATSAPP_MESSAGE,
  greetingName,
  isOneWebAddress,
  oneLine,
  shrink,
} from "../invoices/whatsapp";

export type ReportWhatsAppInput = {
  /** The contact's name as stored; only the first word is used. */
  firstName: string;
  businessName: string;
  propertyLabel: string;
  /** The visit date as it should read, e.g. "4 Dec 2026". */
  dateLabel: string;
  /** The whole private link, as one web address. It is never shortened or cut. */
  link: string;
};

/**
 * The plain-text message for one job report, at most 600 characters. The link always survives whole: when the
 * text is too long the business name is shortened first, then the greeting, then the property (each ending in
 * "..."). Em dashes in names are replaced by a hyphen so none ever appear in the text.
 */
export function buildReportWhatsAppMessage(input: ReportWhatsAppInput): string {
  if (!isOneWebAddress(input.link)) throw new RangeError("The link must be one web address.");
  const date = oneLine(input.dateLabel);
  let name = greetingName(input.firstName);
  let business = oneLine(input.businessName);
  let property = oneLine(input.propertyLabel);

  const render = (): string => {
    const report = ["your", business, "job report for", property, "on", date]
      .filter((part) => part !== "")
      .join(" ");
    return `Hi ${name}, ${report} is ready: ${input.link} Thank you.`;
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
    property = shrink(property, 24, text.length - MAX_WHATSAPP_MESSAGE);
    text = render();
  }
  if (text.length > MAX_WHATSAPP_MESSAGE) {
    throw new RangeError("The link is too long to fit in a WhatsApp message.");
  }
  return text;
}
