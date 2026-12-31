import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, Language, Note, PageDoc } from '../types';
import { readEditorUi, storageService, writeEditorUi } from '../services/localStorageService';
import { runAssistantTurn } from '../services/geminiService';
import { clearAssistantHandlers, setAssistantHandlers } from '../services/assistantCore';
import { requestOpenPageDocument } from '../services/appEvents';
import { sanitizeHtml } from '../utils/sanitizeHtml';
import { LinkifiedText } from './LinkifiedText';
import { getModelForRole, getModelLabel } from '../services/geminiService';
import { isLocalModelReady } from '../services/localAssistant';
import { useHasGeminiKey } from '../hooks/useHasGeminiKey';
import { ConfirmationModal } from './ConfirmationModal';
import { BotIcon, CheckIcon, FileIcon, PlusIcon, SearchIcon, SparklesIcon, TrashIcon, XIcon } from './Icons';

const PageEditor = React.lazy(() => import('./PageEditor').then((module) => ({ default: module.PageEditor })));

interface NotesManagerProps {
  settings: AppSettings;
  language: Language;
  /** Opens the Documents screen, so a document can be viewed or edited there. */
  onGoToDocuments?: () => void;
}

/* One row of the document list in the Editor: any document that lives in the Documents screen. */
interface LibraryItem {
  key: string;
  kind: 'page' | 'uploaded';
  docId: string;
  title: string;
  subtitle: string;
  text: string;
}

const plainText = (html: string): string => {
  const div = document.createElement('div');
  div.innerHTML = sanitizeHtml(html);
  return (div.textContent || '').replace(/\s+/g, ' ').trim();
};

const titleOf = (note: Note): string => {
  const text = plainText(note.content);
  if (!text) return 'Untitled note';
  return text.length > 44 ? `${text.slice(0, 44)}…` : text;
};

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* The Editor choices live in the database: sidebar list, open document, best save time. */
const readBestSaveMs = (): number | null => {
  const value = readEditorUi().bestSaveMs;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
};

export const NotesManager: React.FC<NotesManagerProps> = ({ settings, language, onGoToDocuments }) => {
  const hasGeminiKey = useHasGeminiKey();
  const [notes, setNotes] = useState<Note[]>(() => storageService.getNotes().sort((a, b) => b.lastModified - a.lastModified));
  const [activeId, setActiveId] = useState<string | null>(() => storageService.getNotes()[0]?.id ?? null);
  const [search, setSearch] = useState('');
  /* The sidebar shows the notes, or every document of the Documents screen. */
  const [library, setLibrary] = useState<'notes' | 'documents'>(() =>
    readEditorUi().library === 'documents' ? 'documents' : 'notes'
  );
  const [docSearch, setDocSearch] = useState('');
  const [docVersion, setDocVersion] = useState(0);
  const [editingPageDoc, setEditingPageDoc] = useState<PageDoc | null>(null);
  const [openDoc, setOpenDoc] = useState<LibraryItem | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const saveTimer = useRef<number | null>(null);
  /* The open document from the Documents screen is edited as plain text. */
  const docRef = useRef<HTMLDivElement>(null);
  const docSaveTimer = useRef<number | null>(null);
  const [docSavedAt, setDocSavedAt] = useState<number | null>(null);
  /* Save latency in milliseconds, and the quickest save so far. */
  const [saveMs, setSaveMs] = useState<number | null>(null);
  const [bestSaveMs, setBestSaveMs] = useState<number | null>(readBestSaveMs);
  const activeNote = notes.find((n) => n.id === activeId) || null;

  /* Read the documents again when the user or the AI changes them in the Documents screen. */
  useEffect(() => {
    const reload = () => setDocVersion((value) => value + 1);
    window.addEventListener('mycourt-data-changed', reload);
    window.addEventListener('mycourt:page-documents-changed', reload);
    return () => {
      window.removeEventListener('mycourt-data-changed', reload);
      window.removeEventListener('mycourt:page-documents-changed', reload);
    };
  }, []);

  const libraryItems = useMemo<LibraryItem[]>(() => {
    void docVersion;
    const pageDocs: LibraryItem[] = storageService.getAllPageDocuments().map((doc) => ({
      key: `page:${doc.id}`,
      kind: 'page',
      docId: doc.id,
      title: doc.title || 'Untitled document',
      subtitle: `Page document · ${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'}`,
      text: '',
    }));
    const uploaded: LibraryItem[] = storageService.getUploadedDocuments().map((doc) => ({
      key: `uploaded:${doc.id}`,
      kind: 'uploaded',
      docId: doc.id,
      title: doc.name,
      subtitle: doc.extractedText ? 'Uploaded file' : 'Uploaded file · no readable text',
      text: doc.extractedText || '',
    }));
    return [...pageDocs, ...uploaded];
  }, [docVersion]);

  const filteredLibrary = useMemo(() => {
    const term = docSearch.trim().toLowerCase();
    if (!term) return libraryItems;
    return libraryItems.filter((item) => `${item.title} ${item.subtitle}`.toLowerCase().includes(term));
  }, [docSearch, libraryItems]);

  const openLibraryItem = (item: LibraryItem) => {
    writeEditorUi({ openDoc: item.key });
    if (item.kind === 'page') {
      const doc = storageService.getPageDocument(item.docId);
      if (doc) setEditingPageDoc(doc);
      return;
    }
    if (editorRef.current && activeId) persist(editorRef.current.innerHTML);
    setOpenDoc(item);
  };

  /* Measure one save and keep the quickest time. */
  const recordSaveTime = useCallback((startedAt: number) => {
    const ms = Math.max(1, Math.round(performance.now() - startedAt));
    setSaveMs(ms);
    setBestSaveMs((best) => {
      const nextBest = best === null ? ms : Math.min(best, ms);
      writeEditorUi({ bestSaveMs: nextBest });
      return nextBest;
    });
  }, []);

  const saveTimingText = saveMs === null ? '' : `${saveMs} ms${bestSaveMs !== null ? ` · min ${bestSaveMs} ms` : ''}`;

  /* Write the edited text back to the saved document, so the AI and the Documents screen see it. */
  const saveOpenDoc = useCallback(() => {
    if (!openDoc || !docRef.current) return;
    const text = docRef.current.innerText;
    if (text === openDoc.text) return;
    const startedAt = performance.now();
    if (openDoc.kind === 'uploaded') {
      const doc = storageService.getUploadedDocument(openDoc.docId);
      if (doc) storageService.saveUploadedDocument({ ...doc, extractedText: text });
    }
    setOpenDoc({ ...openDoc, text });
    setDocSavedAt(Date.now());
    recordSaveTime(startedAt);
  }, [openDoc, recordSaveTime]);

  const scheduleSaveDoc = useCallback(() => {
    if (!settings.isAutosaveNotesEnabled) return;
    if (docSaveTimer.current) window.clearTimeout(docSaveTimer.current);
    docSaveTimer.current = window.setTimeout(() => saveOpenDoc(), Math.max(100, settings.autosaveNotesDelayMs));
  }, [saveOpenDoc, settings.autosaveNotesDelayMs, settings.isAutosaveNotesEnabled]);

  /* Fill the editor when another document is opened. */
  useEffect(() => {
    if (openDoc && docRef.current) docRef.current.innerText = openDoc.text;
  }, [openDoc?.key]);

  useEffect(() => {
    return () => {
      if (docSaveTimer.current) window.clearTimeout(docSaveTimer.current);
    };
  }, []);

  /* Open the same document again when the user comes back to the Editor. */
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || library !== 'documents' || libraryItems.length === 0) return;
    restoredRef.current = true;
    const key = readEditorUi().openDoc;
    if (!key) return;
    const item = libraryItems.find((entry) => entry.key === key);
    if (!item) {
      writeEditorUi({ openDoc: null });
      return;
    }
    if (item.kind === 'page') {
      const doc = storageService.getPageDocument(item.docId);
      if (doc) setEditingPageDoc(doc);
      return;
    }
    setOpenDoc(item);
  }, [library, libraryItems]);

  useEffect(() => {
    writeEditorUi({ library });
  }, [library]);

  const openInDocuments = () => {
    if (!openDoc) return;
    if (openDoc.kind === 'page') requestOpenPageDocument(openDoc.docId);
    onGoToDocuments?.();
  };

  const persist = useCallback(
    (html: string) => {
      if (!activeId) return;
      const startedAt = performance.now();
      const current = storageService.getNotes();
      const updated = current.map((n) => (n.id === activeId ? { ...n, content: html, lastModified: Date.now() } : n));
      storageService.saveNotes(updated);
      setNotes(updated.sort((a, b) => b.lastModified - a.lastModified));
      setSavedAt(Date.now());
      recordSaveTime(startedAt);
    },
    [activeId, recordSaveTime]
  );

  const scheduleSave = useCallback(() => {
    if (!settings.isAutosaveNotesEnabled) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      if (editorRef.current) persist(editorRef.current.innerHTML);
    }, Math.max(100, settings.autosaveNotesDelayMs));
  }, [persist, settings.autosaveNotesDelayMs, settings.isAutosaveNotesEnabled]);

  useEffect(() => {
    if (editorRef.current && activeNote) editorRef.current.innerHTML = sanitizeHtml(activeNote.content || '') || '<p></p>';
  }, [activeId]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, []);

  /* Reload notes when the one AI changes them from any screen. */
  useEffect(() => {
    const reload = () => {
      const stored = storageService.getNotes();
      setNotes([...stored].sort((a, b) => b.lastModified - a.lastModified));
      const target = activeId ? stored.find((n) => n.id === activeId) : null;
      if (target) {
        const clean = sanitizeHtml(target.content || '') || '<p></p>';
        if (editorRef.current && editorRef.current.innerHTML !== clean) {
          editorRef.current.innerHTML = clean;
        }
        return;
      }
      if (activeId && !stored.some((n) => n.id === activeId)) {
        const next = [...stored].sort((a, b) => b.lastModified - a.lastModified)[0] || null;
        if (editorRef.current) editorRef.current.innerHTML = sanitizeHtml(next?.content || '') || '<p></p>';
        setActiveId(next?.id ?? null);
      }
    };
    window.addEventListener('mycourt-data-changed', reload);
    return () => window.removeEventListener('mycourt-data-changed', reload);
  }, [activeId]);

  /* Let the one AI open and refresh notes from any screen. */
  useEffect(() => {
    setAssistantHandlers({
      openNote: (noteId) => {
        const stored = storageService.getNotes();
        const target = stored.find((n) => n.id === noteId);
        setNotes([...stored].sort((a, b) => b.lastModified - a.lastModified));
        if (!target) return;
        if (noteId === activeId && editorRef.current) {
          editorRef.current.innerHTML = sanitizeHtml(target.content || '') || '<p></p>';
          return;
        }
        if (editorRef.current && activeId) persist(editorRef.current.innerHTML);
        setActiveId(noteId);
      },
    });
    return () => clearAssistantHandlers(['openNote']);
  }, [activeId, persist]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return notes;
    return notes.filter((n) => plainText(n.content).toLowerCase().includes(term));
  }, [notes, search]);

  const createNote = () => {
    const note: Note = { id: `note_${Date.now()}`, content: '<p></p>', lastModified: Date.now() };
    const updated = [note, ...storageService.getNotes()];
    storageService.saveNotes(updated);
    setNotes(updated);
    setOpenDoc(null);
    writeEditorUi({ openDoc: null });
    setLibrary('notes');
    setActiveId(note.id);
    window.setTimeout(() => editorRef.current?.focus(), 50);
  };

  const deleteNote = (id: string) => {
    const updated = storageService.getNotes().filter((n) => n.id !== id);
    storageService.saveNotes(updated);
    setNotes(updated.sort((a, b) => b.lastModified - a.lastModified));
    setDeleteId(null);
    if (activeId === id) setActiveId(updated[0]?.id ?? null);
  };

  const format = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    scheduleSave();
  };

  const insertAnswer = () => {
    if (!aiAnswer.trim() || !editorRef.current) return;
    const html = aiAnswer
      .split('\n')
      .filter(Boolean)
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('');
    editorRef.current.innerHTML += `<hr/><p><strong>AI assistant:</strong></p>${html}`;
    persist(editorRef.current.innerHTML);
    setAiAnswer('');
    setAiOpen(false);
  };

  const askAi = async () => {
    if (!aiPrompt.trim() || aiLoading) return;
    /* A local model needs no Google key. */
    if (!hasGeminiKey && !isLocalModelReady()) {
      setAiError('Add your Gemini API key in Settings first, or turn on a local model.');
      return;
    }
    setAiLoading(true);
    setAiError(null);
    setAiAnswer('');
    try {
      const noteText = editorRef.current ? plainText(editorRef.current.innerHTML) : '';
      const result = await runAssistantTurn({
        history: [{ role: 'user', content: `Current note:\n${noteText || '(empty)'}\n\nRequest: ${aiPrompt}` }],
        languageCode: language.code,
        languageName: language.name,
        currentView: 'notes',
        focus:
          'You are helping inside the note editor. The current note is shown in the request. Use the note tools to read, create or change notes when the user asks.',
        customInstruction: settings.customPrompts.notesAssistant?.trim() || undefined,
        modelRole: 'notes',
      });
      setAiAnswer(result.text || result.actions.join('\n') || 'Done.');
      const stored = storageService.getNotes();
      setNotes([...stored].sort((a, b) => b.lastModified - a.lastModified));
    } catch (e) {
      setAiError((e as Error)?.message || 'The assistant could not answer.');
    } finally {
      setAiLoading(false);
    }
  };

  const words = activeNote ? plainText(activeNote.content).split(/\s+/).filter(Boolean).length : 0;

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-64 shrink-0 flex flex-col border-r border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="p-3 space-y-2 border-b border-gray-200 dark:border-slate-800">
          <button onClick={createNote} className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary-600 py-2.5 text-sm font-bold text-white hover:bg-primary-700">
            <PlusIcon className="w-4 h-4" /> New note
          </button>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 dark:bg-slate-900 p-1">
            <button
              onClick={() => setLibrary('notes')}
              className={`rounded-md px-2 py-1.5 text-xs font-bold ${library === 'notes' ? 'bg-white text-gray-900 shadow-sm dark:bg-slate-800 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'}`}
            >
              Notes
            </button>
            <button
              onClick={() => setLibrary('documents')}
              className={`rounded-md px-2 py-1.5 text-xs font-bold ${library === 'documents' ? 'bg-white text-gray-900 shadow-sm dark:bg-slate-800 dark:text-gray-100' : 'text-gray-500 dark:text-gray-400'}`}
            >
              Documents
            </button>
          </div>
          <div className="relative">
            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              value={library === 'notes' ? search : docSearch}
              onChange={(e) => (library === 'notes' ? setSearch(e.target.value) : setDocSearch(e.target.value))}
              placeholder={library === 'notes' ? 'Search notes' : 'Search documents'}
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 pl-8 pr-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        </div>
        {library === 'documents' ? (
          <ul className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredLibrary.length === 0 && (
              <li className="p-3 text-xs text-gray-500 dark:text-gray-400">No documents yet. Upload or create one in the Documents screen.</li>
            )}
            {filteredLibrary.map((item) => (
              <li key={item.key}>
                <button
                  onClick={() => openLibraryItem(item)}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm ${openDoc?.key === item.key ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'hover:bg-gray-100 dark:hover:bg-slate-800'}`}
                >
                  <p className="truncate font-medium inline-flex items-center gap-1.5">
                    <FileIcon className="w-3.5 h-3.5 shrink-0 text-gray-400" />
                    {item.title}
                  </p>
                  <p className="text-[11px] text-gray-400 truncate">{item.subtitle}</p>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="flex-1 overflow-y-auto p-2 space-y-1">
            {filtered.length === 0 && <li className="p-3 text-xs text-gray-500 dark:text-gray-400">No notes yet.</li>}
            {filtered.map((note) => (
              <li key={note.id}>
                <button
                  onClick={() => {
                    if (editorRef.current && activeId) persist(editorRef.current.innerHTML);
                    setOpenDoc(null);
                    writeEditorUi({ openDoc: null });
                    setActiveId(note.id);
                  }}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm ${activeId === note.id && !openDoc ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'hover:bg-gray-100 dark:hover:bg-slate-800'}`}
                >
                  <p className="truncate font-medium">{titleOf(note)}</p>
                  <p className="text-[11px] text-gray-400">{new Date(note.lastModified).toLocaleDateString()}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        {openDoc ? (
          <>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-gray-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60">
              <button
                onClick={() => {
                  setOpenDoc(null);
                  writeEditorUi({ openDoc: null });
                }}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-bold"
              >
                ← Notes
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{openDoc.title}</p>
                <p className="text-[11px] text-gray-400">{openDoc.subtitle}</p>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {docSavedAt && (
                  <span className="text-[11px] text-gray-400">
                    Saved {new Date(docSavedAt).toLocaleTimeString()}
                    {saveTimingText ? ` · ${saveTimingText}` : ''}
                  </span>
                )}
                <button onClick={saveOpenDoc} className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-2.5 py-1.5 text-xs font-bold text-white">
                  <CheckIcon className="w-3.5 h-3.5" /> Save
                </button>
                {onGoToDocuments && (
                  <button onClick={openInDocuments} className="rounded-lg border border-primary-200 dark:border-primary-800 px-2.5 py-1.5 text-xs font-bold text-primary-700 dark:text-primary-300">
                    Open in Documents
                  </button>
                )}
              </div>
            </div>
            {!openDoc.text && (
              <p className="px-4 py-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-900">
                This file had no readable text. Type the text here and it is saved for the AI and the Documents screen.
              </p>
            )}
            <div className="flex-1 overflow-y-auto bg-gray-100 dark:bg-slate-900 p-4">
              <div
                ref={docRef}
                contentEditable
                suppressContentEditableWarning
                onInput={scheduleSaveDoc}
                onBlur={saveOpenDoc}
                data-placeholder="Start writing…"
                className="notes-editor mx-auto max-w-3xl min-h-[70vh] whitespace-pre-wrap rounded-lg bg-white p-8 text-[15px] leading-7 text-gray-900 shadow dark:bg-slate-850 dark:text-gray-100 focus:outline-none"
              />
            </div>
          </>
        ) : activeNote ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-gray-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60">
              {[
                { label: 'B', command: 'bold', className: 'font-black' },
                { label: 'I', command: 'italic', className: 'italic' },
                { label: 'U', command: 'underline', className: 'underline' },
                { label: 'H1', command: 'formatBlock', value: 'h1' },
                { label: 'H2', command: 'formatBlock', value: 'h2' },
                { label: '• List', command: 'insertUnorderedList' },
                { label: '1. List', command: 'insertOrderedList' },
              ].map((tool) => (
                <button
                  key={tool.label}
                  onClick={() => format(tool.command, tool.value)}
                  className={`rounded-md px-2 py-1 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800 ${tool.className || ''}`}
                >
                  {tool.label}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-2">
                <button onClick={() => setAiOpen((v) => !v)} className="inline-flex items-center gap-1 rounded-lg border border-primary-200 dark:border-primary-800 px-2.5 py-1.5 text-xs font-bold text-primary-700 dark:text-primary-300">
                  <SparklesIcon className="w-3.5 h-3.5" /> AI helper
                </button>
                <button onClick={() => persist(editorRef.current?.innerHTML || '')} className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-2.5 py-1.5 text-xs font-bold text-white">
                  <CheckIcon className="w-3.5 h-3.5" /> Save
                </button>
                <button onClick={() => setDeleteId(activeNote.id)} className="p-1.5 rounded-lg text-gray-400 hover:text-red-500" aria-label="Delete note">
                  <TrashIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            {aiOpen && (
              <div className="border-b border-gray-200 dark:border-slate-800 bg-primary-50/60 dark:bg-primary-900/10 p-3 space-y-2">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Uses the default model: {getModelLabel(getModelForRole('global', 'text'))}. Change it in Settings, AI &amp; Models.
                </p>
                <div className="flex gap-2">
                  <input
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void askAi()}
                    placeholder="e.g. Summarise these notes, or list the key risks"
                    className="flex-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                  <button onClick={() => void askAi()} disabled={aiLoading || !aiPrompt.trim()} className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                    {aiLoading ? '…' : 'Ask'}
                  </button>
                  <button onClick={() => setAiOpen(false)} aria-label="Close AI helper"><XIcon className="w-4 h-4" /></button>
                </div>
                {aiError && <p className="text-xs text-red-600 dark:text-red-400">{aiError}</p>}
                {aiAnswer && (
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 p-3 text-sm">
                    <div className="whitespace-pre-wrap max-h-52 overflow-y-auto">
                      <LinkifiedText text={aiAnswer} />
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button onClick={insertAnswer} className="rounded-md bg-primary-600 px-2.5 py-1.5 text-xs font-bold text-white">Insert into note</button>
                      <button onClick={() => setAiAnswer('')} className="rounded-md border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold">Dismiss</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto bg-gray-100 dark:bg-slate-900 p-4">
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={scheduleSave}
                onBlur={() => editorRef.current && persist(editorRef.current.innerHTML)}
                data-placeholder="Start writing…"
                className="notes-editor mx-auto max-w-3xl min-h-[70vh] rounded-lg bg-white dark:bg-slate-850 p-8 shadow text-[15px] leading-7 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-3 px-4 py-2 border-t border-gray-200 dark:border-slate-800 text-[11px] text-gray-500 dark:text-gray-400">
              <span>{words} words</span>
              <span>·</span>
              <span>{settings.isAutosaveNotesEnabled ? `Autosave every ${settings.autosaveNotesDelayMs} ms` : 'Autosave off'}</span>
              {savedAt && (
                <span className="ml-auto inline-flex items-center gap-1">
                  <CheckIcon className="w-3 h-3" /> Saved {new Date(savedAt).toLocaleTimeString()}
                  {saveTimingText ? ` · ${saveTimingText}` : ''}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 grid place-items-center text-center p-8">
            <div>
              <BotIcon className="w-10 h-10 mx-auto text-gray-300 dark:text-slate-600" />
              <p className="mt-3 font-display text-xl font-bold">No note selected</p>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Create a note to start writing.</p>
              <button onClick={createNote} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-primary-700">
                <PlusIcon className="w-4 h-4" /> New note
              </button>
            </div>
          </div>
        )}
      </div>

      {editingPageDoc && (
        <React.Suspense
          fallback={<div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 text-sm font-semibold text-white">Loading page editor…</div>}
        >
          <PageEditor
            key={editingPageDoc.id}
            doc={editingPageDoc}
            onClose={() => {
              setEditingPageDoc(null);
              writeEditorUi({ openDoc: null });
              setDocVersion((value) => value + 1);
            }}
            onSaved={() => setDocVersion((value) => value + 1)}
          />
        </React.Suspense>
      )}

      <ConfirmationModal
        isOpen={deleteId !== null}
        onClose={() => setDeleteId(null)}
        onConfirm={() => deleteId && deleteNote(deleteId)}
        title="Delete note?"
        confirmText="Delete"
        confirmButtonClass="!bg-red-600 hover:!bg-red-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">This note will be removed from the database.</p>
      </ConfirmationModal>
    </div>
  );
};
