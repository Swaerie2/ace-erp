import { describe, expect, it } from "vitest";
import { formatZAR } from "../money";
import { formatDateSA, fromDateString } from "../quotes/reference";
import {
  INVOICE_LINK_DAYS,
  MAX_ACTIVE_INVOICE_LINKS,
  MAX_WHATSAPP_MESSAGE,
  buildInvoiceWhatsAppMessage,
  invoiceLinkExpiry,
  toWhatsAppNumber,
  whatsappUrl,
} from "./whatsapp";

const LINK = "https://portal.example.com/i/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
const base = {
  firstName: "Thandi",
  reference: "INV-2026-0042",
  amountCents: 115000,
  dueOn: "2026-12-14",
  link: LINK,
  businessName: "ACE Garden Services",
  overdue: false,
  partPaid: false,
};
const EM_DASH = String.fromCharCode(0x2014);
// Built from code points so no editor or formatter can normalise them away.
const U_UMLAUT = String.fromCharCode(0xfc);
const E_COMBINING_ACUTE = String.fromCharCode(0x65, 0x301); // "e" then a separate combining accent

describe("toWhatsAppNumber", () => {
  it("turns the stored +27 mobile format into digits only", () => {
    expect(toWhatsAppNumber("+27821234567")).toBe("27821234567");
    expect(toWhatsAppNumber("+27721234567")).toBe("27721234567");
    expect(toWhatsAppNumber("+27611234567")).toBe("27611234567");
  });
  it("accepts spaces and local forms by reading them the way contacts do", () => {
    expect(toWhatsAppNumber("+27 82 123 4567")).toBe("27821234567");
    expect(toWhatsAppNumber("082 123 4567")).toBe("27821234567");
    expect(toWhatsAppNumber("  +27821234567  ")).toBe("27821234567");
  });
  it("refuses a landline", () => {
    expect(toWhatsAppNumber("+27111234567")).toBeNull();
    expect(toWhatsAppNumber("+27211234567")).toBeNull();
  });
  it("refuses first digits other than 6, 7 and 8", () => {
    for (const d of ["0", "1", "2", "3", "4", "5", "9"]) {
      expect(toWhatsAppNumber(`+27${d}21234567`)).toBeNull();
    }
  });
  it("refuses the wrong length", () => {
    expect(toWhatsAppNumber("+2782123456")).toBeNull();
    expect(toWhatsAppNumber("+278212345678")).toBeNull();
    expect(toWhatsAppNumber("+27")).toBeNull();
  });
  it("refuses missing, empty and not-a-number input", () => {
    expect(toWhatsAppNumber(null)).toBeNull();
    expect(toWhatsAppNumber("")).toBeNull();
    expect(toWhatsAppNumber("   ")).toBeNull();
    expect(toWhatsAppNumber("call me")).toBeNull();
    expect(toWhatsAppNumber("+27821234567abc")).toBeNull();
  });
  it("refuses a foreign number", () => {
    expect(toWhatsAppNumber("+447911123456")).toBeNull();
    expect(toWhatsAppNumber("+12025550123")).toBeNull();
  });
  it("returns digits only", () => {
    expect(toWhatsAppNumber("+27 (0)82 123 4567")).toMatch(/^\d+$/);
  });
});

describe("buildInvoiceWhatsAppMessage wording", () => {
  it("builds the due wording", () => {
    expect(buildInvoiceWhatsAppMessage(base)).toBe(
      `Hi Thandi, your ACE Garden Services invoice INV-2026-0042 for R1,150.00 is due 14 Dec 2026. View or download it here: ${LINK} Thank you.`,
    );
  });
  it("uses formatZAR and formatDateSA", () => {
    const text = buildInvoiceWhatsAppMessage(base);
    expect(text).toContain(formatZAR(115000));
    expect(text).toContain(formatDateSA(fromDateString("2026-12-14")));
  });
  it("says was due when overdue", () => {
    const text = buildInvoiceWhatsAppMessage({ ...base, overdue: true });
    expect(text).toBe(
      `Hi Thandi, your ACE Garden Services invoice INV-2026-0042 for R1,150.00 was due 14 Dec 2026. View or download it here: ${LINK} Thank you.`,
    );
    expect(text).not.toContain(" is due ");
  });
  it("shows the balance owed when part paid", () => {
    const text = buildInvoiceWhatsAppMessage({ ...base, partPaid: true, amountCents: 40050 });
    expect(text).toBe(
      `Hi Thandi, your ACE Garden Services invoice INV-2026-0042 has a balance of R400.50 and is due 14 Dec 2026. View or download it here: ${LINK} Thank you.`,
    );
  });
  it("shows the balance and was due when part paid and overdue", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      overdue: true,
      partPaid: true,
      amountCents: 40050,
    });
    expect(text).toBe(
      `Hi Thandi, your ACE Garden Services invoice INV-2026-0042 has a balance of R400.50 and was due 14 Dec 2026. View or download it here: ${LINK} Thank you.`,
    );
  });
  it("formats small and large amounts", () => {
    expect(buildInvoiceWhatsAppMessage({ ...base, amountCents: 50 })).toContain("for R0.50 is due");
    expect(buildInvoiceWhatsAppMessage({ ...base, amountCents: 1234567 })).toContain(
      "for R12,345.67 is due",
    );
    expect(buildInvoiceWhatsAppMessage({ ...base, amountCents: 100 })).toContain(
      "for R1.00 is due",
    );
  });
  it("refuses an amount that is not a positive whole number of cents", () => {
    for (const amountCents of [0, -100, 1.5, Number.NaN]) {
      expect(() => buildInvoiceWhatsAppMessage({ ...base, amountCents })).toThrow();
    }
  });
  it("refuses a date that is not a real date", () => {
    expect(() => buildInvoiceWhatsAppMessage({ ...base, dueOn: "2026-02-30" })).toThrow();
    expect(() => buildInvoiceWhatsAppMessage({ ...base, dueOn: "14 Dec 2026" })).toThrow();
  });
  it("refuses a link that is not one clean web address", () => {
    for (const link of [
      "",
      "portal.example.com/i/x",
      "https://a.example.com/i/x y",
      "javascript:alert(1)",
    ]) {
      expect(() => buildInvoiceWhatsAppMessage({ ...base, link })).toThrow();
    }
  });
  it("never contains an em dash, even when the inputs do", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      firstName: `Sam${EM_DASH}Lee`,
      businessName: `ACE ${EM_DASH} Garden Services`,
      reference: `INV${EM_DASH}2026${EM_DASH}0042`,
    });
    expect(text).not.toContain(EM_DASH);
    expect(text).toContain("ACE - Garden Services");
    for (const overdue of [false, true]) {
      for (const partPaid of [false, true]) {
        expect(buildInvoiceWhatsAppMessage({ ...base, overdue, partPaid })).not.toContain(EM_DASH);
      }
    }
  });
  it("is one tidy line: whitespace and line breaks inside the names are flattened", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      businessName: "ACE\n  Garden\tServices\r\n",
      reference: "INV-2026-\n0042",
    });
    expect(text).toContain("your ACE Garden Services invoice INV-2026- 0042 for");
    expect(text).not.toMatch(/[\n\r\t]/);
  });
});

describe("buildInvoiceWhatsAppMessage first name", () => {
  const hi = (firstName: string) =>
    buildInvoiceWhatsAppMessage({ ...base, firstName }).split(",")[0];

  it("takes the first word of the contact name", () => {
    expect(hi("Thandi Nkosi")).toBe("Hi Thandi");
    expect(hi("  Thandi   Nkosi  ")).toBe("Hi Thandi");
    expect(hi("Thandi\tNkosi")).toBe("Hi Thandi");
    expect(hi("Thandi\nNkosi")).toBe("Hi Thandi");
  });
  it("falls back to there", () => {
    expect(hi("")).toBe("Hi there");
    expect(hi("   ")).toBe("Hi there");
    expect(hi("\n\t")).toBe("Hi there");
    expect(hi("\u0000\u0007")).toBe("Hi there");
  });
  it("keeps apostrophes and hyphens", () => {
    expect(hi("D'Arcy Smith")).toBe("Hi D'Arcy");
    expect(hi("O’Brien")).toBe("Hi O’Brien");
    expect(hi("Anne-Marie Joubert")).toBe("Hi Anne-Marie");
  });
  it("keeps accents and non-Latin names", () => {
    expect(hi(`Zoë M${U_UMLAUT}ller`)).toBe("Hi Zoë");
    expect(hi("Renée")).toBe("Hi Renée");
    expect(hi("Sipho Dlamini")).toBe("Hi Sipho");
    expect(hi("李明 Wang")).toBe("Hi 李明");
  });
  it("handles emoji without breaking them", () => {
    expect(hi("\u{1F600} Bob")).toBe("Hi \u{1F600}");
    expect(hi("Bob\u{1F600} Smith")).toBe("Hi Bob\u{1F600}");
  });
  it("cuts a very long first word at 40 characters", () => {
    const name = hi("A".repeat(100));
    expect(name).toBe(`Hi ${"A".repeat(40)}`);
  });
  it("never cuts an emoji in half at the 40 character limit", () => {
    const text = buildInvoiceWhatsAppMessage({ ...base, firstName: "\u{1F600}".repeat(60) });
    const greeting = text.split(",")[0] ?? "";
    const name = greeting.slice("Hi ".length);
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name).toMatch(/^(\u{1F600})+$/u);
    expect(encodeURIComponent(text)).toBeTruthy(); // throws on a lone surrogate
  });
  it("never cuts a name with a combining accent at the limit", () => {
    // 39 letters then e + combining acute (two code units, one visible letter): the accent must stay with its letter or go with it.
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      firstName: `${"B".repeat(39)}${E_COMBINING_ACUTE}`,
    });
    const name = (text.split(",")[0] ?? "").slice("Hi ".length);
    expect(name).toBe("B".repeat(39));
  });
});

describe("buildInvoiceWhatsAppMessage length cap", () => {
  it("stays well under 600 characters for normal input", () => {
    expect(buildInvoiceWhatsAppMessage(base).length).toBeLessThan(MAX_WHATSAPP_MESSAGE);
    expect(MAX_WHATSAPP_MESSAGE).toBe(600);
  });
  it("keeps the whole link and the closing words with a 500 character business name", () => {
    const text = buildInvoiceWhatsAppMessage({ ...base, businessName: "Z".repeat(500) });
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text).toContain(`: ${LINK} Thank you.`);
    expect(text.endsWith(" Thank you.")).toBe(true);
    expect(text).toContain("INV-2026-0042");
    expect(text).toContain("R1,150.00");
    expect(text).toContain("...");
  });
  it("keeps the link when the first name and the business name are both huge", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      firstName: "Q".repeat(500),
      businessName: "Z ".repeat(300),
    });
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text).toContain(` ${LINK} Thank you.`);
  });
  it("keeps the link with a long reference too", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      reference: "R".repeat(700),
      businessName: "Z".repeat(500),
    });
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text).toContain(` ${LINK} Thank you.`);
  });
  it("does not cut the business name through an emoji", () => {
    const text = buildInvoiceWhatsAppMessage({ ...base, businessName: "\u{1F333}".repeat(400) });
    expect(text.length).toBeLessThanOrEqual(600);
    expect(encodeURIComponent(text)).toBeTruthy();
    expect(text).toContain(` ${LINK} Thank you.`);
  });
  it("shortens only what it must", () => {
    // Exactly at the cap: nothing is cut.
    const probe = buildInvoiceWhatsAppMessage({ ...base, businessName: "B" });
    const room = 600 - probe.length;
    const fits = buildInvoiceWhatsAppMessage({ ...base, businessName: "B".repeat(1 + room) });
    expect(fits.length).toBe(600);
    expect(fits).not.toContain("...");
    const over = buildInvoiceWhatsAppMessage({ ...base, businessName: "B".repeat(2 + room) });
    expect(over.length).toBeLessThanOrEqual(600);
    expect(over).toContain("...");
  });
  it("refuses a link so long that the message cannot fit", () => {
    expect(() =>
      buildInvoiceWhatsAppMessage({ ...base, link: `https://example.com/${"a".repeat(700)}` }),
    ).toThrow();
  });
  it("never has an em dash in the capped text either", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      businessName: `${EM_DASH}`.repeat(500),
    });
    expect(text).not.toContain(EM_DASH);
    expect(text.length).toBeLessThanOrEqual(600);
  });
});

describe("whatsappUrl", () => {
  const roundTrip = (text: string) => {
    const url = whatsappUrl("27821234567", text);
    const prefix = "https://wa.me/27821234567?text=";
    expect(url.startsWith(prefix)).toBe(true);
    return decodeURIComponent(url.slice(prefix.length));
  };

  it("is wa.me, the number, then the encoded text", () => {
    expect(whatsappUrl("27821234567", "Hi there")).toBe(
      "https://wa.me/27821234567?text=Hi%20there",
    );
  });
  it("round trips ampersands, hashes, percent signs and question marks", () => {
    const text = "Smith & Sons #1 100% done? yes=1";
    expect(roundTrip(text)).toBe(text);
    const url = whatsappUrl("27821234567", text);
    const query = url.slice(url.indexOf("?text=") + "?text=".length);
    expect(query).not.toMatch(/[&#?= ]/);
    expect(query).toContain("%26");
    expect(query).toContain("%23");
    expect(query).toContain("%25");
  });
  it("round trips line breaks", () => {
    const text = "line one\nline two\r\nline three";
    expect(roundTrip(text)).toBe(text);
    expect(whatsappUrl("27821234567", text)).not.toMatch(/[\n\r]/);
  });
  it("round trips accents, other scripts and emoji", () => {
    for (const text of ["Zoë éè ü", "李明", "\u{1F600} \u{1F333}", "O’Brien D'Arcy"]) {
      expect(roundTrip(text)).toBe(text);
    }
    expect(whatsappUrl("27821234567", "ë")).toBe("https://wa.me/27821234567?text=%C3%AB");
  });
  it("round trips a whole built message with a link", () => {
    const text = buildInvoiceWhatsAppMessage({
      ...base,
      firstName: "Zoë",
      businessName: "Smith & Sons #1 100%",
    });
    expect(roundTrip(text)).toBe(text);
  });
  it("does not throw on a broken surrogate", () => {
    expect(() => whatsappUrl("27821234567", "bad \ud800 text")).not.toThrow();
  });
  it("refuses a number that is not digits only", () => {
    for (const bad of [
      "",
      "+27821234567",
      "27 82 123 4567",
      "27821234567/",
      "27821234567?x=1",
      "2782abc",
      "27821234567\n",
      "٢٧",
    ]) {
      expect(() => whatsappUrl(bad, "hi")).toThrow();
    }
  });
});

describe("private link maths", () => {
  it("has the agreed limits", () => {
    expect(INVOICE_LINK_DAYS).toBe(60);
    expect(MAX_ACTIVE_INVOICE_LINKS).toBe(10);
  });
  it("expires sixty days after now", () => {
    const now = new Date("2026-11-28T08:30:00.000Z");
    const expires = invoiceLinkExpiry(now);
    expect(expires.toISOString()).toBe("2027-01-27T08:30:00.000Z");
    expect(expires.getTime() - now.getTime()).toBe(60 * 24 * 60 * 60 * 1000);
  });
  it("does not change the date it was given", () => {
    const now = new Date("2026-11-28T08:30:00.000Z");
    invoiceLinkExpiry(now);
    expect(now.toISOString()).toBe("2026-11-28T08:30:00.000Z");
  });
  it("refuses an invalid date", () => {
    expect(() => invoiceLinkExpiry(new Date("nope"))).toThrow();
  });
});
