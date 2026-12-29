/**
 * One assistant turn on the user's own local model.
 *
 * It uses the same instruction and the same app tools as the Gemini turn, so
 * Chat, Notes and the Editor behave the same way. Only the model server changes.
 */
import type { ChatMessage } from '../types';
import { storageService } from './localStorageService';
import { memoryService, saveMemoryTool, forgetMemoryTool } from './memoryService';
import { ASSISTANT_TOOLS, executeAssistantTool } from './assistantCore';
import type { AssistantToolResult } from './assistantCore';
import { localChat, localChatStream } from './localModelService';
import type { LocalChatMessage, LocalModelConfig, LocalToolSpec } from './localModelService';

export interface LocalTurnOptions {
  history: ChatMessage[];
  /** The full system instruction, already built by the caller. */
  instruction: string;
  onChunk?: (text: string) => void;
  onStatus?: (text: string) => void;
  maxRounds?: number;
}

export interface LocalTurnResult {
  text: string;
  actions: string[];
}

/** True when the user turned on a local model and gave it a model name. */
export const isLocalModelReady = (): boolean => {
  try {
    const local = storageService.getAppSettings().localModel;
    return Boolean(local?.enabled && String(local.model || '').trim());
  } catch {
    return false;
  }
};

/** The saved local server settings, in the shape the adapter needs. */
export const getLocalModelConfig = (): LocalModelConfig => {
  const local = storageService.getAppSettings().localModel;
  return {
    baseUrl: local.baseUrl,
    model: String(local.model || '').trim(),
    apiKey: String(local.apiKey || '').trim() || undefined,
  };
};

/** Google's schema type words are upper case; the OpenAI format wants lower case. */
const toJsonSchema = (schema: unknown): Record<string, unknown> => {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const source = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (source.type) out.type = String(source.type).toLowerCase();
  if (source.description) out.description = source.description;
  if (source.enum) out.enum = source.enum;
  if (source.items) out.items = toJsonSchema(source.items);
  if (source.properties && typeof source.properties === 'object') {
    out.properties = Object.fromEntries(
      Object.entries(source.properties as Record<string, unknown>).map(([name, value]) => [name, toJsonSchema(value)]),
    );
  }
  if (source.required) out.required = source.required;
  return out;
};

/** The app tools, in the shape a local server understands. */
const toolSpecs = (withMemory: boolean): LocalToolSpec[] => {
  const declarations = withMemory ? [...ASSISTANT_TOOLS, saveMemoryTool, forgetMemoryTool] : [...ASSISTANT_TOOLS];
  return declarations.map((declaration) => ({
    name: String(declaration.name || ''),
    description: String(declaration.description || ''),
    parameters: toJsonSchema(declaration.parameters),
  }));
};

/** The chat history as plain messages. Images are left out: most local models take text only. */
const historyToMessages = (history: ChatMessage[]): LocalChatMessage[] =>
  history
    .filter((message) => message.role === 'user' || message.role === 'model')
    .map((message) => ({
      role: message.role === 'model' ? ('assistant' as const) : ('user' as const),
      content: message.content || ' ',
    }));

/** Run one app tool, including the two memory tools. */
const runTool = async (name: string, args: Record<string, unknown>): Promise<AssistantToolResult> => {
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
  } catch {
    return { result: 'The app tool did not work. Tell the user to try again.' };
  }
};

/** One assistant turn on the local model, with the same tools as the Gemini turn. */
export const runLocalAssistantTurn = async (options: LocalTurnOptions): Promise<LocalTurnResult> => {
  const { history, instruction, onChunk, onStatus, maxRounds } = options;
  const config = getLocalModelConfig();
  const settings = storageService.getAppSettings();
  const withMemory = Boolean(settings.isMemoryEnabled && !settings.isTemporaryChat);
  const tools = toolSpecs(withMemory);
  const messages: LocalChatMessage[] = [{ role: 'system', content: instruction }, ...historyToMessages(history)];
  if (messages[messages.length - 1]?.role === 'assistant') {
    messages.push({ role: 'user', content: 'Please continue.' });
  }

  const actions: string[] = [];
  let fullText = '';
  const rounds = maxRounds ?? 4;

  for (let round = 0; round < rounds; round += 1) {
    onStatus?.('Thinking…');
    const step = await localChatStream(config, messages, tools, (text) => onChunk?.(text));
    fullText += step.text;
    if (!step.toolCall) break;

    const { name, args } = step.toolCall;
    onStatus?.(`Running ${name}…`);
    const outcome = await runTool(name, args);
    actions.push(`${name}: ${outcome.result.split('\n')[0]}`);
    messages.push({ role: 'assistant', content: step.text, toolName: name, toolArgs: args, toolCallId: 'call_1' });
    messages.push({ role: 'tool', content: outcome.result, toolName: name, toolCallId: 'call_1' });
  }

  /* No text after the tools ran: ask once more without tools, so the reply is never empty. */
  if (!fullText.trim() && actions.length > 0) {
    onStatus?.('Writing the answer…');
    const closing = await localChat(config, messages, []);
    fullText += closing.text;
  }

  return { text: fullText, actions };
};
