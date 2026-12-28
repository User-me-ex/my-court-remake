import React, { useState, useEffect, useCallback, createContext, useContext, useMemo } from 'react';
import type { ReactNode, ReactElement, FC } from 'react';
import type { Language } from './types';
import { DEFAULT_LANGUAGE, LANGUAGES } from './constants';
import { storageService } from './services/localStorageService';

type Translations = { [key: string]: string | Translations };

interface I18nContextType {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, replacements?: { [key: string]: string }) => string;
}

const I18nContext = createContext<I18nContextType | undefined>(undefined);

const getNestedValue = (obj: Translations, key: string): string | undefined => {
  let current: string | Translations | undefined = obj;
  for (const part of key.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = current[part];
  }
  return typeof current === 'string' ? current : undefined;
};

const getInitialLanguage = (): Language => {
  const saved = storageService.get<Language>('language');
  if (saved && typeof saved.code === 'string') {
    const supportedLang = LANGUAGES.find((lang) => lang.code === saved.code);
    if (supportedLang) return supportedLang;
  }
  return DEFAULT_LANGUAGE;
};

export const I18nProvider: FC<{ children: ReactNode }> = ({ children }): ReactElement => {
  const [language, setLanguageState] = useState<Language>(getInitialLanguage());
  const [translations, setTranslations] = useState<Translations>({});
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    document.documentElement.lang = language.code;
    let cancelled = false;
    const fetchTranslations = async (langCode: string) => {
      try {
        let response = await fetch(`/locales/${langCode}.json`);
        if (!response.ok) response = await fetch(`/locales/en.json`);
        const data = await response.json();
        if (!cancelled) setTranslations(data);
      } catch {
        if (!cancelled) setTranslations({});
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchTranslations(language.code);
    return () => {
      cancelled = true;
    };
  }, [language]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    storageService.set('language', lang);
  }, []);

  const t = useCallback(
    (key: string, replacements?: { [key: string]: string }): string => {
      const translation = getNestedValue(translations, key);
      if (translation === undefined) return key;
      let str = translation;
      if (replacements) {
        Object.keys(replacements).forEach((rKey) => {
          str = str.replace(`{{${rKey}}}`, replacements[rKey]);
        });
      }
      return str;
    },
    [translations]
  );

  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);

  if (isLoading && Object.keys(translations).length === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', fontFamily: 'sans-serif' }}>
        Loading Application...
      </div>
    );
  }

  return React.createElement(I18nContext.Provider, { value }, children);
};

export const useI18n = (): I18nContextType => {
  const context = useContext(I18nContext);
  if (context === undefined) throw new Error('useI18n must be used within an I18nProvider');
  return context;
};
