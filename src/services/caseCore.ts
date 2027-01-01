import type { CaseRecord, PageDoc, UploadedDocument } from '../types';

export const MAX_CASE_NAME = 120;
export const MAX_CASE_NOTE = 2000;

export interface CaseInputCheck {
  ok: boolean;
  error: string;
  name: string;
  note: string;
}

export const checkCaseInput = (name: unknown, note: unknown): CaseInputCheck => {
  const cleanName = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CASE_NAME);
  const cleanNote = String(note ?? '').trim().slice(0, MAX_CASE_NOTE);
  if (!cleanName) {
    return { ok: false, error: 'Type a case name.', name: cleanName, note: cleanNote };
  }
  return { ok: true, error: '', name: cleanName, note: cleanNote };
};

export const matchCase = (cases: CaseRecord[], query: unknown): CaseRecord | null => {
  const term = String(query ?? '').trim().toLowerCase();
  if (!term) return null;
  return (
    cases.find((item) => item.id === String(query ?? '').trim()) ||
    cases.find((item) => item.name.toLowerCase() === term) ||
    cases.find((item) => item.name.toLowerCase().includes(term)) ||
    null
  );
};

export const filterDocsByCase = <T extends { caseId?: string }>(docs: T[], caseId: string | null | undefined): T[] =>
  caseId ? docs.filter((doc) => doc.caseId === caseId) : docs;

export const countCaseDocuments = (
  caseId: string,
  uploads: UploadedDocument[],
  pageDocs: PageDoc[]
): number => uploads.filter((doc) => doc.caseId === caseId).length + pageDocs.filter((doc) => doc.caseId === caseId).length;
