import React, { useEffect, useRef, useState } from 'react';
import { UPLOAD_ACCEPT } from '../../services/documentIngest';
import { DownIcon, EditIcon, PlusIcon, UploadIcon } from '../Icons';

interface EditorNewMenuProps {
  onNewPage: () => void;
  onUploadFiles: (files: File[]) => void | Promise<void>;
  uploading?: boolean;
  compact?: boolean;
}

export const EditorNewMenu: React.FC<EditorNewMenuProps> = ({ onNewPage, onUploadFiles, uploading = false, compact = false }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    await onUploadFiles(files);
  };

  return (
    <div ref={rootRef} className={`relative ${compact ? '' : 'w-full'}`}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={uploading}
        aria-haspopup="menu"
        aria-expanded={open}
        className={
          compact
            ? 'inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-gray-200 dark:hover:bg-slate-800'
            : 'inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-60'
        }
      >
        {uploading ? <UploadIcon className="w-4 h-4" /> : <PlusIcon className="w-4 h-4" />}
        {uploading ? 'Uploading…' : compact ? 'New' : 'New document'}
        <DownIcon className="w-3 h-3" />
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        onChange={(event) => void handleFiles(event)}
        className="hidden"
      />
      {open && (
        <div
          role="menu"
          className={`absolute top-full z-[90] mt-1.5 w-64 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900 ${compact ? 'right-0' : 'left-0'}`}
        >
          <p className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-400">Create in Editor</p>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onNewPage();
            }}
            className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-primary-50 dark:hover:bg-slate-800"
          >
            <EditIcon className="mt-0.5 w-4 h-4 shrink-0 text-primary-600" />
            <span>
              <span className="block text-xs font-semibold text-gray-800 dark:text-gray-100">New page document</span>
              <span className="block text-[11px] text-gray-400">Blank page canvas with shapes, text and images</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={uploading}
            onClick={() => {
              setOpen(false);
              fileInputRef.current?.click();
            }}
            className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-primary-50 disabled:opacity-50 dark:hover:bg-slate-800"
          >
            <UploadIcon className="mt-0.5 w-4 h-4 shrink-0 text-primary-600" />
            <span>
              <span className="block text-xs font-semibold text-gray-800 dark:text-gray-100">{uploading ? 'Uploading…' : 'Upload document(s)'}</span>
              <span className="block text-[11px] text-gray-400">PDF, image, text, Word, spreadsheet or presentation</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
