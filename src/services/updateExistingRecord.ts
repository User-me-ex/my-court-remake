export const updateExistingRecord = <T>(
  getCurrent: () => T | null,
  update: (current: T) => T,
  save: (next: T) => void
): T | null => {
  const current = getCurrent();
  if (!current) return null;

  const next = update(current);
  save(next);
  return next;
};
