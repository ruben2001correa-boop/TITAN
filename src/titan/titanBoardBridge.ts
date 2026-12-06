import {
  createHybridBoardRuntime,
  createTier1IntegratedRuntime,
  createTitanServerAdapter,
  type BoardSnapshot,
  type BoardTier,
  type ExecutionMode,
  type HybridBoardRuntime,
  type LocalHostRuntimeState,
  type NodeEndpointsTelemetry,
  type ProfileName,
  type RouteDecision,
  type ServerTransportPort,
  type TitanCorePort,
  type TitanFunctionsPort,
  type TitanInvocationOptions,
} from '../hybrid-board-module/index.ts';
import { createTitanCore } from './titanCore.ts';
import type {
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanPerformanceMetricsReport,
} from './titanTypes.ts';

export interface TitanRunnableCorePort {
  runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>>;
  getPerformanceMetrics?: () => TitanPerformanceMetricsReport;
}

export interface TitanBoardBridgeOptions {
  profileName?: ProfileName;
  tierPreset?: BoardTier;
  allowRemoteOffload?: boolean;
  serverTransport?: ServerTransportPort;
  getHostRuntimeState?: () => LocalHostRuntimeState;
}

export interface TitanBoardExecutionEnvelope<K extends TitanFunctionId> {
  execution: TitanExecutionResult<K>;
  decision: RouteDecision;
  executedIn: ExecutionMode;
  fromCache: boolean;
  usedFallback: boolean;
}

export interface TitanBoardBridge {
  runWithBoardPolicy<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K],
    invokeOpts?: TitanInvocationOptions
  ): Promise<TitanBoardExecutionEnvelope<K>>;
  probeEndpoints(bandwidthEstimateMbps?: number): Promise<NodeEndpointsTelemetry>;
  getSnapshot(): BoardSnapshot;
  getRuntime(): Pick<HybridBoardRuntime, 'profile' | 'routePolicy' | 'cacheAndFallback' | 'syncState'>;
  attachCore(core: TitanRunnableCorePort): void;
}

const DEFAULT_SAFE_HOST_STATE: LocalHostRuntimeState = {
  cpuTempC: 54,
  nvmeTempC: 42,
  cpuLoadPct: 28,
  memoryUsedPct: 45,
  frameTimeMs: 6.2,
  upsState: 'online_stable',
};

function createSafeLocalTransport(): ServerTransportPort {
  return {
    async ping() {
      return { ok: false, rttMs: 9999 };
    },
    async dispatchRpc() {
      throw new Error('Transporte remoto no configurado; activando ejecución local.');
    },
  };
}

function isRunnableCore(candidate: unknown): candidate is TitanRunnableCorePort {
  return Boolean(
    candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as TitanRunnableCorePort).runTitanFunction === 'function'
  );
}

export function createTitanBoardBridge(
  coreOrOptions?: TitanRunnableCorePort | TitanBoardBridgeOptions,
  maybeOptions: TitanBoardBridgeOptions = {}
): TitanBoardBridge {
  let activeCore: TitanRunnableCorePort | undefined = isRunnableCore(coreOrOptions)
    ? coreOrOptions
    : undefined;
  const options: TitanBoardBridgeOptions = isRunnableCore(coreOrOptions)
    ? maybeOptions
    : (coreOrOptions ?? {});

  const runtime =
    !options.profileName && !options.tierPreset
      ? createTier1IntegratedRuntime()
      : createHybridBoardRuntime({
          profileName: options.profileName,
          tierPreset: options.tierPreset,
        });

  if (!options.serverTransport) {
    runtime.routePolicy.setAllowRemoteOffload(options.allowRemoteOffload ?? false);
  } else if (typeof options.allowRemoteOffload === 'boolean') {
    runtime.routePolicy.setAllowRemoteOffload(options.allowRemoteOffload);
  }

  function resolveCore(): TitanRunnableCorePort {
    if (!activeCore) {
      activeCore = createTitanCore();
    }
    return activeCore;
  }

  const titanCorePort: TitanCorePort = {
    getEngineStatus() {
      const core = resolveCore();
      const metrics = core.getPerformanceMetrics?.();
      return {
        system: 'TITÁN',
        totalRuns: metrics?.totalRuns ?? 0,
        totalFallbacks: metrics?.totalFallbacks ?? 0,
        avgLatencyMs: metrics?.avgLatencyMs ?? 0,
      };
    },
    async executeLocalTask<T = unknown>(fnName: string, payload: unknown): Promise<T> {
      const core = resolveCore();
      const result = await core.runTitanFunction(
        fnName as TitanFunctionId,
        payload as TitanFunctionInputMap[TitanFunctionId]
      );
      return result as unknown as T;
    },
  };

  const titanFunctionsPort: TitanFunctionsPort = {
    async invokeFunction<T = unknown>(fnName: string, payload: unknown): Promise<T> {
      const core = resolveCore();
      const result = await core.runTitanFunction(
        fnName as TitanFunctionId,
        payload as TitanFunctionInputMap[TitanFunctionId]
      );
      return result as unknown as T;
    },
  };

  const serverTransport = options.serverTransport ?? createSafeLocalTransport();
  const getHostRuntimeState =
    options.getHostRuntimeState ?? (() => ({ ...DEFAULT_SAFE_HOST_STATE }));

  const adapter = createTitanServerAdapter({
    routePolicy: runtime.routePolicy,
    cacheAndFallback: runtime.cacheAndFallback,
    syncState: runtime.syncState,
    titanCore: titanCorePort,
    titanFunctions: titanFunctionsPort,
    serverTransport,
    getHostRuntimeState,
  });

  return {
    async runWithBoardPolicy<K extends TitanFunctionId>(
      functionId: K,
      input: TitanFunctionInputMap[K],
      invokeOpts: TitanInvocationOptions = {}
    ): Promise<TitanBoardExecutionEnvelope<K>> {
      const invoked = await adapter.invoke<TitanExecutionResult<K>>(functionId, input, invokeOpts);
      return {
        execution: invoked.value,
        decision: invoked.decision,
        executedIn: invoked.executedIn,
        fromCache: invoked.fromCache,
        usedFallback: invoked.usedFallback,
      };
    },

    probeEndpoints(bandwidthEstimateMbps = 25): Promise<NodeEndpointsTelemetry> {
      return adapter.probeEndpoints(bandwidthEstimateMbps);
    },

    getSnapshot(): BoardSnapshot {
      return adapter.getSnapshot();
    },

    getRuntime() {
      return {
        profile: runtime.profile,
        routePolicy: runtime.routePolicy,
        cacheAndFallback: runtime.cacheAndFallback,
        syncState: runtime.syncState,
      };
    },

    attachCore(core: TitanRunnableCorePort) {
      activeCore = core;
    },
  };
}
