import { encode } from 'html-entities';
import { ParsedConformance } from './PDFAConformance';

const DC_NS = 'http://purl.org/dc/elements/1.1/';
const XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const PDF_NS = 'http://ns.adobe.com/pdf/1.3/';
const PDFAID_NS = 'http://www.aiim.org/pdfa/ns/id/';
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const OWNED_XMP_NAMESPACE_URIS: ReadonlySet<string> = new Set([
  DC_NS,
  XMP_NS,
  PDF_NS,
  PDFAID_NS,
]);

const STRUCTURAL_XMP_NAMESPACE_URIS: ReadonlySet<string> = new Set([
  RDF_NS,
  XML_NS,
]);

// Properties rebuilt by [[buildPDFAMetadata]] from the Info dictionary, or
// that may become stale once pdf-lib rewrites the file (`pdf:PDFVersion`,
// every `pdfaid` property). Any other property of an owned schema is kept.
const MANAGED_XMP_PROPERTIES: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  [DC_NS, new Set(['format', 'title', 'creator', 'description'])],
  [
    XMP_NS,
    new Set(['CreatorTool', 'CreateDate', 'ModifyDate', 'MetadataDate']),
  ],
  [PDF_NS, new Set(['Producer', 'Keywords', 'PDFVersion'])],
]);

// The recommended, fixed XMP packet id (see the XMP specification, part 1).
const XPACKET_ID = 'W5M0MpCehiHzreSzNTczkc9d';

// The XMP of a loaded file is untrusted: these patterns must stay linear on a
// malformed packet. None of them may search for a delimiter far away and be
// retried from the next position, which costs O(n²).
const RDF_OPEN_TAG_RE = /<rdf:RDF\b[^<>]*>/;
const QNAME_RE = /([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)/y;
const ATTRIBUTE_RE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const USED_PREFIX_RE =
  /<\/?([A-Za-z_][\w.-]*):|\s([A-Za-z_][\w.-]*):[\w.-]+\s*=/g;

export interface XMPMetadataInfo {
  conformance: ParsedConformance;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: Date;
  modificationDate?: Date;
  /**
   * Extra `rdf:Description` fragments appended after the owned PDF/A / Info
   * projection. Each entry should be a full
   * `<rdf:Description ...>...</rdf:Description>` element.
   */
  extensions?: string[];
}

// XMP dates use ISO 8601. We drop the milliseconds so the value matches the
// (second-precision) date stored in the document information dictionary, which
// PDF/A requires to be equivalent.
const formatDate = (date: Date): string =>
  `${date.toISOString().split('.')[0]}Z`;

type XmlAttribute = [string, string];

/** An element, as offsets in the string it was read from. */
interface XmlElement {
  prefix: string;
  local: string;
  /** The `<` of the opening tag. */
  start: number;
  /** After the `>` of the opening tag. */
  openEnd: number;
  /** The `<` of the closing tag, or `openEnd` when self-closing. */
  closeStart: number;
  /** After the `>` of the last tag. */
  end: number;
  /** Whether the element holds other elements (not only text). */
  hasChildren: boolean;
}

/** The attributes of an opening tag from `from`, up to the first unreadable one. */
const readAttributes = (tag: string, from: number): XmlAttribute[] => {
  const attributes: XmlAttribute[] = [];
  ATTRIBUTE_RE.lastIndex = from;
  let match: RegExpExecArray | null;
  while ((match = ATTRIBUTE_RE.exec(tag)) !== null) {
    attributes.push([match[1], match[2] ?? match[3]]);
  }
  return attributes;
};

/** The attributes of the opening tag of `element`, a string starting with `<p:name`. */
const openTagAttributes = (element: string): XmlAttribute[] => {
  if (element[0] !== '<') return [];
  QNAME_RE.lastIndex = 1;
  return QNAME_RE.exec(element)
    ? readAttributes(element, QNAME_RE.lastIndex)
    : [];
};

/**
 * The top-level elements of an XML fragment, read in a single pass: each `<`
 * and `>` is visited once, so a malformed packet costs O(n). Text, comments
 * and processing instructions are skipped, and an unprefixed element gets an
 * empty prefix. An element left open, or a closing tag without opening, stops
 * the scan.
 */
const topLevelElements = (xml: string): XmlElement[] => {
  const elements: XmlElement[] = [];
  let depth = 0;
  let current: XmlElement | undefined;
  for (let pos = xml.indexOf('<'); pos !== -1; ) {
    const end = xml.indexOf('>', pos);
    if (end === -1) break;
    const next = xml[pos + 1];
    if (next === '/') {
      depth--;
      if (depth < 0) break;
      if (depth === 0 && current) {
        current.closeStart = pos;
        current.end = end + 1;
        elements.push(current);
      }
    } else if (next !== '!' && next !== '?') {
      const isSelfClosing = xml[end - 1] === '/';
      if (depth === 0) {
        QNAME_RE.lastIndex = pos + 1;
        const name = QNAME_RE.exec(xml);
        const element: XmlElement = {
          prefix: name ? name[1] : '',
          local: name ? name[2] : '',
          start: pos,
          openEnd: end + 1,
          closeStart: end + 1,
          end: end + 1,
          hasChildren: false,
        };
        if (isSelfClosing) elements.push(element);
        else current = element;
      } else if (current) {
        current.hasChildren = true;
      }
      if (!isSelfClosing) depth++;
    }
    pos = xml.indexOf('<', end + 1);
  }
  return elements;
};

const attributesOf = (xml: string, element: XmlElement): XmlAttribute[] =>
  readAttributes(
    xml.slice(element.start, element.openEnd),
    element.local.length + element.prefix.length + 2,
  );

const namespaceDeclarations = (
  attributes: XmlAttribute[],
): Map<string, string> => {
  const prefixes = new Map<string, string>();
  for (const [name, value] of attributes) {
    if (name.startsWith('xmlns:') && value) prefixes.set(name.slice(6), value);
  }
  return prefixes;
};

const declaredNamespaceUris = (attributes: XmlAttribute[]): string[] =>
  attributes
    .filter(
      ([name, value]) =>
        value && (name === 'xmlns' || name.startsWith('xmlns:')),
    )
    .map(([, value]) => value);

interface RdfDescription {
  attributes: XmlAttribute[];
  body: string;
  text: string;
}

/** The `rdf:Description` elements of a packet, and the prefixes of `rdf:RDF`. */
const rdfDescriptions = (
  xml: string,
): { rootPrefixes: Map<string, string>; descriptions: RdfDescription[] } => {
  const open = RDF_OPEN_TAG_RE.exec(xml);
  const close = xml.lastIndexOf('</rdf:RDF>');
  if (!open || close < open.index) {
    return { rootPrefixes: new Map<string, string>(), descriptions: [] };
  }
  const body = xml.slice(open.index + open[0].length, close);
  return {
    rootPrefixes: namespaceDeclarations(openTagAttributes(open[0])),
    descriptions: topLevelElements(body)
      .filter(
        (element) =>
          element.prefix === 'rdf' && element.local === 'Description',
      )
      .map((element) => ({
        attributes: attributesOf(body, element),
        body: body.slice(element.openEnd, element.closeStart),
        text: body.slice(element.start, element.end),
      })),
  };
};

/**
 * A description is preservable as "foreign" only when it declares at least one
 * non-owned namespace and *no* owned ones. Mixed blocks (e.g. Acrobat packing
 * `dc:` + `fx:` + `pdfaid:` in one Description) are dropped so sync does not
 * duplicate owned fields; callers that need Factur-X should pass `extensions`
 * or use [[embedFacturX]].
 */
const isStrictlyForeignDescription = (attributes: XmlAttribute[]): boolean => {
  const nss = declaredNamespaceUris(attributes).filter(
    (uri) => !STRUCTURAL_XMP_NAMESPACE_URIS.has(uri),
  );
  return (
    nss.length > 0 && nss.every((uri) => !OWNED_XMP_NAMESPACE_URIS.has(uri))
  );
};

/**
 * Extract `rdf:Description` elements from an XMP packet that are *not* owned
 * by pdf-lib (e.g. Factur-X `fx:`, `pdfaExtension` schemas). Owned and mixed
 * blocks are omitted so the owned Info/`pdfaid` slice can be rebuilt cleanly.
 */
export const extractForeignXmpDescriptions = (xml: string): string[] =>
  rdfDescriptions(xml)
    .descriptions.filter((description) =>
      isStrictlyForeignDescription(description.attributes),
    )
    .map((description) => description.text);

const isManagedProperty = (uri: string, local: string): boolean =>
  uri === PDFAID_NS || !!MANAGED_XMP_PROPERTIES.get(uri)?.has(local);

// A kept property is copied verbatim into the new packet, so it may only use
// its own prefix, `rdf` (declared on the new `rdf:RDF`) and `xml`.
const usesOnlyPrefix = (text: string, prefix: string): boolean => {
  USED_PREFIX_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = USED_PREFIX_RE.exec(text)) !== null) {
    const used = match[1] ?? match[2];
    if (used !== prefix && used !== 'rdf' && used !== 'xml') return false;
  }
  return true;
};

/**
 * The unmanaged properties of an owned or mixed description, as a new
 * `rdf:Description` declaring the prefixes it uses, or `undefined` if none.
 */
const unmanagedOwnedFragment = (
  { attributes, body }: RdfDescription,
  rootPrefixes: Map<string, string>,
): string | undefined => {
  const prefixes = new Map([
    ...rootPrefixes,
    ...namespaceDeclarations(attributes),
  ]);
  const declarations = new Map<string, string>();
  const kept: string[] = [];
  const unmanagedOwnedUri = (prefix: string, local: string) => {
    const uri = prefixes.get(prefix);
    return uri &&
      OWNED_XMP_NAMESPACE_URIS.has(uri) &&
      !isManagedProperty(uri, local)
      ? uri
      : undefined;
  };
  const keep = (
    prefix: string,
    uri: string,
    text: string,
    isPlainText: boolean,
  ) => {
    if (!isPlainText && !usesOnlyPrefix(text, prefix)) return;
    declarations.set(prefix, uri);
    kept.push(text);
  };

  for (const [name, value] of attributes) {
    const colon = name.indexOf(':');
    const prefix = name.slice(0, colon);
    if (colon === -1 || prefix === 'xmlns' || prefix === 'rdf') continue;
    const uri = unmanagedOwnedUri(prefix, name.slice(colon + 1));
    if (uri) keep(prefix, uri, `<${name}>${value}</${name}>`, true);
  }
  for (const property of topLevelElements(body)) {
    const { prefix, local, start, openEnd, end, hasChildren } = property;
    const uri = unmanagedOwnedUri(prefix, local);
    if (!uri) continue;
    // `<p:name>text</p:name>`: no attribute and no child, so no other prefix.
    const isPlainText =
      !hasChildren && openEnd - start === prefix.length + local.length + 3;
    keep(prefix, uri, body.slice(start, end), isPlainText);
  }

  if (kept.length === 0) return undefined;
  const xmlns = Array.from(
    declarations,
    ([prefix, uri]) => ` xmlns:${prefix}="${uri}"`,
  ).join('');
  return `<rdf:Description rdf:about=""${xmlns}>${kept.join('')}</rdf:Description>`;
};

/**
 * Extract the properties of the `dc` / `xmp` / `pdf` schemas that pdf-lib does
 * not rebuild from the Info dictionary (e.g. `dc:publisher`, `dc:rights`,
 * `dc:language`), so a sync does not drop metadata written by another tool.
 * Properties written as attributes (Acrobat) become elements. Each returned
 * fragment is an `rdf:Description` declaring the prefixes it uses. Strictly
 * foreign descriptions are left to [[extractForeignXmpDescriptions]].
 */
export const extractUnmanagedOwnedXmpProperties = (xml: string): string[] =>
  extractPreservedXmpDescriptions(xml).unmanagedOwned;

/**
 * Everything a PDF/A sync keeps from an XMP packet, read in one pass: the
 * strictly foreign descriptions ([[extractForeignXmpDescriptions]]) and the
 * unmanaged properties of owned schemas
 * ([[extractUnmanagedOwnedXmpProperties]]).
 */
export const extractPreservedXmpDescriptions = (
  xml: string,
): { foreign: string[]; unmanagedOwned: string[] } => {
  const { rootPrefixes, descriptions } = rdfDescriptions(xml);
  const foreign: string[] = [];
  const unmanagedOwned: string[] = [];
  for (const description of descriptions) {
    if (isStrictlyForeignDescription(description.attributes)) {
      foreign.push(description.text);
      continue;
    }
    const fragment = unmanagedOwnedFragment(description, rootPrefixes);
    if (fragment) unmanagedOwned.push(fragment);
  }
  return { foreign, unmanagedOwned };
};

/**
 * Read `pdfaid:part` / `pdfaid:conformance` from an XMP packet, if present and
 * supported (`1B` / `2B` / `2U` / `3B` / `3U`).
 */
export const parsePDFAConformanceFromXmp = (
  xml: string,
): ParsedConformance | undefined => {
  // Element form (pdf-lib / many writers) or attribute form (common in Acrobat).
  const partMatch =
    /<pdfaid:part>\s*([123])\s*<\/pdfaid:part>/.exec(xml) ||
    /\bpdfaid:part\s*=\s*["']([123])["']/.exec(xml);
  const levelMatch =
    /<pdfaid:conformance>\s*([BU])\s*<\/pdfaid:conformance>/.exec(xml) ||
    /\bpdfaid:conformance\s*=\s*["']([BU])["']/.exec(xml);
  if (!partMatch || !levelMatch) return undefined;
  const part = Number(partMatch[1]) as 1 | 2 | 3;
  const level = levelMatch[1] as 'B' | 'U';
  if (part === 1 && level === 'U') return undefined;
  return { part, level };
};

const foreignNamespaceUris = (description: string): string[] =>
  declaredNamespaceUris(openTagAttributes(description)).filter(
    (uri) =>
      !STRUCTURAL_XMP_NAMESPACE_URIS.has(uri) &&
      !OWNED_XMP_NAMESPACE_URIS.has(uri),
  );

/**
 * Merge one-shot extension fragments with preserved foreign descriptions.
 * Fragments in `extras` win over preserved ones that declare the same
 * non-owned namespace URI, so repeated `convertToPDFA({ extensions })` calls
 * do not duplicate Factur-X / custom schemas.
 */
export const mergeXmpExtensionFragments = (
  extras: string[] | undefined,
  preserved: string[],
): string[] => {
  const claimed = new Set<string>();
  const merged: string[] = [];

  const appendUnique = (fragment: string) => {
    const trimmed = fragment.trim();
    if (!trimmed) return;
    const nss = foreignNamespaceUris(trimmed);
    if (nss.length === 0 || nss.some((ns) => claimed.has(ns))) return;
    for (let i = 0; i < nss.length; i++) claimed.add(nss[i]);
    merged.push(trimmed);
  };

  if (extras) {
    for (let idx = 0, len = extras.length; idx < len; idx++) {
      appendUnique(extras[idx]);
    }
  }
  for (let idx = 0, len = preserved.length; idx < len; idx++) {
    appendUnique(preserved[idx]);
  }
  return merged;
};

/**
 * Build an XMP metadata packet describing a PDF/A document. Every Info-mirrored
 * field that is present is written into owned `rdf:Description` blocks so the
 * two metadata sources stay consistent, as required by the PDF/A standard.
 *
 * Additional `extensions` fragments are appended unchanged.
 */
export const buildPDFAMetadata = (info: XMPMetadataInfo): string => {
  const { part, level } = info.conformance;

  const dcEntries: string[] = ['<dc:format>application/pdf</dc:format>'];
  if (info.title !== undefined) {
    dcEntries.push(
      '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' +
        `${encode(info.title)}</rdf:li></rdf:Alt></dc:title>`,
    );
  }
  if (info.author !== undefined) {
    dcEntries.push(
      '<dc:creator><rdf:Seq><rdf:li>' +
        `${encode(info.author)}</rdf:li></rdf:Seq></dc:creator>`,
    );
  }
  if (info.subject !== undefined) {
    dcEntries.push(
      '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">' +
        `${encode(info.subject)}</rdf:li></rdf:Alt></dc:description>`,
    );
  }

  const xmpEntries: string[] = [];
  if (info.creator !== undefined) {
    xmpEntries.push(
      `<xmp:CreatorTool>${encode(info.creator)}</xmp:CreatorTool>`,
    );
  }
  if (info.creationDate !== undefined) {
    xmpEntries.push(
      `<xmp:CreateDate>${formatDate(info.creationDate)}</xmp:CreateDate>`,
    );
  }
  if (info.modificationDate !== undefined) {
    const modify = formatDate(info.modificationDate);
    xmpEntries.push(`<xmp:ModifyDate>${modify}</xmp:ModifyDate>`);
    xmpEntries.push(`<xmp:MetadataDate>${modify}</xmp:MetadataDate>`);
  }

  const pdfEntries: string[] = [];
  if (info.producer !== undefined) {
    pdfEntries.push(`<pdf:Producer>${encode(info.producer)}</pdf:Producer>`);
  }
  if (info.keywords !== undefined) {
    pdfEntries.push(`<pdf:Keywords>${encode(info.keywords)}</pdf:Keywords>`);
  }

  const descriptions: string[] = [
    `<rdf:Description rdf:about="" xmlns:dc="${DC_NS}">${dcEntries.join('')}` +
      '</rdf:Description>',
  ];
  if (xmpEntries.length > 0) {
    descriptions.push(
      `<rdf:Description rdf:about="" xmlns:xmp="${XMP_NS}">${xmpEntries.join('')}` +
        '</rdf:Description>',
    );
  }
  if (pdfEntries.length > 0) {
    descriptions.push(
      `<rdf:Description rdf:about="" xmlns:pdf="${PDF_NS}">${pdfEntries.join('')}` +
        '</rdf:Description>',
    );
  }
  descriptions.push(
    `<rdf:Description rdf:about="" xmlns:pdfaid="${PDFAID_NS}">` +
      `<pdfaid:part>${part}</pdfaid:part>` +
      `<pdfaid:conformance>${level}</pdfaid:conformance>` +
      '</rdf:Description>',
  );

  const extensions = info.extensions;
  if (extensions) {
    for (let idx = 0, len = extensions.length; idx < len; idx++) {
      const fragment = extensions[idx].trim();
      if (fragment.length > 0) descriptions.push(fragment);
    }
  }

  return (
    `<?xpacket begin="\uFEFF" id="${XPACKET_ID}"?>\n` +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="pdf-lib">\n' +
    `<rdf:RDF xmlns:rdf="${RDF_NS}">\n` +
    descriptions.join('\n') +
    '\n</rdf:RDF>\n' +
    '</x:xmpmeta>\n' +
    '<?xpacket end="w"?>'
  );
};
