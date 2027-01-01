/**
 * UI text size. The value is the base page size in pixels (1rem).
 * Tailwind text sizes use rem, so every rem-based label, button and paragraph
 * grows with this value. Main body text in this app is text-sm (0.875rem).
 *
 * Most design systems use 16px for body text (USWDS, GOV.UK, Material, Apple).
 * So the default base is 18px: 0.875 x 18 = 15.75px, close to 16px.
 */
export const MIN_UI_FONT_PX = 14;
export const MAX_UI_FONT_PX = 28;
export const DEFAULT_UI_FONT_PX = 18;

export const UI_FONT_PRESETS: { label: string; px: number; hint: string }[] = [
  { label: 'Compact', px: 16, hint: 'Base 16px · main text about 14px' },
  { label: 'Standard', px: 18, hint: 'Base 18px · main text about 16px (default)' },
  { label: 'Large', px: 20, hint: 'Base 20px · main text about 18px' },
  { label: 'Extra large', px: 24, hint: 'Base 24px · main text about 21px' },
];

export const normalizeUiFontPx = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(parsed)) return DEFAULT_UI_FONT_PX;
  return Math.min(MAX_UI_FONT_PX, Math.max(MIN_UI_FONT_PX, Math.round(parsed)));
};

export const uiFontBodyPx = (basePx: unknown): number => Math.round(normalizeUiFontPx(basePx) * 0.875 * 10) / 10;
