import React, { useMemo, useState } from 'react';
import type { EditorFileItem } from '../../services/documentLibrary';
import { EditIcon, FileIcon, SearchIcon, UploadIcon, XIcon } from '../Icons';
import { EditorNewMenu } from './EditorNewMenu';

interface EditorFileListProps {
  items: EditorFileItem[];
  activeKey: string | null;
  onSelect: (item: EditorFileItem) => void;
  onNewPage: () => void;
  onUploadFiles: (files: File[]) => void | Promise<void>;
  uploading: boolean;
  uploadNotice: string;
  uploadError: string;
  onDismissUploadMessage: () => void;
}

const GROUPS = [
  { kind: 'page', label: 'Page documents', Icon: EditIcon },
  { kind: 'uploaded', label: 'Uploaded documents', Icon: UploadIcon },
  { kind: 'evidence', label: 'Attachments', Icon: FileIcon },
] as const;

export const EditorFileList: React.FC<EditorFileListProps> = ({
  items,
  activeKey,
  onSelect,
  onNewPage,
  onUploadFiles,
  uploading,
  uploadNotice,
  uploadError,
  onDismissUploadMessage,
}) => {
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () => (term ? items.filter((item) => `${item.title} ${item.subtitle}`.toLowerCase().includes(term)) : items),
    [items, term]
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-slate-950">
      <div className="space-y-2.5 border-b border-gray-200 p-3 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-gray-700 dark:text-gray-200">Editor files</span>
        </div>
        <EditorNewMenu onNewPage={onNewPage} onUploadFiles={onUploadFiles} uploading={uploading} />
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search all files"
            aria-label="Search all files"
            className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-8 pr-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {(uploadNotice || uploadError) && (
        <div className="space-y-2 border-b border-gray-200 p-3 dark:border-slate-800">
          {uploadNotice && (
            <div className="flex items-start gap-2 rounded-lg bg-green-50 px-2.5 py-2 text-[11px] font-medium text-green-700 dark:bg-green-950/40 dark:text-green-400">
              <span className="min-w-0 flex-1">{uploadNotice}</span>
              <button type="button" onClick={onDismissUploadMessage} aria-label="Dismiss upload notice">
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {uploadError && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 px-2.5 py-2 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-400">
              <span className="min-w-0 flex-1 break-words">{uploadError}</span>
              <button type="button" onClick={onDismissUploadMessage} aria-label="Dismiss upload error">
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="p-3 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            No files yet. Create a page document or upload a file with the New document button above.
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-3 text-xs leading-relaxed text-gray-500 dark:text-gray-400">No files match “{search.trim()}”.</div>
        ) : (
          <div className="space-y-3">
            {GROUPS.map(({ kind, label, Icon }) => {
              const groupItems = filtered.filter((item) => item.kind === kind);
              if (groupItems.length === 0) return null;
              return (
                <section key={kind}>
                  <div className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                    <span className="ml-auto font-semibold">{groupItems.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {groupItems.map((item) => {
                      const active = item.key === activeKey;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => onSelect(item)}
                          aria-current={active ? 'true' : undefined}
                          className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                              : 'hover:bg-gray-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className={`mt-0.5 ${active ? 'text-primary-600 dark:text-primary-400' : 'text-gray-400'}`}>
                            <Icon className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">{item.title}</span>
                            <span className="mt-0.5 block truncate text-[11px] text-gray-400">{item.subtitle}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
