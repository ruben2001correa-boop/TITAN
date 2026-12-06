import type {
  BoardSnapshot,
  EndpointHealth,
  ExecutionMode,
  LocalHostRuntimeState,
  NodeEndpointsTelemetry,
  RouteDecision,
  ServerTransportPort,
  TitanCorePort,
  TitanFunctionsPort,
  TitanInvocationOptions,
} from '../core/boardTypes.ts';
import { HybridCacheAndFallback } from '../core/cacheAndFallback.ts';
import { HybridRoutePolicy } from '../core/routePolicy.ts';
import { HybridSyncState } from '../core/syncState.ts';

export interface TitanServerAdapterDeps {
  routePolicy: HybridRoutePolicy;
  cacheAndFallback: HybridCacheAndFallback;
  syncState: HybridSyncState;
  titanCore: TitanCorePort;
  titanFunctions: TitanFunctionsPort;
  serverTransport: ServerTransportPort;
  getHostRuntimeState: () => LocalHostRuntimeState;
}

export interface TitanServerInvokeResult<T = unknown> {
  value: T;
  decision: RouteDecision;
  executedIn: ExecutionMode;
  fromCache: boolean;
  usedFallback: boolean;
  fallbackReason?: string;
}

export class TitanServerAdapter {
  private readonly deps: TitanServerAdapterDeps;
  private activeMode: ExecutionMode = 'local';
  private lastTelemetry?: NodeEndpointsTelemetry;
  private lastHostState?: LocalHostRuntimeState;
  private updatedAt: string = new Date().toISOString();

  constructor(deps: TitanServerAdapterDeps) {
    this.deps = deps;
    this.lastHostState = deps.getHostRuntimeState();
  }

  async probeEndpoints(bandwidthEstimateMbps = 25): Promise<NodeEndpointsTelemetry> {
    const checkedAt = new Date().toISOString();

    const probeTarget = async (target: 'lan' | 'cloud'): Promise<EndpointHealth> => {
      try {
        const res = await this.deps.serverTransport.ping(target);
        return {
          reachable: Boolean(res.ok),
          rttMs: Number.isFinite(res.rttMs) ? res.rttMs : 9999,
          lastCheckedAt: checkedAt,
        };
      } catch {
        return {
          reachable: false,
          rttMs: 9999,
          lastCheckedAt: checkedAt,
        };
      }
    };

    const [lan, cloud] = await Promise.all([probeTarget('lan'), probeTarget('cloud')]);

    const telemetry: NodeEndpointsTelemetry = {
      lan,
      cloud,
      bandwidthMbps: bandwidthEstimateMbps,
      checkedAt,
    };

    this.lastTelemetry = telemetry;
    this.updatedAt = checkedAt;
    return telemetry;
  }

  async invoke<T = unknown>(
    fnName: string,
    payload: unknown,
    invokeOpts: TitanInvocationOptions = {}
  ): Promise<TitanServerInvokeResult<T>> {
    const hostState = this.deps.getHostRuntimeState();
    this.lastHostState = hostState;

    const decision = this.deps.routePolicy.decideRoute(hostState, this.lastTelemetry, invokeOpts);

    if (decision.allowCache && invokeOpts.cacheKey) {
      const cached = this.deps.cacheAndFallback.get<T>(invokeOpts.cacheKey);
      if (cached.hit) {
        this.activeMode = decision.mode;
        this.updatedAt = new Date().toISOString();
        return {
          value: cached.value,
          decision,
          executedIn: decision.mode,
          fromCache: true,
          usedFallback: false,
        };
      }
    }

    let value: T;
    let executedIn: ExecutionMode = decision.mode;
    let usedFallback = false;
    let fallbackReason: string | undefined;

    if (decision.mode === 'local') {
      value = await this.deps.titanFunctions.invokeFunction<T>(fnName, payload);
      executedIn = 'local';
    } else {
      const targetMode = decision.mode;
      const remoteResult = await this.deps.cacheAndFallback.executeWithTimeoutFallback<T>(
        () =>
          this.deps.serverTransport.dispatchRpc<T>(targetMode, fnName, payload, decision.timeoutMs),
        () => this.deps.titanCore.executeLocalTask<T>(fnName, payload),
        decision.timeoutMs
      );

      value = remoteResult.value;
      if (remoteResult.usedFallback) {
        this.deps.routePolicy.recordFailure();
        this.deps.syncState.enqueue(fnName, payload);
        executedIn = 'local';
        usedFallback = true;
        fallbackReason = remoteResult.fallbackReason;
      } else {
        this.deps.routePolicy.recordSuccess();
        executedIn = targetMode;
      }
    }

    if (decision.allowCache && invokeOpts.cacheKey) {
      this.deps.cacheAndFallback.set(invokeOpts.cacheKey, value, invokeOpts.ttlMs);
    }

    this.activeMode = executedIn;
    this.updatedAt = new Date().toISOString();

    return {
      value,
      decision,
      executedIn,
      fromCache: false,
      usedFallback,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  getSnapshot(): BoardSnapshot {
    const profile = this.deps.routePolicy.getProfile();
    const cacheStats = this.deps.cacheAndFallback.getStats();
    return {
      activeMode: this.activeMode,
      activeProfile: profile.profileName,
      tierPreset: profile.tierPreset,
      hasDiscreteGpu: profile.hasDiscreteGpu,
      allowRemoteOffload: this.deps.routePolicy.getAllowRemoteOffload(),
      circuitState: this.deps.routePolicy.getCircuitState(),
      l1EntryCount: cacheStats.l1EntryCount,
      cacheHits: cacheStats.cacheHits,
      cacheMisses: cacheStats.cacheMisses,
      pendingSyncCount: this.deps.syncState.getPendingCount(),
      ...(this.lastTelemetry ? { lastTelemetry: this.lastTelemetry } : {}),
      ...(this.lastHostState ? { lastHostState: this.lastHostState } : {}),
      updatedAt: this.updatedAt,
    };
  }
}

export function createTitanServerAdapter(deps: TitanServerAdapterDeps): TitanServerAdapter {
  return new TitanServerAdapter(deps);
}
