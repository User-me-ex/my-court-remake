import React, { useState } from 'react';
import type { UserProfile } from '../types';
import { storageService } from '../services/localStorageService';

interface NameInputModalProps {
  onSave: (name: string) => void;
}

export const NameInputModal: React.FC<NameInputModalProps> = ({ onSave }) => {
  const [name, setName] = useState('');
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim()) {
      const profile: UserProfile = { name: name.trim(), specialization: 'Professional', dob: '1990-01-01', gender: 'Prefer not to say', profilePictureUrl: '' };
      storageService.saveUserProfile(profile);
      onSave(name.trim());
    }
  };
  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-md z-[100] flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-3xl shadow-2xl border border-gray-200 dark:border-slate-800 p-8">
        <h2 className="text-3xl font-bold text-gray-900 dark:text-white text-center">Welcome!</h2>
        <p className="text-gray-500 dark:text-gray-400 text-center mt-2">Please enter your name to get started.</p>
        <form onSubmit={handleSubmit} className="space-y-6 mt-6">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your Name"
            autoFocus
            className="w-full px-5 py-4 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-2xl focus:outline-none focus:ring-4 focus:ring-primary-500/20 focus:border-primary-500 text-lg font-medium text-gray-900 dark:text-white"
          />
          <button type="submit" disabled={!name.trim()} className="w-full py-4 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white font-bold text-lg rounded-2xl shadow-lg">
            Continue
          </button>
        </form>
      </div>
    </div>
  );
};
