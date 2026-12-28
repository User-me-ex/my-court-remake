import React from 'react';
import { XIcon } from './Icons';

interface UpdateNotificationProps {
  update: { version: string; title?: string; notes?: string };
  onClose: () => void;
}

export const UpdateNotification: React.FC<UpdateNotificationProps> = ({ update, onClose }) => (
  <div className="fixed bottom-6 right-6 z-[200] w-full max-w-sm p-5 rounded-2xl bg-white dark:bg-slate-800 shadow-2xl border border-gray-200 dark:border-slate-700 animate-modal-pop">
    <div className="flex items-start justify-between">
      <div>
        <h3 className="font-bold text-gray-900 dark:text-white">New update available ({update.version})</h3>
        {update.title && <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">{update.title}</p>}
        {update.notes && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{update.notes}</p>}
      </div>
      <button onClick={onClose} className="p-1 rounded-full text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-700">
        <XIcon className="w-5 h-5" />
      </button>
    </div>
  </div>
);
