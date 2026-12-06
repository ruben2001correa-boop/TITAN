import type {
  DecisionContradictionAlert,
  DecisionCycleStage,
  DecisionEvolutionStatus,
  DecisionHistorySnapshot,
  DecisionRecord,
  DecisionRecordInput,
  RecordDecisionOutcome,
} from '../core/decisionMemory.ts';
import type {
  DialogueRequest,
  DialogueResponse,
  SceneCoordinationRequest,
  SceneCoordinationResult,
  VerifiableCycleStageName,
  VerifiableCycleStageRecord,
  VerificationCheckItem,
} from '../core/dialogueTypes.ts';
import type {
  BoardSnapshot,
  BoardTier,
  CircuitBreakerState,
  ExecutionMode,
  NodeEndpointsTelemetry,
  ProfileName,
  RouteDecision,
  TitanInvocationOptions,
} from '../hybrid-board-module/core/boardTypes.ts';

export type TitanCycleStageName = VerifiableCycleStageName;
export type TitanCycleStageRecord = VerifiableCycleStageRecord;
export type TitanVerificationCheckItem = VerificationCheckItem;
export type TitanDecisionStage = DecisionCycleStage;
export type TitanDecisionEvolutionStatus = DecisionEvolutionStatus;
export type TitanDecisionEntry = DecisionRecord;
export type TitanDecisionInput = DecisionRecordInput;
export type TitanDecisionContradictionAlert = DecisionContradictionAlert;
export type TitanDecisionHistorySnapshot = DecisionHistorySnapshot;
export type TitanRecordDecisionOutcome = RecordDecisionOutcome;

export interface TitanRemediationActionRecord {
  id: string;
  targetTaskId: string;
  department: TitanArea;
  functionId: TitanFunctionId;
  reason: string;
  actionTaken: string;
  succeeded: boolean;
  beforeLatencyMs: number;
  afterLatencyMs: number;
}

export interface TitanDetailedVerificationReport {
  cycleCompleted: boolean;
  overallPassed: boolean;
  preValidations: TitanVerificationCheckItem[];
  postChecks: TitanVerificationCheckItem[];
  incompatibilities: {
    detectedCount: number;
    resolvedCount: number;
    unresolvedCount: number;
    items: TitanIncompatibilityIssue[];
  };
  remediationsCount?: number;
  remediations?: TitanRemediationActionRecord[];
  decisionContradictionsCount: number;
  deliverySummary: string;
  verifiedAt: string;
}

/**
 * CONTRATO DEL NÚCLEO TITÁN
 *
 * TITÁN unifica capacidades modulares bajo una interfaz uniforme (`runTitanFunction`),
 * tratando `one_pice` al mismo nivel que `crear_imagenes`, `crear_musica` y `canvas`.
 */

export type TitanFunctionId = 'one_pice' | 'crear_imagenes' | 'crear_musica' | 'canvas';

export type TitanArea = 'mundo-juego' | 'arte-visual' | 'audio-musica' | 'estudio-canvas' | 'general';

export type TitanStatus = 'ok' | 'fallback' | 'error';

export type TitanMediaOrigin = 'remote-adapter' | 'local-fallback';

export interface TitanExecutionOptions {
  sessionId?: string;
  area?: TitanArea;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  source?: string;
  /** Cuando es true, evita escribir en la memoria de sesión normal (usado por el laboratorio). */
  ephemeral?: boolean;
}

// === 1. FUNCIÓN `one_pice` ===
export interface TitanOnePiceInput extends TitanExecutionOptions {
  mode?: 'dialogue' | 'coordinate';
  dialogue?: DialogueRequest;
  coordination?: SceneCoordinationRequest;
  /** Atajo directo cuando se invoca con texto libre desde el enrutador de TITÁN. */
  prompt?: string;
  botId?: string;
}

export interface TitanOnePiceOutput {
  kind: 'one_pice';
  mode: 'dialogue' | 'coordinate';
  summaryText: string;
  dialogueResult?: DialogueResponse;
  coordinationResult?: SceneCoordinationResult;
}

// === 2. FUNCIÓN `crear_imagenes` ===
export type TitanImageAspectRatio = '1:1' | '16:9' | '9:16' | '4:3' | '3:4' | '3:2';

export interface TitanImageArtDirection {
  styleId: string;
  styleLabel: string;
  subject: string;
  framing: string;
  composition: string;
  lighting: string;
  paletteHex: string[];
  textures: string[];
  isIterativeEdit: boolean;
  continuityNote?: string;
  optimizedPrompt: string;
}

export interface TitanPreviousImageContext {
  prompt: string;
  visualPrompt: string;
  styleId?: string;
  styleDirection: string;
  aspectRatio: TitanImageAspectRatio;
  paletteHex: string[];
  sceneMotif?: string;
  environment?: string;
  subjects?: string[];
}

export interface TitanImageInput extends TitanExecutionOptions {
  prompt: string;
  action?: 'create' | 'edit' | 'storyboard';
  style?: string;
  stylePreset?: string;
  aspectRatio?: TitanImageAspectRatio;
  referenceNotes?: string;
  palette?: string[];
  previousImageContext?: TitanPreviousImageContext;
}

export interface TitanImageComposedLayers {
  environment: string;
  subjects: string[];
  atmosphereEffects: string[];
  colorMood: string;
  axes?: {
    environment: string;
    actionOrientation: string;
    lightingAtmosphere: string;
    dynamicEntities: string[];
  };
}

export interface TitanImageSpec {
  action: 'create' | 'edit' | 'storyboard';
  visualPrompt: string;
  negativeConstraints: string[];
  aspectRatio: TitanImageAspectRatio;
  styleDirection: string;
  composition: string;
  lighting: string;
  palette: string[];
  editSteps?: string[];
  composedLayers?: TitanImageComposedLayers;
  artDirection?: TitanImageArtDirection;
}

export interface TitanGeneratedImageAsset {
  mimeType: 'image/svg+xml' | 'image/png' | 'image/jpeg' | 'image/webp';
  dataUrl: string;
  width: number;
  height: number;
  paletteHex: string[];
  seed: number;
  sceneMotif?: string;
  primitiveCount?: number;
  composedElements?: {
    environment: string;
    subjects: string[];
    atmosphereEffects: string[];
    dynamicEntities?: string[];
  };
  provider: 'local-procedural-svg' | 'remote-adapter' | 'external-adapter';
  origin?: TitanMediaOrigin;
  adapterName?: string;
  adapterLatencyMs?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
}

export interface TitanImageOutput {
  kind: 'crear_imagenes';
  summaryText: string;
  spec: TitanImageSpec;
  generatedImage: TitanGeneratedImageAsset;
  renderReadyPayload: {
    prompt: string;
    aspectRatio: string;
    mode: string;
  };
}

// === 3. FUNCIÓN `crear_musica` ===
export interface TitanMusicInput extends TitanExecutionOptions {
  prompt: string;
  genre?: string;
  mood?: string;
  bpm?: number;
  durationSec?: number;
  instrumentalOnly?: boolean;
}

export interface TitanMusicSection {
  name: string;
  bars: number;
  energy: 'baja' | 'media' | 'alta';
  arrangement: string;
}

export interface TitanMusicSpec {
  title: string;
  genre: string;
  mood: string;
  bpm: number;
  musicalKey: string;
  timeSignature: string;
  durationSec: number;
  instrumentalOnly: boolean;
  instruments: string[];
  sections: TitanMusicSection[];
  audioPrompt: string;
  lyricHook?: string;
  styleBlend?: string[];
  compositionAxes?: {
    rhythm: string;
    harmony: string;
    melody: string;
    timbreTexture: string;
  };
}

export interface TitanMusicNoteEvent {
  timeSec: number;
  durationSec: number;
  frequencyHz: number;
  velocity: number;
  voice: 'lead' | 'bass' | 'pad' | 'percussion';
}

export interface TitanGeneratedAudioAsset {
  mimeType: 'audio/wav' | 'audio/mpeg' | 'audio/ogg' | 'audio/webm';
  dataUrl: string;
  sampleRate: number;
  channels: 1 | 2;
  durationSec: number;
  byteLength: number;
  bpm: number;
  musicalKey: string;
  seed: number;
  styleProfile?: string;
  styleElements?: string[];
  noteSequence: TitanMusicNoteEvent[];
  provider: 'local-pcm-synth' | 'remote-adapter' | 'external-adapter';
  origin?: TitanMediaOrigin;
  adapterName?: string;
  adapterLatencyMs?: number;
  fallbackUsed?: boolean;
  fallbackReason?: string;
}

export interface TitanMusicOutput {
  kind: 'crear_musica';
  summaryText: string;
  spec: TitanMusicSpec;
  generatedAudio: TitanGeneratedAudioAsset;
}

// === 4. FUNCIÓN `canvas` ===
export interface TitanCanvasInput extends TitanExecutionOptions {
  prompt: string;
  mode?: 'code' | 'document' | 'slides';
  action?: 'create' | 'edit';
  title?: string;
  language?: string;
  audience?: string;
  existingArtifact?: TitanCanvasArtifact;
  blockUpdates?: Array<{ index: number; heading?: string; content: string }>;
}

export interface TitanCanvasBlock {
  heading: string;
  kind: 'code' | 'section' | 'slide';
  content: string;
}

export interface TitanCanvasArtifact {
  mode: 'code' | 'document' | 'slides';
  title: string;
  summary: string;
  language?: string;
  blocks: TitanCanvasBlock[];
}

export interface TitanCanvasOutput {
  kind: 'canvas';
  summaryText: string;
  artifact: TitanCanvasArtifact;
}

export interface TitanFunctionInputMap {
  one_pice: TitanOnePiceInput;
  crear_imagenes: TitanImageInput;
  crear_musica: TitanMusicInput;
  canvas: TitanCanvasInput;
}

export interface TitanFunctionOutputMap {
  one_pice: TitanOnePiceOutput;
  crear_imagenes: TitanImageOutput;
  crear_musica: TitanMusicOutput;
  canvas: TitanCanvasOutput;
}

export interface TitanVerificationReport {
  passed: boolean;
  sanitized: boolean;
  issues: string[];
}

export interface TitanTrace {
  requestId: string;
  functionId: TitanFunctionId;
  area: TitanArea;
  provider: 'titan-local' | 'titan-hybrid' | 'one-pice-engine';
  origin?: TitanMediaOrigin;
  fallbackUsed: boolean;
  fallbackReason?: string;
  mediaOrigin?: TitanMediaOrigin;
  mediaAdapterName?: string;
  latencyMs: number;
  verification: TitanVerificationReport;
  sessionId?: string;
  timestamp: string;
}

export interface TitanExecutionResult<K extends TitanFunctionId = TitanFunctionId> {
  functionId: K;
  status: TitanStatus;
  output: TitanFunctionOutputMap[K];
  trace: TitanTrace;
}

export interface TitanFunctionMetadata {
  id: TitanFunctionId;
  displayName: string;
  area: TitanArea;
  description: string;
  keywords: string[];
  supportsOfflineFallback: boolean;
}

export interface TitanRouteRequest {
  prompt: string;
  sessionId?: string;
  preferredFunction?: TitanFunctionId;
  allowMultiFunction?: boolean;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  onePiceHints?: Partial<TitanOnePiceInput>;
  imageHints?: Partial<TitanImageInput>;
  musicHints?: Partial<TitanMusicInput>;
  canvasHints?: Partial<TitanCanvasInput>;
}

export interface TitanRouteStep {
  functionId: TitanFunctionId;
  area: TitanArea;
  reason: string;
  result: TitanExecutionResult;
}

export interface TitanRouteResult {
  requestId: string;
  prompt: string;
  sessionId?: string;
  mode: 'single' | 'combined';
  selectedFunctions: TitanFunctionId[];
  steps: TitanRouteStep[];
  combinedSummary: string;
  verificationPassed: boolean;
  usedFallback: boolean;
  cycleStages?: TitanCycleStageRecord[];
  verificationReport?: TitanDetailedVerificationReport;
  remediationsCount?: number;
  totalLatencyMs: number;
}

export interface TitanWorkspaceEntry {
  id: string;
  functionId: TitanFunctionId;
  area: TitanArea;
  summary: string;
  createdAt: string;
}

export interface TitanWorkspaceSnapshot {
  sessionId: string;
  entriesCount: number;
  areasTouched: TitanArea[];
  recentEntries: TitanWorkspaceEntry[];
  sharedContextNote?: string;
  decisionsCount?: number;
  contradictionsCount?: number;
  recentDecisions?: TitanDecisionEntry[];
  decisionAlerts?: TitanDecisionContradictionAlert[];
}

export interface TitanAreaTask<K extends TitanFunctionId = TitanFunctionId> {
  functionId: K;
  area?: TitanArea;
  input: TitanFunctionInputMap[K];
}

export interface TitanAreaCoordinationResult {
  sessionId?: string;
  totalTasks: number;
  completedCount: number;
  fallbackCount: number;
  byArea: Record<string, TitanExecutionResult[]>;
  cycleStages?: TitanCycleStageRecord[];
  verificationReport?: TitanDetailedVerificationReport;
  totalLatencyMs: number;
}

// === OBSERVABILIDAD, MÉTRICAS Y LABORATORIO CONTROLADO DE TITÁN ===

export interface TitanFunctionMetrics {
  functionId: TitanFunctionId;
  runsCount: number;
  remoteCount?: number;
  localFallbackCount?: number;
  fallbackCount: number;
  errorCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  lastLatencyMs: number;
  lastRunAt?: string;
}

export interface TitanModuleObservabilityRecord {
  moduleId: string;
  label: string;
  area: string;
  executionsCount: number;
  successCount: number;
  fallbackCount: number;
  failureCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  lastLatencyMs: number;
  lastRunAt?: string;
  dependsOnModules: string[];
}

export interface TitanStageObservabilityRecord {
  stage: TitanCycleStageName;
  runsCount: number;
  warningOrFailCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  lastLatencyMs: number;
  lastRunAt?: string;
}

export interface TitanModuleRelationEdge {
  from: string;
  to: string;
  relation: string;
  invocationsCount: number;
  lastLatencyMs?: number;
}

export interface TitanBridgeObservabilitySummary {
  enabled: boolean;
  status: 'active' | 'standalone';
  nodeId?: string;
  channel?: 'lan' | 'cloud';
  discoveryEndpoint?: string;
  rpcEndpoint?: string;
  rpcRequestsTotal?: number;
  rpcSuccessTotal?: number;
  rpcErrorsTotal?: number;
  externalRpcRequestsTotal?: number;
  lastExternalClientId?: string | null;
  lastExternalRpcAt?: string | null;
  bridgeStoreRecordsCount?: number;
  lastSeq?: number;
  detail?: string;
}

export interface TitanTransversalTraceEvent {
  traceId: string;
  component: string;
  action: string;
  status: 'ok' | 'fallback' | 'error';
  latencyMs: number;
  relatedComponents: string[];
  detail?: string;
  error?: string;
  isolatedLab?: boolean;
  timestamp: string;
}

export interface TitanPerformanceMetricsReport {
  system: 'TITÁN';
  totalRuns: number;
  totalRemoteRuns?: number;
  totalLocalFallbacks?: number;
  totalFallbacks: number;
  totalErrors: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  byFunction: Record<TitanFunctionId, TitanFunctionMetrics>;
  byModule?: Record<string, TitanModuleObservabilityRecord>;
  byStage?: Record<TitanCycleStageName, TitanStageObservabilityRecord>;
  moduleRelations?: TitanModuleRelationEdge[];
  recentTraces?: TitanTransversalTraceEvent[];
  decisionsSummary?: {
    sessionsTracked: number;
    totalDecisions: number;
    contradictionsDetected: number;
    modificationsDetected: number;
  };
  onePiceBridgeStatus?: TitanBridgeObservabilitySummary;
  recordedSince: string;
}

export interface TitanLabCaseInput<K extends TitanFunctionId = TitanFunctionId> {
  id: string;
  label: string;
  functionId: K;
  input: TitanFunctionInputMap[K];
  expectSummaryIncludes?: string;
  validate?: (result: TitanExecutionResult<K>) => boolean;
}

export interface TitanLabCaseResult {
  id: string;
  label: string;
  functionId: TitanFunctionId;
  passed: boolean;
  status: TitanStatus;
  fallbackUsed: boolean;
  verificationPassed: boolean;
  latencyMs: number;
  summaryPreview: string;
  error?: string;
}

export type TitanLabFindingCategory =
  | 'verification-passed'
  | 'fallback-pattern'
  | 'latency-outlier'
  | 'assertion-failure';

export interface TitanLabFinding {
  id: string;
  runId: string;
  caseId: string;
  functionId: TitanFunctionId;
  category: TitanLabFindingCategory;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  observedLatencyMs: number;
  isolatedOnly: true;
  autoApplyToProduction: false;
  recordedAt: string;
}

export interface TitanLabPatternSummary {
  patternKey: string;
  functionId: TitanFunctionId;
  category: TitanLabFindingCategory;
  occurrences: number;
  avgLatencyMs: number;
  summary: string;
  recommendation: string;
  lastSeenAt: string;
}

export type TitanLabFollowUpStatus = 'covered' | 'still-active';

export interface TitanLabFollowUpResult {
  followUpId: string;
  targetFindingId?: string;
  caseId: string;
  functionId: TitanFunctionId;
  previousCategory: TitanLabFindingCategory;
  status: TitanLabFollowUpStatus;
  summary: string;
  latencyMs: number;
  verificationPassed: boolean;
  isolatedOnly: true;
  mutatesProductionMemory: false;
  affectsLiveResponses: false;
  checkedAt: string;
  caseResult: TitanLabCaseResult;
}

export interface TitanLabControlledRegistrySnapshot {
  enabled: boolean;
  isolatedOnly: true;
  mutatesProductionMemory: false;
  affectsLiveResponses: false;
  persistent?: boolean;
  storageMode?: 'disk' | 'ram-fallback';
  maxStoredFindings: number;
  totalRunsRecorded: number;
  findingsCount: number;
  patternsCount: number;
  followUpsCount?: number;
  lastUpdatedAt?: string;
}

export interface TitanLabReport {
  system: 'TITÁN';
  isolatedMemory: true;
  runId?: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  fallbackUsedCount: number;
  totalLatencyMs: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  results: TitanLabCaseResult[];
  findings?: TitanLabFinding[];
  patterns?: TitanLabPatternSummary[];
  followUps?: TitanLabFollowUpResult[];
  controlledRegistry?: TitanLabControlledRegistrySnapshot;
  ranAt: string;
}

// === PLANIFICACIÓN POR DEPARTAMENTOS Y DETECTOR DE INCOMPATIBILIDADES ===

export type TitanAtmosphere = 'epico' | 'tormenta' | 'calma' | 'misterio' | 'neutral';

export type TitanIncompatibilityKind =
  | 'atmosphere-conflict'
  | 'duplicate-department-task'
  | 'contradictory-department-task'
  | 'missing-dependency'
  | 'internal-leak'
  | 'post-output-mismatch';

export interface TitanDepartmentTaskSpec<K extends TitanFunctionId = TitanFunctionId> {
  id: string;
  department: TitanArea;
  functionId: K;
  title: string;
  dependsOn: string[];
  atmosphereHint?: TitanAtmosphere;
  input: TitanFunctionInputMap[K];
}

export interface TitanIncompatibilityIssue {
  id: string;
  phase: 'pre' | 'post';
  severity: 'info' | 'warning' | 'critical';
  kind: TitanIncompatibilityKind;
  departments: TitanArea[];
  description: string;
  resolved: boolean;
  resolutionApplied?: string;
}

export interface TitanDepartmentStepResult {
  taskId: string;
  department: TitanArea;
  functionId: TitanFunctionId;
  title: string;
  wave: number;
  dependsOn: string[];
  origin?: TitanMediaOrigin;
  execution: TitanExecutionResult;
}

export interface TitanDepartmentPlanOptions {
  sessionId?: string;
  atmosphere?: TitanAtmosphere;
  autoResolveIncompatibilities?: boolean;
  concurrencyLimit?: number;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  customTasks?: TitanDepartmentTaskSpec[];
}

export interface TitanDepartmentPlanResult {
  planId: string;
  goal: string;
  targetAtmosphere: TitanAtmosphere;
  departmentsUsed: TitanArea[];
  wavesCount: number;
  steps: TitanDepartmentStepResult[];
  incompatibilities: TitanIncompatibilityIssue[];
  unresolvedConflictsCount: number;
  coherencePassed: boolean;
  cycleStages: TitanCycleStageRecord[];
  verificationReport: TitanDetailedVerificationReport;
  combinedSummary: string;
  usedFallback: boolean;
  totalLatencyMs: number;
}

// === POLÍTICA HÍBRIDA DE PLACA Y RESPALDO TIER 1 ===

export interface TitanBoardPolicySummary {
  activeMode: ExecutionMode;
  activeProfile: ProfileName;
  tierPreset: BoardTier;
  hasDiscreteGpu: boolean;
  allowRemoteOffload: boolean;
  circuitState: CircuitBreakerState;
  l1EntryCount: number;
  cacheHits: number;
  cacheMisses: number;
  pendingSyncCount: number;
  updatedAt: string;
}

export interface TitanBoardBridgePort {
  runWithBoardPolicy<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K],
    invokeOpts?: TitanInvocationOptions
  ): Promise<{
    execution: TitanExecutionResult<K>;
    decision: RouteDecision;
    executedIn: ExecutionMode;
    fromCache: boolean;
    usedFallback: boolean;
  }>;
  probeEndpoints(bandwidthEstimateMbps?: number): Promise<NodeEndpointsTelemetry>;
  getSnapshot(): BoardSnapshot;
  attachCore?: (core: {
    runTitanFunction<K extends TitanFunctionId>(
      functionId: K,
      input: TitanFunctionInputMap[K]
    ): Promise<TitanExecutionResult<K>>;
    getPerformanceMetrics?: () => TitanPerformanceMetricsReport;
  }) => void;
}

// === FLUJO COORDINADO MULTI-FUNCIÓN DE TITÁN ===

export interface TitanWorkflowStepSpec<K extends TitanFunctionId = TitanFunctionId> {
  id?: string;
  functionId: K;
  label?: string;
  input?: Partial<TitanFunctionInputMap[K]>;
  cacheKey?: string;
}

export interface TitanWorkflowOptions {
  goal: string;
  sessionId?: string;
  steps?: TitanWorkflowStepSpec[];
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  useBoardPolicy?: boolean;
}

export interface TitanWorkflowStepResult {
  stepId: string;
  order: number;
  functionId: TitanFunctionId;
  label: string;
  contextPassedIn: string;
  execution: TitanExecutionResult;
  origin?: TitanMediaOrigin;
  executedIn?: ExecutionMode;
  fromCache?: boolean;
  usedFallback?: boolean;
}

export interface TitanWorkflowResult {
  workflowId: string;
  goal: string;
  sessionId?: string;
  steps: TitanWorkflowStepResult[];
  incompatibilities?: TitanIncompatibilityIssue[];
  remediations?: TitanRemediationActionRecord[];
  cycleStages: TitanCycleStageRecord[];
  verificationReport: TitanDetailedVerificationReport;
  finalSummary: string;
  verificationPassed: boolean;
  usedFallback: boolean;
  boardSnapshot?: BoardSnapshot;
  totalLatencyMs: number;
}

// === INTELIGENCIA DE COORDINACIÓN POR ESPECIALISTAS DE TITÁN ===

export interface TitanSpecialistProfile {
  specialistId: string;
  specialistName: string;
  department: TitanArea;
  primaryFunction: TitanFunctionId;
  roleSummary: string;
  backedByModules: string[];
}

export interface TitanSpecialistAssignment {
  taskId: string;
  department: TitanArea;
  specialistId: string;
  specialistName: string;
  functionId: TitanFunctionId;
  title: string;
  wave: number;
  dependsOn: string[];
  roleReason: string;
  status: TitanStatus;
  remediated: boolean;
  latencyMs: number;
}

export interface TitanProjectCoordinationOptions {
  sessionId?: string;
  atmosphere?: TitanAtmosphere;
  autoResolveIncompatibilities?: boolean;
  enablePostRemediation?: boolean;
  maxRemediationPasses?: number;
  concurrencyLimit?: number;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  customTasks?: TitanDepartmentTaskSpec[];
}

export interface TitanProjectCoordinationResult {
  coordinationId: string;
  goal: string;
  complexity: 'simple' | 'multi-area' | 'complex-project';
  targetAtmosphere: TitanAtmosphere;
  specialistAssignments: TitanSpecialistAssignment[];
  departmentsUsed: TitanArea[];
  wavesCount: number;
  steps: TitanDepartmentStepResult[];
  incompatibilities: TitanIncompatibilityIssue[];
  remediations: TitanRemediationActionRecord[];
  unresolvedConflictsCount: number;
  coherencePassed: boolean;
  cycleStages: TitanCycleStageRecord[];
  verificationReport: TitanDetailedVerificationReport;
  consolidatedDeliverable: {
    headline: string;
    deliverablesByDepartment: Array<{
      department: TitanArea;
      specialistName: string;
      functionId: TitanFunctionId;
      summary: string;
      verified: boolean;
    }>;
    combinedSummary: string;
  };
  usedFallback: boolean;
  totalLatencyMs: number;
}

// === BÚSQUEDA CON CACHÉ, MULTI-AGENTE, JUICIO CRÍTICO, JUZGADO Y APRENDIZAJE MODERADO ===

export interface TitanSearchSource {
  title: string;
  uri: string;
  snippet?: string;
  publishedAt?: string;
  reliability?: 'alta' | 'media' | 'local';
}

export interface TitanSearchEvidenceItem {
  id: string;
  statement: string;
  sourceUri?: string;
  sourceTitle?: string;
  temporalTag?: 'reciente' | 'vigente' | 'historico' | 'sin-fecha';
  verified: boolean;
}

export interface TitanSearchResult {
  query: string;
  normalizedKey: string;
  summary: string;
  sources: TitanSearchSource[];
  evidence: TitanSearchEvidenceItem[];
  cacheHit: boolean;
  staleFallback: boolean;
  offlineFallback: boolean;
  provider: 'live-web' | 'cache' | 'custom' | 'offline-fallback' | 'external-grounded';
  sourceOrigin: 'live-web' | 'cache' | 'offline-fallback';
  providersUsed?: string[];
  serverTimestamp: string;
  fetchedAt: string;
  expiresAt: string;
  ttlMs: number;
  latencyMs: number;
  errorDetail?: string;
}

export interface TitanCachedSearchOptions {
  ttlMs?: number;
  bypassCache?: boolean;
  allowStaleOnFailure?: boolean;
  forceOffline?: boolean;
  timeoutMs?: number;
}

export interface TitanSearchCacheStats {
  enabled: boolean;
  entriesCount: number;
  maxEntries: number;
  defaultTtlMs: number;
  hits: number;
  misses: number;
  staleFallbacks: number;
  offlineFallbacks: number;
  evictions: number;
  hitRate: number;
  persistenceMode: 'disk' | 'ram-fallback';
  lastUpdatedAt?: string;
}

export type TitanSearchProvider = (
  query: string,
  options?: TitanCachedSearchOptions
) => Promise<TitanSearchResult>;

export type TitanAgentStanceId =
  | 'afirmativa'
  | 'critica-esceptica'
  | 'viabilidad-contexto'
  | 'verificacion-temporal';

export interface TitanAgentReview {
  agentId: TitanAgentStanceId;
  stanceLabel: string;
  roleSummary: string;
  position: 'respalda' | 'cuestiona' | 'condiciona' | 'advierte';
  confidence: number;
  appliedWeight: number;
  keyArguments: string[];
  supportedClaims: string[];
  flaggedRisks: string[];
  latencyMs: number;
}

export type TitanCriticalChallengeKind =
  | 'contradiction'
  | 'incomplete-data'
  | 'unverified-claim'
  | 'temporal-uncertainty';

export interface TitanCriticalChallenge {
  id: string;
  kind: TitanCriticalChallengeKind;
  severity: 'info' | 'warning' | 'critical';
  targetClaim: string;
  questioning: string;
  raisedBy: TitanAgentStanceId[];
  resolvedByEvidence: boolean;
}

export interface TitanCriticalJudgmentReport {
  overallRigorScore: number;
  contradictionsFound: number;
  incompleteDataCount: number;
  unverifiedClaimsCount: number;
  challenges: TitanCriticalChallenge[];
  unresolvedGaps: string[];
  summary: string;
  latencyMs: number;
}

export type TitanTribunalConfidenceBand = 'alta' | 'media' | 'baja';

export interface TitanTribunalVerdictItem {
  statement: string;
  rationale: string;
  sourcesCount: number;
}

export interface TitanTribunalVerdict {
  verdictId: string;
  accepted: TitanTribunalVerdictItem[];
  qualified: TitanTribunalVerdictItem[];
  rejected: TitanTribunalVerdictItem[];
  confidenceScore: number;
  confidenceBand: TitanTribunalConfidenceBand;
  verdictSummary: string;
  rulingRationale: string;
  weightedScoreBreakdown: Record<TitanAgentStanceId, number>;
  latencyMs: number;
}

export type TitanFaultOrImprovementKind =
  | 'contradiction'
  | 'missing-data'
  | 'ambiguity'
  | 'source-error'
  | 'temporal-stale'
  | 'low-rigor'
  | 'cache-optimization';

export interface TitanProcessFaultOrImprovement {
  id: string;
  category: 'fault' | 'improvement';
  kind: TitanFaultOrImprovementKind;
  severity: 'info' | 'warning' | 'critical';
  component: string;
  description: string;
  suggestedAction: string;
}

export interface TitanModerateLearningState {
  version: number;
  stanceWeights: Record<TitanAgentStanceId, number>;
  confidenceCalibrationOffset: number;
  recommendedSearchTtlMs: number;
  rigorPenaltyFactor: number;
  totalCyclesApplied: number;
  maxStepDelta: number;
  isolatedOnly: true;
  mutatesBaseMemory: false;
  persistenceMode: 'disk' | 'ram-fallback';
  updatedAt: string;
}

export interface TitanModerateLearningDelta {
  cycleId: string;
  applied: boolean;
  labValidated: boolean;
  validationReason: string;
  isolatedOnly: true;
  mutatesBaseMemory: false;
  weightDeltas: Record<TitanAgentStanceId, number>;
  calibrationDelta: number;
  rigorDelta: number;
  ttlAdjustmentMs: number;
  faultsProcessed: number;
  recordedAt: string;
}

export interface TitanModerateLearningSnapshot {
  state: TitanModerateLearningState;
  recentDeltas: TitanModerateLearningDelta[];
  bounds: {
    minWeight: number;
    maxWeight: number;
    maxStepPerCycle: number;
    minCalibrationOffset: number;
    maxCalibrationOffset: number;
  };
}

export interface TitanConsultOptions {
  sessionId?: string;
  forceOffline?: boolean;
  bypassCache?: boolean;
  ttlMs?: number;
  allowStaleOnFailure?: boolean;
  applyModerateLearning?: boolean;
  searchProvider?: TitanSearchProvider;
  userContextNote?: string;
}

export interface TitanDeliberationConsultResult {
  consultId: string;
  query: string;
  serverTimestamp: string;
  finalAnswer: string;
  search: TitanSearchResult;
  agentReviews: TitanAgentReview[];
  criticalJudgment: TitanCriticalJudgmentReport;
  verdict: TitanTribunalVerdict;
  faultsAndImprovements: TitanProcessFaultOrImprovement[];
  learningUpdate: TitanModerateLearningDelta;
  learningState: TitanModerateLearningState;
  cycleStages: TitanCycleStageRecord[];
  totalLatencyMs: number;
  recordedAt: string;
}

