import { storageService } from './localStorageService';

export interface EvidenceEntry {
  id: string;
  name: string;
  mimeType: string;
  source: string;
  data: string;
  previewUrl: string;
  timestamp: number;
}

export interface EvidenceImage {
  mimeType: string;
  data: string;
}

export interface EvidenceReadOutcome {
  ok: boolean;
  result: string;
  images?: EvidenceImage[];
}

const collectEvidence = (): EvidenceEntry[] => {
  const entries: EvidenceEntry[] = [];
  storageService.getAllHistories().forEach((history) => {
    history.messages.forEach((message, index) => {
      const attachment = message.attachment;
      if (!attachment) return;
      let data = attachment.data || '';
      let mimeType = attachment.mimeType || 'image/png';
      if (!data && attachment.previewUrl?.startsWith('data:')) {
        const match = /^data:([^;]+);base64,(.*)$/s.exec(attachment.previewUrl);
        if (match) {
          mimeType = match[1];
          data = match[2];
        }
      }
      entries.push({
        id: `${history.key}#${index}`,
        name: attachment.name || 'attachment',
        mimeType,
        source: history.title || 'Conversation',
        data,
        previewUrl: attachment.previewUrl || '',
        timestamp: message.timestamp || history.timestamp || 0,
      });
    });
  });
  return entries.sort((a, b) => b.timestamp - a.timestamp);
};

export const getEvidenceEntries = (query?: string): EvidenceEntry[] => {
  const term = (query || '').trim().toLowerCase();
  return collectEvidence().filter(
    (entry) => !term || entry.name.toLowerCase().includes(term) || entry.source.toLowerCase().includes(term)
  );
};

export const listEvidenceText = (query?: string): string => {
  const entries = getEvidenceEntries(query).slice(0, 50);
  if (entries.length === 0) return 'The user has no attachments saved in Documents.';
  return entries
    .map(
      (entry) =>
        `- ${entry.name} (${entry.mimeType}, from conversation "${entry.source}", ${new Date(entry.timestamp).toLocaleDateString()}, id: ${entry.id})`
    )
    .join('\n');
};

export const readEvidence = (args: Record<string, unknown>): EvidenceReadOutcome => {
  const id = String(args?.evidenceId ?? '').trim();
  const name = String(args?.name ?? '').trim().toLowerCase();
  const entries = collectEvidence();
  let entry = id ? entries.find((item) => item.id === id) : undefined;
  if (!entry && name) {
    entry = entries.find((item) => item.name.toLowerCase() === name) || entries.find((item) => item.name.toLowerCase().includes(name));
  }
  if (!entry && !id && !name) entry = entries[0];
  if (!entry) return { ok: false, result: 'That attachment was not found. Use listEvidence to see the saved attachments.' };
  if (!entry.data) {
    return {
      ok: false,
      result: `Attachment "${entry.name}" is saved in the conversation preview but its image data is missing, so it cannot be viewed.`,
    };
  }
  return {
    ok: true,
    result: `Attachment "${entry.name}" (${entry.mimeType}) from conversation "${entry.source}", attached ${new Date(entry.timestamp).toLocaleDateString()}. The image is included in this tool result for you to look at. Describe or answer from what you see in the image.`,
    images: [{ mimeType: entry.mimeType, data: entry.data }],
  };
};
