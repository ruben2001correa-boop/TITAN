import {
  createDecisionMemoryEngine,
  type DecisionHistorySnapshot,
  type DecisionRecordInput,
  type RecordDecisionOutcome,
} from './decisionMemory.ts';
import type {
  AdaptiveLearningProfile,
  ChatMemoryStore,
  DialogueTurn,
  SessionSummary,
} from './dialogueTypes.ts';

/**
 * MEMORIA LIGERA DE CONVERSACIÓN Y PERFIL ADAPTATIVO (PISOS 2 Y 9)
 *
 * Guarda los últimos turnos de cada sesión/bot con un límite controlado
 * (por defecto 8 turnos = 4 intercambios usuario+bot) junto con un perfil
 * adaptativo compacto para no inflar prompts ni RAM.
 */

export const DEFAULT_MAX_MEMORY_TURNS = 8;
const MAX_ALLOWED_TURNS = 8;

export function clampMaxTurns(value?: number): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return DEFAULT_MAX_MEMORY_TURNS;
  }
  return Math.max(1, Math.min(MAX_ALLOWED_TURNS, Math.floor(value)));
}

/**
 * Limpia el identificador de sesión para evitar caracteres extraños o claves vacías.
 */
export function sanitizeSessionKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Resuelve la clave de sesión efectiva a partir de `sessionId` o `botId`.
 * Si el cliente no envía ninguno de los dos, devuelve undefined (modo sin estado del Piso 1).
 */
export function resolveSessionKey(params: {
  sessionId?: string;
  botId?: string;
}): string | undefined {
  if (typeof params.sessionId === 'string' && params.sessionId.trim().length > 0) {
    const clean = sanitizeSessionKey(params.sessionId);
    return clean || undefined;
  }
  if (typeof params.botId === 'string' && params.botId.trim().length > 0) {
    const clean = sanitizeSessionKey(params.botId);
    return clean ? `bot:${clean}` : undefined;
  }
  return undefined;
}

export interface StoredSessionRecord {
  turns: DialogueTurn[];
  adaptiveProfile?: AdaptiveLearningProfile;
  updatedAt: string;
}

export interface SyncChatMemoryStore extends ChatMemoryStore {
  getHistory(sessionKey: string): DialogueTurn[];
  appendTurns(sessionKey: string, turns: DialogueTurn[], maxTurns?: number): DialogueTurn[];
  clearSession(sessionKey: string): boolean;
  listSessions(): SessionSummary[];
  getAdaptiveProfile(sessionKey: string): AdaptiveLearningProfile | undefined;
  saveAdaptiveProfile(sessionKey: string, profile: AdaptiveLearningProfile): void;
  recordDecision(sessionKey: string, input: DecisionRecordInput): RecordDecisionOutcome | undefined;
  getDecisionHistory(sessionKey: string): DecisionHistorySnapshot | undefined;
}

/**
 * Implementación en memoria (RAM) limpia, síncrona y sin dependencias externas.
 * Ideal para pruebas unitarias, consola o como base de persistencia local del servidor.
 */
export function createInMemoryStore(defaultMaxTurns = DEFAULT_MAX_MEMORY_TURNS): SyncChatMemoryStore & {
  exportSnapshot(): Record<string, StoredSessionRecord>;
  loadSnapshot(snapshot: Record<string, StoredSessionRecord>): void;
} {
  const sessions = new Map<string, StoredSessionRecord>();
  const decisionEngine = createDecisionMemoryEngine();
  const baseLimit = clampMaxTurns(defaultMaxTurns);

  function getHistory(sessionKey: string): DialogueTurn[] {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return [];
    const record = sessions.get(cleanKey);
    if (!record) return [];
    return record.turns.map((t) => ({ ...t }));
  }

  function appendTurns(
    sessionKey: string,
    turns: DialogueTurn[],
    maxTurns?: number
  ): DialogueTurn[] {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return [];

    const limit = clampMaxTurns(maxTurns ?? baseLimit);
    const existingRecord = sessions.get(cleanKey);
    const existing = existingRecord?.turns ?? [];

    const validIncoming = turns
      .filter(
        (t) =>
          t &&
          (t.speaker === 'user' || t.speaker === 'bot') &&
          typeof t.text === 'string' &&
          t.text.trim().length > 0
      )
      .map((t) => ({
        speaker: t.speaker,
        text: t.text.trim(),
      }));

    const combined = [...existing, ...validIncoming].slice(-limit);
    sessions.set(cleanKey, {
      turns: combined,
      adaptiveProfile: existingRecord?.adaptiveProfile,
      updatedAt: new Date().toISOString(),
    });

    return combined.map((t) => ({ ...t }));
  }

  function getAdaptiveProfile(sessionKey: string): AdaptiveLearningProfile | undefined {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return undefined;
    const profile = sessions.get(cleanKey)?.adaptiveProfile;
    if (!profile) return undefined;
    return {
      ...profile,
      frequentIntents: { ...profile.frequentIntents },
      favoriteLoreTopics: [...profile.favoriteLoreTopics],
    };
  }

  function saveAdaptiveProfile(sessionKey: string, profile: AdaptiveLearningProfile): void {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return;
    const existing = sessions.get(cleanKey);
    sessions.set(cleanKey, {
      turns: existing?.turns ?? [],
      adaptiveProfile: {
        ...profile,
        frequentIntents: { ...profile.frequentIntents },
        favoriteLoreTopics: [...profile.favoriteLoreTopics],
      },
      updatedAt: new Date().toISOString(),
    });
  }

  function recordDecision(
    sessionKey: string,
    input: DecisionRecordInput
  ): RecordDecisionOutcome | undefined {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return undefined;
    return decisionEngine.recordDecision(cleanKey, input);
  }

  function getDecisionHistory(sessionKey: string): DecisionHistorySnapshot | undefined {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return undefined;
    return decisionEngine.getHistory(cleanKey);
  }

  function clearSession(sessionKey: string): boolean {
    const cleanKey = sanitizeSessionKey(sessionKey);
    if (!cleanKey) return false;
    const deletedDec = decisionEngine.clearSession(cleanKey);
    const deletedSes = sessions.delete(cleanKey);
    return deletedSes || deletedDec;
  }

  function listSessions(): SessionSummary[] {
    return Array.from(sessions.entries())
      .map(([sessionKey, record]) => ({
        sessionKey,
        turnsCount: record.turns.length,
        updatedAt: record.updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function exportSnapshot(): Record<string, StoredSessionRecord> {
    const result: Record<string, StoredSessionRecord> = {};
    for (const [key, value] of sessions.entries()) {
      result[key] = {
        turns: value.turns.map((t) => ({ ...t })),
        ...(value.adaptiveProfile
          ? {
              adaptiveProfile: {
                ...value.adaptiveProfile,
                frequentIntents: { ...value.adaptiveProfile.frequentIntents },
                favoriteLoreTopics: [...value.adaptiveProfile.favoriteLoreTopics],
              },
            }
          : {}),
        updatedAt: value.updatedAt,
      };
    }
    return result;
  }

  function loadSnapshot(snapshot: Record<string, StoredSessionRecord>): void {
    sessions.clear();
    for (const [key, value] of Object.entries(snapshot)) {
      const cleanKey = sanitizeSessionKey(key);
      if (!cleanKey || !value || !Array.isArray(value.turns)) continue;
      const cleanTurns = value.turns
        .filter(
          (t) =>
            t &&
            (t.speaker === 'user' || t.speaker === 'bot') &&
            typeof t.text === 'string' &&
            t.text.trim().length > 0
        )
        .slice(-baseLimit)
        .map((t) => ({ speaker: t.speaker, text: t.text.trim() }));

      const cleanAdaptive =
        value.adaptiveProfile && typeof value.adaptiveProfile.interactionCount === 'number'
          ? value.adaptiveProfile
          : undefined;

      if (cleanTurns.length > 0 || cleanAdaptive) {
        sessions.set(cleanKey, {
          turns: cleanTurns,
          adaptiveProfile: cleanAdaptive,
          updatedAt:
            typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
        });
      }
    }
  }

  return {
    getHistory,
    appendTurns,
    clearSession,
    listSessions,
    getAdaptiveProfile,
    saveAdaptiveProfile,
    recordDecision,
    getDecisionHistory,
    exportSnapshot,
    loadSnapshot,
  };
}
