import type { PageDoc, UploadedDocument } from '../types';
import { blobFromBase64, isImageMimeType, isPdfMimeType } from './documentIngest';
import { downloadBlob } from './fileService';
import { getPageMetrics } from './pageDocSizes';

export type ExportFormat = 'pdf' | 'docx' | 'txt' | 'md' | 'html' | 'rtf';

export const PAGE_DOC_EXPORT_FORMATS: ExportFormat[] = ['pdf', 'docx', 'txt', 'md', 'html', 'rtf'];

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  pdf: 'PDF document (.pdf)',
  docx: 'Word document (.docx)',
  txt: 'Plain text (.txt)',
  md: 'Markdown (.md)',
  html: 'HTML document (.html)',
  rtf: 'Rich text (.rtf)',
};

const EXTENSIONS: Record<ExportFormat, string> = {
  pdf: 'pdf',
  docx: 'docx',
  txt: 'txt',
  md: 'md',
  html: 'html',
  rtf: 'rtf',
};

export interface BuiltExport {
  blob: Blob;
  filename: string;
}

interface ExportDocument {
  title: string;
  pages: string[];
  widthMm: number;
  heightMm: number;
}

const encoder = new TextEncoder();

const concatBytes = (parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
};

const textBytes = (value: string): Uint8Array => encoder.encode(value);

const safeFileName = (value: string): string => {
  const cleaned = (value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'document';
};

const baseName = (value: string): string => {
  const withoutExt = (value || '').replace(/\.[^.]+$/, '');
  return safeFileName(withoutExt || value || 'document');
};

const normalizeNewlines = (value: string): string => value.replace(/\r\n?/g, '\n');

const base64ToBytes = (base64: string): Uint8Array => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const dataUrlToBytes = (dataUrl: string): Uint8Array =>
  base64ToBytes(dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl);

const pageDocExportDocument = (doc: PageDoc): ExportDocument => {
  const metrics = getPageMetrics(doc);
  const pages = doc.pages.map((page) => {
    const objects = Array.isArray(page.content?.objects) ? (page.content.objects as Array<Record<string, unknown>>) : [];
    const textObjects = objects
      .map((obj) => ({
        left: Number(obj.left) || 0,
        top: Number(obj.top) || 0,
        text: typeof obj.text === 'string' ? obj.text.replace(/\r\n?/g, '\n').trim() : '',
      }))
      .filter((item) => item.text)
      .sort((a, b) => a.top - b.top || a.left - b.left);
    const rows: Array<{ top: number; text: string }> = [];
    for (const item of textObjects) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.top - item.top) <= 4) last.text += `  ${item.text}`;
      else rows.push({ top: item.top, text: item.text });
    }
    return rows.map((row) => row.text).join('\n\n');
  });
  return { title: (doc.title || '').trim(), pages, widthMm: metrics.widthMm, heightMm: metrics.heightMm };
};

const uploadedExportDocument = (doc: UploadedDocument): ExportDocument => ({
  title: '',
  pages: [normalizeNewlines(doc.extractedText || '')],
  widthMm: 210,
  heightMm: 297,
});

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] || char);

const escapeXml = (value: string): string =>
  escapeHtml(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const escapeMarkdownHeading = (value: string): string => value.replace(/#/g, '\\#');

const hasAnyText = (doc: ExportDocument): boolean =>
  !!doc.title.trim() || doc.pages.some((page) => page.trim().length > 0);

const buildTxt = (doc: ExportDocument): string => {
  const parts: string[] = [];
  if (doc.title.trim()) parts.push(doc.title.trim());
  for (const page of doc.pages) {
    if (page.trim()) parts.push(page.trim());
  }
  return parts.join('\n\n') + '\n';
};

const buildMarkdown = (doc: ExportDocument): string => {
  const parts: string[] = [];
  if (doc.title.trim()) parts.push(`# ${escapeMarkdownHeading(doc.title.trim())}`);
  const nonEmptyPages = doc.pages.filter((page) => page.trim().length > 0);
  if (nonEmptyPages.length > 0) {
    parts.push(nonEmptyPages.map((page) => page.trim()).join('\n\n---\n\n'));
  }
  return parts.join('\n\n') + '\n';
};

const paragraphsToHtml = (text: string): string => {
  const blocks = normalizeNewlines(text)
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return blocks.map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`).join('\n');
};

const buildHtml = (doc: ExportDocument): string => {
  const title = doc.title.trim() || 'Document';
  const sections = doc.pages
    .map((page) => `<section class="page">\n${paragraphsToHtml(page)}\n</section>`)
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; padding: 32px; background: #f1f5f9; color: #0f172a; font-family: Georgia, 'Times New Roman', serif; line-height: 1.6; }
  main { max-width: 820px; margin: 0 auto; }
  h1 { margin: 0 0 24px; font-family: Arial, Helvetica, sans-serif; font-size: 28px; }
  .page { background: #ffffff; padding: 48px; margin: 0 0 24px; box-shadow: 0 1px 4px rgba(15, 23, 42, 0.15); }
  p { margin: 0 0 1em; }
  @media print { body { background: #ffffff; padding: 0; } main { max-width: none; } .page { box-shadow: none; margin: 0; page-break-after: always; } .page:last-child { page-break-after: auto; } }
</style>
</head>
<body>
<main>
${doc.title.trim() ? `<h1>${escapeHtml(doc.title.trim())}</h1>\n` : ''}${sections}
</main>
</body>
</html>
`;
};

const rtfEscape = (value: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (char === '\r') continue;
    if (char === '\n') {
      out += '\\line ';
      continue;
    }
    if (char === '\\' || char === '{' || char === '}') {
      out += `\\${char}`;
      continue;
    }
    const code = value.charCodeAt(i);
    if (code >= 32 && code <= 126) out += char;
    else out += `\\u${code > 32767 ? code - 65536 : code}?`;
  }
  return out;
};

const buildRtf = (doc: ExportDocument): string => {
  let body = '';
  if (doc.title.trim()) body += `\\fs36\\b ${rtfEscape(doc.title.trim())}\\b0\\fs22\\par\n`;
  doc.pages.forEach((page, index) => {
    if (index > 0) body += '\\page\n';
    const lines = normalizeNewlines(page).split('\n');
    for (const line of lines) body += `${rtfEscape(line)}\\par\n`;
  });
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}}\\fs22\n${body}}`;
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let j = 0; j < 8; j += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const makeZip = (files: Array<{ name: string; data: Uint8Array }>): Uint8Array => {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;

  for (const file of files) {
    const nameBytes = textBytes(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(local.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true);
    ldv.setUint16(8, 0, true);
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0x0021, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    localParts.push(local, file.data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(central.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0x0021, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    centralSize += central.length;

    offset += local.length + size;
  }

  const end = new Uint8Array(22);
  const edv = new DataView(end.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, files.length, true);
  edv.setUint16(10, files.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);

  return concatBytes([...localParts, ...centralParts, end]);
};

const buildDocx = (doc: ExportDocument): Uint8Array => {
  const paragraphs: string[] = [];
  const paragraph = (text: string, options: { bold?: boolean; size?: number; pageBreak?: boolean } = {}): string => {
    if (options.pageBreak) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (!text) return '<w:p/>';
    const props = options.bold || options.size
      ? `<w:rPr>${options.bold ? '<w:b/>' : ''}${options.size ? `<w:sz w:val="${options.size}"/><w:szCs w:val="${options.size}"/>` : ''}</w:rPr>`
      : '';
    return `<w:p><w:r>${props}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
  };

  if (doc.title.trim()) {
    paragraphs.push(paragraph(doc.title.trim(), { bold: true, size: 36 }));
    if (doc.pages.some((page) => page.trim())) paragraphs.push(paragraph(''));
  }
  doc.pages.forEach((page, index) => {
    if (index > 0) paragraphs.push(paragraph('', { pageBreak: true }));
    const lines = normalizeNewlines(page).split('\n');
    for (const line of lines) paragraphs.push(paragraph(line));
    if (lines.length === 0) paragraphs.push(paragraph(''));
  });

  const pageWidth = Math.round(doc.widthMm * 56.6929);
  const pageHeight = Math.round(doc.heightMm * 56.6929);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
${paragraphs.join('\n')}
<w:sectPr><w:pgSz w:w="${pageWidth}" w:h="${pageHeight}"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>
</w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return makeZip([
    { name: '[Content_Types].xml', data: textBytes(contentTypes) },
    { name: '_rels/.rels', data: textBytes(rels) },
    { name: 'word/document.xml', data: textBytes(documentXml) },
  ]);
};

const assemblePdf = (objects: Uint8Array[]): Uint8Array => {
  const header = textBytes('%PDF-1.4\n%\xff\xff\xff\xff\n');
  const chunks: Uint8Array[] = [header];
  const offsets: number[] = [];
  let length = header.length;
  objects.forEach((object, index) => {
    offsets.push(length);
    chunks.push(textBytes(`${index + 1} 0 obj\n`), object, textBytes('\nendobj\n'));
    length += textBytes(`${index + 1} 0 obj\n`).length + object.length + textBytes('\nendobj\n').length;
  });
  const xrefOffset = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(textBytes(xref));
  return concatBytes(chunks);
};

const streamObject = (dictionary: string, data: Uint8Array): Uint8Array => {
  const prefix = textBytes(`<< ${dictionary} /Length ${data.length} >>\nstream\n`);
  const suffix = textBytes('\nendstream');
  return concatBytes([prefix, data, suffix]);
};

const WIN_ANSI_MAP: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  'ƒ': 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  'ˆ': 0x88,
  '‰': 0x89,
  'Š': 0x8a,
  '‹': 0x8b,
  'Œ': 0x8c,
  'Ž': 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  'š': 0x9a,
  '›': 0x9b,
  'œ': 0x9c,
  'ž': 0x9e,
  'Ÿ': 0x9f,
};

const toWinAnsi = (char: string): number => {
  if (WIN_ANSI_MAP[char] !== undefined) return WIN_ANSI_MAP[char];
  const code = char.charCodeAt(0);
  if (code === 9) return 32;
  if (code >= 32 && code <= 126) return code;
  if (code >= 160 && code <= 255) return code;
  return 0x3f;
};

const pdfString = (value: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    const code = toWinAnsi(char);
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code >= 32 && code <= 126) out += String.fromCharCode(code);
    else out += `\\${code.toString(8).padStart(3, '0')}`;
  }
  return out;
};

const wrapPdfLine = (line: string, maxChars: number): string[] => {
  if (!line.trim()) return [''];
  const words = line.replace(/\t/g, ' ').split(/\s+/).filter(Boolean);
  const result: string[] = [];
  let current = '';
  const pushLong = (word: string) => {
    for (let i = 0; i < word.length; i += maxChars) result.push(word.slice(i, i + maxChars));
  };
  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        result.push(current);
        current = '';
      }
      pushLong(word);
      continue;
    }
    if (!current) current = word;
    else if (current.length + 1 + word.length <= maxChars) current += ` ${word}`;
    else {
      result.push(current);
      current = word;
    }
  }
  if (current) result.push(current);
  return result.length > 0 ? result : [''];
};

const buildTextPdf = (doc: ExportDocument): Uint8Array => {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 48;
  const bottom = 48;

  interface LayoutItem {
    text: string;
    size: number;
    pageBreak?: boolean;
  }

  const items: LayoutItem[] = [];
  if (doc.title.trim()) {
    for (const line of wrapPdfLine(doc.title.trim(), 55)) items.push({ text: line, size: 16 });
    items.push({ text: '', size: 11 });
  }
  doc.pages.forEach((page, index) => {
    if (index > 0) items.push({ text: '', size: 11, pageBreak: true });
    const lines = normalizeNewlines(page).split('\n');
    for (const line of lines) {
      for (const wrapped of wrapPdfLine(line, 92)) items.push({ text: wrapped, size: 11 });
    }
  });

  const pages: Array<Array<{ text: string; size: number; x: number; y: number }>> = [[]];
  let currentY = pageHeight - margin;
  const addPage = () => {
    pages.push([]);
    currentY = pageHeight - margin;
  };

  for (const item of items) {
    if (item.pageBreak) {
      if (pages[pages.length - 1].length > 0) addPage();
      continue;
    }
    const lineHeight = item.size * 1.45;
    if (currentY - lineHeight < bottom && pages[pages.length - 1].length > 0) addPage();
    if (item.text) pages[pages.length - 1].push({ text: item.text, size: item.size, x: margin, y: currentY });
    currentY -= lineHeight;
  }
  if (pages.length === 1 && pages[0].length === 0) {
    pages[0].push({ text: '', size: 11, x: margin, y: pageHeight - margin });
  }

  const objects: Uint8Array[] = [];
  objects.push(textBytes('<< /Type /Catalog /Pages 2 0 R >>'));
  objects.push(textBytes('<< /Type /Pages /Kids [] /Count 0 >>'));
  objects.push(textBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  const pageIds: number[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    const pageId = objects.length + 1;
    pageIds.push(pageId);
    const contentId = pageId + 1;
    const ops = pages[i].map((line) => {
      if (!line.text) return '';
      return `BT /F1 ${line.size} Tf 1 0 0 1 ${line.x.toFixed(2)} ${line.y.toFixed(2)} Tm (${pdfString(line.text)}) Tj ET`;
    }).filter(Boolean);
    const stream = textBytes(ops.join('\n'));
    objects.push(textBytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`));
    objects.push(streamObject('', stream));
  }
  objects[1] = textBytes(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  return assemblePdf(objects);
};

interface PdfImagePage {
  jpeg: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

const buildImagePdf = (pages: PdfImagePage[]): Uint8Array => {
  const objects: Uint8Array[] = [];
  objects.push(textBytes('<< /Type /Catalog /Pages 2 0 R >>'));
  objects.push(textBytes('<< /Type /Pages /Kids [] /Count 0 >>'));
  const pageIds: number[] = [];
  for (const page of pages) {
    const pageId = objects.length + 1;
    pageIds.push(pageId);
    const imageId = pageId + 1;
    const contentId = pageId + 2;
    objects.push(textBytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.pageWidth.toFixed(2)} ${page.pageHeight.toFixed(2)}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`));
    objects.push(streamObject(
      `/Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
      page.jpeg
    ));
    const content = `q ${page.drawWidth.toFixed(2)} 0 0 ${page.drawHeight.toFixed(2)} ${page.drawX.toFixed(2)} ${page.drawY.toFixed(2)} cm /Im0 Do Q`;
    objects.push(streamObject('', textBytes(content)));
  }
  objects[1] = textBytes(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  return assemblePdf(objects);
};

const renderPageDocPdfPages = async (doc: PageDoc): Promise<PdfImagePage[]> => {
  const [{ StaticCanvas }, { getPageMetrics: metricsForDoc }] = await Promise.all([
    import('fabric'),
    import('./pageEditorKit'),
  ]);
  const metrics = metricsForDoc(doc);
  const pageWidth = (metrics.widthMm * 72) / 25.4;
  const pageHeight = (metrics.heightMm * 72) / 25.4;
  const scale = 2;
  const pixelWidth = Math.max(1, Math.round(metrics.widthPx * scale));
  const pixelHeight = Math.max(1, Math.round(metrics.heightPx * scale));
  const pages: PdfImagePage[] = [];

  for (const page of doc.pages) {
    const canvasElement = document.createElement('canvas');
    const staticCanvas = new StaticCanvas(canvasElement, {
      width: Math.round(metrics.widthPx),
      height: Math.round(metrics.heightPx),
      backgroundColor: page.background || '#ffffff',
      enableRetinaScaling: false,
    });
    try {
      const objects = Array.isArray(page.content?.objects) ? page.content!.objects! : [];
      if (page.content && objects.length > 0) {
        await (staticCanvas as unknown as { loadFromJSON: (json: unknown) => Promise<unknown> }).loadFromJSON(page.content);
        staticCanvas.backgroundColor = page.background || '#ffffff';
      }
      staticCanvas.renderAll();
      const dataUrl = staticCanvas.toDataURL({ format: 'jpeg', quality: 0.92, multiplier: scale });
      pages.push({
        jpeg: dataUrlToBytes(dataUrl),
        pixelWidth,
        pixelHeight,
        pageWidth,
        pageHeight,
        drawX: 0,
        drawY: 0,
        drawWidth: pageWidth,
        drawHeight: pageHeight,
      });
    } finally {
      try {
        staticCanvas.dispose();
      } catch {
        /* ignore */
      }
      canvasElement.remove();
    }
  }
  return pages;
};

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read the image.'));
    img.src = src;
  });

const renderUploadedImagePdfPage = async (doc: UploadedDocument): Promise<PdfImagePage> => {
  const img = await loadImage(`data:${doc.mimeType || 'image/png'};base64,${doc.data}`);
  const naturalWidth = img.naturalWidth || img.width || 1;
  const naturalHeight = img.naturalHeight || img.height || 1;
  const canvas = document.createElement('canvas');
  canvas.width = naturalWidth;
  canvas.height = naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the image for PDF.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const jpeg = dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92));
  canvas.remove();

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const maxWidth = pageWidth - 48;
  const maxHeight = pageHeight - 48;
  const ratio = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight);
  const drawWidth = naturalWidth * ratio;
  const drawHeight = naturalHeight * ratio;
  return {
    jpeg,
    pixelWidth: naturalWidth,
    pixelHeight: naturalHeight,
    pageWidth,
    pageHeight,
    drawX: (pageWidth - drawWidth) / 2,
    drawY: (pageHeight - drawHeight) / 2,
    drawWidth,
    drawHeight,
  };
};

const buildConvertedBlob = (doc: ExportDocument, format: Exclude<ExportFormat, 'pdf'>): Blob => {
  if (format === 'docx') {
    return new Blob([buildDocx(doc)], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  }
  if (format === 'txt') return new Blob([buildTxt(doc)], { type: 'text/plain;charset=utf-8' });
  if (format === 'md') return new Blob([buildMarkdown(doc)], { type: 'text/markdown;charset=utf-8' });
  if (format === 'html') return new Blob([buildHtml(doc)], { type: 'text/html;charset=utf-8' });
  return new Blob([buildRtf(doc)], { type: 'application/rtf;charset=utf-8' });
};

export const buildPageDocExport = async (doc: PageDoc, format: ExportFormat): Promise<BuiltExport> => {
  const model = pageDocExportDocument(doc);
  const filename = `${baseName(doc.title || 'document')}.${EXTENSIONS[format]}`;
  if (format === 'pdf') {
    const pages = await renderPageDocPdfPages(doc);
    return { blob: new Blob([buildImagePdf(pages)], { type: 'application/pdf' }), filename };
  }
  return { blob: buildConvertedBlob(model, format), filename };
};

export const downloadPageDocFile = async (doc: PageDoc, format: ExportFormat): Promise<string> => {
  const built = await buildPageDocExport(doc, format);
  downloadBlob(built.blob, built.filename);
  return built.filename;
};

export const uploadedDocumentCanConvertToText = (doc: UploadedDocument): boolean =>
  !isImageMimeType(doc.mimeType) && !!(doc.extractedText || '').trim();

export const uploadedDocumentFormats = (doc: UploadedDocument): Array<ExportFormat | 'original'> => {
  const formats: Array<ExportFormat | 'original'> = ['original'];
  if (isPdfMimeType(doc.mimeType) || isImageMimeType(doc.mimeType) || uploadedDocumentCanConvertToText(doc)) {
    formats.push('pdf');
  }
  if (uploadedDocumentCanConvertToText(doc)) {
    formats.push('docx', 'txt', 'md', 'html', 'rtf');
  }
  return formats;
};

export const buildUploadedDocumentExport = async (
  doc: UploadedDocument,
  format: ExportFormat | 'original'
): Promise<BuiltExport> => {
  const originalExt = (doc.name.match(/\.([^.]+)$/)?.[1] || (isPdfMimeType(doc.mimeType) ? 'pdf' : 'bin')).toLowerCase();
  if (format === 'original') {
    return {
      blob: blobFromBase64(doc.data, doc.mimeType || 'application/octet-stream'),
      filename: doc.name || `document.${originalExt}`,
    };
  }
  const stem = baseName(doc.name || 'document');
  if (format === 'pdf') {
    if (isPdfMimeType(doc.mimeType)) {
      return {
        blob: blobFromBase64(doc.data, 'application/pdf'),
        filename: `${stem}.pdf`,
      };
    }
    if (isImageMimeType(doc.mimeType)) {
      const page = await renderUploadedImagePdfPage(doc);
      return {
        blob: new Blob([buildImagePdf([page])], { type: 'application/pdf' }),
        filename: `${stem}.pdf`,
      };
    }
    if (!uploadedDocumentCanConvertToText(doc)) {
      throw new Error('This document has no readable text to convert to PDF. Download it in its original format instead.');
    }
    return {
      blob: new Blob([buildTextPdf(uploadedExportDocument(doc))], { type: 'application/pdf' }),
      filename: `${stem}.pdf`,
    };
  }
  if (!uploadedDocumentCanConvertToText(doc)) {
    throw new Error('This document has no readable text to convert. Download it in its original format or as PDF instead.');
  }
  if (!hasAnyText(uploadedExportDocument(doc))) {
    throw new Error('This document does not contain any readable text to convert.');
  }
  return {
    blob: buildConvertedBlob(uploadedExportDocument(doc), format),
    filename: `${stem}.${EXTENSIONS[format]}`,
  };
};

export const downloadUploadedDocumentFile = async (
  doc: UploadedDocument,
  format: ExportFormat | 'original' = 'original'
): Promise<string> => {
  const built = await buildUploadedDocumentExport(doc, format);
  downloadBlob(built.blob, built.filename);
  return built.filename;
};

export const exportFormatLabels = EXPORT_FORMAT_LABELS;
