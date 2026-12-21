import { EmbeddedFileOptions } from '../core/embedders/FileEmbedder';
import { TypeFeatures } from '../types/fontkit';

export enum ParseSpeeds {
  Fastest = Infinity,
  Fast = 1500,
  Medium = 500,
  Slow = 100,
}

export interface AttachmentOptions extends EmbeddedFileOptions {}

export interface SaveOptions {
  useObjectStreams?: boolean;
  addDefaultPage?: boolean;
  objectsPerTick?: number;
  updateFieldAppearances?: boolean;
  rewrite?: boolean;
}

export interface IncrementalSaveOptions {
  objectsPerTick?: number;
  useObjectStreams?: boolean;
}

export interface Base64SaveOptions extends SaveOptions {
  dataUri?: boolean;
}

export interface LoadOptions {
  ignoreEncryption?: boolean;
  parseSpeed?: ParseSpeeds | number;
  throwOnInvalidObject?: boolean;
  warnOnInvalidObjects?: boolean;
  updateMetadata?: boolean;
  capNumbers?: boolean;
  password?: string;
  forIncrementalUpdate?: boolean;
  /**
   * When true, [[PDFDocument.copyPages]] and [[PDFDocument.embedPages]] reuse a
   * per-source copier and merge identical stream payloads across calls (smaller
   * output). When false (the default), each call uses an isolated copier without
   * cross-call stream deduplication.
   */
  dedupeContent?: boolean;
  preserveXFA?: boolean;
  /**
   * When true (the default), a loaded document whose catalog XMP already
   * declares a supported PDF/A conformance (`pdfaid`) is managed like after
   * [[PDFDocument.convertToPDFA]]: on save, the XMP is rebuilt from the Info
   * dictionary so both stay equivalent, as PDF/A requires. When false, the
   * XMP is left as it was in the source file.
   */
  managePDFAMetadata?: boolean;
}

export interface CreateOptions {
  updateMetadata?: boolean;
  /**
   * When true, [[PDFDocument.copyPages]] and [[PDFDocument.embedPages]] reuse a
   * per-source copier and merge identical stream payloads across calls (smaller
   * output). When false (the default), each call uses an isolated copier without
   * cross-call stream deduplication.
   */
  dedupeContent?: boolean;
}

export interface EmbedFontOptions {
  subset?: boolean;
  customName?: string;
  features?: TypeFeatures;
  /**
   * For font collections (`.ttc` / `.dfont`), select a face by PostScript name.
   * Ignored for single-font files.
   */
  postscriptName?: string;
}

export interface SetTitleOptions {
  showInWindowTitleBar: boolean;
}
