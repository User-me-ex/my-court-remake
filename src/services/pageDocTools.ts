import type { PageDoc, PageDocOrientation, PageDocPage, PageDocSize } from '../types';
import { storageService } from './localStorageService';
import { PAGE_SIZES, createId, getPageMetrics, pageSizeLabel } from './pageDocSizes';
import { notifyPageDocExternalChange } from './appEvents';
import { matchCase } from './caseCore';

export interface PageToolOutcome {
  ok: boolean;
  message: string;
  /** The id of a created document, when there is one. */
  id?: string;
}

export const PAGE_OBJECT_TYPES = ['textbox', 'text', 'rect', 'ellipse', 'triangle', 'line', 'image'] as const;
export type PageObjectType = (typeof PAGE_OBJECT_TYPES)[number];

const SIZE_KEYS: PageDocSize[] = ['a4', 'letter', 'legal', 'a5', 'a3', 'b5', 'custom'];
const ALIGN_KEYS: Record<string, string> = {
  left: 'left',
  center: 'center',
  centre: 'center',
  right: 'right',
  justify: 'justify',
};

const COLOR_NAMES: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#dc2626',
  darkred: '#991b1b',
  orange: '#ea580c',
  yellow: '#facc15',
  lightyellow: '#fef9c3',
  green: '#16a34a',
  lightgreen: '#dcfce7',
  blue: '#2563eb',
  lightblue: '#dbeafe',
  darkblue: '#1e3a8a',
  purple: '#9333ea',
  violet: '#ede9fe',
  pink: '#fce7f3',
  gray: '#64748b',
  grey: '#64748b',
  lightgray: '#e2e8f0',
  lightgrey: '#e2e8f0',
  darkgray: '#334155',
  darkgrey: '#334155',
  navy: '#0f172a',
  teal: '#0d9488',
  cyan: '#cffafe',
  brown: '#92400e',
};

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const num = (value: unknown, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const bool = (value: unknown): boolean => value === true || value === 1 || String(value).toLowerCase() === 'true';
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const hasNum = (value: unknown): boolean => value !== undefined && value !== null && String(value).trim() !== '' && Number.isFinite(Number(value));
const round2 = (value: number): number => Math.round(value * 100) / 100;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export const normalizeColor = (value: unknown, fallback: string): string => {
  const raw = str(value).toLowerCase();
  if (!raw) return fallback;
  if (COLOR_NAMES[raw]) return COLOR_NAMES[raw];
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  if (/^[0-9a-f]{6}$/.test(raw)) return `#${raw}`;
  return fallback;
};

const sortDocs = (docs: PageDoc[]): PageDoc[] => [...docs].sort((a, b) => b.lastModified - a.lastModified);

export const findPageDoc = (docId?: string, hint?: string): PageDoc | null => {
  const docs = sortDocs(storageService.getAllPageDocuments());
  const id = str(docId);
  if (id) {
    return docs.find((doc) => doc.id === id) || null;
  }
  const term = str(hint).toLowerCase();
  if (term) {
    return (
      docs.find((doc) => (doc.title || '').toLowerCase() === term) ||
      docs.find((doc) => (doc.title || '').toLowerCase().includes(term)) ||
      null
    );
  }
  return docs[0] || null;
};

const saveDoc = (doc: PageDoc): void => {
  storageService.savePageDocument({ ...doc, lastModified: Date.now() });
  notifyPageDocExternalChange(doc.id);
};

/* ── Fabric JSON builders (kept dependency-free so the main bundle stays small) ── */

const FABRIC_VERSION = '6.9.1';

interface CommonGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

const commonFields = (
  geo: CommonGeometry,
  style: { fill: string; stroke: string | null; strokeWidth: number; strokeUniform: boolean; opacity: number }
): Record<string, unknown> => ({
  originX: 'left',
  originY: 'top',
  left: round2(geo.left),
  top: round2(geo.top),
  width: round2(geo.width),
  height: round2(geo.height),
  fill: style.fill,
  stroke: style.stroke,
  strokeWidth: style.strokeWidth,
  strokeDashArray: null,
  strokeLineCap: 'butt',
  strokeDashOffset: 0,
  strokeLineJoin: 'miter',
  strokeUniform: style.strokeUniform,
  strokeMiterLimit: 4,
  scaleX: 1,
  scaleY: 1,
  angle: 0,
  flipX: false,
  flipY: false,
  opacity: style.opacity,
  shadow: null,
  visible: true,
  backgroundColor: '',
  fillRule: 'nonzero',
  paintFirst: 'fill',
  globalCompositeOperation: 'source-over',
  skewX: 0,
  skewY: 0,
});

const estimateTextHeight = (text: string, fontSize: number, width: number): number => {
  const charsPerLine = Math.max(6, Math.floor(width / Math.max(1, fontSize * 0.56)));
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil((line.length || 1) / charsPerLine)), 0);
  return round2(lines * fontSize * 1.16);
};

interface TextStyle {
  text: string;
  fontSize: number;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: string;
}

const textFields = (style: TextStyle): Record<string, unknown> => ({
  fontSize: style.fontSize,
  fontWeight: style.bold ? 'bold' : 'normal',
  fontFamily: style.fontFamily,
  fontStyle: style.italic ? 'italic' : 'normal',
  lineHeight: 1.16,
  text: style.text,
  charSpacing: 0,
  textAlign: style.align,
  styles: [],
  pathStartOffset: 0,
  pathSide: 'left',
  pathAlign: 'baseline',
  underline: style.underline,
  overline: false,
  linethrough: false,
  textBackgroundColor: '',
  direction: 'ltr',
  textDecorationThickness: 66.667,
  minWidth: 20,
  splitByGrapheme: false,
});

interface ResolvedStyle {
  left: number;
  top: number;
  width: number;
  height: number;
  fill: string;
  textColour: string;
  borderColour: string;
  borderWidth: number;
  cornerRadius: number;
  padding: number;
  fontSize: number;
  fontFamily: string;
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: string;
  opacity: number;
  imageDataUrl: string;
}

const buildObjectJson = (type: PageObjectType, p: ResolvedStyle): Record<string, unknown> => {
  const textStyle: TextStyle = {
    text: p.text,
    fontSize: p.fontSize,
    fontFamily: p.fontFamily,
    bold: p.bold,
    italic: p.italic,
    underline: p.underline,
    align: p.align,
  };
  if (type === 'textbox') {
    return {
      ...textFields(textStyle),
      boxFill: p.fill,
      boxBorder: p.borderColour,
      boxBorderWidth: p.borderWidth,
      boxRadius: p.cornerRadius,
      boxPadding: p.padding,
      ...commonFields(
        { left: p.left, top: p.top, width: p.width, height: p.height },
        { fill: p.textColour, stroke: null, strokeWidth: 1, strokeUniform: false, opacity: p.opacity }
      ),
      type: 'TextBox',
      version: FABRIC_VERSION,
    };
  }
  if (type === 'text') {
    return {
      ...textFields(textStyle),
      ...commonFields(
        { left: p.left, top: p.top, width: p.width, height: p.height },
        { fill: p.textColour, stroke: null, strokeWidth: 1, strokeUniform: false, opacity: p.opacity }
      ),
      type: 'Textbox',
      version: FABRIC_VERSION,
    };
  }
  if (type === 'rect') {
    return {
      rx: p.cornerRadius,
      ry: p.cornerRadius,
      ...commonFields(
        { left: p.left, top: p.top, width: p.width, height: p.height },
        { fill: p.fill, stroke: p.borderColour, strokeWidth: p.borderWidth, strokeUniform: true, opacity: p.opacity }
      ),
      type: 'Rect',
      version: FABRIC_VERSION,
    };
  }
  if (type === 'ellipse') {
    return {
      rx: p.width / 2,
      ry: p.height / 2,
      ...commonFields(
        { left: p.left, top: p.top, width: p.width, height: p.height },
        { fill: p.fill, stroke: p.borderColour, strokeWidth: p.borderWidth, strokeUniform: true, opacity: p.opacity }
      ),
      type: 'Ellipse',
      version: FABRIC_VERSION,
    };
  }
  if (type === 'triangle') {
    return {
      ...commonFields(
        { left: p.left, top: p.top, width: p.width, height: p.height },
        { fill: p.fill, stroke: p.borderColour, strokeWidth: p.borderWidth, strokeUniform: true, opacity: p.opacity }
      ),
      type: 'Triangle',
      version: FABRIC_VERSION,
    };
  }
  if (type === 'line') {
    const half = p.width / 2;
    return {
      ...commonFields(
        { left: p.left - p.borderWidth / 2, top: p.top - p.borderWidth / 2, width: p.width, height: 0 },
        {
          fill: 'rgb(0,0,0)',
          stroke: p.borderColour,
          strokeWidth: p.borderWidth,
          strokeUniform: true,
          opacity: p.opacity,
        }
      ),
      x1: -half,
      x2: half,
      y1: 0,
      y2: 0,
      type: 'Line',
      version: FABRIC_VERSION,
    };
  }
  return {
    ...commonFields(
      { left: p.left, top: p.top, width: p.width, height: p.height },
      { fill: 'rgb(0,0,0)', stroke: null, strokeWidth: 0, strokeUniform: false, opacity: p.opacity }
    ),
    cropX: 0,
    cropY: 0,
    src: p.imageDataUrl,
    crossOrigin: null,
    filters: [],
    type: 'Image',
    version: FABRIC_VERSION,
  };
};

const resolveFontFamily = (value: unknown): string => {
  const raw = str(value);
  return raw || 'Georgia';
};

const resolveAlign = (value: unknown): string => ALIGN_KEYS[str(value).toLowerCase()] || 'left';

const defaultSpot = (doc: PageDoc, width: number, height: number, count: number): { left: number; top: number } => {
  const metrics = getPageMetrics(doc);
  const offset = (count % 6) * 18;
  const left = clamp(metrics.widthPx / 2 - width / 2 + offset, 16, Math.max(16, metrics.widthPx - width - 16));
  const top = clamp(metrics.heightPx / 3 - height / 2 + offset, 16, Math.max(16, metrics.heightPx - height - 16));
  return { left, top };
};

const buildResolved = (doc: PageDoc, page: PageDocPage, type: PageObjectType, args: Record<string, unknown>): ResolvedStyle => {
  const existing = Array.isArray(page.content?.objects) ? (page.content!.objects as unknown[]) : [];
  const rawType = type;
  const baseText = str(args.text);
  const opacity = clamp(num(args.opacity, 1), 0, 1);
  const commonText = {
    text: baseText || 'Double-click to edit text',
    fontSize: clamp(num(args.fontSize, rawType === 'text' ? 18 : 18), 6, 200),
    fontFamily: resolveFontFamily(args.fontFamily),
    bold: bool(args.bold),
    italic: bool(args.italic),
    underline: bool(args.underline),
    align: resolveAlign(args.align),
  };

  let width = 320;
  let height = 24;
  let fill = '#ffffff';
  let textColour = normalizeColor(args.textColour ?? args.colour, '#0f172a');
  let borderColour = normalizeColor(args.borderColour ?? args.stroke, '#2563eb');
  let borderWidth = clamp(num(args.borderWidth, 2), 0, 30);
  let cornerRadius = clamp(num(args.cornerRadius, 12), 0, 200);
  const padding = clamp(num(args.padding, 16), 0, 80);
  let imageDataUrl = '';

  if (type === 'textbox') {
    width = clamp(num(args.width, 320), 40, 3000);
    height = estimateTextHeight(commonText.text, commonText.fontSize, width);
    fill = normalizeColor(args.fill, '#ffffff');
    borderColour = normalizeColor(args.borderColour ?? args.stroke, '#2563eb');
  } else if (type === 'text') {
    width = clamp(num(args.width, 380), 40, 3000);
    height = estimateTextHeight(commonText.text, commonText.fontSize, width);
    textColour = normalizeColor(args.textColour ?? args.fill ?? args.colour, '#0f172a');
    fill = textColour;
  } else if (type === 'rect') {
    width = clamp(num(args.width, 200), 10, 3000);
    height = clamp(num(args.height, 130), 10, 3000);
    fill = normalizeColor(args.fill, '#dbeafe');
    borderColour = normalizeColor(args.borderColour ?? args.stroke, '#2563eb');
    cornerRadius = clamp(num(args.cornerRadius, 12), 0, 200);
  } else if (type === 'ellipse') {
    width = clamp(num(args.width, 160), 10, 3000);
    height = clamp(num(args.height, 160), 10, 3000);
    fill = normalizeColor(args.fill, '#dcfce7');
    borderColour = normalizeColor(args.borderColour ?? args.stroke, '#16a34a');
  } else if (type === 'triangle') {
    width = clamp(num(args.width, 150), 10, 3000);
    height = clamp(num(args.height, 130), 10, 3000);
    fill = normalizeColor(args.fill, '#fef3c7');
    borderColour = normalizeColor(args.borderColour ?? args.stroke, '#ea580c');
  } else if (type === 'line') {
    width = clamp(num(args.width, 220), 10, 3000);
    height = 0;
    borderColour = normalizeColor(args.borderColour ?? args.stroke ?? args.fill, '#334155');
    borderWidth = clamp(num(args.borderWidth, 2), 0.5, 30);
  } else {
    imageDataUrl = str(args.imageDataUrl);
    width = clamp(num(args.width, 240), 10, 3000);
    height = clamp(num(args.height, 160), 10, 3000);
  }

  const spot = defaultSpot(doc, width, height, existing.length);
  const left = hasNum(args.left) ? num(args.left, spot.left) : spot.left;
  const top = hasNum(args.top) ? num(args.top, spot.top) : spot.top;

  return {
    left,
    top,
    width,
    height,
    fill,
    textColour,
    borderColour,
    borderWidth,
    cornerRadius,
    padding,
    fontSize: commonText.fontSize,
    fontFamily: commonText.fontFamily,
    text: commonText.text,
    bold: commonText.bold,
    italic: commonText.italic,
    underline: commonText.underline,
    align: commonText.align,
    opacity,
    imageDataUrl,
  };
};

const needsTextHeightUpdate = (rawType: string): boolean => rawType === 'TextBox' || rawType === 'Textbox' || rawType === 'Text' || rawType === 'IText';

const applyObjectPatch = (obj: Record<string, unknown>, args: Record<string, unknown>): void => {
  const rawType = String(obj.type || '');
  const customBox = rawType === 'TextBox';
  const isShape = rawType === 'Rect' || rawType === 'Ellipse' || rawType === 'Triangle' || rawType === 'Line';
  const isLine = rawType === 'Line';
  const isImage = rawType === 'Image';
  const isText = needsTextHeightUpdate(rawType);

  if (str(args.text) && isText) obj.text = str(args.text);
  if ('fontSize' in args && isText) obj.fontSize = clamp(num(args.fontSize, Number(obj.fontSize) || 18), 6, 200);
  if ('fontFamily' in args && isText && str(args.fontFamily)) obj.fontFamily = str(args.fontFamily);
  if ('bold' in args && isText) obj.fontWeight = bool(args.bold) ? 'bold' : 'normal';
  if ('italic' in args && isText) obj.fontStyle = bool(args.italic) ? 'italic' : 'normal';
  if ('underline' in args && isText) obj.underline = bool(args.underline);
  if ('align' in args && isText) obj.textAlign = resolveAlign(args.align);
  if ('opacity' in args) obj.opacity = clamp(num(args.opacity, 1), 0, 1);

  if (hasNum(args.left) && !isLine) obj.left = num(args.left, Number(obj.left) || 0);
  if (hasNum(args.top) && !isLine) obj.top = num(args.top, Number(obj.top) || 0);

  if (hasNum(args.width)) {
    const value = Math.max(10, num(args.width, 10));
    if (rawType === 'Ellipse') {
      obj.rx = value / 2;
      obj.width = value;
    } else if (isLine) {
      obj.width = value;
      obj.x1 = -value / 2;
      obj.x2 = value / 2;
    } else {
      obj.width = value;
    }
  }
  if (hasNum(args.height)) {
    const value = Math.max(10, num(args.height, 10));
    if (rawType === 'Ellipse') {
      obj.ry = value / 2;
      obj.height = value;
    } else if (!isLine && !isText) {
      obj.height = value;
    }
  }

  const nextTextColour = args.textColour !== undefined || args.colour !== undefined;
  if (isText) {
    if (customBox) {
      if (args.fill !== undefined) obj.boxFill = normalizeColor(args.fill, String(obj.boxFill || '#ffffff'));
      if (nextTextColour) obj.fill = normalizeColor(args.textColour ?? args.colour, String(obj.fill || '#0f172a'));
      if (args.borderColour !== undefined || args.stroke !== undefined) {
        obj.boxBorder = normalizeColor(args.borderColour ?? args.stroke, String(obj.boxBorder || '#2563eb'));
      }
      if (args.borderWidth !== undefined) obj.boxBorderWidth = clamp(num(args.borderWidth, Number(obj.boxBorderWidth) || 0), 0, 30);
      if (args.cornerRadius !== undefined) obj.boxRadius = clamp(num(args.cornerRadius, Number(obj.boxRadius) || 0), 0, 200);
      if (args.padding !== undefined) obj.boxPadding = clamp(num(args.padding, Number(obj.boxPadding) || 0), 0, 80);
    } else {
      if (args.fill !== undefined || nextTextColour) {
        obj.fill = normalizeColor(args.textColour ?? args.fill ?? args.colour, String(obj.fill || '#0f172a'));
      }
    }
    if (str(args.text) || 'fontSize' in args || 'width' in args) {
      const width = Math.max(10, Number(obj.width) || 320);
      obj.height = estimateTextHeight(String(obj.text || ''), Number(obj.fontSize) || 18, width);
    }
    return;
  }

  if (isShape || isImage) {
    if (args.fill !== undefined && !isLine && !isImage) obj.fill = normalizeColor(args.fill, String(obj.fill || '#dbeafe'));
    if ((args.borderColour !== undefined || args.stroke !== undefined) && !isImage) {
      obj.stroke = normalizeColor(args.borderColour ?? args.stroke, String(obj.stroke || '#334155'));
    }
    if (args.borderWidth !== undefined && !isImage) {
      obj.strokeWidth = rawType === 'Line'
        ? clamp(num(args.borderWidth, Number(obj.strokeWidth) || 2), 0.5, 30)
        : clamp(num(args.borderWidth, Number(obj.strokeWidth) || 0), 0, 30);
    }
    if (args.cornerRadius !== undefined) {
      const radius = clamp(num(args.cornerRadius, 0), 0, 200);
      if (rawType === 'Rect') {
        obj.rx = radius;
        obj.ry = radius;
      }
    }
  }
};

/* ── Tools ── */

export const listPageDocs = (query?: string, caseName?: string): string => {
  const term = (query || '').trim().toLowerCase();
  const caseTerm = (caseName || '').trim();
  const selectedCase = caseTerm ? matchCase(storageService.getCases(), caseTerm) : null;
  const docs = sortDocs(storageService.getAllPageDocuments()).filter(
    (doc) =>
      (!term || (doc.title || '').toLowerCase().includes(term)) &&
      (!caseTerm || (selectedCase ? doc.caseId === selectedCase.id : false))
  );
  if (caseTerm && !selectedCase) return `No case matched "${caseTerm}". Use listCases to see the saved cases.`;
  if (docs.length === 0) return 'The user has no page documents yet.';
  return docs
    .map((doc) => {
      const objects = doc.pages.reduce((sum, page) => sum + (Array.isArray(page.content?.objects) ? page.content!.objects!.length : 0), 0);
      return `- ${doc.title || 'Untitled document'} (id: ${doc.id}) — ${pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight)} · ${doc.pages.length} ${
        doc.pages.length === 1 ? 'page' : 'pages'
      } · ${objects} ${objects === 1 ? 'object' : 'objects'} · ${new Date(doc.lastModified).toLocaleDateString()}`;
    })
    .join('\n');
};

const typeLabel = (rawType: string): string => {
  switch (rawType) {
    case 'TextBox':
      return 'Text box';
    case 'Textbox':
    case 'Text':
    case 'IText':
      return 'Text';
    case 'Rect':
      return 'Rectangle';
    case 'Ellipse':
      return 'Ellipse';
    case 'Triangle':
      return 'Triangle';
    case 'Line':
      return 'Line';
    case 'Image':
      return 'Image';
    default:
      return rawType || 'Object';
  }
};

export const describeObject = (obj: Record<string, unknown>, index: number, maxText = 70): string => {
  const rawType = String(obj.type || '');
  const label = typeLabel(rawType);
  const left = Math.round(num(obj.left, 0));
  const top = Math.round(num(obj.top, 0));
  const parts: string[] = [`${index + 1}. ${label}`];
  if (typeof obj.text === 'string' && obj.text) {
    const clean = obj.text.replace(/\s+/g, ' ').trim();
    parts.push(`"${maxText > 0 ? clip(clean, maxText) : clean}"`);
  }
  parts.push(`at (${left}, ${top})`);
  if (rawType === 'TextBox') {
    parts.push(
      `box fill ${String(obj.boxFill ?? 'none')}, border ${String(obj.boxBorder ?? 'none')} ${num(obj.boxBorderWidth, 0)}px, radius ${num(obj.boxRadius, 0)}, padding ${num(obj.boxPadding, 0)}, text ${String(obj.fill ?? '#0f172a')} ${num(obj.fontSize, 18)}px ${String(obj.fontFamily ?? '')}${obj.fontWeight === 'bold' ? ' bold' : ''}`
    );
  } else if (rawType === 'Textbox' || rawType === 'Text' || rawType === 'IText') {
    parts.push(`colour ${String(obj.fill ?? '#0f172a')}, ${num(obj.fontSize, 18)}px ${String(obj.fontFamily ?? '')}${obj.fontWeight === 'bold' ? ' bold' : ''}`);
  } else if (rawType === 'Line') {
    parts.push(`stroke ${String(obj.stroke ?? '')} ${num(obj.strokeWidth, 1)}px, length ${Math.round(num(obj.width, 0))}`);
  } else if (rawType === 'Image') {
    parts.push(`image, ${Math.round(num(obj.width, 0))}×${Math.round(num(obj.height, 0))}`);
  } else if (rawType === 'Rect' || rawType === 'Ellipse' || rawType === 'Triangle') {
    parts.push(
      `${Math.round(num(obj.width, 0))}×${Math.round(num(obj.height, 0))}, fill ${String(obj.fill ?? 'none')}, border ${String(obj.stroke ?? 'none')} ${num(obj.strokeWidth, 0)}px${
        rawType === 'Rect' && num(obj.rx, 0) ? `, radius ${num(obj.rx, 0)}` : ''
      }`
    );
  }
  const opacity = num(obj.opacity, 1);
  if (opacity !== 1) parts.push(`opacity ${Math.round(opacity * 100)}%`);
  return parts.join(', ');
};

export const readPageDocText = (docId?: string, startChar = 0): string => {
  const doc = findPageDoc(docId);
  if (!doc) return 'That page document was not found.';
  const lines: string[] = [
    `Page document: ${doc.title || 'Untitled document'} (id: ${doc.id})`,
    `Paper: ${pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight)} · ${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'}`,
  ];
  doc.pages.forEach((page, pageIndex) => {
    const objects = Array.isArray(page.content?.objects) ? (page.content!.objects as Array<Record<string, unknown>>) : [];
    lines.push(`Page ${pageIndex + 1} (background ${page.background || '#ffffff'}): ${objects.length} ${objects.length === 1 ? 'object' : 'objects'}`);
    if (objects.length === 0) lines.push('  (empty page)');
    objects.forEach((obj, index) => lines.push(`  ${describeObject(obj, index, 0)}`));
  });
  const full = lines.join('\n');
  if (full.length <= 6000 && startChar <= 0) return full;
  const start = Math.max(0, Math.floor(startChar));
  const piece = full.slice(start, start + 6000);
  const end = start + piece.length;
  return `Page document: ${doc.title || 'Untitled document'} (id: ${doc.id}) — characters ${start}-${end} of ${full.length}.\n${piece}\n${
    end < full.length ? 'Ask for the next part with a higher startChar.' : 'This is the end.'
  }`;
};

export const createPageDoc = (args: Record<string, unknown>): PageToolOutcome => {
  const caseTerm = str(args.caseId) || str(args.caseName);
  const selectedCase = caseTerm ? matchCase(storageService.getCases(), caseTerm) : null;
  if (caseTerm && !selectedCase) {
    return { ok: false, message: `No case matched "${caseTerm}". Use listCases to see the saved cases.` };
  }
  const rawSize = str(args.size).toLowerCase();
  const size: PageDocSize = (SIZE_KEYS as string[]).includes(rawSize) ? (rawSize as PageDocSize) : 'a4';
  const orientation: PageDocOrientation = str(args.orientation).toLowerCase() === 'landscape' ? 'landscape' : 'portrait';
  const customWidth = clamp(num(args.customWidth, 210), 40, 1200);
  const customHeight = clamp(num(args.customHeight, 297), 40, 1200);
  const pageCount = Math.round(clamp(num(args.pageCount, 1), 1, 30));
  const background = normalizeColor(args.background, '#ffffff');
  const title = str(args.title) || 'Untitled document';
  const doc: PageDoc = {
    id: createId('doc'),
    title,
    size,
    orientation,
    customWidth,
    customHeight,
    pages: Array.from({ length: pageCount }, () => ({ id: createId('page'), background, content: null })),
    lastModified: Date.now(),
    ...(selectedCase ? { caseId: selectedCase.id } : {}),
  };
  saveDoc(doc);
  return {
    ok: true,
    id: doc.id,
    message: `Created page document "${title}" (id: ${doc.id}, ${pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight)}, ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}${selectedCase ? `, in case "${selectedCase.name}"` : ''}).`,
  };
};

export const editPageDocPages = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  const action = str(args.action).toLowerCase();
  const pages: PageDocPage[] = [...doc.pages];
  const requestedPage = Math.round(num(args.page, pages.length));
  const backgroundArg = args.background !== undefined ? normalizeColor(args.background, '#ffffff') : undefined;

  if (action === 'add') {
    const page: PageDocPage = { id: createId('page'), background: backgroundArg || '#ffffff', content: null };
    pages.push(page);
    saveDoc({ ...doc, pages });
    return { ok: true, message: `Added page ${pages.length} to "${doc.title || 'Untitled document'}" (now ${pages.length} pages).` };
  }
  if (action === 'duplicate') {
    const index = clamp(requestedPage - 1, 0, pages.length - 1);
    const source = pages[index];
    const cloned = source.content ? (JSON.parse(JSON.stringify(source.content)) as PageDocPage['content']) : null;
    const copy: PageDocPage = { id: createId('page'), background: source.background || '#ffffff', content: cloned };
    pages.splice(index + 1, 0, copy);
    saveDoc({ ...doc, pages });
    return { ok: true, message: `Duplicated page ${index + 1} of "${doc.title || 'Untitled document'}" as page ${index + 2} (now ${pages.length} pages).` };
  }
  if (action === 'delete') {
    if (pages.length <= 1) return { ok: false, message: 'A page document must keep at least one page.' };
    const index = clamp(requestedPage - 1, 0, pages.length - 1);
    pages.splice(index, 1);
    saveDoc({ ...doc, pages });
    return { ok: true, message: `Deleted page ${index + 1} of "${doc.title || 'Untitled document'}" (now ${pages.length} pages).` };
  }
  if (action === 'clear') {
    const index = clamp(requestedPage - 1, 0, pages.length - 1);
    pages[index] = { ...pages[index], background: backgroundArg ?? pages[index].background, content: null };
    saveDoc({ ...doc, pages });
    return { ok: true, message: `Cleared all objects on page ${index + 1} of "${doc.title || 'Untitled document'}".` };
  }
  return { ok: false, message: 'Unknown page action. Use add, duplicate, delete or clear.' };
};

const commitPageObjects = (doc: PageDoc, pageIndex: number, objects: unknown[]): void => {
  const pages = doc.pages.map((page, index) =>
    index === pageIndex ? { ...page, content: { version: FABRIC_VERSION, objects } } : page
  );
  saveDoc({ ...doc, pages });
};

export const addPageObject = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found. Create one first with createPageDocument.' };
  const rawType = str(args.type).toLowerCase() as PageObjectType;
  if (!PAGE_OBJECT_TYPES.includes(rawType)) {
    return { ok: false, message: `Unknown object type "${rawType}". Use one of: ${PAGE_OBJECT_TYPES.join(', ')}.` };
  }
  if (rawType === 'image') {
    const dataUrl = str(args.imageDataUrl);
    if (!dataUrl.startsWith('data:image/')) {
      return { ok: false, message: 'An image needs imageDataUrl starting with data:image/ (for example a PNG data URL).' };
    }
  }
  const pageIndex = Math.round(num(args.page, 1)) - 1;
  if (pageIndex < 0 || pageIndex >= doc.pages.length) {
    return { ok: false, message: `Page ${pageIndex + 1} does not exist. "${doc.title}" has ${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'}.` };
  }
  const page = doc.pages[pageIndex];
  const existing = Array.isArray(page.content?.objects) ? [...(page.content!.objects as Array<Record<string, unknown>>)] : [];
  const resolved = buildResolved(doc, page, rawType, args);
  const serialized = buildObjectJson(rawType, resolved);
  existing.push(serialized);
  commitPageObjects(doc, pageIndex, existing);
  return {
    ok: true,
    message: `Added ${describeObject(serialized, existing.length - 1)} to page ${pageIndex + 1} of "${doc.title || 'Untitled document'}" (object ${existing.length} on the page, doc id: ${doc.id}).`,
  };
};

export const updatePageObject = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  const pageIndex = Math.round(num(args.page, 1)) - 1;
  if (pageIndex < 0 || pageIndex >= doc.pages.length) {
    return { ok: false, message: `Page ${pageIndex + 1} does not exist. "${doc.title}" has ${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'}.` };
  }
  const page = doc.pages[pageIndex];
  const objects = Array.isArray(page.content?.objects) ? [...(page.content!.objects as Array<Record<string, unknown>>)] : [];
  const objectIndex = Math.round(num(args.objectIndex, 0)) - 1;
  if (objectIndex < 0 || objectIndex >= objects.length) {
    return { ok: false, message: `There is no object ${objectIndex + 1} on page ${pageIndex + 1}; it has ${objects.length} ${objects.length === 1 ? 'object' : 'objects'}.` };
  }
  const existing = { ...objects[objectIndex] };
  applyObjectPatch(existing, args);
  objects[objectIndex] = existing;
  commitPageObjects(doc, pageIndex, objects);
  return {
    ok: true,
    message: `Updated ${describeObject(existing, objectIndex)} on page ${pageIndex + 1} of "${doc.title || 'Untitled document'}".`,
  };
};

export const deletePageObject = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  const pageIndex = Math.round(num(args.page, 1)) - 1;
  if (pageIndex < 0 || pageIndex >= doc.pages.length) {
    return { ok: false, message: `Page ${pageIndex + 1} does not exist. "${doc.title}" has ${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'}.` };
  }
  const page = doc.pages[pageIndex];
  const objects = Array.isArray(page.content?.objects) ? [...(page.content!.objects as Array<Record<string, unknown>>)] : [];
  const objectIndex = Math.round(num(args.objectIndex, 0)) - 1;
  if (objectIndex < 0 || objectIndex >= objects.length) {
    return { ok: false, message: `There is no object ${objectIndex + 1} on page ${pageIndex + 1}; it has ${objects.length} ${objects.length === 1 ? 'object' : 'objects'}.` };
  }
  const [removed] = objects.splice(objectIndex, 1);
  commitPageObjects(doc, pageIndex, objects);
  return {
    ok: true,
    message: `Removed ${typeLabel(String(removed?.type || ''))} ${objectIndex + 1} from page ${pageIndex + 1} of "${doc.title || 'Untitled document'}" (${objects.length} left on the page).`,
  };
};

export const updatePageDoc = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  const updated: PageDoc = { ...doc };
  const parts: string[] = [];

  const newTitle = str(args.newTitle);
  if (newTitle && newTitle !== doc.title) {
    updated.title = newTitle;
    parts.push(`title → "${newTitle}"`);
  }

  const rawSize = str(args.size).toLowerCase();
  if (rawSize) {
    if ((SIZE_KEYS as string[]).includes(rawSize)) {
      updated.size = rawSize as PageDocSize;
      parts.push(`paper size → ${rawSize}`);
    } else {
      return { ok: false, message: `Unknown paper size "${rawSize}". Use one of: ${SIZE_KEYS.join(', ')}.` };
    }
  }

  const rawOrientation = str(args.orientation).toLowerCase();
  if (rawOrientation) {
    if (rawOrientation === 'portrait' || rawOrientation === 'landscape') {
      updated.orientation = rawOrientation as PageDocOrientation;
      parts.push(`orientation → ${rawOrientation}`);
    } else {
      return { ok: false, message: 'Unknown orientation. Use portrait or landscape.' };
    }
  }

  if (hasNum(args.customWidth)) {
    updated.customWidth = clamp(num(args.customWidth, updated.customWidth), 40, 1200);
    parts.push(`custom width → ${updated.customWidth} mm`);
  }
  if (hasNum(args.customHeight)) {
    updated.customHeight = clamp(num(args.customHeight, updated.customHeight), 40, 1200);
    parts.push(`custom height → ${updated.customHeight} mm`);
  }

  if (parts.length === 0) {
    return { ok: false, message: 'Nothing to change. Give newTitle, size, orientation, customWidth or customHeight.' };
  }
  saveDoc(updated);
  return {
    ok: true,
    message: `Updated "${doc.title || 'Untitled document'}" (${pageSizeLabel(updated.size, updated.orientation, updated.customWidth, updated.customHeight)}, ${updated.pages.length} ${updated.pages.length === 1 ? 'page' : 'pages'}): ${parts.join(', ')}.`,
  };
};

export const deletePageDoc = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  storageService.deletePageDocument(doc.id);
  notifyPageDocExternalChange(doc.id);
  return { ok: true, message: `Deleted page document "${doc.title || 'Untitled document'}" (id: ${doc.id}).` };
};

export const duplicatePageDoc = (args: Record<string, unknown>): PageToolOutcome => {
  const doc = findPageDoc(str(args.docId), str(args.title));
  if (!doc) return { ok: false, message: 'That page document was not found.' };
  const title = str(args.newTitle) || `${doc.title || 'Untitled document'} copy`;
  let pages: PageDocPage[] = [];
  try {
    pages = (JSON.parse(JSON.stringify(doc.pages)) as PageDocPage[]).map((page) => ({ ...page, id: createId('page') }));
  } catch {
    pages = [];
  }
  if (pages.length === 0) {
    pages = doc.pages.map((page) => ({ id: createId('page'), background: page.background || '#ffffff', content: null }));
  }
  const copy: PageDoc = {
    ...doc,
    id: createId('doc'),
    title,
    pages,
    lastModified: Date.now(),
  };
  storageService.savePageDocument(copy);
  return {
    ok: true,
    message: `Duplicated "${doc.title || 'Untitled document'}" as "${title}" (id: ${copy.id}, ${copy.pages.length} ${copy.pages.length === 1 ? 'page' : 'pages'}).`,
  };
};

/** Text found in a page document, for the app-wide search tool. */
export const pageDocSearchText = (doc: PageDoc): string => {
  const parts: string[] = [doc.title || ''];
  doc.pages.forEach((page) => {
    const objects = Array.isArray(page.content?.objects) ? (page.content!.objects as Array<Record<string, unknown>>) : [];
    objects.forEach((obj) => {
      if (typeof obj.text === 'string') parts.push(obj.text);
    });
  });
  return parts.join(' ');
};

export const pageDocSizeHint = (doc: PageDoc): string => pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight);
export const PAGE_SIZE_KEYS = Object.keys(PAGE_SIZES);
