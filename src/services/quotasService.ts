import { deleteValue, listValueKeys } from './sqliteService';

/**
 * Keeps the model cooldowns in memory for this session.
 * Nothing is saved and no usage log is kept, so the app stores no model history.
 */

export type ModelHealthStatus = 'available' | 'cooling-down' | 'exhausted';

export interface ModelHealth {
  modelId: string;
  status: ModelHealthStatus;
  consecutiveErrors: number;
  cooldownUntil?: number;
  lastUsed?: number;
}

interface UsageInput {
  modelId: string;
  role?: string;
  task?: string;
  status?: 'success' | 'error' | 'swapped';
}

const LEGACY_KEYS = ['court_model_history', 'court_model_health'];

class QuotasService {
  private modelHealth: Record<string, ModelHealth> = {};
  private legacyKeysCleared = false;

  /** Remove the two keys that older builds used for the usage log. */
  private clearLegacyKeys() {
    if (this.legacyKeysCleared) return;
    this.legacyKeysCleared = true;
    try {
      /* The database starts after this module loads, so wait for a real call. */
      const saved = listValueKeys();
      LEGACY_KEYS.filter((key) => saved.includes(key)).forEach((key) => deleteValue(key));
    } catch {
      /* No database: nothing to clean. */
    }
  }

  recordUsage(record: UsageInput) {
    this.clearLegacyKeys();
    const health = this.modelHealth[record.modelId] || this.initModelHealth(record.modelId);
    health.lastUsed = Date.now();
    this.modelHealth[record.modelId] = health;
    if (record.status === 'success') this.updateModelHealth(record.modelId, { status: 'available', consecutiveErrors: 0 });
  }

  reset() {
    this.modelHealth = {};
  }

  reportError(modelId: string, error: unknown) {
    this.clearLegacyKeys();
    const errorMsg = error instanceof Error ? error.message : String(error);
    const is429 = errorMsg.includes('429') || errorMsg.includes('RESOURCE_EXHAUSTED') || errorMsg.includes('quota');
    let cooldownSeconds = 0;
    if (is429) {
      const match = errorMsg.match(/retry in ([\d.]+)s/);
      cooldownSeconds = match ? parseFloat(match[1]) : 60;
    }
    const health = this.modelHealth[modelId] || this.initModelHealth(modelId);
    const consecutiveErrors = health.consecutiveErrors + 1;
    const isDailyLimit =
      errorMsg.includes('limit: 0') || errorMsg.includes('limit: 20') || errorMsg.includes('daily limit') || errorMsg.includes('per_day');
    this.updateModelHealth(modelId, {
      status: isDailyLimit ? 'exhausted' : is429 ? 'cooling-down' : health.status,
      consecutiveErrors,
      cooldownUntil: isDailyLimit ? Date.now() + 12 * 60 * 60 * 1000 : Date.now() + cooldownSeconds * 1000,
    });
  }

  private initModelHealth(modelId: string): ModelHealth {
    return { modelId, status: 'available', consecutiveErrors: 0 };
  }

  private updateModelHealth(modelId: string, update: Partial<ModelHealth>) {
    const current = this.modelHealth[modelId] || this.initModelHealth(modelId);
    this.modelHealth[modelId] = { ...current, ...update };
  }

  getBestModel(preferredId: string, availableModels: string[]): string {
    this.clearLegacyKeys();
    const preferredHealth = this.modelHealth[preferredId];
    if (!preferredHealth || this.isHealthy(preferredHealth)) return preferredId;
    for (const id of availableModels) {
      const h = this.modelHealth[id];
      if (!h || this.isHealthy(h)) return id;
    }
    return preferredId;
  }

  private isHealthy(health: ModelHealth): boolean {
    if (health.status === 'available') return true;
    if (health.status === 'exhausted') return false;
    if (health.status === 'cooling-down') return !!health.cooldownUntil && Date.now() > health.cooldownUntil;
    return false;
  }
}

export const quotasService = new QuotasService();
