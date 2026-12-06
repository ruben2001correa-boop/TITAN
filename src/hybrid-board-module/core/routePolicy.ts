import type {
  BoardProfileConfig,
  CircuitBreakerState,
  LocalHostRuntimeState,
  NodeEndpointsTelemetry,
  RouteDecision,
  TitanInvocationOptions,
} from './boardTypes.ts';

export interface RoutePolicyOptions {
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
}

export class HybridRoutePolicy {
  private profile: BoardProfileConfig;
  private allowRemoteOffload: boolean;
  private circuitState: CircuitBreakerState = 'closed';
  private failureCount = 0;
  private openedAtMs = 0;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor(initialProfile: BoardProfileConfig, options: RoutePolicyOptions = {}) {
    this.profile = { ...initialProfile };
    this.allowRemoteOffload = Boolean(initialProfile.allowRemoteOffload);
    this.failureThreshold = Math.max(1, options.circuitFailureThreshold ?? 2);
    this.cooldownMs = Math.max(250, options.circuitCooldownMs ?? 15000);
  }

  getProfile(): BoardProfileConfig {
    return { ...this.profile };
  }

  setProfile(nextProfile: BoardProfileConfig): void {
    this.profile = { ...nextProfile };
    this.allowRemoteOffload = Boolean(nextProfile.allowRemoteOffload);
  }

  getAllowRemoteOffload(): boolean {
    return this.allowRemoteOffload;
  }

  setAllowRemoteOffload(allow: boolean): void {
    this.allowRemoteOffload = Boolean(allow);
  }

  getCircuitState(): CircuitBreakerState {
    if (this.circuitState === 'open' && Date.now() - this.openedAtMs >= this.cooldownMs) {
      this.circuitState = 'half-open';
    }
    return this.circuitState;
  }

  recordSuccess(): void {
    this.failureCount = 0;
    this.circuitState = 'closed';
  }

  recordFailure(): void {
    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold || this.circuitState === 'half-open') {
      this.circuitState = 'open';
      this.openedAtMs = Date.now();
    }
  }

  resetCircuit(): void {
    this.failureCount = 0;
    this.openedAtMs = 0;
    this.circuitState = 'closed';
  }

  decideRoute(
    hostState: LocalHostRuntimeState,
    endpoints?: NodeEndpointsTelemetry,
    invokeOpts: TitanInvocationOptions = {}
  ): RouteDecision {
    const circuitState = this.getCircuitState();
    const allowCache = !invokeOpts.bypassCache;
    const timeoutMs = Math.max(80, invokeOpts.timeoutMs ?? this.profile.remoteTimeoutMs);

    if (invokeOpts.forceLocal || invokeOpts.preferredMode === 'local') {
      return {
        mode: 'local',
        profile: this.profile.profileName,
        reason: 'Ejecución local solicitada explícitamente',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (!this.allowRemoteOffload) {
      return {
        mode: 'local',
        profile: this.profile.profileName,
        reason: 'Política Tier 1 / local prioritario sin descarga remota',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (
      hostState.upsState === 'offline' ||
      hostState.upsState === 'thermal_throttle' ||
      hostState.cpuTempC >= 88
    ) {
      return {
        mode: 'local',
        profile: this.profile.profileName,
        reason: 'Protección energética/térmica activa — ejecución local determinista',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (circuitState === 'open') {
      return {
        mode: 'local',
        profile: this.profile.profileName,
        reason: 'Circuito remoto abierto — respaldo local inmediato',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    const lanOk = Boolean(endpoints?.lan.reachable);
    const cloudOk = Boolean(endpoints?.cloud.reachable);

    if (invokeOpts.preferredMode === 'lan') {
      if (lanOk) {
        return {
          mode: 'lan',
          profile: this.profile.profileName,
          reason: 'Nodo LAN disponible según preferencia',
          allowCache,
          timeoutMs,
          circuitState,
        };
      }
      if (cloudOk) {
        return {
          mode: 'cloud',
          profile: this.profile.profileName,
          reason: 'LAN no disponible; conmutación a nodo Cloud',
          allowCache,
          timeoutMs,
          circuitState,
        };
      }
    }

    if (invokeOpts.preferredMode === 'cloud') {
      if (cloudOk) {
        return {
          mode: 'cloud',
          profile: this.profile.profileName,
          reason: 'Nodo Cloud disponible según preferencia',
          allowCache,
          timeoutMs,
          circuitState,
        };
      }
      if (lanOk) {
        return {
          mode: 'lan',
          profile: this.profile.profileName,
          reason: 'Cloud no disponible; conmutación a nodo LAN',
          allowCache,
          timeoutMs,
          circuitState,
        };
      }
    }

    if (this.profile.profileName === 'lan_fast' && lanOk) {
      return {
        mode: 'lan',
        profile: this.profile.profileName,
        reason: 'Ruta rápida LAN verificada',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (this.profile.profileName === 'cloud_internet' && cloudOk) {
      return {
        mode: 'cloud',
        profile: this.profile.profileName,
        reason: 'Ruta Cloud verificada',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (lanOk) {
      return {
        mode: 'lan',
        profile: this.profile.profileName,
        reason: 'Nodo LAN saludable disponible',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    if (cloudOk) {
      return {
        mode: 'cloud',
        profile: this.profile.profileName,
        reason: 'Nodo Cloud saludable disponible',
        allowCache,
        timeoutMs,
        circuitState,
      };
    }

    return {
      mode: 'local',
      profile: this.profile.profileName,
      reason: 'Sin nodos remotos alcanzables — ejecución local inmediata',
      allowCache,
      timeoutMs,
      circuitState,
    };
  }
}
