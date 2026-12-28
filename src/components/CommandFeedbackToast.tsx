import React from 'react';
import { XIcon } from './Icons';

interface CommandFeedbackToastProps {
  message: string | null;
  onClose: () => void;
}

export const CommandFeedbackToast: React.FC<CommandFeedbackToastProps> = ({ message, onClose }) => {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-3 px-4 py-2.5 rounded-full bg-slate-800 text-white text-sm shadow-xl animate-fade-in-up">
      <span>{message}</span>
      <button onClick={onClose} className="text-gray-400 hover:text-white">
        <XIcon className="w-4 h-4" />
      </button>
    </div>
  );
};
