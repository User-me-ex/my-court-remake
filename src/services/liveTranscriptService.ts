import type { ChatMessage, HistoryItem } from '../types';
import { storageService } from './localStorageService';
import { appendTranscriptText } from './liveTranscriptText';

/** Chat history key used by the floating live AI. */
export const LIVE_CHAT_KEY = 'chat_live';

/** Fires whenever the live transcript changes (detail: ChatMessage[]). */
export const LIVE_TRANSCRIPT_EVENT = 'mycourt-live-transcript';

/** Fires when a live session starts or stops (detail: boolean). */
export const LIVE_STATE_EVENT = 'mycourt-live-state';

let sessionActive = false;

const readMessages = (): ChatMessage[] => storageService.getHistory(LIVE_CHAT_KEY)?.messages || [];

const writeMessages = (messages: ChatMessage[]): void => {
  const item: HistoryItem = {
    key: LIVE_CHAT_KEY,
    title: 'Live AI (voice)',
    timestamp: Date.now(),
    messages,
  };
  storageService.saveHistory(LIVE_CHAT_KEY, item);
  window.dispatchEvent(new CustomEvent<ChatMessage[]>(LIVE_TRANSCRIPT_EVENT, { detail: messages }));
};

export const liveTranscriptService = {
  getMessages: readMessages,

  /** Add one finished turn to the live chat history. */
  append(message: ChatMessage): ChatMessage[] {
    const messages = readMessages();
    const last = messages[messages.length - 1];
    if (message.role === 'model' && last?.role === 'model') {
      const content = appendTranscriptText(last.content, message.content);
      if (content === last.content) return messages;
      const next = [...messages.slice(0, -1), { ...last, content }];
      writeMessages(next);
      return next;
    }
    const next = [...messages, message];
    writeMessages(next);
    return next;
  },

  clear(): void {
    storageService.removeHistory(LIVE_CHAT_KEY);
    window.dispatchEvent(new CustomEvent<ChatMessage[]>(LIVE_TRANSCRIPT_EVENT, { detail: [] }));
  },

  setActive(value: boolean): void {
    sessionActive = value;
    window.dispatchEvent(new CustomEvent<boolean>(LIVE_STATE_EVENT, { detail: value }));
  },

  isActive(): boolean {
    return sessionActive;
  },
};
