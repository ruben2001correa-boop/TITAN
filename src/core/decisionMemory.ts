/**
 * MEMORIA DE DECISIONES, EVOLUCIÓN Y DETECCIÓN DE CONTRADICCIONES
 * (src/core/decisionMemory.ts)
 *
 * - Registra decisiones clave por sesión (tema, decisión, motivo, etapa y marca temporal).
 * - Detecta automáticamente si una decisión nueva refuerza, modifica o contradice
 *   una decisión anterior del mismo tema o ámbito semántico.
 * - Mantiene almacenamiento acotado en RAM y cero exposición de rutas o secretos internos.
 */

export type DecisionEvolutionStatus = 'initial' | 'reinforced' | 'modified' | 'contradicted';

export type DecisionCycleStage =
  | 'Comprender'
  | 'Planificar'
  | 'Ejecutar'
  | 'Verificar'
  | 'Entregar'
  | (string & {});

export interface DecisionRecordInput {
  topic: string;
  decision: string;
  reason: string;
  stage?: DecisionCycleStage;
  source?: string;
  functionId?: 'one_pice' | 'crear_imagenes' | 'crear_musica' | 'canvas';
}

export interface DecisionRecord {
  id: string;
  sessionId: string;
  topic: string;
  topicKey: string;
  decision: string;
  reason: string;
  stage: DecisionCycleStage;
  source: string;
  functionId?: 'one_pice' | 'crear_imagenes' | 'crear_musica' | 'canvas';
  version: number;
  supersedesDecisionId?: string;
  evolutionStatus: DecisionEvolutionStatus;
  stanceSignature: string[];
  polarity: 'positive' | 'negative' | 'neutral';
  createdAt: string;
}

export interface DecisionContradictionAlert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  kind: 'contradiction' | 'evolution-shift';
  topic: string;
  topicKey: string;
  previousDecisionId: string;
  previousDecision: string;
  previousStage: DecisionCycleStage;
  previousTimestamp: string;
  newDecisionId: string;
  newDecision: string;
  newStage: DecisionCycleStage;
  newTimestamp: string;
  description: string;
}

export interface DecisionHistorySnapshot {
  sessionId: string;
  totalDecisions: number;
  contradictionsCount: number;
  modificationsCount: number;
  topicsTracked: string[];
  decisions: DecisionRecord[];
  alerts: DecisionContradictionAlert[];
  updatedAt?: string;
}

export interface RecordDecisionOutcome {
  entry: DecisionRecord;
  evolutionStatus: DecisionEvolutionStatus;
  newAlerts: DecisionContradictionAlert[];
  history: DecisionHistorySnapshot;
}

export interface DecisionMemoryEngineOptions {
  maxDecisionsPerSession?: number;
  maxAlertsPerSession?: number;
  maxSessions?: number;
  /** Ruta privada opcional en Node.js; `null` desactiva disco y usa solo RAM. */
  storageFilePath?: string | null;
  /** Permite desactivar persistencia en disco explícitamente (fallback automático a RAM). */
  enablePersistence?: boolean;
}

const DEFAULT_MAX_DECISIONS_PER_SESSION = 24;
const DEFAULT_MAX_ALERTS_PER_SESSION = 20;
const DEFAULT_MAX_SESSIONS = 60;

const OPPOSITION_PAIRS: Array<[RegExp, RegExp, string]> = [
  [
    /\b(tormenta|epico|epica|intenso|intensa|batalla|urgente|alto|alta|rapido|rapida)\b/,
    /\b(calma|sereno|serena|tranquilo|tranquila|suave|pausado|pausada|bajo|baja|lento|lenta)\b/,
    'tono/intensidad',
  ],
  [
    /\b(local|offline|respaldo|tier1|integrado|sin red)\b/,
    /\b(remoto|remota|nube|cloud|offload|externo|externa|online)\b/,
    'modo de ejecución',
  ],
  [
    /\b(atacar|avanzar|abordar|enfrentar|confrontar)\b/,
    /\b(huir|retirar|retirarse|evitar|esperar|esquivar|ocultar)\b/,
    'estrategia táctica',
  ],
  [
    /\b(activar|habilitar|permitir|incluir|usar|mantener|encender|auto-resolver)\b/,
    /\b(desactivar|deshabilitar|prohibir|excluir|omitir|eliminar|apagar|solo advertir)\b/,
    'habilitación',
  ],
  [
    /\b(slides|diapositivas)\b/,
    /\b(code|codigo|documento|document)\b/,
    'formato Canvas',
  ],
  [
    /\b(documento|document)\b/,
    /\b(code|codigo|slides|diapositivas)\b/,
    'formato Canvas',
  ],
  [
    /\b(publico|publica|abierto|abierta)\b/,
    /\b(privado|privada|cerrado|cerrada|restringido|restringida|aislado|aislada)\b/,
    'exposición/acceso',
  ],
];

const POSITIVE_MARKERS =
  /\b(si|sí|activar|habilitar|permitir|usar|aplicar|mantener|confirmar|priorizar|auto|remoto|avanzar)\b/;
const NEGATIVE_MARKERS =
  /\b(no|nunca|jamas|jamás|evitar|prohibir|desactivar|deshabilitar|sin|bloquear|omitir|cancelar|rechazar)\b/;

export function normalizeDecisionText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeDecisionSessionKey(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || undefined;
}

export function buildTopicKey(topic: string): string {
  const clean = normalizeDecisionText(topic)
    .replace(/[^a-z0-9\s_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 64);
  return clean || 'general';
}

function sanitizePublicText(raw: string, maxLen: number): string {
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

function getNodeStorageHelpers(): {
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

function extractNumericSignals(text: string): number[] {
  const matches = normalizeDecisionText(text).match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return [];
  return matches.map((n) => Number(n)).filter((n) => Number.isFinite(n));
}

function detectPolarity(text: string): 'positive' | 'negative' | 'neutral' {
  const norm = normalizeDecisionText(text);
  const hasNeg = NEGATIVE_MARKERS.test(norm);
  const hasPos = POSITIVE_MARKERS.test(norm);
  if (hasNeg && !hasPos) return 'negative';
  if (hasPos && !hasNeg) return 'positive';
  if (hasNeg && hasPos) {
    // Si empieza con negación explícita ("no usar...", "evitar...") domina negativa
    if (/^(?:no|nunca|evitar|prohibir|desactivar|sin)\b/.test(norm)) {
      return 'negative';
    }
  }
  return 'neutral';
}

function extractStanceSignature(decisionText: string): string[] {
  const norm = normalizeDecisionText(decisionText);
  const tags: string[] = [];
  OPPOSITION_PAIRS.forEach(([leftRe, rightRe, domain], idx) => {
    if (leftRe.test(norm)) tags.push(`d${idx}:left:${domain}`);
    if (rightRe.test(norm)) tags.push(`d${idx}:right:${domain}`);
  });
  return Array.from(new Set(tags)).slice(0, 8);
}

function tokenizeTopic(topic: string): Set<string> {
  const tokens = normalizeDecisionText(topic)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 4);
  return new Set(tokens);
}

function areTopicsRelated(prev: DecisionRecord, nextTopicKey: string, nextTopicText: string): boolean {
  if (prev.topicKey === nextTopicKey) return true;
  if (prev.topicKey.includes(nextTopicKey) || nextTopicKey.includes(prev.topicKey)) {
    return prev.topicKey.length >= 4 && nextTopicKey.length >= 4;
  }
  const prevTokens = tokenizeTopic(prev.topic);
  const nextTokens = tokenizeTopic(nextTopicText);
  let overlap = 0;
  for (const tok of nextTokens) {
    if (prevTokens.has(tok)) overlap += 1;
  }
  return overlap >= 2;
}

export function analyzeDecisionConflict(
  previous: DecisionRecord | undefined,
  nextDecisionText: string,
  nextPolarity: 'positive' | 'negative' | 'neutral',
  nextSignature: string[]
): {
  status: DecisionEvolutionStatus;
  conflictDimension?: string;
} {
  if (!previous) {
    return { status: 'initial' };
  }

  const prevNorm = normalizeDecisionText(previous.decision);
  const nextNorm = normalizeDecisionText(nextDecisionText);

  if (prevNorm === nextNorm) {
    return { status: 'reinforced' };
  }

  // 1. Oposición directa por pares semánticos de dominio
  for (let idx = 0; idx < OPPOSITION_PAIRS.length; idx += 1) {
    const [leftRe, rightRe, dimension] = OPPOSITION_PAIRS[idx];
    const prevLeft = leftRe.test(prevNorm);
    const prevRight = rightRe.test(prevNorm);
    const nextLeft = leftRe.test(nextNorm);
    const nextRight = rightRe.test(nextNorm);

    if ((prevLeft && nextRight && !nextLeft) || (prevRight && nextLeft && !nextRight)) {
      return { status: 'contradicted', conflictDimension: dimension };
    }
  }

  // 2. Inversión de polaridad explícita sobre el mismo tema
  if (
    previous.polarity !== 'neutral' &&
    nextPolarity !== 'neutral' &&
    previous.polarity !== nextPolarity
  ) {
    return { status: 'contradicted', conflictDimension: 'polaridad (afirmación vs negación)' };
  }

  // 3. Cambio significativo de parámetro numérico (ej. BPM 136 -> 76, timeout 2000 -> 300)
  const prevNums = extractNumericSignals(previous.decision);
  const nextNums = extractNumericSignals(nextDecisionText);
  if (prevNums.length > 0 && nextNums.length > 0 && prevNums[0] !== nextNums[0]) {
    const ratio = Math.abs(prevNums[0] - nextNums[0]) / Math.max(1, prevNums[0]);
    if (ratio >= 0.35) {
      return {
        status: 'contradicted',
        conflictDimension: `valor numérico (${prevNums[0]} vs ${nextNums[0]})`,
      };
    }
  }

  // 4. Firma de postura distinta en el mismo dominio
  if (previous.stanceSignature.length > 0 && nextSignature.length > 0) {
    const sameTags = nextSignature.filter((t) => previous.stanceSignature.includes(t));
    if (sameTags.length === 0) {
      return { status: 'modified', conflictDimension: 'cambio de enfoque' };
    }
  }

  return { status: 'modified' };
}

interface SessionDecisionBucket {
  decisions: DecisionRecord[];
  alerts: DecisionContradictionAlert[];
  updatedAt: string;
}

interface PersistedDecisionSnapshot {
  version: 1;
  sessions: Record<string, SessionDecisionBucket>;
}

export function createDecisionMemoryEngine(options: DecisionMemoryEngineOptions = {}) {
  const maxDecisions = Math.max(4, Math.min(100, options.maxDecisionsPerSession ?? DEFAULT_MAX_DECISIONS_PER_SESSION));
  const maxAlerts = Math.max(4, Math.min(100, options.maxAlertsPerSession ?? DEFAULT_MAX_ALERTS_PER_SESSION));
  const maxSessions = Math.max(5, Math.min(300, options.maxSessions ?? DEFAULT_MAX_SESSIONS));

  const store = new Map<string, SessionDecisionBucket>();
  const nodeHelpers =
    options.enablePersistence === false || options.storageFilePath === null
      ? null
      : getNodeStorageHelpers();

  let targetFilePath: string | null = null;
  if (nodeHelpers) {
    try {
      const explicitPath =
        typeof options.storageFilePath === 'string' && options.storageFilePath.trim().length > 0
          ? options.storageFilePath.trim()
          : '';
      targetFilePath = explicitPath
        ? nodeHelpers.path.resolve(explicitPath)
        : nodeHelpers.path.join(
            nodeHelpers.path.resolve(nodeHelpers.cwd(), '.titan-memory'),
            'decisions.json'
          );
    } catch {
      targetFilePath = null;
    }
  }

  let persistent = false;

  function loadSnapshotInternal(
    snapshot: Record<string, { decisions?: DecisionRecord[]; alerts?: DecisionContradictionAlert[]; updatedAt?: string }>
  ): void {
    store.clear();
    const entries = Object.entries(snapshot).slice(-maxSessions);
    for (const [key, bucket] of entries) {
      const cleanKey = sanitizeDecisionSessionKey(key);
      if (!cleanKey || !bucket || !Array.isArray(bucket.decisions)) continue;
      const validDecisions: DecisionRecord[] = [];
      for (const rawDec of bucket.decisions.slice(-maxDecisions)) {
        if (!rawDec || typeof rawDec.id !== 'string' || typeof rawDec.topic !== 'string' || typeof rawDec.decision !== 'string') {
          continue;
        }
        validDecisions.push({
          ...rawDec,
          sessionId: cleanKey,
          topic: sanitizePublicText(rawDec.topic, 100),
          topicKey: typeof rawDec.topicKey === 'string' ? rawDec.topicKey.slice(0, 64) : buildTopicKey(rawDec.topic),
          decision: sanitizePublicText(rawDec.decision, 260),
          reason: sanitizePublicText(rawDec.reason ?? '', 260) || 'Decisión recuperada.',
          source: sanitizePublicText(rawDec.source ?? 'titan-core', 64) || 'titan-core',
          stanceSignature: Array.isArray(rawDec.stanceSignature)
            ? rawDec.stanceSignature.filter((s): s is string => typeof s === 'string').slice(0, 8)
            : [],
        });
      }
      const validAlerts: DecisionContradictionAlert[] = Array.isArray(bucket.alerts)
        ? bucket.alerts
            .slice(-maxAlerts)
            .filter((a) => Boolean(a && typeof a.id === 'string' && typeof a.description === 'string'))
            .map((a) => ({
              ...a,
              topic: sanitizePublicText(a.topic ?? '', 100),
              previousDecision: sanitizePublicText(a.previousDecision ?? '', 260),
              newDecision: sanitizePublicText(a.newDecision ?? '', 260),
              description: sanitizePublicText(a.description, 320),
            }))
        : [];
      store.set(cleanKey, {
        decisions: validDecisions,
        alerts: validAlerts,
        updatedAt: typeof bucket.updatedAt === 'string' ? bucket.updatedAt : new Date().toISOString(),
      });
    }
  }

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
      const parsed = JSON.parse(raw) as
        | Partial<PersistedDecisionSnapshot>
        | Record<string, { decisions?: DecisionRecord[]; alerts?: DecisionContradictionAlert[]; updatedAt?: string }>;
      if (parsed && typeof parsed === 'object') {
        const maybeWrapped = parsed as Partial<PersistedDecisionSnapshot>;
        const sessionsMap =
          maybeWrapped.sessions && typeof maybeWrapped.sessions === 'object'
            ? maybeWrapped.sessions
            : (parsed as Record<string, { decisions?: DecisionRecord[]; alerts?: DecisionContradictionAlert[]; updatedAt?: string }>);
        loadSnapshotInternal(sessionsMap);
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
      const payload: PersistedDecisionSnapshot = {
        version: 1,
        sessions: exportSnapshot(),
      };
      const tmpPath = `${targetFilePath}.tmp-${Date.now().toString(36)}`;
      nodeHelpers.fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      nodeHelpers.fs.renameSync(tmpPath, targetFilePath);
      persistent = true;
    } catch {
      // Fallback automático silencioso a RAM sin filtrar rutas del servidor
      persistent = false;
    }
  }

  loadFromDisk();

  function getHistory(rawSessionId?: string): DecisionHistorySnapshot | undefined {
    const sessionId = sanitizeDecisionSessionKey(rawSessionId);
    if (!sessionId) return undefined;
    const bucket = store.get(sessionId);
    if (!bucket) {
      return {
        sessionId,
        totalDecisions: 0,
        contradictionsCount: 0,
        modificationsCount: 0,
        topicsTracked: [],
        decisions: [],
        alerts: [],
      };
    }
    const topicsTracked = Array.from(new Set(bucket.decisions.map((d) => d.topic)));
    return {
      sessionId,
      totalDecisions: bucket.decisions.length,
      contradictionsCount: bucket.decisions.filter((d) => d.evolutionStatus === 'contradicted').length,
      modificationsCount: bucket.decisions.filter((d) => d.evolutionStatus === 'modified').length,
      topicsTracked,
      decisions: bucket.decisions.map((d) => ({ ...d, stanceSignature: [...d.stanceSignature] })),
      alerts: bucket.alerts.map((a) => ({ ...a })),
      updatedAt: bucket.updatedAt,
    };
  }

  function recordDecision(
    rawSessionId: string | undefined,
    input: DecisionRecordInput
  ): RecordDecisionOutcome | undefined {
    const sessionId = sanitizeDecisionSessionKey(rawSessionId);
    if (!sessionId) return undefined;

    const cleanTopic = sanitizePublicText(input.topic ?? '', 100);
    const cleanDecision = sanitizePublicText(input.decision ?? '', 260);
    const cleanReason = sanitizePublicText(input.reason ?? '', 260) || 'Decisión registrada en flujo operativo.';

    if (!cleanTopic || !cleanDecision) {
      throw new Error('Los campos "topic" y "decision" son obligatorios para registrar una decisión.');
    }

    if (!store.has(sessionId) && store.size >= maxSessions) {
      const oldestKey = store.keys().next().value;
      if (oldestKey) store.delete(oldestKey);
    }

    const bucket: SessionDecisionBucket = store.get(sessionId) ?? {
      decisions: [],
      alerts: [],
      updatedAt: new Date().toISOString(),
    };

    const topicKey = buildTopicKey(cleanTopic);
    const stage: DecisionCycleStage = input.stage ?? 'Planificar';
    const source = sanitizePublicText(input.source ?? 'titan-core', 64) || 'titan-core';
    const createdAt = new Date().toISOString();
    const polarity = detectPolarity(cleanDecision);
    const stanceSignature = extractStanceSignature(cleanDecision);

    const relatedPrior = [...bucket.decisions]
      .reverse()
      .find((prev) => areTopicsRelated(prev, topicKey, cleanTopic));

    const analysis = analyzeDecisionConflict(relatedPrior, cleanDecision, polarity, stanceSignature);
    const version = relatedPrior ? relatedPrior.version + 1 : 1;

    const entryId = `dec-${Date.now().toString(36)}-${bucket.decisions.length + 1}`;
    const entry: DecisionRecord = {
      id: entryId,
      sessionId,
      topic: cleanTopic,
      topicKey,
      decision: cleanDecision,
      reason: cleanReason,
      stage,
      source,
      ...(input.functionId ? { functionId: input.functionId } : {}),
      version,
      ...(relatedPrior ? { supersedesDecisionId: relatedPrior.id } : {}),
      evolutionStatus: analysis.status,
      stanceSignature,
      polarity,
      createdAt,
    };

    const newAlerts: DecisionContradictionAlert[] = [];
    if (relatedPrior && analysis.status === 'contradicted') {
      const alert: DecisionContradictionAlert = {
        id: `alt-${Date.now().toString(36)}-${bucket.alerts.length + 1}`,
        severity: 'warning',
        kind: 'contradiction',
        topic: cleanTopic,
        topicKey,
        previousDecisionId: relatedPrior.id,
        previousDecision: relatedPrior.decision,
        previousStage: relatedPrior.stage,
        previousTimestamp: relatedPrior.createdAt,
        newDecisionId: entry.id,
        newDecision: entry.decision,
        newStage: entry.stage,
        newTimestamp: entry.createdAt,
        description: `Contradicción detectada en "${cleanTopic}"${
          analysis.conflictDimension ? ` (${analysis.conflictDimension})` : ''
        }: "${entry.decision}" [etapa ${entry.stage}] contradice "${relatedPrior.decision}" [v${relatedPrior.version}, etapa ${relatedPrior.stage}].`,
      };
      newAlerts.push(alert);
    } else if (relatedPrior && analysis.status === 'modified') {
      const alert: DecisionContradictionAlert = {
        id: `alt-${Date.now().toString(36)}-${bucket.alerts.length + 1}`,
        severity: 'info',
        kind: 'evolution-shift',
        topic: cleanTopic,
        topicKey,
        previousDecisionId: relatedPrior.id,
        previousDecision: relatedPrior.decision,
        previousStage: relatedPrior.stage,
        previousTimestamp: relatedPrior.createdAt,
        newDecisionId: entry.id,
        newDecision: entry.decision,
        newStage: entry.stage,
        newTimestamp: entry.createdAt,
        description: `Evolución en "${cleanTopic}" (v${relatedPrior.version} -> v${entry.version}): "${relatedPrior.decision}" actualizada a "${entry.decision}".`,
      };
      newAlerts.push(alert);
    }

    bucket.decisions = [...bucket.decisions, entry].slice(-maxDecisions);
    bucket.alerts = [...bucket.alerts, ...newAlerts].slice(-maxAlerts);
    bucket.updatedAt = createdAt;

    store.delete(sessionId);
    store.set(sessionId, bucket);
    persistToDisk();

    return {
      entry,
      evolutionStatus: analysis.status,
      newAlerts,
      history: getHistory(sessionId)!,
    };
  }

  function clearSession(rawSessionId?: string): boolean {
    const sessionId = sanitizeDecisionSessionKey(rawSessionId);
    if (!sessionId) return false;
    const deleted = store.delete(sessionId);
    if (deleted) {
      persistToDisk();
    }
    return deleted;
  }

  function getSummary(): {
    sessionsTracked: number;
    totalDecisions: number;
    contradictionsDetected: number;
    modificationsDetected: number;
    persistenceMode: 'disk' | 'ram-fallback';
  } {
    let totalDecisions = 0;
    let contradictionsDetected = 0;
    let modificationsDetected = 0;
    for (const bucket of store.values()) {
      totalDecisions += bucket.decisions.length;
      contradictionsDetected += bucket.decisions.filter((d) => d.evolutionStatus === 'contradicted').length;
      modificationsDetected += bucket.decisions.filter((d) => d.evolutionStatus === 'modified').length;
    }
    return {
      sessionsTracked: store.size,
      totalDecisions,
      contradictionsDetected,
      modificationsDetected,
      persistenceMode: persistent ? 'disk' : 'ram-fallback',
    };
  }

  function exportSnapshot(): Record<string, { decisions: DecisionRecord[]; alerts: DecisionContradictionAlert[]; updatedAt: string }> {
    const out: Record<string, { decisions: DecisionRecord[]; alerts: DecisionContradictionAlert[]; updatedAt: string }> = {};
    for (const [key, bucket] of store.entries()) {
      out[key] = {
        decisions: bucket.decisions.map((d) => ({ ...d, stanceSignature: [...d.stanceSignature] })),
        alerts: bucket.alerts.map((a) => ({ ...a })),
        updatedAt: bucket.updatedAt,
      };
    }
    return out;
  }

  function loadSnapshot(
    snapshot: Record<string, { decisions?: DecisionRecord[]; alerts?: DecisionContradictionAlert[]; updatedAt?: string }>
  ): void {
    loadSnapshotInternal(snapshot);
    persistToDisk();
  }

  function getPersistenceInfo(): { persistent: boolean; mode: 'disk' | 'ram-fallback' } {
    return {
      persistent,
      mode: persistent ? 'disk' : 'ram-fallback',
    };
  }

  return {
    recordDecision,
    getHistory,
    clearSession,
    getSummary,
    getPersistenceInfo,
    exportSnapshot,
    loadSnapshot,
  };
}

export type DecisionMemoryEngine = ReturnType<typeof createDecisionMemoryEngine>;
