import type { CommissionStatementDocument } from "@ace/core";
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

// Hook-free on purpose (the staff app calls this as a plain function) and in the shared ACE style.
// Rows stay whole (wrap={false}) so a long statement flows over pages without cutting a row in half.

const s = StyleSheet.create({
  banner: {
    marginTop: 10,
    padding: 8,
    backgroundColor: BRAND.ochreTint,
    borderRadius: 6,
    fontFamily: BODY_FONT,
    fontWeight: 600,
  },
  twoCol: { flexDirection: "row", marginTop: 14, gap: 16 },
  col: { flex: 1 },
  label: brandText.label,
  strong: brandText.strong,
  headRow: {
    flexDirection: "row",
    paddingBottom: 3,
    borderBottomWidth: 0.7,
    borderBottomColor: BRAND.muted,
  },
  headText: brandText.label,
  row: {
    flexDirection: "row",
    paddingVertical: 5,
    borderBottomWidth: 0.5,
    borderBottomColor: BRAND.hairline,
  },
  dateCol: { width: 52 },
  name: { flex: 1, paddingRight: 6 },
  invoiceCol: { width: 66 },
  meta: { color: BRAND.muted, fontSize: 8 },
  money: { width: 58, textAlign: "right" },
  rateCol: { width: 34, textAlign: "right" },
  moneyStrong: {
    width: 62,
    textAlign: "right",
    fontFamily: BODY_FONT,
    fontWeight: 600,
    color: BRAND.forest,
  },
  totalBox: {
    marginTop: 14,
    padding: 10,
    backgroundColor: BRAND.cream,
    borderRadius: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  totalValue: { fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: 16, color: BRAND.forest },
  note: { marginTop: 14, padding: 8, backgroundColor: BRAND.stone, borderRadius: 6 },
  small: { fontSize: 8, color: BRAND.muted },
});

export function CommissionStatementPdf({
  doc,
  logo,
}: {
  doc: CommissionStatementDocument;
  logo?: PdfLogo | null;
}) {
  const b = doc.business;
  return (
    <Document title={`Commission ${doc.monthLabel} ${doc.earnerName}`} author={b.tradingName}>
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Commission statement"
          keyLine={doc.monthLabel}
          logo={logo}
          businessName={b.tradingName}
        />
        <View style={s.twoCol} wrap={false}>
          <View style={s.col}>
            <Text style={s.label}>FOR</Text>
            <Text style={s.strong}>{doc.earnerName}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>MONTH</Text>
            <Text>{doc.monthLabel}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>PAY DATE</Text>
            <Text>{doc.payDateLabel}</Text>
          </View>
          <View style={s.col}>
            <Text style={s.label}>FROM</Text>
            <Text style={s.strong}>{b.legalName}</Text>
            <Text>t/a {b.tradingName}</Text>
            {b.address ? <Text>{b.address}</Text> : null}
            {b.registrationNumber ? <Text>Reg {b.registrationNumber}</Text> : null}
            {b.phone ? <Text>{b.phone}</Text> : null}
            {b.email ? <Text>{b.email}</Text> : null}
          </View>
        </View>
        <Text style={{ marginTop: 8 }}>
          {doc.statusLabel}. Made {doc.generatedDate}.
        </Text>
        {doc.draftNote ? <Text style={s.banner}>{doc.draftNote}</Text> : null}
        <SectionHeading minPresenceAhead={60}>Payments counted</SectionHeading>
        {doc.rows.length === 0 ? <Text>No payments were counted this month.</Text> : null}
        {doc.rows.length > 0 ? (
          <View style={s.headRow}>
            <Text style={[s.headText, s.dateCol]}>RECEIVED</Text>
            <Text style={[s.headText, s.name]}>CUSTOMER</Text>
            <Text style={[s.headText, s.invoiceCol]}>INVOICE</Text>
            <Text style={[s.headText, s.money]}>PAID</Text>
            <Text style={[s.headText, s.money]}>COUNTED</Text>
            <Text style={[s.headText, s.rateCol]}>RATE</Text>
            <Text style={[s.headText, s.moneyStrong]}>COMMISSION</Text>
          </View>
        ) : null}
        {doc.rows.map((r) => (
          <View key={r.key} style={s.row} wrap={false}>
            <Text style={s.dateCol}>{r.date}</Text>
            <View style={s.name}>
              <Text>{r.customer}</Text>
              <Text style={s.meta}>{r.what}</Text>
            </View>
            <Text style={s.invoiceCol}>{r.invoice}</Text>
            <Text style={s.money}>{r.paid}</Text>
            <Text style={s.money}>{r.counted}</Text>
            <Text style={s.rateCol}>{r.rate}</Text>
            <Text style={s.moneyStrong}>{r.commission}</Text>
          </View>
        ))}
        <View style={s.totalBox} wrap={false}>
          <Text style={s.strong}>{doc.totalCaption}</Text>
          <Text style={s.totalValue}>{doc.totalLabel}</Text>
        </View>
        <View style={s.note} wrap={false}>
          <Text style={s.small}>{doc.basisNote}</Text>
        </View>
        <BrandFooter parts={[b.tradingName, b.phone, b.email, b.website]} />
      </Page>
    </Document>
  );
}
