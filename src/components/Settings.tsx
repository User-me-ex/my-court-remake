import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings } from '../types';
import { getApiKeyList, refreshApiKeys, saveApiKeys } from '../config';
import { BACKUP_SECTION_IDS, storageService } from '../services/localStorageService';
import type { BackupSectionId } from '../services/localStorageService';
import { APP_NAME, APP_VERSION, GEMINI_VOICES, SPEECH_RECOGNITION_LANGUAGES } from '../constants';
import { getModelState, refreshModels, subscribeModels } from '../services/modelsService';
import { resetAiClients } from '../services/geminiService';
import { memoryService } from '../services/memoryService';
import { exportDatabase, isDatabaseReady } from '../services/sqliteService';
import { downloadBlob } from '../services/fileService';
import { decryptBackup, encryptBackup, isEncryptedBackup } from '../services/backupCrypto';
import { probeLocalModel } from '../services/localModelService';
import { getDbLockStatus, unlockDatabase } from '../services/dbPasswordService';
import { SETTINGS_TAB_EVENT, consumePendingSettingsTab } from '../services/appEvents';
import { MAX_UI_FONT_PX, MIN_UI_FONT_PX, UI_FONT_PRESETS, normalizeUiFontPx, uiFontBodyPx } from '../services/fontSizeCore';
import { ConfirmationModal } from './ConfirmationModal';
import { CustomSelect } from './CustomSelect';
import { Toggle } from './Toggle';
import { ModelPicker, withDefaultModel, withFeatureModel } from './ModelPicker';
import { SettingsSecurity } from './SettingsSecurity';

interface SettingsProps {
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
}

type Tab = 'appearance' | 'ai' | 'voice' | 'security' | 'data' | 'about';

interface KeyRow {
  id: string;
  name: string;
  masked: string;
  /** A new key typed in this form. An existing saved key is never put in the page. */
  typed: string;
  isNew: boolean;
}

const keyRowsFromInfo = (info: { id: string; name: string; masked: string }[]): KeyRow[] =>
  info.map((entry) => ({ id: entry.id, name: entry.name, masked: entry.masked, typed: '', isNew: false }));

const DEFAULT_FONT_NOTE = '18px (main text about 16px, the common body size in apps)';

const THEMES: { value: AppSettings['theme']; label: string; swatch: string }[] = [
  { value: 'system', label: 'System', swatch: 'bg-gradient-to-r from-slate-100 to-slate-800' },
  { value: 'light', label: 'Light', swatch: 'bg-slate-100' },
  { value: 'dark', label: 'Dark', swatch: 'bg-slate-900' },
  { value: 'midnight', label: 'Midnight', swatch: 'bg-black' },
  { value: 'ocean', label: 'Ocean', swatch: 'bg-cyan-600' },
  { value: 'forest', label: 'Forest', swatch: 'bg-emerald-600' },
  { value: 'sunset', label: 'Sunset', swatch: 'bg-amber-500' },
  { value: 'rose', label: 'Rose', swatch: 'bg-rose-500' },
  { value: 'sepia', label: 'Sepia', swatch: 'bg-stone-400' },
];

/** The parts a JSON backup can hold. Each one is a checkbox in Settings > Data. */
const BACKUP_SECTIONS: { id: BackupSectionId; label: string; hint: string }[] = [
  { id: 'settings', label: 'Settings and preferences', hint: 'Theme, voice, limits and model choices' },
  {
    id: 'security',
    label: 'Security',
    hint: 'Fingerprint and face scan names, section passwords and locks. Scans open only on the device that made them',
  },
  { id: 'language', label: 'Language and app state', hint: 'The chosen language and the update notice you closed' },
  { id: 'prompts', label: 'System prompts', hint: 'Assistant, notes, documents and navigation prompts' },
  { id: 'profile', label: 'Profile', hint: 'Name, photo and case details' },
  { id: 'chats', label: 'Chats and history', hint: 'Every conversation with its messages' },
  { id: 'memories', label: 'AI memories', hint: 'Facts the assistant remembers' },
  { id: 'notes', label: 'Notes', hint: 'All notes' },
  { id: 'dailySummary', label: 'Daily activity and summaries', hint: 'The activity log and the saved summaries' },
  { id: 'pageDocuments', label: 'Page documents', hint: 'Editor documents with all their pages' },
  { id: 'uploadedDocuments', label: 'Uploaded documents', hint: 'The text and details of each upload' },
  { id: 'witnesses', label: 'Witness statements', hint: 'Each witness name, side and statement' },
  { id: 'cases', label: 'Cases', hint: 'Case names, notes and which documents belong to each case' },
];

const TABS: { id: Tab; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'ai', label: 'AI & Models' },
  { id: 'voice', label: 'Voice' },
  { id: 'security', label: 'Security' },
  { id: 'data', label: 'Data' },
  { id: 'about', label: 'About' },
];

const Row: React.FC<{ title: string; description?: string; children: React.ReactNode }> = ({ title, description, children }) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <div className="min-w-0">
      <p className="text-sm font-semibold">{title}</p>
      {description && <p className="text-xs text-gray-500 dark:text-gray-400">{description}</p>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);

const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="rounded-2xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-5">
    {title && <h3 className="font-display font-bold mb-2">{title}</h3>}
    {children}
  </section>
);

export const Settings: React.FC<SettingsProps> = ({ settings, onSave }) => {
  const [tab, setTab] = useState<Tab>('appearance');
  const [keyRows, setKeyRows] = useState<KeyRow[]>(() => keyRowsFromInfo(getApiKeyList()));
  const [keySaved, setKeySaved] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportSections, setExportSections] = useState<BackupSectionId[]>(BACKUP_SECTION_IDS);
  /* Lock the exported file or keep it plain. The database lock sets the first choice. */
  const [lockBackup, setLockBackup] = useState(false);
  const [dbPasswordProtected, setDbPasswordProtected] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const lockTouchedRef = useRef(false);
  const [backupName, setBackupName] = useState('');
  const [pendingName, setPendingName] = useState('');
  const [pendingBackup, setPendingBackup] = useState<string | null>(null);
  const [pendingPlain, setPendingPlain] = useState<string | null>(null);
  const [pendingPassword, setPendingPassword] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [tick, setTick] = useState(0);
  const [modelState, setModelState] = useState(getModelState());
  const [localTest, setLocalTest] = useState<string | null>(null);
  const [localBusy, setLocalBusy] = useState(false);

  useEffect(() => subscribeModels(setModelState), []);

  /* When the database has a password, start with a locked backup. Check again when Data opens. */
  useEffect(() => {
    if (tab !== 'data') return undefined;
    let alive = true;
    void getDbLockStatus().then((status) => {
      if (!alive) return;
      setDbPasswordProtected(status.passwordProtected);
      if (!lockTouchedRef.current) setLockBackup(status.passwordProtected);
    });
    return () => {
      alive = false;
    };
  }, [tab]);

  /* Read the saved key names from the local server each time the AI tab opens. */
  useEffect(() => {
    if (tab !== 'ai') return undefined;
    let alive = true;
    setKeyError('');
    void refreshApiKeys().then((list) => {
      if (alive) setKeyRows(keyRowsFromInfo(list));
    });
    return () => {
      alive = false;
    };
  }, [tab]);

  /* The assistant can open a Settings tab and change memories or data. */
  useEffect(() => {
    const applyTab = (raw: string | null | undefined) => {
      if (raw && TABS.some((item) => item.id === raw)) setTab(raw as Tab);
    };
    applyTab(consumePendingSettingsTab());
    const onTab = (event: Event) => {
      const pending = consumePendingSettingsTab();
      applyTab((event as CustomEvent<string>).detail || pending);
    };
    const onData = () => setTick((value) => value + 1);
    window.addEventListener(SETTINGS_TAB_EVENT, onTab);
    window.addEventListener('mycourt-data-changed', onData);
    return () => {
      window.removeEventListener(SETTINGS_TAB_EVENT, onTab);
      window.removeEventListener('mycourt-data-changed', onData);
    };
  }, []);

  const modelStatus = modelState.isLoading
    ? 'Loading the latest models…'
    : modelState.error
      ? modelState.error
      : modelState.fetchedAt
        ? `Latest list loaded at ${new Date(modelState.fetchedAt).toLocaleTimeString()}.`
        : 'Using the built-in model list.';

  const update = (patch: Partial<AppSettings>) => onSave({ ...settings, ...patch });

  /** Ask the local model server which models it holds. */
  const testLocalModel = async () => {
    setLocalBusy(true);
    setLocalTest('Asking the local server…');
    const result = await probeLocalModel({
      baseUrl: settings.localModel.baseUrl,
      model: settings.localModel.model,
      apiKey: settings.localModel.apiKey,
    });
    const names = result.models.slice(0, 5).join(', ');
    setLocalTest(result.ok && names ? `${result.message} Models: ${names}` : result.message);
    setLocalBusy(false);
  };

  const memoryCount = useMemo(() => {
    void tick;
    return memoryService.getMemories().length;
  }, [tick]);

  const dbSize = useMemo(() => {
    void tick;
    void settings;
    const bytes = exportDatabase()?.length || 0;
    return bytes > 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;
  }, [tick, settings, tab]);

  /* Named API keys: the list order is the manual rank. The keys stay on the local server. */
  const saveKeys = async () => {
    setKeyError('');
    const rowsToSend = keyRows
      .filter((row) => !row.isNew || row.typed.trim().length > 0)
      .map((row, index) => ({
        ...(row.isNew ? {} : { id: row.id }),
        name: row.name.trim() || `API ${index + 1}`,
        ...(row.typed.trim() ? { key: row.typed.trim() } : {}),
      }));
    if (rowsToSend.length === 0 && keyRows.some((row) => row.isNew)) {
      setKeyError('Type the key for the new row, or remove the row.');
      return;
    }
    const result = await saveApiKeys(rowsToSend);
    if (!result.ok) {
      setKeyError(result.error || 'The keys could not be saved.');
      return;
    }
    setKeyRows(keyRowsFromInfo(result.keys));
    resetAiClients();
    setKeySaved(true);
    window.setTimeout(() => setKeySaved(false), 1600);
  };

  const moveKey = (index: number, direction: -1 | 1) => {
    const next = [...keyRows];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setKeyRows(next);
  };

  const addKey = () =>
    setKeyRows([...keyRows, { id: `new-${Date.now()}`, name: `API ${keyRows.length + 1}`, masked: '', typed: '', isNew: true }]);

  const removeKey = (id: string) => setKeyRows(keyRows.filter((row) => row.id !== id));

  const allSectionsChosen = exportSections.length === BACKUP_SECTIONS.length;
  const someSectionsChosen = exportSections.length > 0;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSectionsChosen && !allSectionsChosen;
  }, [someSectionsChosen, allSectionsChosen]);

  const toggleSection = (id: BackupSectionId) => {
    setExportMessage(null);
    setExportSections((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const toggleAllSections = () => {
    setExportMessage(null);
    setExportSections(allSectionsChosen ? [] : BACKUP_SECTION_IDS);
  };

  /** A clean file name: letters, numbers, spaces, dash and underscore only. */
  const cleanBackupName = (): string =>
    backupName
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);

  const backupFileName = (extension: string): string => `${cleanBackupName()}${extension}`;
  const backupNameReady = cleanBackupName().length > 0;

  const exportData = async () => {
    if (!someSectionsChosen) return;
    if (!backupNameReady) {
      setExportMessage('Type a name for the backup file first.');
      return;
    }
    if (lockBackup && !backupPassword.trim()) {
      setExportMessage(
        dbPasswordProtected
          ? 'Type the database password for the locked backup first.'
          : 'Type a password for the locked backup first.'
      );
      return;
    }
    const json = storageService.exportAllData(exportSections);
    const parts = `${exportSections.length} of ${BACKUP_SECTIONS.length} parts`;
    if (lockBackup) {
      if (dbPasswordProtected) {
        /* The backup uses the database password. Check it before the file is made. */
        const check = await unlockDatabase(backupPassword);
        if (!check.ok) {
          setExportMessage('That is not the database password. The backup was not made.');
          return;
        }
      }
      try {
        const sealed = await encryptBackup(json, backupPassword);
        const name = backupFileName('.encrypted.json');
        downloadBlob(new Blob([sealed], { type: 'application/json' }), name);
        setExportMessage(
          dbPasswordProtected
            ? `Backup downloaded as ${name} with ${parts}, locked with the database password. To import it, enter that database password.`
            : `Backup downloaded as ${name} with ${parts}, locked with your password. Write the password down: without it this file cannot be opened.`
        );
      } catch {
        setExportMessage('The backup could not be locked. Check the password and try again.');
      }
      return;
    }
    const name = backupFileName('.json');
    downloadBlob(new Blob([json], { type: 'application/json' }), name);
    setExportMessage(`Backup downloaded as ${name} with ${parts}. It is plain text, so keep it safe.`);
  };

  const applyImport = (mode: 'merge' | 'replace') => {
    if (!pendingPlain) return;
    const ok = storageService.importAllData(pendingPlain, mode);
    setPendingPlain(null);
    setPendingBackup(null);
    setPendingPassword('');
    setPendingName('');
    setTick((t) => t + 1);
    if (!ok) {
      setImportMessage('That file is not a valid backup.');
      return;
    }
    if (mode === 'replace') {
      setImportMessage('Old data removed. The app now holds only the backup data. The app is reloading…');
      if (typeof window !== 'undefined') window.setTimeout(() => window.location.reload(), 1200);
      return;
    }
    setImportMessage('Backup merged. Your old data is kept and the backup data is added. Reload to see all changes.');
  };

  const importData = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setImportMessage(null);
      setPendingName(file.name);
      if (isEncryptedBackup(text)) {
        setPendingBackup(text);
        setPendingPlain(null);
        setPendingPassword('');
        setImportMessage('This backup is locked with a password. Enter the password here.');
        return;
      }
      setPendingBackup(null);
      setPendingPlain(text);
    } catch {
      setImportMessage('Could not read that file.');
    }
  };

  const unlockImport = async () => {
    if (!pendingBackup || !pendingPassword) return;
    setImportBusy(true);
    try {
      const plain = await decryptBackup(pendingBackup, pendingPassword);
      setPendingBackup(null);
      setPendingPassword('');
      setPendingPlain(plain);
      setImportMessage('Backup opened. Choose how to import it.');
    } catch {
      setImportMessage('That password did not open the backup, or the file is damaged.');
    } finally {
      setImportBusy(false);
    }
  };

  const cancelImport = () => {
    setPendingBackup(null);
    setPendingPlain(null);
    setPendingPassword('');
    setPendingName('');
    setImportMessage(null);
  };

  const updateCharacterVoice = (patch: Partial<AppSettings['characterVoices']['aiAssistant']>) => {
    update({ characterVoices: { ...settings.characterVoices, aiAssistant: { ...settings.characterVoices.aiAssistant, ...patch } } });
  };

  const testVoice = () => {
    try {
      const utterance = new SpeechSynthesisUtterance('This is a test of the selected voice.');
      utterance.rate = settings.speechRate;
      utterance.pitch = settings.speechPitch;
      if (settings.voiceURI) {
        const voice = window.speechSynthesis.getVoices().find((v) => v.voiceURI === settings.voiceURI);
        if (voice) utterance.voice = voice;
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      /* ignore */
    }
  };

  const voices = typeof window !== 'undefined' && window.speechSynthesis ? window.speechSynthesis.getVoices() : [];

  return (
    <div className="p-4 lg:p-8 max-w-4xl mx-auto">
      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              tab === t.id ? 'bg-primary-600 text-white' : 'bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 text-gray-600 dark:text-gray-300 hover:border-primary-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'appearance' && (
        <div className="space-y-4">
          <Card title="Text size">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Changes the text size of the whole app. The default base is {DEFAULT_FONT_NOTE}. Type a size in pixels from {MIN_UI_FONT_PX} to{" "}
              {MAX_UI_FONT_PX}. Main text in this app is about {uiFontBodyPx(settings.uiFontPx)}px now.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {UI_FONT_PRESETS.map((preset) => (
                <button
                  key={preset.px}
                  type="button"
                  onClick={() => update({ uiFontPx: preset.px })}
                  className={`rounded-xl border px-3 py-2 text-left text-sm font-bold ${
                    settings.uiFontPx === preset.px
                      ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
                      : 'border-gray-200 dark:border-slate-700 hover:border-primary-400'
                  }`}
                  title={preset.hint}
                >
                  {preset.label} <span className="font-normal text-xs text-gray-500 dark:text-gray-400">{preset.px}px</span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label htmlFor="ui-font-px" className="text-sm font-semibold">
                Exact size (px)
              </label>
              <input
                id="ui-font-px"
                type="number"
                min={MIN_UI_FONT_PX}
                max={MAX_UI_FONT_PX}
                step={1}
                value={settings.uiFontPx}
                aria-label="UI text size in pixels"
                onChange={(event) => {
                  if (event.target.value === '') return;
                  update({ uiFontPx: normalizeUiFontPx(event.target.value) });
                }}
                className="w-24 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm"
              />
              <span className="text-xs text-gray-500 dark:text-gray-400">
                px · main text about {uiFontBodyPx(settings.uiFontPx)}px
              </span>
            </div>
          </Card>
          <Card title="Theme">
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
              {THEMES.map((theme) => (
                <button
                  key={theme.value}
                  onClick={() => update({ theme: theme.value })}
                  className={`flex flex-col items-center gap-2 rounded-xl border p-2 text-xs font-semibold ${
                    settings.theme === theme.value ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300' : 'border-gray-200 dark:border-slate-700'
                  }`}
                >
                  <span className={`h-8 w-full rounded-lg border border-black/10 ${theme.swatch}`} />
                  {theme.label}
                </button>
              ))}
            </div>
          </Card>
          <Card title="Editor">
            <Row title="Autosave notes" description="Save notes automatically while you type.">
              <Toggle checked={settings.isAutosaveNotesEnabled} onChange={() => update({ isAutosaveNotesEnabled: !settings.isAutosaveNotesEnabled })} />
            </Row>
            <Row title="Autosave delay (ms)">
              <input
                type="number"
                min={100}
                max={60000}
                step={100}
                value={settings.autosaveNotesDelayMs}
                onChange={(e) => update({ autosaveNotesDelayMs: Math.min(60000, Math.max(1, Number(e.target.value) || 1)) })}
                onBlur={() => update({ autosaveNotesDelayMs: Math.max(100, Math.min(60000, settings.autosaveNotesDelayMs)) })}
                className="w-24 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm"
              />
            </Row>
            <Row title="Shift+Enter sends in chat" description="Off: Enter sends, Shift+Enter makes a new line.">
              <Toggle checked={settings.enterToNewLine} onChange={() => update({ enterToNewLine: !settings.enterToNewLine })} />
            </Row>
          </Card>
        </div>
      )}

      {tab === 'ai' && (
        <div className="space-y-4">
          <div
            role="note"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
          >
            <p className="font-bold">Where your text goes</p>
            <p className="mt-1">
              <strong>Gemini (cloud):</strong> your messages, documents and pictures are sent to Google&apos;s Gemini API.
              The API key stays on your computer, but the text does not. Do not send client data to Gemini unless your
              client and your bar rules allow it.
            </p>
            <p className="mt-1">
              <strong>Local model:</strong> when it is on, chat, notes, Editor help and Daily Summary stay on this
              computer. Live AI voice always uses Gemini.
            </p>
            <p className="mt-1">
              <strong>Legal research:</strong> the app has web search, not a full case-law or statute database. Check
              every quote, case and law on an official source: the court website, the official gazette or a statute
              database.
            </p>
          </div>

          <Card title="API keys (fallback order)">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Each key has a name, so you can tell them apart. Rank 1 is used first. If a key fails or its limit is
              reached, the app switches to the next key on its own. Saved keys are kept by the local server and
              never shown in the browser again. Type a new key only when you want to replace one.
              When the app calls Gemini, your text goes from this computer to Google. A local model keeps text on this
              computer; see the notice above.
            </p>
            <div className="mt-3 space-y-3">
              {keyRows.length === 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">No key yet. Add one to use the AI.</p>
              )}
              {keyRows.map((row, index) => (
                <div key={row.id} className="rounded-xl border border-gray-200 dark:border-slate-700 p-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">
                      {index + 1}
                    </span>
                    <input
                      value={row.name}
                      onChange={(e) =>
                        setKeyRows(keyRows.map((item) => (item.id === row.id ? { ...item, name: e.target.value } : item)))
                      }
                      placeholder={`API ${index + 1}`}
                      aria-label={`API name ${index + 1}`}
                      className="w-36 rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-2 py-1.5 text-sm"
                    />
                    <input
                      type="password"
                      autoComplete="off"
                      value={row.typed}
                      onChange={(e) =>
                        setKeyRows(keyRows.map((item) => (item.id === row.id ? { ...item, typed: e.target.value } : item)))
                      }
                      placeholder={
                        row.isNew
                          ? 'Paste the API key'
                          : `Saved (${row.masked}) – type a new key to replace it`
                      }
                      aria-label={`API key ${index + 1}`}
                      className="min-w-0 flex-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-2 py-1.5 text-sm"
                    />
                    <button
                      onClick={() => moveKey(index, -1)}
                      disabled={index === 0}
                      aria-label={`Move API ${index + 1} up`}
                      className="rounded-lg border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs font-bold disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => moveKey(index, 1)}
                      disabled={index === keyRows.length - 1}
                      aria-label={`Move API ${index + 1} down`}
                      className="rounded-lg border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs font-bold disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      onClick={() => removeKey(row.id)}
                      aria-label={`Remove API ${index + 1}`}
                      className="rounded-lg border border-red-200 px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={addKey}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-2 text-sm font-bold hover:border-primary-400"
              >
                Add API key
              </button>
              <button onClick={() => void saveKeys()} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700">
                {keySaved ? 'Saved' : 'Save keys'}
              </button>
            </div>
            {keyError && <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{keyError}</p>}
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Keys are kept by the local server in this computer's data folder, not in the browser and not in a
              backup file. The server sends them only to Google's Gemini API.
            </p>
          </Card>

          <Card title="Models">
            <Row title="Default model" description="Chat, Editor notes and attached documents use this model. Daily Summary starts with it unless you pick its own model below.">
              <ModelPicker
                mode="text"
                selectedValue={settings.modelPreferences.global.text}
                onSelect={(modelId) => onSave(withDefaultModel(settings, 'text', modelId))}
                ariaLabel="Default model"
              />
            </Row>
            <Row title="Daily summary model" description="Writes the saved daily summaries. You can also change this on the Daily Summary screen.">
              <ModelPicker
                mode="text"
                selectedValue={settings.modelPreferences.summary.text}
                onSelect={(modelId) => onSave(withFeatureModel(settings, 'summary', 'text', modelId))}
                ariaLabel="Daily summary model"
              />
            </Row>
            <Row title="Default live model" description="Live AI voice uses this live model only. Live AI cannot use text models.">
              <ModelPicker
                mode="live"
                selectedValue={settings.modelPreferences.global.live}
                onSelect={(modelId) => onSave(withDefaultModel(settings, 'live', modelId))}
                ariaLabel="Default live model"
              />
            </Row>
            <Row
              title="Embedding model"
              description="Turns long documents into numbers, so the assistant can search them. A changed model rebuilds the search index. The list comes from the API /models address, like the other models."
            >
              <ModelPicker
                mode="embedding"
                selectedValue={settings.embeddingModel || ''}
                onSelect={(modelId) => update({ embeddingModel: modelId })}
                ariaLabel="Embedding model"
              />
            </Row>
            <Row title="Model list" description="Refreshes the list of models you can choose.">
              <button
                onClick={() => void refreshModels()}
                disabled={modelState.isLoading}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-2 text-xs font-bold hover:border-primary-400 disabled:opacity-50"
              >
                {modelState.isLoading ? 'Loading…' : 'Refresh'}
              </button>
            </Row>
            <p className={`pt-2 text-xs ${modelState.error ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}>{modelStatus}</p>
          </Card>

          <Card title="Local model">
            <Row
              title="Use a local model"
              description="Sends chat, notes, Editor help and Daily Summary to a model on this computer, such as Ollama or LM Studio. Your text then stays on this computer. The local server must allow this app to call it (CORS). Live AI voice still uses Gemini, because a live voice link needs Google's own service."
            >
              <Toggle
                checked={settings.localModel.enabled}
                onChange={() => update({ localModel: { ...settings.localModel, enabled: !settings.localModel.enabled } })}
              />
            </Row>
            <Row title="Server address" description="The address of the local server. Keep the /v1 on the end.">
              <input
                value={settings.localModel.baseUrl}
                onChange={(event) => update({ localModel: { ...settings.localModel, baseUrl: event.target.value } })}
                placeholder="http://127.0.0.1:11434/v1"
                spellCheck={false}
                className="w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </Row>
            <Row title="Model name" description="The exact name that the server lists, for example llama3.2. The Test button shows the names.">
              <input
                value={settings.localModel.model}
                onChange={(event) => update({ localModel: { ...settings.localModel, model: event.target.value } })}
                placeholder="llama3.2"
                spellCheck={false}
                className="w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </Row>
            <Row title="Key (optional)" description="Most local servers need no key. Fill this only when your server asks for one.">
              <input
                type="password"
                value={settings.localModel.apiKey}
                onChange={(event) => update({ localModel: { ...settings.localModel, apiKey: event.target.value } })}
                placeholder="No key"
                autoComplete="off"
                className="w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </Row>
            <Row title="Connection" description="Asks the local server which models it holds. A stopped server shows a short message.">
              <button
                onClick={() => void testLocalModel()}
                disabled={localBusy}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-2 text-xs font-bold hover:border-primary-400 disabled:opacity-50"
              >
                {localBusy ? 'Testing…' : 'Test'}
              </button>
            </Row>
            {localTest && (
              <p className={`pt-2 text-xs ${localTest.startsWith('Connected') ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
                {localTest}
              </p>
            )}
          </Card>

          <Card title="Behaviour">
            <Row title="Memory" description="The assistant remembers useful facts between chats.">
              <Toggle checked={settings.isMemoryEnabled} onChange={() => update({ isMemoryEnabled: !settings.isMemoryEnabled })} />
            </Row>
            <Row title="Temporary chat by default" description="New chats are not saved.">
              <Toggle checked={settings.isTemporaryChat} onChange={() => update({ isTemporaryChat: !settings.isTemporaryChat })} />
            </Row>
          </Card>

          <Card title="Custom prompts">
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Assistant prompt</label>
            <textarea
              value={settings.customPrompts.aiAssistant || ''}
              onChange={(e) => update({ customPrompts: { ...settings.customPrompts, aiAssistant: e.target.value } })}
              rows={3}
              placeholder="Leave empty to use the built-in prompt."
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1 mt-3">Notes helper prompt</label>
            <textarea
              value={settings.customPrompts.notesAssistant || ''}
              onChange={(e) => update({ customPrompts: { ...settings.customPrompts, notesAssistant: e.target.value } })}
              rows={3}
              placeholder="Leave empty to use the built-in prompt."
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1 mt-3">Documents prompt (document reading)</label>
            <textarea
              value={settings.customPrompts.documentsAssistant || ''}
              onChange={(e) => update({ customPrompts: { ...settings.customPrompts, documentsAssistant: e.target.value } })}
              rows={3}
              placeholder="Extra instructions for reading uploaded documents, page documents and attachments. Leave empty for the default."
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </Card>
        </div>
      )}

      {tab === 'voice' && (
        <div className="space-y-4">
          <Card title="Speech output">
            <Row title="Text to speech" description="Read assistant replies aloud.">
              <Toggle checked={settings.isTtsEnabled} onChange={() => update({ isTtsEnabled: !settings.isTtsEnabled })} />
            </Row>
            <Row title="Voice engine">
              <CustomSelect
                selectedValue={settings.characterVoices.aiAssistant.voiceType}
                onSelect={(value) => updateCharacterVoice({ voiceType: value as 'browser' | 'gemini' })}
                options={[
                  { value: 'gemini', label: 'Gemini voice' },
                  { value: 'browser', label: 'Browser voice' },
                ]}
                className="w-44"
              />
            </Row>
            {settings.characterVoices.aiAssistant.voiceType === 'gemini' ? (
              <Row title="Gemini voice">
                <CustomSelect
                  selectedValue={settings.characterVoices.aiAssistant.ttsVoiceName}
                  onSelect={(value) => updateCharacterVoice({ ttsVoiceName: value })}
                  options={GEMINI_VOICES.map((v) => ({ value: v, label: v }))}
                  className="w-44"
                />
              </Row>
            ) : (
              <Row title="Browser voice">
                <CustomSelect
                  selectedValue={settings.voiceURI || ''}
                  onSelect={(value) => update({ voiceURI: value || null })}
                  options={[{ value: '', label: 'Default voice' }, ...voices.map((v) => ({ value: v.voiceURI, label: `${v.name} (${v.lang})` }))]}
                  className="w-56"
                />
              </Row>
            )}
            <Row title={`Speech rate · ${settings.speechRate.toFixed(1)}x`}>
              <input type="range" min={0.5} max={2} step={0.1} value={settings.speechRate} onChange={(e) => update({ speechRate: Number(e.target.value) })} className="w-40" />
            </Row>
            <Row title={`Speech pitch · ${settings.speechPitch.toFixed(1)}`}>
              <input type="range" min={0.5} max={2} step={0.1} value={settings.speechPitch} onChange={(e) => update({ speechPitch: Number(e.target.value) })} className="w-40" />
            </Row>
            <div className="pt-2">
              <button onClick={testVoice} className="rounded-lg border border-gray-200 dark:border-slate-700 px-3 py-1.5 text-sm font-semibold">Test browser voice</button>
            </div>
          </Card>

          <Card title="Microphone and input">
            <Row title="Speech recognition language">
              <CustomSelect
                selectedValue={settings.speechRecognitionLanguage}
                onSelect={(value) => update({ speechRecognitionLanguage: value })}
                options={SPEECH_RECOGNITION_LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
                className="w-56"
              />
            </Row>
            <Row title="Voice commands" description="Listen for short commands in the assistant.">
              <Toggle checked={settings.isVoiceCommandsEnabled} onChange={() => update({ isVoiceCommandsEnabled: !settings.isVoiceCommandsEnabled })} />
            </Row>
            <Row title="Continuous listening" description="Keep the microphone active until you stop it.">
              <Toggle checked={settings.isContinuousListeningEnabled} onChange={() => update({ isContinuousListeningEnabled: !settings.isContinuousListeningEnabled })} />
            </Row>
          </Card>

          <Card title="Volume">
            {(
              [
                ['master', 'Master'],
                ['aiAssistant', 'AI assistant'],
                ['uiAndTools', 'Interface and tools'],
              ] as const
            ).map(([key, label]) => (
              <Row key={key} title={`${label} · ${settings.volumes[key]}%`}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={settings.volumes[key]}
                  onChange={(e) => update({ volumes: { ...settings.volumes, [key]: Number(e.target.value) } })}
                  className="w-40"
                />
              </Row>
            ))}
          </Card>
        </div>
      )}

      {tab === 'security' && <SettingsSecurity settings={settings} onSave={onSave} />}

      {tab === 'data' && (
        <div className="space-y-4">
          <Card title="Database">
            <Row title="Engine" description="A SQLite database saved in the app's data folder.">
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${isDatabaseReady() ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'}`}>
                {isDatabaseReady() ? 'SQLite ready' : 'SQLite not available'}
              </span>
            </Row>
            <Row title="Database size">
              <span className="text-sm font-mono">{dbSize}</span>
            </Row>
            <Row title="Saved memories">
              <span className="text-sm font-mono">{memoryCount}</span>
            </Row>
          </Card>

          <Card title="Backup">
            <p className="text-xs text-gray-500 dark:text-gray-400">Tick what the JSON backup should hold, then export.</p>
            <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 dark:bg-slate-900">
              <input ref={selectAllRef} type="checkbox" checked={allSectionsChosen} onChange={toggleAllSections} className="h-4 w-4 accent-primary-600" />
              <span className="text-sm font-semibold">Select all</span>
              <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">
                {exportSections.length} of {BACKUP_SECTIONS.length}
              </span>
            </label>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {BACKUP_SECTIONS.map((section) => (
                <label
                  key={section.id}
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 transition ${
                    exportSections.includes(section.id)
                      ? 'border-primary-300 bg-primary-50/60 dark:border-primary-800 dark:bg-primary-900/20'
                      : 'border-gray-200 dark:border-slate-800'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={exportSections.includes(section.id)}
                    onChange={() => toggleSection(section.id)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold">{section.label}</span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">{section.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-3">
              <label className="block text-xs font-bold uppercase text-gray-500 dark:text-gray-400" htmlFor="backup-name">
                Backup file name (needed)
              </label>
              <input
                id="backup-name"
                value={backupName}
                onChange={(event) => setBackupName(event.target.value)}
                placeholder="For example case-notes-december"
                required
                className="mt-1 w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                The file is saved as this name, so you can find it again. Type a name to turn on Export.
              </p>
            </div>
            <div className="mt-3 flex items-start justify-between gap-4 rounded-xl bg-gray-50 px-3 py-2 dark:bg-slate-900">
              <div className="min-w-0">
                <p className="text-sm font-semibold">Encrypt the backup file</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {dbPasswordProtected
                    ? 'The database has a password. On: the file is locked with the database password, so the same password opens both. Off: a plain JSON file that anyone can read.'
                    : 'The database has no password. On: the file is locked with a backup password that you choose. Off: a plain JSON file that anyone can read.'}
                </p>
              </div>
              <Toggle
                checked={lockBackup}
                onChange={() => {
                  lockTouchedRef.current = true;
                  setExportMessage(null);
                  setLockBackup((value) => !value);
                }}
              />
            </div>
            {lockBackup && (
              <div className="mt-3">
                <label className="block text-xs font-bold uppercase text-gray-500 dark:text-gray-400" htmlFor="backup-password">
                  {dbPasswordProtected ? 'Database password (needed)' : 'Backup password (needed)'}
                </label>
                <input
                  id="backup-password"
                  type="password"
                  value={backupPassword}
                  onChange={(event) => {
                    setExportMessage(null);
                    setBackupPassword(event.target.value);
                  }}
                  placeholder={dbPasswordProtected ? 'The password that opens the database' : 'Password for this backup file'}
                  autoComplete="new-password"
                  className="mt-1 w-full max-w-sm rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {dbPasswordProtected
                    ? 'The file is locked with AES-256-GCM under the database password. On another computer or database, import the file and enter that same database password. The database password is not saved in the file.'
                    : 'With a password, the file is locked with AES-256-GCM and nobody can read it without that password. Write it down: the password is not saved, and no one can reset it.'}
                </p>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={() => void exportData()}
                disabled={!someSectionsChosen || !backupNameReady || (lockBackup && !backupPassword.trim())}
                title={
                  !backupNameReady
                    ? 'Type a name for the backup file first.'
                    : lockBackup && !backupPassword.trim()
                      ? dbPasswordProtected
                        ? 'Type the database password for the locked backup first.'
                        : 'Type a password for the locked backup first.'
                      : undefined
                }
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-4 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {lockBackup ? 'Export encrypted backup' : 'Export plain JSON backup'}
              </button>
              <button onClick={() => importRef.current?.click()} className="rounded-lg border border-gray-200 dark:border-slate-700 px-4 py-2 text-sm font-semibold">Import JSON backup</button>
              <input ref={importRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { void importData(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {exportMessage && <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">{exportMessage}</p>}
            {importMessage && <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">{importMessage}</p>}
            {pendingBackup && (
              <div className="mt-3 rounded-lg border border-primary-300 bg-primary-50/60 p-3 dark:border-primary-800 dark:bg-primary-900/20">
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                  {pendingName ? `Password of ${pendingName}` : 'Password of this backup'}
                </p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <input
                    id="backup-open-password"
                    type="password"
                    value={pendingPassword}
                    onChange={(event) => setPendingPassword(event.target.value)}
                    placeholder="Password"
                    autoComplete="off"
                    className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => void unlockImport()}
                    disabled={!pendingPassword || importBusy}
                    className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {importBusy ? 'Opening…' : 'Open backup'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelImport}
                    className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold dark:border-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pendingPlain && (
              <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-800 dark:bg-amber-900/20">
                <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                  {pendingName ? `How to import ${pendingName}?` : 'How to import this backup?'}
                </p>
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                  Merge keeps your current data and adds the backup data. Replace deletes all current data first,
                  then sets the backup data. Replace cannot be undone.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => applyImport('merge')}
                    className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white"
                  >
                    Merge with current data
                  </button>
                  <button
                    type="button"
                    onClick={() => applyImport('replace')}
                    className="rounded-lg border border-amber-300 px-4 py-2 text-sm font-semibold text-amber-700 dark:border-amber-800 dark:text-amber-300"
                  >
                    Remove old data and set backup
                  </button>
                  <button
                    type="button"
                    onClick={cancelImport}
                    className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold dark:border-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </Card>

          <Card title="Clean up">
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setConfirmClearHistory(true)} className="rounded-lg border border-amber-300 dark:border-amber-800 px-4 py-2 text-sm font-semibold text-amber-700 dark:text-amber-300">Clear conversation history</button>
              <button
                onClick={() => {
                  memoryService.clearAllMemories();
                  setTick((t) => t + 1);
                }}
                disabled={memoryCount === 0}
                className="rounded-lg border border-gray-200 dark:border-slate-700 px-4 py-2 text-sm font-semibold disabled:opacity-50"
              >
                Clear memories
              </button>
              <button onClick={() => setConfirmDelete(true)} className="rounded-lg border border-red-300 dark:border-red-900 px-4 py-2 text-sm font-semibold text-red-600 dark:text-red-400">Delete all data</button>
            </div>
          </Card>
        </div>
      )}

      {tab === 'about' && (
        <Card>
          <h3 className="font-display text-2xl font-black">{APP_NAME}</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400">Version {APP_VERSION} (rebuild)</p>
          <p className="mt-4 text-sm text-gray-700 dark:text-gray-300">
            My Court is a local-first AI workspace. It includes an AI assistant that can search the web, a notes editor
            with an AI helper, history and daily summaries. All user data is stored in the app's SQLite
            database in its data folder on this device.
          </p>
          <p className="mt-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
            My Court is a local helper on this computer. It does not file documents in court and it does not contact
            any court. The name is only the name of the app.
          </p>
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            The AI can make mistakes. It is not legal advice. Always check quotes, citations, cases and laws on an
            official source: the court website, the official gazette or a statute database.
          </p>
        </Card>
      )}

      <ConfirmationModal
        isOpen={confirmClearHistory}
        onClose={() => setConfirmClearHistory(false)}
        onConfirm={() => {
          storageService.clearAllHistories();
          setConfirmClearHistory(false);
          setTick((t) => t + 1);
        }}
        title="Clear conversation history?"
        confirmText="Clear history"
        confirmButtonClass="!bg-amber-600 hover:!bg-amber-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">All saved conversations will be removed from the database.</p>
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          storageService.deleteAllUserData();
          setConfirmDelete(false);
          window.location.reload();
        }}
        title="Delete all data?"
        confirmText="Delete everything"
        confirmButtonClass="!bg-red-600 hover:!bg-red-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">
          This removes your settings, profile, notes, conversations and memories from this device. It cannot be
          undone.
        </p>
      </ConfirmationModal>
    </div>
  );
};
