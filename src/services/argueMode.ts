/**
 * One shared switch for "Argue like a lawyer" in Chat and Live AI.
 * It lives in session storage, so the two screens see the same value in one tab.
 */
const ARGUE_MODE_KEY = 'mycourt:argue-mode';
const ARGUE_MODE_EVENT = 'mycourt:argue-mode-change';

export const readArgueMode = (): boolean => {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(ARGUE_MODE_KEY) === '1';
  } catch {
    return false;
  }
};

export const writeArgueMode = (on: boolean): void => {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(ARGUE_MODE_KEY, on ? '1' : '0');
  } catch {
    /* session storage can be blocked; the switch then works for this screen only */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<boolean>(ARGUE_MODE_EVENT, { detail: on }));
  }
};

/** Calls the listener when the other screen changes the switch. Returns the remove function. */
export const onArgueModeChange = (listener: (on: boolean) => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: Event) => listener(Boolean((event as CustomEvent<boolean>).detail));
  window.addEventListener(ARGUE_MODE_EVENT, handler);
  return () => window.removeEventListener(ARGUE_MODE_EVENT, handler);
};
