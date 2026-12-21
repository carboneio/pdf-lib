import fontkit from 'fontkit';
import fs from 'fs';
import { unzlibSync } from 'fflate';
import {
  buildPDFAMetadata,
  extractForeignXmpDescriptions,
  extractUnmanagedOwnedXmpProperties,
  getDefaultSRGBProfile,
  mergeXmpExtensionFragments,
  parseConformance,
  parsePDFAConformanceFromXmp,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
  rgb,
} from '../../src/index';
import {
  readCatalogMetadataXml,
  readCatalogPDFAConformance,
} from '../../src/api/pdfa/catalogMetadata';

const ttfFont = fs.readFileSync('assets/fonts/nunito/Nunito-Regular.ttf');
const encryptedPdfBytes = fs.readFileSync('assets/pdfs/encrypted_new.pdf');

const buildDocument = async () => {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle('The <Egg> & "Ampersand"');
  pdfDoc.setAuthor('Humpty Dumpty');
  pdfDoc.setSubject('A tale');
  pdfDoc.setKeywords(['egg', 'wall']);
  pdfDoc.setCreator('pdf-lib');
  pdfDoc.setCreationDate(new Date('2026-07-28T12:00:00Z'));
  pdfDoc.setModificationDate(new Date('2026-07-28T12:00:00Z'));
  const font = await pdfDoc.embedFont(ttfFont, { subset: true });
  const page = pdfDoc.addPage([300, 200]);
  page.drawText('Hello!', {
    x: 20,
    y: 100,
    size: 24,
    font,
    color: rgb(0, 0, 0),
  });
  return pdfDoc;
};

describe('parseConformance', () => {
  it('parses supported conformance levels', () => {
    expect(parseConformance('1B')).toEqual({ part: 1, level: 'B' });
    expect(parseConformance('2B')).toEqual({ part: 2, level: 'B' });
    expect(parseConformance('2U')).toEqual({ part: 2, level: 'U' });
    expect(parseConformance('3B')).toEqual({ part: 3, level: 'B' });
    expect(parseConformance('3U')).toEqual({ part: 3, level: 'U' });
  });

  it('throws for unsupported conformance levels', () => {
    // Level "A" (tagged) conformance cannot be produced automatically.
    expect(() => parseConformance('1A' as any)).toThrow(/Unsupported/);
    expect(() => parseConformance('4B' as any)).toThrow(/Unsupported/);
    expect(() => parseConformance('1U' as any)).toThrow(/Unsupported/);
  });
});

describe('buildPDFAMetadata', () => {
  it('embeds the pdfaid part and conformance level', () => {
    const xml = buildPDFAMetadata({ conformance: { part: 3, level: 'B' } });
    expect(xml).toContain('<pdfaid:part>3</pdfaid:part>');
    expect(xml).toContain('<pdfaid:conformance>B</pdfaid:conformance>');
  });

  it('escapes XML special characters in metadata values', () => {
    const xml = buildPDFAMetadata({
      conformance: { part: 1, level: 'B' },
      title: 'A <b> & "c"',
    });
    expect(xml).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
    expect(xml).not.toContain('<b>');
  });

  it('omits fields that are not provided', () => {
    const xml = buildPDFAMetadata({ conformance: { part: 2, level: 'U' } });
    expect(xml).not.toContain('dc:title');
    expect(xml).not.toContain('xmp:CreateDate');
    expect(xml).toContain('<pdfaid:part>2</pdfaid:part>');
  });

  it('appends extension rdf:Description fragments', () => {
    const fx =
      '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
      '<fx:DocumentType>INVOICE</fx:DocumentType>' +
      '</rdf:Description>';
    const xml = buildPDFAMetadata({
      conformance: { part: 3, level: 'B' },
      extensions: [fx],
    });
    expect(xml).toContain('xmlns:fx=');
    expect(xml).toContain('<fx:DocumentType>INVOICE</fx:DocumentType>');
    expect(xml.indexOf('pdfaid:part')).toBeLessThan(xml.indexOf('xmlns:fx='));
  });
});

describe('extractUnmanagedOwnedXmpProperties', () => {
  const packet = (body: string) =>
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    body +
    '</rdf:RDF></x:xmpmeta>';

  it('keeps the properties of owned schemas that are not mirrored from Info', () => {
    const fragments = extractUnmanagedOwnedXmpProperties(
      packet(
        '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
          '<dc:format>application/pdf</dc:format>' +
          '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">T</rdf:li></rdf:Alt></dc:title>' +
          '<dc:publisher><rdf:Bag><rdf:li>P</rdf:li></rdf:Bag></dc:publisher>' +
          '<dc:language><rdf:Bag><rdf:li>fr-FR</rdf:li></rdf:Bag></dc:language>' +
          '</rdf:Description>' +
          '<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">' +
          '<pdf:Producer>LO</pdf:Producer><pdf:PDFVersion>1.7</pdf:PDFVersion>' +
          '</rdf:Description>' +
          '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">' +
          '<pdfaid:part>1</pdfaid:part><pdfaid:amd>2005</pdfaid:amd>' +
          '</rdf:Description>',
      ),
    );
    expect(fragments).toEqual([
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:publisher><rdf:Bag><rdf:li>P</rdf:li></rdf:Bag></dc:publisher>' +
        '<dc:language><rdf:Bag><rdf:li>fr-FR</rdf:li></rdf:Bag></dc:language>' +
        '</rdf:Description>',
    ]);
  });

  it('matches owned schemas by namespace URI and reads attribute properties', () => {
    const fragments = extractUnmanagedOwnedXmpProperties(
      packet(
        '<rdf:Description rdf:about="" xmlns:xap="http://ns.adobe.com/xap/1.0/" ' +
          'xap:CreatorTool="Word" xap:Label="Draft"/>',
      ),
    );
    expect(fragments).toEqual([
      '<rdf:Description rdf:about="" xmlns:xap="http://ns.adobe.com/xap/1.0/">' +
        '<xap:Label>Draft</xap:Label></rdf:Description>',
    ]);
  });

  it('keeps the owned properties of a mixed description, not its foreign ones', () => {
    const fragments = extractUnmanagedOwnedXmpProperties(
      packet(
        '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
          'xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
          '<dc:rights>R</dc:rights><fx:Version>1.0</fx:Version>' +
          '</rdf:Description>',
      ),
    );
    expect(fragments).toEqual([
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:rights>R</dc:rights></rdf:Description>',
    ]);
  });

  it('keeps a description that nests another description', () => {
    const fragments = extractUnmanagedOwnedXmpProperties(
      packet(
        '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
          '<dc:source><rdf:Description><rdf:value>S</rdf:value></rdf:Description></dc:source>' +
          '<dc:rights>R</dc:rights>' +
          '</rdf:Description>',
      ),
    );
    expect(fragments).toEqual([
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:source><rdf:Description><rdf:value>S</rdf:value></rdf:Description></dc:source>' +
        '<dc:rights>R</dc:rights></rdf:Description>',
    ]);
  });

  it('stays linear on malformed packets', () => {
    const unclosedProperties = packet(
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:a>x'.repeat(50000) +
        '</rdf:Description>',
    );
    const unclosedDescriptions = packet(
      '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">x'.repeat(
        50000,
      ),
    );
    const unclosedQuotes = packet(
      `<rdf:Description${" a:b='x".repeat(50000)}/>`,
    );
    for (const xml of [
      unclosedProperties,
      unclosedDescriptions,
      unclosedQuotes,
    ]) {
      const start = Date.now();
      extractUnmanagedOwnedXmpProperties(xml);
      extractForeignXmpDescriptions(xml);
      expect(Date.now() - start).toBeLessThan(200);
    }
  });

  it('ignores strictly foreign descriptions and undeclared prefixes', () => {
    expect(
      extractUnmanagedOwnedXmpProperties(
        packet(
          '<rdf:Description rdf:about="" xmlns:custom="urn:example:custom#">' +
            '<custom:Id>1</custom:Id></rdf:Description>' +
            '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
            '<dc:source><other:Thing>1</other:Thing></dc:source>' +
            '</rdf:Description>',
        ),
      ),
    ).toEqual([]);
  });
});

describe('extractForeignXmpDescriptions', () => {
  const ownedPacket = buildPDFAMetadata({
    conformance: { part: 3, level: 'B' },
    title: 'Hello',
  });

  const fxDescription =
    '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
    '<fx:DocumentType>INVOICE</fx:DocumentType>' +
    '<fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>' +
    '</rdf:Description>';

  const extensionSchemaDescription =
    '<rdf:Description rdf:about="" ' +
    'xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" ' +
    'xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" ' +
    'xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">' +
    '<pdfaExtension:schemas><rdf:Bag/></pdfaExtension:schemas>' +
    '</rdf:Description>';

  it('returns no foreign descriptions for an owned-only packet', () => {
    expect(extractForeignXmpDescriptions(ownedPacket)).toEqual([]);
  });

  it('extracts fx and pdfaExtension descriptions as foreign', () => {
    const xml = buildPDFAMetadata({
      conformance: { part: 3, level: 'B' },
      extensions: [fxDescription, extensionSchemaDescription],
    });
    const foreign = extractForeignXmpDescriptions(xml);
    expect(foreign).toHaveLength(2);
    expect(foreign[0]).toContain('xmlns:fx=');
    expect(foreign[1]).toContain('pdfaExtension');
  });

  it('drops mixed owned+foreign descriptions to avoid duplicate pdfaid/dc', () => {
    const mixed =
      '<rdf:Description rdf:about="" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
      'xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" ' +
      'xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
      '<pdfaid:part>3</pdfaid:part>' +
      '<dc:format>application/pdf</dc:format>' +
      '<fx:DocumentType>INVOICE</fx:DocumentType>' +
      '</rdf:Description>';
    expect(extractForeignXmpDescriptions(ownedPacket + mixed)).toEqual([]);
  });
});

describe('parsePDFAConformanceFromXmp', () => {
  it('reads pdfaid part and level', () => {
    const xml = buildPDFAMetadata({ conformance: { part: 3, level: 'U' } });
    expect(parsePDFAConformanceFromXmp(xml)).toEqual({ part: 3, level: 'U' });
  });

  it('reads Acrobat-style attribute form pdfaid', () => {
    const xml =
      '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" ' +
      'pdfaid:part="2" pdfaid:conformance="B"/>';
    expect(parsePDFAConformanceFromXmp(xml)).toEqual({ part: 2, level: 'B' });
  });

  it('returns undefined for missing or unsupported combinations', () => {
    expect(parsePDFAConformanceFromXmp('<x/>')).toBeUndefined();
    expect(
      parsePDFAConformanceFromXmp(
        '<pdfaid:part>1</pdfaid:part><pdfaid:conformance>U</pdfaid:conformance>',
      ),
    ).toBeUndefined();
  });
});

describe('mergeXmpExtensionFragments', () => {
  const fx =
    '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
    '<fx:DocumentType>INVOICE</fx:DocumentType>' +
    '</rdf:Description>';
  const fxUpdated =
    '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
    '<fx:DocumentType>ORDER</fx:DocumentType>' +
    '</rdf:Description>';
  const extensionSchema =
    '<rdf:Description rdf:about="" ' +
    'xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" ' +
    'xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" ' +
    'xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">' +
    '<pdfaExtension:schemas><rdf:Bag/></pdfaExtension:schemas>' +
    '</rdf:Description>';

  it('lets extras win over preserved fragments with the same namespace', () => {
    const merged = mergeXmpExtensionFragments(
      [fxUpdated],
      [fx, extensionSchema],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]).toContain('ORDER');
    expect(merged[0]).not.toContain('INVOICE');
    expect(merged[1]).toContain('pdfaExtension');
  });

  it('keeps preserved fragments when extras omit them', () => {
    const merged = mergeXmpExtensionFragments(undefined, [fx, extensionSchema]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toContain('xmlns:fx=');
    expect(merged[1]).toContain('pdfaExtension');
  });
});

describe('getDefaultSRGBProfile', () => {
  it('returns a valid ICC v2 sRGB profile', () => {
    const profile = getDefaultSRGBProfile();
    expect(profile).toBeInstanceOf(Uint8Array);
    expect(profile.length).toBe(3144);
    // 'acsp' signature marks a valid ICC profile.
    expect(String.fromCharCode(...profile.slice(36, 40))).toBe('acsp');
    // Profile major version 2.
    expect(profile[8]).toBe(2);
  });

  it('caches and returns the same instance', () => {
    expect(getDefaultSRGBProfile()).toBe(getDefaultSRGBProfile());
  });
});

describe('PDFDocument.convertToPDFA', () => {
  it('adds an output intent referencing an embedded ICC profile', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });

    const outputIntents = pdfDoc.catalog.lookup(
      PDFName.of('OutputIntents'),
      PDFArray,
    );
    expect(outputIntents.size()).toBe(1);
    const intent = outputIntents.lookup(0, PDFDict);
    expect(intent.lookup(PDFName.of('S'))).toBe(PDFName.of('GTS_PDFA1'));
    const profile = intent.lookup(
      PDFName.of('DestOutputProfile'),
    ) as PDFRawStream;
    expect(profile.dict.lookup(PDFName.of('N'), PDFNumber).asNumber()).toBe(3);
    expect(profile.dict.lookup(PDFName.of('Filter'))).toBe(
      PDFName.of('FlateDecode'),
    );
    const inflated = unzlibSync(profile.asUint8Array());
    expect(inflated.length).toBe(3144);
    expect(inflated).toEqual(getDefaultSRGBProfile());
  });

  it('adds an uncompressed XMP metadata stream to the catalog', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });

    const metadata = pdfDoc.catalog.lookup(
      PDFName.of('Metadata'),
    ) as PDFRawStream;
    expect(metadata.dict.lookup(PDFName.of('Type'))).toBe(
      PDFName.of('Metadata'),
    );
    expect(metadata.dict.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('XML'));
    // Must be uncompressed so it is readable without parsing the PDF.
    expect(metadata.dict.lookup(PDFName.of('Filter'))).toBeUndefined();
    const xml = Buffer.from(metadata.asUint8Array()).toString('utf8');
    expect(xml).toContain('<pdfaid:part>3</pdfaid:part>');
    // Info dict values are mirrored into the XMP packet.
    expect(xml).toContain('Humpty Dumpty');
    expect(xml).toContain('A tale');
  });

  it('encodes the XMP metadata stream as UTF-8', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.setTitle('Müller & Cie — Größenänderung');
    pdfDoc.convertToPDFA({ conformance: '3B' });

    const metadata = pdfDoc.catalog.lookup(
      PDFName.of('Metadata'),
    ) as PDFRawStream;
    const bytes = metadata.asUint8Array();

    // The U+FEFF in the xpacket's begin marker is encoded as a UTF-8 byte
    // order mark (EF BB BF), not the raw low byte (0xFF) that a per-char
    // encoding would have produced.
    const bom = bytes.indexOf(0xef);
    expect(bom).toBeGreaterThanOrEqual(0);
    expect(Array.from(bytes.slice(bom, bom + 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes).not.toContain(0xff);

    // Non-ASCII metadata survives the round trip through the stream.
    const xml = Buffer.from(bytes).toString('utf8');
    expect(xml).toContain('Müller &amp; Cie — Größenänderung');
  });

  it('adds a document ID to the trailer', async () => {
    const pdfDoc = await buildDocument();
    expect(
      pdfDoc.context.lookup(pdfDoc.context.trailerInfo.ID),
    ).toBeUndefined();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    const id = pdfDoc.context.lookup(pdfDoc.context.trailerInfo.ID, PDFArray);
    expect(id.size()).toBe(2);
    expect(id.lookup(0)).toBe(id.lookup(1));
  });

  it('preserves an existing document ID', async () => {
    const pdfDoc = await buildDocument();
    const existing = PDFString.of('preexisting-id');
    pdfDoc.context.trailerInfo.ID = pdfDoc.context.obj([existing, existing]);
    pdfDoc.convertToPDFA({ conformance: '3B' });
    const id = pdfDoc.context.lookup(pdfDoc.context.trailerInfo.ID, PDFArray);
    expect(id.lookup(0, PDFString).asString()).toBe('preexisting-id');
  });

  it('sets the PDF version to 1.4 for part 1 and 1.7 for parts 2 and 3', async () => {
    const doc1 = await buildDocument();
    doc1.convertToPDFA({ conformance: '1B' });
    expect(doc1.context.header.getVersionString()).toBe('1.4');

    const doc2 = await buildDocument();
    doc2.convertToPDFA({ conformance: '2B' });
    expect(doc2.context.header.getVersionString()).toBe('1.7');
  });

  it('never uses object streams for PDF/A-1, even when rewriting', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '1B' });
    const bytes = await pdfDoc.save({ rewrite: true });
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).not.toContain('/ObjStm');
    expect(text).toContain('%PDF-1.4');
  });

  it('accepts a custom ICC profile and color component count', async () => {
    const pdfDoc = await buildDocument();
    const custom = getDefaultSRGBProfile();
    pdfDoc.convertToPDFA({
      conformance: '3B',
      iccProfile: custom,
      colorComponents: 3,
      outputConditionIdentifier: 'Custom RGB',
    });
    const outputIntents = pdfDoc.catalog.lookup(
      PDFName.of('OutputIntents'),
      PDFArray,
    );
    const intent = outputIntents.lookup(0, PDFDict);
    expect(
      intent
        .lookup(PDFName.of('OutputConditionIdentifier'), PDFString)
        .asString(),
    ).toBe('Custom RGB');
  });

  it('throws for unsupported conformance levels', async () => {
    const pdfDoc = await buildDocument();
    expect(() => pdfDoc.convertToPDFA({ conformance: '1A' as any })).toThrow(
      /Unsupported/,
    );
  });

  it('throws when the document is encrypted', async () => {
    const pdfDoc = await PDFDocument.load(encryptedPdfBytes, {
      ignoreEncryption: true,
    });
    expect(() => pdfDoc.convertToPDFA({ conformance: '3B' })).toThrow(
      /must not be encrypted/,
    );
  });

  it('throws when encrypting a document after conversion', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    expect(() => pdfDoc.encrypt({ userPassword: 'secret' })).toThrow(
      /Cannot encrypt a PDF\/A document/,
    );
  });

  it('validates the option types', async () => {
    const pdfDoc = await buildDocument();
    expect(() =>
      pdfDoc.convertToPDFA({ iccProfile: 'not-bytes' as any }),
    ).toThrow(/options\.iccProfile/);
    expect(() => pdfDoc.convertToPDFA({ colorComponents: 2 as any })).toThrow(
      /options\.colorComponents/,
    );
    expect(() =>
      pdfDoc.convertToPDFA({ outputConditionIdentifier: 5 as any }),
    ).toThrow(/options\.outputConditionIdentifier/);
  });

  it('generates a 16-byte hexadecimal document ID', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    const id = pdfDoc.context.lookup(pdfDoc.context.trailerInfo.ID, PDFArray);
    const value = (id.lookup(0) as PDFHexString).asBytes();
    expect(value.length).toBe(16);
  });

  it('refreshes XMP metadata on save after Info dict changes', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    pdfDoc.setTitle('Updated Title After Conversion');

    await pdfDoc.save();

    const metadata = pdfDoc.catalog.lookup(
      PDFName.of('Metadata'),
    ) as PDFRawStream;
    const xml = Buffer.from(metadata.asUint8Array()).toString('utf8');
    expect(xml).toContain('Updated Title After Conversion');
    expect(xml).not.toContain('The &lt;Egg&gt;');
  });

  it('accepts one-shot XMP extensions and preserves them across save', async () => {
    const fx =
      '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
      '<fx:DocumentType>INVOICE</fx:DocumentType>' +
      '<fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>' +
      '<fx:Version>1.0</fx:Version>' +
      '<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>' +
      '</rdf:Description>';

    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B', extensions: [fx] });

    pdfDoc.setTitle('New Title After fx Inject');
    await pdfDoc.save();

    const metadata = pdfDoc.catalog.lookup(
      PDFName.of('Metadata'),
    ) as PDFRawStream;
    const xml = Buffer.from(metadata.asUint8Array()).toString('utf8');
    expect(xml).toContain('New Title After fx Inject');
    expect(xml).toContain('<fx:DocumentType>INVOICE</fx:DocumentType>');
    expect(xml).toContain(
      '<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>',
    );
    expect(xml).toContain('<pdfaid:part>3</pdfaid:part>');
    // Extensions are preserved once, not duplicated on each save.
    expect(xml.match(/xmlns:fx=/g)).toHaveLength(1);
  });

  it('does not duplicate XMP extensions on repeated convertToPDFA', async () => {
    const fx =
      '<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">' +
      '<fx:DocumentType>INVOICE</fx:DocumentType>' +
      '</rdf:Description>';

    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B', extensions: [fx] });
    pdfDoc.convertToPDFA({ conformance: '3B', extensions: [fx] });

    const metadata = pdfDoc.catalog.lookup(
      PDFName.of('Metadata'),
    ) as PDFRawStream;
    const xml = Buffer.from(metadata.asUint8Array()).toString('utf8');
    expect(xml.match(/xmlns:fx=/g)).toHaveLength(1);
  });

  it('reuses the catalog Metadata ref across saves', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    const firstRef = pdfDoc.catalog.get(PDFName.of('Metadata'));
    expect(firstRef).toBeInstanceOf(PDFRef);

    pdfDoc.setTitle('After first save');
    await pdfDoc.save();
    const secondRef = pdfDoc.catalog.get(PDFName.of('Metadata'));
    expect(secondRef).toBe(firstRef);

    pdfDoc.setTitle('After second save');
    await pdfDoc.save();
    expect(pdfDoc.catalog.get(PDFName.of('Metadata'))).toBe(firstRef);
  });

  it('does not reinstall OutputIntent on a second convert without ICC options', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3B' });
    const firstIntents = pdfDoc.catalog.get(PDFName.of('OutputIntents'));

    pdfDoc.convertToPDFA({ conformance: '3U' });
    expect(pdfDoc.catalog.get(PDFName.of('OutputIntents'))).toBe(firstIntents);
    expect(readCatalogPDFAConformance(pdfDoc.catalog)).toEqual({
      part: 3,
      level: 'U',
    });
  });

  it('throws when forcing object streams on a PDF/A-1 document', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '1B' });
    await expect(pdfDoc.save({ useObjectStreams: true })).rejects.toThrow(
      /PDF\/A-1 forbids object/,
    );
  });

  it('reads PDF/A conformance from catalog XMP after load', async () => {
    const pdfDoc = await buildDocument();
    pdfDoc.convertToPDFA({ conformance: '3U' });
    const bytes = await pdfDoc.save();

    const loaded = await PDFDocument.load(bytes);
    expect(readCatalogPDFAConformance(loaded.catalog)).toEqual({
      part: 3,
      level: 'U',
    });

    const intents = loaded.catalog.get(PDFName.of('OutputIntents'));
    loaded.convertToPDFA({ conformance: '3U' });
    expect(loaded.catalog.get(PDFName.of('OutputIntents'))).toBe(intents);
    expect(readCatalogPDFAConformance(loaded.catalog)).toEqual({
      part: 3,
      level: 'U',
    });
  });
});

describe('loading a PDF/A file written by another tool', () => {
  const customDescription =
    '<rdf:Description rdf:about="" xmlns:custom="urn:example:custom#">' +
    '<custom:Id>42</custom:Id>' +
    '</rdf:Description>';

  // Same layout as the XMP LibreOffice writes: one rdf:Description per schema.
  const buildExternalPDFA = async (
    pdfaid = '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">' +
      '<pdfaid:part>1</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>' +
      '</rdf:Description>\n',
  ) => {
    const pdfDoc = await PDFDocument.create({ updateMetadata: false });
    pdfDoc.addPage([300, 200]);
    pdfDoc.setCreator('Writer');
    pdfDoc.setProducer('LibreOffice 26.2.7.1');
    pdfDoc.setCreationDate(new Date('2026-12-21T15:00:00Z'));
    pdfDoc.setModificationDate(new Date('2026-12-21T15:00:00Z'));
    const xml =
      '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n' +
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n' +
      pdfaid +
      '<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">' +
      '<pdf:Producer>LibreOffice 26.2.7.1</pdf:Producer>' +
      '</rdf:Description>\n' +
      '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">' +
      '<xmp:CreatorTool>Writer</xmp:CreatorTool>' +
      '<xmp:CreateDate>2026-12-21T16:00:00+01:00</xmp:CreateDate>' +
      '<xmp:ModifyDate>2026-12-21T16:00:00+01:00</xmp:ModifyDate>' +
      '</rdf:Description>\n' +
      '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      '<dc:format>application/pdf</dc:format>' +
      '<dc:publisher><rdf:Bag><rdf:li>Carbone &amp; Co</rdf:li></rdf:Bag></dc:publisher>' +
      '</rdf:Description>\n' +
      customDescription +
      '\n</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';
    const stream = pdfDoc.context.stream(xml, {
      Type: 'Metadata',
      Subtype: 'XML',
    });
    pdfDoc.catalog.set(PDFName.of('Metadata'), pdfDoc.context.register(stream));
    return pdfDoc.save({ useObjectStreams: false });
  };

  const xmpDate = (date: Date) => `${date.toISOString().split('.')[0]}Z`;

  it('rewrites the XMP from the Info dictionary on save', async () => {
    const pdfDoc = await PDFDocument.load(await buildExternalPDFA());
    const other = await PDFDocument.create();
    other.addPage([300, 200]);
    const pages = await pdfDoc.copyPages(other, other.getPageIndices());
    pages.forEach((page) => pdfDoc.addPage(page));
    pdfDoc.setCreator('Carbone v5');
    pdfDoc.setProducer('Carbone v5');

    const bytes = await pdfDoc.save();
    const saved = await PDFDocument.load(bytes, { updateMetadata: false });
    const xml = readCatalogMetadataXml(saved.catalog)!;

    expect(saved.getCreator()).toBe('Carbone v5');
    expect(saved.getProducer()).toBe('Carbone v5');
    expect(xml).toContain('<xmp:CreatorTool>Carbone v5</xmp:CreatorTool>');
    expect(xml).toContain('<pdf:Producer>Carbone v5</pdf:Producer>');
    expect(xml).toContain(
      `<xmp:ModifyDate>${xmpDate(saved.getModificationDate()!)}</xmp:ModifyDate>`,
    );
    expect(xml).toContain(
      `<xmp:CreateDate>${xmpDate(saved.getCreationDate()!)}</xmp:CreateDate>`,
    );
    expect(xml).not.toContain('LibreOffice');
    expect(xml).not.toContain('Writer');
    expect(xml).toContain(customDescription);
    expect(xml).toContain(
      '<dc:publisher><rdf:Bag><rdf:li>Carbone &amp; Co</rdf:li></rdf:Bag></dc:publisher>',
    );
    expect(xml.match(/<dc:format>/g)).toHaveLength(1);
    expect(readCatalogPDFAConformance(saved.catalog)).toEqual({
      part: 1,
      level: 'B',
    });
    expect(saved.getPageCount()).toBe(2);
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('/ObjStm');
  });

  it('reads pdfaid written as attributes', async () => {
    const pdfDoc = await PDFDocument.load(
      await buildExternalPDFA(
        '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" ' +
          'pdfaid:part="2" pdfaid:conformance="B"/>\n',
      ),
    );
    pdfDoc.setProducer('Carbone v5');
    const saved = await PDFDocument.load(await pdfDoc.save());
    const xml = readCatalogMetadataXml(saved.catalog)!;
    expect(xml).toContain('<pdf:Producer>Carbone v5</pdf:Producer>');
    expect(xml).toContain('<pdfaid:part>2</pdfaid:part>');
  });

  it('keeps the XMP unchanged with managePDFAMetadata: false', async () => {
    const pdfDoc = await PDFDocument.load(await buildExternalPDFA(), {
      managePDFAMetadata: false,
    });
    pdfDoc.setProducer('Carbone v5');
    const saved = await PDFDocument.load(await pdfDoc.save());
    const xml = readCatalogMetadataXml(saved.catalog)!;
    expect(xml).toContain('<pdf:Producer>LibreOffice 26.2.7.1</pdf:Producer>');
    expect(xml).not.toContain('Carbone v5');
  });

  it('keeps the XMP of a file that does not claim PDF/A', async () => {
    const pdfDoc = await PDFDocument.load(await buildExternalPDFA(''));
    pdfDoc.setProducer('Carbone v5');
    const saved = await PDFDocument.load(await pdfDoc.save());
    const xml = readCatalogMetadataXml(saved.catalog)!;
    expect(xml).toContain('<pdf:Producer>LibreOffice 26.2.7.1</pdf:Producer>');
    expect(xml).not.toContain('Carbone v5');
  });

  it('validates the option type', async () => {
    const bytes = await buildExternalPDFA();
    await expect(
      PDFDocument.load(bytes, { managePDFAMetadata: 'yes' as any }),
    ).rejects.toThrow(/managePDFAMetadata/);
  });
});
