import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { UploadedDocument } from '../../types';
import { storageService } from '../../services/localStorageService';
import {
  blobFromBase64,
  formatFileSize,
  isImageMimeType,
  isPdfMimeType,
  uploadedDocumentDataUrl,
  uploadedDocumentTypeLabel,
} from '../../services/documentIngest';
import { EditorFilePane } from './EditorFilePane';

interface UploadedDocumentPaneProps {
  doc: UploadedDocument;
  onOpenFiles: () => void;
  headerActions?: React.ReactNode;
}

type ViewMode = 'preview' | 'text';

const autosaveDelay = 600;

export const UploadedDocumentPane: React.FC<UploadedDocumentPaneProps> = ({ doc, onOpenFiles, headerActions }) => {
  const isImage = isImageMimeType(doc.mimeType);
  const isPdf = isPdfMimeType(doc.mimeType);
  const hasText = Boolean(doc.extractedText);
  const [viewMode, setViewMode] = useState<ViewMode>(hasText && !isImage && !isPdf ? 'text' : 'preview');
  const [text, setText] = useState(doc.extractedText || '');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [pdfUrl, setPdfUrl] = useState('');
  const textRef = useRef(doc.extractedText || '');
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isPdf) {
      setPdfUrl('');
      return;
    }
    const url = URL.createObjectURL(blobFromBase64(doc.data, doc.mimeType));
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [doc.data, doc.mimeType, isPdf]);

  const persist = useCallback(() => {
    if (!dirtyRef.current) return;
    const latest = storageService.getUploadedDocument(doc.id);
    dirtyRef.current = false;
    if (!latest) return;
    storageService.saveUploadedDocument({ ...latest, extractedText: textRef.current });
    setSaveStatus('saved');
  }, [doc.id]);

  useEffect(
    () => () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyRef.current) {
        try {
          persist();
        } catch {
          /* ignore */
        }
      }
    },
    [persist]
  );

  const handleTextChange = (value: string) => {
    textRef.current = value;
    setText(value);
    dirtyRef.current = true;
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      persist();
    }, autosaveDelay);
  };

  const canToggleText = hasText && (isImage || isPdf);
  const showTextEditor = viewMode === 'text' && hasText;
  const title = doc.name;
  const subtitle = `${uploadedDocumentTypeLabel(doc)} · ${formatFileSize(doc.size)}${doc.pageCount ? ` · ${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}` : ''}`;

  return (
    <EditorFilePane
      title={title}
      subtitle={subtitle}
      onOpenFiles={onOpenFiles}
      headerActions={headerActions}
      status={
        showTextEditor ? (
          <span className="hidden text-[11px] text-gray-400 sm:inline">{saveStatus === 'saving' ? 'Saving…' : 'Saved'}</span>
        ) : undefined
      }
    >
      {canToggleText && (
        <div className="flex shrink-0 items-center gap-1 border-b border-gray-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setViewMode('preview')}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
              viewMode === 'preview' ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300' : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-slate-800'
            }`}
          >
            Preview
          </button>
          <button
            type="button"
            onClick={() => setViewMode('text')}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
              viewMode === 'text' ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300' : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-slate-800'
            }`}
          >
            Editable text
          </button>
        </div>
      )}

      {showTextEditor ? (
        <>
          <p className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
            This edits the readable text copy used by the AI. The original uploaded file stays unchanged.
          </p>
          <textarea
            value={text}
            onChange={(event) => handleTextChange(event.target.value)}
            aria-label={`Editable text for ${doc.name}`}
            placeholder="Start writing…"
            spellCheck
            className="min-h-0 flex-1 w-full resize-none bg-white p-5 text-[15px] leading-7 text-gray-900 focus:outline-none dark:bg-slate-900 dark:text-gray-100"
          />
        </>
      ) : isImage ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black/90 p-4">
          <img src={uploadedDocumentDataUrl(doc)} alt={doc.name} className="max-h-full max-w-full object-contain" />
        </div>
      ) : isPdf ? (
        pdfUrl ? (
          <iframe title={doc.name} src={pdfUrl} className="min-h-0 w-full flex-1 border-0 bg-gray-100" />
        ) : (
          <div className="grid min-h-0 flex-1 place-items-center text-sm text-gray-500">Opening PDF preview…</div>
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm leading-relaxed text-gray-500 dark:border-slate-800 dark:bg-slate-900 dark:text-gray-400">
            No readable text preview is available in the browser for this file. The original file is saved and can be used by the AI when it reads this document.
          </p>
        </div>
      )}
    </EditorFilePane>
  );
};
