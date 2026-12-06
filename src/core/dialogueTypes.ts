/**
 * CONTRATO DE CHARLA — PISOS 1 AL 11
 *
 * - Piso 1: Contrato base y respaldo determinista.
 * - Piso 2: Memoria de sesión (`sessionId` / `botId`).
 * - Piso 3: Base interna de mundo y tripulación (`worldKnowledge`).
 * - Piso 4: Estado dinámico (`mood`, `affinity`, `sceneState` estructurado).
 * - Piso 5: Presupuesto de contexto (`contextBudget`) y guardia anti-alucinaciones (`guardStatus`).
 * - Piso 6: Orquestación multi-agente concurrente (`askManyBots` y `runCrewRoundtable`).
 * - Piso 7: Herramientas controladas y acciones seguras del mundo (`toolRegistry`).
 * - Piso 8: Razonamiento encadenado y decisión multi-paso (`reasoningChain`).
 * - Piso 9: Aprendizaje adaptativo y retroalimentación continua ligera (`adaptiveLearning`).
 * - Piso 10: Cierre, madurez integral y garantía de respaldo local (`maturity`).
 * - Piso 11: Coordinador dinámico de escena, puntuación de aptitud, coherencia cruzada y cobertura universal (`floor11`).
 */

import type {
  DecisionHistorySnapshot,
  DecisionRecordInput,
  RecordDecisionOutcome,
} from './decisionMemory.ts';

export type BotTone =
  | 'amigable'
  | 'serio'
  | 'alegre'
  | 'misterioso'
  | 'urgente'
  | 'sarcastico'
  | (string & {});

export type BotMood =
  | 'neutral'
  | 'entusiasmado'
  | 'cauteloso'
  | 'molesto'
  | 'preocupado'
  | 'inspirado'
  | (string & {});

export type AffinityBand =
  | 'desconfiado'
  | 'desconocido'
  | 'cordial'
  | 'aliado'
  | 'cercano';

export interface StructuredSceneState {
  island?: string;
  weather?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation?: string;
  timeOfDay?: string;
}

export type SceneStateInput = string | StructuredSceneState;

export interface DialogueTurn {
  speaker: 'user' | 'bot';
  text: string;
}

export interface ToolOptionsInput {
  /** Permite activar o desactivar la invocación automática de herramientas (por defecto: true). */
  enabled?: boolean;
  /** Lista opcional para restringir qué herramientas puede usar este turno. */
  allowedTools?: string[];
  /** Nota táctica explícita opcional que el cliente sugiere registrar en la sesión. */
  note?: string;
}

export interface ToolExecutionRecord {
  toolName: string;
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
  latencyMs: number;
}

export interface ToolExecutionMetrics {
  invokedCount: number;
  succeededCount: number;
  failedCount: number;
  totalToolLatencyMs: number;
}

export type ReasoningStage = 'analisis' | 'evidencia' | 'postura';

export interface ReasoningStepRecord {
  step: number;
  stage: ReasoningStage;
  summary: string;
}

export interface ReasoningChainResult {
  steps: ReasoningStepRecord[];
  recommendedAction: string;
  latencyMs: number;
  fallbackUsed: boolean;
}

export type AdaptiveFocusPreference =
  | 'equilibrado'
  | 'lore'
  | 'tactico'
  | 'navegacion'
  | 'camaraderia';

export interface AdaptiveLearningProfile {
  interactionCount: number;
  affinityScore: number;
  affinityBand: AffinityBand;
  frequentIntents: Record<string, number>;
  favoriteLoreTopics: string[];
  focusPreference: AdaptiveFocusPreference;
  updatedAt: string;
}

export interface AdaptiveLearningSummary {
  interactionCount: number;
  affinityScore: number;
  affinityBand: AffinityBand;
  focusPreference: AdaptiveFocusPreference;
  topIntent: string;
  favoriteTopics: string[];
  summaryNote: string;
}

export type FloorNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;

export type SubjectType = 'crew' | 'island-npc' | 'ship-bot' | 'custom';

export type IslandNpcRole =
  | 'armero'
  | 'forjador'
  | 'mercader'
  | 'alquimista'
  | 'cartografo'
  | 'chatarrero'
  | 'hacker'
  | 'aldeano';

export type ShipBotPersonality =
  | 'temerario'
  | 'calculador'
  | 'mercader'
  | 'territorial'
  | 'ambicioso';

export type ShipBotActivityState = 'mar' | 'tierra' | 'combate' | 'comercio' | 'patrulla';

export interface FloorStatusRecord {
  floor: FloorNumber;
  name: string;
  active: boolean;
  detail: string;
}

export interface SystemMaturityReport {
  contractVersion: '11.0';
  currentFloor: 11;
  ready: boolean;
  resilienceMode: 'full-hybrid' | 'local-guaranteed';
  crewMembersCount: number;
  catalogCharactersCount: number;
  islandNpcRolesCount: number;
  shipBotPersonalitiesCount: number;
  floors: FloorStatusRecord[];
  checkedAt: string;
}

export interface FloorMaturityTrace {
  floor: 11;
  contractVersion: '11.0';
  verifiedFloorsCount: number;
  allFloorsHealthy: boolean;
  resilienceFallbackActive: boolean;
  coherenceChecked: boolean;
}

export interface Floor11ScoutTrace {
  floor: 11;
  contractVersion: '11.0';
  subjectType: SubjectType;
  aptitudeScore: number;
  roleMatched: string;
  supportUsed: boolean;
  supportAgentIds: string[];
  crossCoherencePassed: boolean;
  coherenceAdjustments: number;
  resilienceFallbackActive: boolean;
}

export interface AgentAptitudeScore {
  botId: string;
  botName: string;
  subjectType: SubjectType;
  roleTag: string;
  score: number;
  reasons: string[];
}

export interface CrossCoherenceReport {
  passed: boolean;
  contradictionsFound: number;
  adjustmentsApplied: number;
  notes: string[];
}

export interface SceneCandidateInput {
  botId: string;
  botName?: string;
  role?: string;
  sessionId?: string;
  tone?: BotTone;
  mood?: BotMood;
  affinity?: AffinityBand | number;
  subjectType?: SubjectType;
  npcRole?: string;
  botPersonality?: ShipBotPersonality | string;
  botRank?: string;
  botActivityState?: ShipBotActivityState | string;
}

export interface SceneCoordinationRequest {
  message: string;
  sceneState?: SceneStateInput;
  candidates?: Array<string | SceneCandidateInput>;
  sessionPrefix?: string;
  source?: string;
  forceFallback?: boolean;
  allowSupport?: boolean;
  maxSupportAgents?: number;
  taskTimeoutMs?: number;
  tools?: ToolOptionsInput;
}

export type VerifiableCycleStageName =
  | 'Comprender'
  | 'Planificar'
  | 'Ejecutar'
  | 'Verificar'
  | 'Entregar';

export interface VerifiableCycleStageRecord {
  stage: VerifiableCycleStageName;
  order: 1 | 2 | 3 | 4 | 5;
  status: 'completed' | 'warning' | 'failed';
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  summary: string;
  details: string[];
}

export interface VerificationCheckItem {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

export interface SceneVerificationReport {
  cycleCompleted: boolean;
  overallPassed: boolean;
  preValidations: VerificationCheckItem[];
  postChecks: VerificationCheckItem[];
  incompatibilitiesDetected: number;
  incompatibilitiesResolved: number;
  incompatibilityNotes: string[];
  deliverySummary: string;
  verifiedAt: string;
}

export interface SceneCoordinationResult {
  topicMessage: string;
  leadAgent: {
    botId: string;
    botName: string;
    subjectType: SubjectType;
    aptitude: AgentAptitudeScore;
    response: DialogueResponse;
  };
  supportAgents: Array<{
    botId: string;
    botName: string;
    subjectType: SubjectType;
    aptitude: AgentAptitudeScore;
    response: DialogueResponse;
  }>;
  recommendedAction: string;
  rankedCandidates: AgentAptitudeScore[];
  coherence: CrossCoherenceReport;
  floor11Trace: Floor11ScoutTrace;
  cycleStages?: VerifiableCycleStageRecord[];
  verificationReport?: SceneVerificationReport;
  totalLatencyMs: number;
  usedFallback: boolean;
}

export interface DialogueRequest {
  /** Mensaje actual del jugador o usuario. */
  message: string;
  /** Nombre visible del bot (opcional si se envía un `botId` del catálogo interno). */
  botName?: string;
  /** Rol o personalidad corta (opcional si `botId`/`botName` está en el catálogo interno). */
  role?: string;
  /** Tono deseado para la respuesta (si se omite, usa el tono del catálogo modulado por estado). */
  tone?: BotTone;
  /** Estado de ánimo puntual del personaje (Piso 4). */
  mood?: BotMood;
  /** Relación o afinidad con el jugador: texto o valor numérico 0..100 (Piso 4). */
  affinity?: AffinityBand | number;
  /** Contexto puntual de la escena: texto simple o estructura `{ island, weather, dangerLevel, situation }`. */
  sceneState?: SceneStateInput;
  /** Historial explícito opcional. */
  history?: DialogueTurn[];
  /** Identificador de la conversación o jugador+bot (ej. "one-pice:jugador-1:vega"). */
  sessionId?: string;
  /** Identificador estable del bot en el juego (ej. "vega", "robina", "nerea", "armero", "bot-calculador"). */
  botId?: string;
  /** Límite opcional de turnos recientes a recordar (entre 1 y 8). */
  maxHistoryTurns?: number;
  /** Identificador opcional del cliente que llama (ej. "one-pice"). */
  source?: string;
  /** Si es true, omite el modelo externo y responde con el respaldo local. */
  forceFallback?: boolean;
  /** Configuración opcional de herramientas seguras del mundo (Piso 7). */
  tools?: ToolOptionsInput;
  /** Tipo de sujeto del juego: tripulante, NPC de isla, bot de barco o personaje libre (Piso 11). */
  subjectType?: SubjectType;
  /** Rol de NPC de isla (`armero`, `forjador`, `mercader`, `alquimista`, `cartografo`, `chatarrero`, `hacker`). */
  npcRole?: string;
  /** Personalidad de bot/capitán (`temerario`, `calculador`, `mercader`, `territorial`, `ambicioso`). */
  botPersonality?: ShipBotPersonality | string;
  /** Rango o jerarquía opcional del bot de barco (ej. "Capitán veterano", "Comandante"). */
  botRank?: string;
  /** Estado operativo del bot en el mundo (`mar`, `tierra`, `combate`, `comercio`, `patrulla`). */
  botActivityState?: ShipBotActivityState | string;
}

export type DialogueStatus = 'ok' | 'fallback';

export type DialogueProvider = 'gemini' | 'local-fallback';

export type GuardStatus = 'passed' | 'sanitized' | 'fallback-triggered';

export interface ContextBudgetMetrics {
  estimatedTokens: number;
  contextChars: number;
  compactedTurnsCount: number;
  recentTurnsKept: number;
}

export interface BudgetedContext {
  roleText: string;
  worldLinkText: string;
  worldSummaryText: string;
  factsText: string[];
  toolNotesText: string[];
  recommendedActionText?: string;
  adaptiveSummaryText?: string;
  sceneText?: string;
  compactedHistorySummary?: string;
  recentHistory: DialogueTurn[];
  metrics: ContextBudgetMetrics;
}

export interface DialogueMetadata {
  botName: string;
  characterId: string;
  subjectType: SubjectType;
  isCatalogCharacter: boolean;
  isCrewMember: boolean;
  worldTopicsUsed: string[];
  mood: string;
  affinityBand: AffinityBand;
  sceneSummary?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  contextBudget: ContextBudgetMetrics;
  guardStatus: GuardStatus;
  guardReasons?: string[];
  toolsUsed: string[];
  toolMetrics: ToolExecutionMetrics;
  toolResults?: ToolExecutionRecord[];
  reasoningSteps: ReasoningStepRecord[];
  recommendedAction: string;
  reasoningLatencyMs: number;
  adaptiveLearning?: AdaptiveLearningSummary;
  maturity: FloorMaturityTrace;
  floor11?: Floor11ScoutTrace;
  source: string;
  provider: DialogueProvider;
  fallbackUsed: boolean;
  fallbackReason?: string;
  intentDetected: string;
  historyUsedCount: number;
  sessionKey?: string;
  rememberedTurnsCount?: number;
  savedTurnsCount?: number;
  latencyMs: number;
  timestamp: string;
}

export interface DialogueResponse {
  /** Texto final que dirá el bot en primera persona. */
  reply: string;
  /** Tono efectivo modulado por personaje, ánimo y escena. */
  tone: string;
  /** "ok" si respondió el modelo externo; "fallback" si actuó el respaldo local. */
  status: DialogueStatus;
  /** Metadatos de trazabilidad para depuración, presupuesto, herramientas, razonamiento y aprendizaje. */
  metadata: DialogueMetadata;
}

export interface CharacterReactionAngles {
  saludo: string;
  lore: string;
  rumbo: string;
  combate: string;
  comercio: string;
  mision: string;
  ayuda: string;
  despedida: string;
  general: string;
}

export interface NormalizedDialogueContext {
  message: string;
  botName: string;
  role: string;
  tone: string;
  mood: string;
  affinityBand: AffinityBand;
  sceneSummary?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  rawSceneState?: SceneStateInput;
  characterId: string;
  subjectType: SubjectType;
  isCatalogCharacter: boolean;
  isCrewMember: boolean;
  botRank?: string;
  botActivityState?: string;
  characterSpeechStyle: string;
  characterCatchphrases: string[];
  characterQuirks: string;
  characterReactionAngles: CharacterReactionAngles;
  characterWorldLink: string;
  characterSampleReplies: string[];
  worldSummary: string;
  relevantWorldFacts: Array<{ id: string; topic: string; summary: string }>;
  toolObservations: ToolExecutionRecord[];
  reasoningChain?: ReasoningChainResult;
  adaptiveProfile?: AdaptiveLearningSummary;
  history: DialogueTurn[];
  budgetedContext?: BudgetedContext;
  hasExplicitHistory: boolean;
  sessionKey?: string;
  maxHistoryTurns: number;
  source: string;
  forceFallback: boolean;
  toolsConfig?: ToolOptionsInput;
}

export interface SessionSummary {
  sessionKey: string;
  turnsCount: number;
  updatedAt: string;
}

export interface ChatMemoryStore {
  getHistory(sessionKey: string): Promise<DialogueTurn[]> | DialogueTurn[];
  appendTurns(
    sessionKey: string,
    turns: DialogueTurn[],
    maxTurns?: number
  ): Promise<DialogueTurn[]> | DialogueTurn[];
  clearSession(sessionKey: string): Promise<boolean> | boolean;
  listSessions?(): Promise<SessionSummary[]> | SessionSummary[];
  getAdaptiveProfile?(
    sessionKey: string
  ): Promise<AdaptiveLearningProfile | undefined> | AdaptiveLearningProfile | undefined;
  saveAdaptiveProfile?(
    sessionKey: string,
    profile: AdaptiveLearningProfile
  ): Promise<void> | void;
  recordDecision?(
    sessionKey: string,
    input: DecisionRecordInput
  ): Promise<RecordDecisionOutcome | undefined> | RecordDecisionOutcome | undefined;
  getDecisionHistory?(
    sessionKey: string
  ): Promise<DecisionHistorySnapshot | undefined> | DecisionHistorySnapshot | undefined;
}

export type ExternalModelAdapter = (
  context: NormalizedDialogueContext
) => Promise<{
  reply: string;
  tone?: string;
}>;

// === TIPOS DEL PISO 6 (MULTI-AGENTE Y TAREAS CONCURRENTES) ===

export interface BatchDialogueOptions {
  /** Límite de tareas simultáneas para cuidar CPU en móviles y equipos modestos (1 a 5). */
  concurrencyLimit?: number;
  /** Tiempo máximo por tarea individual en ms antes de activar respaldo local. */
  taskTimeoutMs?: number;
}

export interface BatchDialogueResultItem {
  index: number;
  ok: boolean;
  botId: string;
  response: DialogueResponse;
}

export interface BatchDialogueSummary {
  totalTasks: number;
  succeededCount: number;
  fallbackCount: number;
  totalLatencyMs: number;
  results: BatchDialogueResultItem[];
}

export interface RoundtableParticipantInput {
  botId: string;
  botName?: string;
  role?: string;
  sessionId?: string;
  tone?: BotTone;
  mood?: BotMood;
  affinity?: AffinityBand | number;
  subjectType?: SubjectType;
  npcRole?: string;
  botPersonality?: ShipBotPersonality | string;
  botRank?: string;
  botActivityState?: ShipBotActivityState | string;
}

export interface CrewRoundtableRequest {
  participants: Array<string | RoundtableParticipantInput>;
  message: string;
  sceneState?: SceneStateInput;
  sessionPrefix?: string;
  source?: string;
  forceFallback?: boolean;
  tools?: ToolOptionsInput;
  concurrencyLimit?: number;
  taskTimeoutMs?: number;
}

export interface CrewRoundtableResponse {
  topicMessage: string;
  leadSpeakerId: string;
  leadSpeakerName: string;
  leadReply: string;
  briefSummary: string;
  totalLatencyMs: number;
  responses: BatchDialogueResultItem[];
}
