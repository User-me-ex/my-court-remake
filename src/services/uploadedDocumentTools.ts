import type { UploadedDocument } from '../types';
import { BIG_DOCUMENT_CHARS } from '../constants';
import { getDocumentIndex } from './documentIndexService';
import { storageService } from './localStorageService';
import type { EvidenceImage } from './evidenceTools';
import { matchCase } from './caseCore';
import {
  formatFileSize,
  isImageMimeType,
  isOfficeMimeType,
  isPdfMimeType,
  uploadedDocumentTypeLabel,
} from './documentIngest';

const MAX_TOOL_INLINE_BASE64 = 12_000_000;
const TEXT_CHUNK_SIZE = 5000;

export interface UploadedDocumentReadOutcome {
  ok: boolean;
  result: string;
  images?: EvidenceImage[];
}

const listLine = (doc: UploadedDocument): string => {
  const pages = doc.pageCount ? `, ${doc.pageCount} pages` : '';
  const index = doc.extractedText ? getDocumentIndex(doc.id) : null;
  const searchInfo = index
    ? `, indexed in ${index.parts.length} parts for searchDocuments`
    : doc.extractedText && doc.extractedText.length >= BIG_DOCUMENT_CHARS
      ? ', long file: call embedDocuments then searchDocuments instead of reading it whole'
      : '';
  const textInfo = doc.extractedText
    ? `, ${doc.extractedText.length.toLocaleString()} characters extracted${searchInfo}`
    : isImageMimeType(doc.mimeType)
      ? ', image'
      : ', original available for direct reading';
  return `- ${doc.name} (${uploadedDocumentTypeLabel(doc)}${pages}, ${formatFileSize(doc.size)}, uploaded ${new Date(doc.uploadedAt).toLocaleDateString()}, id: ${doc.id}${textInfo})`;
};

export const listUploadedDocumentsText = (query?: string, caseName?: string): string => {
  const term = (query || '').trim().toLowerCase();
  const caseTerm = (caseName || '').trim();
  const selectedCase = caseTerm ? matchCase(storageService.getCases(), caseTerm) : null;
  if (caseTerm && !selectedCase) return `No case matched "${caseTerm}". Use listCases to see the saved cases.`;
  const docs = storageService
    .getUploadedDocuments()
    .filter(
      (doc) =>
        (!selectedCase || doc.caseId === selectedCase.id) &&
        (!term ||
          doc.name.toLowerCase().includes(term) ||
          uploadedDocumentTypeLabel(doc).toLowerCase().includes(term) ||
          (doc.extractedText || '').toLowerCase().includes(term))
    )
    .slice(0, 50);
  if (docs.length === 0) {
    return term
      ? 'No uploaded documents matched that search.'
      : 'No documents have been uploaded in the Documents screen yet.';
  }
  return docs.map(listLine).join('\n');
};

export const findUploadedDocument = (args: Record<string, unknown>): UploadedDocument | null => {
  const id = String(args?.documentId ?? args?.fileId ?? args?.id ?? '').trim();
  const name = String(args?.name ?? args?.query ?? '').trim().toLowerCase();
  const docs = storageService.getUploadedDocuments();
  let doc = id ? docs.find((item) => item.id === id) : undefined;
  if (!doc && name) {
    doc = docs.find((item) => item.name.toLowerCase() === name) || docs.find((item) => item.name.toLowerCase().includes(name));
  }
  if (!doc && !id && !name) doc = docs[0];
  return doc || null;
};

export const readUploadedDocument = (args: Record<string, unknown>): UploadedDocumentReadOutcome => {
  const doc = findUploadedDocument(args || {});
  if (!doc) {
    return {
      ok: false,
      result: 'That uploaded document was not found. Use listUploadedDocuments to see the documents in the Documents screen.',
    };
  }

  const start = Math.max(0, Math.floor(Number(args?.startChar) || 0));
  const header = `Document "${doc.name}" (${uploadedDocumentTypeLabel(doc)}, ${formatFileSize(doc.size)}${
    doc.pageCount ? `, ${doc.pageCount} pages` : ''
  }, id: ${doc.id}).`;
  const images: EvidenceImage[] = [];

  if (isImageMimeType(doc.mimeType)) {
    if (!doc.data) return { ok: false, result: `${header} The image data is missing, so it cannot be viewed.` };
    images.push({ mimeType: doc.mimeType, data: doc.data });
    return {
      ok: true,
      result: `${header} The image is included in this tool result. Look at it directly and answer from what you see.`,
      images,
    };
  }

  const binaryKind = isPdfMimeType(doc.mimeType) || isOfficeMimeType(doc.mimeType);
  const canAttachOriginal = doc.data.length > 0 && doc.data.length <= MAX_TOOL_INLINE_BASE64;
  const attachedOriginal = binaryKind && canAttachOriginal && start === 0;
  if (attachedOriginal) images.push({ mimeType: doc.mimeType, data: doc.data });

  const text = doc.extractedText || '';
  if (text.length > 0) {
    const part = text.slice(start, start + TEXT_CHUNK_SIZE);
    const end = start + part.length;
    const longFileNote =
      start === 0 && text.length >= BIG_DOCUMENT_CHARS
        ? `\nThis file is long (${text.length.toLocaleString()} characters, about ${Math.round(
            text.length / 2000
          )} pages). For a question about a few points, call embedDocuments once and then searchDocuments; for exact or wide reading, call readUploadedDocument again with a higher startChar.`
        : '';
    return {
      ok: true,
      result: `${header}${attachedOriginal ? ' The original file is also attached to this tool result.' : ''} Extracted text, characters ${start}-${end} of ${text.length}:\n${part}\n${
        end < text.length
          ? 'Call readUploadedDocument again with a higher startChar to read more of this document.'
          : 'This is the end of the extracted text.'
      }${longFileNote}`,
      ...(images.length > 0 ? { images } : {}),
    };
  }

  if (attachedOriginal) {
    return {
      ok: true,
      result: `${header} The original file is attached to this tool result. Read it directly and answer from its content.`,
      images,
    };
  }

  if (binaryKind) {
    return {
      ok: false,
      result: `${header} No text could be extracted, and the file is too large to attach directly (${formatFileSize(
        doc.size
      )}). Ask the user to upload a smaller version or paste the relevant text.`,
    };
  }

  return {
    ok: false,
    result: `${header} No readable text was extracted from this file. The user can try downloading it or uploading a different format.`,
  };
};
