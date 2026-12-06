import type { BoardSnapshot, ExecutionMode } from '../hybrid-board-module/core/boardTypes.ts';
import type {
  TitanDepartmentPlanOptions,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanFunctionMetadata,
  TitanMediaOrigin,
  TitanPerformanceMetricsReport,
  TitanWorkflowOptions,
} from '../titan/titanTypes.ts';

/**
 * CLIENTE HTTP-RPC DE ONE PICE PARA EL PUENTE DE TITÁN
 * (src/client/onePiceBridgeClient.ts)
 *
 * Compatible con navegador y Node.js (sin dependencias de Node).
 * Conecta con:
 *   - GET  /.well-known/titan-bridge
 *   - POST /api/titan/bridge/rpc   (JSON-RPC 2.0)
 *
 * Características:
 *   - Descubrimiento cacheado y refrescable (`discover(force?)`).
 *   - Cabeceras `Content-Type: application/json`, `X-Titan-Client` y `X-Titan-Channel`.
 *   - Timeout acotado por petición con `AbortController` y reintentos cortos no bloqueantes.
 *   - Control limpio de errores HTTP, timeout, red y códigos JSON-RPC 2.0.
 */

export type OnePiceChannelOption = 'lan' | 'cloud' | 'auto';
export type ResolvedBridgeChannel = 'lan' | 'cloud';

export interface TitanBridgeDiscoveryInfo {
  service: 'titan-bridge';
  titan: boolean;
  vendor: 'TITAN';
  nodeId: string;
  version: string;
  protocol: 'http-rpc';
  rpcEndpoint: string;
  channel: ResolvedBridgeChannel;
  authRequired?: boolean;
  methods: string[];
  profile?: string;
  timestamp?: string;
}

export interface OnePiceBridgeClientOptions {
  /** URL base de TITÁN (ej. "http://localhost:3000", IP LAN o "" en mismo origen). */
  baseUrl: string;
  /** Canal de transporte: 'lan', 'cloud' o 'auto' (por defecto 'auto'). */
  channel?: OnePiceChannelOption;
  /** Identificador de cliente enviado en `X-Titan-Client` (por defecto 'one-pice-client'). */
  clientId?: string;
  /** Token Bearer opcional (solo memoria; nunca se registra ni expone en errores). */
  authToken?: string;
  /** Tiempo máximo de espera por petición en ms (por defecto 2500 ms). */
  timeoutMs?: number;
  /** Reintentos cortos ante fallos transitorios de red/timeout/5xx (por defecto 1, máx 3). */
  retries?: number;
  /** Retardo base entre reintentos en ms (por defecto 80 ms). */
  retryDelayMs?: number;
  /** Implementación opcional de `fetch` (útil en pruebas o runtimes personalizados). */
  fetchFn?: typeof fetch;
}

export interface TitanBridgeTransmissionSnapshot {
  discoveryRequestsTotal: number;
  rpcRequestsTotal: number;
  rpcSuccessTotal: number;
  rpcErrorsTotal: number;
  externalRpcRequestsTotal?: number;
  bytesReceivedTotal: number;
  bytesSentTotal: number;
  lastRpcAt: string | null;
  lastMethod: string | null;
  lastClientId: string | null;
  lastChannel?: string | null;
  lastExternalRpcAt?: string | null;
  lastExternalClientId?: string | null;
  lastExternalChannel?: string | null;
}

export interface OnePiceBridgeHealthResult {
  ok: boolean;
  status: string;
  service: string;
  vendor: string;
  nodeId: string;
  version: string;
  channel: ResolvedBridgeChannel;
  uptimeMs: number;
  timestamp: string;
  titanCore: {
    system: string;
    functions: TitanFunctionId[];
    totalRuns: number;
    totalRemoteRuns: number;
    totalLocalFallbacks: number;
    totalFallbacks: number;
    totalErrors: number;
    avgLatencyMs: number;
  };
  syncQueue?: {
    boardPendingSyncCount: number;
    bridgeStoreRecordsCount: number;
    lastSeq: number;
  };
  transmission?: TitanBridgeTransmissionSnapshot;
  boardProfile?: string;
}

export interface OnePiceBridgeCapabilitiesResult {
  system: string;
  nodeId: string;
  version: string;
  protocol: string;
  channel: ResolvedBridgeChannel;
  methods: string[];
  functions: TitanFunctionId[];
  functionCatalog: TitanFunctionMetadata[];
  capabilities: {
    onePiceDialogue: boolean;
    onePiceCoordinate: boolean;
    imageGeneration: boolean;
    musicGeneration: boolean;
    canvasArtifacts: boolean;
    departmentPlanner: boolean;
    coordinatedWorkflows: boolean;
    stateAndDialogueSync: boolean;
    hybridBoardPolicy: boolean;
    offlineDeterministicFallback: boolean;
  };
  sync: {
    maxBatchSize: number;
    maxPullLimit: number;
    conflictControl: string;
    deduplication: string;
  };
  mediaAdapters?: {
    imageConfigured: boolean;
    musicConfigured: boolean;
  };
}

export interface OnePiceBridgeStatusResult {
  nodeId: string;
  version: string;
  channel: ResolvedBridgeChannel;
  uptimeMs: number;
  timestamp: string;
  metrics: TitanPerformanceMetricsReport;
  board: BoardSnapshot | null;
  syncQueue: {
    boardPendingSyncCount: number;
    bridgeStoreRecordsCount: number;
    lastSeq: number;
    persistent: boolean;
    byResource: Record<string, number>;
  };
  transmission?: TitanBridgeTransmissionSnapshot;
}

export interface OnePiceSyncRecordInput {
  id: string;
  resource: string;
  payload: unknown;
  version?: number;
  updatedAtMs?: number;
  checksum?: string;
}

export interface OnePiceSyncConflict {
  id: string;
  reason: string;
  existingSeq: number;
  existingVersion: number;
}

export interface OnePiceSyncPushResult {
  acknowledgedIds: string[];
  rejectedIds: string[];
  conflicts: OnePiceSyncConflict[];
  insertedCount: number;
  updatedCount: number;
  deduplicatedCount: number;
  pushedCount: number;
  lastSeq: number;
  serverTimeMs: number;
  bridgeStoreRecordsCount?: number;
  transmission?: TitanBridgeTransmissionSnapshot;
}

export interface OnePiceSyncPullParams {
  resource?: string;
  sinceSeq?: number;
  cursor?: number | string;
  limit?: number;
  excludeClientId?: string;
}

export interface OnePiceSyncedRecord {
  seq: number;
  id: string;
  resource: string;
  version: number;
  updatedAtMs: number;
  payloadHash: string;
  payload: unknown;
  clientId: string;
  channel: string;
  receivedAt: string;
}

export interface OnePiceSyncPullResult {
  records: OnePiceSyncedRecord[];
  nextCursor: number;
  lastSeq: number;
  hasMore: boolean;
  serverTimeMs: number;
  bridgeStoreRecordsCount?: number;
  transmission?: TitanBridgeTransmissionSnapshot;
}

export interface OnePiceExecuteTaskPayload {
  taskId?: string;
  kind?: 'function' | 'dialogue' | 'coordinate' | 'plan' | 'workflow' | 'route';
  functionId?: TitanFunctionId;
  input?: Partial<TitanFunctionInputMap[TitanFunctionId]> & Record<string, unknown>;
  prompt?: string;
  goal?: string;
  dialogue?: Record<string, unknown>;
  coordination?: Record<string, unknown>;
  options?: TitanDepartmentPlanOptions;
  steps?: TitanWorkflowOptions['steps'];
  sessionId?: string;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  useBoardPolicy?: boolean;
  invokeOptions?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface OnePiceTaskExecuteResult<TResult = unknown> {
  taskId: string;
  ok: boolean;
  kind: string;
  functionId?: TitanFunctionId;
  executedIn?: ExecutionMode;
  fromCache?: boolean;
  usedFallback: boolean;
  origin?: TitanMediaOrigin;
  latencyMs: number;
  result: TResult;
  serverTimeMs: number;
}

export type OnePiceBridgeErrorKind =
  | 'config'
  | 'discovery'
  | 'timeout'
  | 'network'
  | 'http'
  | 'rpc';

export class OnePiceBridgeError extends Error {
  readonly kind: OnePiceBridgeErrorKind;
  readonly code?: number;
  readonly statusCode?: number;
  readonly method?: string;
  readonly retryable: boolean;

  constructor(
    message: string,
    details: {
      kind: OnePiceBridgeErrorKind;
      code?: number;
      statusCode?: number;
      method?: string;
      retryable?: boolean;
    }
  ) {
    super(message);
    this.name = 'OnePiceBridgeError';
    this.kind = details.kind;
    this.code = details.code;
    this.statusCode = details.statusCode;
    this.method = details.method;
    this.retryable = Boolean(details.retryable);
  }
}

export type OnePiceBridgeSafeResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: OnePiceBridgeError };

export type OnePiceBridgeConnectionState = 'idle' | 'connected' | 'disconnected';
export type OnePiceBridgeTransportMode = 'http-rpc' | 'local-fallback';

export interface OnePiceBridgeErrorRecord {
  kind: OnePiceBridgeErrorKind;
  message: string;
  code?: number;
  statusCode?: number;
  method?: string;
  timestamp: string;
}

export interface OnePiceBridgeTelemetry {
  state: OnePiceBridgeConnectionState;
  transportMode: OnePiceBridgeTransportMode;
  reason: string;
  baseUrl: string;
  rpcEndpoint: string;
  lastEndpointUrl: string | null;
  lastDiscoveryUrl: string | null;
  lastMethod: string | null;
  nodeId: string | null;
  channel: ResolvedBridgeChannel;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastLatencyMs: number | null;
  requestsSent: number;
  responsesReceived: number;
  failedRequests: number;
  bytesSent: number;
  bytesReceived: number;
  lastSeq: number | null;
  boardPendingSyncCount: number | null;
  bridgeStoreRecordsCount: number | null;
  serverRpcRequestsTotal: number | null;
  serverDiscoveryRequestsTotal: number | null;
  serverExternalRpcRequestsTotal: number | null;
  serverBytesSentTotal: number | null;
  serverBytesReceivedTotal: number | null;
  serverLastRpcAt: string | null;
  serverLastClientId: string | null;
  serverLastChannel: string | null;
  serverLastExternalRpcAt: string | null;
  serverLastExternalClientId: string | null;
  serverLastExternalChannel: string | null;
  lastError: OnePiceBridgeErrorRecord | null;
}

export interface OnePiceBridgeDiagnosticsReport {
  connected: boolean;
  probeLatencyMs: number;
  probedAt: string;
  discovery: TitanBridgeDiscoveryInfo | null;
  health: OnePiceBridgeHealthResult | null;
  status: OnePiceBridgeStatusResult | null;
  telemetry: OnePiceBridgeTelemetry;
}

export interface OnePiceSyncTransmissionTestResult {
  ok: boolean;
  transportMode: OnePiceBridgeTransportMode;
  usedFallback: boolean;
  recordId: string;
  resource: string;
  sentAt: string;
  roundTripLatencyMs: number;
  pushSeq: number | null;
  pullMatchedRecord: OnePiceSyncedRecord | null;
  verifiedRoundTrip: boolean;
  bridgeStoreRecordsCount: number | null;
  error: string | null;
  telemetry: OnePiceBridgeTelemetry;
}

interface JsonRpcResponseWire {
  jsonrpc?: unknown;
  id?: unknown;
  result?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 80;
const DEFAULT_RPC_PATH = '/api/titan/bridge/rpc';

function normalizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = (rawBaseUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OnePiceBridgeError(`URL base inválida para puente TITÁN: "${trimmed}"`, {
      kind: 'config',
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OnePiceBridgeError(
      `Protocolo no soportado en baseUrl (${parsed.protocol}); usa http: o https:.`,
      { kind: 'config' }
    );
  }
  return trimmed;
}

function inferAutoChannel(baseUrl: string): ResolvedBridgeChannel {
  if (!baseUrl) return 'lan';
  try {
    const { hostname } = new URL(baseUrl);
    const host = hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return 'lan';
    }
    return 'cloud';
  } catch {
    return 'lan';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const utf8Encoder = new TextEncoder();

function measureUtf8Bytes(text: string): number {
  return text ? utf8Encoder.encode(text).length : 0;
}

export class OnePiceBridgeClient {
  private readonly baseUrl: string;
  private readonly configuredChannel: OnePiceChannelOption;
  private readonly clientId: string;
  private readonly authToken?: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  private cachedDiscovery: TitanBridgeDiscoveryInfo | null = null;
  private discoveryInFlight: Promise<TitanBridgeDiscoveryInfo> | null = null;
  private rpcCounter = 0;
  private lastError: OnePiceBridgeError | null = null;
  private telemetry: OnePiceBridgeTelemetry;

  constructor(options: OnePiceBridgeClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.configuredChannel = options.channel ?? 'auto';
    this.clientId = options.clientId?.trim() || 'one-pice-client';
    this.authToken = options.authToken?.trim() || undefined;
    this.timeoutMs = Math.max(150, Math.min(30000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    this.retries = Math.max(0, Math.min(3, options.retries ?? DEFAULT_RETRIES));
    this.retryDelayMs = Math.max(10, Math.min(1000, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS));
    this.fetchImpl = options.fetchFn ?? fetch;
    this.telemetry = {
      state: 'idle',
      transportMode: 'local-fallback',
      reason: 'Sin sondeo HTTP/JSON-RPC realizado aún; respaldo local determinista disponible.',
      baseUrl: this.baseUrl,
      rpcEndpoint: DEFAULT_RPC_PATH,
      lastEndpointUrl: null,
      lastDiscoveryUrl: null,
      lastMethod: null,
      nodeId: null,
      channel:
        this.configuredChannel === 'lan' || this.configuredChannel === 'cloud'
          ? this.configuredChannel
          : inferAutoChannel(this.baseUrl),
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastLatencyMs: null,
      requestsSent: 0,
      responsesReceived: 0,
      failedRequests: 0,
      bytesSent: 0,
      bytesReceived: 0,
      lastSeq: null,
      boardPendingSyncCount: null,
      bridgeStoreRecordsCount: null,
      serverRpcRequestsTotal: null,
      serverDiscoveryRequestsTotal: null,
      serverExternalRpcRequestsTotal: null,
      serverBytesSentTotal: null,
      serverBytesReceivedTotal: null,
      serverLastRpcAt: null,
      serverLastClientId: null,
      serverLastChannel: null,
      serverLastExternalRpcAt: null,
      serverLastExternalClientId: null,
      serverLastExternalChannel: null,
      lastError: null,
    };
  }

  getLastError(): OnePiceBridgeError | null {
    return this.lastError;
  }

  getTelemetry(): OnePiceBridgeTelemetry {
    return {
      ...this.telemetry,
      channel: this.getResolvedChannel(),
      lastError: this.telemetry.lastError ? { ...this.telemetry.lastError } : null,
    };
  }

  getCachedDiscovery(): TitanBridgeDiscoveryInfo | null {
    return this.cachedDiscovery ? { ...this.cachedDiscovery } : null;
  }

  getResolvedChannel(): ResolvedBridgeChannel {
    if (this.configuredChannel === 'lan' || this.configuredChannel === 'cloud') {
      return this.configuredChannel;
    }
    if (this.cachedDiscovery) {
      return this.cachedDiscovery.channel;
    }
    return inferAutoChannel(this.baseUrl);
  }

  private recordAttemptStart(endpointUrl: string, methodTag: string, bodyBytes: number): number {
    this.telemetry.requestsSent += 1;
    this.telemetry.bytesSent += bodyBytes;
    this.telemetry.lastAttemptAt = new Date().toISOString();
    this.telemetry.lastEndpointUrl = endpointUrl;
    this.telemetry.lastMethod = methodTag;
    if (methodTag === 'discover') {
      this.telemetry.lastDiscoveryUrl = endpointUrl;
    }
    return Date.now();
  }

  private recordAttemptSuccess(startedAtMs: number, methodTag: string, bytesReceived: number): void {
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedAtMs);
    this.telemetry.state = 'connected';
    this.telemetry.transportMode = 'http-rpc';
    this.telemetry.reason = `Enlace HTTP/JSON-RPC 2.0 real activo (${methodTag}).`;
    this.telemetry.responsesReceived += 1;
    this.telemetry.bytesReceived += bytesReceived;
    this.telemetry.lastSuccessAt = nowIso;
    this.telemetry.lastLatencyMs = latencyMs;
    this.telemetry.lastError = null;
  }

  private sanitizeMessage(message: string): string {
    let clean = message;
    if (this.authToken) {
      clean = clean.split(this.authToken).join('[token-reservado]');
    }
    return clean
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token-reservado]')
      .replace(/\b(?:TITAN_BRIDGE_TOKEN|GEMINI_API_KEY|process\.env|\.env)\b/gi, '[reservado]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
  }

  private recordAttemptFailure(
    startedAtMs: number,
    methodTag: string,
    error: OnePiceBridgeError,
    bytesReceived = 0
  ): void {
    const nowIso = new Date().toISOString();
    const latencyMs = Math.max(0, Date.now() - startedAtMs);
    const safeMsg = this.sanitizeMessage(error.message);
    this.telemetry.state = 'disconnected';
    this.telemetry.transportMode = 'local-fallback';
    this.telemetry.reason = `Enlace HTTP/JSON-RPC caído (${error.kind}); operando en respaldo local determinista.`;
    this.telemetry.failedRequests += 1;
    this.telemetry.bytesReceived += bytesReceived;
    this.telemetry.lastFailureAt = nowIso;
    this.telemetry.lastLatencyMs = latencyMs;
    this.telemetry.lastError = {
      kind: error.kind,
      message: safeMsg,
      ...(error.code !== undefined ? { code: error.code } : {}),
      ...(error.statusCode !== undefined ? { statusCode: error.statusCode } : {}),
      method: error.method ?? methodTag,
      timestamp: nowIso,
    };
  }

  private absorbServerTransmission(tx?: TitanBridgeTransmissionSnapshot): void {
    if (!tx) return;
    this.telemetry.serverRpcRequestsTotal = tx.rpcRequestsTotal;
    this.telemetry.serverDiscoveryRequestsTotal = tx.discoveryRequestsTotal;
    this.telemetry.serverExternalRpcRequestsTotal =
      typeof tx.externalRpcRequestsTotal === 'number' ? tx.externalRpcRequestsTotal : null;
    this.telemetry.serverBytesSentTotal = tx.bytesSentTotal;
    this.telemetry.serverBytesReceivedTotal = tx.bytesReceivedTotal;
    this.telemetry.serverLastRpcAt = tx.lastRpcAt;
    this.telemetry.serverLastClientId = tx.lastClientId ?? null;
    this.telemetry.serverLastChannel = tx.lastChannel ?? null;
    this.telemetry.serverLastExternalRpcAt = tx.lastExternalRpcAt ?? null;
    this.telemetry.serverLastExternalClientId = tx.lastExternalClientId ?? null;
    this.telemetry.serverLastExternalChannel = tx.lastExternalChannel ?? null;
  }

  private buildHeaders(includeContentType = true, includeAuth = false): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Titan-Client': this.clientId,
      'X-Titan-Channel': this.getResolvedChannel(),
    };
    if (includeContentType) {
      headers['Content-Type'] = 'application/json';
    }
    if (includeAuth && this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    return headers;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    methodTag: string
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new OnePiceBridgeError(
          `Tiempo de espera agotado (${this.timeoutMs} ms) invocando ${methodTag}.`,
          {
            kind: 'timeout',
            method: methodTag,
            retryable: true,
          }
        );
      }
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Servidor de TITÁN inaccesible o sin conexión.';
      throw new OnePiceBridgeError(message, {
        kind: 'network',
        method: methodTag,
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async withRetries<T>(operation: () => Promise<T>): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        const result = await operation();
        this.lastError = null;
        return result;
      } catch (err) {
        const bridgeErr =
          err instanceof OnePiceBridgeError
            ? err
            : new OnePiceBridgeError(
                err instanceof Error ? err.message : 'Error inesperado en cliente HTTP-RPC.',
                { kind: 'network', retryable: false }
              );
        this.lastError = bridgeErr;
        if (!bridgeErr.retryable || attempt >= this.retries) {
          throw bridgeErr;
        }
        attempt += 1;
        await sleep(this.retryDelayMs * attempt);
      }
    }
  }

  /**
   * Consulta `/.well-known/titan-bridge` y valida identidad de TITÁN y `rpcEndpoint`.
   */
  async discover(force = false): Promise<TitanBridgeDiscoveryInfo> {
    if (!force && this.cachedDiscovery) {
      return { ...this.cachedDiscovery };
    }
    if (!force && this.discoveryInFlight) {
      return this.discoveryInFlight;
    }

    const runDiscovery = async (): Promise<TitanBridgeDiscoveryInfo> => {
      const discoveryUrl = `${this.baseUrl}/.well-known/titan-bridge`;
      const response = await this.withRetries(async () => {
        const attemptStarted = this.recordAttemptStart(discoveryUrl, 'discover', 0);
        let rawText = '';
        let bytesReceived = 0;

        try {
          const res = await this.fetchWithTimeout(
            discoveryUrl,
            {
              method: 'GET',
              headers: this.buildHeaders(false, false),
            },
            'discover'
          );

          try {
            rawText = await res.text();
            bytesReceived = measureUtf8Bytes(rawText);
          } catch {
            rawText = '';
            bytesReceived = 0;
          }

          if (!res.ok) {
            throw new OnePiceBridgeError(
              `Descubrimiento falló con HTTP ${res.status} en /.well-known/titan-bridge.`,
              {
                kind: 'discovery',
                statusCode: res.status,
                method: 'discover',
                retryable: res.status >= 500,
              }
            );
          }

          let payload: unknown;
          try {
            payload = JSON.parse(rawText);
          } catch {
            throw new OnePiceBridgeError(
              'El endpoint /.well-known/titan-bridge devolvió una respuesta no JSON.',
              { kind: 'discovery', method: 'discover', retryable: false }
            );
          }

          if (!isPlainObject(payload)) {
            throw new OnePiceBridgeError(
              'Documento de descubrimiento inválido: se esperaba un objeto JSON.',
              { kind: 'discovery', method: 'discover', retryable: false }
            );
          }

          const service = payload.service;
          const titanFlag = payload.titan;
          const vendor = typeof payload.vendor === 'string' ? payload.vendor.trim().toUpperCase() : '';
          const rpcEndpoint =
            typeof payload.rpcEndpoint === 'string' ? payload.rpcEndpoint.trim() : '';

          if (service !== 'titan-bridge') {
            throw new OnePiceBridgeError(
              `Servicio incompatible en descubrimiento: "${String(service ?? '')}".`,
              { kind: 'discovery', method: 'discover', retryable: false }
            );
          }

          if (titanFlag !== true || (vendor && vendor !== 'TITAN' && vendor !== 'TITÁN')) {
            throw new OnePiceBridgeError(
              'Identidad de servidor TITÁN no verificada en descubrimiento.',
              {
                kind: 'discovery',
                method: 'discover',
                retryable: false,
              }
            );
          }

          if (!rpcEndpoint || !rpcEndpoint.startsWith('/') || rpcEndpoint.startsWith('//')) {
            throw new OnePiceBridgeError(
              `El campo rpcEndpoint ("${rpcEndpoint}") debe ser una ruta relativa segura.`,
              { kind: 'discovery', method: 'discover', retryable: false }
            );
          }

          const discoveredChannel: ResolvedBridgeChannel =
            payload.channel === 'cloud' || payload.channel === 'lan'
              ? payload.channel
              : inferAutoChannel(this.baseUrl);

          const info: TitanBridgeDiscoveryInfo = {
            service: 'titan-bridge',
            titan: true,
            vendor: 'TITAN',
            nodeId: typeof payload.nodeId === 'string' ? payload.nodeId : 'titan-node-unknown',
            version: typeof payload.version === 'string' ? payload.version : '1.0.0',
            protocol: 'http-rpc',
            rpcEndpoint,
            channel: discoveredChannel,
            ...(typeof payload.authRequired === 'boolean'
              ? { authRequired: payload.authRequired }
              : {}),
            methods: Array.isArray(payload.methods)
              ? payload.methods.filter((m): m is string => typeof m === 'string')
              : [],
            ...(typeof payload.profile === 'string' ? { profile: payload.profile } : {}),
            ...(typeof payload.timestamp === 'string' ? { timestamp: payload.timestamp } : {}),
          };

          this.cachedDiscovery = info;
          this.telemetry.nodeId = info.nodeId;
          this.telemetry.rpcEndpoint = info.rpcEndpoint;
          this.telemetry.channel = this.getResolvedChannel();
          this.recordAttemptSuccess(attemptStarted, 'discover', bytesReceived);
          return info;
        } catch (err) {
          const bridgeErr =
            err instanceof OnePiceBridgeError
              ? err
              : new OnePiceBridgeError(
                  err instanceof Error ? err.message : 'Fallo en descubrimiento TITÁN.',
                  { kind: 'network', method: 'discover', retryable: false }
                );
          this.recordAttemptFailure(attemptStarted, 'discover', bridgeErr, bytesReceived);
          throw bridgeErr;
        }
      });

      return { ...response };
    };

    this.discoveryInFlight = runDiscovery().finally(() => {
      this.discoveryInFlight = null;
    });

    return this.discoveryInFlight;
  }

  /**
   * Ejecuta una llamada JSON-RPC 2.0 sobre el endpoint descubierto de TITÁN.
   */
  async callRpc<TResult = unknown>(
    method: string,
    params?: Record<string, unknown>
  ): Promise<TResult> {
    const cleanMethod = method.trim();
    if (!cleanMethod) {
      throw new OnePiceBridgeError('El nombre de método RPC es obligatorio.', {
        kind: 'config',
      });
    }

    const discovery = await this.discover(false);
    const rpcPath = discovery.rpcEndpoint || DEFAULT_RPC_PATH;
    const rpcUrl = `${this.baseUrl}${rpcPath}`;

    return this.withRetries(async () => {
      this.rpcCounter += 1;
      const requestId = `rpc-${this.clientId}-${this.rpcCounter}`;
      const bodyStr = JSON.stringify({
        jsonrpc: '2.0',
        id: requestId,
        method: cleanMethod,
        ...(params !== undefined ? { params } : {}),
      });
      const attemptStarted = this.recordAttemptStart(
        rpcUrl,
        cleanMethod,
        measureUtf8Bytes(bodyStr)
      );
      let bytesReceived = 0;

      try {
        const res = await this.fetchWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers: this.buildHeaders(true, true),
            body: bodyStr,
          },
          cleanMethod
        );

        let rawText = '';
        try {
          rawText = await res.text();
          bytesReceived = measureUtf8Bytes(rawText);
        } catch {
          rawText = '';
          bytesReceived = 0;
        }

        let wire: JsonRpcResponseWire | null = null;
        try {
          wire = JSON.parse(rawText) as JsonRpcResponseWire;
        } catch {
          wire = null;
        }

        if (wire && isPlainObject(wire.error)) {
          const rpcCode = typeof wire.error.code === 'number' ? wire.error.code : -32603;
          const rpcMsg =
            typeof wire.error.message === 'string'
              ? wire.error.message
              : `Error JSON-RPC (${rpcCode})`;
          throw new OnePiceBridgeError(rpcMsg, {
            kind: 'rpc',
            code: rpcCode,
            statusCode: res.status,
            method: cleanMethod,
            retryable: false,
          });
        }

        if (!res.ok) {
          throw new OnePiceBridgeError(
            `El puente RPC respondió HTTP ${res.status} para "${cleanMethod}".`,
            {
              kind: 'http',
              statusCode: res.status,
              method: cleanMethod,
              retryable: res.status >= 500 || res.status === 429,
            }
          );
        }

        if (!wire || wire.jsonrpc !== '2.0' || !('result' in wire)) {
          throw new OnePiceBridgeError(
            `Respuesta JSON-RPC 2.0 inválida para "${cleanMethod}".`,
            {
              kind: 'rpc',
              method: cleanMethod,
              retryable: false,
            }
          );
        }

        this.recordAttemptSuccess(attemptStarted, cleanMethod, bytesReceived);
        return wire.result as TResult;
      } catch (err) {
        const bridgeErr =
          err instanceof OnePiceBridgeError
            ? err
            : new OnePiceBridgeError(
                err instanceof Error ? err.message : `Fallo RPC en "${cleanMethod}".`,
                { kind: 'network', method: cleanMethod, retryable: false }
              );
        this.recordAttemptFailure(attemptStarted, cleanMethod, bridgeErr, bytesReceived);
        throw bridgeErr;
      }
    });
  }

  async healthCheck(): Promise<OnePiceBridgeHealthResult> {
    const health = await this.callRpc<OnePiceBridgeHealthResult>('health.check');
    this.telemetry.nodeId = health.nodeId;
    this.telemetry.channel = health.channel;
    if (health.syncQueue) {
      this.telemetry.boardPendingSyncCount = health.syncQueue.boardPendingSyncCount;
      this.telemetry.bridgeStoreRecordsCount = health.syncQueue.bridgeStoreRecordsCount;
      this.telemetry.lastSeq = health.syncQueue.lastSeq;
    }
    this.absorbServerTransmission(health.transmission);
    return health;
  }

  async getCapabilities(): Promise<OnePiceBridgeCapabilitiesResult> {
    return this.callRpc<OnePiceBridgeCapabilitiesResult>('runtime.capabilities');
  }

  async getStatus(): Promise<OnePiceBridgeStatusResult> {
    const status = await this.callRpc<OnePiceBridgeStatusResult>('runtime.status');
    this.telemetry.nodeId = status.nodeId;
    this.telemetry.channel = status.channel;
    this.telemetry.boardPendingSyncCount = status.syncQueue.boardPendingSyncCount;
    this.telemetry.bridgeStoreRecordsCount = status.syncQueue.bridgeStoreRecordsCount;
    this.telemetry.lastSeq = status.syncQueue.lastSeq;
    this.absorbServerTransmission(status.transmission);
    return status;
  }

  async pushBatch(
    records: OnePiceSyncRecordInput[],
    options: { clientId?: string } = {}
  ): Promise<OnePiceSyncPushResult> {
    if (!Array.isArray(records)) {
      throw new OnePiceBridgeError('pushBatch requiere un arreglo de registros.', {
        kind: 'config',
        method: 'sync.pushBatch',
      });
    }
    const result = await this.callRpc<OnePiceSyncPushResult>('sync.pushBatch', {
      records,
      clientId: options.clientId ?? this.clientId,
    });
    this.telemetry.lastSeq = result.lastSeq;
    if (typeof result.bridgeStoreRecordsCount === 'number') {
      this.telemetry.bridgeStoreRecordsCount = result.bridgeStoreRecordsCount;
    }
    this.absorbServerTransmission(result.transmission);
    return result;
  }

  async pullBatch(params: OnePiceSyncPullParams = {}): Promise<OnePiceSyncPullResult> {
    const result = await this.callRpc<OnePiceSyncPullResult>('sync.pullBatch', { ...params });
    this.telemetry.lastSeq = result.lastSeq;
    if (typeof result.bridgeStoreRecordsCount === 'number') {
      this.telemetry.bridgeStoreRecordsCount = result.bridgeStoreRecordsCount;
    }
    this.absorbServerTransmission(result.transmission);
    return result;
  }

  async executeTask<TResult = unknown>(
    taskPayload: OnePiceExecuteTaskPayload
  ): Promise<OnePiceTaskExecuteResult<TResult>> {
    if (!isPlainObject(taskPayload)) {
      throw new OnePiceBridgeError('executeTask requiere un objeto de tarea válido.', {
        kind: 'config',
        method: 'tasks.execute',
      });
    }
    return this.callRpc<OnePiceTaskExecuteResult<TResult>>('tasks.execute', taskPayload);
  }

  /**
   * Variante segura sin lanzamiento de excepciones para bucles de juego o UI de ONE PICE.
   */
  async safeCall<T>(operation: () => Promise<T>): Promise<OnePiceBridgeSafeResult<T>> {
    try {
      const data = await operation();
      return { ok: true, data };
    } catch (error) {
      const bridgeErr =
        error instanceof OnePiceBridgeError
          ? error
          : new OnePiceBridgeError(
              error instanceof Error ? error.message : 'Fallo desconocido en cliente puente.',
              { kind: 'network' }
            );
      this.lastError = bridgeErr;
      return { ok: false, error: bridgeErr };
    }
  }

  async tryDiscover(force = false): Promise<OnePiceBridgeSafeResult<TitanBridgeDiscoveryInfo>> {
    return this.safeCall(() => this.discover(force));
  }

  async safeHealthCheck(): Promise<OnePiceBridgeSafeResult<OnePiceBridgeHealthResult>> {
    return this.safeCall(() => this.healthCheck());
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; channel: ResolvedBridgeChannel; error?: string }> {
    const startedAt = Date.now();
    const res = await this.safeHealthCheck();
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (res.ok) {
      return {
        ok: Boolean(res.data.ok),
        latencyMs,
        channel: res.data.channel,
      };
    }
    return {
      ok: false,
      latencyMs,
      channel: this.getResolvedChannel(),
      error: res.error.message,
    };
  }

  /**
   * Sonda real no destructiva para paneles de diagnóstico:
   * Fuerza `discover(true)` -> `healthCheck()` -> `getStatus()` sin lanzar excepciones.
   */
  async probeDiagnostics(): Promise<OnePiceBridgeDiagnosticsReport> {
    const probeStartedAt = Date.now();
    const probedAt = new Date(probeStartedAt).toISOString();

    const discRes = await this.safeCall(() => this.discover(true));
    if (!discRes.ok) {
      return {
        connected: false,
        probeLatencyMs: Math.max(0, Date.now() - probeStartedAt),
        probedAt,
        discovery: null,
        health: null,
        status: null,
        telemetry: this.getTelemetry(),
      };
    }

    const healthRes = await this.safeCall(() => this.healthCheck());
    if (!healthRes.ok) {
      return {
        connected: false,
        probeLatencyMs: Math.max(0, Date.now() - probeStartedAt),
        probedAt,
        discovery: discRes.data,
        health: null,
        status: null,
        telemetry: this.getTelemetry(),
      };
    }

    const statusRes = await this.safeCall(() => this.getStatus());
    const probeLatencyMs = Math.max(0, Date.now() - probeStartedAt);
    const connected = statusRes.ok && Boolean(healthRes.data.ok);

    return {
      connected,
      probeLatencyMs,
      probedAt,
      discovery: discRes.data,
      health: healthRes.data,
      status: statusRes.ok ? statusRes.data : null,
      telemetry: this.getTelemetry(),
    };
  }

  /**
   * Prueba real de transmisión bidireccional (`discover` -> `sync.pushBatch` -> `sync.pullBatch`):
   * Envía un registro único real con marca de tiempo y verifica su lectura real desde el almacén de TITÁN.
   */
  async runSyncTransmissionTest(
    options: { label?: string; resource?: string } = {}
  ): Promise<OnePiceSyncTransmissionTestResult> {
    const startedAtMs = Date.now();
    const sentAt = new Date(startedAtMs).toISOString();
    const nonce = Math.random().toString(36).slice(2, 7);
    const recordId = `bridge-probe-${startedAtMs.toString(36)}-${nonce}`;
    const resource = options.resource?.trim() || 'diagnostics-probe';

    const discRes = await this.safeCall(() => this.discover(true));
    if (!discRes.ok) {
      return {
        ok: false,
        transportMode: 'local-fallback',
        usedFallback: true,
        recordId,
        resource,
        sentAt,
        roundTripLatencyMs: Math.max(0, Date.now() - startedAtMs),
        pushSeq: null,
        pullMatchedRecord: null,
        verifiedRoundTrip: false,
        bridgeStoreRecordsCount: this.telemetry.bridgeStoreRecordsCount,
        error: discRes.error.message,
        telemetry: this.getTelemetry(),
      };
    }

    const pushRes = await this.safeCall(() =>
      this.pushBatch([
        {
          id: recordId,
          resource,
          version: 1,
          updatedAtMs: startedAtMs,
          payload: {
            kind: 'diagnostics-roundtrip',
            sentAt,
            nonce,
            clientId: this.clientId,
            channel: this.getResolvedChannel(),
            label: options.label?.trim() || 'Prueba real pushBatch + pullBatch',
          },
        },
      ])
    );

    if (!pushRes.ok) {
      return {
        ok: false,
        transportMode: 'local-fallback',
        usedFallback: true,
        recordId,
        resource,
        sentAt,
        roundTripLatencyMs: Math.max(0, Date.now() - startedAtMs),
        pushSeq: null,
        pullMatchedRecord: null,
        verifiedRoundTrip: false,
        bridgeStoreRecordsCount: this.telemetry.bridgeStoreRecordsCount,
        error: pushRes.error.message,
        telemetry: this.getTelemetry(),
      };
    }

    const pushSeq = pushRes.data.lastSeq;
    const pullRes = await this.safeCall(() =>
      this.pullBatch({
        resource,
        sinceSeq: Math.max(0, pushSeq - 1),
        limit: 20,
      })
    );

    if (!pullRes.ok) {
      return {
        ok: false,
        transportMode: 'local-fallback',
        usedFallback: true,
        recordId,
        resource,
        sentAt,
        roundTripLatencyMs: Math.max(0, Date.now() - startedAtMs),
        pushSeq,
        pullMatchedRecord: null,
        verifiedRoundTrip: false,
        bridgeStoreRecordsCount: this.telemetry.bridgeStoreRecordsCount,
        error: pullRes.error.message,
        telemetry: this.getTelemetry(),
      };
    }

    const matched = pullRes.data.records.find((rec) => rec.id === recordId) ?? null;
    const verifiedRoundTrip =
      pushRes.data.acknowledgedIds.includes(recordId) && matched !== null;
    const roundTripLatencyMs = Math.max(0, Date.now() - startedAtMs);

    return {
      ok: verifiedRoundTrip,
      transportMode: 'http-rpc',
      usedFallback: false,
      recordId,
      resource,
      sentAt,
      roundTripLatencyMs,
      pushSeq,
      pullMatchedRecord: matched,
      verifiedRoundTrip,
      bridgeStoreRecordsCount:
        pullRes.data.bridgeStoreRecordsCount ??
        pushRes.data.bridgeStoreRecordsCount ??
        this.telemetry.bridgeStoreRecordsCount,
      error: verifiedRoundTrip
        ? null
        : `El registro "${recordId}" se envió, pero no regresó en sync.pullBatch.`,
      telemetry: this.getTelemetry(),
    };
  }
}

export function createOnePiceBridgeClient(
  options: OnePiceBridgeClientOptions
): OnePiceBridgeClient {
  return new OnePiceBridgeClient(options);
}
