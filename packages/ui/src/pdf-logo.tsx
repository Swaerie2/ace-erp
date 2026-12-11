import { Image, StyleSheet, View } from "@react-pdf/renderer";

/** The company logo's bytes as the PDF library draws them. Same shape as `PdfLogo` in `@ace/core`. */
export type PdfLogo = { data: Uint8Array; format: "png" | "jpg" };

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
