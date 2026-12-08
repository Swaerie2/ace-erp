import { Image, StyleSheet, View } from "@react-pdf/renderer";

/** The company logo's bytes as the PDF library draws them. Same shape as `PdfLogo` in `@ace/core`. */
export type PdfLogo = { data: Uint8Array; format: "png" | "jpg" };

const s = StyleSheet.create({
  // At most 48pt high and 160pt wide, never stretched, at the top left.
  logo: {
    height: 48,
    maxWidth: 160,
    objectFit: "contain",
    alignSelf: "flex-start",
    marginBottom: 8,
  },
});

/** The logo at the top left of a PDF page, or nothing at all when there is no logo. Hook-free. */
export function LogoImage({ logo }: { logo?: PdfLogo | null }) {
  if (!logo) return null;
  // The PDF library wants a Node Buffer; this one shares the bytes rather than copying them.
  const data = Buffer.from(logo.data.buffer, logo.data.byteOffset, logo.data.byteLength);
  // A PDF picture, not an HTML <img>: the PDF library's Image has no alt text.
  // eslint-disable-next-line jsx-a11y/alt-text
  return <Image style={s.logo} src={{ data, format: logo.format }} />;
}

const tile = StyleSheet.create({
  // A white tile so the logo's dark green lettering stays visible on the green header band.
  box: { backgroundColor: "#ffffff", borderRadius: 5, padding: 5, alignSelf: "flex-start" },
  image: { height: 28, maxWidth: 150, objectFit: "contain" },
});

/** The logo on a white rounded tile, for the green PDF header. Hook-free. */
export function LogoTile({ logo }: { logo: PdfLogo }) {
  const data = Buffer.from(logo.data.buffer, logo.data.byteOffset, logo.data.byteLength);
  return (
    <View style={tile.box}>
      {/* A PDF picture, not an HTML <img>: the PDF library's Image has no alt text. */}
      {/* eslint-disable-next-line jsx-a11y/alt-text */}
      <Image style={tile.image} src={{ data, format: logo.format }} />
    </View>
  );
}
