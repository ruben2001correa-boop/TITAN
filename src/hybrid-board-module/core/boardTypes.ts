export type BoardTier = 1 | 2 | 3;

export type ExecutionMode = 'local' | 'lan' | 'cloud';

export type ProfileName =
  | 'tier1_integrated_local'
  | 'lan_fast'
  | 'cloud_internet'
  | 'tier3_discrete_local';

export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

export type UpsState =
  | 'online_stable'
  | 'battery_eco'
  | 'thermal_throttle'
  | 'offline';

export interface LocalHostRuntimeState {
  cpuTempC: number;
  nvmeTempC: number;
  cpuLoadPct: number;
  memoryUsedPct: number;
  frameTimeMs: number;
  upsState: UpsState;
}

export interface EndpointHealth {
  reachable: boolean;
  rttMs: number;
  lastCheckedAt: string;
}

export interface NodeEndpointsTelemetry {
  lan: EndpointHealth;
  cloud: EndpointHealth;
  bandwidthMbps: number;
  checkedAt: string;
}

export interface BoardProfileConfig {
  profileName: ProfileName;
  tierPreset: BoardTier;
  hasDiscreteGpu: boolean;
  frameBudgetMs: number;
  remoteTimeoutMs: number;
  allowRemoteOffload: boolean;
  maxL1Entries: number;
  cacheTtlMs: number;
}

export interface RouteDecision {
  mode: ExecutionMode;
  profile: ProfileName;
  reason: string;
  allowCache: boolean;
  timeoutMs: number;
  circuitState: CircuitBreakerState;
}

export interface TitanInvocationOptions {
  cacheKey?: string;
  bypassCache?: boolean;
  ttlMs?: number;
  preferredMode?: ExecutionMode;
  timeoutMs?: number;
  forceLocal?: boolean;
}

export interface TitanCorePort {
  getEngineStatus(): Record<string, unknown>;
  executeLocalTask<T = unknown>(fnName: string, payload: unknown): Promise<T>;
}

export interface TitanFunctionsPort {
  invokeFunction<T = unknown>(fnName: string, payload: unknown): Promise<T>;
}

export interface ServerTransportPort {
  ping(target: 'lan' | 'cloud'): Promise<{ ok: boolean; rttMs: number }>;
  dispatchRpc<T = unknown>(
    target: 'lan' | 'cloud',
    method: string,
    payload: unknown,
    timeoutMs?: number
  ): Promise<T>;
}

export interface BoardSnapshot {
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
  lastTelemetry?: NodeEndpointsTelemetry;
  lastHostState?: LocalHostRuntimeState;
  updatedAt: string;
}
