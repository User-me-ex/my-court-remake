import type { UploadedDocument } from '../types';
import { storageService } from './localStorageService';
import { getFileAsBase64, resizeImage } from './fileService';
import {
  MAX_UPLOAD_BYTES,
  detectDocumentMime,
  extractUploadedContent,
  formatFileSize,
  isImageMimeType,
  isSupportedUpload,
} from './documentIngest';

export interface UploadDocumentsResult {
  accepted: UploadedDocument[];
  errors: string[];
}

export const uploadDocuments = async (files: File[], caseId?: string): Promise<UploadDocumentsResult> => {
  const accepted: UploadedDocument[] = [];
  const errors: string[] = [];

  for (const file of files) {
    const name = file.name || 'document';
    const mimeType = detectDocumentMime(name, file.type);
    if (!isSupportedUpload(name, file.type || mimeType)) {
      errors.push(`${name}: this file type is not supported.`);
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      errors.push(`${name} is ${formatFileSize(file.size)}; the limit is ${formatFileSize(MAX_UPLOAD_BYTES)} per file.`);
      continue;
    }
    try {
      let data = '';
      let storedMimeType = mimeType;
      if (isImageMimeType(mimeType)) {
        try {
          const forceConvert = mimeType === 'image/gif' || mimeType === 'image/bmp';
          const resized = await resizeImage(file, 2048, forceConvert);
          data = resized.base64;
          storedMimeType = resized.mimeType || mimeType;
        } catch {
          data = await getFileAsBase64(file);
        }
      } else {
        data = await getFileAsBase64(file);
      }
      if (!data) throw new Error('the file is empty or could not be read');

      const bytes = new Uint8Array(await file.arrayBuffer());
      const extracted = isImageMimeType(storedMimeType)
        ? { text: '' }
        : await extractUploadedContent(name, mimeType, bytes);
      const doc: UploadedDocument = {
        id: `upload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        mimeType: storedMimeType,
        size: Math.max(0, Math.round((data.length * 3) / 4)),
        data,
        ...(extracted.text ? { extractedText: extracted.text } : {}),
        ...(extracted.pageCount ? { pageCount: extracted.pageCount } : {}),
        uploadedAt: Date.now(),
        ...(caseId ? { caseId } : {}),
      };
      storageService.saveUploadedDocument(doc);
      accepted.push(doc);
    } catch (error) {
      errors.push(`${name}: could not be uploaded (${error instanceof Error ? error.message : 'read error'}).`);
    }
  }

  return { accepted, errors };
};
