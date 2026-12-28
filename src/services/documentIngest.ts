import type { UploadedDocument } from '../types';
import { extractTextFromPdfWithPages } from './fileService';

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
export const MAX_STORED_TEXT = 1_000_000;

export const UPLOAD_ACCEPT =
  '.pdf,.txt,.text,.md,.markdown,.csv,.tsv,.json,.xml,.html,.htm,.rtf,.log,.doc,.docx,.odt,.xls,.xlsx,.ods,.ppt,.pptx,.odp,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/heic,image/heif,application/pdf,text/*';

const EXTENSION_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  text: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  rtf: 'application/rtf',
  log: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odp: 'application/vnd.oasis.opendocument.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
};

const OFFICE_MIMES = new Set([
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.presentation',
]);

const TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/tab-separated-values',
  'application/json',
  'application/xml',
  'text/xml',
  'text/html',
  'application/rtf',
  'text/rtf',
]);

export const normalizeMimeType = (mimeType: string): string =>
  (mimeType || '').split(';')[0].trim().toLowerCase();

const extensionOf = (name: string): string => {
  const match = /\.([a-z0-9]+)$/i.exec(name || '');
  return match ? match[1].toLowerCase() : '';
};

export const detectDocumentMime = (name: string, mimeType?: string): string => {
  const fromExtension = EXTENSION_MIME[extensionOf(name)];
  if (fromExtension) return fromExtension;
  return normalizeMimeType(mimeType || '') || 'application/octet-stream';
};

export const isSupportedUpload = (name: string, mimeType: string): boolean => {
  if (EXTENSION_MIME[extensionOf(name)]) return true;
  const mime = normalizeMimeType(mimeType);
  if (!mime) return false;
  return (
    mime === 'application/pdf' ||
    OFFICE_MIMES.has(mime) ||
    TEXT_MIMES.has(mime) ||
    mime.startsWith('text/') ||
    /^image\/(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(mime)
  );
};

export const isImageMimeType = (mimeType: string): boolean =>
  /^image\/(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(normalizeMimeType(mimeType));

export const isPdfMimeType = (mimeType: string): boolean => normalizeMimeType(mimeType) === 'application/pdf';

export const isOfficeMimeType = (mimeType: string): boolean => OFFICE_MIMES.has(normalizeMimeType(mimeType));

export const isTextLikeMimeType = (mimeType: string): boolean => {
  const mime = normalizeMimeType(mimeType);
  return TEXT_MIMES.has(mime) || mime.startsWith('text/');
};

export const uploadedDocumentTypeLabel = (doc: Pick<UploadedDocument, 'mimeType' | 'name'>): string => {
  const mime = normalizeMimeType(doc.mimeType);
  if (mime === 'application/pdf') return 'PDF';
  if (isImageMimeType(mime)) return 'Image';
  if (mime.includes('spreadsheet') || mime === 'application/vnd.ms-excel' || isSpreadsheetExtension(extensionOf(doc.name))) {
    return 'Spreadsheet';
  }
  if (mime.includes('presentation') || mime === 'application/vnd.ms-powerpoint' || isPresentationExtension(extensionOf(doc.name))) {
    return 'Presentation';
  }
  if (mime.includes('word') || mime === 'application/vnd.oasis.opendocument.text' || extensionOf(doc.name) === 'rtf') {
    return 'Word document';
  }
  if (isTextLikeMimeType(mime)) return 'Text';
  return 'Document';
};

const isSpreadsheetExtension = (ext: string): boolean => ['xls', 'xlsx', 'ods', 'csv', 'tsv'].includes(ext);
const isPresentationExtension = (ext: string): boolean => ['ppt', 'pptx', 'odp'].includes(ext);

export const formatFileSize = (bytes: number): string => {
  if (!bytes || bytes < 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const uploadedDocumentDataUrl = (doc: Pick<UploadedDocument, 'mimeType' | 'data'>): string =>
  `data:${normalizeMimeType(doc.mimeType) || 'application/octet-stream'};base64,${doc.data}`;

export const blobFromBase64 = (data: string, mimeType: string): Blob => {
  const binary = atob(data || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: normalizeMimeType(mimeType) || 'application/octet-stream' });
};

interface ZipEntry {
  method: number;
  dataOffset: number;
  compressedSize: number;
}

const readZipEntries = (bytes: Uint8Array): Map<string, ZipEntry> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This is not a valid Office/ZIP document.');

  const entryCount = u16(eocd + 10);
  let offset = u32(eocd + 16);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();

  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > bytes.length || u32(offset) !== 0x02014b50) break;
    const method = u16(offset + 10);
    const compressedSize = u32(offset + 20);
    const nameLength = u16(offset + 28);
    const extraLength = u16(offset + 30);
    const commentLength = u16(offset + 32);
    const localOffset = u32(offset + 42);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

    if (localOffset + 30 <= bytes.length && u32(localOffset) === 0x04034b50) {
      const localNameLength = u16(localOffset + 26);
      const localExtraLength = u16(localOffset + 28);
      const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
      if (dataOffset + compressedSize <= bytes.length) {
        entries.set(name, { method, dataOffset, compressedSize });
      }
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

const readZipEntry = async (bytes: Uint8Array, entry: ZipEntry | undefined): Promise<Uint8Array> => {
  if (!entry) return new Uint8Array();
  const slice = bytes.slice(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return slice;
  if (entry.method === 8) {
    const DecompressionStreamCtor = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream }).DecompressionStream;
    if (!DecompressionStreamCtor) {
      throw new Error('This browser cannot unpack compressed Office files. Please update the browser.');
    }
    const stream = new Blob([slice]).stream().pipeThrough(new DecompressionStreamCtor('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error(`Unsupported Office compression method (${entry.method}).`);
};

const zipText = async (bytes: Uint8Array, entries: Map<string, ZipEntry>, path: string): Promise<string> => {
  const entry = entries.get(path);
  if (!entry) return '';
  return new TextDecoder().decode(await readZipEntry(bytes, entry));
};

export const decodeXmlEntities = (value: string): string =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    })
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (match, entity) => {
      if (entity === 'amp') return '&';
      if (entity === 'lt') return '<';
      if (entity === 'gt') return '>';
      if (entity === 'quot') return '"';
      if (entity === 'apos') return "'";
      if (entity === 'nbsp') return ' ';
      return match;
    });

const cleanExtractedText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const capStoredText = (text: string): string => {
  if (text.length <= MAX_STORED_TEXT) return text;
  return `${text.slice(0, MAX_STORED_TEXT)}\n\n[Text truncated after ${MAX_STORED_TEXT.toLocaleString()} characters.]`;
};

const extractDocx = async (bytes: Uint8Array, entries: Map<string, ZipEntry>): Promise<string> => {
  const xml = await zipText(bytes, entries, 'word/document.xml');
  if (!xml) return '';
  const stripped = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<[^>]+>/g, '');
  return cleanExtractedText(decodeXmlEntities(stripped));
};

const extractPptx = async (bytes: Uint8Array, entries: Map<string, ZipEntry>): Promise<string> => {
  const slides = [...entries.keys()]
    .filter((key) => /^ppt\/slides\/slide\d+\.xml$/i.test(key))
    .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/i.exec(b)?.[1] || 0));
  const parts: string[] = [];
  let index = 1;
  for (const slide of slides) {
    const xml = await zipText(bytes, entries, slide);
    const body = cleanExtractedText(
      decodeXmlEntities(
        xml
          .replace(/<a:br\b[^>]*\/>/g, '\n')
          .replace(/<\/a:p>/g, '\n')
          .replace(/<[^>]+>/g, '')
      )
    );
    parts.push(`--- Slide ${index} ---\n${body}`);
    index += 1;
  }
  return parts.join('\n\n').trim();
};

const extractXlsx = async (bytes: Uint8Array, entries: Map<string, ZipEntry>): Promise<string> => {
  const sharedStrings: string[] = [];
  const sharedXml = await zipText(bytes, entries, 'xl/sharedStrings.xml');
  if (sharedXml) {
    for (const si of sharedXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || []) {
      const text = (si.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [])
        .map((piece) => decodeXmlEntities(piece.replace(/<[^>]+>/g, '')))
        .join('');
      sharedStrings.push(text);
    }
  }

  const relTargets = new Map<string, string>();
  const relsXml = await zipText(bytes, entries, 'xl/_rels/workbook.xml.rels');
  for (const rel of relsXml.match(/<Relationship\b[^>]*\/?>/g) || []) {
    const id = /\bId="([^"]+)"/.exec(rel)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(rel)?.[1];
    if (!id || !target) continue;
    const normalized = target.replace(/^\/+/, '');
    relTargets.set(id, normalized.startsWith('xl/') ? normalized : `xl/${normalized.replace(/^xl\//, '')}`);
  }

  const sheetMeta: { name: string; path: string }[] = [];
  const workbookXml = await zipText(bytes, entries, 'xl/workbook.xml');
  for (const sheet of workbookXml.match(/<sheet\b[^>]*\/?>/g) || []) {
    const name = decodeXmlEntities(/\bname="([^"]+)"/.exec(sheet)?.[1] || '');
    const relId = /\br:id="([^"]+)"/.exec(sheet)?.[1];
    const path = relId ? relTargets.get(relId) : '';
    if (path && entries.has(path)) sheetMeta.push({ name, path });
  }
  if (sheetMeta.length === 0) {
    [...entries.keys()]
      .filter((key) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(key))
      .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/i.exec(b)?.[1] || 0))
      .forEach((path, index) => sheetMeta.push({ name: `Sheet ${index + 1}`, path }));
  }

  const sections: string[] = [];
  for (const sheet of sheetMeta) {
    const xml = await zipText(bytes, entries, sheet.path);
    if (!xml) continue;
    const rows = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
    const lines: string[] = [];
    for (const row of rows) {
      const cells = row.match(/<c\b[^>]*>[\s\S]*?<\/c>|<c\b[^>]*\/>/g) || [];
      const values = cells.map((cell) => {
        const type = /\bt="([^"]+)"/.exec(cell)?.[1] || '';
        if (type === 'inlineStr') {
          return (cell.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [])
            .map((piece) => decodeXmlEntities(piece.replace(/<[^>]+>/g, '')))
            .join('');
        }
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cell)?.[1];
        const value = raw === undefined ? '' : decodeXmlEntities(raw);
        if (type === 's') return sharedStrings[Number(value)] ?? '';
        if (type === 'b') return value === '1' ? 'TRUE' : value === '0' ? 'FALSE' : '';
        return value;
      });
      while (values.length > 0 && values[values.length - 1] === '') values.pop();
      if (values.length > 0) lines.push(values.join('\t'));
    }
    if (lines.length > 0) sections.push(`--- ${sheet.name || 'Sheet'} ---\n${lines.join('\n')}`);
  }
  return sections.join('\n\n').trim();
};

const extractOdf = async (bytes: Uint8Array, entries: Map<string, ZipEntry>): Promise<string> => {
  const xml = await zipText(bytes, entries, 'content.xml');
  if (!xml) return '';
  const stripped = xml
    .replace(/<text:tab\b[^>]*\/>/g, '\t')
    .replace(/<text:line-break\b[^>]*\/>/g, '\n')
    .replace(/<\/text:p>/g, '\n')
    .replace(/<\/text:h>/g, '\n')
    .replace(/<\/table:table-cell>/g, '\t')
    .replace(/<\/table:table-row>/g, '\n')
    .replace(/<[^>]+>/g, '');
  return cleanExtractedText(decodeXmlEntities(stripped));
};

const extractRtf = (text: string): string => {
  let value = text
    .replace(/\\par[d]?\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-f]{2})/gi, (match, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (match, num) => String.fromCharCode((Number(num) + 65536) % 65536))
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\{\\[^{}]*\}/g, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '');
  value = cleanExtractedText(value);
  return value;
};

export interface ExtractedUpload {
  text: string;
  pageCount?: number;
}

export const extractUploadedContent = async (
  name: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<ExtractedUpload> => {
  const mime = detectDocumentMime(name, mimeType);
  const ext = extensionOf(name);

  if (isImageMimeType(mime)) return { text: '' };

  try {
    if (isPdfMimeType(mime)) {
      const result = await extractTextFromPdfWithPages(bytes);
      return { text: capStoredText(result.text || ''), pageCount: result.pageCount };
    }

    if (['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'].includes(ext)) {
      const entries = readZipEntries(bytes);
      let text = '';
      if (ext === 'docx') text = await extractDocx(bytes, entries);
      else if (ext === 'xlsx') text = await extractXlsx(bytes, entries);
      else if (ext === 'pptx') text = await extractPptx(bytes, entries);
      else text = await extractOdf(bytes, entries);
      return { text: capStoredText(text) };
    }

    if (isTextLikeMimeType(mime)) {
      const raw = new TextDecoder().decode(bytes);
      if (ext === 'rtf' || mime === 'application/rtf' || mime === 'text/rtf') {
        return { text: capStoredText(extractRtf(raw)) };
      }
      if (ext === 'html' || ext === 'htm' || mime === 'text/html') {
        const html = raw
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
          .replace(/<\/(td|th)>/gi, '\t')
          .replace(/<[^>]+>/g, '');
        return { text: capStoredText(cleanExtractedText(decodeXmlEntities(html))) };
      }
      return { text: capStoredText(cleanExtractedText(raw)) };
    }
  } catch {
    return { text: '' };
  }

  return { text: '' };
};
