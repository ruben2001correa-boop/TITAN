import fs from 'fs';
import path from 'path';
import type {
  AdaptiveLearningProfile,
  ChatMemoryStore,
  DialogueTurn,
  SessionSummary,
} from '../core/dialogueTypes.ts';
import {
  createInMemoryStore,
  DEFAULT_MAX_MEMORY_TURNS,
  type StoredSessionRecord,
} from '../core/memoryStore.ts';

/**
 * PERSISTENCIA LOCAL INTERNA DEL SERVIDOR (NO PÚBLICA — PISOS 2 Y 9)
 *
 * Guarda el historial acotado y el perfil adaptativo compacto en un archivo privado
 * fijo dentro del servidor (.chat-memory/sessions.json). Este archivo nunca se expone
 * por rutas HTTP ni se descarga.
 */

const PRIVATE_MEMORY_DIR = path.resolve(process.cwd(), '.chat-memory');
const PRIVATE_MEMORY_FILE = path.join(PRIVATE_MEMORY_DIR, 'sessions.json');

export function createLocalMemoryStore(
  maxTurns = DEFAULT_MAX_MEMORY_TURNS
): ChatMemoryStore {
  const ramStore = createInMemoryStore(maxTurns);

  // Carga inicial segura desde disco si el archivo privado ya existe.
  try {
    if (fs.existsSync(PRIVATE_MEMORY_FILE)) {
      const raw = fs.readFileSync(PRIVATE_MEMORY_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, StoredSessionRecord>;
      if (parsed && typeof parsed === 'object') {
        ramStore.loadSnapshot(parsed);
      }
    }
  } catch {
    // Si el archivo está vacío o corrupto, arrancamos limpio en RAM sin romper el servidor.
  }

  function persistSnapshotSafely() {
    try {
      fs.mkdirSync(PRIVATE_MEMORY_DIR, { recursive: true });
      const snapshot = ramStore.exportSnapshot();
      fs.writeFileSync(PRIVATE_MEMORY_FILE, JSON.stringify(snapshot, null, 2), 'utf-8');
    } catch {
      // Mantenemos la operación en RAM aunque el entorno sea de solo lectura.
    }
  }

  return {
    getHistory(sessionKey: string): DialogueTurn[] {
      return ramStore.getHistory(sessionKey);
    },
    appendTurns(sessionKey: string, turns: DialogueTurn[], limit?: number): DialogueTurn[] {
      const updated = ramStore.appendTurns(sessionKey, turns, limit);
      persistSnapshotSafely();
      return updated;
    },
    getAdaptiveProfile(sessionKey: string): AdaptiveLearningProfile | undefined {
      return ramStore.getAdaptiveProfile(sessionKey);
    },
    saveAdaptiveProfile(sessionKey: string, profile: AdaptiveLearningProfile): void {
      ramStore.saveAdaptiveProfile(sessionKey, profile);
      persistSnapshotSafely();
    },
    clearSession(sessionKey: string): boolean {
      const cleared = ramStore.clearSession(sessionKey);
      if (cleared) {
        persistSnapshotSafely();
      }
      return cleared;
    },
    listSessions(): SessionSummary[] {
      return ramStore.listSessions();
    },
  };
}
