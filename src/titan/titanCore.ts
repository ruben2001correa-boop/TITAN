import { createDialogueEngine, type DialogueEngineOptions } from '../core/dialogueEngine.ts';
import { coordinateComplexProject, verifyRouteOutputsWithCycle } from './titanCoordinator.ts';
import { planAndRunByDepartments } from './titanDepartmentPlanner.ts';
import {
  createTitanFunctionRegistry,
  TITAN_FUNCTION_CATALOG,
  type TitanExternalEnhancer,
} from './titanFunctions.ts';
import type {
  TitanImageGenerationAdapter,
  TitanMusicGenerationAdapter,
} from './titanMediaAdapters.ts';
import type { BoardSnapshot, TitanInvocationOptions } from '../hybrid-board-module/core/boardTypes.ts';
import type {
  TitanArea,
  TitanAreaCoordinationResult,
  TitanAreaTask,
  TitanBoardBridgePort,
  TitanBridgeObservabilitySummary,
  TitanConsultOptions,
  TitanCycleStageName,
  TitanCycleStageRecord,
  TitanDecisionHistorySnapshot,
  TitanDecisionInput,
  TitanDeliberationConsultResult,
  TitanDepartmentPlanOptions,
  TitanDepartmentPlanResult,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanFunctionMetadata,
  TitanFunctionMetrics,
  TitanFunctionOutputMap,
  TitanMediaOrigin,
  TitanModerateLearningSnapshot,
  TitanModuleObservabilityRecord,
  TitanModuleRelationEdge,
  TitanPerformanceMetricsReport,
  TitanProjectCoordinationOptions,
  TitanProjectCoordinationResult,
  TitanRecordDecisionOutcome,
  TitanRouteRequest,
  TitanRouteResult,
  TitanRouteStep,
  TitanSearchProvider,
  TitanStageObservabilityRecord,
  TitanTransversalTraceEvent,
  TitanVerificationReport,
  TitanWorkflowOptions,
  TitanWorkflowResult,
  TitanWorkspaceSnapshot,
} from './titanTypes.ts';
import {
  createTitanModerateLearningEngine,
  runConsolidatedConsultation,
  type TitanModerateLearningEngine,
} from './titanDeliberation.ts';
import { runCoordinatedWorkflow } from './titanWorkflow.ts';
import { createTitanWorkspace, type TitanWorkspace, type TitanWorkspaceOptions } from './titanWorkspace.ts';

/**
 * CEREBRO CENTRAL DE TITÁN (src/titan/titanCore.ts)
 *
 * - Registro e invocación uniforme (`runTitanFunction(functionId, input)`).
 * - Enrutamiento inteligente a una o varias funciones (`one_pice`, `crear_imagenes`, `crear_musica`, `canvas`).
 * - Verificación básica anti-fugas y respaldo local inmediato sin bloquear CPU ni GPU.
 * - Observabilidad ligera y memoria privada coordinada en `TitanWorkspace`.
 */

const DEFAULT_TITAN_TIMEOUT_MS = 4500;

const INTERNAL_LEAK_PATTERNS: RegExp[] = [
  /\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/gi,
  /\b(?:server\.ts|titanCore|titanWorkspace|dialogueEngine|autonomousScout|\.env|GEMINI_API_KEY|process\.env)\b/gi,
  /\b(?:como modelo de lenguaje|systemInstruction|responseSchema)\b/gi,
];

export interface TitanCoreOptions {
  onePiceEngine?: ReturnType<typeof createDialogueEngine>;
  onePiceOptions?: DialogueEngineOptions;
  workspace?: TitanWorkspace;
  workspaceOptions?: TitanWorkspaceOptions;
  externalEnhancer?: TitanExternalEnhancer;
  imageAdapter?: TitanImageGenerationAdapter;
  musicAdapter?: TitanMusicGenerationAdapter;
  allowRemoteOffload?: boolean;
  mediaTimeoutMs?: number;
  defaultTimeoutMs?: number;
  boardBridge?: TitanBoardBridgePort;
  bridgeStatusProvider?: () => TitanBridgeObservabilitySummary | undefined;
  searchProvider?: TitanSearchProvider;
  learningEngine?: TitanModerateLearningEngine;
}

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function createRequestId(prefix = 'titan'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function sanitizeOutputSummary(text: string): { text: string; sanitized: boolean } {
  let next = text.trim();
  let sanitized = false;
  for (const pattern of INTERNAL_LEAK_PATTERNS) {
    if (pattern.test(next)) {
      sanitized = true;
      next = next.replace(pattern, '[dato reservado]');
    }
  }
  return { text: next, sanitized };
}

export function verifyTitanOutput<K extends TitanFunctionId>(
  functionId: K,
  output: TitanFunctionOutputMap[K]
): {
  output: TitanFunctionOutputMap[K];
  report: TitanVerificationReport;
} {
  const issues: string[] = [];
  let sanitized = false;

  if (!output || typeof output.summaryText !== 'string' || output.summaryText.trim().length === 0) {
    issues.push(`La función ${functionId} devolvió resumen vacío.`);
  }

  const cleanSummary = sanitizeOutputSummary(output?.summaryText ?? '');
  if (cleanSummary.sanitized) {
    sanitized = true;
    issues.push('Se filtró una referencia técnica interna en el resumen.');
  }

  let nextOutput: TitanFunctionOutputMap[K] = {
    ...output,
    summaryText: cleanSummary.text || `Resultado listo para ${functionId}.`,
  };

  if (
    nextOutput.kind === 'crear_imagenes' &&
    (!nextOutput.spec?.visualPrompt ||
      !nextOutput.spec.aspectRatio ||
      !(
        nextOutput.generatedImage?.dataUrl?.startsWith('data:image/') ||
        nextOutput.generatedImage?.dataUrl?.startsWith('https://') ||
        nextOutput.generatedImage?.dataUrl?.startsWith('http://')
      ) ||
      nextOutput.generatedImage.width <= 0 ||
      nextOutput.generatedImage.height <= 0)
  ) {
    issues.push('Recurso visual incompleto o sin imagen renderizable.');
  }
  if (
    nextOutput.kind === 'crear_musica' &&
    (!nextOutput.spec?.bpm ||
      nextOutput.spec.sections.length === 0 ||
      !(
        nextOutput.generatedAudio?.dataUrl?.startsWith('data:audio/') ||
        nextOutput.generatedAudio?.dataUrl?.startsWith('https://') ||
        nextOutput.generatedAudio?.dataUrl?.startsWith('http://')
      ) ||
      nextOutput.generatedAudio.noteSequence.length === 0)
  ) {
    issues.push('Pista de audio o secuencia musical incompleta.');
  }
  if (nextOutput.kind === 'canvas' && (!nextOutput.artifact?.title || nextOutput.artifact.blocks.length === 0)) {
    issues.push('Artefacto Canvas sin bloques editables.');
  }
  if (
    nextOutput.kind === 'one_pice' &&
    !nextOutput.dialogueResult &&
    !nextOutput.coordinationResult
  ) {
    issues.push('Salida One Pice sin respuesta de diálogo ni coordinación.');
  }

  return {
    output: nextOutput,
    report: {
      passed: issues.filter((i) => !i.includes('filtró')).length === 0,
      sanitized,
      issues,
    },
  };
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholePhrase(normPrompt: string, phrase: string): boolean {
  const cleanPhrase = normalizePlain(phrase);
  if (!cleanPhrase) return false;
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(cleanPhrase)}(?=$|[^a-z0-9])`);
  return pattern.test(normPrompt);
}

function isMetaQuestionOrNegationAboutImages(rawPrompt: string, normPrompt: string): boolean {
  // Negación explícita de generar imágenes
  if (
    /\b(no|sin|evita|evitar|deja de|nunca)\s+(?:crear|crees|generar|generes|hacer|hagas|dibujar|dibujes|ilustrar|ilustres|pintar|pintes|mostrar|muestres)\s+(?:una?\s+|ninguna\s+|la\s+|las\s+)?(?:imagen|imagenes|foto|fotos|ilustracion|ilustraciones|dibujo|dibujos)\b/.test(
      normPrompt
    )
  ) {
    return true;
  }

  // Preguntas sobre capacidades de IA o explicación técnica sobre imágenes
  const looksLikeQuestion =
    rawPrompt.includes('?') ||
    rawPrompt.includes('¿') ||
    /^(?:por que|como|cuando|donde|que|cual|cuales|quien|quienes|puedes|podrias|sabes|tienes)\b/.test(
      normPrompt
    );

  if (
    /\b(por que|no puedes|no sabes|como las otras|otras ias|otras ia|como generas|como creas|como se crea|como se genera|como se hace|como funciona|sabes generar|sabes crear|puedes generar|puedes crear|podrias explicar|que es una imagen|que es una ilustracion|que es un dibujo)\b/.test(
      normPrompt
    )
  ) {
    return true;
  }

  // Pregunta genérica ("¿Cómo haces fotos?", "¿Haces imágenes?") sin verbo imperativo directo
  if (
    looksLikeQuestion &&
    /\b(imagen|imagenes|foto|fotos|dibujo|dibujos|ilustracion|ilustraciones)\b/.test(normPrompt) &&
    !/\b(?:dibuja|dibujame|ilustra|ilustrame|pinta|pintame|boceta|creame|generame|hazme|disename|muestrame)\b/.test(
      normPrompt
    )
  ) {
    return true;
  }

  return false;
}

function hasExplicitVisualCreationIntent(rawPrompt: string, normPrompt: string): boolean {
  if (isMetaQuestionOrNegationAboutImages(rawPrompt, normPrompt)) {
    return false;
  }

  // Verbo directo de creación/edición visual
  if (
    /\b(dibuja|dibujame|dibujar|ilustra|ilustrame|ilustrar|pinta|pintame|boceta|visualiza|visualizame|edita(?:r)?\s+(?:la\s+|las\s+|una?\s+|unas?\s+|esta\s+|estas\s+)?(?:foto|fotos|imagen|imagenes)|(?:crea|creame|crear|genera|generame|generar|haz|hazme|diseña|diseñame|disena|disename|quiero|necesito|dame|muestra|muestrame)\s+(?:unas?\s+|unos?\s+|una?\s+|el\s+|la\s+|los\s+|las\s+)?(?:imagen|imagenes|ilustracion|ilustraciones|dibujo|dibujos|boceto|bocetos|portada|portadas|cartel|carteles|foto|fotos|escena visual))\b/.test(
      normPrompt
    )
  ) {
    return true;
  }

  // Escena descriptiva multi-área combinada explícitamente con música o canvas sin ser pregunta
  const looksLikeQuestion =
    rawPrompt.includes('?') ||
    rawPrompt.includes('¿') ||
    /^(?:por que|como|cuando|donde|que|cual|cuales|quien|quienes|puedes|podrias|sabes|cuanto|cuantos)\b/.test(
      normPrompt
    );
  if (
    !looksLikeQuestion &&
    /\b(submarino|nave espacial|faro|volcan|ciudad futurista|duelo de piratas)\b/.test(normPrompt) &&
    /\b(con musica|en canvas|al atardecer|al amanecer|bajo de una piscina|en marte)\b/.test(
      normPrompt
    )
  ) {
    return true;
  }

  return false;
}

function scorePromptFunctions(prompt: string): Array<{
  functionId: TitanFunctionId;
  score: number;
  reason: string;
}> {
  const norm = normalizePlain(prompt);
  const results: Array<{ functionId: TitanFunctionId; score: number; reason: string }> = [];
  const looksLikeQuestion =
    prompt.includes('?') ||
    prompt.includes('¿') ||
    /^(?:por que|como|cuando|donde|que es|que son|cual es|quien es|cuanto|cuantos)\b/.test(norm);

  for (const meta of TITAN_FUNCTION_CATALOG) {
    const matchedKeywords = meta.keywords.filter((kw) => hasWholePhrase(norm, kw));
    let score = matchedKeywords.length * 14;

    if (meta.id === 'crear_imagenes') {
      if (!hasExplicitVisualCreationIntent(prompt, norm)) {
        score = 0;
      } else {
        score = Math.max(score, 16) + 16;
      }
    }

    if (
      meta.id === 'one_pice' &&
      /\b(one pice|vega|nerea|robina|morgana|beto|choppo|broko|jinbo|poneglifo|poneglifos|siglo vacio|reyes del mar|emperadores del mar|habla con (?:vega|nerea|robina|morgana|beto|choppo|broko|jinbo))\b/.test(
        norm
      )
    ) {
      score += 14;
    }

    if (meta.id === 'crear_musica') {
      if (
        looksLikeQuestion &&
        !/\b(compone|compon|crea|genera|haz|hazme)\b/.test(norm)
      ) {
        score = 0;
      } else if (
        /\b(compone|compon|tema musical|melodia|banda sonora|soundtrack|jazz|blues|funk|bossa|lofi|lo-fi|ambient|synthwave|rock|vals|(?:crea|genera|haz)\s+(?:una?\s+)?(?:musica|cancion|pista|melodia|audio))\b/.test(
          norm
        )
      ) {
        score += 16;
      }
    }

    if (meta.id === 'canvas') {
      if (
        looksLikeQuestion &&
        !/\b(canvas|crea|escribe|redacta|arma|prepara|genera|programa)\b/.test(norm)
      ) {
        score = 0;
      } else if (
        /\b(canvas|diapositiva|diapositivas|presentacion|resumen estructurado|(?:crea|escribe|redacta|arma|prepara|genera|programa)\s+(?:un|una|unas|el|la)?\s*(?:documento|borrador|guion|modulo|codigo|script|presentacion|diapositivas))\b/.test(
          norm
        )
      ) {
        score += 16;
      }
    }

    if (score >= 14) {
      const reason =
        matchedKeywords.length > 0
          ? `Coincidencia con ${meta.displayName} (${matchedKeywords.slice(0, 3).join(', ')})`
          : `Intención alineada con ${meta.displayName}`;
      results.push({ functionId: meta.id, score, reason });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

export function classifyTitanPromptIntent(prompt: string): {
  kind: 'general-chat' | 'special-functions';
  matches: Array<{ functionId: TitanFunctionId; score: number; reason: string }>;
} {
  const matches = scorePromptFunctions(prompt);
  if (matches.length > 0) {
    return { kind: 'special-functions', matches };
  }
  return { kind: 'general-chat', matches: [] };
}

const CONTEXT_STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'hacia', 'contra', 'segun', 'bajo',
  'este', 'esta', 'estos', 'estas', 'unos', 'unas', 'todo', 'toda', 'todos', 'todas',
  'hacer', 'crea', 'crear', 'genera', 'generar', 'escribe', 'escribir', 'prepara', 'preparar',
  'imagen', 'imagenes', 'generada', 'generado', 'ilustracion', 'vectorial', 'vuelo',
  'combinando', 'create', 'edit', 'estilo', 'composicion', 'iluminacion', 'musica',
  'pista', 'audio', 'canvas', 'borrador', 'bloques', 'bloque', 'listo', 'listos',
  'editar', 'slides', 'diapositivas', 'document', 'documento', 'code', 'codigo',
  'modular', 'modulo', 'plan', 'resumen', 'local', 'remoto', 'titulo', 'tema',
]);

function extractPertinentTokens(text: string): string[] {
  return normalizePlain(text)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !CONTEXT_STOPWORDS.has(token));
}

function selectPertinentSharedContext(
  functionId: TitanFunctionId,
  currentPrompt: string,
  recentEntries: Array<{ functionId: TitanFunctionId; summary: string }> | undefined,
  isExplicitStandaloneEdit: boolean
): string | undefined {
  if (!recentEntries || recentEntries.length === 0) return undefined;

  if (functionId === 'one_pice') {
    const onePiceSummaries = recentEntries
      .filter((entry) => entry.functionId === 'one_pice')
      .slice(-4)
      .map((entry) => `[${entry.functionId}] ${entry.summary}`);
    return onePiceSummaries.length > 0 ? onePiceSummaries.join(' | ') : undefined;
  }

  if (
    isExplicitStandaloneEdit ||
    currentPrompt.includes('Contexto previo:') ||
    currentPrompt.includes('Aportes de especialistas:')
  ) {
    return undefined;
  }

  const normPrompt = normalizePlain(currentPrompt);
  const asksForPriorCarryover =
    /\b(anterior|previo|previa|arriba|recien|misma escena|continua|continuar|integra|combina con lo anterior|sobre la imagen|sobre esa imagen|sobre esa pista|del paso anterior)\b/.test(
      normPrompt
    );
  const promptTokens = new Set(extractPertinentTokens(currentPrompt));

  const nonOnePice = recentEntries.filter((entry) => entry.functionId !== 'one_pice');
  const pertinent = nonOnePice.filter((entry) => {
    if (asksForPriorCarryover) return true;
    if (promptTokens.size === 0) return false;
    const entryTokens = extractPertinentTokens(entry.summary);
    let overlapCount = 0;
    for (const token of entryTokens) {
      if (promptTokens.has(token)) {
        overlapCount += 1;
        if (overlapCount >= 2) return true;
      }
    }
    return false;
  });

  if (pertinent.length === 0) return undefined;

  return pertinent
    .slice(-2)
    .map((entry) => entry.summary.replace(/^\[[a-z0-9_]+\]\s*/i, '').trim())
    .filter(Boolean)
    .join(' | ') || undefined;
}

export function createTitanCore(options: TitanCoreOptions = {}) {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TITAN_TIMEOUT_MS;
  const onePiceEngine =
    options.onePiceEngine ??
    createDialogueEngine({
      maxHistoryTurns: 8,
      enableDefaultTools: true,
      ...options.onePiceOptions,
    });
  const workspace = options.workspace ?? createTitanWorkspace(options.workspaceOptions);
  const learningEngine = options.learningEngine ?? createTitanModerateLearningEngine();
  const registry = createTitanFunctionRegistry();
  const recordedSince = new Date().toISOString();

  interface InternalMetricCounter {
    runsCount: number;
    remoteCount: number;
    localFallbackCount: number;
    fallbackCount: number;
    errorCount: number;
    totalLatencyMs: number;
    maxLatencyMs: number;
    lastLatencyMs: number;
    lastRunAt?: string;
  }

  const metricsMap: Record<TitanFunctionId, InternalMetricCounter> = {
    one_pice: { runsCount: 0, remoteCount: 0, localFallbackCount: 0, fallbackCount: 0, errorCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    crear_imagenes: { runsCount: 0, remoteCount: 0, localFallbackCount: 0, fallbackCount: 0, errorCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    crear_musica: { runsCount: 0, remoteCount: 0, localFallbackCount: 0, fallbackCount: 0, errorCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    canvas: { runsCount: 0, remoteCount: 0, localFallbackCount: 0, fallbackCount: 0, errorCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
  };

  const FUNCTION_MODULE_ID: Record<TitanFunctionId, string> = {
    one_pice: 'core-one-pice',
    crear_imagenes: 'media-imagenes',
    crear_musica: 'media-musica',
    canvas: 'studio-canvas',
  };

  interface InternalModuleCounter {
    moduleId: string;
    label: string;
    area: string;
    dependsOnModules: string[];
    executionsCount: number;
    successCount: number;
    fallbackCount: number;
    failureCount: number;
    totalLatencyMs: number;
    maxLatencyMs: number;
    lastLatencyMs: number;
    lastRunAt?: string;
  }

  interface InternalStageCounter {
    stage: TitanCycleStageName;
    runsCount: number;
    warningOrFailCount: number;
    totalLatencyMs: number;
    maxLatencyMs: number;
    lastLatencyMs: number;
    lastRunAt?: string;
  }

  const moduleCounters: Record<string, InternalModuleCounter> = {
    'core-one-pice': {
      moduleId: 'core-one-pice',
      label: 'One Pice (Diálogo y Escena)',
      area: 'mundo-juego',
      dependsOnModules: ['workspace-decisions'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'media-imagenes': {
      moduleId: 'media-imagenes',
      label: 'Crea imágenes',
      area: 'arte-visual',
      dependsOnModules: ['hybrid-board'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'media-musica': {
      moduleId: 'media-musica',
      label: 'Crear música',
      area: 'audio-musica',
      dependsOnModules: ['hybrid-board'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'studio-canvas': {
      moduleId: 'studio-canvas',
      label: 'Canvas',
      area: 'estudio-canvas',
      dependsOnModules: ['workspace-decisions'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'department-planner': {
      moduleId: 'department-planner',
      label: 'Planificador Departamental',
      area: 'general',
      dependsOnModules: [
        'core-one-pice',
        'media-imagenes',
        'media-musica',
        'studio-canvas',
        'workspace-decisions',
      ],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'coordinated-workflow': {
      moduleId: 'coordinated-workflow',
      label: 'Flujo Coordinado',
      area: 'general',
      dependsOnModules: [
        'hybrid-board',
        'core-one-pice',
        'media-imagenes',
        'media-musica',
        'studio-canvas',
        'workspace-decisions',
      ],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'workspace-decisions': {
      moduleId: 'workspace-decisions',
      label: 'Workspace y Memoria de Decisiones',
      area: 'general',
      dependsOnModules: [],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'hybrid-board': {
      moduleId: 'hybrid-board',
      label: 'Placa Híbrida Tier 1',
      area: 'general',
      dependsOnModules: [],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'titan-coordinator': {
      moduleId: 'titan-coordinator',
      label: 'Coordinador de Especialistas',
      area: 'general',
      dependsOnModules: [
        'department-planner',
        'core-one-pice',
        'media-imagenes',
        'media-musica',
        'studio-canvas',
        'workspace-decisions',
      ],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'lab-isolated': {
      moduleId: 'lab-isolated',
      label: 'Laboratorio Aislado (Regresión)',
      area: 'general',
      dependsOnModules: ['core-one-pice', 'media-imagenes', 'media-musica', 'studio-canvas'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'search-cache': {
      moduleId: 'search-cache',
      label: 'Búsqueda con Caché Acotada',
      area: 'general',
      dependsOnModules: [],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'critical-tribunal': {
      moduleId: 'critical-tribunal',
      label: 'Multi-Agente, Juicio Crítico y Juzgado',
      area: 'general',
      dependsOnModules: ['search-cache', 'workspace-decisions'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
    'moderate-learning': {
      moduleId: 'moderate-learning',
      label: 'Aprendizaje Moderado Aislado',
      area: 'general',
      dependsOnModules: ['critical-tribunal', 'lab-isolated'],
      executionsCount: 0,
      successCount: 0,
      fallbackCount: 0,
      failureCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: 0,
    },
  };

  const STAGE_NAMES: TitanCycleStageName[] = [
    'Comprender',
    'Planificar',
    'Ejecutar',
    'Verificar',
    'Entregar',
  ];

  const stageCounters: Record<TitanCycleStageName, InternalStageCounter> = {
    Comprender: { stage: 'Comprender', runsCount: 0, warningOrFailCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    Planificar: { stage: 'Planificar', runsCount: 0, warningOrFailCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    Ejecutar: { stage: 'Ejecutar', runsCount: 0, warningOrFailCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    Verificar: { stage: 'Verificar', runsCount: 0, warningOrFailCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
    Entregar: { stage: 'Entregar', runsCount: 0, warningOrFailCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 0 },
  };

  const relationEdges = new Map<string, TitanModuleRelationEdge>();
  const recentTraces: TitanTransversalTraceEvent[] = [];
  const MAX_RECENT_TRACES = 32;

  function recordTransversalTrace(event: Omit<TitanTransversalTraceEvent, 'traceId' | 'timestamp'> & {
    timestamp?: string;
  }) {
    const entry: TitanTransversalTraceEvent = {
      traceId: createRequestId('tr'),
      component: event.component,
      action: event.action,
      status: event.status,
      latencyMs: Math.max(0, event.latencyMs),
      relatedComponents: event.relatedComponents.slice(0, 6),
      ...(event.detail ? { detail: event.detail.slice(0, 180) } : {}),
      ...(event.error ? { error: event.error.slice(0, 180) } : {}),
      ...(event.isolatedLab ? { isolatedLab: true } : {}),
      timestamp: event.timestamp ?? new Date().toISOString(),
    };
    recentTraces.push(entry);
    if (recentTraces.length > MAX_RECENT_TRACES) {
      recentTraces.splice(0, recentTraces.length - MAX_RECENT_TRACES);
    }
  }

  function recordModuleObservation(
    moduleId: string,
    latencyMs: number,
    opts: { fallbackUsed?: boolean; failed?: boolean; timestamp?: string } = {}
  ) {
    const bucket = moduleCounters[moduleId];
    if (!bucket) return;
    const safeLatency = Math.max(0, latencyMs);
    bucket.executionsCount += 1;
    if (opts.failed) {
      bucket.failureCount += 1;
    } else {
      bucket.successCount += 1;
    }
    if (opts.fallbackUsed) {
      bucket.fallbackCount += 1;
    }
    bucket.totalLatencyMs += safeLatency;
    bucket.maxLatencyMs = Math.max(bucket.maxLatencyMs, safeLatency);
    bucket.lastLatencyMs = safeLatency;
    bucket.lastRunAt = opts.timestamp ?? new Date().toISOString();
  }

  function recordStageObservation(
    stage: TitanCycleStageName,
    latencyMs: number,
    warningOrFail: boolean,
    timestamp: string
  ) {
    const bucket = stageCounters[stage];
    if (!bucket) return;
    const safeLatency = Math.max(0, latencyMs);
    bucket.runsCount += 1;
    if (warningOrFail) {
      bucket.warningOrFailCount += 1;
    }
    bucket.totalLatencyMs += safeLatency;
    bucket.maxLatencyMs = Math.max(bucket.maxLatencyMs, safeLatency);
    bucket.lastLatencyMs = safeLatency;
    bucket.lastRunAt = timestamp;
  }

  function recordCycleStages(stages?: TitanCycleStageRecord[]) {
    if (!Array.isArray(stages)) return;
    for (const item of stages) {
      recordStageObservation(
        item.stage,
        item.latencyMs,
        item.status !== 'completed',
        item.completedAt
      );
    }
  }

  function recordModuleRelation(
    from: string,
    to: string,
    relation: string,
    latencyMs?: number
  ) {
    const key = `${from}|${to}|${relation}`;
    const existing = relationEdges.get(key);
    if (existing) {
      existing.invocationsCount += 1;
      if (typeof latencyMs === 'number') {
        existing.lastLatencyMs = latencyMs;
      }
    } else {
      if (relationEdges.size >= 40) {
        const oldestKey = relationEdges.keys().next().value;
        if (oldestKey) relationEdges.delete(oldestKey);
      }
      relationEdges.set(key, {
        from,
        to,
        relation,
        invocationsCount: 1,
        ...(typeof latencyMs === 'number' ? { lastLatencyMs: latencyMs } : {}),
      });
    }
  }

  function recordMetric(
    functionId: TitanFunctionId,
    latencyMs: number,
    fallbackUsed: boolean,
    origin: TitanMediaOrigin,
    hadError: boolean,
    timestamp: string
  ) {
    const bucket = metricsMap[functionId];
    bucket.runsCount += 1;
    if (origin === 'remote-adapter') bucket.remoteCount += 1;
    else bucket.localFallbackCount += 1;
    if (fallbackUsed) bucket.fallbackCount += 1;
    if (hadError) bucket.errorCount += 1;
    bucket.totalLatencyMs += latencyMs;
    bucket.maxLatencyMs = Math.max(bucket.maxLatencyMs, latencyMs);
    bucket.lastLatencyMs = latencyMs;
    bucket.lastRunAt = timestamp;

    recordModuleObservation(FUNCTION_MODULE_ID[functionId], latencyMs, {
      fallbackUsed,
      failed: hadError,
      timestamp,
    });
  }

  function listFunctions(): TitanFunctionMetadata[] {
    return registry.listMetadata();
  }

  function getFunctionMetadata(id: TitanFunctionId): TitanFunctionMetadata | undefined {
    return registry.getMetadata(id);
  }

  async function runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>> {
    const startedAt = Date.now();
    const requestId = createRequestId('fn');
    const meta = registry.getMetadata(functionId);
    const area: TitanArea = input.area ?? meta?.area ?? 'general';
    const isEphemeral = Boolean(input.ephemeral);
    const snapshot = isEphemeral ? undefined : workspace.getSnapshot(input.sessionId);

    const effectiveAllowRemoteOffload =
      typeof input.allowRemoteOffload === 'boolean'
        ? input.allowRemoteOffload
        : typeof options.allowRemoteOffload === 'boolean'
          ? options.allowRemoteOffload
          : attachedBoardBridge
            ? attachedBoardBridge.getSnapshot().allowRemoteOffload
            : true;

    const currentInputPrompt =
      'prompt' in input && typeof input.prompt === 'string' ? input.prompt : '';
    const isExplicitStandaloneEdit =
      functionId === 'canvas' &&
      'existingArtifact' in input &&
      Boolean(input.existingArtifact);

    const isolatedSharedContext = selectPertinentSharedContext(
      functionId,
      currentInputPrompt,
      snapshot?.recentEntries,
      isExplicitStandaloneEdit
    );

    const execContext = {
      onePiceEngine,
      externalEnhancer: options.externalEnhancer,
      imageAdapter: options.imageAdapter,
      musicAdapter: options.musicAdapter,
      allowRemoteOffload: effectiveAllowRemoteOffload,
      mediaTimeoutMs: options.mediaTimeoutMs,
      sharedWorkspaceContext: isolatedSharedContext,
    };

    const handler = registry.getHandler(functionId);
    const outerTimeoutMs =
      functionId === 'crear_imagenes' || functionId === 'crear_musica'
        ? (input.timeoutMs ?? defaultTimeoutMs) + 120
        : (input.timeoutMs ?? defaultTimeoutMs);

    let outerTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rawExecution = await Promise.race([
        handler(input, execContext),
        new Promise<never>((_, reject) => {
          outerTimer = setTimeout(
            () => reject(new Error(`Timeout ejecutando ${functionId} (${outerTimeoutMs} ms)`)),
            outerTimeoutMs
          );
        }),
      ]);

      const verified = verifyTitanOutput(functionId, rawExecution.output);
      if (!isEphemeral) {
        workspace.record(input.sessionId, {
          functionId,
          area,
          summary: verified.output.summaryText,
        });
      }

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const timestamp = new Date().toISOString();
      const origin: TitanMediaOrigin =
        rawExecution.origin ??
        rawExecution.mediaOrigin ??
        (rawExecution.fallbackUsed ? 'local-fallback' : 'remote-adapter');
      recordMetric(functionId, latencyMs, rawExecution.fallbackUsed, origin, false, timestamp);

      if (!isEphemeral && input.sessionId) {
        recordModuleRelation(FUNCTION_MODULE_ID[functionId], 'workspace-decisions', 'memoria-sesion', latencyMs);
      }

      if (!isEphemeral) {
        recordTransversalTrace({
          component: FUNCTION_MODULE_ID[functionId],
          action: `runTitanFunction(${functionId})`,
          status: rawExecution.fallbackUsed ? 'fallback' : 'ok',
          latencyMs,
          relatedComponents: input.sessionId ? ['workspace-decisions'] : [],
          detail: verified.output.summaryText,
          timestamp,
        });
      }

      if (
        verified.output.kind === 'one_pice' &&
        verified.output.coordinationResult?.cycleStages &&
        verified.output.coordinationResult.cycleStages.length > 0
      ) {
        recordCycleStages(verified.output.coordinationResult.cycleStages);
      } else {
        recordStageObservation('Ejecutar', latencyMs, rawExecution.fallbackUsed, timestamp);
        recordStageObservation('Verificar', 0, !verified.report.passed, timestamp);
      }

      return {
        functionId,
        status: rawExecution.fallbackUsed ? 'fallback' : 'ok',
        output: verified.output,
        trace: {
          requestId,
          functionId,
          area,
          provider: rawExecution.provider,
          origin,
          fallbackUsed: rawExecution.fallbackUsed,
          fallbackReason: rawExecution.fallbackReason,
          ...(rawExecution.mediaOrigin ? { mediaOrigin: rawExecution.mediaOrigin } : {}),
          ...(rawExecution.mediaAdapterName
            ? { mediaAdapterName: rawExecution.mediaAdapterName }
            : {}),
          latencyMs,
          verification: verified.report,
          sessionId: isEphemeral ? undefined : input.sessionId,
          timestamp,
        },
      };
    } catch (error) {
      // Garantía final: si algo falla inesperadamente, vuelve a ejecutar en modo local forzado
      const safeInput = { ...input, forceFallback: true } as TitanFunctionInputMap[K];
      const safeExecution = await handler(safeInput, {
        onePiceEngine,
        sharedWorkspaceContext: isolatedSharedContext,
      });
      const verified = verifyTitanOutput(functionId, safeExecution.output);
      if (!isEphemeral) {
        workspace.record(input.sessionId, {
          functionId,
          area,
          summary: verified.output.summaryText,
        });
      }

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const timestamp = new Date().toISOString();
      recordMetric(functionId, latencyMs, true, 'local-fallback', true, timestamp);
      recordStageObservation('Ejecutar', latencyMs, true, timestamp);
      recordStageObservation('Verificar', 0, !verified.report.passed, timestamp);
      if (!isEphemeral) {
        recordTransversalTrace({
          component: FUNCTION_MODULE_ID[functionId],
          action: `runTitanFunction(${functionId})`,
          status: 'error',
          latencyMs,
          relatedComponents: ['hybrid-board'],
          error: error instanceof Error ? error.message : 'Recuperado por respaldo local',
          timestamp,
        });
      }

      return {
        functionId,
        status: 'fallback',
        output: verified.output,
        trace: {
          requestId,
          functionId,
          area,
          provider: 'titan-local',
          origin: 'local-fallback',
          fallbackUsed: true,
          fallbackReason:
            error instanceof Error ? error.message : 'Error recuperado con respaldo local de TITÁN',
          ...(safeExecution.mediaOrigin ? { mediaOrigin: safeExecution.mediaOrigin } : {}),
          ...(safeExecution.mediaAdapterName
            ? { mediaAdapterName: safeExecution.mediaAdapterName }
            : {}),
          latencyMs,
          verification: verified.report,
          sessionId: isEphemeral ? undefined : input.sessionId,
          timestamp,
        },
      };
    } finally {
      if (outerTimer !== undefined) {
        clearTimeout(outerTimer);
      }
    }
  }

  function buildInputForRoute(
    functionId: TitanFunctionId,
    request: TitanRouteRequest
  ): TitanFunctionInputMap[TitanFunctionId] {
    const common = {
      sessionId: request.sessionId,
      forceFallback: request.forceFallback,
      allowRemoteOffload: request.allowRemoteOffload,
      timeoutMs: request.timeoutMs,
      source: 'titan-router',
    };

    switch (functionId) {
      case 'one_pice':
        return {
          ...common,
          prompt: request.prompt,
          ...request.onePiceHints,
        };
      case 'crear_imagenes':
        return {
          ...common,
          prompt: request.prompt,
          ...request.imageHints,
        };
      case 'crear_musica':
        return {
          ...common,
          prompt: request.prompt,
          ...request.musicHints,
        };
      case 'canvas':
        return {
          ...common,
          prompt: request.prompt,
          ...request.canvasHints,
        };
    }
  }

  async function routeAndRun(request: TitanRouteRequest): Promise<TitanRouteResult> {
    const startedAt = Date.now();
    const cleanPrompt = typeof request.prompt === 'string' ? request.prompt.trim() : '';
    if (!cleanPrompt) {
      throw new Error('El campo "prompt" es obligatorio para invocar a TITÁN.');
    }

    const requestId = createRequestId('route');
    const allowMulti = request.allowMultiFunction === true || !request.preferredFunction;

    // 1. Comprender
    const s1Start = Date.now();
    let selected: Array<{ functionId: TitanFunctionId; reason: string }>;
    if (request.preferredFunction && request.allowMultiFunction !== true) {
      selected = [
        {
          functionId: request.preferredFunction,
          reason: `Selección explícita de función ${request.preferredFunction}`,
        },
      ];
    } else {
      const scored = scorePromptFunctions(cleanPrompt);
      if (scored.length === 0) {
        const fallbackFn = request.preferredFunction ?? 'canvas';
        selected = [
          {
            functionId: fallbackFn,
            reason: `Enrutamiento por defecto hacia ${fallbackFn}`,
          },
        ];
      } else if (!allowMulti) {
        selected = [{ functionId: scored[0].functionId, reason: scored[0].reason }];
      } else {
        const multi = scored.filter((item) => item.score >= 14).slice(0, 4);
        selected = multi.map((item) => ({
          functionId: item.functionId,
          reason: item.reason,
        }));
        if (
          request.preferredFunction &&
          !selected.some((item) => item.functionId === request.preferredFunction)
        ) {
          selected.unshift({
            functionId: request.preferredFunction,
            reason: `Prioridad solicitada hacia ${request.preferredFunction}`,
          });
        }
      }
    }
    const s1LatencyMs = Math.max(0, Date.now() - s1Start);

    // 2. Planificar
    const s2Start = Date.now();
    const onePicePick = selected.find((s) => s.functionId === 'one_pice');
    const remainingPicks = selected.filter((s) => s.functionId !== 'one_pice');
    if (request.sessionId) {
      recordDecision(request.sessionId, {
        topic: 'enrutamiento-titan',
        decision: `${selected.length > 1 ? 'Combinado' : 'Directo'}: ${selected.map((s) => s.functionId).join(' + ')}`,
        reason: selected.map((s) => s.reason).join(' | ').slice(0, 180),
        stage: 'Planificar',
        source: 'titan-router',
      });
    }
    const s2LatencyMs = Math.max(0, Date.now() - s2Start);

    // 3. Ejecutar
    const s3Start = Date.now();
    const rawExecutions: Array<{
      functionId: TitanFunctionId;
      reason: string;
      execution: TitanExecutionResult;
    }> = [];

    if (onePicePick) {
      const input = buildInputForRoute('one_pice', request) as TitanFunctionInputMap['one_pice'];
      const result = await runTitanFunction('one_pice', input);
      rawExecutions.push({
        functionId: 'one_pice',
        reason: onePicePick.reason,
        execution: result,
      });
    }

    if (remainingPicks.length > 0) {
      const tasks: TitanAreaTask[] = remainingPicks.map((pick) => ({
        functionId: pick.functionId,
        input: buildInputForRoute(pick.functionId, request),
      })) as TitanAreaTask[];

      const coordinated = await workspace.coordinateTasksByArea(
        tasks,
        (task) => runTitanFunction(task.functionId, task.input),
        { sessionId: request.sessionId, concurrencyLimit: 2 }
      );

      for (const pick of remainingPicks) {
        const areaResults = Object.values(coordinated.byArea).flat();
        const match = areaResults.find((r) => r.functionId === pick.functionId);
        if (match) {
          rawExecutions.push({
            functionId: pick.functionId,
            reason: pick.reason,
            execution: match,
          });
        }
      }
    }
    const s3LatencyMs = Math.max(0, Date.now() - s3Start);

    // 4. Verificar (+ corrección previa a la entrega)
    const verifiedCycle = await verifyRouteOutputsWithCycle({
      executor: {
        runTitanFunction,
        recordDecision,
      },
      prompt: cleanPrompt,
      selectedFunctions: selected,
      executions: rawExecutions,
      s1LatencyMs,
      s2LatencyMs,
      s3LatencyMs,
      startedAt,
      sessionId: request.sessionId,
      forceFallback: request.forceFallback,
    });
    recordCycleStages(verifiedCycle.cycleStages);

    const steps: TitanRouteStep[] = verifiedCycle.executions.map((item) => ({
      functionId: item.functionId,
      area: item.execution.trace.area,
      reason: item.reason,
      result: item.execution,
    }));

    for (const step of steps) {
      recordModuleRelation('titan-router', FUNCTION_MODULE_ID[step.functionId], 'enruta', step.result.trace.latencyMs);
    }

    // 5. Entregar
    const combinedSummary = steps
      .map((step) => `[${step.functionId}] ${step.result.output.summaryText}`)
      .join('\n');
    const totalLatencyMs = Math.max(0, Date.now() - startedAt);
    const verificationPassed = verifiedCycle.verificationReport.overallPassed;
    const usedFallback = steps.some((s) => s.result.trace.fallbackUsed);

    recordTransversalTrace({
      component: 'titan-router',
      action: `routeAndRun(${steps.length > 1 ? 'combined' : 'single'})`,
      status: !verificationPassed ? 'error' : usedFallback ? 'fallback' : 'ok',
      latencyMs: totalLatencyMs,
      relatedComponents: steps.map((s) => FUNCTION_MODULE_ID[s.functionId]),
      detail: verifiedCycle.verificationReport.deliverySummary,
    });

    return {
      requestId,
      prompt: cleanPrompt,
      sessionId: request.sessionId,
      mode: steps.length > 1 ? 'combined' : 'single',
      selectedFunctions: steps.map((s) => s.functionId),
      steps,
      combinedSummary,
      verificationPassed,
      usedFallback,
      cycleStages: verifiedCycle.cycleStages,
      verificationReport: verifiedCycle.verificationReport,
      remediationsCount: verifiedCycle.remediations.length,
      totalLatencyMs,
    };
  }

  async function coordinateByArea(
    tasks: TitanAreaTask[],
    coordOptions: { sessionId?: string; concurrencyLimit?: number } = {}
  ): Promise<TitanAreaCoordinationResult> {
    const coordinated = await workspace.coordinateTasksByArea(
      tasks,
      (task) => runTitanFunction(task.functionId, task.input),
      coordOptions
    );
    recordCycleStages(coordinated.cycleStages);
    return coordinated;
  }

  function recordDecision(
    sessionId: string | undefined,
    input: TitanDecisionInput
  ): TitanRecordDecisionOutcome | undefined {
    const t0 = Date.now();
    const outcome = workspace.recordDecision(sessionId, input);
    if (outcome) {
      recordModuleObservation('workspace-decisions', Math.max(0, Date.now() - t0), {
        fallbackUsed: outcome.evolutionStatus === 'contradicted',
      });
    }
    return outcome;
  }

  function getDecisionHistory(sessionId?: string): TitanDecisionHistorySnapshot | undefined {
    return workspace.getDecisionHistory(sessionId);
  }

  function getWorkspaceSnapshot(sessionId?: string): TitanWorkspaceSnapshot | undefined {
    return workspace.getSnapshot(sessionId);
  }

  function clearWorkspaceSession(sessionId?: string): boolean {
    return workspace.clearSession(sessionId);
  }

  let bridgeStatusProvider: (() => TitanBridgeObservabilitySummary | undefined) | undefined =
    options.bridgeStatusProvider;

  function setBridgeStatusProvider(
    provider: () => TitanBridgeObservabilitySummary | undefined
  ): void {
    bridgeStatusProvider = provider;
  }

  function getPerformanceMetrics(): TitanPerformanceMetricsReport {
    const fnIds: TitanFunctionId[] = ['one_pice', 'crear_imagenes', 'crear_musica', 'canvas'];
    const byFunction = {} as Record<TitanFunctionId, TitanFunctionMetrics>;
    let totalRuns = 0;
    let totalRemoteRuns = 0;
    let totalLocalFallbacks = 0;
    let totalFallbacks = 0;
    let totalErrors = 0;
    let totalLatency = 0;
    let maxLatencyMs = 0;

    for (const fnId of fnIds) {
      const m = metricsMap[fnId];
      const avg = m.runsCount > 0 ? Number((m.totalLatencyMs / m.runsCount).toFixed(2)) : 0;
      byFunction[fnId] = {
        functionId: fnId,
        runsCount: m.runsCount,
        remoteCount: m.remoteCount,
        localFallbackCount: m.localFallbackCount,
        fallbackCount: m.fallbackCount,
        errorCount: m.errorCount,
        avgLatencyMs: avg,
        maxLatencyMs: m.maxLatencyMs,
        lastLatencyMs: m.lastLatencyMs,
        ...(m.lastRunAt ? { lastRunAt: m.lastRunAt } : {}),
      };
      totalRuns += m.runsCount;
      totalRemoteRuns += m.remoteCount;
      totalLocalFallbacks += m.localFallbackCount;
      totalFallbacks += m.fallbackCount;
      totalErrors += m.errorCount;
      totalLatency += m.totalLatencyMs;
      maxLatencyMs = Math.max(maxLatencyMs, m.maxLatencyMs);
    }

    const byModule: Record<string, TitanModuleObservabilityRecord> = {};
    for (const [modId, mod] of Object.entries(moduleCounters)) {
      byModule[modId] = {
        moduleId: mod.moduleId,
        label: mod.label,
        area: mod.area,
        executionsCount: mod.executionsCount,
        successCount: mod.successCount,
        fallbackCount: mod.fallbackCount,
        failureCount: mod.failureCount,
        avgLatencyMs:
          mod.executionsCount > 0
            ? Number((mod.totalLatencyMs / mod.executionsCount).toFixed(2))
            : 0,
        maxLatencyMs: mod.maxLatencyMs,
        lastLatencyMs: mod.lastLatencyMs,
        ...(mod.lastRunAt ? { lastRunAt: mod.lastRunAt } : {}),
        dependsOnModules: [...mod.dependsOnModules],
      };
    }

    const byStage = {} as Record<TitanCycleStageName, TitanStageObservabilityRecord>;
    for (const stageName of STAGE_NAMES) {
      const st = stageCounters[stageName];
      byStage[stageName] = {
        stage: st.stage,
        runsCount: st.runsCount,
        warningOrFailCount: st.warningOrFailCount,
        avgLatencyMs:
          st.runsCount > 0 ? Number((st.totalLatencyMs / st.runsCount).toFixed(2)) : 0,
        maxLatencyMs: st.maxLatencyMs,
        lastLatencyMs: st.lastLatencyMs,
        ...(st.lastRunAt ? { lastRunAt: st.lastRunAt } : {}),
      };
    }

    const onePiceBridgeStatus: TitanBridgeObservabilitySummary =
      bridgeStatusProvider?.() ?? {
        enabled: false,
        status: 'standalone',
        detail: 'Núcleo TITÁN operando de forma local sin puente HTTP-RPC adjunto.',
      };

    return {
      system: 'TITÁN',
      totalRuns,
      totalRemoteRuns,
      totalLocalFallbacks,
      totalFallbacks,
      totalErrors,
      avgLatencyMs: totalRuns > 0 ? Number((totalLatency / totalRuns).toFixed(2)) : 0,
      maxLatencyMs,
      byFunction,
      byModule,
      byStage,
      moduleRelations: Array.from(relationEdges.values()).map((edge) => ({ ...edge })),
      recentTraces: [...recentTraces],
      decisionsSummary: workspace.getDecisionsSummary(),
      onePiceBridgeStatus,
      recordedSince,
    };
  }

  async function planByDepartments(
    goal: string,
    planOptions: TitanDepartmentPlanOptions = {}
  ): Promise<TitanDepartmentPlanResult> {
    const planResult = await planAndRunByDepartments(
      {
        runTitanFunction,
        recordDecision,
      },
      goal,
      planOptions
    );
    recordModuleObservation('department-planner', planResult.totalLatencyMs, {
      fallbackUsed: planResult.usedFallback,
      failed: !planResult.coherencePassed,
    });
    recordCycleStages(planResult.cycleStages);
    for (const step of planResult.steps) {
      recordModuleRelation(
        'department-planner',
        FUNCTION_MODULE_ID[step.functionId],
        'delega-departamento',
        step.execution.trace.latencyMs
      );
    }
    if (planOptions.sessionId) {
      recordModuleRelation(
        'department-planner',
        'workspace-decisions',
        'registra-decisiones',
        planResult.totalLatencyMs
      );
    }
    recordTransversalTrace({
      component: 'department-planner',
      action: `planByDepartments(${planResult.departmentsUsed.length} áreas)`,
      status: !planResult.coherencePassed ? 'error' : planResult.usedFallback ? 'fallback' : 'ok',
      latencyMs: planResult.totalLatencyMs,
      relatedComponents: planResult.steps.map((s) => FUNCTION_MODULE_ID[s.functionId]),
      detail: planResult.verificationReport.deliverySummary,
    });
    return planResult;
  }

  async function coordinateProject(
    goal: string,
    coordOptions: TitanProjectCoordinationOptions = {}
  ): Promise<TitanProjectCoordinationResult> {
    const coordResult = await coordinateComplexProject(
      {
        runTitanFunction,
        recordDecision,
        recordTrace: recordTransversalTrace,
      },
      goal,
      coordOptions
    );
    recordModuleObservation('titan-coordinator', coordResult.totalLatencyMs, {
      fallbackUsed: coordResult.usedFallback,
      failed: !coordResult.coherencePassed,
    });
    recordCycleStages(coordResult.cycleStages);
    for (const step of coordResult.steps) {
      recordModuleRelation(
        'titan-coordinator',
        FUNCTION_MODULE_ID[step.functionId],
        'coordina-especialista',
        step.execution.trace.latencyMs
      );
    }
    if (coordOptions.sessionId) {
      recordModuleRelation(
        'titan-coordinator',
        'workspace-decisions',
        'registra-decisiones',
        coordResult.totalLatencyMs
      );
    }
    return coordResult;
  }

  function recordIsolatedLabTrace(event: {
    action: string;
    latencyMs: number;
    passed: boolean;
    fallbackUsed?: boolean;
    relatedFunctions?: TitanFunctionId[];
    detail?: string;
    error?: string;
  }): void {
    const relatedComponents = (event.relatedFunctions ?? []).map((fn) => FUNCTION_MODULE_ID[fn]);
    recordModuleObservation('lab-isolated', event.latencyMs, {
      fallbackUsed: event.fallbackUsed,
      failed: !event.passed,
    });
    for (const rel of relatedComponents) {
      recordModuleRelation('lab-isolated', rel, 'prueba-aislada', event.latencyMs);
    }
    recordTransversalTrace({
      component: 'lab-isolated',
      action: event.action,
      status: !event.passed ? 'error' : event.fallbackUsed ? 'fallback' : 'ok',
      latencyMs: event.latencyMs,
      relatedComponents,
      detail: event.detail,
      error: event.error,
      isolatedLab: true,
    });
  }

  let attachedBoardBridge: TitanBoardBridgePort | undefined = options.boardBridge;

  async function runWithBoardPolicy<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K],
    invokeOpts?: TitanInvocationOptions
  ) {
    if (attachedBoardBridge) {
      const t0 = Date.now();
      const bridged = await attachedBoardBridge.runWithBoardPolicy(functionId, input, invokeOpts);
      recordModuleObservation('hybrid-board', Math.max(0, Date.now() - t0), {
        fallbackUsed: bridged.usedFallback,
      });
      return bridged;
    }
    const execution = await runTitanFunction(functionId, input);
    recordModuleObservation('hybrid-board', execution.trace.latencyMs, {
      fallbackUsed: execution.trace.fallbackUsed,
    });
    return {
      execution,
      decision: {
        mode: 'local' as const,
        profile: 'tier1_integrated_local' as const,
        reason: 'Ejecución local directa sin puente híbrido adjunto',
        allowCache: false,
        timeoutMs: input.timeoutMs ?? defaultTimeoutMs,
        circuitState: 'closed' as const,
      },
      executedIn: 'local' as const,
      fromCache: false,
      usedFallback: execution.trace.fallbackUsed,
    };
  }

  function getBoardSnapshot(): BoardSnapshot | undefined {
    return attachedBoardBridge?.getSnapshot();
  }

  function attachBoardBridge(bridge: TitanBoardBridgePort): void {
    attachedBoardBridge = bridge;
    bridge.attachCore?.(coreApi);
  }

  async function runWorkflow(
    workflowOptions: TitanWorkflowOptions
  ): Promise<TitanWorkflowResult> {
    const wfResult = await runCoordinatedWorkflow(
      {
        runTitanFunction,
        runWithBoardPolicy,
        getBoardSnapshot,
        recordDecision,
      },
      workflowOptions
    );
    recordModuleObservation('coordinated-workflow', wfResult.totalLatencyMs, {
      fallbackUsed: wfResult.usedFallback,
      failed: !wfResult.verificationPassed,
    });
    recordCycleStages(wfResult.cycleStages);
    for (const step of wfResult.steps) {
      recordModuleRelation(
        'coordinated-workflow',
        FUNCTION_MODULE_ID[step.functionId],
        'encadena-flujo',
        step.execution.trace.latencyMs
      );
    }
    if (workflowOptions.useBoardPolicy !== false) {
      recordModuleRelation('coordinated-workflow', 'hybrid-board', 'politica-tier1', wfResult.totalLatencyMs);
    }
    if (workflowOptions.sessionId) {
      recordModuleRelation(
        'coordinated-workflow',
        'workspace-decisions',
        'registra-decisiones',
        wfResult.totalLatencyMs
      );
    }
    recordTransversalTrace({
      component: 'coordinated-workflow',
      action: `runWorkflow(${wfResult.steps.length} pasos)`,
      status: !wfResult.verificationPassed ? 'error' : wfResult.usedFallback ? 'fallback' : 'ok',
      latencyMs: wfResult.totalLatencyMs,
      relatedComponents: wfResult.steps.map((s) => FUNCTION_MODULE_ID[s.functionId]),
      detail: wfResult.verificationReport.deliverySummary,
    });
    return wfResult;
  }

  async function consultWithTribunal(
    query: string,
    consultOptions: TitanConsultOptions = {}
  ): Promise<TitanDeliberationConsultResult> {
    const decisionHistory = consultOptions.sessionId
      ? workspace.getDecisionHistory(consultOptions.sessionId)
      : undefined;

    const result = await runConsolidatedConsultation(query, {
      ...consultOptions,
      searchProvider: consultOptions.searchProvider ?? options.searchProvider,
      learningEngine,
      decisionHistory,
    });

    recordModuleObservation('search-cache', result.search.latencyMs, {
      fallbackUsed: result.search.offlineFallback || result.search.staleFallback,
    });
    recordModuleObservation('critical-tribunal', result.totalLatencyMs, {
      fallbackUsed: result.search.offlineFallback,
      failed: result.verdict.confidenceBand === 'baja' && result.verdict.accepted.length === 0,
    });
    recordModuleObservation('moderate-learning', 1, {
      fallbackUsed: !result.learningUpdate.applied,
    });

    recordCycleStages(result.cycleStages);
    recordModuleRelation('critical-tribunal', 'search-cache', 'consulta-cache', result.search.latencyMs);
    recordModuleRelation('critical-tribunal', 'moderate-learning', 'calibra-pesos', result.verdict.latencyMs);
    if (consultOptions.sessionId) {
      recordModuleRelation('critical-tribunal', 'workspace-decisions', 'consulta-historial', 1);
    }

    recordTransversalTrace({
      component: 'critical-tribunal',
      action: `consultWithTribunal(${result.verdict.confidenceBand})`,
      status: result.search.offlineFallback ? 'fallback' : 'ok',
      latencyMs: result.totalLatencyMs,
      relatedComponents: ['search-cache', 'moderate-learning'],
      detail: `${result.verdict.verdictSummary} [cacheHit=${result.search.cacheHit}]`,
    });

    return result;
  }

  function getModerateLearningSnapshot(): TitanModerateLearningSnapshot {
    return learningEngine.getSnapshot();
  }

  const coreApi = {
    listFunctions,
    getFunctionMetadata,
    runTitanFunction,
    runWithBoardPolicy,
    runWorkflow,
    routeAndRun,
    coordinateByArea,
    planByDepartments,
    coordinateProject,
    consultWithTribunal,
    getModerateLearningSnapshot,
    recordIsolatedLabTrace,
    recordDecision,
    getDecisionHistory,
    getWorkspaceSnapshot,
    clearWorkspaceSession,
    getPerformanceMetrics,
    setBridgeStatusProvider,
    getBoardSnapshot,
    attachBoardBridge,
    getOnePiceEngine: () => onePiceEngine,
  };

  if (attachedBoardBridge) {
    attachedBoardBridge.attachCore?.(coreApi);
  }

  return coreApi;
}

// Instancia uniforme ligera para invocación directa `runTitanFunction(functionId, input)`.
const sharedTitanCore = createTitanCore();

export function runTitanFunction<K extends TitanFunctionId>(
  functionId: K,
  input: TitanFunctionInputMap[K]
): Promise<TitanExecutionResult<K>> {
  return sharedTitanCore.runTitanFunction(functionId, input);
}

export function askTitan(request: TitanRouteRequest): Promise<TitanRouteResult> {
  return sharedTitanCore.routeAndRun(request);
}

export function listTitanFunctions(): TitanFunctionMetadata[] {
  return sharedTitanCore.listFunctions();
}

export function getTitanPerformanceMetrics(): TitanPerformanceMetricsReport {
  return sharedTitanCore.getPerformanceMetrics();
}

export function planTitanDepartments(
  goal: string,
  options: TitanDepartmentPlanOptions = {}
): Promise<TitanDepartmentPlanResult> {
  return sharedTitanCore.planByDepartments(goal, options);
}

export function coordinateTitanProject(
  goal: string,
  options: TitanProjectCoordinationOptions = {}
): Promise<TitanProjectCoordinationResult> {
  return sharedTitanCore.coordinateProject(goal, options);
}

export function runTitanWorkflow(
  options: TitanWorkflowOptions
): Promise<TitanWorkflowResult> {
  return sharedTitanCore.runWorkflow(options);
}

export function recordTitanDecision(
  sessionId: string | undefined,
  input: TitanDecisionInput
): TitanRecordDecisionOutcome | undefined {
  return sharedTitanCore.recordDecision(sessionId, input);
}

export function getTitanDecisionHistory(
  sessionId?: string
): TitanDecisionHistorySnapshot | undefined {
  return sharedTitanCore.getDecisionHistory(sessionId);
}

export function consultTitanWithTribunal(
  query: string,
  options: TitanConsultOptions = {}
): Promise<TitanDeliberationConsultResult> {
  return sharedTitanCore.consultWithTribunal(query, options);
}

export function getTitanModerateLearningSnapshot(): TitanModerateLearningSnapshot {
  return sharedTitanCore.getModerateLearningSnapshot();
}
