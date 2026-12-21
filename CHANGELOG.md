# Changelog

## v2.11.1

  - Fixed PDF/A files written by another tool (LibreOffice, Word...) becoming invalid once loaded, modified and saved by pdf-lib. `load()` rewrites the `Producer` and `ModDate` of the Info dictionary, and the caller often sets `Creator` or `Producer` too, but the XMP kept the values of the source file, which PDF/A forbids (ISO 19005-1, 6.7.3). For example, a PDF/A-1b exported by LibreOffice after appending pages to it. When the XMP of a loaded file declares a supported PDF/A conformance (`1B`, `2B`, `2U`, `3B`, `3U`), the XMP is now rebuilt from the Info dictionary on save, like after `convertToPDFA()`: `pdfaid`, the OutputIntent and the foreign `rdf:Description` blocks (Factur-X, extension schemas...) are kept.
  - Added `LoadOptions.managePDFAMetadata` (`true` by default). Set it to `false` to keep the XMP of the source file unchanged.
  - The PDF/A XMP sync (on save after `convertToPDFA()` or the load of a PDF/A) now keeps the properties of the `dc`, `xmp` and `pdf` schemas that pdf-lib does not rebuild from the Info dictionary, such as `dc:publisher`, `dc:rights` or `dc:language`. They were dropped. Only the Info mirrors (`dc:title`, `dc:creator`, `dc:description`, `dc:format`, `xmp:CreatorTool`, the `xmp` dates, `pdf:Producer`, `pdf:Keywords`), `pdf:PDFVersion` and `pdfaid` are rebuilt.
  - Fixed the XMP sync hanging on a malformed packet. Elements or `rdf:Description` left open made the search cost O(n²): a 1.2 MB packet took 2 seconds, it now takes 0.4 ms. A `rdf:Description` nested in a property no longer cuts the description that holds it. The packet is read once per save instead of twice, so a sync is 1.1x to 1.4x faster on the XMP written by LibreOffice or pdf-lib.
  - Added `extractPreservedXmpDescriptions()`, which returns in one pass what `extractForeignXmpDescriptions()` and the new `extractUnmanagedOwnedXmpProperties()` return.

## v2.11.0

  - Update all dependencies to remove all vulnerabilities
  - Replaced `pako` with [`fflate`](https://www.npmjs.com/package/fflate) for Flate compression. On Node, streams of 16 KB or more go through the native zlib binding, 1.2x to 3x faster. Browsers, Deno and React Native keep fflate. `pako` is no longer a direct dependency.
  - Fixed `dedupeContent` merging streams that are not identical. Two images with the same pixels but a different `/SMask`, or two Form XObjects with different `/Resources`, could be merged into one when their source files happened to use the same object numbers. Every match is now confirmed byte for byte, including the objects the stream refers to.
  - Merging is now linear in the number of documents. Appending a page used to walk every page already in the document, so merging n documents cost O(n²). With `dedupeContent`, candidate streams are compared with Node's native `Buffer.compare` (a plain JavaScript loop elsewhere). Merging 200 reports is 1.7x faster than `@cantoo/pdf-lib` 2.11.1, and 2.6x faster with `dedupeContent`, which also shrinks the output from 82 MB to 2.5 MB.
  - Filling a multiline text field or an option list with long text is much faster: line breaks are found by binary search instead of re-measuring the whole text at each candidate break. A 1,700-character field drops from 334 ms to 4 ms, with the same line breaks. Ported from [cantoo-scribe/pdf-lib#169](https://github.com/cantoo-scribe/pdf-lib/pull/169).
  - Added `npm run bench`, which compares this fork with `@cantoo/pdf-lib` on the same operations and updates the [Performance](README.md#performance) table of the README.

**Backported from [cantoo-scribe/pdf-lib](https://github.com/cantoo-scribe/pdf-lib):**

  - Added `PDFPage.extractContents()`, which returns typed `PdfAsset[]` (text, images, and approximate vector `graphics` as SVG) from page content streams. Text is decoded via ToUnicode / WinAnsi and includes `x`, `y`, `fontSize`, and `fontFamily`. Image XObjects become JPEG or PNG bytes with page-space position. Painted paths become `kind: 'graphics'` with `getSvg()`. Form XObjects are traversed. Path-outlined text is not extracted as text.
  - Fixed catalog name trees for embedded files and document JavaScript, which are now kept in PDF lexical order by re-sorting flat `/Names` entries on insert (required by ISO 32000). Existing `/Kids` trees and other incompatible name-tree shapes are left untouched instead of creating an invalid sibling `/Names` array.
  - Fixed loading of truncated PDFs: an unterminated trailing object is now dropped instead of failing the whole parse, and the parser rewinds so a following xref section or trailer is still read. Strict mode (`throwOnInvalidObject`) is unchanged.
  - Added optional content (PDF layers) helpers: `PDFDocument.getOptionalContentGroups()` and `PDFDocument.setOptionalContentGroupVisibility()` update the default `/OCProperties` `/D` configuration (`/ON`, `/OFF`, `/BaseState`) so viewers open layers in the requested state. Also available via `catalog.getOCProperties()`.
  - Added `EmbedFontOptions.postscriptName` to select a face from TrueType/DFont collections (`.ttc` / `.dfont`) when embedding with fontkit.
  - Hardened custom-font / fontkit interop for upstream `fontkit` v2 and `@types/fontkit` (font collections, optional font tables, subset `includeGlyph` return values).
  - `PDFDocument.convertToPDFA()` now Flate-compresses the OutputIntent ICC profile (`/Filter /FlateDecode`). PDF/A permits this on ICC streams; the XMP packet stays uncompressed.
  - Fixed `embedFacturX()`, which now writes Factur-X `fx:ConformanceLevel` as `BASIC WL` (with a space), matching the profile URN. `'BASIC_WL'` is still accepted and normalised to the spaced form.
  - Fixed decryption of PDFs whose `/Encrypt` crypt filters (`/CF`, `/StdCF`, …) are indirect objects (e.g. iText 2.x). `CipherTransformFactory` now resolves those entries with `lookup` instead of `get`.

## v2.8.1

  - Fixed the release build which broke the 2.8.0 publication. Re-publish as 2.8.1.

## v2.8.0

  - Fixed password encryption so document properties (Title, Author, Subject and the other Info strings) are encrypted on save and decrypted on load. Encrypted files now open correctly in Chrome, Preview, pdfinfo and qpdf.
  - Fixed encryption of strings stored as indirect objects, which were written in plaintext.
  - The signed contents (`/Contents`) of a signature dictionary are no longer encrypted, as ISO 32000-2 requires.
  - Only the trailer's file identifier is exempt from encryption. An `/ID` entry in any other dictionary is now encrypted like any other string.
  - **Breaking:** `PDFDocument.encrypt()` now always defaults to AES-256 (`/V 5`, `/R 6`). The cipher used to be inferred from the document's PDF version, which silently produced 40-bit or 128-bit RC4 on older files.
  - Added `SecurityOptions.algorithm` (`'AES-256'` by default, `'AES-128'`, `'RC4-128'`, `'RC4-40'`). Choosing an RC4 variant throws unless `SecurityOptions.allowWeakCryptography` is also set.
  - Implemented revision 6 of the standard security handler, replacing the deprecated revision 5. Its passwords are UTF-8 encoded, so non-ASCII passwords now round-trip.
  - The PDF header is raised to the version the chosen cipher requires (1.6 for AES-128, 1.7 plus Adobe extension level 8 for AES-256), and never lowered.
  - Fixed a full save writing back the stale cross-reference streams parsed from the source file, which copied the source's plaintext into a document being encrypted. The trailer's `/Size` is now derived from the objects actually written.
  - Encryption is much faster: `encrypt()` followed by `save()` drops from ~120 ms to ~20 ms on a small file, using Node's `crypto` for revision 6 key derivation when the host provides it. Browsers and other hosts keep the JavaScript implementation, which derives byte-identical keys.
  - Speed up name interning in `PDFName.of()`, on a hot path of the whole library.
  - Fixed a quadratic insertion in the cross-reference stream, halving the time of a save that uses object streams.
  - Parsing and writing now yield through `setImmediate` on Node instead of `setTimeout(fn, 0)`, which Node clamps to a millisecond. Loading and saving a large document is about 4 times faster. Hosts without `setImmediate`, browsers among them, keep `setTimeout`.
  - Speed up the fallback that locates `endstream` when a stream's `/Length` is an indirect reference or is wrong.

**Imported changes up to 2.8.1 from @cantoo-scribe/pdf-lib fork:**

  - Convert documents to PDF/A-1/2/3 (`1B`, `2B`, `2U`, `3B`, `3U`) with `PDFDocument.convertToPDFA()` — OutputIntent (bundled sRGB), `/ID`, and XMP kept in sync with the Info dictionary on save.
  - Embed Factur-X / ZUGFeRD invoice XML with `embedFacturX()` (PDF/A-3 hybrid + required XMP).
  - Work with XFA forms: read signature fields, scripts, and related helpers on `PDFForm`.
  - Prefer maintained upstream [`fontkit`](https://www.npmjs.com/package/fontkit) v2 for custom font embedding. Subsetting now supports both `subset.encode()` (fontkit v2+) and `subset.encodeStream()` (`@pdf-lib/fontkit`), so existing registrations keep working.
  - Upgrade direct `pako` dependency from v1 to v2, and force transitive `pako` installs to `^2.2.0` via Yarn `resolutions` / npm `overrides` (consumers should mirror this in their own root `package.json`).
  - `PDFForm.flatten()` now also flattens orphaned widget annotations that carry field properties (`/FT`, `/V`, …) on the page `Annots` entry but are not registered in `AcroForm.Fields` (text fields and stateful checkboxes / radios).

## v2.7.0

- switch to npm + fix npm install by updating eslint dependencies
- Added optional **`dedupeContent`** flag to `PDFDocument.create()` and `PDFDocument.load()` (default: `false`). When set to `true`, duplicate fonts and images are de-duplicated across multiple calls to `copyPages` and `embedPages`, reducing PDF size. When `false`, deduplication is limited to individual calls, which may increase PDF size if the same content is embedded repeatedly.
