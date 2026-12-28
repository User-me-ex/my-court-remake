export const appendTranscriptText = (current: string, incoming: string): string => {
  const previous = current.trimEnd();
  const next = incoming.trim();
  if (!next) return previous;
  if (!previous) return next;
  if (previous === next || previous.endsWith(next)) return current;
  if (next.startsWith(previous.trim())) return next;

  const maxOverlap = Math.min(previous.length, next.length);
  for (let size = maxOverlap; size >= 3; size -= 1) {
    if (previous.slice(-size) === next.slice(0, size)) {
      return previous + next.slice(size);
    }
  }

  const needsSpace = !/\s$/.test(previous) && !/^[,.;:!?…)}\]]/.test(next);
  return `${previous}${needsSpace ? ' ' : ''}${next}`;
};
