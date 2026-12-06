import hybridProfileJson from './config/hybrid.profile.json' with { type: 'json' };
import type {
  BoardProfileConfig,
  BoardTier,
  ProfileName,
} from './core/boardTypes.ts';
import { HybridCacheAndFallback } from './core/cacheAndFallback.ts';
import { HybridRoutePolicy, type RoutePolicyOptions } from './core/routePolicy.ts';
import { HybridSyncState } from './core/syncState.ts';

export interface HybridHardwareBaseline {
  cpuName: string;
  ramGb: number;
  refreshRateHz: number;
}

export interface HybridConfigDocument {
  hardwareBaseline: HybridHardwareBaseline;
  defaultProfile: ProfileName;
  profiles: Record<ProfileName, BoardProfileConfig>;
}

export const HYBRID_DEFAULT_CONFIG = hybridProfileJson as HybridConfigDocument;

export interface HybridBoardRuntimeOptions extends RoutePolicyOptions {
  profileName?: ProfileName;
  tierPreset?: BoardTier;
}

export interface HybridBoardRuntime {
  config: HybridConfigDocument;
  profile: BoardProfileConfig;
  routePolicy: HybridRoutePolicy;
  cacheAndFallback: HybridCacheAndFallback;
  syncState: HybridSyncState;
}

function resolveProfileName(options: HybridBoardRuntimeOptions = {}): ProfileName {
  if (options.profileName && HYBRID_DEFAULT_CONFIG.profiles[options.profileName]) {
    return options.profileName;
  }
  if (options.tierPreset === 1) return 'tier1_integrated_local';
  if (options.tierPreset === 2) return 'lan_fast';
  if (options.tierPreset === 3) return 'tier3_discrete_local';
  return HYBRID_DEFAULT_CONFIG.defaultProfile ?? 'tier1_integrated_local';
}

export function createHybridBoardRuntime(
  options: HybridBoardRuntimeOptions = {}
): HybridBoardRuntime {
  const chosenName = resolveProfileName(options);
  const profile: BoardProfileConfig = {
    ...HYBRID_DEFAULT_CONFIG.profiles[chosenName],
  };

  const routePolicy = new HybridRoutePolicy(profile, {
    circuitFailureThreshold: options.circuitFailureThreshold,
    circuitCooldownMs: options.circuitCooldownMs,
  });
  const cacheAndFallback = new HybridCacheAndFallback(profile.maxL1Entries, profile.cacheTtlMs);
  const syncState = new HybridSyncState(64);

  return {
    config: HYBRID_DEFAULT_CONFIG,
    profile,
    routePolicy,
    cacheAndFallback,
    syncState,
  };
}

export function createTier1IntegratedRuntime(
  options: RoutePolicyOptions = {}
): HybridBoardRuntime {
  return createHybridBoardRuntime({
    ...options,
    profileName: 'tier1_integrated_local',
    tierPreset: 1,
  });
}

export * from './core/boardTypes.ts';
export { HybridRoutePolicy, type RoutePolicyOptions } from './core/routePolicy.ts';
export { HybridCacheAndFallback, type CacheStats } from './core/cacheAndFallback.ts';
export { HybridSyncState, type SyncQueueItem } from './core/syncState.ts';
export {
  TitanServerAdapter,
  createTitanServerAdapter,
  type TitanServerAdapterDeps,
  type TitanServerInvokeResult,
} from './adapters/titanServerAdapter.ts';
export {
  createOnePiceBoardAdapter,
  type OnePiceBoardAdapterState,
} from './adapters/onePiceGameAdapter.ts';
export {
  createInMemoryBoardPersistence,
  type BoardPersistencePort,
} from './adapters/persistenceAdapters.ts';
export {
  simulateVirtualHostState,
  type VirtualHardwareSimOptions,
} from './simulation/virtualHardwareSim.ts';
