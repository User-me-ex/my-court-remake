import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppSettings, AppView, EditorFileRef, UserProfile } from './types';
import { isStorageFallback, storageService } from './services/localStorageService';
import { refreshApiKeys, saveApiKeys } from './config';
import { useI18n } from './i18n';
import { Sidebar } from './components/Sidebar';
import { LanguageSelector } from './components/LanguageSelector';
import { ThemeToggle } from './components/ThemeToggle';
import { InfoModal } from './components/InfoModal';
import { NameInputModal } from './components/NameInputModal';
import { LockScreen } from './components/LockScreen';
import { UpdateNotification } from './components/UpdateNotification';
import { APP_VERSION } from './constants';
import { MenuIcon, InfoIcon } from './components/Icons';
import { Home } from './components/Home';
import { Profile } from './components/Profile';
import { ChatWindow } from './components/ChatWindow';
import { EditorView } from './components/EditorView';
import { Settings } from './components/Settings';
import { Documents } from './components/Documents';
import { DailySummary } from './components/DailySummary';
import { FloatingLiveAi } from './components/FloatingLiveAi';
import { LIVE_STATE_EVENT, liveTranscriptService } from './services/liveTranscriptService';
import { setAssistantHandlers } from './services/assistantCore';
import { clearPendingEditorFile, requestOpenEditorFile } from './services/appEvents';
import { hasUnlockMethod, resolveLockConfig, wantsLock } from './services/lockService';
import { generateDailySummary } from './services/geminiService';
import { normalizeUiFontPx } from './services/fontSizeCore';

const VIEW_TITLES: Record<AppView, string> = {
  home: 'Home',
  profile: 'Profile',
  chat: 'AI Assistant',
  notes: 'Editor',
  settings: 'Settings',
  documents: 'Documents',
  'daily-summary': 'Daily Summary',
};

const readInitialView = (): AppView => {
  if (typeof window === 'undefined') return 'home';
  const requested = new URLSearchParams(window.location.search).get('view');
  if (requested && requested in VIEW_TITLES) return requested as AppView;
  return 'home';
};

/** A link can point at a locked section. Keep the lock in front of it. */
const readInitialLock = (): { view: AppView; needsUnlock: boolean } => {
  const view = readInitialView();
  const stored = storageService.getAppSettings();
  const needsUnlock =
    view !== 'home' && wantsLock(stored, view) && hasUnlockMethod(stored, resolveLockConfig(stored, view));
  return { view: needsUnlock ? 'home' : view, needsUnlock };
};

const App: React.FC = () => {
  const { language, setLanguage, t } = useI18n();

  const [settings, setSettings] = useState<AppSettings>(() => storageService.getAppSettings());
  const [user, setUser] = useState<UserProfile | null>(() => storageService.getUserProfile());
  const [currentView, setCurrentView] = useState<AppView>(() => readInitialLock().view);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showNameModal, setShowNameModal] = useState(() => !storageService.getUserProfile());
  const [infoOpen, setInfoOpen] = useState(false);
  const [pendingLockView, setPendingLockView] = useState<AppView | null>(() => {
    if (!readInitialLock().needsUnlock) return null;
    const requested = new URLSearchParams(window.location.search).get('view');
    return (requested as AppView) || null;
  });
  const [showLiveAi, setShowLiveAi] = useState(false);
  const [liveAutoStart, setLiveAutoStart] = useState(false);
  const [liveAiActive, setLiveAiActive] = useState(() => liveTranscriptService.isActive());
  const [unlockedViews, setUnlockedViews] = useState<Set<AppView>>(new Set());
  const [chatHistoryKey, setChatHistoryKey] = useState<string | undefined>(undefined);
  const [update, setUpdate] = useState<{ version: string; title?: string; notes?: string } | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState<string | null>(() =>
    storageService.get<string>('dismissedUpdateVersion')
  );
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  );

  /* Load the key names from the local server. Old keys saved in the database move there once. */
  useEffect(() => {
    let alive = true;
    void (async () => {
      const current = await refreshApiKeys();
      if (!alive) return;
      const legacyRaw = settings.apiKeys?.length
        ? settings.apiKeys
        : settings.geminiApiKey
          ? [{ id: 'key-1', name: 'Main key', key: settings.geminiApiKey }]
          : [];
      const legacy = legacyRaw.filter(
        (entry): entry is { id: string; name: string; key: string } =>
          Boolean(entry && typeof entry.key === 'string' && entry.key.trim())
      );
      if (legacy.length === 0) return;
      const ids = new Set(current.map((entry) => entry.id));
      const rows = [
        ...current.map((entry) => ({ id: entry.id, name: entry.name })),
        ...legacy.map((entry, index) => {
          let id = entry.id || `key-${index + 1}`;
          while (ids.has(id)) id = `legacy-${id}`;
          ids.add(id);
          return { id, name: entry.name || `API ${index + 1}`, key: entry.key.trim() };
        }),
      ];
      const result = await saveApiKeys(rows);
      if (!result.ok || !alive) return;
      /* Never keep a key in the database or in the page settings again. */
      const cleaned: AppSettings = { ...settings, apiKeys: [], geminiApiKey: '' };
      setSettings(cleaned);
      storageService.saveAppSettings(cleaned);
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* Check /version.json for a newer build and show the update notice once. */
  useEffect(() => {
    let cancelled = false;
    fetch('/version.json', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { version?: string; title?: string; notes?: string } | null) => {
        if (cancelled || !data || typeof data.version !== 'string') return;
        if (data.version === APP_VERSION || data.version === dismissedUpdate) return;
        setUpdate({ version: data.version, title: data.title, notes: data.notes });
      })
      .catch(() => {
        /* Offline or missing file: no notice. */
      });
    return () => {
      cancelled = true;
    };
  }, [dismissedUpdate]);

  /* System theme tracking. */
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light');
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, []);

  /* Apply theme classes on <html>. */
  useEffect(() => {
    const effective = settings.theme === 'system' ? systemTheme : settings.theme;
    const root = document.documentElement;
    const darkThemes = ['dark', 'midnight', 'ocean', 'forest', 'sunset', 'rose'];
    root.classList.toggle('dark', darkThemes.includes(effective));
    ['ocean', 'forest', 'sunset', 'rose', 'sepia', 'midnight'].forEach((name) => root.classList.remove(`theme-${name}`));
    if (['ocean', 'forest', 'sunset', 'rose', 'sepia', 'midnight'].includes(effective)) root.classList.add(`theme-${effective}`);
    /* Text size is a base pixel size. All rem-based text in the app follows it. */
    root.style.fontSize = `${normalizeUiFontPx(settings.uiFontPx)}px`;
  }, [settings.theme, settings.uiFontPx, systemTheme]);

  const saveSettings = useCallback((next: AppSettings) => {
    /* The keys live on the local server, not in the settings or the database. */
    const safe: AppSettings = { ...next, apiKeys: [], geminiApiKey: '' };
    setSettings(safe);
    storageService.saveAppSettings(safe);
  }, []);

  const handleSetLanguage = useCallback(
    (next: typeof language) => {
      setLanguage(next);
    },
    [setLanguage]
  );

  const handleSetView = useCallback(
    (view: AppView) => {
      setMobileMenuOpen(false);
      const isLocked = wantsLock(settings, view) && !unlockedViews.has(view);
      if (isLocked && hasUnlockMethod(settings, resolveLockConfig(settings, view))) {
        setPendingLockView(view);
        return;
      }
      setCurrentView(view);
    },
    [settings, unlockedViews]
  );

  const toggleTheme = useCallback(() => {
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    saveSettings({ ...settings, theme: next });
  }, [saveSettings, settings]);

  const pendingLockIsReady = useMemo(
    () => Boolean(pendingLockView) && hasUnlockMethod(settings, resolveLockConfig(settings, pendingLockView as AppView)),
    [pendingLockView, settings]
  );

  /* Track live voice session state for the sidebar dot. */
  useEffect(() => {
    const handler = (event: Event) => setLiveAiActive(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener(LIVE_STATE_EVENT, handler);
    return () => window.removeEventListener(LIVE_STATE_EVENT, handler);
  }, []);

  const refreshAfterAssistant = useCallback(() => {
    window.dispatchEvent(new Event('mycourt-data-changed'));
  }, []);

  const openChatHistory = useCallback(
    (key: string) => {
      setChatHistoryKey(key);
      handleSetView('chat');
    },
    [handleSetView]
  );

  const openInEditor = useCallback(
    (file: EditorFileRef) => {
      requestOpenEditorFile(file);
      handleSetView('notes');
    },
    [handleSetView]
  );

  const closeEditor = useCallback(() => handleSetView('documents'), [handleSetView]);

  /* The one AI asks the app to open screens, change settings and control panels. */
  useEffect(() => {
    setAssistantHandlers({
      navigate: (view) => handleSetView(view),
      applySettings: (next) => saveSettings(next),
      setLanguage: (next) => handleSetLanguage(next),
      saveProfile: (profile) => setUser(profile),
      openChat: (key) => openChatHistory(key),
      openNewChat: () => {
        setChatHistoryKey(undefined);
        handleSetView('chat');
      },
      openLiveAi: (autoStart) => {
        setLiveAutoStart(Boolean(autoStart));
        setShowLiveAi(true);
      },
      closeLiveAi: () => setShowLiveAi(false),
      isLiveOpen: () => showLiveAi,
      runDailySummary: async (events) => generateDailySummary(events),
      showInfo: () => setInfoOpen(true),
      reloadApp: () => window.location.reload(),
    });
  }, [handleSetView, openChatHistory, saveSettings, handleSetLanguage, showLiveAi]);

  /* In the Editor the main menu is hidden until the 3-line button shows it. */
  const inEditor = currentView === 'notes';
  const sidebarHidden = inEditor && !mobileMenuOpen;

  const renderView = () => {
    switch (currentView) {
      case 'profile':
        return <Profile user={user} onSave={setUser} />;
      case 'chat':
        return (
          <ChatWindow
            settings={settings}
            user={user}
            language={language}
            initialHistoryKey={chatHistoryKey}
            onGoToSettings={() => setCurrentView('settings')}
            onStartLive={() => {
              setLiveAutoStart(true);
              setShowLiveAi(true);
            }}
          />
        );
      case 'notes':
        return <EditorView onClose={closeEditor} />;
      case 'settings':
        return <Settings settings={settings} onSave={saveSettings} />;
      case 'documents':
        return <Documents onOpenInEditor={openInEditor} />;
      case 'daily-summary':
        return <DailySummary settings={settings} onSaveSettings={saveSettings} />;
      case 'home':
      default:
        return <Home userName={user?.name} setView={handleSetView} />;
    }
  };

  return (
    <div className="flex h-full w-full bg-slate-100 dark:bg-slate-900 text-gray-900 dark:text-gray-100">
      {mobileMenuOpen && (
        <div
          className={`fixed inset-0 bg-black/50 z-30 ${currentView === 'notes' ? '' : 'lg:hidden'}`}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden
        />
      )}
      <Sidebar
        currentView={currentView}
        setView={handleSetView}
        isOpen={mobileMenuOpen}
        hiddenWide={sidebarHidden}
        overlayWide={inEditor}
        onClose={() => setMobileMenuOpen(false)}
        onOpenLiveAi={() => {
          setLiveAutoStart(false);
          setShowLiveAi(true);
        }}
        liveAiActive={liveAiActive}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="flex items-center gap-3 px-4 lg:px-6 py-3 border-b border-gray-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur shrink-0">
          <button
            className={`${inEditor ? '' : 'lg:hidden'} p-2 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-800`}
            onClick={() => (inEditor ? setMobileMenuOpen((open) => !open) : setMobileMenuOpen(true))}
            aria-label={mobileMenuOpen ? 'Hide menu' : inEditor ? 'Show menu' : 'Open menu'}
          >
            <MenuIcon className="w-5 h-5" />
          </button>
          <h1 className="font-display font-bold text-lg lg:text-xl truncate">
            {currentView === 'home' ? 'My Court' : t(`header.pageTitle.${currentView}`) === `header.pageTitle.${currentView}` ? VIEW_TITLES[currentView] : t(`header.pageTitle.${currentView}`)}
          </h1>
          <div className="ml-auto flex items-center gap-2">
            <LanguageSelector selectedLanguage={language} onSelectLanguage={handleSetLanguage} />
            <ThemeToggle theme={settings.theme} toggleTheme={toggleTheme} />
            <button
              className="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800"
              onClick={() => setInfoOpen(true)}
              aria-label="Info"
            >
              <InfoIcon className="w-5 h-5" />
            </button>
          </div>
        </header>

        {isStorageFallback() && (
          <div className="px-4 py-2 text-sm font-semibold bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-100 shrink-0">
            The database did not start. New changes will not be saved. Reload the page to try again.
          </div>
        )}

        <main className="flex-1 min-h-0 overflow-y-auto">{renderView()}</main>
      </div>

      <InfoModal
        isOpen={infoOpen}
        onClose={() => setInfoOpen(false)}
        title={VIEW_TITLES[currentView]}
        content={`${VIEW_TITLES[currentView]} tools and options for My Court.\n\nMy Court is a local helper on this computer. It does not file documents in court and it does not contact any court.`}
      />

      {showNameModal && (
        <NameInputModal
          onSave={(name) => {
            setUser(storageService.getUserProfile() || { name, specialization: 'Professional' });
            setShowNameModal(false);
          }}
        />
      )}

      <FloatingLiveAi
        isOpen={showLiveAi}
        settings={settings}
        onSaveSettings={saveSettings}
        language={language}
        currentView={currentView}
        autoStart={liveAutoStart}
        onToolResult={refreshAfterAssistant}
        onClose={() => setShowLiveAi(false)}
        onOpenTranscript={() => {
          setChatHistoryKey('chat_live');
          handleSetView('chat');
        }}
      />

      {update && (
        <UpdateNotification
          update={update}
          onClose={() => {
            storageService.set('dismissedUpdateVersion', update.version);
            setDismissedUpdate(update.version);
            setUpdate(null);
          }}
        />
      )}

      {pendingLockView && pendingLockIsReady && (
        <LockScreen
          settings={settings}
          view={pendingLockView}
          viewName={VIEW_TITLES[pendingLockView]}
          onCancel={() => {
            clearPendingEditorFile();
            setPendingLockView(null);
          }}
          onUnlock={() => {
            setUnlockedViews((prev) => new Set(prev).add(pendingLockView));
            setCurrentView(pendingLockView);
            setPendingLockView(null);
          }}
        />
      )}
    </div>
  );
};

export default App;
