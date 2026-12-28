/**
 * documentIndexService.ts
 *
 * Embeddings for long uploaded documents.
 *
 * A short document is read whole by the AI with readUploadedDocument.
 * A long one (about 100 pages or more), or a task across many documents,
 * is cut into parts, and each part is turned into numbers (an embedding).
 * The AI then asks "where is the text about X", and gets back only the
 * best parts, with their document name and character range.
 *
 * All numbers live in the app database (key doc_index:<documentId>).
 */

import type { UploadedDocument } from '../types';
import { storageService } from './localStorageService';
import { deleteValue, getValue, setValue } from './sqliteService';
import { embedTexts, getEmbeddingModelId } from './geminiService';
import { DOC_INDEX_KEY_PREFIX, MIN_INDEX_CHARS } from '../constants';

/** Size of one indexed part, in characters. */
export const INDEX_PART_CHARS = 2000;
/** Two parts share this many characters, so a fact cut at an edge is still in one part. */
export const INDEX_OVERLAP_CHARS = 200;
/** Parts sent to the embedding model in one request. */
const PARTS_PER_REQUEST = 8;
/** One call indexes at most this many parts, so the answer is not blocked too long. */
const PARTS_PER_CALL_MAX = 200;
/** Pause between embedding requests, to stay inside the free tier limit of tokens per minute. */
const EMBED_REQUEST_GAP_MS = 2500;
/** Slowest pause the free tier limit can push the work to. */
const EMBED_REQUEST_GAP_MAX_MS = 15000;
/** Wait after this pause when the free tier limit is reached, before one more try. */
const QUOTA_RETRY_WAIT_MS = 12000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface IndexedPart {
  /** Start character in the document text. */
  s: number;
  /** End character in the document text. */
  e: number;
  /** The vector, as base64 of 32-bit floats. */
  v: string;
}

export interface DocumentIndex {
  version: 1;
  model: string;
  dimension: number;
  textLength: number;
  /** Changes when the document text changes, so an old index is not used. */
  stamp: string;
  createdAt: number;
  parts: IndexedPart[];
}

export interface DocumentSearchHit {
  documentId: string;
  documentName: string;
  start: number;
  end: number;
  score: number;
  page: number | null;
  text: string;
}

const indexKey = (documentId: string): string => `${DOC_INDEX_KEY_PREFIX}${documentId}`;

const isQuotaError = (error: unknown): boolean =>
  /429|RESOURCE_EXHAUSTED|quota/i.test(String((error as Error)?.message || error));

const textStamp = (text: string): string => `${text.length}:${text.slice(0, 200)}:${text.slice(-200)}`;

const toBase64 = (values: number[]): string => {
  const bytes = new Uint8Array(new Float32Array(values).buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const fromBase64 = (data: string): Float32Array => {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
};

const cosine = (a: Float32Array, b: Float32Array): number => {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
};

/** Cut text into overlapping parts, at a line or sentence edge when possible. */
export const splitForIndex = (text: string): { s: number; e: number }[] => {
  const spans: { s: number; e: number }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + INDEX_PART_CHARS, text.length);
    if (end < text.length) {
      const windowStart = Math.max(start + INDEX_OVERLAP_CHARS, end - 400);
      const windowText = text.slice(windowStart, end);
      const cut = Math.max(windowText.lastIndexOf('\n\n'), windowText.lastIndexOf('\n'), windowText.lastIndexOf('. '));
      if (cut > 0) end = windowStart + cut + 1;
    }
    spans.push({ s: start, e: end });
    if (end >= text.length) break;
    start = Math.max(end - INDEX_OVERLAP_CHARS, start + 1);
  }
  return spans;
};

export const getDocumentIndex = (documentId: string): DocumentIndex | null => {
  const index = getValue<DocumentIndex>(indexKey(documentId));
  /* An index made with another embedding model is not used; it is built again. */
  if (!index || index.version !== 1 || index.model !== getEmbeddingModelId() || !Array.isArray(index.parts)) return null;
  return index;
};

/** Delete an index when its document is deleted or changed beyond use. */
export const forgetDocumentIndex = (documentId: string): void => {
  deleteValue(indexKey(documentId));
};

const describeSkipped = (doc: UploadedDocument): string => {
  const length = (doc.extractedText || '').length;
  if (length === 0) return `cannot be searched by meaning: no text was extracted from "${doc.name}". Read it with readUploadedDocument instead.`;
  return `is short (${length.toLocaleString()} characters), so it is not indexed. Read it directly with readUploadedDocument.`;
};

export interface EmbedOutcome {
  ok: boolean;
  result: string;
  changed: boolean;
}

/** Build the embedding index for one document. */
export const embedDocument = async (doc: UploadedDocument): Promise<EmbedOutcome> => {
  const text = doc.extractedText || '';
  if (text.length < MIN_INDEX_CHARS) {
    return { ok: false, result: `"${doc.name}" ${describeSkipped(doc)}`, changed: false };
  }
  const spans = splitForIndex(text);
  const existing = getDocumentIndex(doc.id);
  const upToDate = existing && existing.textLength === text.length && existing.stamp === textStamp(text);
  if (upToDate && existing.parts.length >= spans.length) {
    return { ok: true, result: `"${doc.name}" is already indexed (${existing.parts.length} parts).`, changed: false };
  }

  /* Keep the parts of an earlier attempt, so a long document can be finished in more than one call. */
  const done = new Map((upToDate ? existing.parts : []).map((part) => [part.s, part]));
  const parts: IndexedPart[] = [...done.values()].sort((a, b) => a.s - b.s);
  const todo = spans.filter((span) => !done.has(span.s)).slice(0, PARTS_PER_CALL_MAX);
  let stopped: string | null = null;

  /* The pause grows only when the free tier limit is reached, so the work runs fast when it can. */
  let gap = EMBED_REQUEST_GAP_MS;
  for (let index = 0; index < todo.length; index += PARTS_PER_REQUEST) {
    const batch = todo.slice(index, index + PARTS_PER_REQUEST);
    if (parts.length > 0 || index > 0) await sleep(gap);
    let vectors: number[][] | null = null;
    try {
      vectors = await embedTexts(batch.map((span) => text.slice(span.s, span.e)), 'document');
    } catch (error) {
      /* The free tier has a limit per minute: make the pause longer, wait, then try the same batch again. */
      if (isQuotaError(error)) {
        gap = Math.min(gap * 2, EMBED_REQUEST_GAP_MAX_MS);
        await sleep(QUOTA_RETRY_WAIT_MS);
        try {
          vectors = await embedTexts(batch.map((span) => text.slice(span.s, span.e)), 'document');
        } catch (second) {
          stopped = (second as Error)?.message || 'the embedding request failed';
        }
      } else {
        stopped = (error as Error)?.message || 'the embedding request failed';
      }
    }
    if (!vectors) break;
    batch.forEach((span, position) => {
      parts.push({ s: span.s, e: span.e, v: toBase64(vectors![position]) });
    });
  }

  if (parts.length === 0) {
    return {
      ok: false,
      result: `Could not index "${doc.name}": ${stopped || 'the embedding request failed'}`,
      changed: false,
    };
  }

  parts.sort((a, b) => a.s - b.s);
  const index: DocumentIndex = {
    version: 1,
    model: getEmbeddingModelId(),
    dimension: parts[0] ? fromBase64(parts[0].v).length : 0,
    textLength: text.length,
    stamp: textStamp(text),
    createdAt: Date.now(),
    parts,
  };
  setValue(indexKey(doc.id), index);
  if (parts.length < spans.length) {
    return {
      ok: true,
      result:
        `Indexed ${parts.length} of ${spans.length} parts of "${doc.name}"` +
        `${stopped ? ` (the AI service paused the work: ${stopped})` : ''}. ` +
        'Call embedDocuments again for the same document to add the rest, then search.',
      changed: true,
    };
  }
  return {
    ok: true,
    result: `Indexed "${doc.name}": ${parts.length} parts of ${text.length.toLocaleString()} characters.`,
    changed: true,
  };
};

/** Find the uploaded documents named in the tool arguments, or all long ones. */
export const findDocumentsToEmbed = (
  docs: UploadedDocument[],
  args: { documentId?: string; name?: string; all?: boolean }
): UploadedDocument[] => {
  const id = (args.documentId || '').trim();
  const name = (args.name || '').trim().toLowerCase();
  if (id) return docs.filter((doc) => doc.id === id);
  if (name) {
    const exact = docs.filter((doc) => doc.name.toLowerCase() === name);
    return exact.length > 0 ? exact : docs.filter((doc) => doc.name.toLowerCase().includes(name));
  }
  /* "all" or no argument: every document that is long enough to need an index. */
  return docs.filter((doc) => (doc.extractedText || '').length >= MIN_INDEX_CHARS);
};

/** Embed one document, a named document, or all long documents. */
export const embedDocuments = async (args: Record<string, unknown> = {}): Promise<EmbedOutcome> => {
  const docs = storageService.getUploadedDocuments();
  if (docs.length === 0) return { ok: false, result: 'No documents have been uploaded in the Documents screen.', changed: false };
  const chosen = findDocumentsToEmbed(docs, {
    documentId: args.documentId ? String(args.documentId) : undefined,
    name: args.name ? String(args.name) : undefined,
    all: Boolean(args.all),
  });
  if (chosen.length === 0) {
    return {
      ok: false,
      result: 'No uploaded document matched. Use listUploadedDocuments to see the document ids and names.',
      changed: false,
    };
  }
  const lines: string[] = [];
  let ok = true;
  let changed = false;
  for (const doc of chosen) {
    const outcome = await embedDocument(doc);
    lines.push(outcome.result);
    ok = ok && outcome.ok;
    changed = changed || outcome.changed;
  }
  return { ok, result: lines.join('\n'), changed };
};

export interface DocumentSearchOptions {
  query: string;
  documentId?: string;
  name?: string;
  limit?: number;
}

/** Search the indexed parts of the uploaded documents by meaning. */
export const searchDocuments = async (options: DocumentSearchOptions): Promise<{ ok: boolean; result: string; hits: DocumentSearchHit[] }> => {
  const query = (options.query || '').trim();
  if (!query) return { ok: false, result: 'Give the search question.', hits: [] };
  const docs = storageService.getUploadedDocuments();
  const id = (options.documentId || '').trim();
  const name = (options.name || '').trim().toLowerCase();
  const chosen = docs.filter((doc) => {
    if (id && doc.id !== id) return false;
    if (!id && name && !doc.name.toLowerCase().includes(name)) return false;
    return true;
  });
  const indexed = chosen
    .map((doc) => ({ doc, index: getDocumentIndex(doc.id) }))
    .filter((item): item is { doc: UploadedDocument; index: DocumentIndex } =>
      Boolean(item.index && item.index.textLength === (item.doc.extractedText || '').length)
    );

  if (indexed.length === 0) {
    const names = chosen.map((doc) => `"${doc.name}"`).join(', ') || 'the selected documents';
    return {
      ok: false,
      result: `${names} ${chosen.length === 1 ? 'is' : 'are'} not indexed yet. Call embedDocuments first (give the documentId or name), then search again.`,
      hits: [],
    };
  }

  let queryVector: Float32Array;
  try {
    const [vector] = await embedTexts([query], 'query');
    queryVector = new Float32Array(vector);
  } catch (error) {
    return {
      ok: false,
      result: `The search could not run: ${(error as Error)?.message || 'the embedding request failed'}`,
      hits: [],
    };
  }

  const limit = Math.min(Math.max(Math.floor(Number(options.limit) || 5), 1), 12);
  const scored: DocumentSearchHit[] = [];
  for (const { doc, index } of indexed) {
    const text = doc.extractedText || '';
    for (const part of index.parts) {
      const score = cosine(queryVector, fromBase64(part.v));
      const page = doc.pageCount && index.textLength > 0
        ? Math.max(1, Math.round((part.s / index.textLength) * doc.pageCount))
        : null;
      scored.push({
        documentId: doc.id,
        documentName: doc.name,
        start: part.s,
        end: Math.min(part.e, text.length),
        score,
        page,
        text: text.slice(part.s, part.e),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const hits = scored.slice(0, limit);
  if (hits.length === 0) return { ok: false, result: 'The index is empty. Call embedDocuments again.', hits: [] };

  /* A weak best match usually means the file does not cover the question. */
  const best = hits[0].score;
  const weakNote =
    best < 0.55
      ? `\nThe best match is weak (${best.toFixed(2)}). The file may not cover this. Do not invent an answer: say the file does not say, or search again with other words.`
      : '';
  const lines = hits.map((hit, position) => {
    const where = hit.page ? `, about page ${hit.page}` : '';
    return `[${position + 1}] "${hit.documentName}" characters ${hit.start}-${hit.end}${where} (match ${hit.score.toFixed(3)}, id: ${hit.documentId}):\n${hit.text}`;
  });
  return {
    ok: true,
    result:
      `Best ${hits.length} parts for "${query}":\n\n${lines.join('\n\n')}\n\n` +
      'These are parts only, not the whole file. For exact wording, more of a file, or facts outside these parts, call readUploadedDocument with the documentId and startChar near the part you need.' +
      weakNote,
    hits,
  };
};

/** A short report for the tool result: which documents are indexed. */
export const describeIndexes = (): string => {
  const docs = storageService.getUploadedDocuments();
  if (docs.length === 0) return 'No documents have been uploaded.';
  return docs
    .map((doc) => {
      const length = (doc.extractedText || '').length;
      const index = getDocumentIndex(doc.id);
      const state = index && index.textLength === length
        ? `indexed in ${index.parts.length} parts`
        : length >= MIN_INDEX_CHARS
          ? 'not indexed (long enough to index)'
          : 'short, read directly';
      return `- ${doc.name} (id: ${doc.id}, ${length.toLocaleString()} characters): ${state}`;
    })
    .join('\n');
};
