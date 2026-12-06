import type { LocalHostRuntimeState, UpsState } from '../core/boardTypes.ts';

export interface VirtualHardwareSimOptions {
  cpuTempC?: number;
  nvmeTempC?: number;
  cpuLoadPct?: number;
  memoryUsedPct?: number;
  frameTimeMs?: number;
  upsState?: UpsState;
}

export function simulateVirtualHostState(
  overrides: VirtualHardwareSimOptions = {}
): LocalHostRuntimeState {
  return {
    cpuTempC: overrides.cpuTempC ?? 54,
    nvmeTempC: overrides.nvmeTempC ?? 42,
    cpuLoadPct: overrides.cpuLoadPct ?? 28,
    memoryUsedPct: overrides.memoryUsedPct ?? 45,
    frameTimeMs: overrides.frameTimeMs ?? 6.2,
    upsState: overrides.upsState ?? 'online_stable',
  };
}
