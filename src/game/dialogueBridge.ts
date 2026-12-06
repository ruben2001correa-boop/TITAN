import { createOnePiceDialogueClient } from '../client/onePiceConnector.ts';
import {
  AffinityBand,
  BatchDialogueOptions,
  BatchDialogueSummary,
  BotMood,
  BotTone,
  CrewRoundtableRequest,
  CrewRoundtableResponse,
  CrossCoherenceReport,
  DialogueRequest,
  DialogueResponse,
  Floor11ScoutTrace,
  SceneCandidateInput,
  SceneCoordinationRequest,
  SceneCoordinationResult,
  SceneStateInput,
  ShipBotActivityState,
  ShipBotPersonality,
  SubjectType,
} from '../core/dialogueTypes.ts';

/**
 * PUENTE LIGERO DE DIÁLOGO PARA EL JUEGO (PISOS 1 AL 11)
 *
 * Soporta:
 * - Sujeto individual universal: tripulantes, NPCs de isla, bots de barco o personajes libres (`requestNpcDialogue`).
 * - Múltiples NPCs en paralelo (`requestManyNpcDialogues` / `requestCrewRoundtable`).
 * - Coordinación dinámica de escena del Piso 11 (`requestDynamicSceneCoordination`) con agente principal, apoyos y respaldo local inmediato.
 */

export interface GameBridgeConfig {
  baseUrl?: string;
  timeoutMs?: number;
}

export interface GameNpcDialogueInput {
  npcId: string;
  playerId?: string;
  sessionId?: string;
  message: string;
  botName?: string;
  role?: string;
  tone?: BotTone;
  mood?: BotMood;
  affinity?: AffinityBand | number;
  subjectType?: SubjectType;
  npcRole?: string;
  botPersonality?: ShipBotPersonality | string;
  botRank?: string;
  botActivityState?: ShipBotActivityState | string;
  sceneState?: SceneStateInput;
  forceFallback?: boolean;
}

export interface GameNpcDialogueResult {
  npcId: string;
  subjectType: SubjectType;
  reply: string;
  tone: string;
  mood: string;
  affinityBand: AffinityBand;
  recommendedAction: string;
  floor11Trace?: Floor11ScoutTrace;
  usedFallback: boolean;
  latencyMs: number;
  raw: DialogueResponse;
}

export interface GameDynamicCoordinationOutput {
  leadAgentId: string;
  leadAgentName: string;
  leadSubjectType: SubjectType;
  leadReply: string;
  supportAgents: Array<{
    botId: string;
    botName: string;
    subjectType: SubjectType;
    reply: string;
    score: number;
  }>;
  recommendedAction: string;
  coherence: CrossCoherenceReport;
  floor11Trace: Floor11ScoutTrace;
  totalLatencyMs: number;
  usedFallback: boolean;
  raw: SceneCoordinationResult;
}

let activeBridgeConfig: GameBridgeConfig = {
  baseUrl: '',
  timeoutMs: 1800,
};

let sharedClient = createOnePiceDialogueClient({
  baseUrl: activeBridgeConfig.baseUrl,
  timeoutMs: activeBridgeConfig.timeoutMs,
  defaultSource: 'one-pice-game',
});

export function configureGameDialogueBridge(config: GameBridgeConfig): void {
  activeBridgeConfig = {
    baseUrl: config.baseUrl ?? activeBridgeConfig.baseUrl,
    timeoutMs: config.timeoutMs ?? activeBridgeConfig.timeoutMs,
  };

  sharedClient = createOnePiceDialogueClient({
    baseUrl: activeBridgeConfig.baseUrl,
    timeoutMs: activeBridgeConfig.timeoutMs,
    defaultSource: 'one-pice-game',
  });
}

export function buildGameSessionId(npcId: string, playerId = 'jugador-1'): string {
  const cleanPlayer = playerId.trim().toLowerCase() || 'jugador-1';
  const cleanNpc = npcId.trim().toLowerCase() || 'npc';
  return `one-pice:${cleanPlayer}:${cleanNpc}`;
}

export async function requestNpcDialogue(
  input: GameNpcDialogueInput
): Promise<GameNpcDialogueResult> {
  const sessionId = input.sessionId?.trim() || buildGameSessionId(input.npcId, input.playerId);

  const response = await sharedClient.sendMessage({
    botId: input.npcId,
    sessionId,
    message: input.message,
    botName: input.botName,
    role: input.role,
    tone: input.tone,
    mood: input.mood,
    affinity: input.affinity,
    subjectType: input.subjectType,
    npcRole: input.npcRole,
    botPersonality: input.botPersonality,
    botRank: input.botRank,
    botActivityState: input.botActivityState,
    sceneState: input.sceneState,
    source: 'one-pice-game',
    forceFallback: input.forceFallback,
  });

  return {
    npcId: input.npcId,
    subjectType: response.metadata.subjectType,
    reply: response.reply,
    tone: response.tone,
    mood: response.metadata.mood,
    affinityBand: response.metadata.affinityBand,
    recommendedAction: response.metadata.recommendedAction,
    floor11Trace: response.metadata.floor11,
    usedFallback: response.metadata.fallbackUsed,
    latencyMs: response.metadata.latencyMs,
    raw: response,
  };
}

/**
 * Envía varias charlas de NPCs en paralelo respetando límites de concurrencia y timeout.
 */
export async function requestManyNpcDialogues(
  inputs: GameNpcDialogueInput[],
  options?: BatchDialogueOptions
): Promise<BatchDialogueSummary> {
  const requests: DialogueRequest[] = inputs.map((input) => ({
    botId: input.npcId,
    sessionId: input.sessionId?.trim() || buildGameSessionId(input.npcId, input.playerId),
    message: input.message,
    botName: input.botName,
    role: input.role,
    tone: input.tone,
    mood: input.mood,
    affinity: input.affinity,
    subjectType: input.subjectType,
    npcRole: input.npcRole,
    botPersonality: input.botPersonality,
    botRank: input.botRank,
    botActivityState: input.botActivityState,
    sceneState: input.sceneState,
    source: 'one-pice-game',
    forceFallback: input.forceFallback,
  }));

  return sharedClient.sendBatch(requests, options);
}

/**
 * Ejecuta una mesa redonda de varios NPCs respondiendo sobre una misma situación del juego.
 */
export async function requestCrewRoundtable(
  params: CrewRoundtableRequest
): Promise<CrewRoundtableResponse> {
  return sharedClient.runRoundtable({
    ...params,
    source: params.source?.trim() || 'one-pice-game',
  });
}

/**
 * Coordinador dinámico de escena (Piso 11) desde el juego:
 * selecciona al agente principal idóneo, apoyos opcionales si la escena lo requiere,
 * acción recomendada, trazabilidad del Piso 11 y métricas de latencia/respaldo.
 */
export async function requestDynamicSceneCoordination(params: {
  message: string;
  sceneState?: SceneStateInput;
  candidates?: Array<string | SceneCandidateInput>;
  playerId?: string;
  allowSupport?: boolean;
  maxSupportAgents?: number;
  taskTimeoutMs?: number;
  forceFallback?: boolean;
}): Promise<GameDynamicCoordinationOutput> {
  const playerKey = params.playerId?.trim().toLowerCase() || 'jugador-1';
  const request: SceneCoordinationRequest = {
    message: params.message,
    sceneState: params.sceneState,
    candidates: params.candidates,
    sessionPrefix: `one-pice:${playerKey}`,
    source: 'one-pice-game',
    allowSupport: params.allowSupport,
    maxSupportAgents: params.maxSupportAgents,
    taskTimeoutMs: params.taskTimeoutMs,
    forceFallback: params.forceFallback,
  };

  const result = await sharedClient.coordinateScene(request);

  return {
    leadAgentId: result.leadAgent.botId,
    leadAgentName: result.leadAgent.botName,
    leadSubjectType: result.leadAgent.subjectType,
    leadReply: result.leadAgent.response.reply,
    supportAgents: result.supportAgents.map((sup) => ({
      botId: sup.botId,
      botName: sup.botName,
      subjectType: sup.subjectType,
      reply: sup.response.reply,
      score: sup.aptitude.score,
    })),
    recommendedAction: result.recommendedAction,
    coherence: result.coherence,
    floor11Trace: result.floor11Trace,
    totalLatencyMs: result.totalLatencyMs,
    usedFallback: result.usedFallback,
    raw: result,
  };
}

export async function clearNpcBridgeMemory(
  npcId: string,
  playerId = 'jugador-1'
): Promise<boolean> {
  const sessionId = buildGameSessionId(npcId, playerId);
  return sharedClient.clearSessionHistory(sessionId);
}
