/**
 * Small UI intents that cross from the assistant tools (services) to screens
 * that may not be mounted yet. Screens consume the pending value when they
 * mount or when the matching window event fires.
 */

import type { EditorFileRef } from '../types';

export interface PendingSummary {
  text: string;
  day?: string;
}

export const EDITOR_OPEN_EVENT = 'mycourt:open-editor-file';
export const PAGE_OPEN_EVENT = 'mycourt:open-page-document';
export const PAGE_DOC_EXTERNAL_EVENT = 'mycourt:page-document-external-change';
export const EVIDENCE_OPEN_EVENT = 'mycourt:open-evidence';
export const NEW_CHAT_EVENT = 'mycourt:new-chat';
export const SUMMARY_READY_EVENT = 'mycourt:daily-summary-ready';
export const SETTINGS_TAB_EVENT = 'mycourt:settings-tab';

interface PendingIntents {
  editorFile: EditorFileRef | null;
  pageDocId: string | null;
  evidenceId: string | null;
  newChat: boolean;
  summary: PendingSummary | null;
  settingsTab: string | null;
}

const pendingStore = globalThis as typeof globalThis & { __mycourtPendingIntents?: PendingIntents };
if (!pendingStore.__mycourtPendingIntents) {
  pendingStore.__mycourtPendingIntents = {
    editorFile: null,
    pageDocId: null,
    evidenceId: null,
    newChat: false,
    summary: null,
    settingsTab: null,
  };
}
const pending = pendingStore.__mycourtPendingIntents;

const announce = (name: string, detail?: unknown): void => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(detail === undefined ? new Event(name) : new CustomEvent(name, { detail }));
};

export const requestOpenEditorFile = (file: EditorFileRef): void => {
  pending.editorFile = file;
  announce(EDITOR_OPEN_EVENT, file);
};

export const consumePendingEditorFile = (): EditorFileRef | null => {
  const file = pending.editorFile;
  pending.editorFile = null;
  return file;
};

export const clearPendingEditorFile = (): void => {
  pending.editorFile = null;
};

export const requestOpenPageDocument = (docId: string): void => {
  pending.pageDocId = docId;
  announce(PAGE_OPEN_EVENT, docId);
};

export const consumePendingPageDocument = (): string | null => {
  const id = pending.pageDocId;
  pending.pageDocId = null;
  return id;
};

export const notifyPageDocExternalChange = (docId: string): void => {
  announce(PAGE_DOC_EXTERNAL_EVENT, docId);
};

export const requestOpenEvidence = (evidenceId: string): void => {
  pending.evidenceId = evidenceId;
  announce(EVIDENCE_OPEN_EVENT, evidenceId);
};

export const consumePendingEvidence = (): string | null => {
  const id = pending.evidenceId;
  pending.evidenceId = null;
  return id;
};

export const requestNewChat = (): void => {
  pending.newChat = true;
  announce(NEW_CHAT_EVENT);
};

export const consumePendingNewChat = (): boolean => {
  const value = pending.newChat;
  pending.newChat = false;
  return value;
};

export const requestShowSummary = (text: string, day?: string): void => {
  const payload: PendingSummary = day ? { text, day } : { text };
  pending.summary = payload;
  announce(SUMMARY_READY_EVENT, payload);
};

export const consumePendingSummary = (): PendingSummary | null => {
  const summary = pending.summary;
  pending.summary = null;
  return summary;
};

export const requestSettingsTab = (tab: string): void => {
  pending.settingsTab = tab;
  announce(SETTINGS_TAB_EVENT, tab);
};

export const consumePendingSettingsTab = (): string | null => {
  const tab = pending.settingsTab;
  pending.settingsTab = null;
  return tab;
};
