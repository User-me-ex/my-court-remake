import type { PageDoc, PageDocOrientation, PageDocSize } from '../types';

export const PX_PER_MM = 96 / 25.4;

export type PageSizeValue = Exclude<PageDocSize, 'custom'>;

export const PAGE_SIZES: Record<PageSizeValue, { label: string; width: number; height: number }> = {
  a4: { label: 'A4 (210 × 297 mm)', width: 210, height: 297 },
  letter: { label: 'Letter (216 × 279 mm)', width: 216, height: 279 },
  legal: { label: 'Legal (216 × 356 mm)', width: 216, height: 356 },
  a5: { label: 'A5 (148 × 210 mm)', width: 148, height: 210 },
  a3: { label: 'A3 (297 × 420 mm)', width: 297, height: 420 },
  b5: { label: 'B5 (176 × 250 mm)', width: 176, height: 250 },
};

export const PAGE_SIZE_OPTIONS: Array<{ value: PageDocSize; label: string }> = [
  ...(Object.keys(PAGE_SIZES) as PageSizeValue[]).map((key) => ({ value: key as PageDocSize, label: PAGE_SIZES[key].label })),
  { value: 'custom', label: 'Custom size' },
];

export const FONT_FAMILIES = ['Arial', 'Georgia', 'Times New Roman', 'Courier New', 'Verdana', 'Tahoma', 'Trebuchet MS'];

export const QUICK_COLORS = [
  '#ffffff',
  '#f8fafc',
  '#e2e8f0',
  '#94a3b8',
  '#334155',
  '#0f172a',
  '#fee2e2',
  '#ffedd5',
  '#fef3c7',
  '#dcfce7',
  '#cffafe',
  '#dbeafe',
  '#e0e7ff',
  '#ede9fe',
  '#fce7f3',
  '#2563eb',
  '#16a34a',
  '#dc2626',
  '#9333ea',
  '#ea580c',
];

export interface PageMetrics {
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
}

export const getPageMetrics = (doc: Pick<PageDoc, 'size' | 'orientation' | 'customWidth' | 'customHeight'>): PageMetrics => {
  let widthMm: number;
  let heightMm: number;
  if (doc.size === 'custom') {
    widthMm = Math.min(1200, Math.max(40, Number(doc.customWidth) || 210));
    heightMm = Math.min(1200, Math.max(40, Number(doc.customHeight) || 297));
  } else {
    const preset = PAGE_SIZES[doc.size] || PAGE_SIZES.a4;
    widthMm = preset.width;
    heightMm = preset.height;
  }
  if (doc.orientation === 'landscape') {
    const swap = widthMm;
    widthMm = heightMm;
    heightMm = swap;
  }
  const rounded = (value: number) => Math.round((value * PX_PER_MM + Number.EPSILON) * 100) / 100;
  return { widthMm, heightMm, widthPx: rounded(widthMm), heightPx: rounded(heightMm) };
};

export const pageSizeLabel = (size: PageDocSize, orientation: PageDocOrientation, customWidth: number, customHeight: number): string => {
  const metrics = getPageMetrics({ size, orientation, customWidth, customHeight });
  const name = size === 'custom' ? 'Custom' : PAGE_SIZES[size]?.label.split(' (')[0] || 'A4';
  return `${name} · ${orientation === 'landscape' ? 'Landscape' : 'Portrait'} · ${metrics.widthMm} × ${metrics.heightMm} mm`;
};

export const createId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export const createBlankPageDoc = (title = 'Untitled document'): PageDoc => ({
  id: createId('doc'),
  title,
  size: 'a4',
  orientation: 'portrait',
  customWidth: 210,
  customHeight: 297,
  pages: [{ id: createId('page'), background: '#ffffff', content: null }],
  lastModified: Date.now(),
});
