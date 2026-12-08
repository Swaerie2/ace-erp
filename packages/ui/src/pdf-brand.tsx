import { Font, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import {
  INTER_REGULAR,
  INTER_SEMIBOLD,
  POPPINS_BOLD,
  POPPINS_SEMIBOLD,
} from "./generated/pdf-fonts";
import { LogoTile, type PdfLogo } from "./pdf-logo";

// The shared look of every client PDF (job report, quote, invoice, statement): the website's colours and
// fonts, a full green header band on page 1, a slim green strip on later pages, and a contact footer.
// Hook-free, like the PDFs that use it. The fonts are embedded as data URLs (see packages/ui/fonts).

export const BRAND = {
  forest: "#22422e",
  forestDeep: "#152a1d",
  ochre: "#b5651d",
  ochreLight: "#d98a4a",
  cream: "#f6f0e3",
  charcoal: "#242018",
  muted: "#6b655a",
  hairline: "#ddd5c4",
  white: "#ffffff",
  ochreTint: "#f8e7d4",
  stone: "#efeae0",
} as const;

export const BODY_FONT = "Inter";
export const DISPLAY_FONT = "Poppins";

// Registered once per process, at import time. Next dev reloads modules, so the flag lives on globalThis
// rather than in a module variable.
const FONTS_REGISTERED = Symbol.for("ace.pdfFontsRegistered");
const registry = globalThis as { [FONTS_REGISTERED]?: boolean };
if (!registry[FONTS_REGISTERED]) {
  registry[FONTS_REGISTERED] = true;
  Font.register({
    family: BODY_FONT,
    fonts: [
      { src: INTER_REGULAR, fontWeight: 400 },
      { src: INTER_SEMIBOLD, fontWeight: 600 },
    ],
  });
  Font.register({
    family: DISPLAY_FONT,
    fonts: [
      { src: POPPINS_SEMIBOLD, fontWeight: 600 },
      { src: POPPINS_BOLD, fontWeight: 700 },
    ],
  });
}

/** A4 is 595 x 842 pt. The band and the strip are drawn over the page's top padding. */
const MARGIN = 40;
const BAND_HEIGHT = 116;
const STRIP_HEIGHT = 30;
const STRIPE = 3;
const CONTENT_TOP = STRIP_HEIGHT + STRIPE + 20;

/** The page style for every branded PDF. */
export const brandPage = {
  paddingTop: CONTENT_TOP,
  paddingBottom: 64,
  paddingHorizontal: MARGIN,
  fontFamily: BODY_FONT,
  fontSize: 10,
  color: BRAND.charcoal,
} as const;

/** Shared text and box styles. */
export const brandText = StyleSheet.create({
  strong: { fontFamily: BODY_FONT, fontWeight: 600 },
  label: { color: BRAND.muted, fontSize: 7.5, letterSpacing: 0.6, marginBottom: 1 },
  muted: { color: BRAND.muted },
  box: { backgroundColor: BRAND.cream, borderRadius: 6, padding: 10 },
});

const s = StyleSheet.create({
  top: { position: "absolute", top: 0, left: 0, right: 0 },
  band: {
    height: BAND_HEIGHT,
    backgroundColor: BRAND.forest,
    paddingHorizontal: MARGIN,
    paddingTop: 18,
  },
  bandName: { fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: 13, color: BRAND.cream },
  title: {
    fontFamily: DISPLAY_FONT,
    fontWeight: 700,
    fontSize: 24,
    color: BRAND.cream,
    lineHeight: 1.15,
    marginTop: 8,
  },
  keyLine: { fontSize: 10, color: BRAND.ochreLight, marginTop: 1 },
  strip: {
    height: STRIP_HEIGHT,
    backgroundColor: BRAND.forest,
    paddingHorizontal: MARGIN,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  stripTitle: { fontFamily: DISPLAY_FONT, fontWeight: 600, fontSize: 10, color: BRAND.cream },
  stripKey: { fontSize: 9, color: BRAND.cream },
  stripe: { height: STRIPE, backgroundColor: BRAND.ochre },
  /** Pushes page 1's content below the taller band. */
  spacer: { height: BAND_HEIGHT - STRIP_HEIGHT },
  footer: {
    position: "absolute",
    bottom: 22,
    left: MARGIN,
    right: MARGIN,
    borderTopWidth: 0.5,
    borderTopColor: BRAND.hairline,
    paddingTop: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: BRAND.muted,
  },
  footerLeft: { flex: 1, paddingRight: 8 },
  h2Row: { flexDirection: "row", alignItems: "center", marginTop: 18, marginBottom: 6 },
  h2Bar: { width: 3, height: 12, borderRadius: 1.5, backgroundColor: BRAND.ochre, marginRight: 6 },
  h2Text: { fontFamily: DISPLAY_FONT, fontWeight: 600, fontSize: 12.5, color: BRAND.forest },
});

/** The non-empty parts, trimmed, joined with a middle dot. */
export function footerLine(parts: readonly (string | null | undefined)[]): string {
  return parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join("  ·  ");
}

/**
 * The green band on page 1 (logo tile or the business name, the title, one key line) and a slim strip
 * with the title and key line on every later page. Put it first inside <Page style={brandPage}>.
 *
 * Only the strip's two texts are dynamic. The PDF library loads fonts and pictures, and measures
 * pictures, before it splits pages, so anything built inside a `render` callback on a View would miss
 * its font (falling back to Helvetica) and never draw its logo. The strip is on every page; on
 * page 1 its texts are empty and the band, which comes after it, is painted over it.
 */
export function BrandHeader({
  title,
  keyLine,
  logo,
  businessName,
}: {
  title: string;
  keyLine: string;
  logo?: PdfLogo | null;
  businessName: string;
}) {
  const laterPages = (text: string) => (props: { pageNumber: number }) =>
    props.pageNumber === 1 ? "" : text;
  return (
    <>
      <View fixed style={s.top}>
        <View style={s.strip}>
          <Text style={s.stripTitle} render={laterPages(title)} />
          <Text style={s.stripKey} render={laterPages(keyLine)} />
        </View>
        <View style={s.stripe} />
      </View>
      <View style={s.top}>
        <View style={s.band}>
          {logo ? <LogoTile logo={logo} /> : <Text style={s.bandName}>{businessName}</Text>}
          <Text style={s.title}>{title}</Text>
          <Text style={s.keyLine}>{keyLine}</Text>
        </View>
        <View style={s.stripe} />
      </View>
      <View style={s.spacer} />
    </>
  );
}

/** Business name and contact details on the left, "Page N of M" on the right, on every page. */
export function BrandFooter({ parts }: { parts: readonly (string | null | undefined)[] }) {
  return (
    <View style={s.footer} fixed>
      <Text style={s.footerLeft}>{footerLine(parts)}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

/** A section heading: an ochre bar and the title in forest Poppins. */
export function SectionHeading({
  children,
  minPresenceAhead,
}: {
  children: ReactNode;
  minPresenceAhead?: number;
}) {
  return (
    <View style={s.h2Row} minPresenceAhead={minPresenceAhead} wrap={false}>
      <View style={s.h2Bar} />
      <Text style={s.h2Text}>{children}</Text>
    </View>
  );
}
