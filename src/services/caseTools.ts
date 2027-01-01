import type { CaseRecord, UploadedDocument } from '../types';
import { storageService } from './localStorageService';
import { countCaseDocuments, filterDocsByCase, matchCase } from './caseCore';
import { extractTimeline, formatTimelineText, type TimelineEntry } from './timelineCore';
import { uploadedDocumentTypeLabel } from './documentIngest';
import { pageSizeLabel } from './pageDocSizes';

const clean = (text: string, max = 140): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

export const listCasesText = (query?: string): string => {
  const term = (query || '').trim().toLowerCase();
  const cases = storageService
    .getCases()
    .filter((item) => !term || item.name.toLowerCase().includes(term) || item.note.toLowerCase().includes(term));
  if (cases.length === 0) {
    return term
      ? 'No cases matched that search.'
      : 'No cases are saved yet. The user can add one in the Documents screen, under Cases. Without a case, all documents are in one shared list.';
  }
  const uploads = storageService.getUploadedDocuments();
  const pages = storageService.getAllPageDocuments();
  return cases
    .map((item) => {
      const total = countCaseDocuments(item.id, uploads, pages);
      return `- ${item.name} (id: ${item.id}, ${total} ${total === 1 ? 'document' : 'documents'}, updated ${new Date(item.updatedAt).toLocaleDateString()})${
        item.note ? `: ${clean(item.note)}` : ''
      }`;
    })
    .join('\n');
};

export const findCaseFromArgs = (args: Record<string, unknown>): CaseRecord | null => {
  const term = String(args?.caseId ?? args?.caseName ?? args?.case ?? '').trim();
  if (!term) return null;
  return matchCase(storageService.getCases(), term);
};

export const readCaseText = (args: Record<string, unknown>): string => {
  const name = String(args?.caseName ?? args?.case ?? args?.caseId ?? '').trim();
  if (!name) return 'Give a case name or id. Use listCases to see the saved cases.';
  const found = matchCase(storageService.getCases(), name);
  if (!found) return `No case matched "${name}". Use listCases to see the saved cases.`;
  const uploads = filterDocsByCase(storageService.getUploadedDocuments(), found.id);
  const pages = filterDocsByCase(storageService.getAllPageDocuments(), found.id);
  const lines = [
    `Case: ${found.name} (id: ${found.id})`,
    `Note: ${found.note || '(no note)'}`,
    `Documents: ${uploads.length + pages.length}`,
  ];
  if (uploads.length > 0) {
    lines.push('Uploaded documents:');
    uploads.forEach((doc) => {
      lines.push(`- ${doc.name} (${uploadedDocumentTypeLabel(doc)}, id: ${doc.id})`);
    });
  }
  if (pages.length > 0) {
    lines.push('Page documents:');
    pages.forEach((doc) => {
      lines.push(`- ${doc.title || 'Untitled document'} (${pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight)}, id: ${doc.id})`);
    });
  }
  if (uploads.length === 0 && pages.length === 0) lines.push('This case has no documents yet.');
  lines.push('Witness statements are shared, not part of one case.');
  return lines.join('\n');
};

/** Build a sorted timeline from the readable text of documents and witness statements. */
export const buildTimeline = (
  options: { caseName?: string; documentId?: string } = {}
): { ok: boolean; message: string; entries: TimelineEntry[] } => {
  const uploadsAll = storageService.getUploadedDocuments();
  const caseTerm = (options.caseName || '').trim();
  const selectedCase = caseTerm ? matchCase(storageService.getCases(), caseTerm) : null;
  if (caseTerm && !selectedCase) {
    return { ok: false, message: `No case matched "${caseTerm}". Use listCases to see the saved cases.`, entries: [] };
  }
  let uploads = selectedCase ? filterDocsByCase(uploadsAll, selectedCase.id) : uploadsAll;
  const docId = (options.documentId || '').trim();
  if (docId) {
    uploads = uploadsAll.filter((doc) => doc.id === docId);
    if (uploads.length === 0) {
      return { ok: false, message: 'That uploaded document was not found. Use listUploadedDocuments to see the documents.', entries: [] };
    }
  }
  const sources = [
    ...uploads
      .filter((doc): doc is UploadedDocument & { extractedText: string } => Boolean(doc.extractedText?.trim()))
      .map((doc) => ({ name: `Document: ${doc.name}`, text: doc.extractedText })),
    ...storageService
      .getWitnessStatements()
      .filter((item) => item.statement.trim())
      .map((item) => ({ name: `Witness: ${item.name}`, text: item.statement })),
  ];
  const entries = extractTimeline(sources);
  const scope = selectedCase ? `case "${selectedCase.name}"` : docId ? `document ${uploads[0]?.name || docId}` : 'all documents and witness statements';
  return {
    ok: true,
    entries,
    message: `Timeline from ${scope} (${sources.length} ${sources.length === 1 ? 'source' : 'sources'}, ${entries.length} ${entries.length === 1 ? 'date' : 'dates'}):\n${formatTimelineText(entries)}`,
  };
};

export const timelineText = (options: { caseName?: string; documentId?: string } = {}): string => buildTimeline(options).message;
