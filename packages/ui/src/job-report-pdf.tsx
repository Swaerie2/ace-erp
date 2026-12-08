import type { JobReportDocument, JobReportPhotoGroup, JobReportSigner } from "@ace/core";
import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  strokesToPath,
  type SignatureStrokes,
} from "@ace/core/jobs-client";
import { Document, Image, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { LogoImage, type PdfLogo } from "./pdf-logo";

// Hook-free on purpose, like invoice-pdf.tsx: the apps call JobReportPdf as a plain function, so it returns
// the <Document> element as its root. Built-in Helvetica only. The photo groups flow across pages: each
// before-and-after row stays whole and each group's title keeps a row with it. The logo and the photo bytes
// come in their own props, never inside the document object. Only the photos in `photos` are drawn (the
// caller picks them with selectPdfPhotos); `omitted` says how many were left out.

/** Shown when some photos were left out of the PDF. */
export const MORE_PHOTOS_ONLINE = "More photos are in the online report.";
/** Shown instead of the photos once retention removed them. */
export const PHOTOS_REMOVED_PDF = "Photos have been removed.";

const GREEN = "#1f4d36";
const OCHRE = "#b5832a";
const INK = "#2b2b2b";
const MUTED = "#6b6b6b";

/** A4 is 595pt wide; with 40pt margins and a 12pt gap, each photo column is 245.5pt. */
const PHOTO_WIDTH = 245;
const PHOTO_HEIGHT = 184;

const s = StyleSheet.create({
  page: {
    paddingTop: 40,
    paddingBottom: 56,
    paddingHorizontal: 40,
    fontSize: 10,
    fontFamily: "Helvetica",
    color: INK,
  },
  brand: { fontSize: 9, fontFamily: "Helvetica-Bold", color: OCHRE, letterSpacing: 1 },
  title: { fontSize: 22, fontFamily: "Helvetica-Bold", color: GREEN, marginTop: 4 },
  twoCol: { flexDirection: "row", marginTop: 14, gap: 16 },
  col: { flex: 1 },
  label: { color: MUTED, fontSize: 8, marginBottom: 1 },
  strong: { fontFamily: "Helvetica-Bold" },
  h2: { fontSize: 13, fontFamily: "Helvetica-Bold", color: GREEN, marginTop: 16, marginBottom: 4 },
  h3: { fontSize: 11, fontFamily: "Helvetica-Bold", color: INK, marginTop: 12, marginBottom: 4 },
  line: { flexDirection: "row", marginBottom: 2 },
  bullet: { width: 10 },
  lineText: { flex: 1 },
  muted: { color: MUTED },
  signature: { width: 150, height: 50, marginTop: 2 },
  pairRow: { flexDirection: "row", gap: 12, marginBottom: 8 },
  photoCell: { width: PHOTO_WIDTH },
  photoLabel: { fontSize: 8, color: MUTED, marginBottom: 2 },
  photo: {
    width: PHOTO_WIDTH,
    height: PHOTO_HEIGHT,
    objectFit: "contain",
    backgroundColor: "#f2f2f2",
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: MUTED,
  },
});

function Bullets({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <View key={i} style={s.line} wrap={false}>
          <Text style={s.bullet}>-</Text>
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
        stroke={INK}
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

function Group({
  group,
  photos,
}: {
  group: JobReportPhotoGroup;
  photos: ReadonlyMap<string, Uint8Array>;
}) {
  const before = group.before.filter((p) => photos.has(p.photoId));
  const after = group.after.filter((p) => photos.has(p.photoId));
  const rows = Math.max(before.length, after.length);
  if (rows === 0 && !group.note) return null;
  return (
    <>
      {group.kind === "house" ? null : (
        <Text style={s.h3} minPresenceAhead={rows > 0 ? PHOTO_HEIGHT + 16 : 24}>
          {group.title}
        </Text>
      )}
      {group.note ? <Text style={[s.muted, { marginBottom: 4 }]}>{group.note}</Text> : null}
      {Array.from({ length: rows }, (_, i) => {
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
  return (
    <Document title={`Job report ${doc.dateLabel}`} author={doc.businessName}>
      <Page size="A4" style={s.page}>
        <LogoImage logo={logo} />
        <Text style={s.brand}>{doc.businessName.toUpperCase()}</Text>
        <Text style={s.title}>Job report</Text>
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

        <Text style={s.h2} minPresenceAhead={30}>
          Work done
        </Text>
        {doc.done.length === 0 ? (
          <Text style={s.muted}>Nothing was ticked as done.</Text>
        ) : (
          <Bullets lines={doc.done} />
        )}
        {doc.notDone.length > 0 ? (
          <>
            <Text style={s.h2} minPresenceAhead={30}>
              Not done
            </Text>
            <Bullets
              lines={doc.notDone.map((l) =>
                l.reason ? `${l.description} (reason: ${l.reason})` : l.description,
              )}
            />
          </>
        ) : null}
        {doc.note ? (
          <>
            <Text style={s.h2} minPresenceAhead={30}>
              Note
            </Text>
            <Text>{doc.note}</Text>
          </>
        ) : null}
        {doc.corrections.length > 0 ? (
          <>
            <Text style={s.h2} minPresenceAhead={30}>
              Corrections
            </Text>
            <Bullets lines={doc.corrections.map((c) => `Added ${c.dateLabel}: ${c.text}`)} />
          </>
        ) : null}

        {doc.teamSigner || doc.siteSigner ? (
          <>
            <Text style={s.h2} minPresenceAhead={70}>
              Sign-off
            </Text>
            <View style={s.twoCol} wrap={false}>
              {doc.teamSigner ? <Signer title="Team" signer={doc.teamSigner} /> : null}
              {doc.siteSigner ? <Signer title="On site" signer={doc.siteSigner} /> : null}
            </View>
          </>
        ) : null}

        <Text style={s.h2} minPresenceAhead={40}>
          Photos
        </Text>
        {doc.mediaRemoved ? <Text style={s.muted}>{PHOTOS_REMOVED_PDF}</Text> : null}
        {!doc.mediaRemoved && doc.groups.length === 0 ? (
          <Text style={s.muted}>No photos.</Text>
        ) : null}
        {omitted > 0 && !doc.mediaRemoved ? (
          <Text style={s.muted}>{MORE_PHOTOS_ONLINE}</Text>
        ) : null}
        {doc.groups.map((group, i) => (
          <Group key={i} group={group} photos={doc.mediaRemoved ? new Map() : photos} />
        ))}

        <View style={s.footer} fixed>
          <Text>{doc.businessName}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `Job report ${doc.dateLabel}  ·  ${pageNumber} / ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  );
}
