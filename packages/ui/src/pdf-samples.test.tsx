import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  InvoiceDocument,
  JobReportDocument,
  JobReportPhotoGroup,
  QuoteDocument,
  StatementDocument,
} from "@ace/core";
import { renderToBuffer } from "@react-pdf/renderer";
import { describe, it } from "vitest";
import { InvoicePdf, StatementPdf } from "./invoice-pdf";
import { JobReportPdf } from "./job-report-pdf";
import type { PdfLogo } from "./pdf-logo";
import { QuotePdf } from "./quote-pdf";
import { TINY_JPEG } from "./testing/pdf";

// Writes sample PDFs for the owner to look at. Runs only when PDF_SAMPLES_DIR is set, so the normal test run
// skips it. PDF_SAMPLES_LOGO (a PNG or JPEG) and PDF_SAMPLES_PHOTO (a JPEG) make the samples realistic; they
// are read from disk and never committed. Every name, address and number here is made up.
//
//   PDF_SAMPLES_DIR=... npm run test -w @ace/ui -- pdf-samples

const dir = process.env.PDF_SAMPLES_DIR;

/** What renderToBuffer takes: a <Document> element. */
type PdfElement = Parameters<typeof renderToBuffer>[0];

const contact = {
  phone: "082 000 0000",
  email: "info@example.com",
  website: "www.example.com",
};

const business = {
  legalName: "ZZ E2E Legal (Pty) Ltd",
  tradingName: "ACE Garden Services",
  registrationNumber: "2026/000000/07",
  ...contact,
  address: "1 ZZ Test Road, Testville, 0000",
};

const bank = {
  bankName: "ZZ Test Bank",
  accountHolder: "ACE Garden Services",
  accountNumber: "0000000000",
  branchCode: "000000",
  accountType: "Business cheque",
};

const vatNote = "ACE Garden Services is not VAT registered, no VAT is charged.";

/** A made-up signature: one wavy stroke across the signature box (600 x 200). */
const signature = (waves: number) => [
  Array.from({ length: 40 }, (_, i) => [
    30 + i * 13,
    Math.round(100 + 55 * Math.sin((i / 39) * waves * Math.PI)),
  ]),
];

const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);

const group = (
  kind: JobReportPhotoGroup["kind"],
  title: string,
  before: string[],
  after: string[],
  note?: string,
): JobReportPhotoGroup => ({
  kind,
  title,
  ...(note ? { note } : {}),
  before: before.map((photoId) => ({ photoId })),
  after: after.map((photoId) => ({ photoId })),
});

const photoIds = (groups: JobReportPhotoGroup[]) =>
  groups.flatMap((g) => [...g.before, ...g.after].map((p) => p.photoId));

function report(overrides: Partial<JobReportDocument> = {}): JobReportDocument {
  const groups = overrides.groups ?? [];
  return {
    businessName: "ACE Garden Services",
    propertyLabel: "ZZ E2E Main house",
    address: "12 Made Up Street, Testville, Testburg, 0000",
    dateLabel: "15 Jun 2099",
    arrivedLabel: "08:10",
    completedLabel: "10:35",
    timeOnSite: "2 h 25 min",
    done: ["ZZ E2E Mow all lawns", "ZZ E2E Weed the front beds", "ZZ E2E Blow the paving clean"],
    notDone: [],
    note: null,
    corrections: [],
    teamSigner: { name: "ZZ E2E Sipho Field", strokes: signature(3) },
    siteSigner: { name: "ZZ E2E Thandi Owner", strokes: signature(5) },
    groups,
    unitCount: null,
    photoCount: photoIds(groups).length,
    mediaRemoved: false,
    contact,
    ...overrides,
  };
}

const shortGroups = [group("house", "Photos", ids("b", 2), ids("a", 2))];
const longGroups = [group("house", "Photos", ids("b", 18), ids("a", 18))];
const complexGroups = [
  group("common", "Common area", ids("cb", 2), ids("ca", 2)),
  group("unit", "Unit 1", ["u1b"], ["u1a"]),
  group("unit", "Unit 2", ["u2b"], [], "ZZ E2E tenant asked us not to enter today"),
  group("unit", "Unit 10", ["u10b"], ["u10a"]),
];

const jobReports: Record<string, { doc: JobReportDocument; photoIds: string[] }> = {
  "job-report-short": {
    doc: report({
      groups: shortGroups,
      notDone: [{ description: "ZZ E2E Trim the hedge", reason: "ZZ E2E ladder needed" }],
      note: "ZZ E2E Gate left closed and locked.",
    }),
    photoIds: photoIds(shortGroups),
  },
  "job-report-long": {
    doc: report({
      groups: longGroups,
      arrivedLabel: "07:30",
      completedLabel: "13:05",
      timeOnSite: "5 h 35 min",
      done: [
        "ZZ E2E Mow the front lawn",
        "ZZ E2E Mow the back lawn",
        "ZZ E2E Edge all lawns",
        "ZZ E2E Weed the front beds",
        "ZZ E2E Weed the back beds",
        "ZZ E2E Prune the roses",
        "ZZ E2E Trim the hedge along the driveway",
        "ZZ E2E Clear the gutters",
        "ZZ E2E Rake the leaves under the oak",
        "ZZ E2E Water the pot plants",
        "ZZ E2E Fertilise the lawn",
        "ZZ E2E Clean the pool surrounds",
        "ZZ E2E Remove the garden refuse",
        "ZZ E2E Blow the paving clean",
      ],
      note: "ZZ E2E The irrigation timer on the back wall seems to be off. Please check it.",
      corrections: [
        { text: "ZZ E2E The hedge was trimmed on the street side only.", dateLabel: "16 Jun 2099" },
        { text: "ZZ E2E Refuse was taken away the next morning.", dateLabel: "17 Jun 2099" },
      ],
    }),
    photoIds: photoIds(longGroups),
  },
  "job-report-complex": {
    doc: report({
      propertyLabel: "ZZ E2E Garden Court",
      address: "40 Made Up Avenue, Testville, Testburg, 0000",
      groups: complexGroups,
      unitCount: 12,
      siteSigner: { reason: "Nobody on site" },
    }),
    photoIds: photoIds(complexGroups),
  },
  "job-report-removed": {
    doc: report({
      mediaRemoved: true,
      groups: [],
      teamSigner: { name: "ZZ E2E Sipho Field", strokes: null },
      siteSigner: { name: "ZZ E2E Thandi Owner", strokes: null },
    }),
    photoIds: [],
  },
};

const quote: QuoteDocument = {
  reference: "QUO-2099-0104",
  status: "ISSUED",
  issuedDate: "20 Nov 2099",
  validUntil: "20 Dec 2099",
  tagline: "Gardens looked after, week in, week out.",
  business,
  preparedFor: {
    name: "ZZ E2E Client",
    email: "zz-e2e.client@example.com",
    phone: "082 000 0000",
    siteLabel: "ZZ E2E Main house",
    siteAddress: "12 Made Up Street, Testville, 0000",
  },
  summary: {
    monthlyTotal: "R1,850.00",
    frequencyLabel: "See pricing",
    onceOffTotal: "R2,400.00",
    optionalNote: "Optional add-ons available",
  },
  scope: {
    included: [
      {
        name: "Lawn care",
        bullets: ["Cutting of all lawns", "Edging along beds and paving", "Clippings removed"],
      },
      { name: "Beds", bullets: ["Weeding of all beds", "Light pruning of shrubs"] },
      { name: "Garden clean-up", bullets: ["Removal of all garden refuse"] },
    ],
    excludedNames: ["Irrigation repairs"],
    standardExclusions: ["Tree felling and work above 2 metres.", "Pest control."],
  },
  pricing: {
    rows: [
      {
        id: "l1",
        kind: "PRICED",
        description: "Weekly garden maintenance",
        billingLabel: "Monthly",
        frequencyLabel: "Weekly",
        amountLabel: "R1,150.00",
      },
      {
        id: "l2",
        kind: "PRICED",
        description: "Fortnightly bed care",
        billingLabel: "Monthly",
        frequencyLabel: "Every two weeks",
        amountLabel: "R700.00",
      },
      {
        id: "l3",
        kind: "PRICED",
        description: "First clean-up of the overgrown back garden",
        billingLabel: "Once-off",
        frequencyLabel: "",
        amountLabel: "R2,400.00",
      },
      {
        id: "l4",
        kind: "INCLUDED",
        description: "Refuse removal",
        billingLabel: "",
        frequencyLabel: "",
        amountLabel: "Included",
      },
      {
        id: "l5",
        kind: "OPTIONAL",
        description: "Monthly lawn fertilising",
        billingLabel: "Monthly",
        frequencyLabel: "Monthly",
        amountLabel: "+R250.00",
      },
    ],
    totals: {
      monthly: "R1,850.00",
      onceOff: "R2,400.00",
      monthlyWithOptions: "R2,100.00",
      onceOffWithOptions: null,
    },
    acceptedMonthly: null,
    acceptedOnceOff: null,
  },
  termSections: [
    {
      title: "General",
      clauses: [
        {
          heading: "Payment",
          body: "ZZ E2E Monthly services are invoiced at the start of each month and are due within 7 days.",
        },
        {
          heading: "Access",
          body: "ZZ E2E Please give the team access to the garden on the agreed day.",
        },
      ],
    },
    {
      title: "Cancellation",
      clauses: [
        {
          heading: "Notice",
          body: "ZZ E2E Either side may end the monthly service with one calendar month's notice.",
        },
      ],
    },
  ],
  everyVisitPoints: [
    "ZZ E2E The team arrives in uniform and signs in on arrival.",
    "ZZ E2E Photos are taken before and after every visit.",
  ],
  vatNote,
};

const invoice: InvoiceDocument = {
  reference: "INV-2099-0007",
  status: "UNPAID",
  statusLabel: "Unpaid",
  banner: null,
  title: "Monthly invoice",
  issuedDate: "20 Nov 2099",
  dueDate: "30 Nov 2099",
  serviceMonthLabel: "December 2099",
  billTo: { name: "ZZ E2E Agency", address: "1 Test Road, Testville, 0000" },
  forCustomerName: "ZZ E2E Garden Court",
  business,
  logoVersion: null,
  rows: [
    {
      id: "r1",
      description: "Main: Weekly garden maintenance, including lawns, edges and beds",
      kindLabel: "Service",
      amountLabel: "R1,150.00",
    },
    {
      id: "r2",
      description: "Main: Fortnightly bed care",
      kindLabel: "Service",
      amountLabel: "R700.00",
    },
    {
      id: "r3",
      description: "Extra: Removal of a fallen branch",
      kindLabel: "Once-off",
      amountLabel: "R350.00",
    },
  ],
  totalLabel: "R2,200.00",
  paidLabel: null,
  balanceLabel: "R2,200.00",
  bank,
  bankReady: true,
  showPayment: true,
  paymentReference: "C-0123",
  vatNote,
};

const COMPLEXES = ["ZZ E2E Garden Court", "ZZ E2E Oak Mews"] as const;
const MONTHS = ["Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];
const rand = (amount: number) => `R${amount.toLocaleString("en-US")}.00`;

/**
 * 20 invoices of R1,800 (two a month, one per complex, on the 1st and the 15th), each followed by a payment of
 * R1,640 nine days later, so the dates run in order and the balance ends at the R3,200 still owed.
 */
const statementRows = Array.from({ length: 20 }, (_, k) => {
  const month = MONTHS[Math.floor(k / 2)];
  const day = k % 2 === 0 ? 1 : 15;
  const reference = `INV-2099-${String(k + 1).padStart(4, "0")}`;
  return [
    {
      key: `inv-${k}`,
      date: `${day} ${month} 2099`,
      description: `Invoice ${reference}`,
      forName: COMPLEXES[k % 2] ?? null,
      debit: rand(1800),
      credit: "",
      balance: rand(160 * k + 1800),
    },
    {
      key: `pay-${k}`,
      date: `${day + 9} ${month} 2099`,
      description: "Payment received, ref ZZ EFT",
      forName: null,
      debit: "",
      credit: rand(1640),
      balance: rand(160 * (k + 1)),
    },
  ];
}).flat();

const statement: StatementDocument = {
  periodLabel: "1 Jan 2099 to 30 Nov 2099",
  generatedDate: "27 Nov 2099",
  customer: { name: "ZZ E2E Agency", number: "C-0123", address: "1 Test Road, Testville, 0000" },
  business,
  logoVersion: null,
  bank,
  bankReady: true,
  paymentReference: "C-0123",
  summary: {
    opening: "R0.00",
    invoiced: "R36,000.00",
    paid: "R32,800.00",
    closing: "R3,200.00",
    closingNote: "Amount due",
    credit: null,
  },
  rows: statementRows,
  outstanding: [
    {
      id: "o1",
      reference: "INV-2099-0019",
      forName: COMPLEXES[0],
      dueDate: "8 Nov 2099",
      balance: "R1,600.00",
      overdue: true,
    },
    {
      id: "o2",
      reference: "INV-2099-0020",
      forName: COMPLEXES[1],
      dueDate: "30 Nov 2099",
      balance: "R1,600.00",
      overdue: false,
    },
  ],
  byComplex: COMPLEXES.map((name, i) => ({
    customerId: `c${i}`,
    name,
    invoiced: "R18,000.00",
    outstanding: "R1,600.00",
  })),
  vatNote,
};

describe.runIf(dir)("PDF samples (writes files; set PDF_SAMPLES_DIR)", () => {
  it("writes the samples", async () => {
    mkdirSync(dir!, { recursive: true });
    const logoPath = process.env.PDF_SAMPLES_LOGO;
    const logo: PdfLogo | null = logoPath
      ? {
          data: Uint8Array.from(readFileSync(logoPath)),
          format: logoPath.toLowerCase().endsWith(".png") ? ("png" as const) : ("jpg" as const),
        }
      : null;
    const photoPath = process.env.PDF_SAMPLES_PHOTO;
    const photo = photoPath ? Uint8Array.from(readFileSync(photoPath)) : TINY_JPEG;

    const cases: [string, (l: PdfLogo | null) => PdfElement][] = [
      ...Object.entries(jobReports).map(
        ([name, sample]): [string, (l: PdfLogo | null) => PdfElement] => [
          name,
          (l) =>
            JobReportPdf({
              doc: sample.doc,
              logo: l,
              photos: new Map(sample.photoIds.map((id) => [id, photo])),
              omitted: 0,
            }),
        ],
      ),
      ["quote", (l) => QuotePdf({ doc: quote, logo: l })],
      ["invoice", (l) => InvoicePdf({ doc: invoice, logo: l })],
      ["statement", (l) => StatementPdf({ doc: statement, logo: l })],
    ];

    for (const [name, make] of cases) {
      for (const l of logo ? [logo, null] : [null]) {
        const buffer = await renderToBuffer(make(l));
        writeFileSync(join(dir!, `${name}${l ? "" : "-no-logo"}.pdf`), buffer);
      }
    }
  }, 120_000);
});
