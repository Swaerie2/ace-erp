import type { PayslipDocument, SheetDocument, WagesBusiness } from "@ace/core";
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

// Hook-free on purpose (the staff app calls these as plain functions) and in the shared ACE style.
// Rows stay whole (wrap={false}) so a long sheet flows over pages without cutting a row in half.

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
  name: { flex: 1, paddingRight: 6 },
  meta: { color: BRAND.muted, fontSize: 8 },
  daysCol: { width: 74 },
  money: { width: 62, textAlign: "right" },
  moneyStrong: {
    width: 66,
    textAlign: "right",
    fontFamily: BODY_FONT,
    fontWeight: 600,
    color: BRAND.forest,
  },
  totalRow: {
    flexDirection: "row",
    paddingTop: 6,
    marginTop: 2,
    borderTopWidth: 0.7,
    borderTopColor: BRAND.muted,
  },
  small: { fontSize: 8, color: BRAND.muted, marginTop: 6 },
  lineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
    borderBottomWidth: 0.5,
    borderBottomColor: BRAND.hairline,
  },
  lineText: { flex: 1, paddingRight: 8 },
  amount: { width: 90, textAlign: "right" },
  sumRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  netBox: {
    marginTop: 14,
    padding: 10,
    backgroundColor: BRAND.cream,
    borderRadius: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  netValue: { fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: 16, color: BRAND.forest },
  note: { marginTop: 14, padding: 8, backgroundColor: BRAND.stone, borderRadius: 6 },
});

function footerParts(business: WagesBusiness) {
  return [business.tradingName, business.phone, business.email, business.website];
}

function Employer({ business }: { business: WagesBusiness }) {
  return (
    <View style={s.col}>
      <Text style={s.label}>EMPLOYER</Text>
      <Text style={s.strong}>{business.legalName}</Text>
      <Text>t/a {business.tradingName}</Text>
      {business.address ? <Text>{business.address}</Text> : null}
      {business.registrationNumber ? <Text>Reg {business.registrationNumber}</Text> : null}
      {business.phone ? <Text>{business.phone}</Text> : null}
      {business.email ? <Text>{business.email}</Text> : null}
    </View>
  );
}

export function SheetPdf({ doc, logo }: { doc: SheetDocument; logo?: PdfLogo | null }) {
  return (
    <Document title={`Pay sheet ${doc.periodLabel}`} author={doc.business.tradingName}>
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Pay sheet"
          keyLine={doc.periodLabel}
          logo={logo}
          businessName={doc.business.tradingName}
        />
        <Text>
          {doc.statusLabel}. Pay date {doc.payDateLabel}. Made {doc.generatedDate}.
        </Text>
        {doc.draftNote ? <Text style={s.banner}>{doc.draftNote}</Text> : null}
        <SectionHeading minPresenceAhead={60}>Workers</SectionHeading>
        {doc.rows.length === 0 ? <Text>Nobody is on this sheet.</Text> : null}
        {doc.rows.length > 0 ? (
          <View style={s.headRow}>
            <Text style={[s.headText, s.name]}>WORKER</Text>
            <Text style={[s.headText, s.daysCol]}>DAYS</Text>
            <Text style={[s.headText, s.money]}>GROSS</Text>
            <Text style={[s.headText, s.money]}>UIF</Text>
            <Text style={[s.headText, s.money]}>DEDUCTIONS</Text>
            <Text style={[s.headText, s.moneyStrong]}>NET PAY</Text>
          </View>
        ) : null}
        {doc.rows.map((r) => (
          <View key={r.key} style={s.row} wrap={false}>
            <View style={s.name}>
              <Text>{r.name}</Text>
              <Text style={s.meta}>{r.jobTitle}</Text>
            </View>
            <Text style={s.daysCol}>{r.days}</Text>
            <Text style={s.money}>{r.gross}</Text>
            <Text style={s.money}>{r.uifEmployee}</Text>
            <Text style={s.money}>{r.deductions}</Text>
            <Text style={s.moneyStrong}>{r.net}</Text>
          </View>
        ))}
        <View style={s.totalRow} wrap={false}>
          <Text style={[s.strong, s.name]}>
            Total ({doc.totals.workers} {doc.totals.workers === "1" ? "worker" : "workers"})
          </Text>
          <Text style={s.daysCol} />
          <Text style={[s.strong, s.money]}>{doc.totals.gross}</Text>
          <Text style={[s.strong, s.money]}>{doc.totals.uifEmployee}</Text>
          <Text style={[s.strong, s.money]}>{doc.totals.deductions}</Text>
          <Text style={s.moneyStrong}>{doc.totals.net}</Text>
        </View>
        <View style={s.note} wrap={false}>
          <Text style={s.strong}>Employer UIF (added by ACE, not taken from the workers)</Text>
          <Text>{doc.totals.uifEmployer}</Text>
          <Text style={s.small}>{doc.uifRateNote}</Text>
          {doc.uifReference ? <Text style={s.small}>UIF reference: {doc.uifReference}</Text> : null}
        </View>
        <BrandFooter parts={footerParts(doc.business)} />
      </Page>
    </Document>
  );
}

function Lines({ rows }: { rows: PayslipDocument["earnings"] }) {
  return (
    <>
      {rows.map((r) => (
        <View key={r.key} style={s.lineRow} wrap={false}>
          <View style={s.lineText}>
            <Text>{r.description}</Text>
            <Text style={s.meta}>{r.detail}</Text>
          </View>
          <Text style={s.amount}>{r.amount}</Text>
        </View>
      ))}
    </>
  );
}

export function PayslipPdf({ doc, logo }: { doc: PayslipDocument; logo?: PdfLogo | null }) {
  return (
    <Document
      title={`Payslip ${doc.workerName} ${doc.periodLabel}`}
      author={doc.business.tradingName}
    >
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Payslip"
          keyLine={doc.periodLabel}
          logo={logo}
          businessName={doc.business.tradingName}
        />
        <View style={s.twoCol} wrap={false}>
          <View style={s.col}>
            <Text style={s.label}>EMPLOYEE</Text>
            <Text style={s.strong}>{doc.workerName}</Text>
            <Text>{doc.jobTitle}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>PAY PERIOD</Text>
            <Text>{doc.periodLabel}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>PAID ON</Text>
            <Text>{doc.paidOnLabel}</Text>
          </View>
          <Employer business={doc.business} />
        </View>
        <SectionHeading minPresenceAhead={60}>Earnings</SectionHeading>
        <Lines rows={doc.earnings} />
        <View style={s.sumRow} wrap={false}>
          <Text style={s.strong}>Gross pay</Text>
          <Text style={[s.strong, s.amount]}>{doc.grossLabel}</Text>
        </View>
        <SectionHeading minPresenceAhead={60}>Deductions</SectionHeading>
        <Lines rows={doc.deductions} />
        <View style={s.sumRow} wrap={false}>
          <Text style={s.strong}>Total deductions</Text>
          <Text style={[s.strong, s.amount]}>{doc.totalDeductionsLabel}</Text>
        </View>
        <View style={s.netBox} wrap={false}>
          <Text style={s.strong}>Net pay</Text>
          <Text style={s.netValue}>{doc.netLabel}</Text>
        </View>
        <View style={s.note} wrap={false}>
          <Text style={s.strong}>Employer UIF contribution</Text>
          <Text>{doc.employerUif.amount}</Text>
          <Text style={s.small}>{doc.employerUif.rateNote}</Text>
          {doc.uifReference ? <Text style={s.small}>UIF reference: {doc.uifReference}</Text> : null}
        </View>
        <BrandFooter parts={footerParts(doc.business)} />
      </Page>
    </Document>
  );
}
