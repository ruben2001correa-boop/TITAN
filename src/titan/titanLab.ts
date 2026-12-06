import { createTitanCore } from './titanCore.ts';
import type {
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanLabCaseInput,
  TitanLabCaseResult,
  TitanLabControlledRegistrySnapshot,
  TitanLabFinding,
  TitanLabFindingCategory,
  TitanLabFollowUpResult,
  TitanLabFollowUpStatus,
  TitanLabPatternSummary,
  TitanLabReport,
} from './titanTypes.ts';

/**
 * LABORATORIO AISLADO DE PRUEBAS Y REGRESIÓN DE TITÁN (src/titan/titanLab.ts)
 *
 * - Ejecuta casos controlados sobre `one_pice`, `crear_imagenes`, `crear_musica` y `canvas`.
 * - Opera en modo `ephemeral: true` (y sin escribir sesiones normales) para no contaminar memoria.
 * - Mantiene un registro controlado en memoria/almacén aislado y acotado de hallazgos, patrones
 *   y seguimientos (`isolatedOnly: true`, `mutatesProductionMemory: false`, `affectsLiveResponses: false`).
 * - Usa concurrencia acotada y persistencia local segura con fallback automático en RAM.
 */

export interface TitanLabRunner {
  runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>>;
  recordIsolatedLabTrace?(event: {
    action: string;
    latencyMs: number;
    passed: boolean;
    fallbackUsed?: boolean;
    relatedFunctions?: TitanFunctionId[];
    detail?: string;
    error?: string;
  }): void;
}

export interface TitanLabFindingsRegistryOptions {
  maxFindings?: number;
  maxPatterns?: number;
  maxFollowUps?: number;
  latencyOutlierThresholdMs?: number;
  /** Ruta privada opcional en Node.js; `null` desactiva disco y usa solo RAM. */
  storageFilePath?: string | null;
  /** Permite desactivar persistencia en disco explícitamente (fallback automático a RAM). */
  enablePersistence?: boolean;
}

export interface TitanLabRegistryFullSnapshot {
  registry: TitanLabControlledRegistrySnapshot;
  findings: TitanLabFinding[];
  patterns: TitanLabPatternSummary[];
  followUps: TitanLabFollowUpResult[];
}

export interface TitanLabFindingsRegistry {
  recordRun(
    runId: string,
    results: TitanLabCaseResult[]
  ): {
    findings: TitanLabFinding[];
    patterns: TitanLabPatternSummary[];
    followUps: TitanLabFollowUpResult[];
    snapshot: TitanLabControlledRegistrySnapshot;
  };
  recordFollowUp(followUp: TitanLabFollowUpResult): TitanLabRegistryFullSnapshot;
  getSnapshot(): TitanLabControlledRegistrySnapshot;
  getFullSnapshot(): TitanLabRegistryFullSnapshot;
  clear(): void;
}

function buildPatternSummaryText(
  functionId: TitanFunctionId,
  category: TitanLabFindingCategory,
  occurrences: number,
  avgLatencyMs: number
): { summary: string; recommendation: string } {
  switch (category) {
    case 'assertion-failure':
      return {
        summary: `${occurrences} fallo(s) de verificación/aserción en ${functionId} (latencia media ${avgLatencyMs} ms).`,
        recommendation:
          'Revisar contrato de salida y aserciones del caso antes de cualquier cambio manual.',
      };
    case 'latency-outlier':
      return {
        summary: `${occurrences} ejecución(es) lentas detectadas en ${functionId} (media ${avgLatencyMs} ms).`,
        recommendation:
          'Mantener timeout corto y evaluar simplificación de entrada para perfil Tier 1.',
      };
    case 'fallback-pattern':
      return {
        summary: `${occurrences} caso(s) resueltos por respaldo local determinista en ${functionId} (${avgLatencyMs} ms).`,
        recommendation:
          'Comportamiento esperado en modo sin red/Tier 1; sin impacto en respuestas en vivo.',
      };
    case 'verification-passed':
      return {
        summary: `${occurrences} verificación(es) limpia(s) en ${functionId} (${avgLatencyMs} ms).`,
        recommendation: 'Estable en modo aislado; continuar monitoreo pasivo.',
      };
  }
}

interface NodeFsLike {
  existsSync(filePath: string): boolean;
  readFileSync(filePath: string, encoding: 'utf8'): string;
  mkdirSync(dirPath: string, options?: { recursive?: boolean }): void;
  writeFileSync(filePath: string, data: string, encoding: 'utf8'): void;
  renameSync(oldPath: string, newPath: string): void;
}

interface NodePathLike {
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
  dirname(filePath: string): string;
}

interface NodeProcessLike {
  cwd?: () => string;
  getBuiltinModule?: (moduleName: string) => unknown;
}

function getNodeLabStorageHelpers(): {
  fs: NodeFsLike;
  path: NodePathLike;
  cwd: () => string;
} | null {
  try {
    const proc = (globalThis as { process?: NodeProcessLike }).process;
    if (!proc || typeof proc.getBuiltinModule !== 'function') return null;
    const fsMod = (proc.getBuiltinModule('node:fs') ?? proc.getBuiltinModule('fs')) as
      | Partial<NodeFsLike>
      | undefined;
    const pathMod = (proc.getBuiltinModule('node:path') ?? proc.getBuiltinModule('path')) as
      | Partial<NodePathLike>
      | undefined;
    if (
      !fsMod ||
      !pathMod ||
      typeof fsMod.existsSync !== 'function' ||
      typeof fsMod.readFileSync !== 'function' ||
      typeof fsMod.mkdirSync !== 'function' ||
      typeof fsMod.writeFileSync !== 'function' ||
      typeof fsMod.renameSync !== 'function' ||
      typeof pathMod.resolve !== 'function' ||
      typeof pathMod.join !== 'function' ||
      typeof pathMod.dirname !== 'function'
    ) {
      return null;
    }
    const cwd = typeof proc.cwd === 'function' ? () => proc.cwd!() : () => '.';
    return {
      fs: fsMod as NodeFsLike,
      path: pathMod as NodePathLike,
      cwd,
    };
  } catch {
    return null;
  }
}

function sanitizeLabText(raw: string, maxLen = 280): string {
  return raw
    .replace(/\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/gi, '[recurso]')
    .replace(/\b(?:\.titan-memory|\.titan-lab|\.titan-bridge|\.chat-memory)\b/gi, '[almacen]')
    .replace(/(?:\/(?:app|tmp|var|etc|home|Users|usr|opt)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+)/g, '[ruta]')
    .replace(/\b(?:GEMINI_API_KEY|TITAN_BRIDGE_TOKEN|process\.env|\.env)\b/gi, '[reservado]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

interface PatternBucketRecord {
  functionId: TitanFunctionId;
  category: TitanLabFindingCategory;
  occurrences: number;
  totalLatencyMs: number;
  lastSeenAt: string;
}

interface PersistedLabRegistryFile {
  version: 1;
  totalRunsRecorded: number;
  lastUpdatedAt?: string;
  findings: TitanLabFinding[];
  patterns: Array<[string, PatternBucketRecord]>;
  followUps: TitanLabFollowUpResult[];
}

export function createTitanLabFindingsRegistry(
  options: TitanLabFindingsRegistryOptions = {}
): TitanLabFindingsRegistry {
  const maxFindings = Math.max(8, Math.min(120, options.maxFindings ?? 48));
  const maxPatterns = Math.max(4, Math.min(40, options.maxPatterns ?? 20));
  const maxFollowUps = Math.max(4, Math.min(60, options.maxFollowUps ?? 24));
  const latencyThresholdMs = Math.max(50, options.latencyOutlierThresholdMs ?? 900);

  const findings: TitanLabFinding[] = [];
  const followUps: TitanLabFollowUpResult[] = [];
  const patternBuckets = new Map<string, PatternBucketRecord>();

  let totalRunsRecorded = 0;
  let lastUpdatedAt: string | undefined;

  const nodeHelpers =
    options.enablePersistence === false || options.storageFilePath === null
      ? null
      : getNodeLabStorageHelpers();

  let targetFilePath: string | null = null;
  if (nodeHelpers) {
    try {
      const explicit =
        typeof options.storageFilePath === 'string' && options.storageFilePath.trim().length > 0
          ? options.storageFilePath.trim()
          : '';
      targetFilePath = explicit
        ? nodeHelpers.path.resolve(explicit)
        : nodeHelpers.path.join(
            nodeHelpers.path.resolve(nodeHelpers.cwd(), '.titan-lab'),
            'findings.json'
          );
    } catch {
      targetFilePath = null;
    }
  }

  let persistent = false;

  function loadFromDisk(): void {
    if (!nodeHelpers || !targetFilePath) {
      persistent = false;
      return;
    }
    try {
      if (!nodeHelpers.fs.existsSync(targetFilePath)) {
        persistent = true;
        return;
      }
      const raw = nodeHelpers.fs.readFileSync(targetFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedLabRegistryFile>;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.totalRunsRecorded === 'number' && parsed.totalRunsRecorded >= 0) {
          totalRunsRecorded = Math.floor(parsed.totalRunsRecorded);
        }
        if (typeof parsed.lastUpdatedAt === 'string') {
          lastUpdatedAt = parsed.lastUpdatedAt;
        }
        if (Array.isArray(parsed.findings)) {
          for (const f of parsed.findings.slice(-maxFindings)) {
            if (!f || typeof f.id !== 'string' || typeof f.functionId !== 'string') continue;
            findings.push({
              ...f,
              title: sanitizeLabText(f.title ?? '', 120),
              detail: sanitizeLabText(f.detail ?? '', 260),
              isolatedOnly: true,
              autoApplyToProduction: false,
            });
          }
        }
        if (Array.isArray(parsed.patterns)) {
          for (const entry of parsed.patterns.slice(-maxPatterns)) {
            if (!Array.isArray(entry) || entry.length !== 2) continue;
            const [key, bucket] = entry;
            if (typeof key !== 'string' || !bucket || typeof bucket.functionId !== 'string') continue;
            patternBuckets.set(key, {
              functionId: bucket.functionId,
              category: bucket.category,
              occurrences: Math.max(1, Math.floor(bucket.occurrences ?? 1)),
              totalLatencyMs: Math.max(0, Number(bucket.totalLatencyMs ?? 0)),
              lastSeenAt: typeof bucket.lastSeenAt === 'string' ? bucket.lastSeenAt : new Date().toISOString(),
            });
          }
        }
        if (Array.isArray(parsed.followUps)) {
          for (const fu of parsed.followUps.slice(-maxFollowUps)) {
            if (!fu || typeof fu.followUpId !== 'string' || typeof fu.caseId !== 'string') continue;
            followUps.push({
              ...fu,
              summary: sanitizeLabText(fu.summary ?? '', 260),
              isolatedOnly: true,
              mutatesProductionMemory: false,
              affectsLiveResponses: false,
            });
          }
        }
      }
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  function persistToDisk(): void {
    if (!nodeHelpers || !targetFilePath) {
      persistent = false;
      return;
    }
    try {
      const dir = nodeHelpers.path.dirname(targetFilePath);
      nodeHelpers.fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedLabRegistryFile = {
        version: 1,
        totalRunsRecorded,
        lastUpdatedAt,
        findings: findings.slice(-maxFindings),
        patterns: Array.from(patternBuckets.entries()).slice(-maxPatterns),
        followUps: followUps.slice(-maxFollowUps),
      };
      const tmpPath = `${targetFilePath}.tmp-${Date.now().toString(36)}`;
      nodeHelpers.fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      nodeHelpers.fs.renameSync(tmpPath, targetFilePath);
      persistent = true;
    } catch {
      persistent = false;
    }
  }

  loadFromDisk();

  function buildSnapshot(): TitanLabControlledRegistrySnapshot {
    return {
      enabled: true,
      isolatedOnly: true,
      mutatesProductionMemory: false,
      affectsLiveResponses: false,
      persistent,
      storageMode: persistent ? 'disk' : 'ram-fallback',
      maxStoredFindings: maxFindings,
      totalRunsRecorded,
      findingsCount: findings.length,
      patternsCount: patternBuckets.size,
      followUpsCount: followUps.length,
      ...(lastUpdatedAt ? { lastUpdatedAt } : {}),
    };
  }

  function listPatterns(): TitanLabPatternSummary[] {
    return Array.from(patternBuckets.entries())
      .map(([patternKey, bucket]) => {
        const avgLatencyMs =
          bucket.occurrences > 0
            ? Number((bucket.totalLatencyMs / bucket.occurrences).toFixed(2))
            : 0;
        const text = buildPatternSummaryText(
          bucket.functionId,
          bucket.category,
          bucket.occurrences,
          avgLatencyMs
        );
        return {
          patternKey,
          functionId: bucket.functionId,
          category: bucket.category,
          occurrences: bucket.occurrences,
          avgLatencyMs,
          summary: text.summary,
          recommendation: text.recommendation,
          lastSeenAt: bucket.lastSeenAt,
        };
      })
      .sort((a, b) => b.occurrences - a.occurrences || b.avgLatencyMs - a.avgLatencyMs);
  }

  function recordRun(runId: string, results: TitanLabCaseResult[]) {
    const nowIso = new Date().toISOString();
    totalRunsRecorded += 1;
    lastUpdatedAt = nowIso;

    const runFindings: TitanLabFinding[] = [];

    for (let idx = 0; idx < results.length; idx += 1) {
      const item = results[idx];
      let category: TitanLabFindingCategory;
      let severity: TitanLabFinding['severity'];
      let title: string;
      let detail: string;

      if (!item.passed || !item.verificationPassed) {
        category = 'assertion-failure';
        severity = 'critical';
        title = `Fallo controlado en ${item.functionId}`;
        detail = sanitizeLabText(
          item.error ?? 'El caso aislado no superó la verificación esperada.',
          240
        );
      } else if (item.latencyMs >= latencyThresholdMs) {
        category = 'latency-outlier';
        severity = 'warning';
        title = `Latencia elevada en ${item.functionId}`;
        detail = `Caso "${sanitizeLabText(item.label, 90)}" tardó ${item.latencyMs} ms (umbral ${latencyThresholdMs} ms).`;
      } else if (item.fallbackUsed) {
        category = 'fallback-pattern';
        severity = 'info';
        title = `Respaldo local verificado en ${item.functionId}`;
        detail = `Ejecución determinista aislada completada en ${item.latencyMs} ms.`;
      } else {
        category = 'verification-passed';
        severity = 'info';
        title = `Verificación limpia en ${item.functionId}`;
        detail = `Caso "${sanitizeLabText(item.label, 90)}" aprobado en ${item.latencyMs} ms.`;
      }

      const finding: TitanLabFinding = {
        id: `${runId}-f-${idx + 1}`,
        runId,
        caseId: item.id,
        functionId: item.functionId,
        category,
        severity,
        title,
        detail,
        observedLatencyMs: item.latencyMs,
        isolatedOnly: true,
        autoApplyToProduction: false,
        recordedAt: nowIso,
      };
      runFindings.push(finding);
      findings.push(finding);

      const patternKey = `${item.functionId}:${category}`;
      const existing = patternBuckets.get(patternKey);
      if (existing) {
        existing.occurrences += 1;
        existing.totalLatencyMs += item.latencyMs;
        existing.lastSeenAt = nowIso;
      } else {
        if (patternBuckets.size >= maxPatterns) {
          const oldestKey = patternBuckets.keys().next().value;
          if (oldestKey) patternBuckets.delete(oldestKey);
        }
        patternBuckets.set(patternKey, {
          functionId: item.functionId,
          category,
          occurrences: 1,
          totalLatencyMs: item.latencyMs,
          lastSeenAt: nowIso,
        });
      }
    }

    if (findings.length > maxFindings) {
      findings.splice(0, findings.length - maxFindings);
    }

    persistToDisk();

    return {
      findings: runFindings,
      patterns: listPatterns(),
      followUps: [...followUps],
      snapshot: buildSnapshot(),
    };
  }

  function recordFollowUp(followUp: TitanLabFollowUpResult): TitanLabRegistryFullSnapshot {
    const cleanEntry: TitanLabFollowUpResult = {
      ...followUp,
      summary: sanitizeLabText(followUp.summary, 260),
      isolatedOnly: true,
      mutatesProductionMemory: false,
      affectsLiveResponses: false,
    };
    followUps.push(cleanEntry);
    if (followUps.length > maxFollowUps) {
      followUps.splice(0, followUps.length - maxFollowUps);
    }
    lastUpdatedAt = cleanEntry.checkedAt;
    persistToDisk();
    return {
      registry: buildSnapshot(),
      findings: [...findings],
      patterns: listPatterns(),
      followUps: [...followUps],
    };
  }

  return {
    recordRun,
    recordFollowUp,
    getSnapshot: buildSnapshot,
    getFullSnapshot: () => ({
      registry: buildSnapshot(),
      findings: [...findings],
      patterns: listPatterns(),
      followUps: [...followUps],
    }),
    clear: () => {
      findings.length = 0;
      followUps.length = 0;
      patternBuckets.clear();
      totalRunsRecorded = 0;
      lastUpdatedAt = undefined;
      persistToDisk();
    },
  };
}

const sharedTitanLabRegistry = createTitanLabFindingsRegistry();

export function getTitanLabRegistrySnapshot(): TitanLabRegistryFullSnapshot {
  return sharedTitanLabRegistry.getFullSnapshot();
}

export function clearTitanLabRegistry(): void {
  sharedTitanLabRegistry.clear();
}

export const DEFAULT_TITAN_LAB_CASES: TitanLabCaseInput[] = [
  {
    id: 'lab-one-pice-dialogue',
    label: 'One Pice · Charla en primera persona con Robina',
    functionId: 'one_pice',
    input: {
      mode: 'dialogue',
      forceFallback: true,
      dialogue: {
        botId: 'robina',
        message: '¿Qué pistas deja el Siglo Vacío en estas piedras?',
        sceneState: { island: 'Ruinas del Sur', weather: 'bruma ligera', dangerLevel: 'medio' },
      },
    },
    expectSummaryIncludes: 'Robina:',
  },
  {
    id: 'lab-crear-imagenes-scene',
    label: 'Crea imágenes · Ilustración 16:9 de faro al amanecer',
    functionId: 'crear_imagenes',
    input: {
      prompt: 'Faro minimalista sobre acantilado iluminado al amanecer',
      action: 'create',
      aspectRatio: '16:9',
      forceFallback: true,
    },
    expectSummaryIncludes: '16:9',
    validate: (res) =>
      res.output.kind === 'crear_imagenes' &&
      res.output.generatedImage.dataUrl.startsWith('data:image/svg+xml') &&
      res.output.generatedImage.width === 800,
  },
  {
    id: 'lab-crear-musica-theme',
    label: 'Crear música · Pista ambiental synth a 112 BPM',
    functionId: 'crear_musica',
    input: {
      prompt: 'Melodía ambiental synth cálida con piano suave',
      bpm: 112,
      durationSec: 45,
      forceFallback: true,
    },
    expectSummaryIncludes: '112 BPM',
    validate: (res) =>
      res.output.kind === 'crear_musica' &&
      res.output.generatedAudio.dataUrl.startsWith('data:audio/wav;base64,') &&
      res.output.generatedAudio.noteSequence.length > 0,
  },
  {
    id: 'lab-canvas-slides',
    label: 'Canvas · Borrador de diapositivas modulares',
    functionId: 'canvas',
    input: {
      mode: 'slides',
      title: 'Resumen de Proyecto',
      prompt: 'Presentar hoja de ruta técnica en tres pasos claros',
      forceFallback: true,
    },
    expectSummaryIncludes: 'slides',
  },
];

export interface RunTitanLabOptions {
  titanCore?: TitanLabRunner;
  cases?: TitanLabCaseInput[];
  functionFilter?: TitanFunctionId[];
  concurrencyLimit?: number;
  timeoutMs?: number;
  forceFallback?: boolean;
  recordFindings?: boolean;
  registry?: TitanLabFindingsRegistry;
}

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export async function runTitanLabCase<K extends TitanFunctionId>(
  runner: TitanLabRunner,
  labCase: TitanLabCaseInput<K>,
  options: { timeoutMs?: number; forceFallback?: boolean } = {}
): Promise<TitanLabCaseResult> {
  const startedAt = Date.now();
  const effectiveTimeout = options.timeoutMs ?? 2000;

  try {
    const safeInput: TitanFunctionInputMap[K] = {
      ...labCase.input,
      ephemeral: true,
      sessionId: undefined,
      timeoutMs: labCase.input.timeoutMs ?? effectiveTimeout,
      forceFallback: options.forceFallback ?? labCase.input.forceFallback,
      source: 'titan-lab',
    };

    const result = await runner.runTitanFunction(labCase.functionId, safeInput);
    const verificationPassed = result.trace.verification.passed;

    let assertionOk = verificationPassed && result.output.summaryText.trim().length > 0;
    if (assertionOk && labCase.expectSummaryIncludes) {
      assertionOk = normalizePlain(result.output.summaryText).includes(
        normalizePlain(labCase.expectSummaryIncludes)
      );
    }
    if (assertionOk && labCase.validate) {
      assertionOk = labCase.validate(result);
    }

    return {
      id: labCase.id,
      label: labCase.label,
      functionId: labCase.functionId,
      passed: assertionOk,
      status: result.status,
      fallbackUsed: result.trace.fallbackUsed,
      verificationPassed,
      latencyMs: result.trace.latencyMs,
      summaryPreview: result.output.summaryText.slice(0, 140),
      ...(!assertionOk ? { error: 'La verificación o aserción del caso de prueba no se cumplió.' } : {}),
    };
  } catch (error) {
    return {
      id: labCase.id,
      label: labCase.label,
      functionId: labCase.functionId,
      passed: false,
      status: 'error',
      fallbackUsed: false,
      verificationPassed: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      summaryPreview: '',
      error: error instanceof Error ? error.message : 'Fallo inesperado en caso de laboratorio',
    };
  }
}

export async function runTitanLabSuite(
  options: RunTitanLabOptions = {}
): Promise<TitanLabReport> {
  const startedAt = Date.now();
  const runId = `lab-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const runner =
    options.titanCore ??
    createTitanCore({
      defaultTimeoutMs: options.timeoutMs ?? 2000,
    });

  const baseCases =
    Array.isArray(options.cases) && options.cases.length > 0
      ? options.cases
      : DEFAULT_TITAN_LAB_CASES;

  const filteredCases =
    Array.isArray(options.functionFilter) && options.functionFilter.length > 0
      ? baseCases.filter((c) => options.functionFilter!.includes(c.functionId))
      : baseCases;

  const boundedCases = filteredCases.slice(0, 12);
  const concurrency = Math.max(1, Math.min(2, options.concurrencyLimit ?? 2));
  const results: TitanLabCaseResult[] = [];

  for (let i = 0; i < boundedCases.length; i += concurrency) {
    const slice = boundedCases.slice(i, i + concurrency);
    const batch = await Promise.all(
      slice.map((labCase) =>
        runTitanLabCase(runner, labCase, {
          timeoutMs: options.timeoutMs,
          forceFallback: options.forceFallback,
        })
      )
    );
    results.push(...batch);
    if (i + concurrency < boundedCases.length) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const passedCases = results.filter((r) => r.passed).length;
  const fallbackUsedCount = results.filter((r) => r.fallbackUsed).length;
  const latencies = results.map((r) => r.latencyMs);
  const sumLatency = latencies.reduce((acc, n) => acc + n, 0);
  const maxLatencyMs = latencies.length > 0 ? Math.max(...latencies) : 0;

  let recorded:
    | {
        findings: TitanLabFinding[];
        patterns: TitanLabPatternSummary[];
        followUps: TitanLabFollowUpResult[];
        snapshot: TitanLabControlledRegistrySnapshot;
      }
    | undefined;

  if (options.recordFindings !== false) {
    const targetRegistry = options.registry ?? sharedTitanLabRegistry;
    recorded = targetRegistry.recordRun(runId, results);
  }

  const totalLatencyMs = Math.max(0, Date.now() - startedAt);
  if (typeof runner.recordIsolatedLabTrace === 'function') {
    const failedCase = results.find((r) => !r.passed);
    runner.recordIsolatedLabTrace({
      action: `runTitanLabSuite(${results.length} casos)`,
      latencyMs: totalLatencyMs,
      passed: passedCases === results.length,
      fallbackUsed: fallbackUsedCount > 0,
      relatedFunctions: Array.from(new Set(results.map((r) => r.functionId))),
      detail: `${passedCases}/${results.length} casos aprobados en laboratorio aislado`,
      ...(failedCase?.error ? { error: sanitizeLabText(failedCase.error, 180) } : {}),
    });
  }

  return {
    system: 'TITÁN',
    isolatedMemory: true,
    runId,
    totalCases: results.length,
    passedCases,
    failedCases: results.length - passedCases,
    fallbackUsedCount,
    totalLatencyMs,
    avgLatencyMs: results.length > 0 ? Number((sumLatency / results.length).toFixed(2)) : 0,
    maxLatencyMs,
    results,
    ...(recorded
      ? {
          findings: recorded.findings,
          patterns: recorded.patterns,
          followUps: recorded.followUps,
          controlledRegistry: recorded.snapshot,
        }
      : {}),
    ranAt: new Date().toISOString(),
  };
}

export interface RunTitanLabFollowUpOptions {
  findingId?: string;
  caseId?: string;
  functionId?: TitanFunctionId;
  titanCore?: TitanLabRunner;
  registry?: TitanLabFindingsRegistry;
  forceFallback?: boolean;
  timeoutMs?: number;
  latencyOutlierThresholdMs?: number;
  recordResult?: boolean;
  customCase?: TitanLabCaseInput;
}

export async function runTitanLabFollowUp(
  options: RunTitanLabFollowUpOptions = {}
): Promise<{
  followUp: TitanLabFollowUpResult;
  registrySnapshot: TitanLabRegistryFullSnapshot;
}> {
  const targetRegistry = options.registry ?? sharedTitanLabRegistry;
  const fullSnap = targetRegistry.getFullSnapshot();
  const targetFinding = options.findingId
    ? fullSnap.findings.find((item) => item.id === options.findingId)
    : undefined;

  const resolvedCaseId = options.caseId ?? targetFinding?.caseId;
  const resolvedFunctionId = options.functionId ?? targetFinding?.functionId;
  const previousCategory: TitanLabFindingCategory =
    targetFinding?.category ?? 'fallback-pattern';

  const selectedCase =
    options.customCase ??
    (resolvedCaseId ? DEFAULT_TITAN_LAB_CASES.find((c) => c.id === resolvedCaseId) : undefined) ??
    (resolvedFunctionId
      ? DEFAULT_TITAN_LAB_CASES.find((c) => c.functionId === resolvedFunctionId)
      : undefined) ??
    DEFAULT_TITAN_LAB_CASES[0];

  const runner =
    options.titanCore ??
    createTitanCore({
      defaultTimeoutMs: options.timeoutMs ?? 2000,
    });

  const caseResult = await runTitanLabCase(runner, selectedCase, {
    timeoutMs: options.timeoutMs ?? 2000,
    forceFallback: options.forceFallback ?? true,
  });

  const latencyThreshold = Math.max(50, options.latencyOutlierThresholdMs ?? 900);
  const failedVerification = !caseResult.passed || !caseResult.verificationPassed;
  const outlierStillActive =
    previousCategory === 'latency-outlier' && caseResult.latencyMs >= latencyThreshold;

  const status: TitanLabFollowUpStatus =
    failedVerification || outlierStillActive ? 'still-active' : 'covered';

  const summary =
    status === 'covered'
      ? `Seguimiento aislado en "${selectedCase.label}": patrón ${previousCategory} cubierto (${caseResult.latencyMs} ms, sin mutar memoria de producción).`
      : `Seguimiento aislado en "${selectedCase.label}": el patrón ${previousCategory} sigue activo (${
          caseResult.error ?? `${caseResult.latencyMs} ms`
        }).`;

  const checkedAt = new Date().toISOString();
  const followUp: TitanLabFollowUpResult = {
    followUpId: `fu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...(targetFinding ? { targetFindingId: targetFinding.id } : {}),
    caseId: selectedCase.id,
    functionId: selectedCase.functionId,
    previousCategory,
    status,
    summary,
    latencyMs: caseResult.latencyMs,
    verificationPassed: caseResult.verificationPassed,
    isolatedOnly: true,
    mutatesProductionMemory: false,
    affectsLiveResponses: false,
    checkedAt,
    caseResult,
  };

  const registrySnapshot =
    options.recordResult === false
      ? targetRegistry.getFullSnapshot()
      : targetRegistry.recordFollowUp(followUp);

  if (typeof runner.recordIsolatedLabTrace === 'function') {
    runner.recordIsolatedLabTrace({
      action: `runTitanLabFollowUp(${selectedCase.functionId})`,
      latencyMs: caseResult.latencyMs,
      passed: status === 'covered',
      fallbackUsed: caseResult.fallbackUsed,
      relatedFunctions: [selectedCase.functionId],
      detail: summary,
      ...(caseResult.error ? { error: sanitizeLabText(caseResult.error, 180) } : {}),
    });
  }

  return {
    followUp,
    registrySnapshot,
  };
}

export interface RunTitanCoordinationProbeOptions {
  goal?: string;
  functionId?: TitanFunctionId;
  issueDescription?: string;
  titanCore?: TitanLabRunner;
  registry?: TitanLabFindingsRegistry;
  forceFallback?: boolean;
  timeoutMs?: number;
}

export async function runTitanCoordinationRegressionProbe(
  options: RunTitanCoordinationProbeOptions = {}
): Promise<{
  followUp: TitanLabFollowUpResult;
  registrySnapshot: TitanLabRegistryFullSnapshot;
}> {
  const fnId: TitanFunctionId = options.functionId ?? 'canvas';
  const goalSnippet = sanitizeLabText(
    options.goal ?? 'Verificación de coordinación departamental',
    90
  );
  const issueNote = sanitizeLabText(options.issueDescription ?? '', 90);
  const customCase: TitanLabCaseInput = {
    id: `lab-coord-probe-${fnId}`,
    label: issueNote
      ? `Sonda coordinación (${fnId}): ${issueNote}`
      : `Sonda coordinación (${fnId}): ${goalSnippet}`,
    functionId: fnId,
    input:
      fnId === 'crear_imagenes'
        ? {
            prompt: goalSnippet,
            aspectRatio: '16:9',
            forceFallback: true,
          }
        : fnId === 'crear_musica'
          ? {
              prompt: goalSnippet,
              bpm: 108,
              forceFallback: true,
            }
          : fnId === 'one_pice'
            ? {
                mode: 'dialogue',
                prompt: goalSnippet,
                forceFallback: true,
              }
            : {
                mode: 'document',
                title: 'Sonda aislada de coordinación',
                prompt: goalSnippet,
                forceFallback: true,
              },
  };

  return runTitanLabFollowUp({
    caseId: customCase.id,
    functionId: fnId,
    titanCore: options.titanCore,
    registry: options.registry,
    forceFallback: options.forceFallback ?? true,
    timeoutMs: options.timeoutMs ?? 2000,
    customCase,
  });
}
