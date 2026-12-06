import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import type {
  BoardSnapshot,
  ExecutionMode,
  TitanInvocationOptions,
} from '../hybrid-board-module/core/boardTypes.ts';
import type {
  TitanDepartmentPlanOptions,
  TitanDepartmentPlanResult,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanFunctionMetadata,
  TitanPerformanceMetricsReport,
  TitanRouteRequest,
  TitanRouteResult,
  TitanWorkflowOptions,
  TitanWorkflowResult,
} from '../titan/titanTypes.ts';

/**
 * PUERTO / PUENTE HTTP-RPC DE TITÁN PARA CLIENTES ONE PICE
 * (src/server/titanHttpRpcBridge.ts)
 *
 * Expone:
 *   - GET /.well-known/titan-bridge       (descubrimiento de servicio y métodos)
 *   - POST /api/titan/bridge/rpc          (JSON-RPC 2.0 sobre HTTP con soporte CORS y X-Titan-*)
 *
 * Métodos RPC soportados:
 *   - health.check
 *   - runtime.capabilities
 *   - runtime.status
 *   - sync.pushBatch
 *   - sync.pullBatch
 *   - tasks.execute
 */

export const TITAN_BRIDGE_METHODS = [
  'health.check',
  'runtime.capabilities',
  'runtime.status',
  'sync.pushBatch',
  'sync.pullBatch',
  'tasks.execute',
] as const;

export type TitanBridgeMethod = (typeof TITAN_BRIDGE_METHODS)[number];
export type TitanBridgeChannel = 'lan' | 'cloud';

export interface TitanBridgeCorePort {
  listFunctions(): TitanFunctionMetadata[];
  runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>>;
  runWithBoardPolicy?<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K],
    invokeOpts?: TitanInvocationOptions
  ): Promise<{
    execution: TitanExecutionResult<K>;
    executedIn: ExecutionMode;
    fromCache: boolean;
    usedFallback: boolean;
  }>;
  routeAndRun(request: TitanRouteRequest): Promise<TitanRouteResult>;
  runWorkflow(options: TitanWorkflowOptions): Promise<TitanWorkflowResult>;
  planByDepartments(
    goal: string,
    options?: TitanDepartmentPlanOptions
  ): Promise<TitanDepartmentPlanResult>;
  getPerformanceMetrics(): TitanPerformanceMetricsReport;
  getBoardSnapshot(): BoardSnapshot | undefined;
}

export interface TitanSyncRecordInput {
  id: string;
  resource: string;
  payload: unknown;
  version?: number;
  updatedAtMs?: number;
  checksum?: string;
}

export interface StoredTitanSyncRecord {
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

export interface TitanSyncConflict {
  id: string;
  reason: string;
  existingSeq: number;
  existingVersion: number;
}

export interface TitanHttpRpcBridgeOptions {
  titanCore: TitanBridgeCorePort;
  fallbackBoardSnapshot?: () => BoardSnapshot;
  nodeId?: string;
  version?: string;
  channel?: TitanBridgeChannel;
  rpcEndpoint?: string;
  /** Token Bearer opcional (por defecto lee `process.env.TITAN_BRIDGE_TOKEN`; vacío = acceso abierto local). */
  authToken?: string;
  storageFilePath?: string;
  maxStoredRecords?: number;
  mediaAdaptersStatus?: {
    imageConfigured: boolean;
    musicConfigured: boolean;
  };
}

export interface JsonRpcRequestEnvelope {
  jsonrpc: '2.0';
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponseEnvelope = JsonRpcSuccessResponse | JsonRpcErrorResponse;

const DEFAULT_MAX_RECORDS = 1000;
const MAX_PUSH_BATCH_SIZE = 100;
const MAX_PULL_LIMIT = 200;
const MAX_RECORD_BYTES = 65536;
const SAFE_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const SAFE_RESOURCE_RE = /^[a-zA-Z0-9._:-]{1,64}$/;
const INTERNAL_MSG_SANITIZE_RE =
  /\b(?:(?:src|examples)\/[a-zA-Z0-9_./-]+|server\.ts|process\.env|GEMINI_API_KEY|TITAN_BRIDGE_TOKEN|\.env)\b/gi;
const SERVER_PATH_SANITIZE_RE =
  /(?:\/(?:app|tmp|var|etc|home|Users|usr|opt)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+)/g;

function sanitizeErrorMessage(raw: unknown, fallback: string): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : fallback;
  const clean = msg
    .replace(INTERNAL_MSG_SANITIZE_RE, '[recurso-interno]')
    .replace(SERVER_PATH_SANITIZE_RE, '[ruta]')
    .trim();
  return clean.slice(0, 260) || fallback;
}

export function validateBearerToken(
  authorizationHeader: string | undefined,
  expectedToken: string
): boolean {
  const cleanExpected = expectedToken.trim();
  if (!cleanExpected) return true;
  if (typeof authorizationHeader !== 'string') return false;
  const match = authorizationHeader.trim().match(/^Bearer\s+(\S+)$/i);
  if (!match) return false;
  const provided = match[1];
  const expectedDigest = crypto.createHash('sha256').update(cleanExpected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveDefaultNodeId(): string {
  const fromEnv = process.env.TITAN_BRIDGE_NODE_ID?.trim();
  if (fromEnv && SAFE_ID_RE.test(fromEnv)) {
    return fromEnv;
  }
  const hostSlug = os
    .hostname()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `titan-node-${hostSlug || 'local'}`;
}

function resolveDefaultChannel(): TitanBridgeChannel {
  const fromEnv = process.env.TITAN_BRIDGE_CHANNEL?.trim().toLowerCase();
  if (fromEnv === 'lan' || fromEnv === 'cloud') {
    return fromEnv;
  }
  if (process.env.K_SERVICE || process.env.CLOUD_RUN_JOB) {
    return 'cloud';
  }
  return 'lan';
}

function computePayloadHash(payload: unknown): string {
  const serialized = JSON.stringify(payload ?? null) ?? 'null';
  return crypto.createHash('sha256').update(serialized).digest('hex').slice(0, 16);
}

interface PersistedSyncSnapshot {
  lastSeq: number;
  records: StoredTitanSyncRecord[];
}

class TitanBridgeSyncStore {
  private readonly filePath: string;
  private readonly maxRecords: number;
  private lastSeq = 0;
  private readonly recordsById = new Map<string, StoredTitanSyncRecord>();
  private persistent = false;

  constructor(storageFilePath?: string, maxRecords = DEFAULT_MAX_RECORDS) {
    const baseDir = path.resolve(process.cwd(), '.titan-bridge');
    this.filePath = storageFilePath
      ? path.resolve(storageFilePath)
      : path.join(baseDir, 'sync-store.json');
    this.maxRecords = Math.max(32, maxRecords);
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.persistent = true;
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedSyncSnapshot>;
      if (parsed && Array.isArray(parsed.records)) {
        let maxLoadedSeq = typeof parsed.lastSeq === 'number' && parsed.lastSeq >= 0 ? parsed.lastSeq : 0;
        for (const rec of parsed.records) {
          if (
            rec &&
            typeof rec.id === 'string' &&
            typeof rec.resource === 'string' &&
            typeof rec.seq === 'number'
          ) {
            this.recordsById.set(rec.id, rec);
            if (rec.seq > maxLoadedSeq) maxLoadedSeq = rec.seq;
          }
        }
        this.lastSeq = maxLoadedSeq;
      }
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
  }

  private persistToDisk(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const snapshot: PersistedSyncSnapshot = {
        lastSeq: this.lastSeq,
        records: this.getAllSorted(),
      };
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
  }

  private getAllSorted(): StoredTitanSyncRecord[] {
    return Array.from(this.recordsById.values()).sort((a, b) => a.seq - b.seq);
  }

  private trimIfNeeded(): void {
    if (this.recordsById.size <= this.maxRecords) return;
    const sorted = this.getAllSorted();
    const removeCount = this.recordsById.size - this.maxRecords;
    for (let i = 0; i < removeCount; i += 1) {
      const item = sorted[i];
      if (item) {
        this.recordsById.delete(item.id);
      }
    }
  }

  pushBatch(
    rawRecords: unknown[],
    meta: { clientId: string; channel: string }
  ): {
    acknowledgedIds: string[];
    rejectedIds: string[];
    conflicts: TitanSyncConflict[];
    insertedCount: number;
    updatedCount: number;
    deduplicatedCount: number;
    pushedCount: number;
    lastSeq: number;
    serverTimeMs: number;
  } {
    const serverTimeMs = Date.now();
    const nowIso = new Date(serverTimeMs).toISOString();
    const acknowledgedIds: string[] = [];
    const rejectedIds: string[] = [];
    const conflicts: TitanSyncConflict[] = [];
    let insertedCount = 0;
    let updatedCount = 0;
    let deduplicatedCount = 0;
    let mutated = false;

    for (const raw of rawRecords) {
      if (!isPlainObject(raw)) {
        throw new Error('Cada registro en "records" debe ser un objeto válido.');
      }

      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const resource = typeof raw.resource === 'string' ? raw.resource.trim() : '';
      if (!SAFE_ID_RE.test(id)) {
        throw new Error('Cada registro requiere un campo "id" alfanumérico válido (1-128 caracteres).');
      }
      if (!SAFE_RESOURCE_RE.test(resource)) {
        throw new Error(
          `El registro "${id}" requiere un campo "resource" válido (1-64 caracteres seguros).`
        );
      }

      const payload = raw.payload === undefined ? null : raw.payload;
      const serializedPayload = JSON.stringify(payload);
      if (serializedPayload === undefined || Buffer.byteLength(serializedPayload, 'utf8') > MAX_RECORD_BYTES) {
        throw new Error(`El payload del registro "${id}" excede el tamaño máximo permitido (64 KB).`);
      }

      const incomingVersion =
        typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version >= 0
          ? Math.floor(raw.version)
          : undefined;
      const incomingUpdatedAtMs =
        typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) && raw.updatedAtMs >= 0
          ? raw.updatedAtMs
          : undefined;

      const payloadHash = computePayloadHash(payload);
      const existing = this.recordsById.get(id);

      if (!existing) {
        this.lastSeq += 1;
        this.recordsById.set(id, {
          seq: this.lastSeq,
          id,
          resource,
          version: incomingVersion ?? 1,
          updatedAtMs: incomingUpdatedAtMs ?? serverTimeMs,
          payloadHash,
          payload,
          clientId: meta.clientId,
          channel: meta.channel,
          receivedAt: nowIso,
        });
        acknowledgedIds.push(id);
        insertedCount += 1;
        mutated = true;
        continue;
      }

      // Si el recurso difiere para el mismo ID, rechazamos la sobrescritura ciega.
      if (existing.resource !== resource) {
        rejectedIds.push(id);
        conflicts.push({
          id,
          reason: `Conflicto de recurso: "${id}" pertenece a "${existing.resource}", no a "${resource}".`,
          existingSeq: existing.seq,
          existingVersion: existing.version,
        });
        continue;
      }

      // Idempotencia: mismo payloadHash y versión no mayor -> se reconoce sin duplicar ni sobrescribir.
      if (
        existing.payloadHash === payloadHash &&
        (incomingVersion === undefined || incomingVersion <= existing.version)
      ) {
        acknowledgedIds.push(id);
        deduplicatedCount += 1;
        continue;
      }

      // Control estricto de versión/marca temporal para evitar sobrescrituras ciegas.
      const hasNewerVersion =
        incomingVersion !== undefined && incomingVersion > existing.version;
      const hasNewerTimestampOnly =
        incomingVersion === undefined &&
        incomingUpdatedAtMs !== undefined &&
        incomingUpdatedAtMs > existing.updatedAtMs;

      if (hasNewerVersion || hasNewerTimestampOnly) {
        this.lastSeq += 1;
        this.recordsById.set(id, {
          seq: this.lastSeq,
          id,
          resource,
          version: incomingVersion ?? existing.version + 1,
          updatedAtMs: incomingUpdatedAtMs ?? serverTimeMs,
          payloadHash,
          payload,
          clientId: meta.clientId,
          channel: meta.channel,
          receivedAt: nowIso,
        });
        acknowledgedIds.push(id);
        updatedCount += 1;
        mutated = true;
      } else {
        rejectedIds.push(id);
        conflicts.push({
          id,
          reason:
            incomingVersion !== undefined
              ? `Versión obsoleta (${incomingVersion} <= ${existing.version}); requiere versión mayor.`
              : 'Cambio sin versión o timestamp posterior; sobrescritura rechazada.',
          existingSeq: existing.seq,
          existingVersion: existing.version,
        });
      }
    }

    if (mutated) {
      this.trimIfNeeded();
      this.persistToDisk();
    }

    return {
      acknowledgedIds,
      rejectedIds,
      conflicts,
      insertedCount,
      updatedCount,
      deduplicatedCount,
      pushedCount: insertedCount + updatedCount,
      lastSeq: this.lastSeq,
      serverTimeMs,
    };
  }

  pullBatch(params: {
    resource?: string;
    sinceSeq?: number;
    limit?: number;
    excludeClientId?: string;
  }): {
    records: StoredTitanSyncRecord[];
    nextCursor: number;
    lastSeq: number;
    hasMore: boolean;
    serverTimeMs: number;
  } {
    const sinceSeq = Math.max(0, Math.floor(params.sinceSeq ?? 0));
    const limit = Math.max(1, Math.min(MAX_PULL_LIMIT, Math.floor(params.limit ?? 50)));

    const filtered = this.getAllSorted().filter((rec) => {
      if (rec.seq <= sinceSeq) return false;
      if (params.resource && rec.resource !== params.resource) return false;
      if (params.excludeClientId && rec.clientId === params.excludeClientId) return false;
      return true;
    });

    const slice = filtered.slice(0, limit);
    const hasMore = filtered.length > slice.length;
    const nextCursor =
      slice.length > 0 ? slice[slice.length - 1].seq : Math.max(sinceSeq, this.lastSeq);

    return {
      records: slice,
      nextCursor,
      lastSeq: this.lastSeq,
      hasMore,
      serverTimeMs: Date.now(),
    };
  }

  getSummary(): {
    totalRecords: number;
    lastSeq: number;
    persistent: boolean;
    byResource: Record<string, number>;
  } {
    const byResource: Record<string, number> = {};
    for (const rec of this.recordsById.values()) {
      byResource[rec.resource] = (byResource[rec.resource] ?? 0) + 1;
    }
    return {
      totalRecords: this.recordsById.size,
      lastSeq: this.lastSeq,
      persistent: this.persistent,
      byResource,
    };
  }
}

export class JsonRpcParamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonRpcParamError';
  }
}

function isValidTitanFunctionId(value: unknown): value is TitanFunctionId {
  return (
    value === 'one_pice' ||
    value === 'crear_imagenes' ||
    value === 'crear_musica' ||
    value === 'canvas'
  );
}

export interface TitanBridgeRequestContext {
  clientId?: string;
  channelHeader?: string;
  authorization?: string;
}

export function createTitanHttpRpcBridge(options: TitanHttpRpcBridgeOptions) {
  const startedAtMs = Date.now();
  const nodeId = options.nodeId?.trim() || resolveDefaultNodeId();
  const version = options.version?.trim() || '1.0.0';
  const channel: TitanBridgeChannel = options.channel ?? resolveDefaultChannel();
  const rpcEndpoint = options.rpcEndpoint?.trim() || '/api/titan/bridge/rpc';
  const rawAuthToken =
    options.authToken !== undefined ? options.authToken : process.env.TITAN_BRIDGE_TOKEN;
  const configuredAuthToken =
    typeof rawAuthToken === 'string' && rawAuthToken.trim().length > 0
      ? rawAuthToken.trim()
      : undefined;
  const syncStore = new TitanBridgeSyncStore(options.storageFilePath, options.maxStoredRecords);

  const UI_DIAGNOSTICS_CLIENT_ID = 'one-pice-ui-diagnostics';

  const transmissionStats = {
    discoveryRequestsTotal: 0,
    rpcRequestsTotal: 0,
    rpcSuccessTotal: 0,
    rpcErrorsTotal: 0,
    externalRpcRequestsTotal: 0,
    bytesReceivedTotal: 0,
    bytesSentTotal: 0,
    lastRpcAt: null as string | null,
    lastMethod: null as string | null,
    lastClientId: null as string | null,
    lastChannel: null as string | null,
    lastExternalRpcAt: null as string | null,
    lastExternalClientId: null as string | null,
    lastExternalChannel: null as string | null,
  };

  function getTransmissionSnapshot() {
    return {
      discoveryRequestsTotal: transmissionStats.discoveryRequestsTotal,
      rpcRequestsTotal: transmissionStats.rpcRequestsTotal,
      rpcSuccessTotal: transmissionStats.rpcSuccessTotal,
      rpcErrorsTotal: transmissionStats.rpcErrorsTotal,
      externalRpcRequestsTotal: transmissionStats.externalRpcRequestsTotal,
      bytesReceivedTotal: transmissionStats.bytesReceivedTotal,
      bytesSentTotal: transmissionStats.bytesSentTotal,
      lastRpcAt: transmissionStats.lastRpcAt,
      lastMethod: transmissionStats.lastMethod,
      lastClientId: transmissionStats.lastClientId,
      lastChannel: transmissionStats.lastChannel,
      lastExternalRpcAt: transmissionStats.lastExternalRpcAt,
      lastExternalClientId: transmissionStats.lastExternalClientId,
      lastExternalChannel: transmissionStats.lastExternalChannel,
    };
  }

  function getDiscoveryDocument() {
    transmissionStats.discoveryRequestsTotal += 1;
    const boardSnap = options.titanCore.getBoardSnapshot() ?? options.fallbackBoardSnapshot?.();
    return {
      service: 'titan-bridge' as const,
      titan: true,
      vendor: 'TITAN' as const,
      nodeId,
      version,
      protocol: 'http-rpc' as const,
      rpcEndpoint,
      channel,
      authRequired: Boolean(configuredAuthToken),
      methods: [...TITAN_BRIDGE_METHODS],
      profile: boardSnap?.activeProfile ?? 'tier1_integrated_local',
      timestamp: new Date().toISOString(),
    };
  }

  async function executeMethod(
    method: string,
    params: Record<string, unknown>,
    ctx: TitanBridgeRequestContext = {}
  ): Promise<unknown> {
    const clientId =
      ctx.clientId && SAFE_ID_RE.test(ctx.clientId) ? ctx.clientId : 'one-pice-client';
    const reqChannel =
      ctx.channelHeader && SAFE_RESOURCE_RE.test(ctx.channelHeader)
        ? ctx.channelHeader
        : channel;

    switch (method) {
      case 'health.check': {
        const metrics = options.titanCore.getPerformanceMetrics();
        const boardSnap = options.titanCore.getBoardSnapshot() ?? options.fallbackBoardSnapshot?.();
        const syncSummary = syncStore.getSummary();
        return {
          ok: true,
          status: 'alive',
          service: 'titan-bridge',
          vendor: 'TITAN',
          nodeId,
          version,
          channel,
          uptimeMs: Math.max(0, Date.now() - startedAtMs),
          timestamp: new Date().toISOString(),
          titanCore: {
            system: metrics.system,
            functions: options.titanCore.listFunctions().map((fn) => fn.id),
            totalRuns: metrics.totalRuns,
            totalRemoteRuns: metrics.totalRemoteRuns ?? 0,
            totalLocalFallbacks: metrics.totalLocalFallbacks ?? 0,
            totalFallbacks: metrics.totalFallbacks,
            totalErrors: metrics.totalErrors,
            avgLatencyMs: metrics.avgLatencyMs,
          },
          syncQueue: {
            boardPendingSyncCount: boardSnap?.pendingSyncCount ?? 0,
            bridgeStoreRecordsCount: syncSummary.totalRecords,
            lastSeq: syncSummary.lastSeq,
          },
          transmission: getTransmissionSnapshot(),
          ...(boardSnap ? { boardProfile: boardSnap.activeProfile } : {}),
        };
      }

      case 'runtime.capabilities': {
        const functions = options.titanCore.listFunctions();
        return {
          system: 'TITÁN',
          nodeId,
          version,
          protocol: 'http-rpc',
          channel,
          methods: [...TITAN_BRIDGE_METHODS],
          functions: functions.map((fn) => fn.id),
          functionCatalog: functions,
          capabilities: {
            onePiceDialogue: true,
            onePiceCoordinate: true,
            imageGeneration: true,
            musicGeneration: true,
            canvasArtifacts: true,
            departmentPlanner: true,
            coordinatedWorkflows: true,
            stateAndDialogueSync: true,
            hybridBoardPolicy: true,
            offlineDeterministicFallback: true,
          },
          sync: {
            maxBatchSize: MAX_PUSH_BATCH_SIZE,
            maxPullLimit: MAX_PULL_LIMIT,
            conflictControl: 'version-and-timestamp',
            deduplication: 'id+payloadHash',
          },
          ...(options.mediaAdaptersStatus ? { mediaAdapters: options.mediaAdaptersStatus } : {}),
        };
      }

      case 'runtime.status': {
        const metrics = options.titanCore.getPerformanceMetrics();
        const boardSnapshot =
          options.titanCore.getBoardSnapshot() ?? options.fallbackBoardSnapshot?.();
        const syncSummary = syncStore.getSummary();
        return {
          nodeId,
          version,
          channel,
          uptimeMs: Math.max(0, Date.now() - startedAtMs),
          timestamp: new Date().toISOString(),
          metrics,
          board: boardSnapshot ?? null,
          syncQueue: {
            boardPendingSyncCount: boardSnapshot?.pendingSyncCount ?? 0,
            bridgeStoreRecordsCount: syncSummary.totalRecords,
            lastSeq: syncSummary.lastSeq,
            persistent: syncSummary.persistent,
            byResource: syncSummary.byResource,
          },
          transmission: getTransmissionSnapshot(),
        };
      }

      case 'sync.pushBatch': {
        const rawRecords = params.records;
        if (!Array.isArray(rawRecords)) {
          throw new JsonRpcParamError(
            'El parámetro "records" es obligatorio y debe ser un arreglo.'
          );
        }
        if (rawRecords.length > MAX_PUSH_BATCH_SIZE) {
          throw new JsonRpcParamError(
            `El tamaño de lote máximo en sync.pushBatch es ${MAX_PUSH_BATCH_SIZE} registros.`
          );
        }
        const effectiveClientId =
          typeof params.clientId === 'string' && SAFE_ID_RE.test(params.clientId.trim())
            ? params.clientId.trim()
            : clientId;
        try {
          const pushResult = syncStore.pushBatch(rawRecords, {
            clientId: effectiveClientId,
            channel: reqChannel,
          });
          return {
            ...pushResult,
            bridgeStoreRecordsCount: syncStore.getSummary().totalRecords,
            transmission: getTransmissionSnapshot(),
          };
        } catch (err) {
          throw new JsonRpcParamError(
            err instanceof Error ? err.message : 'Registro de sincronización inválido.'
          );
        }
      }

      case 'sync.pullBatch': {
        const resource =
          typeof params.resource === 'string' && params.resource.trim().length > 0
            ? params.resource.trim()
            : undefined;
        if (resource && !SAFE_RESOURCE_RE.test(resource)) {
          throw new JsonRpcParamError('El parámetro "resource" contiene caracteres no válidos.');
        }

        const rawCursor = params.sinceSeq ?? params.cursor;
        let sinceSeq = 0;
        if (rawCursor !== undefined && rawCursor !== null && rawCursor !== '') {
          const parsed = typeof rawCursor === 'number' ? rawCursor : Number(rawCursor);
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new JsonRpcParamError(
              'El parámetro "sinceSeq"/"cursor" debe ser un número entero mayor o igual a 0.'
            );
          }
          sinceSeq = parsed;
        }

        let limit = 50;
        if (params.limit !== undefined) {
          if (typeof params.limit !== 'number' || !Number.isFinite(params.limit) || params.limit < 1) {
            throw new JsonRpcParamError('El parámetro "limit" debe ser un número positivo.');
          }
          limit = params.limit;
        }

        const excludeClientId =
          typeof params.excludeClientId === 'string' && SAFE_ID_RE.test(params.excludeClientId.trim())
            ? params.excludeClientId.trim()
            : undefined;

        const pullResult = syncStore.pullBatch({
          resource,
          sinceSeq,
          limit,
          excludeClientId,
        });
        return {
          ...pullResult,
          bridgeStoreRecordsCount: syncStore.getSummary().totalRecords,
          transmission: getTransmissionSnapshot(),
        };
      }

      case 'tasks.execute': {
        const execStartedAt = Date.now();
        const taskId =
          typeof params.taskId === 'string' && SAFE_ID_RE.test(params.taskId.trim())
            ? params.taskId.trim()
            : `rpc-task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

        const rawTask = isPlainObject(params.task) ? params.task : params;
        const requestedKind =
          typeof rawTask.kind === 'string' ? rawTask.kind.trim().toLowerCase() : '';
        const functionId = rawTask.functionId;
        const useBoardPolicy = rawTask.useBoardPolicy !== false;

        // 1. Ejecución directa de una de las 4 funciones de TITÁN (`one_pice`, `crear_imagenes`, `crear_musica`, `canvas`)
        if (isValidTitanFunctionId(functionId)) {
          const baseInput = isPlainObject(rawTask.input) ? { ...rawTask.input } : {};
          if (
            typeof baseInput.prompt !== 'string' &&
            typeof rawTask.prompt === 'string' &&
            rawTask.prompt.trim().length > 0
          ) {
            baseInput.prompt = rawTask.prompt;
          }
          if (typeof baseInput.source !== 'string') {
            baseInput.source = `http-rpc:${clientId}`;
          }

          if (useBoardPolicy && options.titanCore.runWithBoardPolicy) {
            const invokeOpts = isPlainObject(rawTask.invokeOptions)
              ? (rawTask.invokeOptions as TitanInvocationOptions)
              : undefined;
            const bridged = await options.titanCore.runWithBoardPolicy(
              functionId,
              baseInput as TitanFunctionInputMap[typeof functionId],
              invokeOpts
            );
            const effectiveFallback = bridged.usedFallback || bridged.execution.trace.fallbackUsed;
            return {
              taskId,
              ok: true,
              kind: 'function',
              functionId,
              executedIn: bridged.executedIn,
              fromCache: bridged.fromCache,
              usedFallback: effectiveFallback,
              origin: bridged.execution.trace.origin ?? (effectiveFallback ? 'local-fallback' : 'remote-adapter'),
              latencyMs: Math.max(0, Date.now() - execStartedAt),
              result: bridged.execution,
              serverTimeMs: Date.now(),
            };
          }

          const execution = await options.titanCore.runTitanFunction(
            functionId,
            baseInput as TitanFunctionInputMap[typeof functionId]
          );
          return {
            taskId,
            ok: true,
            kind: 'function',
            functionId,
            executedIn: 'local' as const,
            fromCache: false,
            usedFallback: execution.trace.fallbackUsed,
            origin:
              execution.trace.origin ??
              (execution.trace.fallbackUsed ? 'local-fallback' : 'remote-adapter'),
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: execution,
            serverTimeMs: Date.now(),
          };
        }

        // 2. Atajos compatibles con peticiones de diálogo / coordinación de ONE PICE
        if (requestedKind === 'dialogue' || isPlainObject(rawTask.dialogue)) {
          const dialoguePayload = isPlainObject(rawTask.dialogue) ? rawTask.dialogue : rawTask;
          const execution = await options.titanCore.runTitanFunction('one_pice', {
            mode: 'dialogue',
            dialogue: dialoguePayload as unknown as TitanFunctionInputMap['one_pice']['dialogue'],
            source: `http-rpc:${clientId}`,
          });
          return {
            taskId,
            ok: true,
            kind: 'dialogue',
            functionId: 'one_pice' as const,
            executedIn: 'local' as const,
            fromCache: false,
            usedFallback: execution.trace.fallbackUsed,
            origin: execution.trace.origin ?? 'local-fallback',
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: execution,
            serverTimeMs: Date.now(),
          };
        }

        if (requestedKind === 'coordinate' || isPlainObject(rawTask.coordination)) {
          const coordPayload = isPlainObject(rawTask.coordination) ? rawTask.coordination : rawTask;
          const execution = await options.titanCore.runTitanFunction('one_pice', {
            mode: 'coordinate',
            coordination:
              coordPayload as unknown as TitanFunctionInputMap['one_pice']['coordination'],
            source: `http-rpc:${clientId}`,
          });
          return {
            taskId,
            ok: true,
            kind: 'coordinate',
            functionId: 'one_pice' as const,
            executedIn: 'local' as const,
            fromCache: false,
            usedFallback: execution.trace.fallbackUsed,
            origin: execution.trace.origin ?? 'local-fallback',
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: execution,
            serverTimeMs: Date.now(),
          };
        }

        // 3. Planificación por departamentos
        if (requestedKind === 'plan') {
          const goal =
            typeof rawTask.goal === 'string' && rawTask.goal.trim().length > 0
              ? rawTask.goal.trim()
              : typeof rawTask.prompt === 'string' && rawTask.prompt.trim().length > 0
                ? rawTask.prompt.trim()
                : '';
          if (!goal) {
            throw new JsonRpcParamError(
              'La tarea de tipo "plan" requiere un campo "goal" o "prompt" no vacío.'
            );
          }
          const planOpts = isPlainObject(rawTask.options)
            ? (rawTask.options as TitanDepartmentPlanOptions)
            : {};
          const planResult = await options.titanCore.planByDepartments(goal, planOpts);
          return {
            taskId,
            ok: true,
            kind: 'plan',
            usedFallback: planResult.usedFallback,
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: planResult,
            serverTimeMs: Date.now(),
          };
        }

        // 4. Workflow coordinado multi-función
        if (requestedKind === 'workflow') {
          const goal =
            typeof rawTask.goal === 'string' && rawTask.goal.trim().length > 0
              ? rawTask.goal.trim()
              : typeof rawTask.prompt === 'string' && rawTask.prompt.trim().length > 0
                ? rawTask.prompt.trim()
                : '';
          if (!goal) {
            throw new JsonRpcParamError(
              'La tarea de tipo "workflow" requiere un campo "goal" o "prompt" no vacío.'
            );
          }
          const wfResult = await options.titanCore.runWorkflow({
            goal,
            sessionId: typeof rawTask.sessionId === 'string' ? rawTask.sessionId : undefined,
            steps: Array.isArray(rawTask.steps) ? (rawTask.steps as TitanWorkflowOptions['steps']) : undefined,
            forceFallback: Boolean(rawTask.forceFallback),
            allowRemoteOffload:
              typeof rawTask.allowRemoteOffload === 'boolean'
                ? rawTask.allowRemoteOffload
                : undefined,
            timeoutMs: typeof rawTask.timeoutMs === 'number' ? rawTask.timeoutMs : undefined,
            useBoardPolicy,
          });
          return {
            taskId,
            ok: true,
            kind: 'workflow',
            usedFallback: wfResult.usedFallback,
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: wfResult,
            serverTimeMs: Date.now(),
          };
        }

        // 5. Enrutamiento inteligente de TITÁN (`route` o `prompt` directo)
        const routePrompt =
          typeof rawTask.prompt === 'string' && rawTask.prompt.trim().length > 0
            ? rawTask.prompt.trim()
            : '';
        if (routePrompt) {
          const routeResult = await options.titanCore.routeAndRun({
            ...(rawTask as unknown as Partial<TitanRouteRequest>),
            prompt: routePrompt,
          });
          return {
            taskId,
            ok: true,
            kind: 'route',
            usedFallback: routeResult.usedFallback,
            latencyMs: Math.max(0, Date.now() - execStartedAt),
            result: routeResult,
            serverTimeMs: Date.now(),
          };
        }

        throw new JsonRpcParamError(
          'Parámetros inválidos en tasks.execute: indica "functionId" válido, "dialogue", "coordination", "plan", "workflow" o "prompt".'
        );
      }

      default:
        throw new Error(`METHOD_NOT_FOUND:${method}`);
    }
  }

  function resolveIncomingClientMeta(ctx: TitanBridgeRequestContext) {
    const resolvedClientId =
      ctx.clientId && SAFE_ID_RE.test(ctx.clientId) ? ctx.clientId : 'one-pice-client';
    const resolvedChannel =
      ctx.channelHeader && SAFE_RESOURCE_RE.test(ctx.channelHeader) ? ctx.channelHeader : channel;
    const isExternal = resolvedClientId !== UI_DIAGNOSTICS_CLIENT_ID;
    return { resolvedClientId, resolvedChannel, isExternal };
  }

  function finalizeRpcEnvelope(
    envelope: JsonRpcResponseEnvelope,
    _rawBody: unknown,
    methodName: string | null,
    ctx: TitanBridgeRequestContext
  ): JsonRpcResponseEnvelope {
    try {
      const resStr = JSON.stringify(envelope) ?? '';
      transmissionStats.bytesSentTotal += Buffer.byteLength(resStr, 'utf8');
    } catch {
      // Ignora estimación de bytes si algo no serializa
    }
    if ('error' in envelope) {
      transmissionStats.rpcErrorsTotal += 1;
    } else {
      transmissionStats.rpcSuccessTotal += 1;
    }
    const nowIso = new Date().toISOString();
    const { resolvedClientId, resolvedChannel, isExternal } = resolveIncomingClientMeta(ctx);
    transmissionStats.lastRpcAt = nowIso;
    transmissionStats.lastMethod = methodName;
    transmissionStats.lastClientId = resolvedClientId;
    transmissionStats.lastChannel = resolvedChannel;
    if (isExternal) {
      transmissionStats.lastExternalRpcAt = nowIso;
      transmissionStats.lastExternalClientId = resolvedClientId;
      transmissionStats.lastExternalChannel = resolvedChannel;
    }
    return envelope;
  }

  async function handleJsonRpcPayload(
    rawBody: unknown,
    ctx: TitanBridgeRequestContext = {}
  ): Promise<JsonRpcResponseEnvelope> {
    const nowIso = new Date().toISOString();
    const { resolvedClientId, resolvedChannel, isExternal } = resolveIncomingClientMeta(ctx);
    transmissionStats.rpcRequestsTotal += 1;
    try {
      const reqStr = JSON.stringify(rawBody ?? null) ?? '';
      transmissionStats.bytesReceivedTotal += Buffer.byteLength(reqStr, 'utf8');
    } catch {
      // Ignora estimación de bytes si algo no serializa
    }

    const rawId = isPlainObject(rawBody) ? rawBody.id : undefined;
    const validId =
      typeof rawId === 'string' || typeof rawId === 'number' || rawId === null ? rawId : null;

    if (configuredAuthToken && !validateBearerToken(ctx.authorization, configuredAuthToken)) {
      const unauthEnvelope: JsonRpcErrorResponse = {
        jsonrpc: '2.0',
        id: validId,
        error: {
          code: -32001,
          message: 'Unauthorized: token Bearer requerido o inválido para el puente RPC.',
        },
      };
      try {
        const resStr = JSON.stringify(unauthEnvelope) ?? '';
        transmissionStats.bytesSentTotal += Buffer.byteLength(resStr, 'utf8');
      } catch {
        // Ignora estimación de bytes
      }
      transmissionStats.rpcErrorsTotal += 1;
      return unauthEnvelope;
    }

    transmissionStats.lastRpcAt = nowIso;
    transmissionStats.lastMethod =
      isPlainObject(rawBody) && typeof rawBody.method === 'string' ? rawBody.method.trim() : null;
    transmissionStats.lastClientId = resolvedClientId;
    transmissionStats.lastChannel = resolvedChannel;
    if (isExternal) {
      transmissionStats.externalRpcRequestsTotal += 1;
      transmissionStats.lastExternalRpcAt = nowIso;
      transmissionStats.lastExternalClientId = resolvedClientId;
      transmissionStats.lastExternalChannel = resolvedChannel;
    }

    if (!isPlainObject(rawBody)) {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: 'Invalid Request: el cuerpo JSON-RPC debe ser un objeto.',
          },
        },
        rawBody,
        null,
        ctx
      );
    }

    if (rawBody.jsonrpc !== '2.0') {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          error: {
            code: -32600,
            message: 'Invalid Request: "jsonrpc" debe ser exactamente "2.0".',
          },
        },
        rawBody,
        typeof rawBody.method === 'string' ? rawBody.method : null,
        ctx
      );
    }

    if (rawId !== undefined && typeof rawId !== 'string' && typeof rawId !== 'number' && rawId !== null) {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: 'Invalid Request: "id" debe ser string, number o null.',
          },
        },
        rawBody,
        typeof rawBody.method === 'string' ? rawBody.method : null,
        ctx
      );
    }

    const method = rawBody.method;
    if (typeof method !== 'string' || method.trim().length === 0) {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          error: {
            code: -32600,
            message: 'Invalid Request: "method" debe ser una cadena no vacía.',
          },
        },
        rawBody,
        null,
        ctx
      );
    }

    const cleanMethod = method.trim();
    if (rawBody.params !== undefined && !isPlainObject(rawBody.params)) {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          error: {
            code: -32602,
            message: 'Invalid params: "params" debe ser un objeto JSON.',
          },
        },
        rawBody,
        cleanMethod,
        ctx
      );
    }

    if (!(TITAN_BRIDGE_METHODS as readonly string[]).includes(cleanMethod)) {
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          error: {
            code: -32601,
            message: `Method not found: "${cleanMethod}".`,
          },
        },
        rawBody,
        cleanMethod,
        ctx
      );
    }

    try {
      const result = await executeMethod(cleanMethod, rawBody.params ?? {}, ctx);
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          result,
        },
        rawBody,
        cleanMethod,
        ctx
      );
    } catch (error) {
      if (error instanceof JsonRpcParamError) {
        return finalizeRpcEnvelope(
          {
            jsonrpc: '2.0',
            id: validId,
            error: {
              code: -32602,
              message: sanitizeErrorMessage(error, 'Invalid params'),
            },
          },
          rawBody,
          cleanMethod,
          ctx
        );
      }
      if (error instanceof Error && error.message.startsWith('METHOD_NOT_FOUND:')) {
        return finalizeRpcEnvelope(
          {
            jsonrpc: '2.0',
            id: validId,
            error: {
              code: -32601,
              message: `Method not found: "${cleanMethod}".`,
            },
          },
          rawBody,
          cleanMethod,
          ctx
        );
      }
      return finalizeRpcEnvelope(
        {
          jsonrpc: '2.0',
          id: validId,
          error: {
            code: -32603,
            message: sanitizeErrorMessage(error, 'Internal error'),
          },
        },
        rawBody,
        cleanMethod,
        ctx
      );
    }
  }

  return {
    nodeId,
    channel,
    rpcEndpoint,
    authRequired: Boolean(configuredAuthToken),
    getDiscoveryDocument,
    handleJsonRpcPayload,
    getSyncStoreSummary: () => syncStore.getSummary(),
    getTransmissionSnapshot,
  };
}

export type TitanHttpRpcBridge = ReturnType<typeof createTitanHttpRpcBridge>;

function applyBridgeCorsHeaders(res: Response) {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Titan-Client, X-Titan-Channel, X-Requested-With'
  );
}

export function mountTitanHttpRpcBridge(app: Express, bridge: TitanHttpRpcBridge): void {
  // Descubrimiento en /.well-known/titan-bridge (abierto y con soporte CORS preflight)
  app.options('/.well-known/titan-bridge', (_req: Request, res: Response) => {
    applyBridgeCorsHeaders(res);
    res.sendStatus(204);
  });

  app.get('/.well-known/titan-bridge', (_req: Request, res: Response) => {
    applyBridgeCorsHeaders(res);
    res.json(bridge.getDiscoveryDocument());
  });

  // CORS preflight directo para /api/titan/bridge/rpc (incluyendo Authorization)
  app.options(bridge.rpcEndpoint, (_req: Request, res: Response) => {
    applyBridgeCorsHeaders(res);
    res.sendStatus(204);
  });

  // Endpoint JSON-RPC 2.0 en /api/titan/bridge/rpc (protegido por Bearer si TITAN_BRIDGE_TOKEN está activo)
  app.post(bridge.rpcEndpoint, async (req: Request, res: Response) => {
    applyBridgeCorsHeaders(res);
    const responseEnvelope = await bridge.handleJsonRpcPayload(req.body, {
      clientId: req.header('x-titan-client'),
      channelHeader: req.header('x-titan-channel'),
      authorization: req.header('authorization'),
    });
    if ('error' in responseEnvelope && responseEnvelope.error.code === -32001) {
      res.status(401).json(responseEnvelope);
      return;
    }
    res.json(responseEnvelope);
  });

  // Captura de JSON malformado en el endpoint RPC para devolver Parse Error (-32700) estándar JSON-RPC 2.0
  app.use(
    bridge.rpcEndpoint,
    (err: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (err instanceof SyntaxError) {
        applyBridgeCorsHeaders(res);
        res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: 'Parse error: JSON inválido en la petición RPC.',
          },
        });
        return;
      }
      next(err);
    }
  );
}
