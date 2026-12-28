import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n';
import { initDatabase } from './services/sqliteService';
import { initModels } from './services/modelsService';
import { storageService } from './services/localStorageService';
import { DatabaseLockedError } from './services/dbPasswordService';
import { DatabaseUnlockScreen } from './components/DatabaseUnlockScreen';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Could not find root element');

const root = ReactDOM.createRoot(rootElement);

const bootstrap = async () => {
  // Start SQLite before the first render, so every view can read data synchronously.
  await initDatabase();
  storageService.backfillDailyActivity();
  // Show the saved model list at once. A fresh list loads in the background.
  initModels();
  root.render(
    <React.StrictMode>
      <I18nProvider>
        <App />
      </I18nProvider>
    </React.StrictMode>
  );
};

/** The database has a password: ask for it, then start the app. */
const showUnlockScreen = () => {
  root.render(
    <React.StrictMode>
      <DatabaseUnlockScreen onUnlocked={() => void start()} />
    </React.StrictMode>
  );
};

const start = async () => {
  try {
    await bootstrap();
  } catch (error) {
    if (error instanceof DatabaseLockedError) {
      showUnlockScreen();
      return;
    }
    throw error;
  }
};

void start();

/* Register the service worker for offline use, in production builds only. */
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((registration) => {
          void registration.update().catch(() => undefined);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void registration.update().catch(() => undefined);
          });
        })
        .catch(() => {
          /* Offline support is optional; the app still runs. */
        });
    });
  } else {
    /* Remove workers and caches left by an older production build, so dev always loads fresh code. */
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        void registration.unregister();
      });
    });
    if ('caches' in window) {
      void caches.keys().then((keys) => {
        keys.forEach((key) => {
          void caches.delete(key);
        });
      });
    }
  }
}
