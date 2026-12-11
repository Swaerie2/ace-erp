import type { QuoteDocument } from "@ace/core";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  BODY_FONT,
  BRAND,
  BrandFooter,
  BrandHeader,
  brandPage,
  brandText,
  DISPLAY_FONT,
  SectionHeading,
} from "./pdf-brand";
import type { PdfLogo } from "./pdf-logo";

// Hook-free, like invoice-pdf.tsx: QuotePdf returns the <Document> element as its root. The look (fonts,
// colours, header band, contact footer, section headings) comes from the shared brand parts in pdf-brand.tsx.

const s = StyleSheet.create({
  tagline: { color: BRAND.muted },
  banner: {
    marginTop: 10,
    padding: 8,
    backgroundColor: BRAND.ochreTint,
    borderRadius: 6,
    color: BRAND.charcoal,
    fontFamily: BODY_FONT,
    fontWeight: 600,
  },
  twoCol: { flexDirection: "row", marginTop: 14, gap: 16 },
  col: { flex: 1 },
  label: brandText.label,
  strong: brandText.strong,
  cards: { flexDirection: "row", marginTop: 14, gap: 10 },
  card: { flex: 1, padding: 10, backgroundColor: BRAND.cream, borderRadius: 6 },
  cardValue: {
    fontSize: 15,
    fontFamily: DISPLAY_FONT,
    fontWeight: 600,
    color: BRAND.forest,
    marginTop: 2,
  },
  scope: { padding: 8, backgroundColor: BRAND.cream, borderRadius: 6, marginBottom: 6 },
  scopeName: { fontFamily: DISPLAY_FONT, fontWeight: 600, color: BRAND.forest },
  bullet: { flexDirection: "row", marginTop: 2 },
  dot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 1.75,
    backgroundColor: BRAND.ochre,
    marginTop: 4.5,
    marginRight: 6.5,
  },
  bulletText: { flex: 1 },
  excluded: { padding: 8, backgroundColor: BRAND.stone, borderRadius: 6, marginTop: 4 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
    borderBottomWidth: 0.5,
    borderBottomColor: BRAND.hairline,
  },
  rowText: { flex: 1, paddingRight: 8 },
  rowMeta: { color: BRAND.muted, fontSize: 8 },
  rowAmount: { fontFamily: BODY_FONT, fontWeight: 600, color: BRAND.forest },
  totalRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  small: { fontSize: 8, color: BRAND.muted, marginTop: 6 },
  clause: { marginBottom: 5 },
  clauseHead: brandText.strong,
  sign: { marginTop: 14 },
  signLine: { borderBottomWidth: 0.7, borderBottomColor: BRAND.charcoal, height: 18, marginTop: 6 },
});

const BANNERS: Partial<Record<QuoteDocument["status"], string>> = {
  EXPIRED: "This quote has expired.",
  REPLACED: "This quote has been replaced by a newer version.",
  WITHDRAWN: "This quote has been withdrawn.",
  DECLINED: "This quote was declined.",
};

function Bullets({ items }: { items: string[] }) {
  return (
    <>
      {items.map((b) => (
        <View key={b} style={s.bullet} wrap={false}>
          <View style={s.dot} />
          <Text style={s.bulletText}>{b}</Text>
        </View>
      ))}
    </>
  );
}

/** `logo` is the company logo's bytes, passed apart from the document (see invoice-pdf.tsx). */
export function QuotePdf({ doc, logo }: { doc: QuoteDocument; logo?: PdfLogo | null }) {
  const banner = BANNERS[doc.status];
  const optionalRows = doc.pricing.rows.filter((r) => r.kind === "OPTIONAL");
  return (
    <Document
      title={`${doc.reference} ${doc.business.tradingName}`}
      author={doc.business.tradingName}
    >
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Proposal and quotation"
          keyLine={doc.reference}
          logo={logo}
          businessName={doc.business.tradingName}
        />
        <Text style={s.tagline}>{doc.tagline}</Text>
        {banner ? <Text style={s.banner}>{banner}</Text> : null}

        <View style={s.twoCol}>
          <View style={s.col}>
            <Text style={s.label}>QUOTE REFERENCE</Text>
            <Text style={s.strong}>{doc.reference}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>DATE AND VALIDITY</Text>
            <Text>
              {doc.issuedDate ? `${doc.issuedDate}, ` : ""}valid until {doc.validUntil}
            </Text>
          </View>
          <View style={s.col}>
            <Text style={s.label}>PREPARED FOR</Text>
            <Text style={s.strong}>{doc.preparedFor.name}</Text>
            {doc.preparedFor.siteAddress ? <Text>{doc.preparedFor.siteAddress}</Text> : null}
            {doc.preparedFor.email ? <Text>{doc.preparedFor.email}</Text> : null}
            {doc.preparedFor.phone ? <Text>{doc.preparedFor.phone}</Text> : null}
          </View>
          <View style={s.col}>
            <Text style={s.label}>PREPARED BY</Text>
            <Text style={s.strong}>{doc.business.legalName}</Text>
            <Text>t/a {doc.business.tradingName}</Text>
            {doc.business.address ? <Text>{doc.business.address}</Text> : null}
            {doc.business.registrationNumber ? (
              <Text>Reg {doc.business.registrationNumber}</Text>
            ) : null}
            {doc.business.phone ? <Text>{doc.business.phone}</Text> : null}
            {doc.business.email ? <Text>{doc.business.email}</Text> : null}
            {doc.business.website ? <Text>{doc.business.website}</Text> : null}
          </View>
        </View>

        <View style={s.cards}>
          {doc.summary.monthlyTotal ? (
            <View style={s.card}>
              <Text style={s.label}>MONTHLY TOTAL</Text>
              <Text style={s.cardValue}>{doc.summary.monthlyTotal}</Text>
              {doc.summary.frequencyLabel ? (
                <Text>Service: {doc.summary.frequencyLabel}</Text>
              ) : null}
            </View>
          ) : null}
          {doc.summary.onceOffTotal ? (
            <View style={s.card}>
              <Text style={s.label}>ONCE-OFF TOTAL</Text>
              <Text style={s.cardValue}>{doc.summary.onceOffTotal}</Text>
            </View>
          ) : null}
          {doc.summary.optionalNote ? (
            <View style={[s.card, { backgroundColor: BRAND.ochreTint }]}>
              <Text style={s.label}>OPTIONAL</Text>
              <Text style={s.strong}>{doc.summary.optionalNote}</Text>
            </View>
          ) : null}
        </View>

        <SectionHeading>Scope of service</SectionHeading>
        {doc.scope.included.map((svc) => (
          <View key={svc.name} style={s.scope} wrap={false}>
            <Text style={s.scopeName}>{svc.name}</Text>
            <Bullets items={svc.bullets} />
          </View>
        ))}
        {doc.scope.excludedNames.length > 0 || doc.scope.standardExclusions.length > 0 ? (
          <View style={s.excluded} wrap={false}>
            <Text style={s.strong}>Not included (quoted separately on request)</Text>
            <Bullets items={[...doc.scope.excludedNames, ...doc.scope.standardExclusions]} />
          </View>
        ) : null}

        <SectionHeading>Pricing</SectionHeading>
        {doc.pricing.rows.map((r) => (
          <View key={r.id} style={s.row} wrap={false}>
            <View style={s.rowText}>
              <Text>{r.description}</Text>
              <Text style={s.rowMeta}>
                {[
                  r.kind === "OPTIONAL" ? "Optional add-on" : null,
                  r.billingLabel,
                  r.frequencyLabel,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
            <Text style={s.rowAmount}>{r.amountLabel}</Text>
          </View>
        ))}
        <View style={{ marginTop: 6 }}>
          {doc.pricing.totals.monthly ? (
            <View style={s.totalRow}>
              <Text>
                Monthly total
                {doc.pricing.totals.monthlyWithOptions ? " (excluding optional add-ons)" : ""}
              </Text>
              <Text style={s.strong}>{doc.pricing.totals.monthly}</Text>
            </View>
          ) : null}
          {doc.pricing.totals.monthlyWithOptions ? (
            <View style={s.totalRow}>
              <Text>Monthly total with optional add-ons</Text>
              <Text style={s.strong}>{doc.pricing.totals.monthlyWithOptions}</Text>
            </View>
          ) : null}
          {doc.pricing.totals.onceOff ? (
            <View style={s.totalRow}>
              <Text>Once-off total</Text>
              <Text style={s.strong}>{doc.pricing.totals.onceOff}</Text>
            </View>
          ) : null}
          {doc.pricing.totals.onceOffWithOptions ? (
            <View style={s.totalRow}>
              <Text>Once-off total with optional add-ons</Text>
              <Text style={s.strong}>{doc.pricing.totals.onceOffWithOptions}</Text>
            </View>
          ) : null}
        </View>
        <Text style={s.small}>{doc.vatNote}</Text>

        {doc.termSections.map((section) => (
          <View key={section.title} wrap>
            <SectionHeading>Terms: {section.title}</SectionHeading>
            {section.clauses.map((c) => (
              <View key={c.heading} style={s.clause} wrap={false}>
                <Text style={s.clauseHead}>{c.heading}</Text>
                <Text>{c.body}</Text>
              </View>
            ))}
          </View>
        ))}

        {doc.everyVisitPoints.length > 0 ? (
          <View wrap={false}>
            <SectionHeading>Every visit on record</SectionHeading>
            <Bullets items={doc.everyVisitPoints} />
          </View>
        ) : null}

        <View style={s.sign} wrap={false}>
          <SectionHeading>Acceptance</SectionHeading>
          <Text>
            I accept this quotation (Ref {doc.reference}) and the terms above
            {optionalRows.length > 0 ? ", with the optional add-ons ticked below" : ""}, with
            service to commence on ____________________.
          </Text>
          {optionalRows.map((r) => (
            <Text key={r.id} style={{ marginTop: 4 }}>
              [ ] {r.description} ({r.amountLabel})
            </Text>
          ))}
          <View style={{ flexDirection: "row", gap: 24, marginTop: 10 }}>
            <View style={s.col}>
              <Text style={s.strong}>For the client: {doc.preparedFor.name}</Text>
              <Text style={s.label}>Full name</Text>
              <View style={s.signLine} />
              <Text style={s.label}>Signature</Text>
              <View style={s.signLine} />
              <Text style={s.label}>Date</Text>
              <View style={s.signLine} />
            </View>
            <View style={s.col}>
              <Text style={s.strong}>For {doc.business.tradingName}</Text>
              <Text style={s.label}>Full name</Text>
              <View style={s.signLine} />
              <Text style={s.label}>Signature</Text>
              <View style={s.signLine} />
              <Text style={s.label}>Date</Text>
              <View style={s.signLine} />
            </View>
          </View>
        </View>

        <BrandFooter
          parts={[
            doc.business.tradingName,
            doc.business.phone,
            doc.business.email,
            doc.business.website,
          ]}
        />
      </Page>
    </Document>
  );
}
