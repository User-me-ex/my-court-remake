import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CaseRecord, EditorFileRef, PageDoc, UploadedDocument, WitnessStatement } from '../types';
import { storageService } from '../services/localStorageService';
import { checkCaseInput, countCaseDocuments } from '../services/caseCore';
import { buildTimeline } from '../services/caseTools';
import type { TimelineEntry } from '../services/timelineCore';
import { DOCUMENT_TEMPLATES } from '../services/documentTemplates';
import { createDocumentFromTemplate } from '../services/documentTemplateService';
import { createBlankPageDoc, pageSizeLabel } from '../services/pageDocSizes';
import {
  EXPORT_FORMAT_LABELS,
  PAGE_DOC_EXPORT_FORMATS,
  downloadPageDocFile,
  downloadUploadedDocumentFile,
  uploadedDocumentFormats,
  type ExportFormat,
} from '../services/documentExport';
import { getEvidenceEntries } from '../services/evidenceTools';
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_ACCEPT,
  formatFileSize,
  isImageMimeType,
  uploadedDocumentDataUrl,
  uploadedDocumentTypeLabel,
} from '../services/documentIngest';
import { uploadDocuments } from '../services/documentUpload';
import { DownIcon, DownloadIcon, EditIcon, FileIcon, PlusIcon, SearchIcon, TrashIcon, UploadIcon } from './Icons';

interface AttachmentEntry {
  id: string;
  name: string;
  mimeType: string;
  previewUrl: string;
  source: string;
}

const isImage = (mimeType: string) => mimeType.startsWith('image/');

interface DownloadOption {
  value: string;
  label: string;
}

const DownloadMenuButton: React.FC<{
  name: string;
  options: DownloadOption[];
  onSelect: (value: string) => void;
  disabled?: boolean;
  variant?: 'icon' | 'button';
}> = ({ name, options, onSelect, disabled = false, variant = 'icon' }) => {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, right: 0 });
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node) || buttonRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const closeOnViewportChange = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', closeOnViewportChange, true);
    window.addEventListener('resize', closeOnViewportChange);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', closeOnViewportChange, true);
      window.removeEventListener('resize', closeOnViewportChange);
    };
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) {
        setPosition({
          top: Math.min(window.innerHeight - 280, rect.bottom + 6),
          right: Math.max(8, window.innerWidth - rect.right),
        });
      }
    }
    setOpen((value) => !value);
  };

  return (
    <>
      {variant === 'icon' ? (
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          disabled={disabled}
          className="inline-flex items-center gap-0.5 rounded-lg p-1.5 text-gray-400 hover:text-primary-500 disabled:opacity-40"
          aria-label={`Download ${name}`}
          aria-expanded={open}
          title={disabled ? 'Preparing download...' : `Download ${name}`}
        >
          <DownloadIcon className="w-4 h-4" />
          <DownIcon className="w-3 h-3" />
        </button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold dark:border-slate-700 disabled:opacity-40"
          aria-label={`Download ${name}`}
          aria-expanded={open}
        >
          <DownloadIcon className="w-4 h-4" /> Download <DownIcon className="w-3 h-3" />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-[120] w-64 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
            style={{ top: position.top, right: position.right }}
          >
            <p className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-gray-400">Download as</p>
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSelect(option.value);
                }}
                className="block w-full px-3 py-2 text-left text-xs font-medium text-gray-700 hover:bg-primary-50 hover:text-primary-700 dark:text-gray-200 dark:hover:bg-slate-800 dark:hover:text-primary-300"
              >
                {option.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};

interface DocumentsProps {
  onOpenInEditor: (file: EditorFileRef) => void;
}

const ACTIVE_CASE_KEY = 'mycourt:active-case';
const readActiveCase = (): string | null => {
  try {
    return sessionStorage.getItem(ACTIVE_CASE_KEY);
  } catch {
    return null;
  }
};

export const Documents: React.FC<DocumentsProps> = ({ onOpenInEditor }) => {
  const [pageDocs, setPageDocs] = useState<PageDoc[]>([]);
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDocument[]>([]);
  const [attachments, setAttachments] = useState<AttachmentEntry[]>([]);
  const [witnesses, setWitnesses] = useState<WitnessStatement[]>([]);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(readActiveCase);
  const [caseFormOpen, setCaseFormOpen] = useState(false);
  const [caseEditId, setCaseEditId] = useState<string | null>(null);
  const [caseName, setCaseName] = useState('');
  const [caseNote, setCaseNote] = useState('');
  const [caseError, setCaseError] = useState('');
  const [templateId, setTemplateId] = useState(DOCUMENT_TEMPLATES[0]?.id || '');
  const [timeline, setTimeline] = useState<TimelineEntry[] | null>(null);
  const [witnessFormOpen, setWitnessFormOpen] = useState(false);
  const [witnessId, setWitnessId] = useState<string | null>(null);
  const [witnessName, setWitnessName] = useState('');
  const [witnessSide, setWitnessSide] = useState<WitnessStatement['side']>('my side');
  const [witnessText, setWitnessText] = useState('');
  const [witnessError, setWitnessError] = useState('');
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const reloadAll = () => {
    setPageDocs(storageService.getAllPageDocuments());
    setUploadedDocs(storageService.getUploadedDocuments());
    setWitnesses(storageService.getWitnessStatements());
    const nextCases = storageService.getCases();
    setCases(nextCases);
    setActiveCaseId((current) => {
      if (current && nextCases.some((item) => item.id === current)) return current;
      try {
        sessionStorage.removeItem(ACTIVE_CASE_KEY);
      } catch {
        /* session storage can be blocked; the selection is then only in memory */
      }
      return null;
    });
    setAttachments(
      getEvidenceEntries().map((entry) => ({
        id: entry.id,
        name: entry.name,
        mimeType: entry.mimeType,
        previewUrl: entry.previewUrl,
        source: entry.source,
      }))
    );
  };

  useEffect(() => {
    reloadAll();
  }, []);

  useEffect(() => {
    const reloadPageDocs = () => setPageDocs(storageService.getAllPageDocuments());
    const onDataChanged = () => reloadAll();

    window.addEventListener('mycourt:page-documents-changed', reloadPageDocs);
    window.addEventListener('mycourt-data-changed', onDataChanged);
    return () => {
      window.removeEventListener('mycourt:page-documents-changed', reloadPageDocs);
      window.removeEventListener('mycourt-data-changed', onDataChanged);
    };
  }, []);

  const term = search.trim().toLowerCase();
  const filteredPageDocs = useMemo(
    () =>
      pageDocs.filter(
        (doc) =>
          (!activeCaseId || doc.caseId === activeCaseId) && (term ? doc.title.toLowerCase().includes(term) : true)
      ),
    [pageDocs, term, activeCaseId]
  );
  const filteredAttachments = useMemo(
    () => attachments.filter((a) => (term ? a.name.toLowerCase().includes(term) || a.source.toLowerCase().includes(term) : true)),
    [attachments, term]
  );
  const filteredWitnesses = useMemo(
    () =>
      witnesses.filter((item) =>
        term
          ? item.name.toLowerCase().includes(term) || item.statement.toLowerCase().includes(term)
          : true
      ),
    [witnesses, term]
  );
  const filteredUploadedDocs = useMemo(
    () =>
      uploadedDocs.filter(
        (doc) =>
          (!activeCaseId || doc.caseId === activeCaseId) &&
          (term
            ? doc.name.toLowerCase().includes(term) ||
              uploadedDocumentTypeLabel(doc).toLowerCase().includes(term) ||
              (doc.extractedText || '').toLowerCase().includes(term)
            : true)
      ),
    [uploadedDocs, term, activeCaseId]
  );

  const activeCase = cases.find((item) => item.id === activeCaseId) || null;

  const handleFilesSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;

    setUploading(true);
    setUploadError('');
    setUploadNotice('');
    try {
      const { accepted, errors } = await uploadDocuments(files, activeCaseId || undefined);
      setUploadedDocs(storageService.getUploadedDocuments());
      if (accepted.length > 0) {
        setUploadNotice(`${accepted.length} document${accepted.length === 1 ? '' : 's'} uploaded and ready for the AI to read.`);
      }
      if (errors.length > 0) setUploadError(errors.join(' '));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not upload those files. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const deleteUploadedDoc = (id: string) => {
    storageService.deleteUploadedDocument(id);
    setUploadedDocs(storageService.getUploadedDocuments());
  };

  const runDownload = async (key: string, task: () => Promise<unknown>) => {
    setDownloadingKey(key);
    setDownloadError('');
    try {
      await task();
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : 'Could not prepare that download.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const downloadUploadedDoc = (doc: UploadedDocument, format: ExportFormat | 'original') => {
    const key = `uploaded:${doc.id}`;
    void runDownload(key, () => downloadUploadedDocumentFile(doc, format));
  };

  const downloadPageDoc = (doc: PageDoc, format: ExportFormat) => {
    const key = `page:${doc.id}`;
    void runDownload(key, () => downloadPageDocFile(doc, format));
  };

  const pageDownloadOptions: DownloadOption[] = PAGE_DOC_EXPORT_FORMATS.map((format) => ({
    value: format,
    label: EXPORT_FORMAT_LABELS[format],
  }));

  const uploadedDownloadOptions = (doc: UploadedDocument): DownloadOption[] =>
    uploadedDocumentFormats(doc).map((format) => ({
      value: format,
      label: format === 'original' ? 'Original file' : EXPORT_FORMAT_LABELS[format],
    }));

  const createDocument = () => {
    const doc = createBlankPageDoc();
    if (activeCaseId) doc.caseId = activeCaseId;
    storageService.savePageDocument(doc);
    setPageDocs(storageService.getAllPageDocuments());
    onOpenInEditor({ kind: 'page', id: doc.id });
  };

  const createFromTemplate = () => {
    if (!templateId) return;
    const outcome = createDocumentFromTemplate({ templateId, caseId: activeCaseId || undefined });
    if (!outcome.ok || !outcome.docId) {
      setDownloadError(outcome.message);
      return;
    }
    setPageDocs(storageService.getAllPageDocuments());
    onOpenInEditor({ kind: 'page', id: outcome.docId });
  };

  const deleteDocument = (id: string) => {
    storageService.deletePageDocument(id);
    setPageDocs(storageService.getAllPageDocuments());
  };

  const moveUploadedDocToCase = (id: string, caseId: string) => {
    const doc = storageService.getUploadedDocument(id);
    if (!doc) return;
    storageService.saveUploadedDocument({ ...doc, caseId: caseId || undefined });
    setUploadedDocs(storageService.getUploadedDocuments());
  };

  const movePageDocToCase = (id: string, caseId: string) => {
    const doc = storageService.getPageDocument(id);
    if (!doc) return;
    storageService.savePageDocument({ ...doc, caseId: caseId || undefined });
    setPageDocs(storageService.getAllPageDocuments());
  };

  const openCaseForm = (item?: CaseRecord) => {
    setCaseError('');
    setCaseEditId(item?.id || null);
    setCaseName(item?.name || '');
    setCaseNote(item?.note || '');
    setCaseFormOpen(true);
  };

  const saveCaseForm = () => {
    const check = checkCaseInput(caseName, caseNote);
    if (!check.ok) {
      setCaseError(check.error);
      return;
    }
    const existing = caseEditId ? storageService.getCase(caseEditId) : null;
    const now = Date.now();
    storageService.saveCase({
      id: existing?.id || `case_${now}`,
      name: check.name,
      note: check.note,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    setCases(storageService.getCases());
    setCaseFormOpen(false);
    setCaseError('');
  };

  const deleteCase = (id: string) => {
    storageService.deleteCase(id);
    setCases(storageService.getCases());
    setPageDocs(storageService.getAllPageDocuments());
    setUploadedDocs(storageService.getUploadedDocuments());
    if (activeCaseId === id) selectCase(null);
    if (caseEditId === id) setCaseFormOpen(false);
  };

  const selectCase = (id: string | null) => {
    setActiveCaseId(id);
    try {
      if (id) sessionStorage.setItem(ACTIVE_CASE_KEY, id);
      else sessionStorage.removeItem(ACTIVE_CASE_KEY);
    } catch {
      /* session storage can be blocked; the selection is then only in memory */
    }
    setTimeline(null);
  };

  const buildTimelineNow = () => {
    const outcome = buildTimeline({ caseName: activeCaseId || undefined });
    if (!outcome.ok) {
      setDownloadError(outcome.message);
      return;
    }
    setTimeline(outcome.entries);
  };

  const openWitnessForm = (item?: WitnessStatement) => {
    setWitnessError('');
    setWitnessId(item?.id || null);
    setWitnessName(item?.name || '');
    setWitnessSide(item?.side || 'my side');
    setWitnessText(item?.statement || '');
    setWitnessFormOpen(true);
  };

  const closeWitnessForm = () => {
    setWitnessFormOpen(false);
    setWitnessError('');
  };

  const saveWitnessForm = () => {
    const name = witnessName.trim();
    const statement = witnessText.trim();
    if (!name || !statement) {
      setWitnessError('Type the witness name and the statement in the witness\'s own words.');
      return;
    }
    storageService.saveWitnessStatement({
      id: witnessId || `witness_${Date.now()}`,
      name,
      side: witnessSide,
      statement,
      updatedAt: Date.now(),
    });
    setWitnesses(storageService.getWitnessStatements());
    setWitnessFormOpen(false);
    setWitnessError('');
  };

  const deleteWitness = (id: string) => {
    storageService.deleteWitnessStatement(id);
    setWitnesses(storageService.getWitnessStatements());
  };

  return (
    <div className="p-4 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div className="relative">
        <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search cases, documents, uploads, witnesses and attachments"
          className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      </div>

      {downloadError && (
        <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <span className="min-w-0 flex-1">{downloadError}</span>
          <button type="button" onClick={() => setDownloadError('')} className="shrink-0 font-bold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <FileIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">Cases</h2>
          <span className="ml-auto text-xs text-gray-400">{cases.length}</span>
          <button
            onClick={() => openCaseForm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
          >
            <PlusIcon className="w-4 h-4" /> Add case
          </button>
        </div>
        <p className="px-5 pt-4 text-xs text-gray-500 dark:text-gray-400">
          A case keeps its own uploaded files and page documents together, so two matters stay apart. Pick a case to show only its documents. Uploads and new documents go into the selected case. Witness statements are shared with every case.
        </p>
        {caseFormOpen && (
          <div className="mx-5 mt-3 space-y-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 p-3">
            <input
              value={caseName}
              onChange={(e) => setCaseName(e.target.value)}
              placeholder="Case name"
              aria-label="Case name"
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <textarea
              value={caseNote}
              onChange={(e) => setCaseNote(e.target.value)}
              placeholder="Short note about the case (optional)"
              aria-label="Case note"
              rows={2}
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            {caseError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{caseError}</p>}
            <div className="flex items-center gap-2">
              <button
                onClick={saveCaseForm}
                className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
              >
                {caseEditId ? 'Save case' : 'Create case'}
              </button>
              <button
                onClick={() => {
                  setCaseFormOpen(false);
                  setCaseError('');
                }}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2 px-5">
          <button
            type="button"
            onClick={() => selectCase(null)}
            aria-pressed={activeCaseId === null}
            className={`rounded-xl border px-3 py-2 text-left text-xs font-bold ${
              activeCaseId === null
                ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/20 dark:text-primary-300'
                : 'border-gray-200 dark:border-slate-700 hover:border-primary-400'
            }`}
          >
            All documents
            <span className="ml-1 font-normal text-gray-500 dark:text-gray-400">{uploadedDocs.length + pageDocs.length}</span>
          </button>
          {cases.map((item) => (
            <div
              key={item.id}
              className={`flex max-w-full items-center gap-1 rounded-xl border ${
                activeCaseId === item.id ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-200 dark:border-slate-700'
              }`}
            >
              <button
                type="button"
                onClick={() => selectCase(item.id)}
                aria-pressed={activeCaseId === item.id}
                className="min-w-0 px-3 py-2 text-left text-xs"
                title={item.note || item.name}
              >
                <span className="block truncate font-bold">{item.name}</span>
                <span className="block text-gray-500 dark:text-gray-400">
                  {countCaseDocuments(item.id, uploadedDocs, pageDocs)} docs{item.note ? ` · ${item.note}` : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() => openCaseForm(item)}
                aria-label={`Edit case ${item.name}`}
                className="p-1.5 text-gray-400 hover:text-primary-500"
              >
                <EditIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => deleteCase(item.id)}
                aria-label={`Delete case ${item.name}`}
                title="Deletes the case only. Its documents stay and go back to All documents."
                className="p-1.5 text-gray-400 hover:text-red-500"
              >
                <TrashIcon className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
        {cases.length === 0 && (
          <p className="p-5 pt-3 text-sm text-gray-500 dark:text-gray-400">
            No cases yet. Click Add case to keep the documents of a matter apart.
          </p>
        )}
        <div className="h-4" />
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <UploadIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">Uploaded documents</h2>
          <span className="ml-auto text-xs text-gray-400">{filteredUploadedDocs.length}</span>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            onChange={handleFilesSelected}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            <UploadIcon className="w-4 h-4" /> {uploading ? 'Reading files...' : 'Upload files'}
          </button>
        </div>
        <p className="px-5 pt-4 text-xs text-gray-500 dark:text-gray-400">
          Upload PDFs, images, text files, Word documents, spreadsheets and presentations (up to {formatFileSize(MAX_UPLOAD_BYTES)} each). The AI can read and understand these documents when you ask about them in chat or Live AI.
          {activeCase ? ` New uploads go into the case "${activeCase.name}".` : ''}
        </p>
        {uploadNotice && <p className="mx-5 mt-3 rounded-lg bg-green-50 dark:bg-green-950/40 px-3 py-2 text-xs font-medium text-green-700 dark:text-green-400">{uploadNotice}</p>}
        {uploadError && <p className="mx-5 mt-3 rounded-lg bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">{uploadError}</p>}
        {filteredUploadedDocs.length === 0 ? (
          <p className="p-5 text-sm text-gray-500 dark:text-gray-400">
            No uploaded documents yet. Click Upload files to add PDFs, pictures, text files or Office documents.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-gray-100 dark:divide-slate-800">
            {filteredUploadedDocs.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 px-5 py-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-gray-200 bg-gray-50 dark:border-slate-700 dark:bg-slate-900">
                  {isImageMimeType(doc.mimeType) ? (
                    <img src={uploadedDocumentDataUrl(doc)} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <FileIcon className="w-5 h-5 text-gray-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{doc.name}</p>
                  <p className="truncate text-xs text-gray-400">
                    {uploadedDocumentTypeLabel(doc)} · {formatFileSize(doc.size)}
                    {doc.pageCount ? ` · ${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}` : ''}
                    {doc.extractedText ? ` · ${doc.extractedText.length.toLocaleString()} characters readable` : isImageMimeType(doc.mimeType) ? ' · image' : ' · direct file reading'}
                    {' · '}
                    {new Date(doc.uploadedAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  onClick={() => onOpenInEditor({ kind: 'uploaded', id: doc.id })}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold"
                >
                  Open
                </button>
                {cases.length > 0 && (
                  <select
                    aria-label={`Case for ${doc.name}`}
                    value={doc.caseId || ''}
                    onChange={(e) => moveUploadedDocToCase(doc.id, e.target.value)}
                    className="max-w-36 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-1.5 text-xs"
                  >
                    <option value="">No case</option>
                    {cases.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                )}
                <DownloadMenuButton
                  name={doc.name}
                  options={uploadedDownloadOptions(doc)}
                  onSelect={(format) => downloadUploadedDoc(doc, format as ExportFormat | 'original')}
                  disabled={downloadingKey === `uploaded:${doc.id}`}
                />
                <button onClick={() => deleteUploadedDoc(doc.id)} className="p-1.5 text-gray-400 hover:text-red-500" aria-label={`Delete ${doc.name}`}>
                  <TrashIcon className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <EditIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">My documents</h2>
          <span className="ml-auto text-xs text-gray-400">{filteredPageDocs.length}</span>
          <button
            onClick={createDocument}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
          >
            <PlusIcon className="w-4 h-4" /> New document
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-gray-100 dark:border-slate-800">
          <label htmlFor="document-template" className="text-xs font-bold">
            Template
          </label>
          <select
            id="document-template"
            aria-label="Document template"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className="rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
          >
            {DOCUMENT_TEMPLATES.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={createFromTemplate}
            className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:border-primary-400"
          >
            Create from template
          </button>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            A starting point with [placeholders]. Check the law, facts and form before use.
          </span>
        </div>
        {activeCase && (
          <p className="px-5 pt-3 text-xs text-gray-500 dark:text-gray-400">
            Showing page documents in the case "{activeCase.name}". New documents go into this case.
          </p>
        )}
        {filteredPageDocs.length === 0 ? (
          <p className="p-5 text-sm text-gray-500 dark:text-gray-400">
            No page documents yet. Create one to write on pages with sizes like A4 or Letter, add text boxes and shapes, and style their fill and border colours.
          </p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-slate-800">
            {filteredPageDocs.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 px-5 py-3">
                <FileIcon className="w-5 h-5 text-gray-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-sm truncate">{doc.title || 'Untitled document'}</p>
                  <p className="text-xs text-gray-400">
                    {pageSizeLabel(doc.size, doc.orientation, doc.customWidth, doc.customHeight)} · {doc.pages.length} {doc.pages.length === 1 ? 'page' : 'pages'} ·{' '}
                    {new Date(doc.lastModified).toLocaleDateString()}
                  </p>
                </div>
                <button onClick={() => onOpenInEditor({ kind: 'page', id: doc.id })} className="rounded-lg border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold">
                  Open
                </button>
                {cases.length > 0 && (
                  <select
                    aria-label={`Case for ${doc.title || 'document'}`}
                    value={doc.caseId || ''}
                    onChange={(e) => movePageDocToCase(doc.id, e.target.value)}
                    className="max-w-36 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-1.5 text-xs"
                  >
                    <option value="">No case</option>
                    {cases.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                )}
                <DownloadMenuButton
                  name={doc.title || 'Untitled document'}
                  options={pageDownloadOptions}
                  onSelect={(format) => downloadPageDoc(doc, format as ExportFormat)}
                  disabled={downloadingKey === `page:${doc.id}`}
                />
                <button onClick={() => deleteDocument(doc.id)} className="p-1.5 text-gray-400 hover:text-red-500" aria-label="Delete document">
                  <TrashIcon className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <EditIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">Witness statements</h2>
          <span className="ml-auto text-xs text-gray-400">{filteredWitnesses.length}</span>
          <button
            onClick={() => openWitnessForm()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
          >
            <PlusIcon className="w-4 h-4" /> Add witness
          </button>
        </div>
        <p className="px-5 pt-4 text-xs text-gray-500 dark:text-gray-400">
          Save each statement in the witness&apos;s own words. The assistant can read these statements, compare them with your documents and pictures, and ask questions for each witness. It never writes or changes a witness statement. Witness statements are shared with every case.
        </p>
        {witnessFormOpen && (
          <div className="mx-5 mt-3 space-y-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 p-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={witnessName}
                onChange={(e) => setWitnessName(e.target.value)}
                placeholder="Witness name"
                aria-label="Witness name"
                className="flex-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
              <select
                value={witnessSide}
                onChange={(e) => setWitnessSide(e.target.value as WitnessStatement['side'])}
                aria-label="Witness side"
                className="rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              >
                <option value="my side">My side</option>
                <option value="other side">Other side</option>
                <option value="not sure">Not sure</option>
              </select>
            </div>
            <textarea
              value={witnessText}
              onChange={(e) => setWitnessText(e.target.value)}
              placeholder="The witness statement, in the witness's own words"
              aria-label="Witness statement"
              rows={4}
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            {witnessError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{witnessError}</p>}
            <div className="flex items-center gap-2">
              <button
                onClick={saveWitnessForm}
                className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700"
              >
                {witnessId ? 'Save changes' : 'Save statement'}
              </button>
              <button
                onClick={closeWitnessForm}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {filteredWitnesses.length === 0 ? (
          <p className="p-5 text-sm text-gray-500 dark:text-gray-400">
            No witness statements yet. Click Add witness to save one for the assistant to read.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-gray-100 dark:divide-slate-800">
            {filteredWitnesses.map((item) => (
              <li key={item.id} className="flex items-start gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    {item.name}
                    <span className="rounded-full bg-gray-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-bold text-gray-500 dark:text-gray-400">
                      {item.side === 'my side' ? 'My side' : item.side === 'other side' ? 'Other side' : 'Not sure'}
                    </span>
                  </p>
                  <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-gray-500 dark:text-gray-400">{item.statement}</p>
                  <p className="mt-1 text-xs text-gray-400">
                    {item.statement.length.toLocaleString()} characters · saved {new Date(item.updatedAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  onClick={() => openWitnessForm(item)}
                  className="rounded-lg border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold"
                >
                  Edit
                </button>
                <button onClick={() => deleteWitness(item.id)} className="p-1.5 text-gray-400 hover:text-red-500" aria-label={`Delete ${item.name}`}>
                  <TrashIcon className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <EditIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">Timeline</h2>
          <span className="text-xs text-gray-400">{activeCase ? `Case: ${activeCase.name}` : 'All documents and witnesses'}</span>
          <button
            type="button"
            onClick={buildTimelineNow}
            className="ml-auto rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:border-primary-400"
          >
            {timeline ? 'Refresh timeline' : 'Build timeline'}
          </button>
        </div>
        <p className="px-5 pt-4 text-xs text-gray-500 dark:text-gray-400">
          Finds dates in readable uploaded documents and witness statements, sorts them by date and shows the source of each line. No AI is used. Check every date and event in the original document.
        </p>
        {timeline && (
          <div className="p-5 pt-3">
            {timeline.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                No dates were found in the selected documents. Check that the text is readable and that dates use a common form such as 12 May 2024 or 2024-05-12.
              </p>
            ) : (
              <ol className="space-y-2">
                {timeline.map((entry, index) => (
                  <li key={`${entry.date}-${index}`} className="rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 p-3">
                    <p className="text-sm font-bold">{entry.dateLabel}</p>
                    <p className="mt-1 text-sm">{entry.event}</p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Source: {entry.source}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </section>

      <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-200 dark:border-slate-800">
          <FileIcon className="w-5 h-5 text-primary-600" />
          <h2 className="font-display font-bold">Attachments</h2>
          <span className="ml-auto text-xs text-gray-400">{filteredAttachments.length}</span>
        </div>
        {filteredAttachments.length === 0 ? (
          <p className="p-5 text-sm text-gray-500 dark:text-gray-400">Images you attach in the assistant appear here.</p>
        ) : (
          <ul className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredAttachments.map((item) => (
              <li key={item.id} className="rounded-xl border border-gray-200 dark:border-slate-800 overflow-hidden">
                <button onClick={() => onOpenInEditor({ kind: 'evidence', id: item.id })} className="block w-full text-left">
                  {isImage(item.mimeType) ? (
                    <img src={item.previewUrl} alt={item.name} className="h-32 w-full object-cover" />
                  ) : (
                    <div className="h-32 grid place-items-center bg-gray-50 dark:bg-slate-900"><FileIcon className="w-8 h-8 text-gray-400" /></div>
                  )}
                  <div className="px-3 py-2">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="truncate text-xs text-gray-400">From: {item.source}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

    </div>
  );
};
