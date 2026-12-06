import {
  createDecisionMemoryEngine,
  type DecisionHistorySnapshot,
  type DecisionRecordInput,
  type RecordDecisionOutcome,
} from '../core/decisionMemory.ts';
import type {
  TitanArea,
  TitanAreaCoordinationResult,
  TitanAreaTask,
  TitanCycleStageRecord,
  TitanDetailedVerificationReport,
  TitanExecutionResult,
  TitanFunctionId,
  TitanWorkspaceEntry,
  TitanWorkspaceSnapshot,
} from './titanTypes.ts';

/**
 * MEMORIA Y COORDINACIÓN DE TITÁN (src/titan/titanWorkspace.ts)
 *
 * - Memoria privada acotada por sesión (`maxEntriesPerSession`, `maxSessions`) para
 *   evitar fugas de RAM en móviles y equipos sin GPU dedicada.
 * - Cero exposición o almacenamiento de rutas/documentos internos.
 * - Coordinación ligera por áreas con concurrencia controlada (1 a 4 tareas simultáneas).
 */

const DEFAULT_MAX_ENTRIES_PER_SESSION = 12;
const DEFAULT_MAX_SESSIONS = 40;

export interface TitanWorkspaceOptions {
  maxEntriesPerSession?: number;
  maxSessions?: number;
  decisionStoragePath?: string | null;
  enableDecisionPersistence?: boolean;
}

function sanitizeWorkspaceKey(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || undefined;
}

function sanitizeSummaryText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export class TitanWorkspace {
  private readonly sessions = new Map<string, TitanWorkspaceEntry[]>();
  private readonly decisions;
  private readonly maxEntriesPerSession: number;
  private readonly maxSessions: number;

  constructor(options: TitanWorkspaceOptions = {}) {
    this.decisions = createDecisionMemoryEngine({
      maxDecisionsPerSession: 24,
      maxAlertsPerSession: 20,
      maxSessions: 60,
      storageFilePath: options.decisionStoragePath,
      enablePersistence: options.enableDecisionPersistence,
    });
    this.maxEntriesPerSession = Math.max(
      2,
      Math.min(24, options.maxEntriesPerSession ?? DEFAULT_MAX_ENTRIES_PER_SESSION)
    );
    this.maxSessions = Math.max(5, Math.min(200, options.maxSessions ?? DEFAULT_MAX_SESSIONS));
  }

  public record(
    rawSessionId: string | undefined,
    entry: {
      functionId: TitanFunctionId;
      area: TitanArea;
      summary: string;
    }
  ): TitanWorkspaceEntry | undefined {
    const sessionId = sanitizeWorkspaceKey(rawSessionId);
    if (!sessionId) return undefined;

    if (!this.sessions.has(sessionId) && this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) {
        this.sessions.delete(oldestKey);
      }
    }

    const existing = this.sessions.get(sessionId) ?? [];
    const nextEntry: TitanWorkspaceEntry = {
      id: `${entry.functionId}-${Date.now()}-${existing.length + 1}`,
      functionId: entry.functionId,
      area: entry.area,
      summary: sanitizeSummaryText(entry.summary),
      createdAt: new Date().toISOString(),
    };

    const updated = [...existing, nextEntry].slice(-this.maxEntriesPerSession);
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, updated);
    return nextEntry;
  }

  public recordDecision(
    rawSessionId: string | undefined,
    input: DecisionRecordInput
  ): RecordDecisionOutcome | undefined {
    const sessionId = sanitizeWorkspaceKey(rawSessionId);
    if (!sessionId) return undefined;
    return this.decisions.recordDecision(sessionId, input);
  }

  public getDecisionHistory(rawSessionId?: string): DecisionHistorySnapshot | undefined {
    const sessionId = sanitizeWorkspaceKey(rawSessionId);
    if (!sessionId) return undefined;
    return this.decisions.getHistory(sessionId);
  }

  public getDecisionsSummary() {
    return this.decisions.getSummary();
  }

  public getSnapshot(rawSessionId?: string): TitanWorkspaceSnapshot | undefined {
    const sessionId = sanitizeWorkspaceKey(rawSessionId);
    if (!sessionId) return undefined;

    const entries = this.sessions.get(sessionId) ?? [];
    const decisionHistory = this.decisions.getHistory(sessionId);
    const areasTouched = Array.from(new Set(entries.map((e) => e.area)));
    const recent = entries.slice(-4);
    const sharedContextNote =
      recent.length > 0
        ? recent.map((item) => `[${item.functionId}] ${item.summary}`).join(' | ')
        : undefined;

    return {
      sessionId,
      entriesCount: entries.length,
      areasTouched,
      recentEntries: entries,
      sharedContextNote,
      decisionsCount: decisionHistory?.totalDecisions ?? 0,
      contradictionsCount: decisionHistory?.contradictionsCount ?? 0,
      recentDecisions: decisionHistory?.decisions.slice(-6) ?? [],
      decisionAlerts: decisionHistory?.alerts.slice(-6) ?? [],
    };
  }

  public clearSession(rawSessionId?: string): boolean {
    const sessionId = sanitizeWorkspaceKey(rawSessionId);
    if (!sessionId) return false;
    const clearedEntries = this.sessions.delete(sessionId);
    const clearedDecisions = this.decisions.clearSession(sessionId);
    return clearedEntries || clearedDecisions;
  }

  public listSessionIds(): string[] {
    return Array.from(this.sessions.keys());
  }

  /**
   * Coordina múltiples tareas agrupadas por áreas con límite estricto de concurrencia
   * para proteger batería, memoria y CPU en dispositivos ligeros.
   */
  public async coordinateTasksByArea(
    tasks: TitanAreaTask[],
    executor: (task: TitanAreaTask) => Promise<TitanExecutionResult>,
    options: { sessionId?: string; concurrencyLimit?: number } = {}
  ): Promise<TitanAreaCoordinationResult> {
    const startedAt = Date.now();
    const s1StartIso = new Date(startedAt).toISOString();
    const boundedTasks = tasks.slice(0, 6);
    const s1EndMs = Date.now();
    const s1EndIso = new Date(s1EndMs).toISOString();

    const s2StartMs = s1EndMs;
    const s2StartIso = s1EndIso;
    const concurrency = Math.max(1, Math.min(4, options.concurrencyLimit ?? 2));
    const results: TitanExecutionResult[] = new Array(boundedTasks.length);
    const uniqueAreasPlanned = Array.from(
      new Set(boundedTasks.map((t) => t.area ?? t.functionId))
    );
    let cursor = 0;
    const s2EndMs = Date.now();
    const s2EndIso = new Date(s2EndMs).toISOString();

    const s3StartMs = s2EndMs;
    const s3StartIso = s2EndIso;
    async function worker() {
      while (cursor < boundedTasks.length) {
        const index = cursor;
        cursor += 1;
        const task = boundedTasks[index];
        results[index] = await executor(task);
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, boundedTasks.length) }, () =>
      worker()
    );
    await Promise.all(workers);
    const s3EndMs = Date.now();
    const s3EndIso = new Date(s3EndMs).toISOString();

    const s4StartMs = s3EndMs;
    const s4StartIso = s3EndIso;
    const byArea: Record<string, TitanExecutionResult[]> = {};
    let fallbackCount = 0;

    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const areaKey = boundedTasks[i].area ?? result.trace.area;
      if (!byArea[areaKey]) {
        byArea[areaKey] = [];
      }
      byArea[areaKey].push(result);
      if (result.trace.fallbackUsed) {
        fallbackCount += 1;
      }
    }

    const completedCount = results.filter((r) => r.status !== 'error').length;
    const allVerified = results.every((r) => r.trace.verification.passed);
    const s4EndMs = Date.now();
    const s4EndIso = new Date(s4EndMs).toISOString();

    const s5StartMs = s4EndMs;
    const s5StartIso = s4EndIso;
    const sessionKey = sanitizeWorkspaceKey(options.sessionId);
    const deliverySummary = `Coordinación por áreas completada: ${completedCount}/${boundedTasks.length} tareas en ${Object.keys(byArea).length} área(s).`;
    const s5EndMs = Date.now();
    const s5EndIso = new Date(s5EndMs).toISOString();

    const cycleStages: TitanCycleStageRecord[] = [
      {
        stage: 'Comprender',
        order: 1,
        status: 'completed',
        startedAt: s1StartIso,
        completedAt: s1EndIso,
        latencyMs: Math.max(0, s1EndMs - startedAt),
        summary: `Recibidas ${boundedTasks.length} tarea(s) para coordinación por áreas.`,
        details: [`Áreas objetivo: ${uniqueAreasPlanned.join(', ') || 'general'}.`],
      },
      {
        stage: 'Planificar',
        order: 2,
        status: 'completed',
        startedAt: s2StartIso,
        completedAt: s2EndIso,
        latencyMs: Math.max(0, s2EndMs - s2StartMs),
        summary: `Cola acotada con concurrencia=${concurrency} para proteger CPU/GPU.`,
        details: [`Sesión: ${sessionKey ?? 'sin sesión persistente'}`],
      },
      {
        stage: 'Ejecutar',
        order: 3,
        status: fallbackCount > 0 ? 'warning' : 'completed',
        startedAt: s3StartIso,
        completedAt: s3EndIso,
        latencyMs: Math.max(0, s3EndMs - s3StartMs),
        summary: `${completedCount}/${boundedTasks.length} ejecuciones completadas (${fallbackCount} en respaldo local).`,
        details: results.map((r) => `${r.functionId} [${r.trace.area}]: ${r.status} (${r.trace.latencyMs} ms)`),
      },
      {
        stage: 'Verificar',
        order: 4,
        status: allVerified ? 'completed' : 'warning',
        startedAt: s4StartIso,
        completedAt: s4EndIso,
        latencyMs: Math.max(0, s4EndMs - s4StartMs),
        summary: allVerified
          ? 'Verificación post-salida aprobada en todas las áreas.'
          : 'Algunas tareas registraron observaciones en verificación.',
        details: [`Áreas consolidadas: ${Object.keys(byArea).join(', ')}`],
      },
      {
        stage: 'Entregar',
        order: 5,
        status: 'completed',
        startedAt: s5StartIso,
        completedAt: s5EndIso,
        latencyMs: Math.max(0, s5EndMs - s5StartMs),
        summary: deliverySummary,
        details: [`Latencia total: ${Math.max(0, s5EndMs - startedAt)} ms`],
      },
    ];

    const verificationReport: TitanDetailedVerificationReport = {
      cycleCompleted: true,
      overallPassed: completedCount === boundedTasks.length && allVerified,
      preValidations: [
        {
          id: 'area-pre-bounds',
          name: 'Límite seguro de lote y concurrencia',
          passed: boundedTasks.length > 0 && concurrency <= 4,
          detail: `${boundedTasks.length} tarea(s), concurrencia ${concurrency}.`,
        },
      ],
      postChecks: [
        {
          id: 'area-post-verified',
          name: 'Verificación de resultados por área',
          passed: allVerified,
          detail: `${completedCount}/${boundedTasks.length} completas y verificadas.`,
        },
      ],
      incompatibilities: {
        detectedCount: 0,
        resolvedCount: 0,
        unresolvedCount: 0,
        items: [],
      },
      decisionContradictionsCount: 0,
      deliverySummary,
      verifiedAt: s5EndIso,
    };

    return {
      sessionId: sessionKey,
      totalTasks: boundedTasks.length,
      completedCount,
      fallbackCount,
      byArea,
      cycleStages,
      verificationReport,
      totalLatencyMs: Math.max(0, Date.now() - startedAt),
    };
  }
}

export function createTitanWorkspace(options?: TitanWorkspaceOptions): TitanWorkspace {
  return new TitanWorkspace(options);
}
