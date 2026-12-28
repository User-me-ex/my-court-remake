import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryItem, UserProfile } from '../types';
import { storageService } from '../services/localStorageService';
import { LIVE_CHAT_KEY, liveTranscriptService } from '../services/liveTranscriptService';
import { resizeImage } from '../services/fileService';
import { ConfirmationModal } from './ConfirmationModal';
import { CameraIcon, CheckIcon, TrashIcon, UserIcon } from './Icons';

interface ProfileProps {
  user: UserProfile | null;
  onSave: (user: UserProfile) => void;
}

const START_TIME = Date.now();

export const Profile: React.FC<ProfileProps> = ({ user, onSave }) => {
  const [name, setName] = useState(user?.name || '');
  const [specialization, setSpecialization] = useState(user?.specialization || 'Professional');
  const [avatar, setAvatar] = useState(user?.profilePictureUrl || '');
  const [saved, setSaved] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /* Show profile changes made by the assistant and refresh the counters. */
  useEffect(() => {
    setName(user?.name || '');
    setSpecialization(user?.specialization || 'Professional');
    setAvatar(user?.profilePictureUrl || '');
  }, [user]);
  useEffect(() => {
    const onData = () => setRefreshTick((value) => value + 1);
    window.addEventListener('mycourt-data-changed', onData);
    return () => window.removeEventListener('mycourt-data-changed', onData);
  }, []);

  const stats = useMemo(() => {
    const histories = storageService.getAllHistories();
    const chats = histories.filter((h) => h.key.startsWith('chat_'));
    const messages = chats.reduce((sum, c) => sum + c.messages.length, 0);
    const notes = storageService.getNotes();
    return {
      conversations: chats.length,
      messages,
      notes: notes.length,
      recent: histories.slice(0, 6),
    };
  }, [saved, refreshTick]);

  const deleteTarget: HistoryItem | undefined = stats.recent.find((item) => item.key === deleteKey);

  const removeActivity = () => {
    if (!deleteKey) return;
    if (deleteKey === LIVE_CHAT_KEY) liveTranscriptService.clear();
    else storageService.removeHistory(deleteKey);
    setDeleteKey(null);
    window.dispatchEvent(new Event('mycourt-data-changed'));
    setRefreshTick((value) => value + 1);
  };

  const handleAvatar = async (file: File | undefined) => {
    if (!file) return;
    try {
      const resized = await resizeImage(file, 256);
      setAvatar(resized.dataUrl);
    } catch {
      /* ignore */
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const profile: UserProfile = {
      ...(user || {}),
      name: name.trim(),
      specialization: specialization.trim() || 'Professional',
      profilePictureUrl: avatar,
    };
    storageService.saveUserProfile(profile);
    onSave(profile);
    setSaved((v) => !v);
    window.setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="p-4 lg:p-8 max-w-5xl mx-auto grid gap-6 lg:grid-cols-[320px_1fr]">
      <form onSubmit={handleSave} className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-6 space-y-5 h-fit">
        <div className="flex flex-col items-center gap-3">
          <div className="relative">
            <div className="w-28 h-28 rounded-full overflow-hidden bg-primary-100 dark:bg-primary-900/40 grid place-items-center">
              {avatar ? <img src={avatar} alt="Profile" className="w-full h-full object-cover" /> : <UserIcon className="w-12 h-12 text-primary-600 dark:text-primary-300" />}
            </div>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="absolute bottom-0 right-0 p-2 rounded-full bg-primary-600 text-white shadow hover:bg-primary-700"
              aria-label="Change photo"
            >
              <CameraIcon className="w-4 h-4" />
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleAvatar(e.target.files?.[0])} />
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 text-center">Your data stays in the app's local SQLite database.</p>
        </div>

        <div>
          <label className="block text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1">Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            placeholder="Your name"
          />
        </div>
        <div>
          <label className="block text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-1">Specialization</label>
          <input
            value={specialization}
            onChange={(e) => setSpecialization(e.target.value)}
            className="w-full rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            placeholder="e.g. Product design"
          />
        </div>
        <button
          type="submit"
          disabled={!name.trim()}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary-600 text-white font-semibold hover:bg-primary-700 disabled:opacity-50"
        >
          {saved ? <CheckIcon className="w-4 h-4" /> : null}
          {saved ? 'Saved' : 'Save profile'}
        </button>
      </form>

      <div className="space-y-6">
        <section className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {[
            { label: 'Conversations', value: stats.conversations },
            { label: 'Messages', value: stats.messages },
            { label: 'Notes', value: stats.notes },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 p-4">
              <p className="text-2xl font-black">{s.value}</p>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{s.label}</p>
            </div>
          ))}
        </section>

        <section className="rounded-3xl bg-white dark:bg-slate-850 border border-gray-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200 dark:border-slate-800">
            <h3 className="font-display font-bold">Recent conversations</h3>
          </div>
          {stats.recent.length === 0 ? (
            <p className="p-5 text-sm text-gray-500 dark:text-gray-400">No conversations yet. Start one from the Assistant.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="text-left font-semibold px-5 py-2">Title</th>
                  <th className="text-left font-semibold px-5 py-2">Date</th>
                  <th className="text-left font-semibold px-5 py-2">Messages</th>
                  <th className="text-right font-semibold px-5 py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {stats.recent.map((item) => (
                  <tr key={item.key} className="border-t border-gray-100 dark:border-slate-800">
                    <td className="px-5 py-3 font-medium truncate max-w-[240px]">{item.title}</td>
                    <td className="px-5 py-3 text-gray-500 dark:text-gray-400 whitespace-nowrap">{new Date(item.timestamp).toLocaleDateString()}</td>
                    <td className="px-5 py-3">{item.messages.length}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => setDeleteKey(item.key)}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                        aria-label={`Delete ${item.title}`}
                        title="Delete this activity"
                      >
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <p className="text-xs text-gray-400">Session started {new Date(START_TIME).toLocaleString()}</p>
      </div>

      <ConfirmationModal
        isOpen={deleteKey !== null}
        onClose={() => setDeleteKey(null)}
        onConfirm={removeActivity}
        title="Delete activity?"
        confirmText="Delete"
        confirmButtonClass="bg-red-600 hover:bg-red-700"
      >
        <p className="text-sm text-gray-600 dark:text-gray-300">
          This deletes <span className="font-semibold">{deleteTarget?.title || 'this conversation'}</span> from your history and profile counts. This cannot be undone.
        </p>
      </ConfirmationModal>
    </div>
  );
};
