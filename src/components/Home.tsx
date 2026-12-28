import React, { useEffect, useMemo, useState } from 'react';
import type { AppView } from '../types';
import { storageService } from '../services/localStorageService';
import { ChatIcon, NotesIcon, GavelIcon, SparklesIcon } from './Icons';

interface HomeProps {
  userName?: string;
  setView: (view: AppView) => void;
}

const CARD_BASE =
  'group flex flex-col gap-3 p-5 rounded-2xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 hover:border-primary-400 dark:hover:border-primary-600 hover:shadow-lg transition-all text-left';

export const Home: React.FC<HomeProps> = ({ userName, setView }) => {
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    const onData = () => setRefreshTick((value) => value + 1);
    window.addEventListener('mycourt-data-changed', onData);
    return () => window.removeEventListener('mycourt-data-changed', onData);
  }, []);
  const summary = useMemo(() => {
    const histories = storageService.getAllHistories();
    const chats = histories.filter((h) => h.key.startsWith('chat_'));
    const pageDocs = storageService.getAllPageDocuments();
    const today = new Date().toDateString();
    const todayChats = chats.filter((c) => new Date(c.timestamp).toDateString() === today).length;
    return { chats: chats.length, docs: pageDocs.length, todayChats };
  }, [refreshTick]);

  const cards: { view: AppView; title: string; text: string; Icon: React.FC<{ className?: string }> }[] = [
    {
      view: 'chat',
      title: 'AI Assistant',
      text: 'Ask questions, look things up and get drafts. The AI can search the web.',
      Icon: ChatIcon,
    },
    {
      view: 'notes',
      title: 'Editor',
      text: 'Create and edit page documents with text, shapes and images.',
      Icon: NotesIcon,
    },
  ];

  return (
    <div className="p-4 lg:p-8 max-w-6xl mx-auto space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-primary-700 px-6 py-10 lg:px-10 lg:py-14 text-white">
        <div className="absolute inset-0 opacity-20 animate-shimmer" aria-hidden />
        <div className="relative">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider">
            <GavelIcon className="w-4 h-4" /> Local-first AI workspace
          </div>
          <h2 className="mt-4 font-display text-3xl lg:text-4xl font-black">
            {userName ? `Welcome, ${userName}` : 'Welcome to My Court'}
          </h2>
          <p className="mt-2 max-w-xl text-white/80">
            Ask the AI, take notes and edit documents. All data stays in the app's own SQLite
            database on this device.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              onClick={() => setView('chat')}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-primary-700 hover:bg-primary-50"
            >
              <SparklesIcon className="w-4 h-4" /> Open Assistant
            </button>
            <button
              onClick={() => setView('notes')}
              className="inline-flex items-center gap-2 rounded-xl border border-white/40 px-5 py-3 text-sm font-bold text-white hover:bg-white/10"
            >
              <NotesIcon className="w-4 h-4" /> Open editor
            </button>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { label: 'Conversations', value: summary.chats },
          { label: 'Page documents', value: summary.docs },
          { label: 'Chats today', value: summary.todayChats },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-4">
            <p className="text-2xl font-black text-gray-900 dark:text-white">{item.value}</p>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{item.label}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        {cards.map((card) => (
          <button key={card.view} onClick={() => setView(card.view)} className={CARD_BASE}>
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-50 dark:bg-primary-900/30 text-primary-600 dark:text-primary-300">
                <card.Icon className="w-5 h-5" />
              </span>
              <h3 className="font-display text-lg font-bold text-gray-900 dark:text-white">{card.title}</h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">{card.text}</p>
          </button>
        ))}
      </section>
    </div>
  );
};
