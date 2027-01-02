import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, ChatMessage, HistoryItem, Language, UserProfile } from '../types';
import { storageService } from '../services/localStorageService';
import { runAssistantTurn } from '../services/geminiService';
import { downloadBlob, resizeImage } from '../services/fileService';
import {
  LIVE_CHAT_KEY,
  LIVE_STATE_EVENT,
  LIVE_TRANSCRIPT_EVENT,
  liveTranscriptService,
} from '../services/liveTranscriptService';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useSpeechSynthesis } from '../hooks/useSpeechSynthesis';
import { clearAssistantHandlers, setAssistantHandlers } from '../services/assistantCore';
import { NEW_CHAT_EVENT, consumePendingNewChat } from '../services/appEvents';
import { ConfirmationModal } from './ConfirmationModal';
import { LinkifiedText } from './LinkifiedText';
import { getModelForRole, getModelLabel } from '../services/geminiService';
import { isLocalModelReady } from '../services/localAssistant';
import { useHasGeminiKey } from '../hooks/useHasGeminiKey';
import { OFFICIAL_SOURCE_HINT, checkSources } from '../services/sourceCheckCore';
import { onArgueModeChange, readArgueMode, writeArgueMode } from '../services/argueMode';
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  MicIcon,
  MicOffIcon,
  PaperclipIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SpeakerOnIcon,
  TrashIcon,
  XIcon,
} from './Icons';

interface ChatWindowProps {
  settings: AppSettings;
  user: UserProfile | null;
  language: Language;
  initialHistoryKey?: string;
  onGoToSettings: () => void;
  onStartLive: () => void;
}

const makeTitle = (messages: ChatMessage[]): string => {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim());
  const title = (firstUser?.content || 'New chat').replace(/\s+/g, ' ').trim();
  return title.length > 40 ? `${title.slice(0, 40)}…` : title;
};

export const ChatWindow: React.FC<ChatWindowProps> = ({ settings, user, language, initialHistoryKey, onGoToSettings, onStartLive }) => {
  const hasGeminiKey = useHasGeminiKey();
  const [activeKey, setActiveKey] = useState<string | undefined>(initialHistoryKey);
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    if (!initialHistoryKey) return [];
    return storageService.getHistory(initialHistoryKey)?.messages || [];
  });
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<ChatMessage['attachment'] | undefined>(undefined);
  const [isGenerating, setIsGenerating] = useState(false);
  /* Short words while the assistant works, for example "Reading documents…". It is not saved. */
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isTemporary, setIsTemporary] = useState(false);
  const [argueMode, setArgueMode] = useState(readArgueMode);
  const [refreshTick, setRefreshTick] = useState(0);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [search, setSearch] = useState('');
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  const [sourceOpenIndex, setSourceOpenIndex] = useState<number | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeKeyRef = useRef(activeKey);
  const messagesRef = useRef(messages);
  const isTemporaryRef = useRef(isTemporary);
  const isGeneratingRef = useRef(isGenerating);
  const deletedActiveKeyRef = useRef<string | null>(null);
  const { speak, cancel, isSpeaking } = useSpeechSynthesis();
  const { isListening, startListening, stopListening, hasRecognitionSupport } = useSpeechRecognition(language.code, 'en-US', {
    /* Keep the microphone on across pauses until the user clicks the mic button again. */
    continuous: true,
    onSpeechEnd: (text) => setInput((prev) => (prev ? `${prev} ${text}` : text)),
  });

  /* Local source check for every saved answer. It only flags quotes and citations; it does not prove them. */
  const sourceChecks = useMemo(
    () => messages.map((message) => (message.role === 'model' && message.content ? checkSources(message.content) : null)),
    [messages]
  );

  const histories = useMemo(() => {
    void refreshTick;
    /* The live voice transcript is a chat, but it is not a saved conversation. */
    return storageService
      .getAllHistories()
      .filter((h) => h.key !== LIVE_CHAT_KEY && h.key.startsWith('chat_'))
      .sort((a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || b.timestamp - a.timestamp);
  }, [refreshTick]);

  const filteredHistories = useMemo(() => {
    const term = search.trim().toLowerCase();
    return histories.filter(
      (item) =>
        (!onlyPinned || item.isPinned) &&
        (!term ||
          item.title.toLowerCase().includes(term) ||
          item.messages.some((message) => message.content.toLowerCase().includes(term)))
    );
  }, [histories, onlyPinned, search]);

  useEffect(() => {
    if (!initialHistoryKey) return;
    setActiveKey(initialHistoryKey);
    setMessages(storageService.getHistory(initialHistoryKey)?.messages || []);
  }, [initialHistoryKey]);

  /* The same switch is used in Live AI. Keep it in step. */
  useEffect(() => onArgueModeChange(setArgueMode), []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, isGenerating]);

  useEffect(() => {
    activeKeyRef.current = activeKey;
  }, [activeKey]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    isTemporaryRef.current = isTemporary;
  }, [isTemporary]);
  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  /* Let assistant tools switch temporary chat for this conversation. */
  useEffect(() => {
    setAssistantHandlers({
      setChatTemporary: (on) => {
        isTemporaryRef.current = on;
        setIsTemporary(on);
      },
    });
    return () => clearAssistantHandlers(['setChatTemporary']);
  }, []);

  /* Assistant tools can start a new chat, and reload the list after data changes. */
  useEffect(() => {
    const resetChat = () => {
      cancel();
      deletedActiveKeyRef.current = null;
      setActiveKey(undefined);
      setMessages([]);
      setError(null);
      setShowHistoryPanel(false);
    };
    const onNewChat = () => {
      consumePendingNewChat();
      resetChat();
    };
    const onDataChanged = () => {
      setRefreshTick((t) => t + 1);
      const key = activeKeyRef.current;
      if (key && key !== LIVE_CHAT_KEY && !isTemporaryRef.current && !storageService.getHistory(key)) {
        deletedActiveKeyRef.current = key;
        if (!isGeneratingRef.current) resetChat();
      }
    };
    window.addEventListener(NEW_CHAT_EVENT, onNewChat);
    window.addEventListener('mycourt-data-changed', onDataChanged);
    if (consumePendingNewChat()) resetChat();
    return () => {
      window.removeEventListener(NEW_CHAT_EVENT, onNewChat);
      window.removeEventListener('mycourt-data-changed', onDataChanged);
    };
  }, [cancel]);

  /* Show turns from the floating live AI in this chat. */
  useEffect(() => {
    const sync = () => {
      const liveMessages = liveTranscriptService.getMessages();
      setRefreshTick((t) => t + 1);
      if (activeKeyRef.current === LIVE_CHAT_KEY) {
        setMessages(liveMessages);
      } else if (!activeKeyRef.current && messagesRef.current.length === 0 && liveMessages.length > 0) {
        setActiveKey(LIVE_CHAT_KEY);
        setMessages(liveMessages);
      }
    };
    window.addEventListener(LIVE_TRANSCRIPT_EVENT, sync);
    window.addEventListener(LIVE_STATE_EVENT, sync);
    return () => {
      window.removeEventListener(LIVE_TRANSCRIPT_EVENT, sync);
      window.removeEventListener(LIVE_STATE_EVENT, sync);
    };
  }, []);

  const persist = useCallback(
    (key: string, nextMessages: ChatMessage[], title?: string) => {
      if (isTemporaryRef.current) return;
      if (deletedActiveKeyRef.current === key) return;
      const item: HistoryItem = {
        key,
        title: title || makeTitle(nextMessages),
        timestamp: Date.now(),
        messages: nextMessages,
        status: undefined,
      };
      const existing = storageService.getHistory(key);
      storageService.saveHistory(key, { ...(existing || {}), ...item } as HistoryItem);
      setRefreshTick((t) => t + 1);
    },
    []
  );

  const startNewChat = () => {
    cancel();
    deletedActiveKeyRef.current = null;
    setActiveKey(undefined);
    setMessages([]);
    setError(null);
    setShowHistoryPanel(false);
  };

  const openHistory = (key: string) => {
    cancel();
    deletedActiveKeyRef.current = null;
    setActiveKey(key);
    setMessages(storageService.getHistory(key)?.messages || []);
    setShowHistoryPanel(false);
  };

  const deleteHistory = (key: string) => {
    storageService.removeHistory(key);
    if (activeKey === key) startNewChat();
    setDeleteKey(null);
    setRefreshTick((t) => t + 1);
  };

  const togglePin = (key: string) => {
    const item = storageService.getHistory(key);
    if (!item) return;
    storageService.saveHistory(key, { ...item, isPinned: !item.isPinned });
    setRefreshTick((t) => t + 1);
  };

  const clearAllChats = () => {
    histories.forEach((item) => storageService.removeHistory(item.key));
    if (activeKey && histories.some((item) => item.key === activeKey)) startNewChat();
    setConfirmClear(false);
    setRefreshTick((t) => t + 1);
  };

  const exportChats = () => {
    const payload = JSON.stringify(histories, null, 2);
    downloadBlob(new Blob([payload], { type: 'application/json' }), `mycourt_history_${Date.now()}.json`);
  };

  const exportHistory = (item: HistoryItem) => {
    const payload = JSON.stringify(item, null, 2);
    const safeTitle = item.title
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'conversation';
    downloadBlob(new Blob([payload], { type: 'application/json' }), `mycourt_chat_${safeTitle}_${item.timestamp}.json`);
  };

  const handleAttachment = async (file: File | undefined) => {
    if (!file) return;
    try {
      const resized = await resizeImage(file, 1024);
      setAttachment({ name: file.name, mimeType: resized.mimeType, previewUrl: resized.dataUrl, data: resized.base64 });
    } catch {
      setError('Could not read that image.');
    }
  };

  const handleSend = async () => {
    const text = input.trim();
    if ((!text && !attachment) || isGenerating) return;
    /* A local model needs no Google key. */
    if (!hasGeminiKey && !isLocalModelReady()) {
      setError('Add your Gemini API key in Settings to use the assistant, or turn on a local model.');
      return;
    }
    setError(null);
    const userMessage: ChatMessage = {
      role: 'user',
      content: text,
      timestamp: Date.now(),
      attachment,
    };
    const withUser = [...messages, userMessage];
    const key = activeKey || `chat_${Date.now()}`;
    setActiveKey(key);
    setMessages(withUser);
    persist(key, withUser);
    setInput('');
    setAttachment(undefined);
    setIsGenerating(true);
    setStatus('Thinking…');

    const modelMessage: ChatMessage = { role: 'model', content: '', timestamp: Date.now(), isAiGenerated: true };
    setMessages([...withUser, modelMessage]);

    try {
      let streamed = '';
      const result = await runAssistantTurn({
        history: withUser,
        onChunk: (chunk) => {
          streamed += chunk;
          setMessages((prev) => {
            const copy = [...prev];
            copy[copy.length - 1] = { ...copy[copy.length - 1], content: streamed };
            return copy;
          });
        },
        languageCode: language.code,
        languageName: language.name,
        userProfile: user ?? undefined,
        currentView: 'chat',
        customInstruction: settings.customPrompts.aiAssistant?.trim() || undefined,
        lawyerMode: argueMode,
        modelRole: 'aiAssistant',
        onStatus: (text) => setStatus(text),
      });

      const finalText = (result.text || streamed || '').trim() || result.actions.join('\n') || 'Done.';
      const finalMessages: ChatMessage[] = [...withUser, { ...modelMessage, content: finalText }];
      setMessages(finalMessages);
      if (!isTemporaryRef.current) persist(key, finalMessages);
    } catch (e) {
      const message = (e as Error)?.message || 'The assistant could not answer.';
      const failed: ChatMessage[] = [...withUser, { ...modelMessage, content: `[ERROR] ${message}` }];
      setMessages(failed);
      setError(message);
      /* Keep the user turn in history, but not the error text. */
      if (!isTemporaryRef.current) persist(key, withUser);
    } finally {
      setIsGenerating(false);
      setStatus(null);
      if (deletedActiveKeyRef.current === key) {
        deletedActiveKeyRef.current = null;
        startNewChat();
      }
    }
  };

  const speakMessage = (message: ChatMessage) => {
    if (isSpeaking) {
      cancel();
      return;
    }
    const voice = settings.characterVoices.aiAssistant;
    speak(message.content, {
      voiceType: settings.isTtsEnabled ? voice.voiceType : 'browser',
      ttsVoiceName: voice.ttsVoiceName,
      voiceURI: voice.voiceURI,
      speechRate: voice.speechRate,
      speechPitch: voice.speechPitch,
      reverb: voice.reverb,
      lang: language.code,
      volume: (settings.volumes.master / 100) * (settings.volumes.aiAssistant / 100),
    });
  };

  const copyMessage = async (message: ChatMessage, index: number) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedIndex(index);
      window.setTimeout(() => setCopiedIndex(null), 1200);
    } catch {
      /* ignore */
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !settings.enterToNewLine) {
      event.preventDefault();
      void handleSend();
    }
    if (event.key === 'Enter' && event.shiftKey && settings.enterToNewLine) {
      event.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="flex h-full min-h-0">
      <aside
        className={`${showHistoryPanel ? 'flex' : 'hidden'} md:flex w-64 lg:w-72 flex-col border-r border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950 shrink-0`}
      >
        <div className="p-3 border-b border-gray-200 dark:border-slate-800 space-y-2">
          <button
            onClick={startNewChat}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary-600 text-white py-2.5 text-sm font-bold hover:bg-primary-700"
          >
            <PlusIcon className="w-4 h-4" /> New chat
          </button>
          <div className="relative">
            <SearchIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 pl-8 pr-2 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setOnlyPinned((value) => !value)}
              aria-pressed={onlyPinned}
              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${
                onlyPinned
                  ? 'border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                  : 'border-gray-200 dark:border-slate-700 text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-slate-800'
              }`}
            >
              <PinIcon className="w-3.5 h-3.5" /> Pinned
            </button>
            <button
              onClick={exportChats}
              disabled={histories.length === 0}
              title="Export conversations"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 px-2 py-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <DownloadIcon className="w-3.5 h-3.5" /> Export
            </button>
            <button
              onClick={() => setConfirmClear(true)}
              disabled={histories.length === 0}
              title="Clear all conversations"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-red-200 dark:border-red-900 px-2 py-1.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40"
            >
              <TrashIcon className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {histories.length === 0 && <p className="p-3 text-xs text-gray-500 dark:text-gray-400">No saved chats yet.</p>}
          {histories.length > 0 && filteredHistories.length === 0 && (
            <p className="p-3 text-xs text-gray-500 dark:text-gray-400">No conversations found.</p>
          )}
          {filteredHistories.map((h) => {
            const isActive = activeKey === h.key;
            return (
              <div
                key={h.key}
                className={`group flex items-center gap-1 rounded-lg px-1.5 py-2 text-sm ${
                  isActive ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'hover:bg-gray-100 dark:hover:bg-slate-800'
                }`}
              >
                <button
                  onClick={() => openHistory(h.key)}
                  aria-current={isActive ? 'page' : undefined}
                  className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <p className="flex items-center gap-1 truncate font-medium">
                    {h.isPinned && <PinIcon className="w-3 h-3 shrink-0 text-amber-500" />}
                    <span className="truncate">{h.title}</span>
                  </p>
                  <p className="text-xs text-gray-400">
                    {new Date(h.timestamp).toLocaleDateString()} · {h.messages.length} msgs
                  </p>
                </button>
                <button
                  onClick={() => exportHistory(h)}
                  className="p-1.5 rounded-md text-gray-400 hover:text-primary-500 hover:bg-white/70 dark:hover:bg-slate-800"
                  aria-label={`Export ${h.title}`}
                  title="Export conversation"
                >
                  <DownloadIcon className="w-4 h-4" />
                </button>
                <button
                  onClick={() => togglePin(h.key)}
                  className={`p-1.5 rounded-md hover:bg-white/70 dark:hover:bg-slate-800 ${
                    h.isPinned ? 'text-amber-500' : 'text-gray-400 hover:text-amber-500'
                  }`}
                  aria-label={h.isPinned ? `Unpin ${h.title}` : `Pin ${h.title}`}
                  aria-pressed={Boolean(h.isPinned)}
                  title={h.isPinned ? 'Unpin conversation' : 'Pin conversation'}
                >
                  <PinIcon className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setDeleteKey(h.key)}
                  className="p-1.5 rounded-md text-gray-400 hover:text-red-500 hover:bg-white/70 dark:hover:bg-slate-800"
                  aria-label={`Delete ${h.title}`}
                  title="Delete conversation"
                >
                  <TrashIcon className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-gray-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60">
          <button className="md:hidden p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800" onClick={() => setShowHistoryPanel((v) => !v)} aria-label="Chat history">
            <ClockIconSmall />
          </button>
          {/* One model for every task. Change it in Settings, AI & Models. */}
          <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-bold text-gray-500 dark:text-gray-400">
            {getModelLabel(getModelForRole('global', 'text'))}
          </span>
          {activeKey === LIVE_CHAT_KEY && (
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              Live AI transcript
            </span>
          )}
          <button
            onClick={() => setIsTemporary((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${isTemporary ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-gray-400'}`}
          >
            {isTemporary ? 'Temporary chat on' : 'Temporary chat off'}
          </button>
          <button
            onClick={() => {
              const next = !argueMode;
              setArgueMode(next);
              writeArgueMode(next);
            }}
            title="Read your documents, pictures and witness statements, then argue your side from the evidence"
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${argueMode ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300' : 'bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-gray-400'}`}
          >
            {argueMode ? 'Argue like a lawyer: on' : 'Argue like a lawyer'}
          </button>
          {!hasGeminiKey && (
            <button onClick={onGoToSettings} className="ml-auto rounded-full bg-primary-50 dark:bg-primary-900/30 px-3 py-1 text-xs font-bold text-primary-700 dark:text-primary-300">
              Add API key
            </button>
          )}
          <button
            onClick={onStartLive}
            className={`${hasGeminiKey ? 'ml-auto' : ''} inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50`}
            title="Talk to the same assistant by voice"
          >
            <MicIcon className="w-3.5 h-3.5" /> Live
          </button>
        </div>

        {error && (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
            <span className="flex-1">{error}</span>
            {!hasGeminiKey && (
              <button onClick={onGoToSettings} className="font-bold underline">Open Settings</button>
            )}
            <button onClick={() => setError(null)} aria-label="Dismiss">
              <XIcon className="w-4 h-4" />
            </button>
          </div>
        )}

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {messages.length === 0 && (
            <div className="h-full grid place-items-center text-center">
              <div>
                <p className="font-display text-2xl font-black text-gray-800 dark:text-white">How can I help you today?</p>
                <p className="mt-2 text-sm text-gray-500 dark:text-gray-400 max-w-md">
                  Ask about a law, draft a clause, or request a summary. The assistant can search the web for you.
                </p>
              </div>
            </div>
          )}
          {messages.map((message, index) => (
            <div key={`${message.timestamp}-${message.role}-${index}`} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap break-words ${
                  message.role === 'user'
                    ? 'bg-primary-600 text-white rounded-br-md'
                    : 'bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 text-gray-800 dark:text-gray-100 rounded-bl-md'
                }`}
              >
                {message.attachment && (
                  <img src={message.attachment.previewUrl} alt={message.attachment.name} className="mb-2 rounded-lg max-h-56" />
                )}
                {message.content ? (
                  message.role === 'model' ? (
                    <LinkifiedText text={message.content} />
                  ) : (
                    message.content
                  )
                ) : isGenerating && index === messages.length - 1 ? (
                  status || '…'
                ) : (
                  ''
                )}
                {message.role === 'model' && message.content && (
                  <div className="mt-2 flex items-center gap-3 text-xs text-gray-400">
                    <button onClick={() => copyMessage(message, index)} className="inline-flex items-center gap-1 hover:text-primary-500">
                      {copiedIndex === index ? <CheckIcon className="w-3.5 h-3.5" /> : <CopyIcon className="w-3.5 h-3.5" />}
                      {copiedIndex === index ? 'Copied' : 'Copy'}
                    </button>
                    <button onClick={() => speakMessage(message)} className="inline-flex items-center gap-1 hover:text-primary-500">
                      <SpeakerOnIcon className="w-3.5 h-3.5" /> {isSpeaking ? 'Stop' : 'Listen'}
                    </button>
                    {sourceChecks[index] && (
                      <button
                        onClick={() => setSourceOpenIndex((open) => (open === index ? null : index))}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                          sourceChecks[index]!.needsSourceCount > 0
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                            : 'bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-gray-400'
                        }`}
                        title="Check quotes and citations for a source"
                      >
                        Check sources
                        {sourceChecks[index]!.items.length > 0
                          ? ` (${sourceChecks[index]!.needsSourceCount || sourceChecks[index]!.items.length})`
                          : ''}
                      </button>
                    )}
                  </div>
                )}
                {message.role === 'model' && message.content && sourceOpenIndex === index && sourceChecks[index] && (
                  <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                    <p className="font-bold">{sourceChecks[index]!.summary}</p>
                    {sourceChecks[index]!.items.length > 0 && (
                      <ul className="mt-2 space-y-2">
                        {sourceChecks[index]!.items.map((item, itemIndex) => (
                          <li key={`${item.kind}-${itemIndex}`}>
                            <span className="font-semibold">
                              {item.kind === 'quote' ? 'Quotation' : 'Citation'}: "{item.text}"
                            </span>
                            <span className="block">{item.reason}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-2">{OFFICIAL_SOURCE_HINT}</p>
                    <p className="mt-1 opacity-80">{sourceChecks[index]!.disclaimer}</p>
                  </div>
                )}
              </div>
            </div>
          ))}
          {/* A temporary bubble: what the assistant is doing now. */}
          {isGenerating && status && messages[messages.length - 1]?.content ? (
            <div className="flex justify-start" aria-live="polite">
              <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-medium text-gray-500 dark:border-slate-800 dark:bg-slate-900 dark:text-gray-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-primary-500" />
                {status}
              </div>
            </div>
          ) : null}
        </div>

        <div className="border-t border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3">
          {attachment && (
            <div className="mb-2 inline-flex items-center gap-2 rounded-lg bg-gray-100 dark:bg-slate-800 px-2 py-1 text-xs">
              <img src={attachment.previewUrl} alt="" className="h-8 w-8 rounded object-cover" />
              <span className="truncate max-w-[160px]">{attachment.name}</span>
              <button onClick={() => setAttachment(undefined)} aria-label="Remove attachment">
                <XIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <button
              onClick={() => fileRef.current?.click()}
              className="p-2.5 rounded-xl text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800"
              aria-label="Attach image"
            >
              <PaperclipIcon className="w-5 h-5" />
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleAttachment(e.target.files?.[0])} />
            {hasRecognitionSupport && (
              <button
                onClick={isListening ? stopListening : startListening}
                className={`p-2.5 rounded-xl ${isListening ? 'bg-red-500 text-white' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800'}`}
                aria-label={isListening ? 'Stop dictation' : 'Start dictation'}
              >
                {isListening ? <MicOffIcon className="w-5 h-5" /> : <MicIcon className="w-5 h-5" />}
              </button>
            )}
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={isListening ? 'Listening…' : 'Message the assistant…'}
              className="flex-1 resize-none max-h-40 rounded-xl border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <button
              onClick={() => void handleSend()}
              disabled={isGenerating || (!input.trim() && !attachment)}
              className="p-2.5 rounded-xl bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-40"
              aria-label="Send message"
            >
              <SendIcon className="w-5 h-5" />
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-400">
            {argueMode
              ? 'Argue mode: tell the assistant your side. It reads your documents, pictures and witness statements, then argues that side. Not legal advice.'
              : isTemporary
                ? 'Temporary chat: this conversation is not saved.'
                : 'Enter to send, Shift+Enter for a new line.'}
          </p>
        </div>
      </div>

      <ConfirmationModal
        isOpen={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={clearAllChats}
        title="Clear all chats?"
        confirmText="Clear all"
        confirmButtonClass="!bg-red-600 hover:!bg-red-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">This deletes every saved conversation from the database. This cannot be undone.</p>
      </ConfirmationModal>

      <ConfirmationModal
        isOpen={deleteKey !== null}
        onClose={() => setDeleteKey(null)}
        onConfirm={() => deleteKey && deleteHistory(deleteKey)}
        title="Delete conversation?"
        confirmText="Delete"
        confirmButtonClass="!bg-red-600 hover:!bg-red-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">This conversation will be removed from the database.</p>
      </ConfirmationModal>
    </div>
  );
};

const ClockIconSmall: React.FC = () => (
  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </svg>
);
