import React from 'react';
import { CustomSelect } from './CustomSelect';
import { LANGUAGES } from '../constants';
import type { Language } from '../types';

interface LanguageSelectorProps {
  selectedLanguage: Language;
  onSelectLanguage: (language: Language) => void;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({ selectedLanguage, onSelectLanguage }) => (
  <CustomSelect
    selectedValue={selectedLanguage.code}
    onSelect={(code) => {
      const lang = LANGUAGES.find((l) => l.code === code);
      if (lang) onSelectLanguage(lang);
    }}
    options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
    className="w-32"
  />
);
