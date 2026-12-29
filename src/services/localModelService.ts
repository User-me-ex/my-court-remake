/**
 * Talk to a local model server that speaks the OpenAI format.
 *
 * Such servers run on the user's own computer: Ollama (http://127.0.0.1:11434/v1),
 * LM Studio (http://127.0.0.1:1234/v1), llama.cpp and vLLM. The key is optional,
 * because most local servers need no key.
 */

export interface LocalModelConfig {
  /** For example http://127.0.0.1:11434/v1 */
  baseUrl: string;
  /** The model name that the local server lists, for example llama3.2. */
  model: string;
  /** Some local servers ask for a key. Most do not. */
  apiKey?: string;
}

export interface LocalToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LocalChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Set on an assistant message that asks for a tool call. */
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  /** Ties a tool result to the call that asked for it. */
  toolCallId?: string;
}

export interface LocalToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface LocalChatResult {
  text: string;
  toolCall: LocalToolCall | null;
}

export interface LocalProbeResult {
  ok: boolean;
  message: string;
  models: string[];
}

export const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:11434/v1';

const PROBE_TIMEOUT_MS = 8000;

/** Cut long error bodies, so a chat bubble stays readable. */
const shortBody = (text: string): string => text.replace(/\s+/g, ' ').slice(0, 200).trim();

/**
 * Make a server address usable: trim it, drop the last slash, add /v1 when it
 * is missing, and accept a bare "127.0.0.1:11434".
 */
export const normaliseBaseUrl = (value: string): string => {
  let text = String(value || '').trim();
  if (!text) return DEFAULT_LOCAL_BASE_URL;
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  text = text.replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+\/v1(\/|$)/i.test(text)) text = `${text}/v1`;
  return text;
};

/** The OpenAI messages array for one request. */
const toOpenAiMessages = (messages: LocalChatMessage[]): Record<string, unknown>[] =>
  messages.map((message) => {
    if (message.role === 'tool') {
      return { role: 'tool', content: message.content, tool_call_id: message.toolCallId || 'call_1', name: message.toolName };
    }
    if (message.role === 'assistant' && message.toolName) {
      return {
        role: 'assistant',
        content: message.content || null,
        tool_calls: [
          {
            id: message.toolCallId || 'call_1',
            type: 'function',
            function: { name: message.toolName, arguments: JSON.stringify(message.toolArgs || {}) },
          },
        ],
      };
    }
    return { role: message.role, content: message.content };
  });

/** The tools array for one request, in the OpenAI shape. */
const toOpenAiTools = (tools: LocalToolSpec[]): Record<string, unknown>[] =>
  tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));

/** Read the arguments of a tool call. A broken JSON text becomes an empty object. */
const readArgs = (raw: string): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const headersFor = (config: LocalModelConfig): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
});

/** The request body for one chat turn. */
const bodyFor = (config: LocalModelConfig, messages: LocalChatMessage[], tools: LocalToolSpec[], stream: boolean) => ({
  model: config.model,
  messages: toOpenAiMessages(messages),
  stream,
  ...(tools.length > 0 ? { tools: toOpenAiTools(tools), tool_choice: 'auto' } : {}),
});

/**
 * Ask the local server which models it holds. Never throws: a stopped server is
 * a normal answer, not a crash.
 */
export const probeLocalModel = async (config: LocalModelConfig): Promise<LocalProbeResult> => {
  const baseUrl = normaliseBaseUrl(config.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/models`, { headers: headersFor(config), signal: controller.signal });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return { ok: false, message: `The server answered ${response.status}. ${shortBody(body)}`, models: [] };
    }
    const payload = (await response.json()) as { data?: { id?: string }[] };
    const models = (payload.data || []).map((item) => String(item.id || '')).filter(Boolean);
    const label = models.length === 1 ? '1 model' : `${models.length} models`;
    return { ok: true, message: `Connected. ${label} found.`, models };
  } catch (error) {
    const reason = (error as Error)?.name === 'AbortError' ? 'it took too long to answer' : 'nothing answered';
    return {
      ok: false,
      message:
        `No local model at ${baseUrl}: ${reason}. Start your local server (for example Ollama) and try again. ` +
        'If it is already running, turn on CORS in the server settings (Ollama: OLLAMA_ORIGINS, LM Studio: Enable CORS).',
      models: [],
    };
  } finally {
    clearTimeout(timer);
  }
};

/** One chat turn that waits for the full answer. */
export const localChat = async (
  config: LocalModelConfig,
  messages: LocalChatMessage[],
  tools: LocalToolSpec[] = [],
  signal?: AbortSignal,
): Promise<LocalChatResult> => {
  const response = await fetch(`${normaliseBaseUrl(config.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify(bodyFor(config, messages, tools, false)),
    signal,
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`The local model answered ${response.status}. ${shortBody(body)}`);
  }
  const payload = (await response.json()) as {
    choices?: { message?: { content?: string; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[];
  };
  const message = payload.choices?.[0]?.message;
  const call = message?.tool_calls?.[0]?.function;
  return {
    text: String(message?.content || '').trim(),
    toolCall: call?.name ? { name: call.name, args: readArgs(String(call.arguments || '')) } : null,
  };
};

/** One chat turn that reports text as it arrives. */
export const localChatStream = async (
  config: LocalModelConfig,
  messages: LocalChatMessage[],
  tools: LocalToolSpec[],
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<LocalChatResult> => {
  const response = await fetch(`${normaliseBaseUrl(config.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headersFor(config),
    body: JSON.stringify(bodyFor(config, messages, tools, true)),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => '');
    throw new Error(`The local model answered ${response.status}. ${shortBody(body)}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let callName = '';
  let callArgs = '';
  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return false;
    const data = trimmed.slice(5).trim();
    if (data === '[DONE]') return true;
    let chunk: { choices?: { delta?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[] };
    try {
      chunk = JSON.parse(data);
    } catch {
      return false;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      text += delta.content;
      onChunk(delta.content);
    }
    const call = delta?.tool_calls?.[0]?.function;
    if (call?.name) callName += call.name;
    if (call?.arguments) callArgs += call.arguments;
    return false;
  };
  let done = false;
  while (!done) {
    const { value, done: finished } = await reader.read();
    if (finished) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (handleLine(line)) {
        done = true;
        break;
      }
    }
  }
  if (!done && buffer) handleLine(buffer);
  return {
    text: text.trim(),
    toolCall: callName ? { name: callName, args: readArgs(callArgs) } : null,
  };
};
