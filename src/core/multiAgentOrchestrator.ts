import { buildBudgetedContext } from './contextManager.ts';
import type {
  BatchDialogueOptions,
  BatchDialogueResultItem,
  BatchDialogueSummary,
  CrewRoundtableRequest,
  CrewRoundtableResponse,
  DialogueRequest,
  DialogueResponse,
  NormalizedDialogueContext,
  RoundtableParticipantInput,
} from './dialogueTypes.ts';
import { buildInstantReasoningFallback } from './reasoningChain.ts';
import {
  buildGuaranteedLocalReply,
  buildSingleTurnFloor11Trace,
  buildTurnMaturityTrace,
} from './systemMaturity.ts';
import {
  findRelevantWorldFacts,
  resolveCharacterKnowledge,
  WORLD_PILLARS,
} from './worldKnowledge.ts';

/**
 * ORQUESTADOR MULTI-AGENTE — PISOS 6 AL 11
 *
 * Permite ejecutar múltiples charlas de personajes en paralelo con concurrencia
 * controlada y timeout por tarea usando `Promise.allSettled`.
 * Si una tarea falla o excede el tiempo, cae a respaldo local determinista
 * validado con razonamiento acotado y trazabilidad de Piso 11 sin afectar al resto.
 */

export interface DialogueRunner {
  replyTo(request: DialogueRequest): Promise<DialogueResponse>;
}

const DEFAULT_CONCURRENCY_LIMIT = 3;
const MAX_CONCURRENCY_LIMIT = 5;
const MAX_BATCH_SIZE = 8;
const DEFAULT_TASK_TIMEOUT_MS = 4500;

function clampConcurrency(value?: number): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return DEFAULT_CONCURRENCY_LIMIT;
  }
  return Math.max(1, Math.min(MAX_CONCURRENCY_LIMIT, Math.floor(value)));
}

function buildEmergencyFallbackResponse(
  request: DialogueRequest,
  reason: string,
  startedAt: number
): DialogueResponse {
  const resolved = resolveCharacterKnowledge({
    botId: request.botId,
    botName: request.botName,
    role: request.role,
    tone: request.tone,
    subjectType: request.subjectType,
    npcRole: request.npcRole,
    botPersonality: request.botPersonality,
    botRank: request.botRank,
    botActivityState: request.botActivityState,
  });

  const message =
    typeof request.message === 'string' && request.message.trim().length > 0
      ? request.message.trim()
      : 'Atento a la situación.';

  const facts = findRelevantWorldFacts(message, resolved.profile, 2).map((f) => ({
    id: f.id,
    topic: f.topic,
    summary: f.firstPersonFact,
  }));

  const normalizedContext: NormalizedDialogueContext = {
    message,
    botName: resolved.effectiveName,
    role: resolved.effectiveRole,
    tone: resolved.effectiveTone,
    mood: typeof request.mood === 'string' && request.mood.trim() ? request.mood.trim() : 'neutral',
    affinityBand: 'cordial',
    rawSceneState: request.sceneState,
    characterId: resolved.profile.id,
    subjectType: resolved.subjectType,
    isCatalogCharacter: resolved.isCatalogCharacter,
    isCrewMember: resolved.profile.isCrewMember,
    botRank: request.botRank?.trim() || undefined,
    botActivityState: request.botActivityState?.trim() || undefined,
    characterSpeechStyle: resolved.profile.speechStyle,
    characterCatchphrases: resolved.profile.catchphrases,
    characterQuirks: resolved.profile.quirks,
    characterReactionAngles: resolved.profile.reactionAngles,
    characterWorldLink: resolved.profile.worldLink,
    characterSampleReplies: resolved.profile.sampleReplies,
    worldSummary: `${WORLD_PILLARS.compactSummary} ${WORLD_PILLARS.protagonistArc}`,
    relevantWorldFacts: facts,
    toolObservations: [],
    history: Array.isArray(request.history) ? request.history.slice(-4) : [],
    hasExplicitHistory: Array.isArray(request.history) && request.history.length > 0,
    sessionKey: request.sessionId || (request.botId ? `bot:${request.botId}` : undefined),
    maxHistoryTurns: 8,
    source: request.source?.trim() || 'multi-agent',
    forceFallback: true,
    toolsConfig: request.tools,
  };

  const reasoningChain = buildInstantReasoningFallback(normalizedContext, startedAt, true);
  normalizedContext.reasoningChain = reasoningChain;

  const budget = buildBudgetedContext(normalizedContext);
  const local = buildGuaranteedLocalReply(normalizedContext);
  const maturity = buildTurnMaturityTrace({
    guardStatus: local.guardStatus,
    fallbackUsed: true,
    contextBudget: budget.metrics,
    reasoningStepsCount: reasoningChain.steps.length,
    hasAdaptiveLearning: false,
  });
  const floor11 = buildSingleTurnFloor11Trace({
    subjectType: resolved.subjectType,
    aptitudeScore: 50,
    roleMatched: resolved.profile.title,
    fallbackUsed: true,
    guardStatus: local.guardStatus,
  });

  return {
    reply: local.reply,
    tone: local.tone,
    status: 'fallback',
    metadata: {
      botName: normalizedContext.botName,
      characterId: normalizedContext.characterId,
      subjectType: resolved.subjectType,
      isCatalogCharacter: normalizedContext.isCatalogCharacter,
      isCrewMember: normalizedContext.isCrewMember,
      worldTopicsUsed: facts.map((f) => f.id),
      mood: normalizedContext.mood,
      affinityBand: normalizedContext.affinityBand,
      contextBudget: budget.metrics,
      guardStatus: local.guardStatus,
      toolsUsed: [],
      toolMetrics: {
        invokedCount: 0,
        succeededCount: 0,
        failedCount: 0,
        totalToolLatencyMs: 0,
      },
      reasoningSteps: reasoningChain.steps,
      recommendedAction: reasoningChain.recommendedAction,
      reasoningLatencyMs: reasoningChain.latencyMs,
      maturity,
      floor11,
      source: normalizedContext.source,
      provider: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      intentDetected: local.intentDetected,
      historyUsedCount: normalizedContext.history.length,
      sessionKey: normalizedContext.sessionKey,
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    },
  };
}

function runWithTaskTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout de tarea multi-agente (${timeoutMs} ms)`));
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

/**
 * Ejecuta múltiples peticiones de diálogo con concurrencia acotada y aislamiento de fallos.
 */
export async function askManyBots(
  runner: DialogueRunner,
  requests: DialogueRequest[],
  options: BatchDialogueOptions = {}
): Promise<BatchDialogueSummary> {
  const startedAt = Date.now();
  const safeRequests = Array.isArray(requests) ? requests.slice(0, MAX_BATCH_SIZE) : [];

  if (safeRequests.length === 0) {
    return {
      totalTasks: 0,
      succeededCount: 0,
      fallbackCount: 0,
      totalLatencyMs: 0,
      results: [],
    };
  }

  const concurrencyLimit = clampConcurrency(options.concurrencyLimit);
  const taskTimeoutMs = Math.max(150, options.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS);
  const orderedResults: BatchDialogueResultItem[] = new Array(safeRequests.length);
  let cursor = 0;

  async function worker() {
    while (cursor < safeRequests.length) {
      const currentIndex = cursor;
      cursor += 1;
      const request = safeRequests[currentIndex];
      const taskStart = Date.now();
      const targetBotId =
        request?.botId?.trim() || request?.botName?.trim() || `agente-${currentIndex + 1}`;

      try {
        const response = await runWithTaskTimeout(runner.replyTo(request), taskTimeoutMs);
        orderedResults[currentIndex] = {
          index: currentIndex,
          ok: response.status === 'ok',
          botId: response.metadata.characterId || targetBotId,
          response,
        };
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : 'Fallo inesperado en tarea concurrente';
        const safeResponse = buildEmergencyFallbackResponse(request, reason, taskStart);
        orderedResults[currentIndex] = {
          index: currentIndex,
          ok: false,
          botId: safeResponse.metadata.characterId || targetBotId,
          response: safeResponse,
        };
      }
    }
  }

  const workerCount = Math.min(concurrencyLimit, safeRequests.length);
  await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));

  const succeededCount = orderedResults.filter((item) => item.response.status === 'ok').length;
  const fallbackCount = orderedResults.length - succeededCount;

  return {
    totalTasks: orderedResults.length,
    succeededCount,
    fallbackCount,
    totalLatencyMs: Date.now() - startedAt,
    results: orderedResults,
  };
}

function normalizeParticipant(
  participant: string | RoundtableParticipantInput
): RoundtableParticipantInput {
  if (typeof participant === 'string') {
    return { botId: participant.trim() };
  }
  return participant;
}

/**
 * Coordina una mesa redonda donde varios personajes del mundo responden
 * a una misma escena o pregunta conservando memoria, herramientas, razonamiento y voz propia.
 */
export async function runCrewRoundtable(
  runner: DialogueRunner,
  params: CrewRoundtableRequest
): Promise<CrewRoundtableResponse> {
  const startedAt = Date.now();
  const rawParticipants = Array.isArray(params.participants)
    ? params.participants.slice(0, MAX_BATCH_SIZE)
    : [];

  const sessionPrefix = params.sessionPrefix?.trim();

  const requests: DialogueRequest[] = rawParticipants.map((item) => {
    const p = normalizeParticipant(item);
    const derivedSessionId =
      p.sessionId?.trim() || (sessionPrefix && p.botId ? `${sessionPrefix}:${p.botId}` : undefined);

    return {
      botId: p.botId,
      botName: p.botName,
      role: p.role,
      sessionId: derivedSessionId,
      tone: p.tone,
      mood: p.mood,
      affinity: p.affinity,
      subjectType: p.subjectType,
      npcRole: p.npcRole,
      botPersonality: p.botPersonality,
      botRank: p.botRank,
      botActivityState: p.botActivityState,
      sceneState: params.sceneState,
      message: params.message,
      source: params.source?.trim() || 'roundtable',
      forceFallback: params.forceFallback,
      tools: params.tools,
    };
  });

  const batch = await askManyBots(runner, requests, {
    concurrencyLimit: params.concurrencyLimit,
    taskTimeoutMs: params.taskTimeoutMs,
  });

  const lead = batch.results[0];
  const briefSummary = batch.results
    .map((item) => {
      const compactReply =
        item.response.reply.length > 90
          ? `${item.response.reply.slice(0, 87).trim()}...`
          : item.response.reply;
      return `${item.response.metadata.botName}: ${compactReply}`;
    })
    .join(' | ');

  return {
    topicMessage: params.message,
    leadSpeakerId: lead?.botId ?? 'none',
    leadSpeakerName: lead?.response.metadata.botName ?? 'Sin participantes',
    leadReply: lead?.response.reply ?? '',
    briefSummary,
    totalLatencyMs: Date.now() - startedAt,
    responses: batch.results,
  };
}

/**
 * Crea un orquestador ligado a una instancia de motor de diálogo.
 */
export function createMultiAgentOrchestrator(runner: DialogueRunner) {
  return {
    askManyBots(requests: DialogueRequest[], options?: BatchDialogueOptions) {
      return askManyBots(runner, requests, options);
    },
    runCrewRoundtable(params: CrewRoundtableRequest) {
      return runCrewRoundtable(runner, params);
    },
  };
}
