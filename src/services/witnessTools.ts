import type { WitnessStatement } from '../types';
import { storageService } from './localStorageService';
import { normalizeWitnessSide, witnessSideLabel as sideLabel } from './witnessCore';

export { normalizeWitnessSide };
export type { WitnessSide } from './witnessCore';

const preview = (text: string, max = 120): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

export const listWitnessesText = (query?: string): string => {
  const term = (query || '').trim().toLowerCase();
  const list = storageService.getWitnessStatements().filter(
    (item) =>
      !term ||
      item.name.toLowerCase().includes(term) ||
      item.statement.toLowerCase().includes(term)
  );
  if (list.length === 0) {
    return term
      ? 'No witness statements matched that search.'
      : 'No witness statements are saved yet. The user can add one in the Documents screen, under Witness statements.';
  }
  return list
    .map(
      (item) =>
        `- ${item.name} (${sideLabel(item.side)}, ${item.statement.length.toLocaleString()} characters, saved ${new Date(
          item.updatedAt
        ).toLocaleDateString()}, id: ${item.id}): ${preview(item.statement)}`
    )
    .join('\n');
};

export const findWitness = (args: Record<string, unknown>): WitnessStatement | null => {
  const id = String(args?.witnessId ?? args?.id ?? '').trim();
  const name = String(args?.name ?? args?.query ?? '').trim().toLowerCase();
  const list = storageService.getWitnessStatements();
  let item = id ? list.find((entry) => entry.id === id) : undefined;
  if (!item && name) {
    item = list.find((entry) => entry.name.toLowerCase() === name) || list.find((entry) => entry.name.toLowerCase().includes(name));
  }
  return item || null;
};

export const readWitnessText = (args: Record<string, unknown>): string => {
  const item = findWitness(args || {});
  if (!item) {
    return 'That witness statement was not found. Use listWitnesses to see the saved witnesses and their ids.';
  }
  return `Witness: ${item.name}\nSide: ${sideLabel(item.side)}\nSaved: ${new Date(item.updatedAt).toLocaleDateString()} (id: ${item.id})\nStatement (the witness's own words):\n${item.statement}`;
};
