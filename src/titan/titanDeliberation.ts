import type {
  TitanAgentReview,
  TitanAgentStanceId,
  TitanConsultOptions,
  TitanCriticalChallenge,
  TitanCriticalJudgmentReport,
  TitanCycleStageRecord,
  TitanDecisionHistorySnapshot,
  TitanDeliberationConsultResult,
  TitanModerateLearningDelta,
  TitanModerateLearningSnapshot,
  TitanModerateLearningState,
  TitanProcessFaultOrImprovement,
  TitanSearchProvider,
  TitanSearchResult,
  TitanTribunalConfidenceBand,
  TitanTribunalVerdict,
  TitanTribunalVerdictItem,
} from './titanTypes.ts';

/**
 * FLUJO CONSOLIDADO DE DELIBERACIÓN CRÍTICA, JUZGADO Y APRENDIZAJE MODERADO
 * (src/titan/titanDeliberation.ts)
 *
 * Pipeline único:
 *   1. Búsqueda centralizada (con caché / respaldo offline seguro)
 *   2. Evaluación multi-agente con 4 posturas diferenciadas
 *   3. Juicio crítico (contradicciones, datos incompletos, afirmaciones no verificadas)
 *   4. Juzgado / Tribunal (veredicto: aceptado, matizado, rechazado + confianza)
 *   5. Detección de fallos/mejoras + aprendizaje moderado y validado en entorno aislado
 */

const MIN_WEIGHT = 0.65;
const MAX_WEIGHT = 1.35;
const MAX_STEP_PER_CYCLE = 0.06;
const MIN_CALIBRATION_OFFSET = -0.15;
const MAX_CALIBRATION_OFFSET = 0.15;
const MIN_RIGOR_PENALTY = 0.7;
const MAX_RIGOR_PENALTY = 1.35;
const MIN_TTL_MS = 60_000;
const MAX_TTL_MS = 20 * 60 * 1000;
const MAX_DELTA_HISTORY = 32;

const DEFAULT_STANCE_WEIGHTS: Record<TitanAgentStanceId, number> = {
  afirmativa: 1.0,
  'critica-esceptica': 1.0,
  'viabilidad-contexto': 1.0,
  'verificacion-temporal': 1.0,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round3(value: number): number {
  return Number(clamp(value, -100, 100).toFixed(3));
}

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeText(raw: string, maxLen = 280): string {
  return raw
    .replace(/\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/gi, '[recurso]')
    .replace(/\b(?:\.titan-memory|\.titan-lab|\.titan-bridge|\.chat-memory)\b/gi, '[almacen]')
    .replace(/(?:\/(?:app|tmp|var|etc|home|Users|usr|opt)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+)/g, '[ruta]')
    .replace(/\b(?:GEMINI_API_KEY|TITAN_BRIDGE_TOKEN|process\.env|\.env)\b/gi, '[reservado]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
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

function getNodeLearningStorageHelpers(): {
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

export interface TitanModerateLearningEngineOptions {
  storageFilePath?: string | null;
  enablePersistence?: boolean;
  maxStepPerCycle?: number;
}

interface PersistedLearningFile {
  version: 1;
  state: TitanModerateLearningState;
  recentDeltas: TitanModerateLearningDelta[];
}

export function createTitanModerateLearningEngine(
  options: TitanModerateLearningEngineOptions = {}
) {
  const stepCap = clamp(options.maxStepPerCycle ?? MAX_STEP_PER_CYCLE, 0.01, MAX_STEP_PER_CYCLE);
  const nodeHelpers =
    options.enablePersistence === false || options.storageFilePath === null
      ? null
      : getNodeLearningStorageHelpers();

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
            'moderate-learning.json'
          );
    } catch {
      targetFilePath = null;
    }
  }

  let persistent = false;
  let state: TitanModerateLearningState = {
    version: 1,
    stanceWeights: { ...DEFAULT_STANCE_WEIGHTS },
    confidenceCalibrationOffset: 0,
    recommendedSearchTtlMs: 5 * 60 * 1000,
    rigorPenaltyFactor: 1.0,
    totalCyclesApplied: 0,
    maxStepDelta: stepCap,
    isolatedOnly: true,
    mutatesBaseMemory: false,
    persistenceMode: 'ram-fallback',
    updatedAt: new Date().toISOString(),
  };
  const recentDeltas: TitanModerateLearningDelta[] = [];

  function loadFromDisk(): void {
    if (!nodeHelpers || !targetFilePath) {
      persistent = false;
      state.persistenceMode = 'ram-fallback';
      return;
    }
    try {
      if (!nodeHelpers.fs.existsSync(targetFilePath)) {
        persistent = true;
        state.persistenceMode = 'disk';
        return;
      }
      const raw = nodeHelpers.fs.readFileSync(targetFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedLearningFile>;
      if (parsed?.state && typeof parsed.state === 'object') {
        const loaded = parsed.state;
        state = {
          version: typeof loaded.version === 'number' ? Math.max(1, Math.floor(loaded.version)) : 1,
          stanceWeights: {
            afirmativa: clamp(loaded.stanceWeights?.afirmativa ?? 1, MIN_WEIGHT, MAX_WEIGHT),
            'critica-esceptica': clamp(
              loaded.stanceWeights?.['critica-esceptica'] ?? 1,
              MIN_WEIGHT,
              MAX_WEIGHT
            ),
            'viabilidad-contexto': clamp(
              loaded.stanceWeights?.['viabilidad-contexto'] ?? 1,
              MIN_WEIGHT,
              MAX_WEIGHT
            ),
            'verificacion-temporal': clamp(
              loaded.stanceWeights?.['verificacion-temporal'] ?? 1,
              MIN_WEIGHT,
              MAX_WEIGHT
            ),
          },
          confidenceCalibrationOffset: clamp(
            loaded.confidenceCalibrationOffset ?? 0,
            MIN_CALIBRATION_OFFSET,
            MAX_CALIBRATION_OFFSET
          ),
          recommendedSearchTtlMs: clamp(
            loaded.recommendedSearchTtlMs ?? 5 * 60 * 1000,
            MIN_TTL_MS,
            MAX_TTL_MS
          ),
          rigorPenaltyFactor: clamp(
            loaded.rigorPenaltyFactor ?? 1.0,
            MIN_RIGOR_PENALTY,
            MAX_RIGOR_PENALTY
          ),
          totalCyclesApplied: Math.max(0, Math.floor(loaded.totalCyclesApplied ?? 0)),
          maxStepDelta: stepCap,
          isolatedOnly: true,
          mutatesBaseMemory: false,
          persistenceMode: 'disk',
          updatedAt:
            typeof loaded.updatedAt === 'string' ? loaded.updatedAt : new Date().toISOString(),
        };
      }
      if (Array.isArray(parsed?.recentDeltas)) {
        recentDeltas.splice(0, recentDeltas.length, ...parsed.recentDeltas.slice(-MAX_DELTA_HISTORY));
      }
      persistent = true;
      state.persistenceMode = 'disk';
    } catch {
      persistent = false;
      state.persistenceMode = 'ram-fallback';
    }
  }

  function persistToDisk(): void {
    if (!nodeHelpers || !targetFilePath) {
      persistent = false;
      state.persistenceMode = 'ram-fallback';
      return;
    }
    try {
      nodeHelpers.fs.mkdirSync(nodeHelpers.path.dirname(targetFilePath), { recursive: true });
      const payload: PersistedLearningFile = {
        version: 1,
        state: { ...state, persistenceMode: 'disk' },
        recentDeltas: recentDeltas.slice(-MAX_DELTA_HISTORY),
      };
      const tmpPath = `${targetFilePath}.tmp-${Date.now().toString(36)}`;
      nodeHelpers.fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      nodeHelpers.fs.renameSync(tmpPath, targetFilePath);
      persistent = true;
      state.persistenceMode = 'disk';
    } catch {
      persistent = false;
      state.persistenceMode = 'ram-fallback';
    }
  }

  loadFromDisk();

  function getState(): TitanModerateLearningState {
    return {
      ...state,
      stanceWeights: { ...state.stanceWeights },
    };
  }

  function getSnapshot(): TitanModerateLearningSnapshot {
    return {
      state: getState(),
      recentDeltas: recentDeltas.map((d) => ({
        ...d,
        weightDeltas: { ...d.weightDeltas },
      })),
      bounds: {
        minWeight: MIN_WEIGHT,
        maxWeight: MAX_WEIGHT,
        maxStepPerCycle: stepCap,
        minCalibrationOffset: MIN_CALIBRATION_OFFSET,
        maxCalibrationOffset: MAX_CALIBRATION_OFFSET,
      },
    };
  }

  function validateAndApply(params: {
    cycleId: string;
    faults: TitanProcessFaultOrImprovement[];
    verdict: TitanTribunalVerdict;
    criticalJudgment: TitanCriticalJudgmentReport;
    search: TitanSearchResult;
    apply?: boolean;
  }): TitanModerateLearningDelta {
    const rawDeltas: Record<TitanAgentStanceId, number> = {
      afirmativa: 0,
      'critica-esceptica': 0,
      'viabilidad-contexto': 0,
      'verificacion-temporal': 0,
    };
    let rawCalDelta = 0;
    let rawRigorDelta = 0;
    let ttlAdjustmentMs = 0;

    for (const item of params.faults) {
      if (item.kind === 'contradiction' || item.kind === 'low-rigor') {
        rawDeltas['critica-esceptica'] += 0.025;
        rawDeltas.afirmativa -= 0.015;
        rawRigorDelta += 0.02;
        rawCalDelta -= 0.015;
      } else if (item.kind === 'temporal-stale') {
        rawDeltas['verificacion-temporal'] += 0.025;
        ttlAdjustmentMs -= 30_000;
        rawCalDelta -= 0.01;
      } else if (item.kind === 'missing-data' || item.kind === 'source-error') {
        rawDeltas['critica-esceptica'] += 0.015;
        rawDeltas['viabilidad-contexto'] += 0.015;
        rawCalDelta -= 0.015;
      } else if (item.kind === 'ambiguity') {
        rawDeltas['viabilidad-contexto'] += 0.02;
      } else if (item.kind === 'cache-optimization' && item.category === 'improvement') {
        ttlAdjustmentMs += 15_000;
      }
    }

    if (
      params.faults.every((f) => f.category === 'improvement') &&
      params.criticalJudgment.overallRigorScore >= 0.75 &&
      !params.search.offlineFallback
    ) {
      rawDeltas.afirmativa += 0.015;
      rawCalDelta += 0.01;
      rawRigorDelta -= 0.01;
    }

    const clampedDeltas: Record<TitanAgentStanceId, number> = {
      afirmativa: round3(clamp(rawDeltas.afirmativa, -stepCap, stepCap)),
      'critica-esceptica': round3(clamp(rawDeltas['critica-esceptica'], -stepCap, stepCap)),
      'viabilidad-contexto': round3(clamp(rawDeltas['viabilidad-contexto'], -stepCap, stepCap)),
      'verificacion-temporal': round3(
        clamp(rawDeltas['verificacion-temporal'], -stepCap, stepCap)
      ),
    };
    const clampedCalDelta = round3(clamp(rawCalDelta, -0.04, 0.04));
    const clampedRigorDelta = round3(clamp(rawRigorDelta, -0.04, 0.04));
    const boundedTtlDelta = Math.round(clamp(ttlAdjustmentMs, -45_000, 30_000));

    // Validación controlada en entorno aislado (shadow candidate) antes de guardar
    const candidateWeights: Record<TitanAgentStanceId, number> = {
      afirmativa: round3(
        clamp(state.stanceWeights.afirmativa + clampedDeltas.afirmativa, MIN_WEIGHT, MAX_WEIGHT)
      ),
      'critica-esceptica': round3(
        clamp(
          state.stanceWeights['critica-esceptica'] + clampedDeltas['critica-esceptica'],
          MIN_WEIGHT,
          MAX_WEIGHT
        )
      ),
      'viabilidad-contexto': round3(
        clamp(
          state.stanceWeights['viabilidad-contexto'] + clampedDeltas['viabilidad-contexto'],
          MIN_WEIGHT,
          MAX_WEIGHT
        )
      ),
      'verificacion-temporal': round3(
        clamp(
          state.stanceWeights['verificacion-temporal'] + clampedDeltas['verificacion-temporal'],
          MIN_WEIGHT,
          MAX_WEIGHT
        )
      ),
    };

    const candidateCal = round3(
      clamp(
        state.confidenceCalibrationOffset + clampedCalDelta,
        MIN_CALIBRATION_OFFSET,
        MAX_CALIBRATION_OFFSET
      )
    );
    const candidateRigor = round3(
      clamp(state.rigorPenaltyFactor + clampedRigorDelta, MIN_RIGOR_PENALTY, MAX_RIGOR_PENALTY)
    );
    const candidateTtl = Math.round(
      clamp(state.recommendedSearchTtlMs + boundedTtlDelta, MIN_TTL_MS, MAX_TTL_MS)
    );

    const weightsFiniteAndBounded = Object.values(candidateWeights).every(
      (w) => Number.isFinite(w) && w >= MIN_WEIGHT && w <= MAX_WEIGHT
    );
    const stepWithinCap = Object.values(clampedDeltas).every(
      (d) => Number.isFinite(d) && Math.abs(d) <= stepCap + 1e-6
    );
    const labValidated =
      weightsFiniteAndBounded &&
      stepWithinCap &&
      Number.isFinite(candidateCal) &&
      Number.isFinite(candidateRigor);

    const shouldApply = params.apply !== false && labValidated;
    const nowIso = new Date().toISOString();

    const appliedWeightDeltas: Record<TitanAgentStanceId, number> = {
      afirmativa: round3(candidateWeights.afirmativa - state.stanceWeights.afirmativa),
      'critica-esceptica': round3(
        candidateWeights['critica-esceptica'] - state.stanceWeights['critica-esceptica']
      ),
      'viabilidad-contexto': round3(
        candidateWeights['viabilidad-contexto'] - state.stanceWeights['viabilidad-contexto']
      ),
      'verificacion-temporal': round3(
        candidateWeights['verificacion-temporal'] - state.stanceWeights['verificacion-temporal']
      ),
    };

    const prevTtl = state.recommendedSearchTtlMs;
    if (shouldApply) {
      state = {
        ...state,
        version: state.version + 1,
        stanceWeights: candidateWeights,
        confidenceCalibrationOffset: candidateCal,
        rigorPenaltyFactor: candidateRigor,
        recommendedSearchTtlMs: candidateTtl,
        totalCyclesApplied: state.totalCyclesApplied + 1,
        persistenceMode: persistent ? 'disk' : 'ram-fallback',
        updatedAt: nowIso,
      };
    }

    const deltaRecord: TitanModerateLearningDelta = {
      cycleId: params.cycleId,
      applied: shouldApply,
      labValidated,
      validationReason: !labValidated
        ? 'Ajuste rechazado en validación aislada por exceder cotas de seguridad.'
        : params.apply === false
          ? 'Validado en laboratorio aislado sin aplicar (modo solo lectura).'
          : 'Ajuste gradual acotado validado en entorno aislado sin mutar memoria base.',
      isolatedOnly: true,
      mutatesBaseMemory: false,
      weightDeltas: shouldApply
        ? appliedWeightDeltas
        : {
            afirmativa: 0,
            'critica-esceptica': 0,
            'viabilidad-contexto': 0,
            'verificacion-temporal': 0,
          },
      calibrationDelta: shouldApply ? clampedCalDelta : 0,
      rigorDelta: shouldApply ? clampedRigorDelta : 0,
      ttlAdjustmentMs: shouldApply ? candidateTtl - prevTtl : 0,
      faultsProcessed: params.faults.length,
      recordedAt: nowIso,
    };

    if (shouldApply) {
      recentDeltas.push(deltaRecord);
      if (recentDeltas.length > MAX_DELTA_HISTORY) {
        recentDeltas.splice(0, recentDeltas.length - MAX_DELTA_HISTORY);
      }
      persistToDisk();
    }

    return deltaRecord;
  }

  function reset(): void {
    state = {
      version: 1,
      stanceWeights: { ...DEFAULT_STANCE_WEIGHTS },
      confidenceCalibrationOffset: 0,
      recommendedSearchTtlMs: 5 * 60 * 1000,
      rigorPenaltyFactor: 1.0,
      totalCyclesApplied: 0,
      maxStepDelta: stepCap,
      isolatedOnly: true,
      mutatesBaseMemory: false,
      persistenceMode: persistent ? 'disk' : 'ram-fallback',
      updatedAt: new Date().toISOString(),
    };
    recentDeltas.length = 0;
    persistToDisk();
  }

  return {
    getState,
    getSnapshot,
    validateAndApply,
    reset,
  };
}

export type TitanModerateLearningEngine = ReturnType<typeof createTitanModerateLearningEngine>;

const sharedModerateLearning = createTitanModerateLearningEngine();

export function getSharedTitanModerateLearningSnapshot(): TitanModerateLearningSnapshot {
  return sharedModerateLearning.getSnapshot();
}

function isTimeSensitiveQuery(query: string): boolean {
  const norm = normalizeText(query);
  return /\b(hoy|actual|actualmente|ahora|reciente|recientes|noticia|noticias|ultimo|ultima|ultimos|ultimas|2025|2026|2027|presidente|presidenta|primer ministro|precio|clima|version|vigente|quien es|elecciones)\b/.test(
    norm
  );
}

function isAmbiguousQuery(query: string): boolean {
  const tokens = normalizeText(query)
    .split(' ')
    .filter((t) => t.length >= 2);
  return tokens.length < 3 || /\b(eso|esto|aquello|algo|cosa|mejor|peor)\b/.test(normalizeText(query));
}

function hasContradictionCue(text: string): boolean {
  const norm = normalizeText(text);
  return /\b(sin embargo|no obstante|contradice|contradiccion|opuesto|disputa|conflicto|discrepancia|en duda|no verificado|sin confirmar)\b/.test(
    norm
  );
}

function isExplicitlyOutdatedStatement(statement: string, serverYear: number): boolean {
  const norm = normalizeText(statement);
  // Descartar referencias explícitamente pasadas (ej. "expresidente", "fue presidente hasta 2022", "mandato anterior")
  if (
    /\b(expresidente|ex presidente|expresidenta|ex presidenta|exmandatario|mandato anterior|dejo el cargo|fue presidente|fue presidenta|hasta (?:201\d|202[0-4]))\b/.test(
      norm
    )
  ) {
    return true;
  }
  const years = (norm.match(/\b(19\d\d|20\d\d)\b/g) ?? []).map(Number);
  if (years.length === 0) return false;
  const maxMentionedYear = Math.max(...years);
  // No marcar fechas de nacimiento o fundación lejanas (< serverYear - 15) si no hay verbo/cuño de mandato pasado
  if (maxMentionedYear < serverYear - 15) {
    return /\b(goberno|presidio|ocupo el cargo|mandato|periodo)\b/.test(norm);
  }
  // Si solo cita años recientes pasados (entre serverYear - 15 y serverYear - 3) sin indicar continuidad presente
  if (
    maxMentionedYear <= serverYear - 3 &&
    !/\b(desde|actual|actualmente|vigente|en el cargo|es el|es la)\b/.test(norm)
  ) {
    return true;
  }
  return false;
}

function buildLiveSnippetsContext(search: TitanSearchResult, serverTimestamp: string): string {
  const liveOrigin =
    search.sourceOrigin ??
    (search.offlineFallback ? 'offline-fallback' : search.cacheHit ? 'cache' : 'live-web');
  const providersList =
    search.providersUsed && search.providersUsed.length > 0
      ? ` · Fuentes directas: ${search.providersUsed.join(', ')}`
      : '';
  const snippets = search.sources
    .map((s) => (s.snippet ? `${s.title}: ${s.snippet}` : s.title))
    .filter(Boolean)
    .slice(0, 4)
    .join(' | ');
  return `Fecha servidor: ${serverTimestamp} · Origen: ${liveOrigin}${providersList}${snippets ? ` · Snippets: ${sanitizeText(snippets, 320)}` : ''}`;
}

function evaluateAgentsWithStances(params: {
  query: string;
  search: TitanSearchResult;
  serverTimestamp: string;
  weights: Record<TitanAgentStanceId, number>;
  decisionHistory?: TitanDecisionHistorySnapshot;
  userContextNote?: string;
}): TitanAgentReview[] {
  const { query, search, serverTimestamp, weights, decisionHistory, userContextNote } = params;
  const serverYear = new Date(serverTimestamp).getUTCFullYear();
  const verifiedEvidence = search.evidence.filter((e) => e.verified);
  const unverifiedEvidence = search.evidence.filter((e) => !e.verified);
  const timeSensitive = isTimeSensitiveQuery(query);
  const ambiguous = isAmbiguousQuery(query);
  const liveContextHeader = buildLiveSnippetsContext(search, serverTimestamp);
  const hasLiveOrCachedWeb = !search.offlineFallback && search.sources.length > 0;

  // 1. Postura Afirmativa y de Evidencia
  const t1 = Date.now();
  const affirmativeConfidence = clamp(
    0.25 +
      Math.min(0.45, search.sources.length * 0.14) +
      Math.min(0.22, verifiedEvidence.length * 0.08) +
      (search.sourceOrigin === 'live-web' ? 0.06 : 0) -
      (search.offlineFallback ? 0.2 : 0),
    0.15,
    0.96
  );
  const affirmativeReview: TitanAgentReview = {
    agentId: 'afirmativa',
    stanceLabel: 'Postura Afirmativa y Evidencia',
    roleSummary: 'Identifica hechos respaldados por fuentes en vivo y evidencia verificable.',
    position:
      verifiedEvidence.length > 0 && !search.offlineFallback ? 'respalda' : 'condiciona',
    confidence: round3(affirmativeConfidence),
    appliedWeight: weights.afirmativa,
    keyArguments: [
      liveContextHeader,
      search.sources.length > 0
        ? `Se encontraron ${search.sources.length} fuente(s) externas (${search.sourceOrigin ?? search.provider}) con ${verifiedEvidence.length} punto(s) de evidencia.`
        : 'No hay fuentes web externas disponibles; solo se cuenta con síntesis base acotada.',
      `Resumen recuperado (${search.provider}${search.cacheHit ? ', desde caché' : ''}): ${sanitizeText(search.summary, 200)}`,
    ],
    supportedClaims: verifiedEvidence.map((e) => e.statement).slice(0, 3),
    flaggedRisks:
      search.sources.length === 0 ? ['Falta respaldo de fuentes externas contrastadas.'] : [],
    latencyMs: Math.max(1, Date.now() - t1),
  };

  // 2. Postura Crítica / Escéptica
  const t2 = Date.now();
  const skepticRisks: string[] = [];
  if (search.offlineFallback) {
    skepticRisks.push('Modo sin conexión o fallo de fuente: cualquier dato específico del conocimiento base carece de confirmación en vivo.');
  }
  if (unverifiedEvidence.length > 0) {
    skepticRisks.push(`${unverifiedEvidence.length} afirmación(es) sin respaldo documental directo.`);
  }
  if (hasContradictionCue(search.summary)) {
    skepticRisks.push('El material recuperado contiene matices adversos o discrepancias internas.');
  }
  if (search.sources.length === 1) {
    skepticRisks.push('Fuente única: riesgo de sesgo o cobertura parcial.');
  }
  if ((decisionHistory?.contradictionsCount ?? 0) > 0) {
    skepticRisks.push(
      `La sesión registra ${decisionHistory!.contradictionsCount} contradicción(es) previa(s) que exigen cautela.`
    );
  }
  const skepticConfidence = clamp(
    0.45 + skepticRisks.length * 0.12 - verifiedEvidence.length * 0.04,
    0.25,
    0.95
  );
  const skepticReview: TitanAgentReview = {
    agentId: 'critica-esceptica',
    stanceLabel: 'Postura Crítica / Escéptica',
    roleSummary: 'Cuestiona lagunas, sesgos de fuente única y datos base desactualizados.',
    position: skepticRisks.length >= 2 ? 'cuestiona' : 'condiciona',
    confidence: round3(skepticConfidence),
    appliedWeight: weights['critica-esceptica'],
    keyArguments: [
      `Revisión crítica al ${serverTimestamp.slice(0, 10)}.`,
      ...(skepticRisks.length > 0
        ? skepticRisks
        : ['La evidencia en vivo supera la revisión escéptica básica sin lagunas críticas graves.']),
    ],
    supportedClaims: [],
    flaggedRisks: skepticRisks,
    latencyMs: Math.max(1, Date.now() - t2),
  };

  // 3. Postura de Viabilidad y Contexto
  const t3 = Date.now();
  const contextRisks: string[] = [];
  if (ambiguous) {
    contextRisks.push('La consulta es breve o abierta y admite interpretaciones múltiples.');
  }
  if (userContextNote && userContextNote.trim().length > 0) {
    contextRisks.push('Debe respetarse el contexto adicional proporcionado por la sesión.');
  }
  const viabilityConfidence = clamp(
    0.72 - (ambiguous ? 0.18 : 0) - (search.offlineFallback ? 0.12 : 0),
    0.3,
    0.94
  );
  const viabilityReview: TitanAgentReview = {
    agentId: 'viabilidad-contexto',
    stanceLabel: 'Postura de Viabilidad y Contexto',
    roleSummary: 'Evalúa aplicabilidad práctica, contexto actual del servidor y coherencia.',
    position: ambiguous ? 'condiciona' : 'respalda',
    confidence: round3(viabilityConfidence),
    appliedWeight: weights['viabilidad-contexto'],
    keyArguments: [
      `Contexto temporal del servidor: ${serverTimestamp}.`,
      ambiguous
        ? 'Conviene responder delimitando el alcance y ofreciendo aclaración opcional.'
        : 'La consulta tiene alcance operativo claro para emitir respuesta estructurada.',
      decisionHistory && decisionHistory.totalDecisions > 0
        ? `Contexto de sesión considerado (${decisionHistory.totalDecisions} decisiones previas registradas).`
        : 'Sin historial previo conflictivo en la sesión actual.',
    ],
    supportedClaims: !ambiguous ? ['Alcance de la consulta suficientemente acotado.'] : [],
    flaggedRisks: contextRisks,
    latencyMs: Math.max(1, Date.now() - t3),
  };

  // 4. Postura de Verificación Temporal Estricto (anclado a fecha real del servidor y snippets en vivo)
  const t4 = Date.now();
  const temporalRisks: string[] = [];
  const hasRecentEvidence = search.evidence.some(
    (e) => e.temporalTag === 'reciente' || e.temporalTag === 'vigente'
  );
  const outdatedItemsCount = search.evidence.filter((e) =>
    isExplicitlyOutdatedStatement(e.statement, serverYear)
  ).length;

  if (search.staleFallback) {
    temporalRisks.push('Se utilizó caché vencida por indisponibilidad temporal de la fuente en vivo.');
  }
  if (timeSensitive && search.offlineFallback) {
    temporalRisks.push(
      `Fecha del servidor ${serverTimestamp}: no se puede validar vigencia en modo sin conexión; se descarta asumir datos base antiguos.`
    );
  } else if (timeSensitive && !hasLiveOrCachedWeb) {
    temporalRisks.push('Consulta sensible al tiempo sin respaldo web en vivo o caché verificada.');
  } else if (timeSensitive && !hasRecentEvidence && search.sourceOrigin !== 'live-web') {
    temporalRisks.push('Consulta sensible al tiempo sin marca temporal reciente explícita.');
  }
  if (outdatedItemsCount > 0) {
    temporalRisks.push(
      `Se detectaron ${outdatedItemsCount} fragmento(s) potencialmente vencido(s) respecto al año ${serverYear} para descarte/matiz.`
    );
  }

  const liveBackedCurrent =
    hasLiveOrCachedWeb && !search.staleFallback && (hasRecentEvidence || search.sourceOrigin === 'live-web');

  const temporalConfidence = clamp(
    timeSensitive
      ? liveBackedCurrent && outdatedItemsCount === 0
        ? 0.88
        : liveBackedCurrent
          ? 0.72
          : 0.36
      : 0.84,
    0.2,
    0.95
  );
  const temporalReview: TitanAgentReview = {
    agentId: 'verificacion-temporal',
    stanceLabel: 'Postura de Verificación Temporal',
    roleSummary:
      'Ancla el análisis a la fecha real del servidor, descarta conocimiento base vencido y prioriza evidencia descargada en vivo.',
    position: temporalRisks.length > 0 ? 'advierte' : 'respalda',
    confidence: round3(temporalConfidence),
    appliedWeight: weights['verificacion-temporal'],
    keyArguments: [
      `Reloj autoritativo del servidor: ${serverTimestamp} (año ${serverYear}). Prioridad absoluta a snippets en vivo (${search.sourceOrigin ?? search.provider}).`,
      ...(temporalRisks.length > 0
        ? temporalRisks
        : [
            timeSensitive
              ? `Evidencia descargada en vivo (${search.fetchedAt}) vigente respecto a ${serverTimestamp}; conocimiento base previo no verificado descartado.`
              : 'La consulta no depende de datos volátiles de última hora.',
          ]),
    ],
    supportedClaims:
      temporalRisks.length === 0
        ? [`Vigencia validada contra reloj del servidor (${serverTimestamp.slice(0, 10)}).`]
        : [],
    flaggedRisks: temporalRisks,
    latencyMs: Math.max(1, Date.now() - t4),
  };

  return [affirmativeReview, skepticReview, viabilityReview, temporalReview];
}

function runCriticalJudgment(params: {
  query: string;
  search: TitanSearchResult;
  serverTimestamp: string;
  agentReviews: TitanAgentReview[];
  rigorPenaltyFactor: number;
  decisionHistory?: TitanDecisionHistorySnapshot;
}): TitanCriticalJudgmentReport {
  const startedAt = Date.now();
  const { query, search, serverTimestamp, agentReviews, rigorPenaltyFactor, decisionHistory } = params;
  const serverYear = new Date(serverTimestamp).getUTCFullYear();
  const challenges: TitanCriticalChallenge[] = [];
  const unresolvedGaps: string[] = [];

  // A. Detectar contradicciones
  let contradictionsFound = 0;
  if (hasContradictionCue(search.summary)) {
    contradictionsFound += 1;
    challenges.push({
      id: 'crit-contra-evidence',
      kind: 'contradiction',
      severity: 'warning',
      targetClaim: sanitizeText(search.summary, 140),
      questioning:
        'La síntesis recuperada incluye matices opuestos o discrepancias que impiden una afirmación absoluta.',
      raisedBy: ['critica-esceptica', 'afirmativa'],
      resolvedByEvidence: false,
    });
    unresolvedGaps.push('Existen matices contrapuestos dentro de la evidencia consultada.');
  }

  if ((decisionHistory?.contradictionsCount ?? 0) > 0) {
    contradictionsFound += 1;
    const latestAlert = decisionHistory?.alerts.at(-1);
    challenges.push({
      id: 'crit-contra-session',
      kind: 'contradiction',
      severity: 'warning',
      targetClaim: latestAlert?.topic ?? 'Decisión previa de sesión',
      questioning:
        latestAlert?.description ??
        'Se detectó un conflicto con decisiones previas de la misma sesión.',
      raisedBy: ['critica-esceptica', 'viabilidad-contexto'],
      resolvedByEvidence: false,
    });
    unresolvedGaps.push('Conviene alinear o confirmar explícitamente el criterio respecto a decisiones previas.');
  }

  // B. Detectar datos incompletos
  let incompleteDataCount = 0;
  if (search.sources.length === 0 || isAmbiguousQuery(query)) {
    incompleteDataCount += 1;
    challenges.push({
      id: 'crit-incomplete-1',
      kind: 'incomplete-data',
      severity: search.sources.length === 0 ? 'warning' : 'info',
      targetClaim: sanitizeText(query, 120),
      questioning:
        search.sources.length === 0
          ? 'No se disponen de fuentes contrastadas suficientes para cerrar todos los extremos de la consulta.'
          : 'La consulta es amplia o ambigua; faltan restricciones de contexto para mayor precisión.',
      raisedBy: ['critica-esceptica', 'viabilidad-contexto'],
      resolvedByEvidence: false,
    });
    unresolvedGaps.push(
      search.sources.length === 0
        ? 'Faltan fuentes externas verificables.'
        : 'Falta acotar alcance o detalle de la pregunta.'
    );
  }

  // C. Detectar afirmaciones no verificadas
  const unverifiedItems = search.evidence.filter((e) => !e.verified);
  const unverifiedClaimsCount = unverifiedItems.length;
  if (unverifiedClaimsCount > 0 || search.offlineFallback) {
    challenges.push({
      id: 'crit-unverified-1',
      kind: 'unverified-claim',
      severity: search.offlineFallback ? 'critical' : 'warning',
      targetClaim: sanitizeText(unverifiedItems[0]?.statement ?? search.summary, 140),
      questioning: search.offlineFallback
        ? 'La fuente externa falló o está sin conexión; cualquier dato previo del conocimiento base se descarta como no confirmado.'
        : `${unverifiedClaimsCount} punto(s) no cuentan con enlace de fuente verificado.`,
      raisedBy: ['critica-esceptica'],
      resolvedByEvidence: false,
    });
    unresolvedGaps.push('Separar explícitamente la evidencia en vivo verificada de lo inferido o vencido.');
  }

  // D. Incertidumbre temporal o datos vencidos respecto a la fecha real del servidor
  const hasOutdatedEvidence = search.evidence.some((e) =>
    isExplicitlyOutdatedStatement(e.statement, serverYear)
  );
  if (
    search.staleFallback ||
    hasOutdatedEvidence ||
    (isTimeSensitiveQuery(query) &&
      search.sourceOrigin !== 'live-web' &&
      !search.evidence.some((e) => e.temporalTag === 'reciente' || e.temporalTag === 'vigente'))
  ) {
    challenges.push({
      id: 'crit-temporal-1',
      kind: 'temporal-uncertainty',
      severity: hasOutdatedEvidence ? 'critical' : 'warning',
      targetClaim: sanitizeText(query, 120),
      questioning: search.staleFallback
        ? `Los datos provienen de caché vencida respecto al reloj del servidor (${serverTimestamp}).`
        : hasOutdatedEvidence
          ? `Se detectaron referencias potencialmente vencidas frente al año actual del servidor (${serverYear}); el juez priorizará evidencia reciente en vivo.`
          : `La consulta requiere vigencia al ${serverTimestamp.slice(0, 10)} y no hay confirmación en vivo reciente.`,
      raisedBy: ['verificacion-temporal'],
      resolvedByEvidence: false,
    });
    unresolvedGaps.push(`Vigencia temporal contrastada contra fecha del servidor (${serverTimestamp.slice(0, 10)}).`);
  }

  const penalty =
    (contradictionsFound * 0.16 +
      incompleteDataCount * 0.12 +
      Math.min(0.28, unverifiedClaimsCount * 0.09) +
      (hasOutdatedEvidence ? 0.14 : 0) +
      (search.staleFallback ? 0.12 : 0)) *
    rigorPenaltyFactor;

  const avgAgentConf =
    agentReviews.reduce((acc, r) => acc + r.confidence, 0) / Math.max(1, agentReviews.length);
  const overallRigorScore = round3(clamp(avgAgentConf - penalty + 0.15, 0.12, 0.96));

  const summary =
    challenges.length === 0
      ? `Juicio crítico favorable al ${serverTimestamp.slice(0, 10)} (rigor ${Math.round(overallRigorScore * 100)}%): sin contradicciones ni datos vencidos.`
      : `Juicio crítico al ${serverTimestamp.slice(0, 10)} detectó ${challenges.length} objeción(es) (contradicciones=${contradictionsFound}, incompletos=${incompleteDataCount}, sin verificar=${unverifiedClaimsCount}; rigor=${Math.round(overallRigorScore * 100)}%).`;

  return {
    overallRigorScore,
    contradictionsFound,
    incompleteDataCount,
    unverifiedClaimsCount,
    challenges,
    unresolvedGaps,
    summary,
    latencyMs: Math.max(1, Date.now() - startedAt),
  };
}

function runTribunalVerdict(params: {
  verdictId: string;
  query: string;
  search: TitanSearchResult;
  serverTimestamp: string;
  agentReviews: TitanAgentReview[];
  criticalJudgment: TitanCriticalJudgmentReport;
  learningState: TitanModerateLearningState;
}): TitanTribunalVerdict {
  const startedAt = Date.now();
  const { verdictId, query, search, serverTimestamp, agentReviews, criticalJudgment, learningState } =
    params;
  const serverYear = new Date(serverTimestamp).getUTCFullYear();
  const timeSensitive = isTimeSensitiveQuery(query);

  const weightedScoreBreakdown = {} as Record<TitanAgentStanceId, number>;
  let weightSum = 0;
  let weightedSum = 0;

  for (const review of agentReviews) {
    const polarityFactor =
      review.position === 'respalda'
        ? 1.0
        : review.position === 'condiciona'
          ? 0.65
          : review.position === 'advierte'
            ? 0.45
            : 0.35;
    const score = round3(review.confidence * polarityFactor * review.appliedWeight);
    weightedScoreBreakdown[review.agentId] = score;
    weightedSum += score;
    weightSum += review.appliedWeight;
  }

  const baseConfidence = weightSum > 0 ? weightedSum / weightSum : 0.5;
  const rawConfidence =
    baseConfidence * 0.55 +
    criticalJudgment.overallRigorScore * 0.45 +
    learningState.confidenceCalibrationOffset +
    (search.sourceOrigin === 'live-web' ? 0.04 : 0) -
    (search.offlineFallback ? 0.15 : 0);

  const confidenceScore = round3(clamp(rawConfidence, 0.12, 0.96));
  const confidenceBand: TitanTribunalConfidenceBand =
    confidenceScore >= 0.72 ? 'alta' : confidenceScore >= 0.45 ? 'media' : 'baja';

  const accepted: TitanTribunalVerdictItem[] = [];
  const qualified: TitanTribunalVerdictItem[] = [];
  const rejected: TitanTribunalVerdictItem[] = [];

  const hasInternalContradiction = criticalJudgment.contradictionsFound > 0;
  const temporalFlagged = criticalJudgment.challenges.some((c) => c.kind === 'temporal-uncertainty');

  // El juez prioriza evidencia descargada en vivo / caché válida y descarta datos vencidos o no verificados
  for (const ev of search.evidence) {
    if (search.offlineFallback || !ev.verified) {
      if (search.offlineFallback) {
        rejected.push({
          statement: ev.statement,
          rationale:
            `Descartado por el juzgado al ${serverTimestamp.slice(0, 10)}: sin fuente externa en vivo verificable (conocimiento base previo no se asume como vigente).`,
          sourcesCount: 0,
        });
      } else {
        qualified.push({
          statement: ev.statement,
          rationale: 'Matizado: afirmación sin enlace directo verificado en la evidencia.',
          sourcesCount: search.sources.length,
        });
      }
      continue;
    }

    if (timeSensitive && isExplicitlyOutdatedStatement(ev.statement, serverYear)) {
      rejected.push({
        statement: ev.statement,
        rationale: `Descartado por el juez por obsolescencia temporal frente a la fecha del servidor (${serverTimestamp.slice(0, 10)}).`,
        sourcesCount: search.sources.length,
      });
      continue;
    }

    if (
      hasInternalContradiction ||
      search.staleFallback ||
      (temporalFlagged && search.sourceOrigin !== 'live-web' && ev.temporalTag === 'sin-fecha')
    ) {
      qualified.push({
        statement: ev.statement,
        rationale: search.staleFallback
          ? `Aceptado con matiz temporal (${serverTimestamp.slice(0, 10)}): proviene de caché previa ante indisponibilidad actual.`
          : hasInternalContradiction
            ? 'Aceptado con matiz: existen posturas o condiciones contrapuestas que delimitan su alcance.'
            : 'Aceptado con matiz temporal: requiere validar vigencia reciente.',
        sourcesCount: search.sources.length,
      });
    } else {
      accepted.push({
        statement: ev.statement,
        rationale: `Priorizado y aceptado desde evidencia ${search.sourceOrigin ?? search.provider} vigente al ${serverTimestamp.slice(0, 10)}.`,
        sourcesCount: search.sources.length,
      });
    }
  }

  if (accepted.length === 0 && qualified.length === 0 && rejected.length === 0) {
    qualified.push({
      statement: `Consulta "${sanitizeText(query, 120)}" en evaluación preliminar.`,
      rationale: 'Sin evidencia suficiente para emisión categórica; se entrega guía prudente.',
      sourcesCount: search.sources.length,
    });
  }

  const verdictSummary = `Veredicto (${confidenceBand.toUpperCase()} · ${Math.round(confidenceScore * 100)}%): ${accepted.length} aceptado(s), ${qualified.length} matizado(s), ${rejected.length} rechazado(s).`;
  const rulingRationale = [
    `Reloj servidor=${serverTimestamp}.`,
    criticalJudgment.summary,
    search.cacheHit
      ? search.staleFallback
        ? 'Evidencia recuperada de caché de respaldo por fallo externo.'
        : 'Evidencia obtenida de caché vigente.'
      : search.offlineFallback
        ? 'Búsqueda externa no disponible; conocimiento base vencido descartado sin afirmar hechos no confirmados.'
        : `Evidencia en vivo (${search.sourceOrigin ?? search.provider}) priorizada con ${search.sources.length} fuente(s).`,
  ].join(' ');

  return {
    verdictId,
    accepted,
    qualified,
    rejected,
    confidenceScore,
    confidenceBand,
    verdictSummary,
    rulingRationale,
    weightedScoreBreakdown,
    latencyMs: Math.max(1, Date.now() - startedAt),
  };
}

function detectProcessFaultsAndImprovements(params: {
  query: string;
  search: TitanSearchResult;
  criticalJudgment: TitanCriticalJudgmentReport;
  verdict: TitanTribunalVerdict;
}): TitanProcessFaultOrImprovement[] {
  const items: TitanProcessFaultOrImprovement[] = [];

  if (params.search.offlineFallback) {
    items.push({
      id: 'fi-source-offline',
      category: 'fault',
      kind: 'source-error',
      severity: 'warning',
      component: 'search-cache',
      description:
        params.search.errorDetail ||
        'La fuente de búsqueda externa no estuvo disponible y se activó respaldo seguro.',
      suggestedAction: 'Reintentar actualización cuando se restablezca conectividad o API.',
    });
  }

  if (params.search.staleFallback) {
    items.push({
      id: 'fi-temporal-stale',
      category: 'fault',
      kind: 'temporal-stale',
      severity: 'warning',
      component: 'search-cache',
      description: 'Se sirvió una entrada de caché vencida ante fallo de actualización.',
      suggestedAction: 'Reducir ligeramente TTL recomendado para temas volátiles.',
    });
  }

  if (params.criticalJudgment.contradictionsFound > 0) {
    items.push({
      id: 'fi-contradiction',
      category: 'fault',
      kind: 'contradiction',
      severity: 'warning',
      component: 'critical-tribunal',
      description: `Se detectaron ${params.criticalJudgment.contradictionsFound} contradicción(es) durante el juicio crítico.`,
      suggestedAction:
        'Incrementar moderadamente peso de postura crítica y presentar matices explícitos.',
    });
  }

  if (params.search.sources.length === 0 && !params.search.offlineFallback) {
    items.push({
      id: 'fi-missing-sources',
      category: 'fault',
      kind: 'missing-data',
      severity: 'warning',
      component: 'search-cache',
      description: 'La respuesta externa llegó sin referencias de fuentes adjuntas.',
      suggestedAction: 'Aumentar cautela en puntuación de confianza del juzgado.',
    });
  }

  if (isAmbiguousQuery(params.query)) {
    items.push({
      id: 'fi-ambiguity',
      category: 'improvement',
      kind: 'ambiguity',
      severity: 'info',
      component: 'critical-tribunal',
      description: 'La consulta original es breve o ambigua.',
      suggestedAction: 'Sugerir al usuario precisar alcance o criterio temporal si requiere mayor exactitud.',
    });
  }

  if (params.criticalJudgment.overallRigorScore < 0.55) {
    items.push({
      id: 'fi-low-rigor',
      category: 'fault',
      kind: 'low-rigor',
      severity: 'warning',
      component: 'critical-tribunal',
      description: `Índice de rigor crítico bajo (${Math.round(params.criticalJudgment.overallRigorScore * 100)}%).`,
      suggestedAction: 'Aplicar ajuste moderado de calibración conservadora.',
    });
  }

  if (params.search.cacheHit && !params.search.staleFallback) {
    items.push({
      id: 'fi-cache-hit',
      category: 'improvement',
      kind: 'cache-optimization',
      severity: 'info',
      component: 'search-cache',
      description: 'Consulta resuelta desde caché vigente evitando llamada repetida al exterior.',
      suggestedAction: 'Mantener TTL equilibrado para consultas recurrentes.',
    });
  }

  return items;
}

function buildConsolidatedFinalAnswer(params: {
  query: string;
  search: TitanSearchResult;
  verdict: TitanTribunalVerdict;
  criticalJudgment: TitanCriticalJudgmentReport;
}): string {
  const { search, verdict, criticalJudgment } = params;
  const parts: string[] = [];

  if (verdict.accepted.length > 0) {
    parts.push(verdict.accepted.map((item) => item.statement).join(' '));
  } else if (verdict.qualified.length > 0 && !search.offlineFallback) {
    parts.push(verdict.qualified.map((item) => item.statement).join(' '));
  } else {
    parts.push(search.summary);
  }

  if (verdict.qualified.length > 0 && verdict.accepted.length > 0) {
    parts.push(
      `Matices importantes: ${verdict.qualified
        .slice(0, 2)
        .map((q) => q.statement)
        .join(' ')}`
    );
  }

  if (verdict.rejected.length > 0) {
    parts.push(
      `Nota de verificación: ${verdict.rejected[0].rationale}`
    );
  } else if (criticalJudgment.unresolvedGaps.length > 0 && verdict.confidenceBand !== 'alta') {
    parts.push(`Observación crítica: ${criticalJudgment.unresolvedGaps[0]}`);
  }

  return parts.join('\n\n').trim();
}

export async function runConsolidatedConsultation(
  query: string,
  options: TitanConsultOptions & {
    learningEngine?: TitanModerateLearningEngine;
    decisionHistory?: TitanDecisionHistorySnapshot;
  } = {}
): Promise<TitanDeliberationConsultResult> {
  const startedAt = Date.now();
  const cleanQuery = sanitizeText(query, 280);
  if (!cleanQuery) {
    throw new Error('La consulta no puede estar vacía.');
  }

  const consultId = `consult-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const learningEngine = options.learningEngine ?? sharedModerateLearning;
  const currentLearning = learningEngine.getState();

  // Etapa 1: Comprender + Búsqueda centralizada (con caché o respaldo seguro)
  const s1Start = Date.now();
  const initialServerTimestamp = new Date().toISOString();
  const defaultOfflineProvider: TitanSearchProvider = async (q) => {
    const nowIso = new Date().toISOString();
    const summary = `Consulta local acotada sobre "${sanitizeText(q, 120)}": sin conector web externo adjunto en esta ejecución; se requiere verificación de fuente externa para datos de actualidad.`;
    return {
      query: q,
      normalizedKey: normalizeText(q),
      summary,
      sources: [],
      evidence: [
        {
          id: 'ev-local-1',
          statement: summary,
          temporalTag: 'sin-fecha',
          verified: false,
        },
      ],
      cacheHit: false,
      staleFallback: false,
      offlineFallback: true,
      provider: 'offline-fallback',
      sourceOrigin: 'offline-fallback',
      serverTimestamp: nowIso,
      fetchedAt: nowIso,
      expiresAt: nowIso,
      ttlMs: 0,
      latencyMs: 1,
    };
  };

  const searchProvider = options.searchProvider ?? defaultOfflineProvider;
  const searchResult = await searchProvider(cleanQuery, {
    forceOffline: options.forceOffline,
    bypassCache: options.bypassCache,
    ttlMs: options.ttlMs ?? currentLearning.recommendedSearchTtlMs,
    allowStaleOnFailure: options.allowStaleOnFailure,
  });
  const serverTimestamp = searchResult.serverTimestamp || initialServerTimestamp;
  const s1Latency = Math.max(1, Date.now() - s1Start);

  // Etapa 2: Planificar + Evaluación Multi-Agente (4 posturas diferenciadas)
  const s2Start = Date.now();
  const agentReviews = evaluateAgentsWithStances({
    query: cleanQuery,
    search: searchResult,
    serverTimestamp,
    weights: currentLearning.stanceWeights,
    decisionHistory: options.decisionHistory,
    userContextNote: options.userContextNote,
  });
  const s2Latency = Math.max(1, Date.now() - s2Start);

  // Etapa 3: Ejecutar Juicio Crítico
  const s3Start = Date.now();
  const criticalJudgment = runCriticalJudgment({
    query: cleanQuery,
    search: searchResult,
    serverTimestamp,
    agentReviews,
    rigorPenaltyFactor: currentLearning.rigorPenaltyFactor,
    decisionHistory: options.decisionHistory,
  });
  const s3Latency = Math.max(1, Date.now() - s3Start);

  // Etapa 4: Verificar vía Juzgado / Tribunal + Detectar Fallos/Mejoras
  const s4Start = Date.now();
  const verdict = runTribunalVerdict({
    verdictId: `juzgado-${consultId}`,
    query: cleanQuery,
    search: searchResult,
    serverTimestamp,
    agentReviews,
    criticalJudgment,
    learningState: currentLearning,
  });
  const faultsAndImprovements = detectProcessFaultsAndImprovements({
    query: cleanQuery,
    search: searchResult,
    criticalJudgment,
    verdict,
  });
  const s4Latency = Math.max(1, Date.now() - s4Start);

  // Etapa 5: Aprendizaje Moderado Aislado + Entrega Unificada
  const s5Start = Date.now();
  const learningUpdate = learningEngine.validateAndApply({
    cycleId: consultId,
    faults: faultsAndImprovements,
    verdict,
    criticalJudgment,
    search: searchResult,
    apply: options.applyModerateLearning !== false,
  });
  const updatedLearningState = learningEngine.getState();
  const finalAnswer = buildConsolidatedFinalAnswer({
    query: cleanQuery,
    search: searchResult,
    verdict,
    criticalJudgment,
  });
  const s5Latency = Math.max(1, Date.now() - s5Start);

  const stageTs = (ms: number) => new Date(ms).toISOString();
  const s1End = s1Start + s1Latency;
  const s2End = s2Start + s2Latency;
  const s3End = s3Start + s3Latency;
  const s4End = s4Start + s4Latency;
  const s5End = s5Start + s5Latency;

  const cycleStages: TitanCycleStageRecord[] = [
    {
      stage: 'Comprender',
      order: 1,
      status: searchResult.offlineFallback ? 'warning' : 'completed',
      startedAt: stageTs(s1Start),
      completedAt: stageTs(s1End),
      latencyMs: s1Latency,
      summary: searchResult.cacheHit
        ? `Búsqueda resuelta desde caché (${searchResult.staleFallback ? 'respaldo vencido' : 'vigente'}).`
        : searchResult.offlineFallback
          ? 'Búsqueda en modo respaldo local acotado sin fuentes externas.'
          : `Búsqueda web en vivo (${searchResult.sourceOrigin}) con ${searchResult.sources.length} fuente(s).`,
      details: [
        `Fecha servidor: ${serverTimestamp}`,
        `Origen: ${searchResult.sourceOrigin}`,
        `Proveedor: ${searchResult.provider}`,
        `CacheHit: ${searchResult.cacheHit ? 'sí' : 'no'}`,
        `Fuentes: ${searchResult.sources.length}`,
      ],
    },
    {
      stage: 'Planificar',
      order: 2,
      status: 'completed',
      startedAt: stageTs(s2Start),
      completedAt: stageTs(s2End),
      latencyMs: s2Latency,
      summary: `${agentReviews.length} agentes evaluaron el caso con reloj servidor (${serverTimestamp.slice(0, 10)}).`,
      details: agentReviews.map(
        (r) => `${r.stanceLabel}: ${r.position} (${Math.round(r.confidence * 100)}%)`
      ),
    },
    {
      stage: 'Ejecutar',
      order: 3,
      status: criticalJudgment.challenges.length > 0 ? 'warning' : 'completed',
      startedAt: stageTs(s3Start),
      completedAt: stageTs(s3End),
      latencyMs: s3Latency,
      summary: criticalJudgment.summary,
      details:
        criticalJudgment.challenges.length > 0
          ? criticalJudgment.challenges.map((c) => `${c.kind}: ${c.questioning}`)
          : ['Sin objeciones críticas abiertas.'],
    },
    {
      stage: 'Verificar',
      order: 4,
      status: verdict.confidenceBand === 'baja' ? 'warning' : 'completed',
      startedAt: stageTs(s4Start),
      completedAt: stageTs(s4End),
      latencyMs: s4Latency,
      summary: `${verdict.verdictSummary} Hallazgos=${faultsAndImprovements.length}.`,
      details: [
        verdict.rulingRationale,
        ...faultsAndImprovements.map((f) => `[${f.category}] ${f.description}`),
      ],
    },
    {
      stage: 'Entregar',
      order: 5,
      status: 'completed',
      startedAt: stageTs(s5Start),
      completedAt: stageTs(s5End),
      latencyMs: s5Latency,
      summary: `Entrega unificada emitida; aprendizaje moderado ${learningUpdate.applied ? 'validado y aplicado en aislado' : 'evaluado sin mutar base'}.`,
      details: [learningUpdate.validationReason],
    },
  ];

  return {
    consultId,
    query: cleanQuery,
    serverTimestamp,
    finalAnswer,
    search: searchResult,
    agentReviews,
    criticalJudgment,
    verdict,
    faultsAndImprovements,
    learningUpdate,
    learningState: updatedLearningState,
    cycleStages,
    totalLatencyMs: Math.max(1, Date.now() - startedAt),
    recordedAt: new Date().toISOString(),
  };
}
