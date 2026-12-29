import { GoogleGenAI, FunctionDeclaration, Modality } from '@google/genai';
import type { AppView, ChatMessage, UserProfile, AppSettings } from '../types';
import { MAX_HISTORY_MESSAGES, AI_RESPONSE_TIMEOUT, MAX_OUTPUT_TOKENS, REQUEST_WINDOW_MS, MAX_REQUESTS_PER_WINDOW, DEFAULT_MODEL_ID, DEFAULT_LIVE_MODEL_ID, EMBEDDING_MODEL_ID } from '../constants';
import { getAllModels, getEmbeddingModels, getModelById, getModelsFor } from './modelsService';
import { explainGeminiError } from './errorText';
import { searchWeb, readPage, linksIn, cleanQuery } from './webService';
import { storageService } from './localStorageService';
import { getApiKey, getApiKeyList, getActiveApiKeyName, onApiKeyChange, rotateApiKey } from '../config';
import { memoryService, saveMemoryTool, forgetMemoryTool } from './memoryService';
import { quotasService } from './quotasService';
import { ASSISTANT_TOOLS, buildAssistantInstruction, buildDocumentReadingInstruction, executeAssistantTool } from './assistantCore';
import type { AssistantToolResult } from './assistantCore';
import { getLocalModelConfig, isLocalModelReady, runLocalAssistantTurn } from './localAssistant';
import { localChat } from './localModelService';

export type ModelRole = 'global' | 'aiAssistant' | 'notes' | 'navigation' | 'summary' | 'liveVoice' | 'live';

export const getModelForRole = (role: ModelRole = 'aiAssistant', mode: 'text' | 'live' = 'text'): string => {
  const validateModel = (id: string | undefined): string | null => {
    if (!id) return null;
    const model = getModelById(id);
    if (!model) return null;
    if (mode === 'live' && !model.capabilities.live) return null;
    if (mode === 'text' && !model.capabilities.text) return null;
    return id;
  };
  try {
    const settings = storageService.getAppSettings();
    const preferences = settings.modelPreferences as Record<string, { text?: string; live?: string } | string | undefined>;
    /* One model for every task: chat, Editor and documents use the default text model.
       Daily Summary keeps its own model. Live AI uses live models only. */
    const key = role === 'live' ? 'liveVoice' : role === 'summary' ? 'summary' : 'global';
    const readPreference = (name: string): string | undefined => {
      const pref = preferences[name];
      if (typeof pref === 'string') return mode === 'text' ? pref : undefined;
      return pref && typeof pref === 'object' ? pref[mode] : undefined;
    };
    const selectedId: string | null = validateModel(readPreference(key)) || validateModel(readPreference('global'));
    const availableModelIds = getAllModels()
      .filter((m) => (mode === 'live' ? m.capabilities.live : m.capabilities.text))
      .map((m) => m.id);
    const fallbackId = mode === 'live' ? DEFAULT_LIVE_MODEL_ID : DEFAULT_MODEL_ID;
    /* If the chosen or default model is missing from the loaded list, use the first that fits. */
    const finalId =
      selectedId && availableModelIds.includes(selectedId)
        ? selectedId
        : availableModelIds[0] || fallbackId;
    return quotasService.getBestModel(finalId, availableModelIds);
  } catch {
    return mode === 'live' ? DEFAULT_LIVE_MODEL_ID : DEFAULT_MODEL_ID;
  }
};

/** Live models to try, best first: the chosen one, then the app fallback, then the rest. */
export const getLiveModelChain = (): string[] => {
  const preferred = getModelForRole('liveVoice', 'live');
  const all = getModelsFor('live').map((m) => m.id);
  return Array.from(new Set([preferred, DEFAULT_LIVE_MODEL_ID, ...all]));
};

export const getModelLabel = (modelId: string): string => {
  return getModelById(modelId)?.label || 'Gemini';
};

export const checkModelHealthPing = async (modelId: string): Promise<boolean> => {
  try {
    const key = getApiKey();
    if (!key) return false;
    const modelInfo = getModelById(modelId);
    if (modelInfo && !modelInfo.capabilities.text) {
      quotasService.recordUsage({ modelId, role: 'system', task: 'Live Ping', status: 'success' });
      return true;
    }
    const ai = getTextClient();
    await ai.models.generateContent({ model: modelId, contents: [{ role: 'user', parts: [{ text: '1' }] }], config: { maxOutputTokens: 1, systemInstruction: 'Respond only with 1.' } });
    quotasService.recordUsage({ modelId, role: 'system', task: 'Live Ping', status: 'success' });
    return true;
  } catch (error) {
    quotasService.reportError(modelId, error);
    return false;
  }
};

let _textClientInstance: GoogleGenAI | null = null;

const createAiClient = () => new GoogleGenAI({ apiKey: getApiKey(), apiVersion: 'v1beta' });

export const getTextClient = () => {
  if (!_textClientInstance) _textClientInstance = createAiClient();
  return _textClientInstance;
};

export const resetAiClients = () => {
  _textClientInstance = null;

  resetGeminiRateLimitState();
  quotasService.reset();
};
onApiKeyChange(() => resetAiClients());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One request at a time, and no more than MAX_REQUESTS_PER_WINDOW in a
 * sliding window. This allows short bursts and still stays inside the API
 * rate limit, instead of a fixed pause before every single call.
 */
class ThrottledQueue {
  private queue: Promise<void> = Promise.resolve();
  private recentRequests: number[] = [];
  constructor(private maxRequests = MAX_REQUESTS_PER_WINDOW, private windowMs = REQUEST_WINDOW_MS) {}
  async wait() {
    await this.queue;
    let releaseLock: () => void = () => {};
    this.queue = new Promise((resolve) => {
      releaseLock = resolve;
    });
    for (;;) {
      const now = Date.now();
      this.recentRequests = this.recentRequests.filter((at) => now - at < this.windowMs);
      if (this.recentRequests.length < this.maxRequests) {
        this.recentRequests.push(now);
        break;
      }
      await sleep(this.recentRequests[0] + this.windowMs - now + 50);
    }
    return { release: () => releaseLock() };
  }
  reset() {
    this.queue = Promise.resolve();
    this.recentRequests = [];
  }
}

let global429CooldownUntil = 0;
const globalQueue = new ThrottledQueue();
/* Embedding requests have their own Gemini limits, so they do not wait behind chat requests. */
const EMBED_REQUESTS_PER_WINDOW = 60;
const embedQueue = new ThrottledQueue(EMBED_REQUESTS_PER_WINDOW);
export const resetGeminiRateLimitState = () => {
  global429CooldownUntil = 0;
  globalQueue.reset();
  embedQueue.reset();
};

const checkGlobalCooldown = async () => {
  const now = Date.now();
  if (now < global429CooldownUntil) await sleep(global429CooldownUntil - now);
};

const getFriendlyErrorMessage = (error: unknown, context: string): string => {
  void context;
  return explainGeminiError(error, 'text');
};

const getNextTextFallbackModel = (currentModel: string, triedModels?: Set<string>): string | null => {
  return (
    getModelsFor('text')
      .map((model) => model.id)
      .find((id) => id !== currentModel && !triedModels?.has(id)) || null
  );
};

async function callGeminiWithRetry<T>(operation: (model?: string) => Promise<T>, role: ModelRole = 'global', maxRetries = 3, initialDelay = 1000, initialModel?: string): Promise<T> {
  await checkGlobalCooldown();
  const lock = await globalQueue.wait();
  try {
    let lastError: unknown;
    let currentModel = initialModel || getModelForRole(role);
    const triedModels = new Set<string>();
    /* Each named API key gets one turn per request before the error is final. */
    let keyTries = 0;
    for (let i = 0; i < maxRetries; i++) {
      await checkGlobalCooldown();
      try {
        const result = await operation(currentModel);
        quotasService.recordUsage({ modelId: currentModel, role, task: operation.name || 'API Call', status: 'success' });
        return result;
      } catch (error: any) {
        lastError = error;
        triedModels.add(currentModel);
        const msg = error?.message || '';
        const isRateLimit = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');
        const isMissingModel = msg.includes('404') && (msg.includes('not found for API version') || msg.includes('NOT_FOUND'));
        const isServerBusy = /\b(500|502|503|504)\b|UNAVAILABLE|overload|high demand|internal error|abort|timed out|timeout/i.test(msg);
        const isKeyProblem = /\b(401|403)\b|API key|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED|invalid key|leaked/i.test(msg);
        quotasService.reportError(currentModel, error);
        /* Bad or used-up key: switch to the next named key at once. */
        if ((isKeyProblem || isRateLimit) && keyTries < getApiKeyList().length) {
          const nextName = rotateApiKey();
          if (nextName) {
            keyTries++;
            /* This attempt does not use up a model retry. */
            if (i > 0) i--;
            console.warn(`API key switch: now using "${nextName}" (${getActiveApiKeyName()}) after: ${msg.slice(0, 120)}`);
            continue;
          }
        }
        if (i < maxRetries - 1 && (isMissingModel || isServerBusy)) {
          /* A retired or overloaded model: try the next one at once. */
          const fallbackModel = getNextTextFallbackModel(currentModel, triedModels);
          if (fallbackModel) {
            currentModel = fallbackModel;
            continue;
          }
        }
        if (isRateLimit && i < maxRetries - 1) {
          if (msg.includes('limit: 0') || msg.includes('per_day')) {
            throw new Error(getFriendlyErrorMessage(error, role));
          }
          /* A refused quota is often per model: try another model at once. */
          const nextModel = getNextTextFallbackModel(currentModel, triedModels);
          if (nextModel) {
            currentModel = nextModel;
            continue;
          }
          global429CooldownUntil = Date.now() + 30000 * (i + 1);
          const delay = initialDelay * Math.pow(2, i);
          await sleep(delay);
          continue;
        }
        throw new Error(getFriendlyErrorMessage(error, role));
      }
    }
    throw new Error(getFriendlyErrorMessage(lastError, role));
  } finally {
    lock.release();
  }
}

const pruneChatHistory = (messages: ChatMessage[]): ChatMessage[] => {
  return messages.slice(-MAX_HISTORY_MESSAGES);
};

const tryParseJsonModelOutput = <T>(text: string): T | null => {
  try {
    const cleaned = text.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
};

const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timeout`)), ms)),
  ]);
};

/* ── Tools ── */

/* ── Chat ── */
export const generateAiAssistantResponse = async (
  history: ChatMessage[],
  systemInstruction: string,
  conversationLanguageCode: string,
  userProfile?: UserProfile,
  notes?: unknown[],
  tools?: FunctionDeclaration[]
): Promise<{ text: string; languageChanged: boolean; newSpokenLangCode: string | null; action?: { type: string; payload: string } }> => {
  return callGeminiWithRetry(async (model) => {
    const ai = getTextClient();
    let finalSystemInstruction = systemInstruction;
    if (userProfile) finalSystemInstruction += `\nUser: ${userProfile.name}.`;
    const optimizedHistory = pruneChatHistory(history);
    const contents = optimizedHistory.map((msg) => ({
      role: msg.role,
      parts: [
        ...(msg.attachment?.data ? [{ inlineData: { mimeType: msg.attachment.mimeType, data: msg.attachment.data } }] : []),
        { text: msg.content || ' ' },
      ],
    }));
    if (contents.length > 0 && contents[contents.length - 1].role === 'model') {
      contents.push({ role: 'user', parts: [{ text: 'Please continue.' }] });
    }
    const settings = storageService.getAppSettings();
    if (settings.isMemoryEnabled) {
      const category: 'assistant' | 'notes' = systemInstruction.toLowerCase().includes('notes') ? 'notes' : 'assistant';
      finalSystemInstruction += memoryService.formatMemoriesForPrompt(category);
    }
    const allTools: FunctionDeclaration[] = [];
    if (settings.isMemoryEnabled && !settings.isTemporaryChat) allTools.push(saveMemoryTool, forgetMemoryTool);
    if (tools) allTools.push(...tools);
    const response = await ai.models.generateContent({
      model: model || DEFAULT_MODEL_ID,
      contents,
      config: { systemInstruction: finalSystemInstruction, tools: allTools.length > 0 ? [{ functionDeclarations: allTools }] : undefined },
    });
    let action: { type: string; payload: string } | undefined;
    const fc = (response as any)?.candidates?.[0]?.content?.parts?.find((p: any) => p.functionCall)?.functionCall;
    if (fc) {
      const { name, args } = fc;
      action = { type: name, payload: args?.payload || args?.query || args?.text || args?.reason || args?.witnessName || args?.view || '' };
    }
    return { text: response.text || '', languageChanged: false, newSpokenLangCode: null, action };
  }, 'aiAssistant');
};

export const generateAiAssistantResponseStream = async (
  history: ChatMessage[],
  systemInstruction: string,
  onChunk: (text: string) => void,
  conversationLanguageCode: string,
  userProfile?: UserProfile,
  tools?: FunctionDeclaration[]
): Promise<{ text: string; action?: { type: string; payload: string; args?: Record<string, any> } }> => {
  return callGeminiWithRetry(async (model) => {
    const ai = getTextClient();
    let finalSystemInstruction = systemInstruction;
    if (userProfile) finalSystemInstruction += `\nUser: ${userProfile.name}.`;
    const optimizedHistory = pruneChatHistory(history);
    const contents = optimizedHistory.map((msg) => {
      const parts: any[] = [];
      if (msg.attachment?.data) parts.push({ inlineData: { mimeType: msg.attachment.mimeType, data: msg.attachment.data } });
      parts.push({ text: msg.content || ' ' });
      return { role: msg.role, parts };
    });
    if (contents.length > 0 && contents[contents.length - 1].role === 'model') {
      contents.push({ role: 'user', parts: [{ text: 'Please continue.' }] });
    }
    const settings = storageService.getAppSettings();
    if (settings.isMemoryEnabled) {
      const category: 'assistant' | 'notes' = systemInstruction.toLowerCase().includes('notes') ? 'notes' : 'assistant';
      finalSystemInstruction += memoryService.formatMemoriesForPrompt(category);
    }
    const allTools: FunctionDeclaration[] = [];
    if (settings.isMemoryEnabled && !settings.isTemporaryChat) allTools.push(saveMemoryTool, forgetMemoryTool);
    if (tools) allTools.push(...tools);
    const stream = await ai.models.generateContentStream({ model: model || DEFAULT_MODEL_ID, contents, config: { systemInstruction: finalSystemInstruction, tools: allTools.length > 0 ? [{ functionDeclarations: allTools }] : undefined, maxOutputTokens: MAX_OUTPUT_TOKENS } });
    let fullText = '';
    let functionCall: any = null;
    for await (const chunk of stream) {
      const parts = (chunk as any)?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part.text) {
          const clean = part.text.trim();
          if ((clean.startsWith('**') && clean.endsWith('**') && clean.length > 3) || (clean.startsWith('[') && clean.endsWith(']') && clean.length > 3)) continue;
          fullText += part.text;
          onChunk(part.text);
        }
        if (part.functionCall) functionCall = part.functionCall;
      }
    }
    let action: { type: string; payload: string; args?: Record<string, any> } | undefined;
    if (functionCall) {
      const { name, args } = functionCall;
      action = { type: name, payload: args?.payload || args?.witnessName || args?.question || args?.reason || args?.query || args?.view || args?.text || '', args };
    }
    return { text: fullText, action };
  }, 'aiAssistant');
};

/* ── One assistant for every screen ── */
/** Short status words for the chat bubble while a tool runs. */
const TOOL_STATUS: Record<string, string> = {
  embedDocuments: 'Indexing documents…',
  searchDocuments: 'Searching documents…',
  listUploadedDocuments: 'Reading documents…',
  readUploadedDocument: 'Reading documents…',
  listEvidence: 'Reading attachments…',
  readEvidence: 'Reading attachments…',
  openEvidence: 'Reading attachments…',
  listPageDocuments: 'Reading documents…',
  readPageDocument: 'Reading documents…',
  listChats: 'Reading your chats…',
  readChat: 'Reading your chats…',
  listNotes: 'Reading your notes…',
  readNote: 'Reading your notes…',
  searchApp: 'Searching your app…',
  webSearch: 'Reading the web…',
  webFetch: 'Reading the web…',
  getProfile: 'Reading your profile…',
  getSettings: 'Reading settings…',
  getTodayActivity: 'Reading your activity…',
  listModels: 'Reading the model list…',
  updateSettings: 'Changing settings…',
  createPageDocument: 'Creating a document…',
  editPageDocumentPages: 'Editing a document…',
  addPageObject: 'Creating a document…',
  updatePageObject: 'Editing a document…',
  deletePageObject: 'Editing a document…',
  pageEditorAction: 'Editing a document…',
  managePageDocument: 'Editing a document…',
  createNote: 'Writing a note…',
  appendToNote: 'Writing a note…',
  updateNote: 'Writing a note…',
  deleteNote: 'Editing a note…',
  manageMemories: 'Updating memories…',
  manageChat: 'Updating chats…',
  manageData: 'Updating data…',
  generateDailySummary: 'Writing the daily summary…',
  updateProfile: 'Updating your profile…',
  navigateApp: 'Opening a screen…',
  openSettingsTab: 'Opening settings…',
  setLanguage: 'Changing the language…',
  save_memory: 'Saving a memory…',
  forget_memory: 'Saving a memory…',
};

const statusForTool = (name: string): string => TOOL_STATUS[name] || 'Working…';

/** The embedding model chosen in Settings, checked against the loaded model list. */
export const getEmbeddingModelId = (): string => {
  try {
    const chosen = storageService.getAppSettings().embeddingModel;
    const ids = getEmbeddingModels().map((model) => model.id);
    return chosen && ids.includes(chosen) ? chosen : ids[0] || EMBEDDING_MODEL_ID;
  } catch {
    return EMBEDDING_MODEL_ID;
  }
};

export interface AssistantTurnOptions {
  history: ChatMessage[];
  onChunk?: (text: string) => void;
  /** Short words for the chat bubble while the assistant works, for example "Reading documents…". */
  onStatus?: (text: string) => void;
  languageCode: string;
  languageName: string;
  userProfile?: UserProfile | null;
  currentView?: AppView;
  focus?: string;
  customInstruction?: string;
  isVoice?: boolean;
  maxRounds?: number;
  modelRole?: ModelRole;
}

export interface AssistantTurnResult {
  text: string;
  /** Short notes about the tools that ran. */
  actions: string[];
}

/**
 * One assistant turn: same instruction and same tools for chat, notes and voice.
 * Tools run here, so one screen never needs its own copy of the logic.
 */
export const runAssistantTurn = async (options: AssistantTurnOptions): Promise<AssistantTurnResult> => {
  const { history, onChunk, onStatus, languageName, userProfile, currentView, focus, customInstruction, isVoice, maxRounds, modelRole } = options;
  onStatus?.('Thinking…');
  const settings = storageService.getAppSettings();
  /* A message with a file attached is document reading: the default model reads it. */
  const hasAttachment = Boolean([...history].reverse().find((message) => message.role === 'user')?.attachment);
  let activeRole: ModelRole = hasAttachment ? 'global' : modelRole || (currentView === 'notes' ? 'notes' : 'aiAssistant');

  let instruction = buildAssistantInstruction({
    languageName,
    userName: userProfile?.name,
    currentView,
    focus,
    customInstruction,
    isVoice,
  });
  if (settings.isMemoryEnabled) instruction += memoryService.formatMemoriesForPrompt('assistant');
  instruction += buildDocumentReadingInstruction();

  /* Our own web reading: get the page or the search results before the model answers. */
  const latestUserText = [...history].reverse().find((message) => message.role === 'user')?.content || '';
  const wantsWeb =
    /search the web|web search|on the (web|internet)|internet|news|latest|recent|current|today|headline|what happened|look up/i.test(latestUserText) ||
    linksIn(latestUserText).length > 0;
  const webReady = Boolean(latestUserText && wantsWeb && !isVoice);
  if (webReady) {
    onStatus?.('Reading the web…');
    const links = linksIn(latestUserText);
    try {
      if (links.length > 0) {
        const page = await readPage(links[0]);
        instruction += `\n\nPage read from the web just now (${page.url}):\n${page.title}\n${page.text.slice(0, 3000)}\nUse this page and give its link.`;
      } else {
        const results = await searchWeb(cleanQuery(latestUserText) || latestUserText, 3);
        instruction += `\n\nWeb results read just now:\n${results
          .map((item, index) => `${index + 1}. ${item.title}\n${item.url}\n${item.snippet}`)
          .join('\n\n')}\nUse these results and give the best link.`;
        try {
          const page = await readPage(results[0].url);
          instruction += `\n\nText of ${results[0].url}:\n${page.text.slice(0, 2500)}`;
        } catch {
          /* the search results alone are enough */
        }
      }
      instruction += '\nThe web information is above. Answer from it now. You have no web tools in this turn, so do not ask for a search.';
    } catch (error) {
      instruction += `\n\nWeb note: ${(error as Error)?.message || 'the web could not be read'}\nAnswer from your own knowledge and say the web could not be read.`;
    }
  }

  /* When the web text is already in the prompt, the model does not need the web tools. */
  const tools: FunctionDeclaration[] = webReady
    ? ASSISTANT_TOOLS.filter((declaration) => declaration.name !== 'webSearch' && declaration.name !== 'webFetch')
    : [...ASSISTANT_TOOLS];
  if (settings.isMemoryEnabled && !settings.isTemporaryChat) tools.push(saveMemoryTool, forgetMemoryTool);

  const contents: any[] = history.map((msg) => {
    const parts: any[] = [];
    if (msg.attachment?.data) parts.push({ inlineData: { mimeType: msg.attachment.mimeType, data: msg.attachment.data } });
    parts.push({ text: msg.content || ' ' });
    return { role: msg.role, parts };
  });
  if (contents.length > 0 && contents[contents.length - 1].role === 'model') {
    contents.push({ role: 'user', parts: [{ text: 'Please continue.' }] });
  }

  /* The user chose a local model: the same instruction and tools go to that server. */
  if (isLocalModelReady()) {
    return runLocalAssistantTurn({ history, instruction, onChunk, onStatus, maxRounds });
  }

  const actions: string[] = [];
  let fullText = '';
  const rounds = maxRounds ?? 4;

  const runTool = async (call: any): Promise<AssistantToolResult> => {
    const name = String(call?.name || '');
    const args = (call?.args || {}) as Record<string, unknown>;
    try {
      if (name === 'save_memory') {
        memoryService.saveMemory('assistant', String(args.content || ''), args.context ? String(args.context) : undefined);
        return { result: 'Memory saved.' };
      }
      if (name === 'forget_memory') {
        const done = memoryService.forgetMemory('assistant', String(args.query || ''));
        return { result: done.success ? 'Memory forgotten.' : 'No matching memory found.' };
      }
      return await executeAssistantTool(name, args);
    } catch (e) {
      void e;
      return { result: 'The app tool did not work. Tell the user to try again.' };
    }
  };

  const runRound = async (retries: number, withTools = true, roundTools: FunctionDeclaration[] = tools) => {
    return callGeminiWithRetry(
      async (model) => {
        const ai = getTextClient();
        /* Stop a model that sends nothing, so another model can answer. */
        const controller = new AbortController();
        let idleTimer: ReturnType<typeof setTimeout> = setTimeout(() => controller.abort(), AI_RESPONSE_TIMEOUT);
        const totalTimer: ReturnType<typeof setTimeout> = setTimeout(() => controller.abort(), 120000);
        const resetIdle = () => {
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => controller.abort(), AI_RESPONSE_TIMEOUT);
        };
        try {
          const stream = await ai.models.generateContentStream({
            model: model || DEFAULT_MODEL_ID,
            contents,
            config: {
              systemInstruction: instruction,
              /* App tools, including our own web search and page reader. */
              tools: withTools && roundTools.length > 0 ? [{ functionDeclarations: roundTools }] : undefined,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              abortSignal: controller.signal,
            },
          });
          let roundText = '';
          const modelParts: any[] = [];
          for await (const chunk of stream) {
            resetIdle();
            const parts = (chunk as any)?.candidates?.[0]?.content?.parts || [];
            for (const part of parts) {
              if (part.text) {
                roundText += part.text;
                onChunk?.(part.text);
              }
              if (part.functionCall) {
                modelParts.push({
                  functionCall: part.functionCall,
                  ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
                });
              }
            }
          }
          return { roundText, modelParts };
        } finally {
          clearTimeout(idleTimer);
          clearTimeout(totalTimer);
        }
      },
      activeRole,
      retries,
      1000
    );
  };

  let usedTools = false;
  let webUsed = false;
  for (let round = 0; round < rounds; round += 1) {
    /* Once the web is read, drop the web tools so the model answers instead of searching again. */
    const roundTools = webUsed
      ? tools.filter((declaration) => declaration.name !== 'webSearch' && declaration.name !== 'webFetch')
      : tools;
    const step = await runRound(3, true, roundTools);
    usedTools = usedTools || step.modelParts.length > 0;

    fullText += step.roundText;
    if (step.modelParts.length === 0) break;

    /* Gemini 3 models need each thought signature back with its call; parallel calls stay in one model turn. */
    contents.push({ role: 'model', parts: step.modelParts });

    const responseParts: any[] = [];
    for (const modelPart of step.modelParts) {
      const call = modelPart.functionCall;
      const isWebCall = call.name === 'webSearch' || call.name === 'webFetch';
      onStatus?.(statusForTool(String(call.name || '')));
      let outcome: AssistantToolResult;
      if (webUsed && isWebCall) {
        /* Some models keep calling the web tool even after it was taken away. Refuse and push them to answer. */
        outcome = { result: 'The web tools are off for this turn because the web information is already above. Answer from that information now and give the source link.' };
      } else {
        outcome = await runTool(call);
        actions.push(`${call.name}: ${outcome.result.split('\n')[0]}`);
        /* Reading an uploaded document is document reading: the rest of the turn uses the default model. */
        if (['readUploadedDocument', 'listUploadedDocuments', 'embedDocuments', 'searchDocuments'].includes(call.name)) activeRole = 'global';
      }
      if (isWebCall && !webUsed) {
        webUsed = true;
        instruction += '\nThe web information above comes from a live web read. Answer from it now and give the source link. You have no web tools in this turn, so do not ask for a search.';
      }
      /* Gemini 3 models match the answer to the call by its id. */
      responseParts.push({
        functionResponse: {
          ...(call.id ? { id: call.id } : {}),
          name: call.name,
          response: { result: outcome.result },
          ...(outcome.images && outcome.images.length > 0
            ? { parts: outcome.images.map((image) => ({ inlineData: { mimeType: image.mimeType, data: image.data } })) }
            : {}),
        },
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  if (usedTools) onStatus?.('Writing the answer…');

  /* The model called tools but wrote nothing: ask once more with no tools, so the user gets an answer. */
  if (!fullText.trim() && usedTools) {
    const closing = await runRound(2, false);
    fullText += closing.roundText;
  }
  /* Many tool rounds can end with no text. Ask once without tools, so the user never gets an empty reply. */
  if (!fullText.trim() && usedTools) {
    fullText += await callGeminiWithRetry(
      async (model) => {
        const ai = getTextClient();
        const response = await ai.models.generateContent({
          model: model || DEFAULT_MODEL_ID,
          contents,
          config: { systemInstruction: instruction, maxOutputTokens: MAX_OUTPUT_TOKENS },
        });
        return response.text || '';
      },
      activeRole,
      2,
      1500
    );
  }

  return { text: fullText, actions };
};

export const generateDailySummary = async (events: string): Promise<string> => {
  if (isLocalModelReady()) {
    try {
      const result = await localChat(getLocalModelConfig(), [
        { role: 'system', content: 'You write short daily summaries. Use simple words and short sentences.' },
        { role: 'user', content: `Summarize activities: ${events}` },
      ]);
      if (result.text) return result.text;
    } catch {
      /* the local server is off: use Gemini below */
    }
  }
  return callGeminiWithRetry(async (model) => {
    const ai = getTextClient();
    const response = await withTimeout(ai.models.generateContent({ model: model || DEFAULT_MODEL_ID, contents: [{ parts: [{ text: `Summarize activities: ${events}` }] }] }), AI_RESPONSE_TIMEOUT, 'daily');
    return response.text || 'Summary failed.';
  }, 'summary');
};

/* ── Translation / language ── */
export const translateText = async (text: string, targetLanguageCode: string, sourceLanguageCode: string): Promise<string> => {
  try {
    const input = text?.trim();
    if (!input) return text;
    const normalizeLang = (code: string) => (code || '').toLowerCase().split('-')[0];
    const target = normalizeLang(targetLanguageCode);
    const source = normalizeLang(sourceLanguageCode);
    if (target && source && source !== 'auto' && source === target) return text;
    const ai = getTextClient();
    const response = await callGeminiWithRetry((model) => ai.models.generateContent({ model: model || DEFAULT_MODEL_ID, contents: [{ parts: [{ text: `Translate to ${targetLanguageCode}: ${input}` }] }] }), 'navigation', 2, 2000);
    return response.text?.trim() || text;
  } catch {
    return text;
  }
};

export const transliterateText = async (text: string, languageCode: string): Promise<string> => {
  try {
    const ai = getTextClient();
    const response = await callGeminiWithRetry((model) => ai.models.generateContent({ model: model || DEFAULT_MODEL_ID, contents: [{ parts: [{ text: `Transliterate to Latin script (${languageCode}): ${text}` }] }] }), 'navigation', 1, 1500);
    return response.text?.trim() || text;
  } catch {
    return text;
  }
};

export const getPhoneticSpelling = async (text: string, languageCode: string): Promise<string> => {
  try {
    const ai = getTextClient();
    const response = await callGeminiWithRetry((model) => ai.models.generateContent({ model: model || DEFAULT_MODEL_ID, contents: [{ parts: [{ text: `Give the IPA phonetic spelling for: ${text} (language ${languageCode})` }] }] }), 'navigation', 1, 1500);
    return response.text?.trim() || '';
  } catch {
    return '';
  }
};

/* ── TTS ── */
const TTS_LANGUAGE_CODES: Record<string, string> = {
  en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', hi: 'hi-IN', bn: 'bn-IN', 'hi-ur': 'hi-ur',
};
let ttsQueue: Promise<void> = Promise.resolve();
const enqueueTts = <T>(task: () => Promise<T>): Promise<T> => {
  const run = ttsQueue.then(task, task);
  ttsQueue = run.then(() => undefined, () => undefined);
  return run;
};

export const generateAudioTts = async (text: string, voiceName = 'Charon', audioLanguageCode?: string): Promise<{ data: string; mimeType: string; translatedText?: string } | null> => {
  let textToSpeak = text;
  const needsTtsTranslation = audioLanguageCode && audioLanguageCode !== 'en' && audioLanguageCode !== 'hinglish';
  if (needsTtsTranslation) {
    textToSpeak = await translateText(text, audioLanguageCode, 'auto');
  }
  const TTS_MODEL = 'models/gemini-2.5-flash-preview-tts';
  const MAX_TTS_CHARS = 5000;
  return enqueueTts(async () => {
    const ai = getTextClient();
    const truncatedText = textToSpeak.length > MAX_TTS_CHARS ? textToSpeak.substring(0, MAX_TTS_CHARS) + '...' : textToSpeak;
    const speechConfig: any = { voiceConfig: { prebuiltVoiceConfig: { voiceName } } };
    if (audioLanguageCode && TTS_LANGUAGE_CODES[audioLanguageCode]) speechConfig.languageCode = TTS_LANGUAGE_CODES[audioLanguageCode];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const response = await ai.models.generateContent({ model: TTS_MODEL, contents: [{ parts: [{ text: truncatedText }] }], config: { responseModalities: [Modality.AUDIO], speechConfig } });
        const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const data = inlineData?.data || null;
        const mimeType = inlineData?.mimeType || 'audio/pcm;rate=24000';
        if (data) {
          quotasService.recordUsage({ modelId: TTS_MODEL, role: 'tts', task: 'Text-to-Speech', status: 'success' });
          return { data, mimeType, translatedText: textToSpeak !== text ? textToSpeak : undefined };
        }
      } catch {
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
    quotasService.reportError(TTS_MODEL, new Error('TTS failed after 3 attempts'));
    return null;
  });
};

/* ── Config JSON ── */
export const generateSettingsJSON = async (description: string, languageCode: string): Promise<Partial<AppSettings> | null> => {
  return callGeminiWithRetry(async (model) => {
    const ai = getTextClient();
    const response = await withTimeout(
      ai.models.generateContent({
        model: model || DEFAULT_MODEL_ID,
        contents: [{ parts: [{ text: `Based on this description, generate only JSON for Partial AppSettings (theme, ttsSpokenLanguage, speechRecognitionLanguage, isTtsEnabled, isVoiceCommandsEnabled, speechRate, speechPitch, volumes, isLockEnabled, useGlobalPassword, isFloatingVoiceChatEnabled, isFloatingAiAutoStartEnabled, isAutoSpeakLiveTranscriptEnabled, isLiveBotSoundEnabled). Description: "${description}". Language: ${languageCode}` }] }],
        config: { responseMimeType: 'application/json' },
      }),
      15000,
      'settingsJSON'
    );
    return tryParseJsonModelOutput<Partial<AppSettings>>(response.text || '');
  });
};

/**
 * Turn text into numbers (embeddings) with the Gemini embedding model.
 * Documents use RETRIEVAL_DOCUMENT and a search question uses RETRIEVAL_QUERY,
 * because that pair gives the best match.
 */
export const embedTexts = async (texts: string[], kind: 'document' | 'query' = 'document'): Promise<number[][]> => {
  if (texts.length === 0) return [];
  const model = getEmbeddingModelId();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const lock = await embedQueue.wait();
    try {
      const ai = getTextClient();
      const response = await ai.models.embedContent({
        model,
        contents: texts,
        config: {
          taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
          outputDimensionality: 768,
        },
      });
      const vectors = (response.embeddings || []).map((item) => item.values || []);
      if (vectors.length !== texts.length || vectors.some((vector) => vector.length === 0)) {
        throw new Error('The embedding model returned no numbers.');
      }
      quotasService.recordUsage({ modelId: model, role: 'aiAssistant', task: 'Embedding', status: 'success' });
      return vectors;
    } catch (error) {
      lastError = error;
      quotasService.reportError(model, error);
      const text = String((error as Error)?.message || error);
      const isQuota = /429|RESOURCE_EXHAUSTED|quota/i.test(text);
      const isMissing = /404|NOT_FOUND|not found/i.test(text);
      if (!isQuota && !isMissing) throw new Error(explainGeminiError(error, 'text'));
    } finally {
      lock.release();
    }
    /* The free tier limit per minute: wait a little, then try the same request once more. */
    await sleep(4000);
  }
  throw new Error(explainGeminiError(lastError, 'text'));
};

export const splitTextIntoChunks = (text: string, maxChars = 5000): string[] => {
  const chunks: string[] = [];
  /* A long run with no full stop still has to be cut, or the speech gets too much text at once. */
  const pushWithinLimit = (value: string) => {
    let rest = value;
    while (rest.length > maxChars) {
      chunks.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    if (rest) chunks.push(rest);
  };
  let current = '';
  for (const sentence of text.match(/[^.!?]+[.!?]+/g) || [text]) {
    if ((current + sentence).length > maxChars) {
      if (current) chunks.push(current);
      current = '';
      if (sentence.length > maxChars) pushWithinLimit(sentence);
      else current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current) pushWithinLimit(current);
  return chunks;
};

export const languageNameToCodeMap: Record<string, string> = {
  English: 'en-US', Spanish: 'es-ES', French: 'fr-FR', German: 'de-DE', Hindi: 'hi-IN', Bengali: 'bn-IN', 'Modern Hindi (Hindi-Urdu)': 'hi-ur',
};
