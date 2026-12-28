import { storageService } from './localStorageService';
import type { Memory, MemoryCategory } from '../types';
import { FunctionDeclaration, Type } from '@google/genai';

const MEMORY_STORAGE_KEY = 'ai_chat_memories';

export const saveMemoryTool: FunctionDeclaration = {
  name: 'save_memory',
  description: 'Save important information about the user or facts from the conversation to long-term memory.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      content: { type: Type.STRING, description: 'The specific fact or preference to remember. Be concise.' },
      context: { type: Type.STRING, description: 'The field of knowledge or situation context.' },
    },
    required: ['content'],
  },
};

export const forgetMemoryTool: FunctionDeclaration = {
  name: 'forget_memory',
  description: 'Forget or delete information that is no longer accurate.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'A semantic description of the memory to forget.' },
    },
    required: ['query'],
  },
};

export const memoryService = {
  getMemories(): Memory[] {
    return storageService.get<Memory[]>(MEMORY_STORAGE_KEY) || [];
  },
  saveMemory(category: MemoryCategory, content: string, context?: string): Memory {
    const memories = this.getMemories();
    const newMemory: Memory = { id: `mem_${Date.now()}_${Math.random().toString(36).substring(7)}`, category, content, context, timestamp: Date.now() };
    /* Only the same fact replaces a memory. A short new fact must not overwrite a longer one. */
    const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
    const existingIndex = memories.findIndex((m) => m.category === category && normalize(m.content) === normalize(content));
    if (existingIndex >= 0) {
      const updatedMemory = { ...memories[existingIndex], content, context: context || memories[existingIndex].context, timestamp: Date.now() };
      const updated = [...memories];
      updated[existingIndex] = updatedMemory;
      storageService.set(MEMORY_STORAGE_KEY, updated);
      return updatedMemory;
    }
    storageService.set(MEMORY_STORAGE_KEY, [newMemory, ...memories]);
    return newMemory;
  },
  forgetMemory(category: MemoryCategory, query: string): { success: boolean; removedContent?: string } {
    const memories = this.getMemories();
    const q = query.toLowerCase();
    const idx = memories.findIndex((m) => m.category === category && (m.content.toLowerCase().includes(q) || q.includes(m.content.toLowerCase())));
    if (idx < 0) return { success: false };
    const removed = memories[idx];
    storageService.set(MEMORY_STORAGE_KEY, memories.filter((_, i) => i !== idx));
    return { success: true, removedContent: removed.content };
  },
  deleteMemory(id: string): void {
    storageService.set(MEMORY_STORAGE_KEY, this.getMemories().filter((m) => m.id !== id));
  },
  clearCategory(category: MemoryCategory): void {
    storageService.set(MEMORY_STORAGE_KEY, this.getMemories().filter((m) => m.category !== category));
  },
  clearAllMemories(): void {
    storageService.set(MEMORY_STORAGE_KEY, []);
  },
  getRelevantMemories(category: MemoryCategory, limit = 20): Memory[] {
    return this.getMemories().filter((m) => m.category === category).sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
  },
  formatMemoriesForPrompt(category: MemoryCategory): string {
    const relevant = this.getRelevantMemories(category);
    if (relevant.length === 0) return '';
    let prompt = '\n\n[USER MEMORIES / LONG-TERM CONTEXT]\n';
    relevant.forEach((m) => {
      const contextStr = m.context ? ` (${m.context})` : '';
      prompt += `- ${m.content}${contextStr}\n`;
    });
    prompt += '[END MEMORIES]\n';
    return prompt;
  },
};
