import React from 'react';
import { BackIcon } from '../Icons';

interface EditorFilePaneProps {
  title: string;
  subtitle?: string;
  onOpenFiles: () => void;
  headerActions?: React.ReactNode;
  status?: React.ReactNode;
  children: React.ReactNode;
}

export const EditorFilePane: React.FC<EditorFilePaneProps> = ({ title, subtitle, onOpenFiles, headerActions, status, children }) => (
  <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-slate-950">
    <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={onOpenFiles}
        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 xl:hidden dark:border-slate-700 dark:text-gray-200 dark:hover:bg-slate-800"
      >
        <BackIcon className="h-4 w-4" /> Files
      </button>
      <div className="min-w-0 flex-1 px-1">
        <h2 className="truncate text-sm font-bold">{title}</h2>
        {subtitle && <p className="truncate text-[11px] text-gray-400">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {status}
        {headerActions}
      </div>
    </header>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
  </div>
);
