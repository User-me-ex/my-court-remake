import type { WitnessStatement } from '../types';

export type WitnessSide = WitnessStatement['side'];

/** Map the words a model or a form sends to one of the three sides. */
export const normalizeWitnessSide = (value: unknown): WitnessSide => {
  const text = String(value ?? '').trim().toLowerCase();
  if (text === 'my side' || text === 'other side' || text === 'not sure') return text;
  if (text.includes('other') || text.includes('oppos') || text.includes('against')) return 'other side';
  if (text.includes('my') || text.includes('our') || text.includes('client') || text.includes('sup')) return 'my side';
  return 'not sure';
};

export const witnessSideLabel = (side: WitnessSide): string => {
  if (side === 'my side') return 'my side';
  if (side === 'other side') return 'other side';
  return 'side not sure';
};
