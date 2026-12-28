import type { EditorFileKind, EditorFileRef, PageDoc, UploadedDocument } from '../types';
import { storageService } from './localStorageService';
import { getEvidenceEntries, type EvidenceEntry } from './evidenceTools';
import { formatFileSize, uploadedDocumentTypeLabel } from './documentIngest';
import { pageSizeLabel } from './pageDocSizes';


const FILE_KINDS: EditorFileKind[] = ['page', 'uploaded', 'evidence'];

export interface EditorFileItem extends EditorFileRef {
  key: string;
  title: string;
  subtitle: string;
  updatedAt: number;
}

export type EditorFileData =
  | { kind: 'page'; item: EditorFileItem; pageDoc: PageDoc }
  | { kind: 'uploaded'; item: EditorFileItem; uploadedDoc: UploadedDocument }
  | { kind: 'evidence'; item: EditorFileItem; evidence: EvidenceEntry };

export const editorFileKey = (ref: EditorFileRef): string => `${ref.kind}:${ref.id}`;

export const parseEditorFileKey = (key: string): EditorFileRef | null => {
  const separator = key.indexOf(':');
  if (separator <= 0) return null;
  const kind = key.slice(0, separator) as EditorFileKind;
  const id = key.slice(separator + 1);
  if (!id || !FILE_KINDS.includes(kind)) return null;
  return { kind, id };
};

const pageItem = (doc: PageDoc): EditorFileItem => ({
  kind: 'page',
  id: doc.id,
  key: editorFileKey({ kind: 'page', id: doc.id }),
  title: doc.title || 'Untitled document',
  subtitle: `Page document · ${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'} · ${pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight).split(' · ')[0]}`,
  updatedAt: doc.lastModified,
});

const uploadedItem = (doc: UploadedDocument): EditorFileItem => ({
  kind: 'uploaded',
  id: doc.id,
  key: editorFileKey({ kind: 'uploaded', id: doc.id }),
  title: doc.name,
  subtitle: `Uploaded ${uploadedDocumentTypeLabel(doc)} · ${formatFileSize(doc.size)}${doc.extractedText ? ` · ${doc.extractedText.length.toLocaleString()} chars` : ''}`,
  updatedAt: doc.uploadedAt,
});

const evidenceItem = (entry: EvidenceEntry): EditorFileItem => ({
  kind: 'evidence',
  id: entry.id,
  key: editorFileKey({ kind: 'evidence', id: entry.id }),
  title: entry.name,
  subtitle: `Attachment · from ${entry.source}`,
  updatedAt: entry.timestamp,
});

export const listEditorFiles = (): EditorFileItem[] => {
  const pages = storageService.getAllPageDocuments().map(pageItem);
  const uploads = storageService.getUploadedDocuments().map(uploadedItem);
  const evidence = getEvidenceEntries().map(evidenceItem);
  return [...pages, ...uploads, ...evidence].sort((a, b) => b.updatedAt - a.updatedAt);
};

export const loadEditorFile = (ref: EditorFileRef): EditorFileData | null => {
  switch (ref.kind) {
    case 'page': {
      const pageDoc = storageService.getPageDocument(ref.id);
      return pageDoc ? { kind: 'page', item: pageItem(pageDoc), pageDoc } : null;
    }
    case 'uploaded': {
      const uploadedDoc = storageService.getUploadedDocument(ref.id);
      return uploadedDoc ? { kind: 'uploaded', item: uploadedItem(uploadedDoc), uploadedDoc } : null;
    }
    case 'evidence': {
      const evidence = getEvidenceEntries().find((entry) => entry.id === ref.id);
      return evidence ? { kind: 'evidence', item: evidenceItem(evidence), evidence } : null;
    }
    default:
      return null;
  }
};

export const getEditorFileItem = (ref: EditorFileRef): EditorFileItem | null => loadEditorFile(ref)?.item ?? null;
