import {
  AffinityBand,
  BotMood,
  CrewRoundtableResponse,
  Floor11ScoutTrace,
  RoundtableParticipantInput,
  SceneCandidateInput,
  SceneStateInput,
  ShipBotActivityState,
  ShipBotPersonality,
  SubjectType,
} from '../core/dialogueTypes.ts';
import { CHARACTER_PROFILES, CREW_MEMBER_IDS } from '../core/worldKnowledge.ts';
import {
  buildGameSessionId,
  clearNpcBridgeMemory,
  GameDynamicCoordinationOutput,
  GameNpcDialogueResult,
  requestCrewRoundtable,
  requestDynamicSceneCoordination,
  requestNpcDialogue,
} from './dialogueBridge.ts';

/**
 * CAPA DE CONVERSACIÓN CON NPCs Y BOTS DEL JUEGO (src/game/npcConversations.ts)
 *
 * Mantiene desacoplada la conversación del renderer y componentes UI.
 * Cubre los 8 tripulantes depurados (`CREW_PERSONA_PROFILES`), NPCs de isla,
 * bots de barco y coordinación dinámica de escena (Piso 11).
 */

export const CREW_PERSONA_PROFILES = CHARACTER_PROFILES.filter((profile) =>
  (CREW_MEMBER_IDS as readonly string[]).includes(profile.id)
).map((profile) => ({
  id: profile.id,
  name: profile.name,
  title: profile.title,
  defaultTone: profile.defaultTone,
  speechStyle: profile.speechStyle,
  catchphrases: profile.catchphrases,
}));

export interface NpcConversationInput {
  npcId: string;
  npcName?: string;
  npcRole?: string;
  playerId?: string;
  message: string;
  subjectType?: SubjectType;
  botPersonality?: ShipBotPersonality | string;
  botRank?: string;
  botActivityState?: ShipBotActivityState | string;
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation?: string;
  mood?: BotMood;
  affinity?: AffinityBand | number;
  forceFallback?: boolean;
}

export interface NpcConversationOutput {
  speakerId: string;
  speakerName: string;
  subjectType: SubjectType;
  bubbleText: string;
  tone: string;
  mood: string;
  affinityBand: AffinityBand;
  recommendedAction: string;
  floor11Trace?: Floor11ScoutTrace;
  sessionId: string;
  usedFallback: boolean;
  latencyMs: number;
}

export interface CrewRoundtableGameInput {
  npcIds: Array<string | RoundtableParticipantInput>;
  playerId?: string;
  message: string;
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation?: string;
  forceFallback?: boolean;
  concurrencyLimit?: number;
  taskTimeoutMs?: number;
}

function buildCompactSceneState(params: {
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation?: string;
}): SceneStateInput | undefined {
  if (!params.island && !params.weather && !params.dangerLevel && !params.situation) {
    return undefined;
  }

  return {
    island: params.island,
    weather: params.weather,
    dangerLevel: params.dangerLevel,
    situation: params.situation,
  };
}

export async function talkToGameNpc(
  input: NpcConversationInput
): Promise<NpcConversationOutput> {
  const sessionId = buildGameSessionId(input.npcId, input.playerId);
  const sceneState = buildCompactSceneState(input);

  const result: GameNpcDialogueResult = await requestNpcDialogue({
    npcId: input.npcId,
    playerId: input.playerId,
    sessionId,
    botName: input.npcName,
    role: input.npcRole,
    subjectType: input.subjectType,
    npcRole: input.npcRole,
    botPersonality: input.botPersonality,
    botRank: input.botRank,
    botActivityState: input.botActivityState,
    message: input.message,
    mood: input.mood,
    affinity: input.affinity,
    sceneState,
    forceFallback: input.forceFallback,
  });

  return {
    speakerId: result.raw.metadata.characterId,
    speakerName: result.raw.metadata.botName,
    subjectType: result.subjectType,
    bubbleText: result.reply,
    tone: result.tone,
    mood: result.mood,
    affinityBand: result.affinityBand,
    recommendedAction: result.recommendedAction,
    floor11Trace: result.floor11Trace,
    sessionId,
    usedFallback: result.usedFallback,
    latencyMs: result.latencyMs,
  };
}

/**
 * Atajo limpio para conversar con un NPC de isla (`armero`, `forjador`, `mercader`, `alquimista`, `cartografo`, `chatarrero`, `hacker`, `aldeano`).
 */
export async function talkToIslandNpc(params: {
  npcId: string;
  npcName?: string;
  npcRole: string;
  message: string;
  playerId?: string;
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  mood?: BotMood;
  affinity?: AffinityBand | number;
  forceFallback?: boolean;
}): Promise<NpcConversationOutput> {
  return talkToGameNpc({
    ...params,
    subjectType: 'island-npc',
  });
}

/**
 * Atajo limpio para conversar con un bot o capitán de barco (`temerario`, `calculador`, `mercader`, `territorial`, `ambicioso`).
 */
export async function talkToShipBot(params: {
  botId: string;
  botName?: string;
  botPersonality: ShipBotPersonality | string;
  botRank?: string;
  botActivityState?: ShipBotActivityState | string;
  message: string;
  playerId?: string;
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  mood?: BotMood;
  affinity?: AffinityBand | number;
  forceFallback?: boolean;
}): Promise<NpcConversationOutput> {
  return talkToGameNpc({
    npcId: params.botId,
    npcName: params.botName,
    subjectType: 'ship-bot',
    botPersonality: params.botPersonality,
    botRank: params.botRank,
    botActivityState: params.botActivityState,
    message: params.message,
    playerId: params.playerId,
    island: params.island,
    weather: params.weather,
    dangerLevel: params.dangerLevel,
    mood: params.mood,
    affinity: params.affinity,
    forceFallback: params.forceFallback,
  });
}

/**
 * Permite que varios NPCs de la escena respondan en paralelo a una misma situación
 * sin congelar el bucle del juego.
 */
export async function talkToCrewRoundtable(
  input: CrewRoundtableGameInput
): Promise<CrewRoundtableResponse> {
  const playerKey = input.playerId?.trim().toLowerCase() || 'jugador-1';
  const sceneState = buildCompactSceneState(input);

  return requestCrewRoundtable({
    participants: input.npcIds,
    sessionPrefix: `one-pice:${playerKey}`,
    message: input.message,
    sceneState,
    forceFallback: input.forceFallback,
    concurrencyLimit: input.concurrencyLimit,
    taskTimeoutMs: input.taskTimeoutMs,
  });
}

/**
 * Ejecuta coordinación dinámica de escena (Piso 11) desde el juego.
 */
export async function coordinateSceneWithTeam(params: {
  message: string;
  candidates?: Array<string | SceneCandidateInput>;
  playerId?: string;
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation?: string;
  allowSupport?: boolean;
  maxSupportAgents?: number;
  forceFallback?: boolean;
}): Promise<GameDynamicCoordinationOutput> {
  const sceneState = buildCompactSceneState(params);
  return requestDynamicSceneCoordination({
    message: params.message,
    sceneState,
    candidates: params.candidates,
    playerId: params.playerId,
    allowSupport: params.allowSupport,
    maxSupportAgents: params.maxSupportAgents,
    forceFallback: params.forceFallback,
  });
}

export async function resetGameNpcConversation(
  npcId: string,
  playerId = 'jugador-1'
): Promise<boolean> {
  return clearNpcBridgeMemory(npcId, playerId);
}
