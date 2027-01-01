import { Type, FunctionDeclaration } from '@google/genai';
import type { AppSettings, AppView, ChatMessage, HistoryItem, Language, MemoryCategory, Note, UserProfile } from '../types';
import { GEMINI_VOICES, LANGUAGES, LOCKABLE_VIEWS, SPEECH_RECOGNITION_LANGUAGES } from '../constants';
import { storageService } from './localStorageService';
import { isEncryptedBackup } from './backupCrypto';
import { searchWeb, readPage } from './webService';
import {
  addPageObject as addPageObjectAction,
  createPageDoc,
  deletePageDoc,
  deletePageObject as deletePageObjectAction,
  duplicatePageDoc,
  editPageDocPages,
  findPageDoc,
  listPageDocs,
  pageDocSearchText,
  readPageDocText,
  updatePageDoc,
  updatePageObject as updatePageObjectAction,
} from './pageDocTools';
import { getEvidenceEntries, listEvidenceText, readEvidence } from './evidenceTools';
import { listWitnessesText, normalizeWitnessSide, readWitnessText } from './witnessTools';
import { listUploadedDocumentsText, readUploadedDocument } from './uploadedDocumentTools';
import { buildTimeline, listCasesText, readCaseText } from './caseTools';
import { checkSources, formatSourceCheck } from './sourceCheckCore';
import { createDocumentFromTemplate } from './documentTemplateService';
import { DOCUMENT_TEMPLATES } from './documentTemplates';
import { embedDocuments, searchDocuments } from './documentIndexService';
import { uploadedDocumentTypeLabel } from './documentIngest';
import { downloadPageDocFile, type ExportFormat } from './documentExport';
import { memoryService } from './memoryService';
import { refreshModels } from './modelsService';
import { downloadBlob } from './fileService';
import { liveTranscriptService } from './liveTranscriptService';
import { APP_THEMES, SETTINGS_TABS, buildSettingsUpdate, describeModels, describeSettings, getTodayActivity, resolveLanguage } from './appTools';
import {
  requestNewChat,
  requestOpenEditorFile,
  requestSettingsTab,
  requestShowSummary,
} from './appEvents';
import { dailyActivityService } from './dailyActivityService';
import { getApiKeyList, saveApiKeys } from '../config';
import { localDayKey } from './dailyActivityCore';

/**
 * One assistant for the whole app.
 * Chat, Notes and Live voice all use this prompt, this tool list and this executor.
 */

export const ASSISTANT_VIEWS: AppView[] = [
  'home',
  'profile',
  'chat',
  'notes',
  'documents',
  'daily-summary',
  'settings',
];

/** Spoken names the model may use for each screen. */
const VIEW_ALIASES: Record<string, AppView> = {
  home: 'home',
  'home screen': 'home',
  start: 'home',
  profile: 'profile',
  'my profile': 'profile',
  chat: 'chat',
  assistant: 'chat',
  'ai assistant': 'chat',
  notes: 'notes',
  note: 'notes',
  documents: 'documents',
  document: 'documents',
  'daily summary': 'daily-summary',
  'daily-summary': 'daily-summary',
  summary: 'daily-summary',
  settings: 'settings',
  setting: 'settings',
};

export interface AssistantHandlers {
  navigate?: (view: AppView) => void;
  openNote?: (noteId: string) => void;
  applySettings?: (next: AppSettings) => void;
  setLanguage?: (language: Language) => void;
  saveProfile?: (profile: UserProfile | null) => void;
  openChat?: (key: string) => void;
  openNewChat?: () => void;
  setChatTemporary?: (on: boolean) => void;
  openLiveAi?: (autoStart: boolean) => void;
  closeLiveAi?: () => void;
  isLiveOpen?: () => boolean;
  liveStart?: () => void;
  liveStop?: () => void;
  liveSetMuted?: (muted: boolean) => void;
  runDailySummary?: (events: string) => Promise<string>;
  showInfo?: () => void;
  reloadApp?: () => void;
  exportPagePng?: () => void | Promise<void>;
  printPageDocument?: () => void | Promise<void>;
}

/**
 * Stored on globalThis so every screen (and a hot-reloaded module) shares the
 * same handler table.
 */
const handlerStore = globalThis as typeof globalThis & { __mycourtAssistantHandlers?: AssistantHandlers };

const handlers: AssistantHandlers = new Proxy({} as AssistantHandlers, {
  get: (_target, key) => (handlerStore.__mycourtAssistantHandlers as Record<PropertyKey, unknown> | undefined)?.[key],
  set: (_target, key, value) => {
    handlerStore.__mycourtAssistantHandlers = { ...(handlerStore.__mycourtAssistantHandlers || {}), [key]: value };
    return true;
  },
});

/** Screens and services register the actions only they can do. */
export const setAssistantHandlers = (next: AssistantHandlers): void => {
  handlerStore.__mycourtAssistantHandlers = { ...(handlerStore.__mycourtAssistantHandlers || {}), ...next };
};

export const clearAssistantHandlers = (keys: (keyof AssistantHandlers)[]): void => {
  const copy = { ...(handlerStore.__mycourtAssistantHandlers || {}) };
  keys.forEach((key) => delete copy[key]);
  handlerStore.__mycourtAssistantHandlers = copy;
};

/* ── Tools ── */

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = []
): FunctionDeclaration =>
  ({
    name,
    description,
    parameters: { type: Type.OBJECT, properties, required },
  }) as FunctionDeclaration;

export const navigateAppTool = tool(
  'navigateApp',
  'Open a screen of the My Court app for the user.',
  {
    view: {
      type: Type.STRING,
      description: 'The screen to open: home, profile, chat, notes, documents, daily-summary, settings.',
    },
  },
  ['view']
);

export const listNotesTool = tool(
  'listNotes',
  'List the user\'s notes. Use this to find a note before reading or changing it.',
  { query: { type: Type.STRING, description: 'Optional words to filter notes by.' } }
);

export const readNoteTool = tool(
  'readNote',
  'Read the full text of one note.',
  {
    noteId: { type: Type.STRING, description: 'The note id from listNotes. Leave empty for the newest note.' },
    query: { type: Type.STRING, description: 'Optional words to find the note when you have no id.' },
  }
);

export const createNoteTool = tool(
  'createNote',
  'Create a new note with the given text.',
  {
    title: { type: Type.STRING, description: 'Short title for the note.' },
    text: { type: Type.STRING, description: 'The note text. Use line breaks for paragraphs.' },
  },
  ['text']
);

export const appendToNoteTool = tool(
  'appendToNote',
  'Add text to the end of an existing note.',
  {
    noteId: { type: Type.STRING, description: 'The note id from listNotes. Leave empty for the newest note.' },
    text: { type: Type.STRING, description: 'The text to add.' },
  },
  ['text']
);

export const listPageDocumentsTool = tool(
  'listPageDocuments',
  'List the user\'s page documents (the documents made with the page editor: paper pages with text boxes and shapes). Use it to find a document before reading or editing it. Give caseName to list only the documents of that case.',
  {
    query: { type: Type.STRING, description: 'Optional words to filter page documents by title.' },
    caseName: { type: Type.STRING, description: 'Optional case name or id. Lists only the page documents in that case. Use listCases to find case names.' },
  }
);

export const readPageDocumentTool = tool(
  'readPageDocument',
  'Read one page document: its paper size, page count and every object on each page, with the full text of every text box and text object and the colours, shapes, lines and images.',
  {
    docId: { type: Type.STRING, description: 'The document id from listPageDocuments. Leave empty for the newest page document.' },
    startChar: { type: Type.NUMBER, description: 'Where to start reading for long documents. Default 0.' },
  }
);

export const createPageDocumentTool = tool(
  'createPageDocument',
  'Create a new page document in the Documents screen, with paper size, orientation and blank pages.',
  {
    title: { type: Type.STRING, description: 'Title of the document.' },
    caseName: { type: Type.STRING, description: 'Optional case name or id. The new document is saved in that case.' },
    size: { type: Type.STRING, description: 'Paper size: a4, letter, legal, a5, a3, b5 or custom. Default a4.' },
    orientation: { type: Type.STRING, description: 'portrait or landscape. Default portrait.' },
    customWidth: { type: Type.NUMBER, description: 'Custom paper width in millimetres (only for size custom).' },
    customHeight: { type: Type.NUMBER, description: 'Custom paper height in millimetres (only for size custom).' },
    pageCount: { type: Type.NUMBER, description: 'Number of blank pages, 1 to 30. Default 1.' },
    background: { type: Type.STRING, description: 'Page background colour, hex or a simple colour name. Default #ffffff.' },
  },
  ['title']
);

export const editPageDocumentPagesTool = tool(
  'editPageDocumentPages',
  'Change the pages of a page document: add a blank page, duplicate a page, delete a page or clear a page.',
  {
    docId: { type: Type.STRING, description: 'The document id from listPageDocuments. Leave empty for the newest page document.' },
    title: { type: Type.STRING, description: 'Optional document title to find it when you have no id.' },
    action: { type: Type.STRING, description: 'add, duplicate, delete or clear.' },
    page: { type: Type.NUMBER, description: 'The 1-based page number this action applies to. Default 1 (or the last page for add).' },
    background: { type: Type.STRING, description: 'Optional background colour for an added or cleared page.' },
  },
  ['action']
);

const pageObjectProperties: Record<string, unknown> = {
  docId: { type: Type.STRING, description: 'The document id from listPageDocuments. Leave empty for the newest page document.' },
  title: { type: Type.STRING, description: 'Optional document title to find it when you have no id.' },
  page: { type: Type.NUMBER, description: 'The 1-based page number. Default 1.' },
  type: { type: Type.STRING, description: 'Object type: textbox (styled text box with fill, border and padding), text (plain text), rect, ellipse, triangle, line or image.' },
  text: { type: Type.STRING, description: 'Text for a textbox or text object.' },
  left: { type: Type.NUMBER, description: 'X position in pixels from the left of the page. Leave empty to place automatically.' },
  top: { type: Type.NUMBER, description: 'Y position in pixels from the top of the page. Leave empty to place automatically.' },
  width: { type: Type.NUMBER, description: 'Width in pixels.' },
  height: { type: Type.NUMBER, description: 'Height in pixels.' },
  fill: { type: Type.STRING, description: 'Fill colour for shapes, or background colour of a text box, hex or colour name like blue.' },
  textColour: { type: Type.STRING, description: 'Text colour for text boxes and text, hex or colour name.' },
  borderColour: { type: Type.STRING, description: 'Border or line stroke colour, hex or colour name.' },
  borderWidth: { type: Type.NUMBER, description: 'Border width in pixels.' },
  cornerRadius: { type: Type.NUMBER, description: 'Corner radius in pixels for a text box or rectangle.' },
  padding: { type: Type.NUMBER, description: 'Inner padding in pixels for a text box.' },
  fontSize: { type: Type.NUMBER, description: 'Font size in pixels for text boxes and text.' },
  fontFamily: { type: Type.STRING, description: 'Font family, for example Arial, Georgia, Times New Roman, Courier New or Verdana.' },
  bold: { type: Type.BOOLEAN, description: 'Make the text bold.' },
  italic: { type: Type.BOOLEAN, description: 'Make the text italic.' },
  underline: { type: Type.BOOLEAN, description: 'Underline the text.' },
  align: { type: Type.STRING, description: 'Text alignment: left, center, right or justify.' },
  opacity: { type: Type.NUMBER, description: 'Opacity from 0 to 1. Default 1.' },
};

export const addPageObjectTool = tool(
  'addPageObject',
  'Add an object to a page of a page document: a styled text box, plain text, rectangle, ellipse, triangle, line or image. Objects are placed automatically unless left and top are given.',
  {
    ...pageObjectProperties,
    imageDataUrl: { type: Type.STRING, description: 'For type image only: the image as a data URL starting with data:image/.' },
  },
  ['type']
);

const pageObjectPatchProperties: Record<string, unknown> = { ...pageObjectProperties };
delete pageObjectPatchProperties.type;

export const updatePageObjectTool = tool(
  'updatePageObject',
  'Change one existing object on a page of a page document (text, colours, border, font, position, size). Get the objectIndex from readPageDocument.',
  {
    ...pageObjectPatchProperties,
    objectIndex: { type: Type.NUMBER, description: 'The 1-based object number on the page, from readPageDocument.' },
  },
  ['objectIndex']
);

export const deletePageObjectTool = tool(
  'deletePageObject',
  'Remove one existing object from a page of a page document. Get the objectIndex from readPageDocument.',
  {
    docId: pageObjectProperties.docId,
    title: pageObjectProperties.title,
    page: pageObjectProperties.page,
    objectIndex: { type: Type.NUMBER, description: 'The 1-based object number on the page, from readPageDocument.' },
  },
  ['objectIndex']
);

export const listChatsTool = tool(
  'listChats',
  'List the user\'s saved conversations.',
  { query: { type: Type.STRING, description: 'Optional words to filter conversations by.' } }
);

export const readChatTool = tool(
  'readChat',
  'Read the last messages of one saved conversation.',
  {
    chatKey: { type: Type.STRING, description: 'The chat key from listChats.' },
    maxMessages: { type: Type.NUMBER, description: 'How many recent messages to read. Default 10.' },
  },
  ['chatKey']
);

export const getProfileTool = tool(
  'getProfile',
  'Read the user profile (name, specialization) and the case statistics.',
  {}
);

export const listEvidenceTool = tool(
  'listEvidence',
  'List the images attached to the user\'s conversations (shown in the Documents screen under Attachments). Use it to find an image before viewing it.',
  { query: { type: Type.STRING, description: 'Optional words to filter attachments by file name or conversation title.' } }
);

export const readEvidenceTool = tool(
  'readEvidence',
  'Open one image attached to the user\'s conversations and look at it, so you can describe it, transcribe it or answer questions about it. Get the id or name from listEvidence.',
  {
    evidenceId: { type: Type.STRING, description: 'The attachment id from listEvidence. Leave empty to use the name or the most recent image.' },
    name: { type: Type.STRING, description: 'Optional file name when you have no id.' },
  }
);

export const listUploadedDocumentsTool = tool(
  'listUploadedDocuments',
  'List the documents the user uploaded in the Documents screen (PDF, image, text, Word, spreadsheet or presentation). Use it to find the document id or name before reading one. Give caseName to list only the documents of that case.',
  {
    query: { type: Type.STRING, description: 'Optional words to filter uploaded documents by file name, type or text.' },
    caseName: { type: Type.STRING, description: 'Optional case name or id. Lists only the uploaded documents in that case. Use listCases to find case names.' },
  }
);

export const readUploadedDocumentTool = tool(
  'readUploadedDocument',
  'Read one document uploaded in the Documents screen so you can answer questions about it, summarize it or extract details. Returns extracted text and attaches the image, PDF or original Office file for you to view. Get the id or name from listUploadedDocuments. For long text call again with a higher startChar.',
  {
    documentId: { type: Type.STRING, description: 'The uploaded document id from listUploadedDocuments. Leave empty to use the name or newest upload.' },
    name: { type: Type.STRING, description: 'Optional file name when you have no id.' },
    startChar: { type: Type.NUMBER, description: 'Where to start reading extracted text. Default 0.' },
  }
);

export const listWitnessesTool = tool(
  'listWitnesses',
  'List the witness statements the user saved in the Documents screen (name, side, preview and id). Use it before readWitness when the user asks about witnesses or a case argument.',
  { query: { type: Type.STRING, description: 'Optional words to filter witnesses by name or statement text.' } }
);

export const readWitnessTool = tool(
  'readWitness',
  'Read the full saved statement of one witness. The statement is in the witness\'s own words. Get the id or name from listWitnesses.',
  {
    witnessId: { type: Type.STRING, description: 'The witness id from listWitnesses.' },
    name: { type: Type.STRING, description: 'Optional witness name when you have no id.' },
  }
);

export const saveWitnessTool = tool(
  'saveWitness',
  'Save a witness statement that the user gave you, word for word. Only use the exact words the user typed or said. Never write, complete, shorten or change a witness statement. If the user has not given the statement text, ask for it first and save nothing. A witness statement must be in the witness\'s own words.',
  {
    witnessId: { type: Type.STRING, description: 'Optional id from listWitnesses to change that saved witness. Leave empty to add a new witness.' },
    name: { type: Type.STRING, description: 'The witness name.' },
    side: { type: Type.STRING, description: 'my side, other side or not sure.' },
    statement: { type: Type.STRING, description: 'The statement text, exactly as the user gave it.' },
  },
  ['name', 'statement']
);

export const deleteWitnessTool = tool(
  'deleteWitness',
  'Delete one saved witness statement. Call it with confirm true only after the user clearly agrees.',
  {
    witnessId: { type: Type.STRING, description: 'The witness id from listWitnesses.' },
    name: { type: Type.STRING, description: 'Optional witness name when you have no id.' },
    confirm: { type: Type.BOOLEAN, description: 'True only after the user clearly agrees to delete the statement.' },
  }
);

export const listCasesTool = tool(
  'listCases',
  'List the cases saved in the Documents screen (name, note, id and document count). A case groups its own documents so two matters stay apart. Use it before reading a case or when the user names a case.',
  { query: { type: Type.STRING, description: 'Optional words to filter cases by name or note.' } }
);

export const readCaseTool = tool(
  'readCase',
  'Read one case: its note and the uploaded documents and page documents that belong to it. Use listCases first if you do not know the exact case name.',
  {
    caseName: { type: Type.STRING, description: 'The case name from listCases.' },
    caseId: { type: Type.STRING, description: 'Optional case id when you have it.' },
  }
);

export const checkSourcesTool = tool(
  'checkSources',
  'Check text for quotations and citations (case names, neutral and reporter citations, sections and articles) and flag the ones that have no source nearby. Use it before you give a quotation or citation, or when the user asks you to check a draft. It does not prove that a source is real: ask the user for the official source and tell them to check the court website, official gazette or statute database.',
  { text: { type: Type.STRING, description: 'The text to check for quotes and citations.' } },
  ['text']
);

export const buildTimelineTool = tool(
  'buildTimeline',
  'Build a date-sorted timeline from readable uploaded documents and witness statements. Each line shows the date, the sentence around it and its source name. Use it when the user asks for a chronology, sequence of events or key dates.',
  {
    caseName: { type: Type.STRING, description: 'Optional case name or id. Uses only the uploaded documents of that case (witness statements are shared and always included).' },
    documentId: { type: Type.STRING, description: 'Optional uploaded document id. Uses only that document.' },
  }
);

export const createDocumentFromTemplateTool = tool(
  'createDocumentFromTemplate',
  `Create a page document from a common draft template. The document is a starting point with [placeholders] to fill in. Templates: ${DOCUMENT_TEMPLATES.map((item) => `${item.id} (${item.name})`).join(', ')}.`,
  {
    template: { type: Type.STRING, description: 'Template id or name.' },
    title: { type: Type.STRING, description: 'Optional title for the new document. Default is the template name.' },
    caseName: { type: Type.STRING, description: 'Optional case name or id. The new document is saved in that case.' },
  },
  ['template']
);

export const embedDocumentsTool = tool(
  'embedDocuments',
  'Build a search index (embeddings) for uploaded documents. Use it for a long document (about 100 pages or 200,000 characters or more) or for a task across many documents. Give a documentId or name to index one document, or no argument to index all long documents. A short document is not indexed: read it with readUploadedDocument.',
  {
    documentId: { type: Type.STRING, description: 'One uploaded document id. Leave empty for all long documents.' },
    name: { type: Type.STRING, description: 'Optional file name when you have no id.' },
  }
);

export const searchDocumentsTool = tool(
  'searchDocuments',
  'Search inside the indexed uploaded documents by meaning (embeddings). It returns the best parts with the document name, character range and about page number. Use it on long documents or many documents instead of reading them whole, after embedDocuments. For exact words or more of a file, call readUploadedDocument with the returned documentId and startChar.',
  {
    query: { type: Type.STRING, description: 'What to look for, in a few clear words or one sentence.' },
    documentId: { type: Type.STRING, description: 'Optional: search only this document id.' },
    name: { type: Type.STRING, description: 'Optional: search only documents whose name includes this text.' },
    limit: { type: Type.NUMBER, description: 'How many parts to return. Default 5, maximum 12.' },
  },
  ['query']
);

export const searchAppTool = tool(
  'searchApp',
  'Search across notes, conversations and documents in one call.',
  { query: { type: Type.STRING, description: 'What to look for.' } },
  ['query']
);

export const webSearchTool = tool(
  'webSearch',
  'Search the web for news, current law, statutes or facts. Use it when the answer may have changed recently.',
  { query: { type: Type.STRING, description: 'The words to search for.' } },
  ['query']
);

export const webFetchTool = tool(
  'webFetch',
  'Open one web page from its link and read its text. Use it on a link from the user or from a webSearch result.',
  { url: { type: Type.STRING, description: 'The page link, starting with http.' } },
  ['url']
);

/* ── Whole-app control tools ── */

export const getSettingsTool = tool(
  'getSettings',
  'Read the current app settings: theme, language, AI models, system prompts, voice and speech settings, volumes, notes autosave, memory, temporary chat, API key status, privacy lock and locked screens.',
  {}
);

export const updateSettingsTool = tool(
  'updateSettings',
  'Change any My Court setting. Only send the settings you want to change; the rest stay as they are. Covers UI text size in pixels, theme, text-to-speech, voice engine, Gemini/browser voice, speech rate and pitch, speech recognition language, voice commands, continuous listening, volumes, notes autosave, Shift+Enter behaviour, Gemini API key, per-feature AI models (chat, notes helper, daily summary, live voice), memory, temporary chat, system prompts, privacy lock password/hint and locked screens.',
  {
    uiFontPx: { type: Type.NUMBER, description: 'UI text size base in pixels, 14 to 28. Presets: 16, 18 (default), 20, 24.' },
    theme: { type: Type.STRING, description: `App theme: ${APP_THEMES.join(', ')}.` },
    isTtsEnabled: { type: Type.BOOLEAN, description: 'Read assistant replies aloud (text to speech).' },
    voiceEngine: { type: Type.STRING, description: 'Voice engine: "gemini" for Gemini voice or "browser" for the browser voice.' },
    geminiVoice: { type: Type.STRING, description: `Gemini voice name: ${GEMINI_VOICES.join(', ')}.` },
    browserVoice: { type: Type.STRING, description: 'Browser voice URI, or "default" for the system default voice.' },
    speechRate: { type: Type.NUMBER, description: 'Speech rate from 0.5 to 2. Default 1.' },
    speechPitch: { type: Type.NUMBER, description: 'Speech pitch from 0.5 to 2. Default 1.' },
    speechRecognitionLanguage: {
      type: Type.STRING,
      description: `Microphone speech recognition language code or name: ${SPEECH_RECOGNITION_LANGUAGES.map((item) => `${item.code} (${item.name})`).join(', ')}.`,
    },
    isVoiceCommandsEnabled: { type: Type.BOOLEAN, description: 'Listen for short voice commands in the assistant.' },
    isContinuousListeningEnabled: { type: Type.BOOLEAN, description: 'Keep the microphone active until stopped.' },
    masterVolume: { type: Type.NUMBER, description: 'Master volume 0 to 100.' },
    aiAssistantVolume: { type: Type.NUMBER, description: 'AI assistant volume 0 to 100.' },
    uiAndToolsVolume: { type: Type.NUMBER, description: 'UI and tools volume 0 to 100.' },
    isAutosaveNotesEnabled: { type: Type.BOOLEAN, description: 'Save notes automatically while typing.' },
    autosaveNotesDelayMs: { type: Type.NUMBER, description: 'Notes autosave delay in milliseconds, 100 to 60000.' },
    enterToNewLine: { type: Type.BOOLEAN, description: 'When true Shift+Enter sends in chat and Enter makes a new line. When false Enter sends.' },
    geminiApiKey: { type: Type.STRING, description: 'New Gemini API key. Send an empty string to remove the saved key.' },
    textModel: { type: Type.STRING, description: 'Model id or label for the default model. Chat, Editor notes and documents all use it. Use listModels to see choices.' },
    notesModel: { type: Type.STRING, description: 'Same as textModel: one default model does chat, Editor notes and documents. Use listModels to see choices.' },
    summaryModel: { type: Type.STRING, description: 'Model id or label for Daily Summary generation. Use listModels to see choices.' },
    liveModel: { type: Type.STRING, description: 'Model id or label for Live voice. Use listModels to see live models.' },
    isMemoryEnabled: { type: Type.BOOLEAN, description: 'The assistant remembers useful facts between chats.' },
    isTemporaryChat: { type: Type.BOOLEAN, description: 'Temporary chat by default: new chats are not saved.' },
    aiAssistantPrompt: { type: Type.STRING, description: 'Custom system prompt for the main assistant. Send an empty string to use the built-in prompt.' },
    notesAssistantPrompt: { type: Type.STRING, description: 'Custom system prompt for the notes helper. Send an empty string for the built-in prompt.' },
    documentsAssistantPrompt: { type: Type.STRING, description: 'Custom system prompt for document reading (uploaded documents, page documents and attachments). Send an empty string for the built-in prompt.' },
    navigationAssistantPrompt: { type: Type.STRING, description: 'Custom system prompt for the navigation assistant. Send an empty string for the built-in prompt.' },
    isLockEnabled: { type: Type.BOOLEAN, description: 'Ask for a password before locked screens open.' },
    useGlobalPassword: { type: Type.BOOLEAN, description: 'Use one password for all locked screens.' },
    lockPassword: { type: Type.STRING, description: 'New privacy lock password. Send an empty string to clear it.' },
    lockHint: { type: Type.STRING, description: 'Hint shown on the lock screen.' },
    lockedViews: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: `Screens that ask for the password when the lock is on: ${LOCKABLE_VIEWS.join(', ')}.`,
    },
    lockView: { type: Type.STRING, description: 'Add one screen to the locked screens list.' },
    unlockView: { type: Type.STRING, description: 'Remove one screen from the locked screens list.' },
  }
);

export const listModelsTool = tool(
  'listModels',
  'List the available Gemini text models and live voice models and which ones are selected. Set refresh to true to fetch the latest model list from Gemini first.',
  { refresh: { type: Type.BOOLEAN, description: 'Fetch the latest model list from the API before answering.' } }
);

export const manageMemoriesTool = tool(
  'manageMemories',
  'List, save, delete or clear the assistant\'s long-term memories (shown in Settings > Data and used between chats when memory is on).',
  {
    action: { type: Type.STRING, description: 'list, save, delete or clear.' },
    content: { type: Type.STRING, description: 'The fact or preference to remember (for save).' },
    context: { type: Type.STRING, description: 'Optional context for the memory.' },
    category: { type: Type.STRING, description: 'assistant or notes. For clear use "all" to clear every category. Default assistant.' },
    memoryId: { type: Type.STRING, description: 'The memory id from list (for delete).' },
    query: { type: Type.STRING, description: 'Words to find the memory to delete when you have no id.' },
  },
  ['action']
);

export const updateProfileTool = tool(
  'updateProfile',
  'Change the user profile: name, specialization, date of birth, gender or profile photo.',
  {
    name: { type: Type.STRING, description: 'Full name.' },
    specialization: { type: Type.STRING, description: 'Specialization, for example Product design.' },
    dob: { type: Type.STRING, description: 'Date of birth as text, for example 1990-05-20.' },
    gender: { type: Type.STRING, description: 'Male, Female, Other or Prefer not to say.' },
    profilePictureDataUrl: { type: Type.STRING, description: 'New profile photo as a data URL starting with data:image/.' },
    removePhoto: { type: Type.BOOLEAN, description: 'True to remove the profile photo.' },
  }
);

export const updateNoteTool = tool(
  'updateNote',
  'Change an existing note: replace its body text, rename its title/heading, or both.',
  {
    noteId: { type: Type.STRING, description: 'The note id from listNotes. Leave empty for the newest note.' },
    query: { type: Type.STRING, description: 'Optional words to find the note when you have no id.' },
    title: { type: Type.STRING, description: 'New title/heading for the note.' },
    text: {
      type: Type.STRING,
      description: 'New body text. Use line breaks for paragraphs. If given with title, the note becomes the title heading followed by this text.',
    },
  }
);

export const deleteNoteTool = tool(
  'deleteNote',
  'Delete one note from the notes list.',
  {
    noteId: { type: Type.STRING, description: 'The note id from listNotes. Leave empty for the newest note.' },
    query: { type: Type.STRING, description: 'Optional words to find the note when you have no id.' },
  }
);

export const manageChatTool = tool(
  'manageChat',
  'Control conversations: open a saved conversation, start a new chat, rename, pin, unpin, delete, turn temporary chat on/off, export all conversations to a JSON file, or clear all saved conversations. Ask the user before clearing all.',
  {
    action: { type: Type.STRING, description: 'open, new, rename, pin, unpin, delete, temporary, export or clear.' },
    chatKey: { type: Type.STRING, description: 'The chat key from listChats. Leave empty to use query or the newest conversation.' },
    query: { type: Type.STRING, description: 'Words in the conversation title or messages to find it.' },
    title: { type: Type.STRING, description: 'New title for rename.' },
    temporary: { type: Type.BOOLEAN, description: 'True to turn temporary chat on, false to turn it off.' },
    confirm: { type: Type.BOOLEAN, description: 'Must be true to clear all conversations.' },
  },
  ['action']
);

export const manageLiveVoiceTool = tool(
  'manageLiveVoice',
  'Control the Live AI voice panel: open it, start or stop talking, mute or unmute the microphone, close the panel, or clear the live transcript.',
  {
    action: { type: Type.STRING, description: 'open, start, stop, mute, unmute, close or clearTranscript.' },
    autoStart: { type: Type.BOOLEAN, description: 'When opening, start the voice session right away.' },
  },
  ['action']
);

export const managePageDocumentTool = tool(
  'managePageDocument',
  'Open, rename, change paper size/orientation, duplicate, download or delete a page document. Downloads can be PDF, Word DOCX, TXT, Markdown, HTML or RTF.',
  {
    action: { type: Type.STRING, description: 'open, rename, resize, duplicate, delete or download.' },
    docId: { type: Type.STRING, description: 'The document id from listPageDocuments. Leave empty for the newest page document.' },
    title: { type: Type.STRING, description: 'Optional document title to find it when you have no id.' },
    newTitle: { type: Type.STRING, description: 'New title for rename or duplicate.' },
    size: { type: Type.STRING, description: 'New paper size: a4, letter, legal, a5, a3, b5 or custom.' },
    orientation: { type: Type.STRING, description: 'New orientation: portrait or landscape.' },
    customWidth: { type: Type.NUMBER, description: 'Custom paper width in millimetres (only for size custom).' },
    customHeight: { type: Type.NUMBER, description: 'Custom paper height in millimetres (only for size custom).' },
    format: { type: Type.STRING, description: 'Download format when action is download: pdf, docx, txt, md, html or rtf. Default pdf.' },
  },
  ['action']
);

export const openEvidenceTool = tool(
  'openEvidence',
  'Open one evidence image or attachment full-size in the Editor. Use readEvidence when you need to look at the image yourself.',
  {
    evidenceId: { type: Type.STRING, description: 'The evidence id from listEvidence.' },
    name: { type: Type.STRING, description: 'Optional file name when you have no id.' },
  }
);

export const setLanguageTool = tool(
  'setLanguage',
  'Change the app interface and assistant language.',
  {
    language: {
      type: Type.STRING,
      description: `Language code or name: ${LANGUAGES.map((item) => `${item.code} (${item.name})`).join(', ')}.`,
    },
  },
  ['language']
);

export const testVoiceTool = tool(
  'testVoice',
  'Play a short test sentence with the current browser text-to-speech voice settings.',
  {}
);

export const getTodayActivityTool = tool(
  'getTodayActivity',
  'Get today\'s conversations and notes so you can answer questions about today or summarise the day yourself.',
  {}
);

export const generateDailySummaryTool = tool(
  'generateDailySummary',
  'Generate a summary of today\'s conversations and notes with AI and show it on the Daily Summary screen. Needs activity today.',
  {}
);

export const manageDataTool = tool(
  'manageData',
  'Backup and reset app data: export a JSON backup file, import a JSON backup from text, or delete all user data. Deleting all data cannot be undone and needs confirm true after asking the user.',
  {
    action: { type: Type.STRING, description: 'export, import or resetAll.' },
    json: { type: Type.STRING, description: 'The backup JSON text for import.' },
    confirm: { type: Type.BOOLEAN, description: 'Must be true for resetAll.' },
  },
  ['action']
);

export const showInfoTool = tool('showInfo', 'Open the Info dialog for the current screen.', {});

export const openSettingsTabTool = tool(
  'openSettingsTab',
  'Open the Settings screen on one tab: appearance, ai, voice, security, data or about.',
  { tab: { type: Type.STRING, description: `Settings tab: ${SETTINGS_TABS.join(', ')}.` } },
  ['tab']
);

export const pageEditorActionTool = tool(
  'pageEditorAction',
  'Use the currently open page editor: download the current page as a PNG image or print the whole document (opens the print dialog for PDF).',
  { action: { type: Type.STRING, description: 'exportPng or print.' } },
  ['action']
);

export const ASSISTANT_TOOLS: FunctionDeclaration[] = [
  navigateAppTool,
  listNotesTool,
  readNoteTool,
  createNoteTool,
  appendToNoteTool,
  listPageDocumentsTool,
  readPageDocumentTool,
  createPageDocumentTool,
  editPageDocumentPagesTool,
  addPageObjectTool,
  updatePageObjectTool,
  deletePageObjectTool,
  listChatsTool,
  readChatTool,
  getProfileTool,
  listEvidenceTool,
  readEvidenceTool,
  listUploadedDocumentsTool,
  readUploadedDocumentTool,
  listWitnessesTool,
  readWitnessTool,
  saveWitnessTool,
  deleteWitnessTool,
  listCasesTool,
  readCaseTool,
  checkSourcesTool,
  buildTimelineTool,
  createDocumentFromTemplateTool,
  embedDocumentsTool,
  searchDocumentsTool,
  searchAppTool,
  webSearchTool,
  webFetchTool,
  getSettingsTool,
  updateSettingsTool,
  listModelsTool,
  manageMemoriesTool,
  updateProfileTool,
  updateNoteTool,
  deleteNoteTool,
  manageChatTool,
  manageLiveVoiceTool,
  managePageDocumentTool,
  openEvidenceTool,
  setLanguageTool,
  testVoiceTool,
  getTodayActivityTool,
  generateDailySummaryTool,
  manageDataTool,
  showInfoTool,
  openSettingsTabTool,
  pageEditorActionTool,
];

/* ── Text helpers ── */

const stripHtml = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const textToHtml = (text: string): string =>
  text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('') || '<p></p>';

const noteTitle = (note: Note): string => {
  const text = stripHtml(note.content);
  if (!text) return 'Untitled note';
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

const findNote = (noteId?: string, query?: string): Note | null => {
  const notes = storageService.getNotes();
  const id = (noteId || '').trim();
  const term = (query || '').trim().toLowerCase();
  if (id) {
    const byId = notes.find((n) => n.id === id);
    if (byId) return byId;
  }
  if (term) {
    const byText = notes.find((n) => stripHtml(n.content).toLowerCase().includes(term));
    if (byText) return byText;
  }
  if (id || term) return null;
  const sorted = [...notes].sort((a, b) => b.lastModified - a.lastModified);
  return sorted[0] || null;
};

const findChat = (chatKey?: string, query?: string): HistoryItem | null => {
  const chats = storageService.getAllHistories().filter((item) => item.key.startsWith('chat_'));
  const key = (chatKey || '').trim();
  const term = (query || '').trim().toLowerCase();
  if (!key && !term) return chats[0] || null;
  if (key) {
    const exact = chats.find((item) => item.key === key);
    if (exact) return exact;
    const byKeyPart = chats.find((item) => item.key.toLowerCase().includes(key.toLowerCase()));
    if (byKeyPart) return byKeyPart;
  }
  if (term) {
    const byText =
      chats.find((item) => item.title.toLowerCase().includes(term)) ||
      chats.find((item) => item.messages.some((message) => message.content.toLowerCase().includes(term)));
    if (byText) return byText;
  }
  return null;
};

const toMemoryCategory = (raw: string): MemoryCategory => (raw === 'notes' ? raw : 'assistant');

const truthy = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());

/* ── One executor for text chat, notes and live voice ── */

export interface AssistantToolResult {
  result: string;
  /** True when the app changed, so screens can reload. */
  changed?: boolean;
  /** Images returned with the result, for example an evidence image the model should look at. */
  images?: { mimeType: string; data: string }[];
}

/** The wrapper below dispatches mycourt-data-changed whenever a tool changed app data. */
const runAssistantTool = async (
  name: string,
  args: Record<string, unknown> = {}
): Promise<AssistantToolResult> => {
  const str = (key: string): string => String(args?.[key] ?? '').trim();
  const hasArg = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined && args[key] !== null;

  switch (name) {
    case 'navigateApp': {
      const raw = str('view').toLowerCase();
      const view = VIEW_ALIASES[raw] || (ASSISTANT_VIEWS.includes(raw as AppView) ? (raw as AppView) : null);
      if (!view || !handlers.navigate) return { result: 'That screen does not exist.' };
      handlers.navigate(view);
      return { result: `Opened the ${view} screen.` };
    }

    case 'listNotes': {
      const term = str('query').toLowerCase();
      const notes = storageService
        .getNotes()
        .filter((n) => !term || noteTitle(n).toLowerCase().includes(term) || stripHtml(n.content).toLowerCase().includes(term))
        .sort((a, b) => b.lastModified - a.lastModified)
        .slice(0, 30);
      if (notes.length === 0) return { result: 'The user has no notes.' };
      return {
        result: notes
          .map((n) => `- ${noteTitle(n)} (id: ${n.id}, ${new Date(n.lastModified).toLocaleDateString()})`)
          .join('\n'),
      };
    }

    case 'readNote': {
      const note = findNote(str('noteId'), str('query'));
      if (!note) return { result: 'That note was not found.' };
      if (handlers.openNote) handlers.openNote(note.id);
      const text = stripHtml(note.content);
      return { result: `Note ${note.id}:\n${clip(text || '(empty)', 6000)}` };
    }

    case 'createNote': {
      const text = str('text');
      if (!text) return { result: 'There was no text to save.' };
      const title = str('title');
      const body = title ? `<h3>${escapeHtml(title)}</h3>${textToHtml(text)}` : textToHtml(text);
      const note: Note = { id: `note_${Date.now()}`, content: body, lastModified: Date.now() };
      storageService.saveNotes([note, ...storageService.getNotes()]);
      if (handlers.openNote) handlers.openNote(note.id);
      return { result: `Created the note ${note.id}.`, changed: true };
    }

    case 'appendToNote': {
      const text = str('text');
      if (!text) return { result: 'There was no text to add.' };
      const note = findNote(str('noteId'));
      if (!note) return { result: 'That note was not found.' };
      const notes = storageService.getNotes();
      const updated = notes.map((n) =>
        n.id === note.id
          ? { ...n, content: `${n.content || ''}${textToHtml(text)}`, lastModified: Date.now() }
          : n
      );
      storageService.saveNotes(updated);
      if (handlers.openNote) handlers.openNote(note.id);
      return { result: `Added the text to note ${note.id}.`, changed: true };
    }

    case 'listPageDocuments':
      return { result: listPageDocs(str('query'), str('caseName')) };

    case 'readPageDocument':
      return { result: readPageDocText(str('docId') || str('title'), Math.max(0, Number(args?.startChar) || 0)) };

    case 'listEvidence':
      return { result: listEvidenceText(str('query')) };

    case 'readEvidence': {
      const outcome = readEvidence(args);
      return { result: outcome.result, ...(outcome.images ? { images: outcome.images } : {}) };
    }

    case 'listUploadedDocuments':
      return { result: listUploadedDocumentsText(str('query'), str('caseName')) };

    case 'readUploadedDocument': {
      const outcome = readUploadedDocument(args);
      return { result: outcome.result, ...(outcome.images ? { images: outcome.images } : {}) };
    }

    case 'listWitnesses':
      return { result: listWitnessesText(str('query')) };

    case 'readWitness':
      return { result: readWitnessText(args) };

    case 'saveWitness': {
      const name = str('name');
      const statement = str('statement');
      if (!name) return { result: 'The witness needs a name. Nothing was saved.' };
      if (!statement) {
        return {
          result: 'No statement text was given. Ask the user for the witness\'s own words first. Nothing was saved.',
        };
      }
      const existing = str('witnessId') ? storageService.getWitnessStatement(str('witnessId')) : null;
      const saved = {
        id: existing?.id || `witness_${Date.now()}`,
        name,
        side: normalizeWitnessSide(str('side') || existing?.side),
        statement,
        updatedAt: Date.now(),
      };
      storageService.saveWitnessStatement(saved);
      return {
        result: `${existing ? 'Updated' : 'Saved'} the witness statement for ${saved.name} (id: ${saved.id}).`,
        changed: true,
      };
    }

    case 'deleteWitness': {
      const id = str('witnessId');
      const name = str('name').toLowerCase();
      const list = storageService.getWitnessStatements();
      const found =
        (id && list.find((item) => item.id === id)) ||
        (name && (list.find((item) => item.name.toLowerCase() === name) || list.find((item) => item.name.toLowerCase().includes(name)))) ||
        null;
      if (!found) return { result: 'That witness statement was not found. Use listWitnesses to see the saved witnesses.' };
      if (!truthy(args.confirm)) {
        return {
          result: `Not deleted. Ask the user to confirm the deletion of ${found.name}'s statement first, then call again with confirm true.`,
        };
      }
      storageService.deleteWitnessStatement(found.id);
      return { result: `Deleted the witness statement for ${found.name}.`, changed: true };
    }

    case 'listCases':
      return { result: listCasesText(str('query')) };

    case 'readCase':
      return { result: readCaseText(args) };

    case 'checkSources': {
      const text = str('text');
      if (!text) return { result: 'No text was given to check. Send the text to check for quotes and citations.' };
      return { result: formatSourceCheck(checkSources(text)) };
    }

    case 'buildTimeline': {
      const outcome = buildTimeline({ caseName: str('caseName') || str('case'), documentId: str('documentId') });
      return { result: outcome.message };
    }

    case 'createDocumentFromTemplate': {
      const outcome = createDocumentFromTemplate(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'embedDocuments': {
      const outcome = await embedDocuments(args);
      return { result: outcome.result, changed: outcome.changed };
    }

    case 'searchDocuments': {
      const outcome = await searchDocuments({
        query: str('query'),
        documentId: str('documentId') || undefined,
        name: str('name') || undefined,
        limit: Number(args.limit) || undefined,
      });
      return { result: outcome.result };
    }

    case 'createPageDocument': {
      const outcome = createPageDoc(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'editPageDocumentPages': {
      const outcome = editPageDocPages(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'addPageObject': {
      const outcome = addPageObjectAction(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'updatePageObject': {
      const outcome = updatePageObjectAction(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'deletePageObject': {
      const outcome = deletePageObjectAction(args);
      return { result: outcome.message, changed: outcome.ok };
    }

    case 'listChats': {
      const term = str('query').toLowerCase();
      const chats = storageService
        .getAllHistories()
        .filter((h) => h.key.startsWith('chat_'))
        .filter((h) => !term || h.title.toLowerCase().includes(term))
        .slice(0, 30);
      if (chats.length === 0) return { result: 'The user has no saved conversations.' };
      return {
        result: chats
          .map((h) => `- ${h.title} (key: ${h.key}, ${h.messages.length} messages, ${new Date(h.timestamp).toLocaleDateString()})`)
          .join('\n'),
      };
    }

    case 'readChat': {
      const key = str('chatKey');
      const item = storageService.getHistory(key);
      if (!item) return { result: 'That conversation was not found.' };
      const max = Math.max(1, Math.min(40, Number(args?.maxMessages) || 10));
      const messages: ChatMessage[] = item.messages.slice(-max);
      return {
        result: `Conversation "${item.title}":\n${messages
          .map(
            (m) =>
              `${m.role === 'user' ? 'User' : 'Assistant'}: ${clip(m.content, 800)}${
                m.attachment ? ` [attached image: ${m.attachment.name}]` : ''
              }`
          )
          .join('\n')}`,
      };
    }

    case 'getProfile': {
      const profile = storageService.getUserProfile();
      if (!profile) return { result: 'The user has not filled in a profile yet.' };
      return {
        result: [
          `Name: ${profile.name || '(empty)'}`,
          `Specialization: ${profile.specialization || '(empty)'}`,
          profile.dob ? `Date of birth: ${profile.dob}` : '',
          profile.gender ? `Gender: ${profile.gender}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }

    case 'searchApp': {
      const term = str('query').toLowerCase();
      if (!term) return { result: 'No search words were given.' };
      const notes = storageService.getNotes().filter((n) => stripHtml(n.content).toLowerCase().includes(term));
      const chats = storageService
        .getAllHistories()
        .filter((h) => h.key.startsWith('chat_') && h.messages.some((m) => m.content.toLowerCase().includes(term)));
      const pageDocs = storageService
        .getAllPageDocuments()
        .filter((doc) => (doc.title || '').toLowerCase().includes(term) || pageDocSearchText(doc).toLowerCase().includes(term));
      const evidence = getEvidenceEntries().filter(
        (entry) => entry.name.toLowerCase().includes(term) || entry.source.toLowerCase().includes(term)
      );
      const uploadedDocs = storageService
        .getUploadedDocuments()
        .filter(
          (doc) =>
            doc.name.toLowerCase().includes(term) ||
            uploadedDocumentTypeLabel(doc).toLowerCase().includes(term) ||
            (doc.extractedText || '').toLowerCase().includes(term)
        );
      if (
        notes.length === 0 &&
        chats.length === 0 &&
        pageDocs.length === 0 &&
        evidence.length === 0 &&
        uploadedDocs.length === 0
      ) {
        return { result: 'Nothing matched that search.' };
      }
      const lines: string[] = [];
      if (notes.length > 0) lines.push(`Notes:\n${notes.map((n) => `- ${noteTitle(n)} (id: ${n.id})`).join('\n')}`);
      if (pageDocs.length > 0) lines.push(`Page documents:\n${pageDocs.map((d) => `- ${d.title || 'Untitled document'} (id: ${d.id})`).join('\n')}`);
      if (uploadedDocs.length > 0) {
        lines.push(
          `Uploaded documents:\n${uploadedDocs
            .map((doc) => `- ${doc.name} (${uploadedDocumentTypeLabel(doc)}, id: ${doc.id})`)
            .join('\n')}`
        );
      }
      if (evidence.length > 0) lines.push(`Evidence:\n${evidence.map((e) => `- ${e.name} (from "${e.source}", id: ${e.id})`).join('\n')}`);
      if (chats.length > 0) lines.push(`Conversations:\n${chats.map((h) => `- ${h.title} (key: ${h.key})`).join('\n')}`);
      return { result: lines.join('\n\n') };
    }

    case 'webSearch': {
      const query = str('query');
      if (!query) return { result: 'There were no search words.' };
      try {
        const results = await searchWeb(query, 5);
        return {
          result: results
            .map((item, index) => `${index + 1}. ${item.title}\n${item.url}\n${item.snippet}`)
            .join('\n\n'),
        };
      } catch (error) {
        return { result: `The web search did not work: ${(error as Error)?.message || 'unknown reason'}` };
      }
    }

    case 'webFetch': {
      const url = str('url');
      if (!url) return { result: 'There was no link to open.' };
      try {
        const page = await readPage(url);
        return { result: `Title: ${page.title}\nLink: ${page.url}\n\n${page.text}` };
      } catch (error) {
        return { result: `The page was not read: ${(error as Error)?.message || 'unknown reason'}` };
      }
    }

    case 'getSettings':
      return { result: describeSettings() };

    case 'updateSettings': {
      const toolArgs: Record<string, unknown> = { ...args };
      const extraChanges: string[] = [];
      const extraErrors: string[] = [];
      /* The API key stays on the local server; the page never stores it. */
      if (Object.prototype.hasOwnProperty.call(args, 'geminiApiKey') && typeof args.geminiApiKey === 'string') {
        delete toolArgs.geminiApiKey;
        const key = args.geminiApiKey.trim();
        const current = getApiKeyList();
        const rows = !key
          ? []
          : current.length
            ? current.map((entry, index) => ({ id: entry.id, name: entry.name, ...(index === 0 ? { key } : {}) }))
            : [{ id: 'key-1', name: 'Main key', key }];
        const saved = await saveApiKeys(rows);
        if (saved.ok) extraChanges.push(key ? 'Gemini API key → updated' : 'Gemini API key → removed');
        else extraErrors.push(saved.error || 'The Gemini API key was not saved.');
      }
      const outcome = buildSettingsUpdate(toolArgs);
      if (outcome.changes.length > 0) {
        storageService.saveAppSettings(outcome.next);
        handlers.applySettings?.(outcome.next);
      }
      const lines: string[] = [];
      const allChanges = [...outcome.changes, ...extraChanges];
      const allErrors = [...outcome.errors, ...extraErrors];
      if (allChanges.length > 0) lines.push(`Updated settings: ${allChanges.join('; ')}.`);
      if (allErrors.length > 0) lines.push(`Not changed: ${allErrors.join(' ')}`);
      return {
        result: lines.join('\n') || 'No settings were changed.',
        changed: allChanges.length > 0,
      };
    }

    case 'listModels': {
      if (truthy(args?.refresh)) await refreshModels();
      return { result: describeModels() };
    }

    case 'manageMemories': {
      const action = str('action').toLowerCase();
      const rawCategory = str('category').toLowerCase();
      if (action === 'list') {
        const memories = memoryService
          .getMemories()
          .filter((memory) => !rawCategory || rawCategory === 'all' || memory.category === rawCategory)
          .sort((a, b) => b.timestamp - a.timestamp);
        if (memories.length === 0) return { result: 'No saved memories.' };
        return {
          result: memories
            .map(
              (memory) =>
                `- ${memory.content}${memory.context ? ` (context: ${memory.context})` : ''} [${memory.category}, id: ${memory.id}, ${new Date(memory.timestamp).toLocaleDateString()}]`
            )
            .join('\n'),
        };
      }
      if (action === 'save') {
        const content = str('content');
        if (!content) return { result: 'There was nothing to remember.' };
        const category = toMemoryCategory(rawCategory);
        const saved = memoryService.saveMemory(category, content, str('context') || undefined);
        return { result: `Saved a memory (id: ${saved.id}, ${saved.category}): ${saved.content}`, changed: true };
      }
      if (action === 'delete') {
        const memoryId = str('memoryId');
        const query = str('query').toLowerCase();
        const all = memoryService.getMemories();
        let matches = all.filter((memory) => (rawCategory && rawCategory !== 'all' ? memory.category === rawCategory : true));
        if (memoryId) matches = matches.filter((memory) => memory.id === memoryId);
        else if (query) {
          matches = matches.filter(
            (memory) =>
              memory.content.toLowerCase().includes(query) ||
              (memory.context || '').toLowerCase().includes(query) ||
              query.includes(memory.content.toLowerCase())
          );
        } else {
          return { result: 'Give a memoryId or some words from the memory to delete.' };
        }
        if (matches.length === 0) return { result: 'No memory matched that description.' };
        matches.forEach((memory) => memoryService.deleteMemory(memory.id));
        return {
          result: `Deleted ${matches.length} ${matches.length === 1 ? 'memory' : 'memories'}: ${matches.map((memory) => memory.content).join('; ')}.`,
          changed: true,
        };
      }
      if (action === 'clear') {
        if (rawCategory && rawCategory !== 'all') {
          if (rawCategory !== 'assistant' && rawCategory !== 'notes') {
            return { result: 'Unknown memory category. Use assistant, notes or all.' };
          }
          memoryService.clearCategory(rawCategory);
          return { result: `Cleared all ${rawCategory} memories.`, changed: true };
        }
        memoryService.clearAllMemories();
        return { result: 'Cleared all saved memories.', changed: true };
      }
      return { result: 'Unknown memory action. Use list, save, delete or clear.' };
    }

    case 'updateProfile': {
      const existing = storageService.getUserProfile();
      const next: UserProfile = existing ? { ...existing } : { name: '', specialization: 'Professional' };
      const parts: string[] = [];
      const errors: string[] = [];
      if (hasArg('name')) {
        const name = str('name');
        if (!name) return { result: 'The profile name cannot be empty.' };
        next.name = name;
        parts.push(`name → ${name}`);
      }
      if (hasArg('specialization')) {
        const specialization = str('specialization') || 'Professional';
        next.specialization = specialization;
        parts.push(`specialization → ${specialization}`);
      }
      if (hasArg('dob')) {
        next.dob = str('dob');
        parts.push(`date of birth → ${next.dob || 'cleared'}`);
      }
      if (hasArg('gender')) {
        const map: Record<string, UserProfile['gender']> = {
          male: 'Male',
          female: 'Female',
          other: 'Other',
          'prefer not to say': 'Prefer not to say',
        };
        const gender = map[str('gender').toLowerCase()];
        if (gender) {
          next.gender = gender;
          parts.push(`gender → ${gender}`);
        } else {
          errors.push('Gender must be Male, Female, Other or Prefer not to say.');
        }
      }
      if (hasArg('profilePictureDataUrl') && typeof args.profilePictureDataUrl === 'string') {
        const photo = args.profilePictureDataUrl.trim();
        if (photo) {
          if (!photo.startsWith('data:image/')) errors.push('The profile photo must be a data URL starting with data:image/.');
          else {
            next.profilePictureUrl = photo;
            parts.push('profile photo → updated');
          }
        }
      }
      if (truthy(args?.removePhoto)) {
        next.profilePictureUrl = '';
        parts.push('profile photo → removed');
      }
      if (parts.length === 0) {
        return { result: errors.length > 0 ? errors.join(' ') : 'Nothing to change. Give a name, specialization, date of birth, gender or photo.' };
      }
      if (!next.name.trim()) return { result: 'The profile needs a name first. Ask for the name, then call updateProfile again.' };
      storageService.saveUserProfile(next);
      handlers.saveProfile?.(next);
      return {
        result: `Updated the profile: ${parts.join('; ')}.${errors.length > 0 ? ` ${errors.join(' ')}` : ''}`,
        changed: true,
      };
    }

    case 'updateNote': {
      const note = findNote(str('noteId'), str('query'));
      if (!note) return { result: 'That note was not found.' };
      const title = str('title');
      const hasTextArg = hasArg('text') && typeof args.text === 'string';
      if (!title && !hasTextArg) return { result: 'Say what to change in the note: give a title, text, or both.' };
      let content = note.content || '';
      if (hasTextArg) {
        const body = textToHtml(String(args.text));
        content = `${title ? `<h3>${escapeHtml(title)}</h3>` : ''}${body}`;
      } else {
        const rest = content.replace(/^\s*<h[1-3][^>]*>[\s\S]*?<\/h[1-3]>/i, '');
        content = `<h3>${escapeHtml(title)}</h3>${rest || '<p></p>'}`;
      }
      const updated = storageService
        .getNotes()
        .map((item) => (item.id === note.id ? { ...item, content, lastModified: Date.now() } : item));
      storageService.saveNotes(updated);
      handlers.openNote?.(note.id);
      return { result: `Updated note ${note.id}: ${clip(stripHtml(content), 90)}`, changed: true };
    }

    case 'deleteNote': {
      const note = findNote(str('noteId'), str('query'));
      if (!note) return { result: 'That note was not found.' };
      storageService.deleteNote(note.id);
      return { result: `Deleted note ${note.id} (${clip(stripHtml(note.content), 60) || 'empty'}).`, changed: true };
    }

    case 'manageChat': {
      const action = str('action').toLowerCase();
      if (action === 'new') {
        requestNewChat();
        handlers.openNewChat?.();
        return { result: 'Started a new chat.' };
      }
      if (action === 'export') {
        const items = storageService.getAllHistories();
        if (items.length === 0) return { result: 'There are no conversations to export.' };
        const payload = JSON.stringify(items, null, 2);
        downloadBlob(new Blob([payload], { type: 'application/json' }), `mycourt_history_${Date.now()}.json`);
        return { result: `Exported ${items.length} conversations to a JSON file.` };
      }
      if (action === 'clear') {
        if (!truthy(args?.confirm)) {
          return { result: 'Clearing all conversations cannot be undone. Ask the user to confirm, then call manageChat again with action clear and confirm true.' };
        }
        storageService.clearAllHistories();
        return { result: 'Cleared all saved conversations.', changed: true };
      }
      if (action === 'temporary') {
        if (!hasArg('temporary')) return { result: 'Say whether temporary chat should be on (true) or off (false).' };
        const on = truthy(args.temporary);
        if (handlers.setChatTemporary) {
          handlers.setChatTemporary(on);
          return { result: `Temporary chat is now ${on ? 'on' : 'off'} for this conversation.` };
        }
        const settings = storageService.getAppSettings();
        const next = { ...settings, isTemporaryChat: on };
        storageService.saveAppSettings(next);
        handlers.applySettings?.(next);
        return { result: `Temporary chat is now ${on ? 'on' : 'off'} by default for new chats.`, changed: true };
      }
      const item = findChat(str('chatKey'), str('query'));
      if (!item) return { result: 'That conversation was not found. Use listChats to see the saved conversations.' };
      if (action === 'open') {
        if (!handlers.openChat) return { result: 'The chat screen is not available right now.' };
        handlers.openChat(item.key);
        return { result: `Opened conversation "${item.title}".` };
      }
      if (action === 'rename') {
        const title = str('title');
        if (!title) return { result: 'Give a new title for the conversation.' };
        storageService.saveHistory(item.key, { ...item, title });
        return { result: `Renamed conversation "${item.title}" to "${title}".`, changed: true };
      }
      if (action === 'pin' || action === 'unpin') {
        const isPinned = action === 'pin';
        storageService.saveHistory(item.key, { ...item, isPinned });
        return { result: `${isPinned ? 'Pinned' : 'Unpinned'} conversation "${item.title}".`, changed: true };
      }
      if (action === 'delete') {
        storageService.removeHistory(item.key);
        return { result: `Deleted conversation "${item.title}".`, changed: true };
      }
      return { result: 'Unknown chat action. Use open, new, rename, pin, unpin, delete, temporary, export or clear.' };
    }

    case 'manageLiveVoice': {
      const action = str('action').toLowerCase();
      if (action === 'open') {
        if (!handlers.openLiveAi) return { result: 'The Live AI panel is not available right now.' };
        const autoStart = truthy(args?.autoStart);
        if (autoStart && handlers.isLiveOpen?.()) handlers.liveStart?.();
        else handlers.openLiveAi(autoStart);
        return { result: `Opened the Live AI panel${autoStart ? ' and started the voice session' : ''}.` };
      }
      if (action === 'start') {
        if (handlers.isLiveOpen?.() && handlers.liveStart) {
          handlers.liveStart();
          return { result: 'Started the Live AI voice session.' };
        }
        if (handlers.openLiveAi) {
          handlers.openLiveAi(true);
          return { result: 'Opened the Live AI panel and started the voice session.' };
        }
        return { result: 'The Live AI panel is not available right now.' };
      }
      if (action === 'stop') {
        handlers.liveStop?.();
        return { result: 'Stopped the Live AI voice session.' };
      }
      if (action === 'mute' || action === 'unmute') {
        handlers.liveSetMuted?.(action === 'mute');
        return { result: `${action === 'mute' ? 'Muted' : 'Unmuted'} the Live AI microphone.` };
      }
      if (action === 'close') {
        handlers.liveStop?.();
        handlers.closeLiveAi?.();
        return { result: 'Closed the Live AI panel.' };
      }
      if (action === 'cleartranscript' || action === 'clear') {
        liveTranscriptService.clear();
        return { result: 'Cleared the live voice transcript.', changed: true };
      }
      return { result: 'Unknown Live AI action. Use open, start, stop, mute, unmute, close or clearTranscript.' };
    }

    case 'managePageDocument': {
      const action = str('action').toLowerCase();
      if (action === 'open') {
        const doc = findPageDoc(str('docId'), str('title'));
        if (!doc) return { result: 'That page document was not found. Use listPageDocuments to see the saved documents.' };
        requestOpenEditorFile({ kind: 'page', id: doc.id });
        handlers.navigate?.('notes');
        return { result: `Opened page document "${doc.title || 'Untitled document'}" in the Editor (${doc.pages.length} ${doc.pages.length === 1 ? 'page' : 'pages'}).` };
      }
      if (action === 'rename' || action === 'resize') {
        const outcome = updatePageDoc(args);
        return { result: outcome.message, changed: outcome.ok };
      }
      if (action === 'duplicate') {
        const outcome = duplicatePageDoc(args);
        return { result: outcome.message, changed: outcome.ok };
      }
      if (action === 'delete') {
        const outcome = deletePageDoc(args);
        return { result: outcome.message, changed: outcome.ok };
      }
      if (action === 'download') {
        const doc = findPageDoc(str('docId'), str('title'));
        if (!doc) return { result: 'That page document was not found. Use listPageDocuments to see the saved documents.' };
        const supported: ExportFormat[] = ['pdf', 'docx', 'txt', 'md', 'html', 'rtf'];
        const rawFormat = str('format').toLowerCase() || 'pdf';
        if (!supported.includes(rawFormat as ExportFormat)) {
          return { result: `Unknown download format "${rawFormat}". Use pdf, docx, txt, md, html or rtf.` };
        }
        const filename = await downloadPageDocFile(doc, rawFormat as ExportFormat);
        return { result: `Downloaded page document "${doc.title || 'Untitled document'}" as ${filename}.` };
      }
      return { result: 'Unknown page document action. Use open, rename, resize, duplicate, delete or download.' };
    }

    case 'openEvidence': {
      const entries = getEvidenceEntries();
      const id = str('evidenceId');
      const name = str('name').toLowerCase();
      let entry = id ? entries.find((item) => item.id === id) : undefined;
      if (!entry && name) {
        entry = entries.find((item) => item.name.toLowerCase() === name) || entries.find((item) => item.name.toLowerCase().includes(name));
      }
      if (!entry) {
        return { result: entries.length ? `That evidence was not found. Use listEvidence. Saved: ${entries.map((item) => item.name).join(', ')}.` : 'The user has no evidence or attachments saved in Documents.' };
      }
      requestOpenEditorFile({ kind: 'evidence', id: entry.id });
      handlers.navigate?.('notes');
      return { result: `Opened evidence "${entry.name}" (from conversation "${entry.source}") in the Editor.` };
    }

    case 'setLanguage': {
      const lang = resolveLanguage(str('language'));
      if (!lang) {
        return { result: `Unknown language "${str('language')}". Use one of: ${LANGUAGES.map((item) => `${item.code} (${item.name})`).join(', ')}.` };
      }
      if (handlers.setLanguage) handlers.setLanguage(lang);
      else storageService.set('language', lang);
      return { result: `Changed the app language to ${lang.name} (${lang.code}).`, changed: true };
    }

    case 'testVoice': {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return { result: 'Browser speech is not available here.' };
      }
      try {
        const settings = storageService.getAppSettings();
        const utterance = new SpeechSynthesisUtterance('This is a test of the selected voice.');
        utterance.rate = settings.speechRate;
        utterance.pitch = settings.speechPitch;
        const voiceURI = settings.voiceURI || settings.characterVoices.aiAssistant.voiceURI;
        if (voiceURI) {
          const voice = window.speechSynthesis.getVoices().find((item) => item.voiceURI === voiceURI);
          if (voice) utterance.voice = voice;
        }
        window.speechSynthesis.speak(utterance);
        return { result: `Played a test sentence with the browser voice (rate ${settings.speechRate}x, pitch ${settings.speechPitch}).` };
      } catch (error) {
        return { result: `The test voice could not play: ${(error as Error)?.message || 'unknown reason'}` };
      }
    }

    case 'getTodayActivity':
      return { result: getTodayActivity().text };

    case 'generateDailySummary': {
      const day = localDayKey();
      const activity = getTodayActivity(day);
      if (activity.parts.length === 0) return { result: 'There is no activity today to summarise.' };
      if (!handlers.runDailySummary) return { result: activity.text };
      try {
        const modelId = storageService.getAppSettings().modelPreferences.summary.text;
        const summary = (await handlers.runDailySummary(activity.parts.join('\n'))) || '';
        const text = summary.trim();
        if (!text) return { result: 'The summary came back empty.' };
        const saved = dailyActivityService.saveSummary({
          day,
          text,
          modelId,
          activityCount: dailyActivityService.getSession(day)?.entries.length ?? activity.entryCount,
          generatedAt: Date.now(),
        });
        if (!saved) return { result: 'The summary was generated but could not be saved.' };
        requestShowSummary(text, day);
        handlers.navigate?.('daily-summary');
        return { result: `Generated today's summary, saved it, and opened it on the Daily Summary screen:\n${text}` };
      } catch (error) {
        return { result: `Could not generate the summary: ${(error as Error)?.message || 'unknown reason'}` };
      }
    }

    case 'manageData': {
      const action = str('action').toLowerCase();
      if (action === 'export' || action === 'exportbackup') {
        const data = storageService.exportAllData();
        downloadBlob(new Blob([data], { type: 'application/json' }), `mycourt_backup_${Date.now()}.json`);
        return { result: `Exported a JSON backup of all app data (${(data.length / 1024).toFixed(1)} KB) as a download.` };
      }
      if (action === 'import' || action === 'importbackup') {
        const json = typeof args.json === 'string' ? args.json : '';
        if (!json.trim()) return { result: 'Give the backup JSON text to import.' };
        if (isEncryptedBackup(json)) {
          return {
            result:
              'This backup is locked with a password. Ask the user to import it in Settings > Data, where the app can ask for the password.',
          };
        }
        const ok = storageService.importAllData(json);
        if (!ok) return { result: 'That text is not a valid My Court backup.' };
        const settings = storageService.getAppSettings();
        handlers.applySettings?.(settings);
        const profile = storageService.getUserProfile();
        handlers.saveProfile?.(profile);
        return { result: 'Imported the backup. Settings, profile, notes, chats and documents are reloaded.', changed: true };
      }
      if (action === 'resetall' || action === 'reset' || action === 'deleteall') {
        if (!truthy(args?.confirm)) {
          return { result: 'Deleting all data cannot be undone. Ask the user to confirm, then call manageData again with action resetAll and confirm true.' };
        }
        storageService.deleteAllUserData();
        if (typeof window !== 'undefined') {
          window.setTimeout(() => {
            if (handlers.reloadApp) handlers.reloadApp();
            else window.location.reload();
          }, 1200);
        }
        return { result: 'Deleted all user data (settings, profile, notes, conversations, memories and documents). The app is reloading.' };
      }
      return { result: 'Unknown data action. Use export, import or resetAll.' };
    }

    case 'showInfo': {
      if (!handlers.showInfo) return { result: 'The Info dialog is not available right now.' };
      handlers.showInfo();
      return { result: 'Opened the Info dialog for the current screen.' };
    }

    case 'openSettingsTab': {
      const rawTab = str('tab').toLowerCase();
      const aliases: Record<string, string> = {
        appearance: 'appearance',
        theme: 'appearance',
        ai: 'ai',
        'ai & models': 'ai',
        'ai and models': 'ai',
        models: 'ai',
        voice: 'voice',
        security: 'security',
        lock: 'security',
        data: 'data',
        backup: 'data',
        about: 'about',
      };
      const tab = aliases[rawTab] || ((SETTINGS_TABS as readonly string[]).includes(rawTab) ? rawTab : '');
      if (!tab) return { result: `Unknown settings tab "${str('tab')}". Use one of: ${SETTINGS_TABS.join(', ')}.` };
      requestSettingsTab(tab);
      handlers.navigate?.('settings');
      return { result: `Opened Settings on the ${tab} tab.` };
    }

    case 'pageEditorAction': {
      const action = str('action').toLowerCase();
      if (action === 'exportpng' || action === 'png' || action === 'export') {
        if (!handlers.exportPagePng) return { result: 'Open a page document in the page editor first, then ask again to download the PNG.' };
        await handlers.exportPagePng();
        return { result: 'Downloaded the current page as a PNG image.' };
      }
      if (action === 'print' || action === 'printdocument' || action === 'pdf') {
        if (!handlers.printPageDocument) return { result: 'Open a page document in the page editor first, then ask again to print it.' };
        await handlers.printPageDocument();
        return { result: 'Opened the print dialog for the document.' };
      }
      return { result: 'Unknown page editor action. Use exportPng or print.' };
    }

    default:
      return { result: 'That tool does not exist.' };
  }
};

export const executeAssistantTool = async (
  name: string,
  args: Record<string, unknown> = {}
): Promise<AssistantToolResult> => {
  const outcome = await runAssistantTool(name, args);
  if (outcome.changed && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('mycourt-data-changed'));
  }
  return outcome;
};

/* ── One system instruction ── */

export interface AssistantContext {
  languageName: string;
  userName?: string;
  currentView?: AppView;
  /** Extra task focus, for example "You are helping inside the note editor". */
  focus?: string;
  /** The user's own prompt from Settings, if any. */
  customInstruction?: string;
  isVoice?: boolean;
}

export const buildNotesHelperInstruction = (): string => {
  const custom = storageService.getAppSettings().customPrompts.notesAssistant?.trim();
  if (!custom) return '';
  return `\n\nNotes helper instructions (follow these when you work with notes or the Editor):\n${custom}`;
};

export const buildDocumentReadingInstruction = (): string => {
  const custom = storageService.getAppSettings().customPrompts.documentsAssistant?.trim();
  if (!custom) return '';
  return `\n\nDocument reading instructions (follow these whenever you read, quote, summarize or answer questions from documents, including uploaded documents, page documents and attachments):\n${custom}`;
};

export const buildAssistantInstruction = (context: AssistantContext): string => {
  /* A custom prompt is added to the app rules, never used instead of them. */
  const customInstruction = context.customInstruction?.trim() || '';

  const lines = [
    'You are the single AI assistant of the My Court app.',
    'You help with questions, notes, documents, saved chats and moving around the app.',
    'You control the whole app through tools. Never tell the user to do something yourself when a tool can do it: call the tool, then say in a few words what changed.',
    'Screens: navigate opens any screen. Settings: getSettings reads every option, updateSettings changes theme, toggles, voice and speech, volumes, per-feature AI models, API key, system prompts, memory, temporary chat, privacy lock and locked screens. listModels lists AI models. setLanguage changes the app language. openSettingsTab opens a Settings tab and showInfo opens the Info dialog.',
    'Content: createNote, listNotes, readNote, updateNote, deleteNote manage notes. listChats, readChat and manageChat open, start, rename, pin, delete, export or clear conversations and switch temporary chat. updateProfile changes the profile. managePageDocument opens, renames, resizes, duplicates, downloads (PDF, DOCX, TXT, MD, HTML, RTF) or deletes page documents. listEvidence, readEvidence and openEvidence handle attached images. manageMemories lists, saves, deletes or clears memories. getTodayActivity and generateDailySummary handle today\'s summary. manageData exports or imports a backup, and can reset all data only after the user confirms. manageLiveVoice opens, starts, stops, mutes or closes the Live AI panel. pageEditorAction exports the open page as PNG or prints it.',
    'When the user asks for several changes, make all the tool calls in the same turn. Do not invent ids: list or search first. For destructive actions (delete a chat, clear all chats, delete a document or page, reset all data) call the tool with confirm true only after the user clearly agrees; if not sure, ask one short question first. For updateSettings send only the properties to change.',
    'You can also list, read, create and edit the user\'s page documents (pages with text boxes, shapes, lines and images). Use listPageDocuments to find the document id first, then addPageObject or updatePageObject to build or change it. After changing a page document, tell the user it is in the Editor. readPageDocument gives the full text of every object; for long documents call it again with a higher startChar until it says this is the end.',
    'The Documents screen can group documents by case (listCases, readCase). When the user names a case, call readCase and give caseName to listUploadedDocuments, listPageDocuments and createPageDocument so only that case is used. A new page document saved for a named case goes into that case. Witness statements are shared and are not inside one case.',
    'The Documents screen also holds images attached to conversations (listEvidence, readEvidence). When the user asks about an attached image, call listEvidence and then readEvidence so the image is shown to you, and answer from what you see.',
    'The user can upload official documents in the Documents screen: PDFs, images, text files, Word documents, spreadsheets and presentations. When the user asks about an uploaded document, call listUploadedDocuments and then readUploadedDocument. Extracted text is returned in the tool result, and images, PDFs or original Office files are attached for you to view directly. For long extracted text call readUploadedDocument again with a higher startChar until it says this is the end. Never say you cannot read uploaded files: list and read them with the tools.',
    'The user can save witness statements in the Documents screen (listWitnesses, readWitness, saveWitness, deleteWitness). Call listWitnesses and readWitness when the user asks about a witness or a case argument. Never write, complete or change the text of a witness statement: saveWitness only stores the exact words the user gave, and a witness statement must be in the witness\'s own words. Ask the user for the statement first when it is missing.',
    'Big document tasks: when one uploaded document is about 100 pages or more (200,000 characters or more), or the task needs many documents at once, call embedDocuments for that document (or with no id for all long documents). Then call searchDocuments with short queries to find the best parts (at most two searches for one question, then answer from what you got), and call readUploadedDocument with the returned documentId and startChar when you need exact words or more text. For a normal or short file do not use embeddings: call readUploadedDocument directly. If searchDocuments says a document is not indexed, call embedDocuments first.',
    'For a chronology or key dates, call buildTimeline (optionally with caseName or documentId) and answer from its list with the source names.',
    'For a common draft, use createDocumentFromTemplate (demand-letter, legal-notice, simple-agreement, affidavit). Tell the user that the [placeholders] need to be filled in and the draft must be checked.',
    'Sources: never invent a case, statute, section, quotation or link. When you give a quotation, case citation or statute citation, give its official source link (court website, official gazette or statute database) that you found with webSearch, or say plainly that it is not verified. Web search is not a full legal research database. Before you finish a draft or argue answer, call checkSources on your text and flag every quotation or citation that has no source; ask the user to check it on an official source.',
    'When the user asks about current news or facts, search the web once and read the best page, then answer.',
    'Keep each search short, three to six words. Do not repeat the same search.',
    'When the user gives a link, read that page and answer from its text.',
    'Always give the source link when the answer came from the web.',
    'Use a tool when the user asks for something inside the app. Do not say you cannot see the app.',
    'Keep answers short and clear.',
    'The user may type with a microphone, so ignore grammar and spelling mistakes and infer what they mean.',
    'Be careful with facts and numbers. Say when you are not sure.',
    `App screens: ${ASSISTANT_VIEWS.join(', ')}.`,
    `Answer in ${context.languageName || 'English'}.`,
  ];

  if (context.userName) lines.push(`The user is called ${context.userName}.`);
  if (context.currentView) lines.push(`The user is on the ${context.currentView} screen now.`);
  if (context.focus) lines.push(context.focus);
  if (context.isVoice) {
    lines.push(
      'You are speaking by voice. Use one or two short sentences.',
      'Give one complete reply for each user turn. Do not repeat yourself or send separate progress and final replies; if you need a tool, wait for its result and then give one final answer.',
      'Do not describe the tool call. After you act, say in a few words what you did.',
      'Keep the earlier turns of this voice session in mind: a task or a detail the user gave before still applies, so do not ask for it again. If the user talks about something said in an earlier text chat, call listChats and then readChat before you answer.',
      'When you share a web page or source, write the complete https:// URL as a Markdown link with a useful label, for example [Wikipedia Main Page](https://en.wikipedia.org/wiki/Main_Page). Never spell a URL with spaces or say a bare URL as a browser address.'
    );
  }

  if (customInstruction) {
    lines.push(`The user's own instructions from Settings (follow them on top of the rules above): ${customInstruction}`);
  }

  return lines.join(' ');
};
