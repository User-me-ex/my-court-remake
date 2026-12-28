import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorFileRef } from '../types';
import { readEditorUi, storageService, writeEditorUi } from '../services/localStorageService';
import { createBlankPageDoc } from '../services/pageDocSizes';
import {
  EDITOR_OPEN_EVENT,
  EVIDENCE_OPEN_EVENT,
  PAGE_OPEN_EVENT,
  consumePendingEditorFile,
  consumePendingEvidence,
  consumePendingPageDocument,
} from '../services/appEvents';
import {
  editorFileKey,
  listEditorFiles,
  loadEditorFile,
  parseEditorFileKey,
  type EditorFileData,
  type EditorFileItem,
} from '../services/documentLibrary';
import { uploadDocuments } from '../services/documentUpload';
import { EditorFileList } from './editor/EditorFileList';
import { EditorFilePaneView } from './editor/EditorFilePaneView';
import { EditorNewMenu } from './editor/EditorNewMenu';
import { BookOpenIcon } from './Icons';

interface EditorViewProps {
  onClose: () => void;
}

const resolveInitialFile = (): EditorFileRef | null => {
  const pendingEditor = consumePendingEditorFile();
  const pendingPage = consumePendingPageDocument();
  const pendingEvidence = consumePendingEvidence();

  const candidates: Array<EditorFileRef | null> = [
    pendingEditor,
    pendingPage ? { kind: 'page', id: pendingPage } : null,
    pendingEvidence ? { kind: 'evidence', id: pendingEvidence } : null,
  ];
  const pending = candidates.find((candidate): candidate is EditorFileRef => Boolean(candidate && loadEditorFile(candidate)));
  if (pending) return pending;

  const rememberedKey = readEditorUi().activeFile;
  const remembered = rememberedKey ? parseEditorFileKey(rememberedKey) : null;
  if (remembered && loadEditorFile(remembered)) return remembered;

  const first = listEditorFiles()[0];
  return first ? { kind: first.kind, id: first.id } : null;
};

const LoadingEditor: React.FC = () => (
  <div className="grid min-h-0 flex-1 place-items-center bg-slate-100 text-sm font-semibold text-gray-500 dark:bg-slate-950 dark:text-gray-400">
    Loading editor…
  </div>
);

interface LoadedState {
  key: string;
  data: EditorFileData | null;
}

export const EditorView: React.FC<EditorViewProps> = ({ onClose }) => {
  const [initial] = useState<EditorFileRef | null>(resolveInitialFile);
  const [activeRef, setActiveRef] = useState<EditorFileRef | null>(initial);
  const [version, setVersion] = useState(0);
  const [filesOpen, setFilesOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadError, setUploadError] = useState('');
  const drawerRef = useRef<HTMLElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const openFiles = useCallback(() => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFilesOpen(true);
  }, []);
  const closeFiles = useCallback(() => setFilesOpen(false), []);
  const toggleFiles = useCallback(() => setFilesOpen((open) => !open), []);

  const refreshLibrary = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);

  const items: EditorFileItem[] = useMemo(() => listEditorFiles(), [version]);

  const loaded: LoadedState | null = useMemo(() => {
    if (!activeRef) return null;
    return { key: editorFileKey(activeRef), data: loadEditorFile(activeRef) };
  }, [activeRef, version]);

  const activeFileData = loaded?.data ?? null;

  useEffect(() => {
    if (activeRef) {
      writeEditorUi({ activeFile: editorFileKey(activeRef) });
    }
  }, [activeRef]);

  useEffect(() => {
    if (activeFileData) return;
    if (items.length === 0) {
      if (activeRef) {
        setActiveRef(null);
        writeEditorUi({ activeFile: null });
      }
      return;
    }
    const activeKey = activeRef ? editorFileKey(activeRef) : null;
    if (activeKey && items.some((item) => item.key === activeKey)) return;
    const next = items[0];
    setActiveRef({ kind: next.kind, id: next.id });
  }, [activeFileData, activeRef, items]);

  useEffect(() => {
    const onDataChanged = () => refreshLibrary();
    window.addEventListener('mycourt-data-changed', onDataChanged);
    window.addEventListener('mycourt:page-documents-changed', onDataChanged);
    return () => {
      window.removeEventListener('mycourt-data-changed', onDataChanged);
      window.removeEventListener('mycourt:page-documents-changed', onDataChanged);
    };
  }, [refreshLibrary]);

  useEffect(() => {
    const selectIfValid = (file: EditorFileRef | null): void => {
      if (file && loadEditorFile(file)) {
        setActiveRef(file);
        closeFiles();
      }
    };
    const onOpenEditorFile = () => {
      selectIfValid(consumePendingEditorFile());
    };
    const onOpenPage = (event: Event) => {
      const pendingId = consumePendingPageDocument();
      const id = (event as CustomEvent<string>).detail || pendingId;
      selectIfValid(id ? { kind: 'page', id } : null);
    };
    const onOpenEvidence = (event: Event) => {
      const pendingId = consumePendingEvidence();
      const id = (event as CustomEvent<string>).detail || pendingId;
      selectIfValid(id ? { kind: 'evidence', id } : null);
    };
    window.addEventListener(EDITOR_OPEN_EVENT, onOpenEditorFile);
    window.addEventListener(PAGE_OPEN_EVENT, onOpenPage);
    window.addEventListener(EVIDENCE_OPEN_EVENT, onOpenEvidence);
    return () => {
      window.removeEventListener(EDITOR_OPEN_EVENT, onOpenEditorFile);
      window.removeEventListener(PAGE_OPEN_EVENT, onOpenPage);
      window.removeEventListener(EVIDENCE_OPEN_EVENT, onOpenEvidence);
    };
  }, [closeFiles]);

  useEffect(() => {
    if (!filesOpen) return;
    const drawer = drawerRef.current;
    const focusableElements = () =>
      Array.from(
        drawer?.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((element) => element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0);
    const firstFocusable = focusableElements()[0];
    (firstFocusable ?? drawer)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeFiles();
        return;
      }
      if (event.key !== 'Tab' || !drawer) return;
      const focusable = focusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        drawer.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || activeElement === drawer || !drawer.contains(activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (activeElement === last || activeElement === drawer || !drawer.contains(activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const returnFocus = returnFocusRef.current;
      if (returnFocus?.isConnected) returnFocus.focus();
      else paneRef.current?.focus();
    };
  }, [closeFiles, filesOpen]);

  const handleSelect = useCallback((item: EditorFileItem) => {
    setActiveRef((current) => {
      const next: EditorFileRef = { kind: item.kind, id: item.id };
      if (current && editorFileKey(current) === item.key) return current;
      return next;
    });
    closeFiles();
  }, [closeFiles]);

  const handleNewPage = useCallback(() => {
    const created = createBlankPageDoc();
    storageService.savePageDocument(created);
    setActiveRef({ kind: 'page', id: created.id });
    closeFiles();
  }, [closeFiles]);

  const handleUploadFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    setUploadNotice('');
    setUploadError('');
    try {
      const { accepted, errors } = await uploadDocuments(files);
      if (accepted.length > 0) {
        setUploadNotice(`Uploaded ${accepted.length} ${accepted.length === 1 ? 'document' : 'documents'}.`);
        const latest = accepted[accepted.length - 1];
        setActiveRef({ kind: 'uploaded', id: latest.id });
        closeFiles();
      }
      if (errors.length > 0) setUploadError(errors.join(' '));
      refreshLibrary();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not upload those files. Please try again.');
    } finally {
      setUploading(false);
    }
  }, [closeFiles, refreshLibrary]);

  const dismissUploadMessages = useCallback(() => {
    setUploadNotice('');
    setUploadError('');
  }, []);

  const headerActions = (
    <EditorNewMenu
      compact
      onNewPage={handleNewPage}
      onUploadFiles={handleUploadFiles}
      uploading={uploading}
    />
  );

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {filesOpen && (
        <aside className="hidden w-64 shrink-0 flex-col border-r border-gray-200 xl:flex dark:border-slate-800">
          <EditorFileList
            items={items}
            activeKey={loaded?.key ?? null}
            onSelect={handleSelect}
            onNewPage={handleNewPage}
            onUploadFiles={handleUploadFiles}
            uploading={uploading}
            uploadNotice={uploadNotice}
            uploadError={uploadError}
            onDismissUploadMessage={dismissUploadMessages}
          />
        </aside>
      )}

      {filesOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 xl:hidden"
            onClick={closeFiles}
            aria-hidden
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Editor files"
            tabIndex={-1}
            className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-gray-200 bg-white shadow-2xl xl:hidden dark:border-slate-800 dark:bg-slate-950"
          >
            <EditorFileList
              items={items}
              activeKey={loaded?.key ?? null}
              onSelect={handleSelect}
              onNewPage={handleNewPage}
              onUploadFiles={handleUploadFiles}
              uploading={uploading}
              uploadNotice={uploadNotice}
              uploadError={uploadError}
              onDismissUploadMessage={dismissUploadMessages}
            />
          </aside>
        </>
      )}

      <section ref={paneRef} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {loaded && activeFileData ? (
          <React.Suspense fallback={<LoadingEditor />}>
            <EditorFilePaneView
              data={activeFileData}
              onOpenFiles={openFiles}
              onToggleFiles={toggleFiles}
              filesOpen={filesOpen}
              headerActions={headerActions}
              onChanged={refreshLibrary}
            />
          </React.Suspense>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 bg-slate-100 p-8 text-center dark:bg-slate-950">
            <button
              type="button"
              onClick={openFiles}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 dark:border-slate-700 dark:bg-slate-900 dark:text-gray-200"
            >
              Files
            </button>
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300">
              <BookOpenIcon className="h-7 w-7" />
            </span>
            <div>
              <h2 className="text-base font-bold text-gray-800 dark:text-gray-100">No files in the Editor yet</h2>
              <p className="mt-1 max-w-sm text-sm leading-relaxed text-gray-500 dark:text-gray-400">
                Create a page document or upload a file to start editing. Your uploaded documents and attachments also open here.
              </p>
            </div>
            <div className="w-full max-w-xs">
              <EditorNewMenu onNewPage={handleNewPage} onUploadFiles={handleUploadFiles} uploading={uploading} />
            </div>
            <button type="button" onClick={onClose} className="text-xs font-semibold text-gray-500 hover:underline dark:text-gray-400">
              Back to Documents
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
