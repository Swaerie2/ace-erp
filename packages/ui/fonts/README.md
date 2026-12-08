# PDF fonts

Embedded in the client PDFs (job report, quote, invoice, statement) through `src/generated/pdf-fonts.ts`.
Both families are under the SIL Open Font License 1.1 (see the licence files here), which allows embedding.

- Poppins SemiBold and Bold: github.com/google/fonts, `ofl/poppins` (downloaded 2026-12-08).
- Inter Regular and SemiBold: Google Fonts static TTFs from fonts.gstatic.com (Inter v20, downloaded 2026-12-08).
  WOFF2 files do not work: fontkit's subsetter crashes on them.

After changing a file here, run `node packages/ui/scripts/embed-fonts.mjs` and commit the regenerated module.
