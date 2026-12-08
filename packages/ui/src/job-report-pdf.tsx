import type { JobReportDocument, JobReportPhotoGroup, JobReportSigner } from "@ace/core";
import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  strokesToPath,
  type SignatureStrokes,
} from "@ace/core/jobs-client";
import { Document, Image, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import {
  BRAND,
  BrandFooter,
  BrandHeader,
  brandPage,
  brandText,
  DISPLAY_FONT,
  SectionHeading,
} from "./pdf-brand";
import type { PdfLogo } from "./pdf-logo";

// Hook-free on purpose, like invoice-pdf.tsx: the apps call JobReportPdf as a plain function, so it returns
// the <Document> element as its root. The look (fonts, colours, header band, contact footer, section
// headings) comes from the shared brand parts in pdf-brand.tsx. The photo groups flow across pages: each
// before-and-after row stays whole and each group's title keeps a row with it. The logo and the photo bytes
// come in their own props, never inside the document object. Only the photos in `photos` are drawn (the
// caller picks them with selectPdfPhotos); `omitted` says how many were left out.

/** Shown when some photos were left out of the PDF. */
export const MORE_PHOTOS_ONLINE = "More photos are in the online report.";
/** Shown instead of the photos once retention removed them. */
export const PHOTOS_REMOVED_PDF = "Photos have been removed.";

/** A4 is 595pt wide; with 40pt margins and a 12pt gap, each photo column is 245.5pt. */
const PHOTO_WIDTH = 245;
const PHOTO_HEIGHT = 184;

const s = StyleSheet.create({
  twoCol: {
    flexDirection: "row",
    gap: 16,
    backgroundColor: BRAND.cream,
    borderRadius: 6,
    padding: 12,
  },
  signRow: { flexDirection: "row", marginTop: 4, gap: 16 },
  col: { flex: 1 },
  label: brandText.label,
  strong: brandText.strong,
  h3: {
    fontFamily: DISPLAY_FONT,
    fontWeight: 600,
    fontSize: 11,
    color: BRAND.charcoal,
    marginTop: 12,
    marginBottom: 4,
  },
  line: { flexDirection: "row", marginBottom: 2 },
  dot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 1.75,
    backgroundColor: BRAND.ochre,
    marginTop: 4.5,
    marginRight: 6.5,
  },
  lineText: { flex: 1 },
  muted: brandText.muted,
  signature: { width: 150, height: 50, marginTop: 2 },
  pairRow: { flexDirection: "row", gap: 12, marginBottom: 8 },
  photoCell: { width: PHOTO_WIDTH },
  photoLabel: { ...brandText.label, marginBottom: 2 },
  photo: {
    width: PHOTO_WIDTH,
    height: PHOTO_HEIGHT,
    objectFit: "contain",
    borderRadius: 4,
    backgroundColor: BRAND.cream,
  },
});

function Bullets({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <View key={i} style={s.line} wrap={false}>
          <View style={s.dot} />
          <Text style={s.lineText}>{line}</Text>
        </View>
      ))}
    </>
  );
}

function Signature({ strokes }: { strokes: SignatureStrokes | null }) {
  if (!strokes || strokes.length === 0) return null;
  return (
    <Svg style={s.signature} viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}>
      <Path
        d={strokesToPath(strokes)}
        fill="none"
        stroke={BRAND.charcoal}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function Signer({
  title,
  signer,
}: {
  title: string;
  signer: JobReportSigner | { reason: string };
}) {
  return (
    <View style={s.col} wrap={false}>
      <Text style={s.label}>{title.toUpperCase()}</Text>
      {"reason" in signer ? (
        <Text>{signer.reason}</Text>
      ) : (
        <>
          <Text style={s.strong}>{signer.name}</Text>
          <Signature strokes={signer.strokes} />
        </>
      )}
    </View>
  );
}

/** The PDF library wants a Node Buffer; this one shares the bytes rather than copying them. */
const asBuffer = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function PhotoCell({ label, bytes }: { label: string; bytes: Uint8Array | undefined }) {
  return (
    <View style={s.photoCell}>
      {bytes ? (
        <>
          <Text style={s.photoLabel}>{label}</Text>
          {/* A PDF picture, not an HTML <img>: the PDF library's Image has no alt text. */}
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image style={s.photo} src={{ data: asBuffer(bytes), format: "jpg" }} />
        </>
      ) : null}
    </View>
  );
}

/** The photos of a group that this PDF draws, and how many before-and-after rows they make. */
function drawn(group: JobReportPhotoGroup, photos: ReadonlyMap<string, Uint8Array>) {
  const before = group.before.filter((p) => photos.has(p.photoId));
  const after = group.after.filter((p) => photos.has(p.photoId));
  return { before, after, rows: Math.max(before.length, after.length) };
}

/**
 * A group's title, note and photo rows. `part` splits it for the Photos section: "head" is the title,
 * the note and the first row only, "rest" is every later row.
 */
function Group({
  group,
  photos,
  part = "all",
}: {
  group: JobReportPhotoGroup;
  photos: ReadonlyMap<string, Uint8Array>;
  part?: "all" | "head" | "rest";
}) {
  const { before, after, rows } = drawn(group, photos);
  if (rows === 0 && !group.note) return null;
  const first = part === "rest" ? 1 : 0;
  const last = part === "head" ? Math.min(rows, 1) : rows;
  return (
    <>
      {group.kind === "house" || part === "rest" ? null : (
        <Text style={s.h3} minPresenceAhead={rows > 0 ? PHOTO_HEIGHT + 16 : 24}>
          {group.title}
        </Text>
      )}
      {group.note && part !== "rest" ? (
        <Text style={[s.muted, { marginBottom: 4 }]}>{group.note}</Text>
      ) : null}
      {Array.from({ length: Math.max(last - first, 0) }, (_, k) => {
        const i = first + k;
        const b = before[i];
        const a = after[i];
        return (
          <View key={i} style={s.pairRow} wrap={false}>
            <PhotoCell label="Before" bytes={b ? photos.get(b.photoId) : undefined} />
            <PhotoCell label="After" bytes={a ? photos.get(a.photoId) : undefined} />
          </View>
        );
      })}
    </>
  );
}

export function JobReportPdf({
  doc,
  logo,
  photos,
  omitted,
}: {
  doc: JobReportDocument;
  logo?: PdfLogo | null;
  /** The small picture of each photo to draw, by photo id. */
  photos: ReadonlyMap<string, Uint8Array>;
  /** How many of the report's photos were left out of this PDF. */
  omitted: number;
}) {
  // The first group that draws a photo row. The Photos heading, anything before that row and the row
  // itself go in one block that never breaks, so the heading cannot sit alone at the bottom of a page.
  const firstRowGroup = doc.mediaRemoved
    ? -1
    : doc.groups.findIndex((group) => drawn(group, photos).rows > 0);
  const moreOnline =
    omitted > 0 && !doc.mediaRemoved ? <Text style={s.muted}>{MORE_PHOTOS_ONLINE}</Text> : null;
  return (
    <Document title={`Job report ${doc.dateLabel}`} author={doc.businessName}>
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Job report"
          keyLine={doc.dateLabel}
          logo={logo}
          businessName={doc.businessName}
        />
        <View style={s.twoCol} wrap={false}>
          <View style={s.col}>
            <Text style={s.label}>PROPERTY</Text>
            <Text style={s.strong}>{doc.propertyLabel}</Text>
            {doc.address ? <Text>{doc.address}</Text> : null}
            {doc.unitCount !== null ? (
              <Text>
                {doc.unitCount} {doc.unitCount === 1 ? "unit" : "units"}
              </Text>
            ) : null}
          </View>
          <View style={s.col}>
            <Text style={s.label}>DATE AND TIMES</Text>
            <Text style={s.strong}>{doc.dateLabel}</Text>
            {doc.arrivedLabel ? <Text>Arrived {doc.arrivedLabel}</Text> : null}
            {doc.completedLabel ? <Text>Completed {doc.completedLabel}</Text> : null}
            {doc.timeOnSite ? <Text>Time on site: {doc.timeOnSite}</Text> : null}
          </View>
        </View>

        <SectionHeading minPresenceAhead={30}>Work done</SectionHeading>
        {doc.done.length === 0 ? (
          <Text style={s.muted}>Nothing was ticked as done.</Text>
        ) : (
          <Bullets lines={doc.done} />
        )}
        {doc.notDone.length > 0 ? (
          <>
            <SectionHeading minPresenceAhead={30}>Not done</SectionHeading>
            <Bullets
              lines={doc.notDone.map((l) =>
                l.reason ? `${l.description} (reason: ${l.reason})` : l.description,
              )}
            />
          </>
        ) : null}
        {doc.note ? (
          <>
            <SectionHeading minPresenceAhead={30}>Note</SectionHeading>
            <Text>{doc.note}</Text>
          </>
        ) : null}
        {doc.corrections.length > 0 ? (
          <>
            <SectionHeading minPresenceAhead={30}>Corrections</SectionHeading>
            <Bullets lines={doc.corrections.map((c) => `Added ${c.dateLabel}: ${c.text}`)} />
          </>
        ) : null}

        {doc.teamSigner || doc.siteSigner ? (
          <>
            <SectionHeading minPresenceAhead={70}>Sign-off</SectionHeading>
            <View style={s.signRow} wrap={false}>
              {doc.teamSigner ? <Signer title="Team" signer={doc.teamSigner} /> : null}
              {doc.siteSigner ? <Signer title="On site" signer={doc.siteSigner} /> : null}
            </View>
          </>
        ) : null}

        {firstRowGroup >= 0 ? (
          <>
            <View wrap={false}>
              <SectionHeading>Photos</SectionHeading>
              {moreOnline}
              {doc.groups.slice(0, firstRowGroup).map((group, i) => (
                <Group key={i} group={group} photos={photos} />
              ))}
              <Group group={doc.groups[firstRowGroup]!} photos={photos} part="head" />
            </View>
            <Group group={doc.groups[firstRowGroup]!} photos={photos} part="rest" />
            {doc.groups.slice(firstRowGroup + 1).map((group, i) => (
              <Group key={i} group={group} photos={photos} />
            ))}
          </>
        ) : (
          <>
            <SectionHeading minPresenceAhead={40}>Photos</SectionHeading>
            {doc.mediaRemoved ? <Text style={s.muted}>{PHOTOS_REMOVED_PDF}</Text> : null}
            {!doc.mediaRemoved && doc.groups.length === 0 ? (
              <Text style={s.muted}>No photos.</Text>
            ) : null}
            {moreOnline}
            {doc.groups.map((group, i) => (
              <Group key={i} group={group} photos={doc.mediaRemoved ? new Map() : photos} />
            ))}
          </>
        )}

        <BrandFooter
          parts={[doc.businessName, doc.contact.phone, doc.contact.email, doc.contact.website]}
        />
      </Page>
    </Document>
  );
}
