import {
  createDefaultAdaptiveProfile,
  summarizeAdaptiveProfile,
  updateAdaptiveProfile,
} from './adaptiveLearning.ts';
import {
  coordinateScene,
  scoreAgentForScene,
} from './autonomousScout.ts';
import { buildBudgetedContext, type ContextBudgetOptions } from './contextManager.ts';
import type {
  AdaptiveLearningProfile,
  AffinityBand,
  ChatMemoryStore,
  DialogueRequest,
  DialogueResponse,
  DialogueTurn,
  ExternalModelAdapter,
  GuardStatus,
  NormalizedDialogueContext,
  SceneCoordinationRequest,
  SceneStateInput,
  SessionSummary,
  ToolExecutionMetrics,
} from './dialogueTypes.ts';
import { detectIntent } from './fallbackResponder.ts';
import { validateDialogueReply } from './hallucinationGuard.ts';
import { createMultiAgentOrchestrator } from './multiAgentOrchestrator.ts';
import {
  clampMaxTurns,
  createInMemoryStore,
  DEFAULT_MAX_MEMORY_TURNS,
  resolveSessionKey,
} from './memoryStore.ts';
import { runReasoningChain } from './reasoningChain.ts';
import {
  buildGuaranteedLocalReply,
  buildSingleTurnFloor11Trace,
  buildSystemMaturityReport,
  buildTurnMaturityTrace,
} from './systemMaturity.ts';
import {
  createToolRegistry,
  runAutoSelectedTools,
  type ToolRegistry,
} from './toolRegistry.ts';
import {
  findRelevantWorldFacts,
  resolveCharacterKnowledge,
  WORLD_PILLARS,
} from './worldKnowledge.ts';

/**
 * MOTOR DE DIÁLOGO (PISOS 1 AL 11)
 *
 * - Piso 1: Contrato claro y respaldo determinista local sin bloqueos.
 * - Piso 2: Memoria ligera por sesión/bot (`sessionId` / `botId`).
 * - Piso 3: Base interna de mundo y cobertura universal (`worldKnowledge`).
 * - Piso 4: Estado dinámico (`mood`, `affinity`, `sceneState` estructurado).
 * - Piso 5: Presupuesto de contexto (`contextManager`) y guardia anti-alucinaciones (`hallucinationGuard`).
 * - Piso 6: Orquestación multi-agente concurrente (`askMany`, `roundtable`).
 * - Piso 7: Herramientas controladas del mundo (`toolRegistry`) con validación, timeout y aislamiento.
 * - Piso 8: Razonamiento encadenado multi-paso (`reasoningChain`) con timeout corto y respaldo instantáneo.
 * - Piso 9: Aprendizaje adaptativo y retroalimentación continua ligera por sesión (`adaptiveLearning`).
 * - Piso 10: Madurez integral del sistema y respaldo local garantizado ante fallos o timeout (`systemMaturity`).
 * - Piso 11: Coordinador dinámico de escena, aptitud de agentes y coherencia cruzada (`autonomousScout`).
 */

const DEFAULT_TIMEOUT_MS = 6500;

export interface DialogueEngineOptions {
  externalModel?: ExternalModelAdapter;
  memoryStore?: ChatMemoryStore;
  toolRegistry?: ToolRegistry;
  enableDefaultTools?: boolean;
  reasoningTimeoutMs?: number;
  maxHistoryTurns?: number;
  timeoutMs?: number;
  contextBudget?: ContextBudgetOptions;
}

function sanitizeHistoryTurns(rawHistory: unknown, limit: number): DialogueTurn[] {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter(
      (turn): turn is DialogueTurn =>
        Boolean(turn) &&
        (turn.speaker === 'user' || turn.speaker === 'bot') &&
        typeof turn.text === 'string' &&
        turn.text.trim().length > 0
    )
    .slice(-limit)
    .map((turn) => ({
      speaker: turn.speaker,
      text: turn.text.trim(),
    }));
}

function normalizeAffinity(rawAffinity: DialogueRequest['affinity']): AffinityBand {
  if (typeof rawAffinity === 'number' && !Number.isNaN(rawAffinity)) {
    if (rawAffinity < 20) return 'desconfiado';
    if (rawAffinity < 45) return 'desconocido';
    if (rawAffinity < 70) return 'cordial';
    if (rawAffinity < 90) return 'aliado';
    return 'cercano';
  }

  if (typeof rawAffinity === 'string') {
    const clean = rawAffinity.trim().toLowerCase();
    if (
      clean === 'desconfiado' ||
      clean === 'desconocido' ||
      clean === 'cordial' ||
      clean === 'aliado' ||
      clean === 'cercano'
    ) {
      return clean;
    }
  }

  return 'cordial';
}

function normalizeSceneState(rawScene?: SceneStateInput): {
  sceneSummary?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
} {
  if (!rawScene) return {};

  if (typeof rawScene === 'string') {
    const clean = rawScene.trim();
    return clean ? { sceneSummary: clean } : {};
  }

  if (typeof rawScene === 'object') {
    const parts: string[] = [];
    if (typeof rawScene.island === 'string' && rawScene.island.trim()) {
      parts.push(`Isla: ${rawScene.island.trim()}`);
    }
    if (typeof rawScene.weather === 'string' && rawScene.weather.trim()) {
      parts.push(`Clima: ${rawScene.weather.trim()}`);
    }
    if (typeof rawScene.timeOfDay === 'string' && rawScene.timeOfDay.trim()) {
      parts.push(`Momento: ${rawScene.timeOfDay.trim()}`);
    }
    if (typeof rawScene.situation === 'string' && rawScene.situation.trim()) {
      parts.push(rawScene.situation.trim());
    }

    const dangerLevel =
      rawScene.dangerLevel === 'bajo' ||
      rawScene.dangerLevel === 'medio' ||
      rawScene.dangerLevel === 'alto'
        ? rawScene.dangerLevel
        : undefined;

    if (dangerLevel === 'alto') {
      parts.push('Peligro alto');
    }

    return {
      sceneSummary: parts.length > 0 ? parts.join(', ') : undefined,
      dangerLevel,
    };
  }

  return {};
}

function modulateEffectiveTone(
  baseTone: string,
  explicitTone: string | undefined,
  mood: string,
  affinityBand: AffinityBand,
  dangerLevel?: 'bajo' | 'medio' | 'alto'
): string {
  if (explicitTone && explicitTone.trim().length > 0) {
    return explicitTone.trim();
  }

  const m = mood.toLowerCase();
  if (dangerLevel === 'alto' || m === 'preocupado') return 'urgente';
  if (m === 'molesto' || affinityBand === 'desconfiado') return 'serio';
  if (m === 'entusiasmado' || m === 'inspirado') return 'alegre';
  if (m === 'cauteloso') return 'serio';

  return baseTone;
}

function normalizeRequest(
  raw: DialogueRequest,
  defaultMaxTurns: number
): NormalizedDialogueContext {
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (!message) {
    throw new Error('El campo "message" es obligatorio y no puede estar vacío.');
  }

  const resolvedCharacter = resolveCharacterKnowledge({
    botId: raw.botId,
    botName: raw.botName,
    role: raw.role,
    tone: raw.tone,
    subjectType: raw.subjectType,
    npcRole: raw.npcRole,
    botPersonality: raw.botPersonality,
    botRank: raw.botRank,
    botActivityState: raw.botActivityState,
  });

  const mood =
    typeof raw.mood === 'string' && raw.mood.trim().length > 0
      ? raw.mood.trim().toLowerCase()
      : 'neutral';
  const affinityBand = normalizeAffinity(raw.affinity);
  const { sceneSummary, dangerLevel } = normalizeSceneState(raw.sceneState);

  const effectiveTone = modulateEffectiveTone(
    resolvedCharacter.effectiveTone,
    raw.tone,
    mood,
    affinityBand,
    dangerLevel
  );

  const relevantWorldFacts = findRelevantWorldFacts(message, resolvedCharacter.profile, 2).map(
    (fact) => ({
      id: fact.id,
      topic: fact.topic,
      summary: fact.firstPersonFact,
    })
  );

  const source =
    typeof raw.source === 'string' && raw.source.trim().length > 0
      ? raw.source.trim()
      : 'direct';

  const maxHistoryTurns = clampMaxTurns(raw.maxHistoryTurns ?? defaultMaxTurns);
  const explicitHistory = sanitizeHistoryTurns(raw.history, maxHistoryTurns);
  const sessionKey = resolveSessionKey({
    sessionId: raw.sessionId,
    botId:
      raw.botId ?? (resolvedCharacter.isCatalogCharacter ? resolvedCharacter.profile.id : undefined),
  });

  return {
    message,
    botName: resolvedCharacter.effectiveName,
    role: resolvedCharacter.effectiveRole,
    tone: effectiveTone,
    mood,
    affinityBand,
    sceneSummary,
    dangerLevel,
    rawSceneState: raw.sceneState,
    characterId: resolvedCharacter.profile.id,
    subjectType: resolvedCharacter.subjectType,
    isCatalogCharacter: resolvedCharacter.isCatalogCharacter,
    isCrewMember: resolvedCharacter.profile.isCrewMember,
    botRank: raw.botRank?.trim() || undefined,
    botActivityState: raw.botActivityState?.trim() || undefined,
    characterSpeechStyle: resolvedCharacter.profile.speechStyle,
    characterCatchphrases: resolvedCharacter.profile.catchphrases,
    characterQuirks: resolvedCharacter.profile.quirks,
    characterReactionAngles: resolvedCharacter.profile.reactionAngles,
    characterWorldLink: resolvedCharacter.profile.worldLink,
    characterSampleReplies: resolvedCharacter.profile.sampleReplies,
    worldSummary: `${WORLD_PILLARS.compactSummary} ${WORLD_PILLARS.protagonistArc}`,
    relevantWorldFacts,
    toolObservations: [],
    history: explicitHistory,
    hasExplicitHistory: Array.isArray(raw.history) && raw.history.length > 0,
    sessionKey,
    maxHistoryTurns,
    source,
    forceFallback: Boolean(raw.forceFallback),
    toolsConfig: raw.tools,
  };
}

function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Tiempo de espera agotado (${timeoutMs} ms)`));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

export function createDialogueEngine(options: DialogueEngineOptions = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const defaultMaxTurns = clampMaxTurns(options.maxHistoryTurns ?? DEFAULT_MAX_MEMORY_TURNS);
  const memoryStore = options.memoryStore ?? createInMemoryStore(defaultMaxTurns);
  const fallbackAdaptiveRam = new Map<string, AdaptiveLearningProfile>();
  const enableDefaultTools = options.enableDefaultTools !== false;
  const toolRegistry =
    options.toolRegistry ??
    (enableDefaultTools ? createToolRegistry({ includeDefaultTools: true }) : undefined);

  async function loadAdaptiveForSession(
    sessionKey?: string
  ): Promise<AdaptiveLearningProfile | undefined> {
    if (!sessionKey) return undefined;
    if (memoryStore.getAdaptiveProfile) {
      const fromStore = await memoryStore.getAdaptiveProfile(sessionKey);
      if (fromStore) return fromStore;
    }
    return fallbackAdaptiveRam.get(sessionKey);
  }

  async function persistAdaptiveForSession(
    sessionKey: string | undefined,
    profile: AdaptiveLearningProfile
  ): Promise<void> {
    if (!sessionKey) return;
    fallbackAdaptiveRam.set(sessionKey, profile);
    if (memoryStore.saveAdaptiveProfile) {
      await memoryStore.saveAdaptiveProfile(sessionKey, profile);
    }
  }

  async function replyTo(rawRequest: DialogueRequest): Promise<DialogueResponse> {
    const startedAt = Date.now();
    const context = normalizeRequest(rawRequest, defaultMaxTurns);
    const intentDetected = detectIntent(context.message);

    let rememberedTurnsCount = 0;
    if (!context.hasExplicitHistory && context.sessionKey) {
      const storedTurns = await memoryStore.getHistory(context.sessionKey);
      const bounded = storedTurns.slice(-context.maxHistoryTurns);
      context.history = bounded;
      rememberedTurnsCount = bounded.length;
    }

    // Piso 9: Carga perfil adaptativo acumulado de la sesión y modula afinidad implícita.
    const existingAdaptive = await loadAdaptiveForSession(context.sessionKey);
    const hasExplicitAffinity =
      rawRequest.affinity !== undefined &&
      rawRequest.affinity !== null &&
      (typeof rawRequest.affinity !== 'string' || rawRequest.affinity.trim().length > 0);

    if (existingAdaptive) {
      if (!hasExplicitAffinity) {
        context.affinityBand = existingAdaptive.affinityBand;
      }
      if (existingAdaptive.interactionCount > 0) {
        context.adaptiveProfile = summarizeAdaptiveProfile(existingAdaptive);
      }
    }

    // Piso 7: Ejecución controlada y aislada de herramientas seguras del mundo.
    let toolMetrics: ToolExecutionMetrics = {
      invokedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      totalToolLatencyMs: 0,
    };

    if (toolRegistry && context.toolsConfig?.enabled !== false) {
      const toolRun = await runAutoSelectedTools(toolRegistry, context);
      context.toolObservations = toolRun.records;
      toolMetrics = toolRun.metrics;
    }

    // Piso 8: Razonamiento encadenado acotado (analisis -> evidencia -> postura) con timeout corto.
    const reasoningChain = await runReasoningChain(context, {
      timeoutMs: options.reasoningTimeoutMs,
    });
    context.reasoningChain = reasoningChain;

    // Piso 5: Aplicamos presupuesto de contexto y compactamos turnos antiguos antes de responder.
    const budgetedContext = buildBudgetedContext(context, options.contextBudget);
    context.budgetedContext = budgetedContext;

    let finalReply = '';
    let finalTone = context.tone;
    let status: 'ok' | 'fallback' = 'fallback';
    let provider: 'gemini' | 'local-fallback' = 'local-fallback';
    let fallbackUsed = true;
    let fallbackReason: string | undefined;
    let effectiveIntent: string = intentDetected;
    let guardStatus: GuardStatus = 'passed';
    let guardReasons: string[] | undefined;

    if (context.forceFallback || !options.externalModel) {
      const local = buildGuaranteedLocalReply(context);
      finalReply = local.reply;
      finalTone = local.tone;
      effectiveIntent = local.intentDetected;
      guardStatus = local.guardStatus;
      guardReasons = local.guardReasons;
      fallbackReason = context.forceFallback
        ? 'Respaldo local solicitado manualmente'
        : 'Sin modelo externo conectado';
    } else {
      try {
        const modelResult = await runWithTimeout(options.externalModel(context), timeoutMs);
        const rawModelReply = modelResult.reply?.trim() ?? '';

        if (!rawModelReply) {
          throw new Error('El modelo externo devolvió una respuesta vacía');
        }

        // Piso 5: Validación estricta anti-alucinaciones y primera persona.
        const guardResult = validateDialogueReply(rawModelReply, context);

        if (guardResult.status === 'fallback-triggered') {
          const safeLocal = buildGuaranteedLocalReply(context);
          finalReply = safeLocal.reply;
          finalTone = safeLocal.tone;
          effectiveIntent = safeLocal.intentDetected;
          status = 'fallback';
          provider = 'local-fallback';
          fallbackUsed = true;
          guardStatus = 'fallback-triggered';
          guardReasons = guardResult.reasons;
          fallbackReason = `Guardia Piso 5: ${guardResult.reasons.join('; ')}`;
        } else {
          finalReply = guardResult.reply;
          finalTone = modelResult.tone?.trim() || context.tone;
          status = 'ok';
          provider = 'gemini';
          fallbackUsed = false;
          guardStatus = guardResult.status;
          guardReasons = guardResult.reasons.length > 0 ? guardResult.reasons : undefined;
        }
      } catch (error) {
        const local = buildGuaranteedLocalReply(context);
        finalReply = local.reply;
        finalTone = local.tone;
        effectiveIntent = local.intentDetected;
        guardStatus = local.guardStatus;
        fallbackReason =
          error instanceof Error ? error.message : 'Fallo desconocido del modelo externo';
      }
    }

    let savedTurnsCount: number | undefined;
    if (context.sessionKey) {
      const updated = await memoryStore.appendTurns(
        context.sessionKey,
        [
          { speaker: 'user', text: context.message },
          { speaker: 'bot', text: finalReply },
        ],
        context.maxHistoryTurns
      );
      savedTurnsCount = updated.length;
    }

    // Piso 9: Actualiza aprendizaje adaptativo tras validar la respuesta.
    const worldTopicsUsed = context.relevantWorldFacts.map((fact) => fact.id);
    const updatedAdaptive = updateAdaptiveProfile(
      existingAdaptive ?? createDefaultAdaptiveProfile(context.affinityBand),
      {
        message: context.message,
        intentDetected: effectiveIntent,
        worldTopicsUsed,
        explicitAffinity: rawRequest.affinity,
        usedToolsCount: toolMetrics.succeededCount,
      }
    );
    await persistAdaptiveForSession(context.sessionKey, updatedAdaptive);

    const toolsUsed = context.toolObservations
      .filter((obs) => obs.ok)
      .map((obs) => obs.toolName);

    const adaptiveSummary = summarizeAdaptiveProfile(updatedAdaptive);
    const maturity = buildTurnMaturityTrace({
      guardStatus,
      fallbackUsed,
      contextBudget: budgetedContext.metrics,
      reasoningStepsCount: reasoningChain.steps.length,
      hasAdaptiveLearning: true,
    });
    const aptitude = scoreAgentForScene(
      {
        botId: rawRequest.botId ?? context.characterId,
        botName: context.botName,
        role: rawRequest.role,
        tone: rawRequest.tone,
        mood: context.mood,
        affinity: context.affinityBand,
        subjectType: context.subjectType,
        npcRole: rawRequest.npcRole,
        botPersonality: rawRequest.botPersonality,
        botRank: context.botRank,
        botActivityState: context.botActivityState,
      },
      {
        message: context.message,
        sceneState: rawRequest.sceneState,
      }
    );
    const floor11 = buildSingleTurnFloor11Trace({
      subjectType: context.subjectType,
      aptitudeScore: aptitude.score,
      roleMatched: aptitude.roleTag,
      fallbackUsed,
      guardStatus,
    });

    return {
      reply: finalReply,
      tone: finalTone,
      status,
      metadata: {
        botName: context.botName,
        characterId: context.characterId,
        subjectType: context.subjectType,
        isCatalogCharacter: context.isCatalogCharacter,
        isCrewMember: context.isCrewMember,
        worldTopicsUsed,
        mood: context.mood,
        affinityBand: context.affinityBand,
        sceneSummary: context.sceneSummary,
        dangerLevel: context.dangerLevel,
        contextBudget: budgetedContext.metrics,
        guardStatus,
        ...(guardReasons ? { guardReasons } : {}),
        toolsUsed,
        toolMetrics,
        ...(context.toolObservations.length > 0 ? { toolResults: context.toolObservations } : {}),
        reasoningSteps: reasoningChain.steps,
        recommendedAction: reasoningChain.recommendedAction,
        reasoningLatencyMs: reasoningChain.latencyMs,
        adaptiveLearning: adaptiveSummary,
        maturity,
        floor11,
        source: context.source,
        provider,
        fallbackUsed,
        fallbackReason,
        intentDetected: effectiveIntent,
        historyUsedCount: context.history.length,
        sessionKey: context.sessionKey,
        rememberedTurnsCount,
        savedTurnsCount,
        latencyMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
    };
  }

  async function getSessionHistory(sessionKey: string): Promise<DialogueTurn[]> {
    return memoryStore.getHistory(sessionKey);
  }

  async function clearSessionHistory(sessionKey: string): Promise<boolean> {
    fallbackAdaptiveRam.delete(sessionKey);
    return memoryStore.clearSession(sessionKey);
  }

  async function listActiveSessions(): Promise<SessionSummary[]> {
    if (!memoryStore.listSessions) return [];
    return memoryStore.listSessions();
  }

  async function getSessionAdaptiveSummary(sessionKey: string) {
    const profile = await loadAdaptiveForSession(sessionKey);
    return profile ? summarizeAdaptiveProfile(profile) : undefined;
  }

  function getAvailableTools(): Array<{ name: string; description: string }> {
    if (!toolRegistry) return [];
    return toolRegistry.listTools();
  }

  function getMaturityReport(externalModelConfigured = Boolean(options.externalModel)) {
    return buildSystemMaturityReport({
      memoryEnabled: true,
      toolsCount: toolRegistry ? toolRegistry.listTools().length : 0,
      externalModelConfigured,
      adaptiveEnabled: true,
      reasoningEnabled: true,
      multiAgentEnabled: true,
      autonomousScoutEnabled: true,
    });
  }

  const orchestrator = createMultiAgentOrchestrator({ replyTo });

  function runDynamicSceneCoordination(request: SceneCoordinationRequest) {
    return coordinateScene({ replyTo }, request);
  }

  return {
    replyTo,
    askMany: orchestrator.askManyBots,
    roundtable: orchestrator.runCrewRoundtable,
    coordinateScene: runDynamicSceneCoordination,
    getSessionHistory,
    clearSessionHistory,
    listActiveSessions,
    getSessionAdaptiveSummary,
    getAvailableTools,
    getMaturityReport,
  };
}

export async function talkToBot(
  request: DialogueRequest,
  options: DialogueEngineOptions = {}
): Promise<DialogueResponse> {
  const engine = createDialogueEngine(options);
  return engine.replyTo(request);
}
