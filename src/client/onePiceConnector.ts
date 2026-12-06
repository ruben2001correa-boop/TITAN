import { createDialogueEngine } from '../core/dialogueEngine.ts';
import {
  BatchDialogueOptions,
  BatchDialogueSummary,
  CrewRoundtableRequest,
  CrewRoundtableResponse,
  DialogueRequest,
  DialogueResponse,
  DialogueTurn,
  SceneCoordinationRequest,
  SceneCoordinationResult,
} from '../core/dialogueTypes.ts';
import { createInMemoryStore, resolveSessionKey } from '../core/memoryStore.ts';

/**
 * CONECTOR SEGURO PARA "ONE PICE" (PISOS 2 AL 6)
 *
 * Cliente ligero y reutilizable para enviar charlas individuales, lotes concurrentes
 * (`sendBatch`) o mesas redondas (`runRoundtable`) con timeout corto y respaldo local inmediato.
 */

export interface OnePiceConnectorOptions {
  /** URL base del servicio de charla (ej. "http://localhost:3000" o "" en mismo origen). */
  baseUrl?: string;
  /** Tiempo máximo de espera antes de activar el respaldo local en ms (por defecto: 2500). */
  timeoutMs?: number;
  /** Etiqueta de origen enviada en cada petición (por defecto: "one-pice"). */
  defaultSource?: string;
}

export function createOnePiceDialogueClient(options: OnePiceConnectorOptions = {}) {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 2500;
  const defaultSource = options.defaultSource ?? 'one-pice';

  const localBackupStore = createInMemoryStore(8);
  const localBackupEngine = createDialogueEngine({
    memoryStore: localBackupStore,
    maxHistoryTurns: 8,
  });

  async function syncBackupTurn(request: DialogueRequest, replyText: string) {
    const sessionKey = resolveSessionKey({
      sessionId: request.sessionId,
      botId: request.botId,
    });
    if (sessionKey) {
      await localBackupStore.appendTurns(
        sessionKey,
        [
          { speaker: 'user', text: request.message },
          { speaker: 'bot', text: replyText },
        ],
        request.maxHistoryTurns
      );
    }
  }

  async function sendMessage(request: DialogueRequest): Promise<DialogueResponse> {
    const payload: DialogueRequest = {
      ...request,
      source: request.source?.trim() || defaultSource,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        throw new Error(`Servidor respondió HTTP ${response.status}`);
      }

      const data = (await response.json()) as DialogueResponse;
      if (!data || typeof data.reply !== 'string') {
        throw new Error('Respuesta JSON inválida del servidor');
      }

      await syncBackupTurn(payload, data.reply);
      return data;
    } catch (error) {
      clearTimeout(timer);
      const reason =
        error instanceof Error && error.name === 'AbortError'
          ? `Timeout del conector (${timeoutMs} ms)`
          : error instanceof Error
            ? error.message
            : 'Fallo de conexión con el servidor';

      const localResponse = await localBackupEngine.replyTo({
        ...payload,
        forceFallback: true,
      });

      return {
        ...localResponse,
        metadata: {
          ...localResponse.metadata,
          fallbackReason: `Conector seguro: ${reason}`,
        },
      };
    }
  }

  async function sendBatch(
    requests: DialogueRequest[],
    batchOptions: BatchDialogueOptions = {}
  ): Promise<BatchDialogueSummary> {
    const normalizedRequests = requests.map((req) => ({
      ...req,
      source: req.source?.trim() || defaultSource,
    }));

    const batchTimeoutMs = Math.max(timeoutMs, batchOptions.taskTimeoutMs ?? timeoutMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), batchTimeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/chat/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: normalizedRequests,
          options: batchOptions,
        }),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        throw new Error(`Servidor respondió HTTP ${response.status}`);
      }

      const data = (await response.json()) as BatchDialogueSummary;
      if (!data || !Array.isArray(data.results)) {
        throw new Error('Respuesta JSON inválida del lote');
      }

      for (const item of data.results) {
        const originalReq = normalizedRequests[item.index];
        if (originalReq && item.response?.reply) {
          await syncBackupTurn(originalReq, item.response.reply);
        }
      }

      return data;
    } catch {
      clearTimeout(timer);
      return localBackupEngine.askMany(
        normalizedRequests.map((req) => ({ ...req, forceFallback: true })),
        batchOptions
      );
    }
  }

  async function runRoundtable(params: CrewRoundtableRequest): Promise<CrewRoundtableResponse> {
    const payload: CrewRoundtableRequest = {
      ...params,
      source: params.source?.trim() || defaultSource,
    };

    const roundTimeoutMs = Math.max(timeoutMs, params.taskTimeoutMs ?? timeoutMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), roundTimeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/chat/roundtable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        throw new Error(`Servidor respondió HTTP ${response.status}`);
      }

      const data = (await response.json()) as CrewRoundtableResponse;
      if (!data || !Array.isArray(data.responses)) {
        throw new Error('Respuesta JSON inválida de mesa redonda');
      }

      return data;
    } catch {
      clearTimeout(timer);
      return localBackupEngine.roundtable({
        ...payload,
        forceFallback: true,
      });
    }
  }

  async function getSessionHistory(sessionKey: string): Promise<DialogueTurn[]> {
    const cleanKey = encodeURIComponent(sessionKey.trim());
    if (!cleanKey) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/sessions/${cleanKey}`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        return localBackupStore.getHistory(sessionKey);
      }
      const data = (await response.json()) as { turns?: DialogueTurn[] };
      return Array.isArray(data.turns) ? data.turns : [];
    } catch {
      clearTimeout(timer);
      return localBackupStore.getHistory(sessionKey);
    }
  }

  async function clearSessionHistory(sessionKey: string): Promise<boolean> {
    localBackupStore.clearSession(sessionKey);
    const cleanKey = encodeURIComponent(sessionKey.trim());
    if (!cleanKey) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/sessions/${cleanKey}`, {
        method: 'DELETE',
        signal: controller.signal,
      });
      clearTimeout(timer);
      return response.ok;
    } catch {
      clearTimeout(timer);
      return false;
    }
  }

  async function coordinateScene(
    params: SceneCoordinationRequest
  ): Promise<SceneCoordinationResult> {
    const payload: SceneCoordinationRequest = {
      ...params,
      source: params.source?.trim() || defaultSource,
    };

    const coordTimeoutMs = Math.max(timeoutMs, params.taskTimeoutMs ?? timeoutMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), coordTimeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/chat/coordinate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!response.ok) {
        throw new Error(`Servidor respondió HTTP ${response.status}`);
      }

      const data = (await response.json()) as SceneCoordinationResult;
      if (!data || !data.leadAgent?.response) {
        throw new Error('Respuesta JSON inválida de coordinación');
      }

      return data;
    } catch {
      clearTimeout(timer);
      return localBackupEngine.coordinateScene({
        ...payload,
        forceFallback: true,
      });
    }
  }

  return {
    sendMessage,
    sendBatch,
    runRoundtable,
    coordinateScene,
    getSessionHistory,
    clearSessionHistory,
  };
}
