import React, { useEffect, useRef, useState } from 'react';
import type { AppSettings, AppView, Language } from '../types';
import { useGeminiLiveVoice } from '../hooks/useGeminiLiveVoice';
import { liveTranscriptService } from '../services/liveTranscriptService';
import { onArgueModeChange, readArgueMode, writeArgueMode } from '../services/argueMode';
import { clearAssistantHandlers, setAssistantHandlers } from '../services/assistantCore';
import { ChatIcon, MicIcon, MicOffIcon, SparklesIcon, StopIcon, XIcon } from './Icons';
import { LinkifiedText } from './LinkifiedText';

interface FloatingLiveAiProps {
  isOpen: boolean;
  settings: AppSettings;
  onSaveSettings: (settings: AppSettings) => void;
  language: Language;
  currentView?: AppView;
  autoStart?: boolean;
  onToolResult?: () => void;
  onClose: () => void;
  onOpenTranscript: () => void;
}

export const FloatingLiveAi: React.FC<FloatingLiveAiProps> = ({
  isOpen,
  settings,
  language,
  currentView,
  autoStart,
  onToolResult,
  onClose,
  onOpenTranscript,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoStarted = useRef(false);
  const voiceName = settings.characterVoices?.aiAssistant?.ttsVoiceName || 'Aoede';
  const [argueMode, setArgueMode] = useState(readArgueMode);
  const live = useGeminiLiveVoice({ language, voiceName, currentView, onToolResult, lawyerMode: argueMode });
  const [textInput, setTextInput] = useState('');
  const startLive = live.start;
  const stopLive = live.stop;
  const toggleLiveMute = live.toggleMute;
  const isLiveMuted = live.isMuted;

  /* Assistant tools can start, stop and mute the live session. */
  useEffect(() => {
    setAssistantHandlers({
      liveStart: () => {
        void startLive();
      },
      liveStop: () => stopLive(),
      liveSetMuted: (muted) => {
        if (isLiveMuted !== muted) toggleLiveMute();
      },
    });
    return () => clearAssistantHandlers(['liveStart', 'liveStop', 'liveSetMuted']);
  }, [startLive, stopLive, toggleLiveMute, isLiveMuted]);

  /* Opening live from Chat starts the same session right away. */
  useEffect(() => {
    if (!isOpen) {
      autoStarted.current = false;
      return;
    }
    if (!autoStart || autoStarted.current) return;
    autoStarted.current = true;
    void startLive();
  }, [isOpen, autoStart, startLive]);

  /* The same switch is used in Chat. Keep it in step. */
  useEffect(() => onArgueModeChange(setArgueMode), []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [live.userText, live.modelText, live.messages.length]);

  if (!isOpen) return null;

  const isBusy = live.status === 'connecting';
  const isLive = live.status === 'live';
  const statusLabel = live.error
    ? live.error
    : isBusy
      ? 'Connecting…'
      : isLive
        ? live.isSpeaking
          ? 'Speaking…'
          : live.isMuted
            ? 'Microphone muted'
            : 'Listening…'
        : 'Stopped';

  return (
    <div className="fixed bottom-4 right-4 z-[150] w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-gray-200 dark:border-slate-700 animate-modal-pop">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-200 dark:border-slate-800">
        <span
          className={`grid h-8 w-8 place-items-center rounded-full ${
            isLive ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300'
          }`}
        >
          <SparklesIcon className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold leading-tight">Live AI</p>
          <p className={`text-xs truncate ${live.error ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}>
            {live.activeModel ? `${live.activeModel} · ` : ''}
            {statusLabel}
          </p>
        </div>
        <button
          onClick={() => {
            live.stop();
            onClose();
          }}
          className="ml-auto p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800"
          aria-label="Close live AI"
        >
          <XIcon className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 py-2 border-b border-gray-200 dark:border-slate-800">
        <p className="text-xs text-gray-400">
          Live AI uses the default live model. Change it in Settings, AI &amp; Models.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              const next = !argueMode;
              setArgueMode(next);
              writeArgueMode(next);
            }}
            disabled={isLive || isBusy}
            title="Read your documents, pictures and witness statements, then argue your side from the evidence"
            className={`rounded-full px-2.5 py-1 text-xs font-bold disabled:opacity-60 ${
              argueMode
                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
                : 'bg-gray-100 text-gray-500 dark:bg-slate-800 dark:text-gray-400'
            }`}
          >
            {argueMode ? 'Argue like a lawyer: on' : 'Argue like a lawyer'}
          </button>
          <span className="text-xs text-gray-400">
            {isLive || isBusy
              ? 'Stop Live AI to change this.'
              : argueMode
                ? 'Your side from your documents and witnesses. Not legal advice.'
                : 'Not legal advice.'}
          </span>
        </div>
      </div>

      <div ref={scrollRef} className="max-h-64 overflow-y-auto px-4 py-3 space-y-2">
        {live.messages.length === 0 && !live.userText && !live.modelText && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {isLive
              ? 'Speak now. Ask a question, or ask me to open a screen, read a note or find a chat.'
              : 'Start one voice assistant for the whole app. It can answer, open screens, and work with your notes, documents and chats.'}
          </p>
        )}
        {live.messages.map((message, index) => (
          <div
            key={`${message.timestamp}-${index}`}
            className={`rounded-xl px-3 py-2 text-sm ${
              message.role === 'user'
                ? 'bg-primary-50 text-primary-900 dark:bg-primary-900/30 dark:text-primary-100 ml-6'
                : 'bg-gray-100 text-gray-800 dark:bg-slate-800 dark:text-gray-100 mr-6'
            }`}
          >
            {message.role === 'model' ? <LinkifiedText text={message.content} /> : message.content}
          </div>
        ))}
        {live.userText && (
          <div className="rounded-xl px-3 py-2 text-sm bg-primary-50/60 text-primary-800 dark:bg-primary-900/20 dark:text-primary-200 ml-6 italic">
            {live.userText}
          </div>
        )}
        {live.modelText && (
          <div className="rounded-xl px-3 py-2 text-sm bg-gray-100/70 text-gray-700 dark:bg-slate-800/70 dark:text-gray-200 mr-6 italic">
            <LinkifiedText text={live.modelText} />
          </div>
        )}
      </div>

      {isLive && (
        <form
          className="flex items-center gap-2 px-4 py-2 border-t border-gray-200 dark:border-slate-800"
          onSubmit={(event) => {
            event.preventDefault();
            if (live.sendText(textInput)) setTextInput('');
          }}
        >
          <input
            value={textInput}
            onChange={(event) => setTextInput(event.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-primary-500"
            placeholder="Type a message..."
            aria-label="Message Live AI"
          />
          <button
            type="submit"
            disabled={!textInput.trim()}
            className="rounded-xl bg-primary-600 px-3 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
          >
            Send
          </button>
        </form>
      )}

      <div className="flex items-center gap-2 px-4 py-3 border-t border-gray-200 dark:border-slate-800">
        {!isLive && (
          <button
            onClick={() => void live.start()}
            disabled={isBusy}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-primary-600 px-3 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
          >
            <MicIcon className="w-4 h-4" />
            {isBusy ? 'Connecting…' : 'Start talking'}
          </button>
        )}
        {isLive && (
          <>
            <button
              onClick={live.toggleMute}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold ${
                live.isMuted
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
                  : 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-gray-200'
              }`}
            >
              {live.isMuted ? <MicOffIcon className="w-4 h-4" /> : <MicIcon className="w-4 h-4" />}
              {live.isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button
              onClick={live.stop}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2 text-sm font-bold text-white hover:bg-red-700"
            >
              <StopIcon className="w-4 h-4" />
              End
            </button>
          </>
        )}
        <button
          onClick={() => {
            onOpenTranscript();
            onClose();
          }}
          className="p-2 rounded-xl text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800"
          aria-label="Open live transcript in chat"
          title="Open transcript in chat"
        >
          <ChatIcon className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            liveTranscriptService.clear();
            onClose();
          }}
          className="p-2 rounded-xl text-gray-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-slate-800"
          aria-label="Clear live transcript"
          title="Clear transcript"
        >
          <XIcon className="w-4 h-4" />
        </button>
      </div>
      <p className="px-4 pb-3 text-xs text-gray-400">
        Transcript is saved as <span className="font-semibold">Live AI (voice)</span> in Chat.
      </p>
    </div>
  );
};
