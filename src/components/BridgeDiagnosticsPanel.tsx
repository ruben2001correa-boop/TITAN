import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  RefreshCw,
  Send,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  createOnePiceBridgeClient,
  type OnePiceBridgeClient,
  type OnePiceBridgeDiagnosticsReport,
  type OnePiceBridgeTelemetry,
  type OnePiceSyncTransmissionTestResult,
} from '../client/onePiceBridgeClient';

interface BridgeDiagnosticsPanelProps {
  executionMode: 'auto' | 'fallback' | 'offline-client';
  lastDialogueMeta?: {
    fallbackUsed: boolean;
    mode: string;
  } | null;
}

const UNREACHABLE_DIAGNOSTIC_URL = 'http://127.0.0.1:59999';
const AUTO_POLL_INTERVAL_MS = 12000;

function readEnvDefaultBridgeUrl(): string {
  const envObj =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, unknown> }).env
      : undefined;
  const raw =
    typeof envObj?.VITE_TITAN_BRIDGE_URL === 'string' ? envObj.VITE_TITAN_BRIDGE_URL : '';
  return raw.trim().replace(/\/+$/, '');
}

interface TransmissionDisplayEntry extends OnePiceSyncTransmissionTestResult {
  seqBefore: number | null;
  seqAfter: number | null;
}

function classifyTargetOrigin(baseUrl: string): {
  kind: 'same-origin' | 'external';
  label: string;
  detail: string;
} {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  const windowOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  if (!clean || (windowOrigin && clean.toLowerCase() === windowOrigin.toLowerCase())) {
    return {
      kind: 'same-origin',
      label: 'MISMO SERVIDOR TITÁN (mismo origen)',
      detail:
        'Consultando el propio servidor TITÁN que sirve esta página; aún no es un nodo externo de ONE PICE.',
    };
  }
  return {
    kind: 'external',
    label: 'NODO / URL EXTERNA',
    detail: `Consultando URL/nodo externo (${clean}) distinto al servidor actual de esta página.`,
  };
}

function describeTargetSource(
  executionMode: BridgeDiagnosticsPanelProps['executionMode'],
  simulateDisconnect: boolean,
  envDefaultUrl: string
): {
  sourceKey: 'offline-client' | 'simulated-disconnect' | 'env' | 'same-origin';
  badgeLabel: string;
  provenanceText: string;
} {
  if (executionMode === 'offline-client') {
    return {
      sourceKey: 'offline-client',
      badgeLabel: 'Origen URL: modo prueba "Sin red" (offline-client)',
      provenanceText: `Modo offline-client (${UNREACHABLE_DIAGNOSTIC_URL})`,
    };
  }
  if (simulateDisconnect) {
    return {
      sourceKey: 'simulated-disconnect',
      badgeLabel: 'Origen URL: simulador controlado de desconexión',
      provenanceText: `Simulación controlada (${UNREACHABLE_DIAGNOSTIC_URL})`,
    };
  }
  if (envDefaultUrl) {
    return {
      sourceKey: 'env',
      badgeLabel: 'Origen URL: variable de entorno (VITE_TITAN_BRIDGE_URL)',
      provenanceText: `Variable de entorno VITE_TITAN_BRIDGE_URL (${envDefaultUrl})`,
    };
  }
  return {
    sourceKey: 'same-origin',
    badgeLabel: 'Origen URL: mismo origen del servidor',
    provenanceText: 'Mismo origen del servidor actual',
  };
}

function detectUrlPlaceholderWarning(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (
    /[<>[\]{}]/.test(trimmed) ||
    /(?:^|\/\/)(?:ip|tu-ip|mi-ip|host|tu-host|servidor|ejemplo)(?::|\/|$)/i.test(trimmed) ||
    /\b\d{1,3}\.(?:\d{1,3}\.)?x(?:\.x)+\b/i.test(trimmed) ||
    /\b192\.168\.[0-9x]+\.x\b/i.test(trimmed) ||
    /^https?:\/\/ip\b/i.test(trimmed)
  ) {
    return `La variable VITE_TITAN_BRIDGE_URL contiene un marcador sin reemplazar ("${trimmed}"). Configura una URL real o déjala vacía para usar el mismo origen.`;
  }
  return null;
}

function formatLocalTimestamp(iso: string | null): string {
  if (!iso) return 'Sin respuestas exitosas aún';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString('es-ES', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }) + ` (${parsed.toLocaleDateString('es-ES')})`;
}

function formatEndpointDisplay(baseUrl: string, endpointUrl: string | null): string {
  const originFallback =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  if (endpointUrl) {
    if (endpointUrl.startsWith('/')) {
      return originFallback ? `${originFallback}${endpointUrl}` : endpointUrl;
    }
    return endpointUrl;
  }
  const effectiveBase = baseUrl || originFallback;
  return effectiveBase
    ? `${effectiveBase}/.well-known/titan-bridge`
    : '/.well-known/titan-bridge';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const BridgeDiagnosticsPanel: React.FC<BridgeDiagnosticsPanelProps> = ({
  executionMode,
  lastDialogueMeta = null,
}) => {
  const [simulateDisconnect, setSimulateDisconnect] = useState<boolean>(false);
  const envDefaultUrl = readEnvDefaultBridgeUrl();
  const isSimulatedDisconnect = executionMode === 'offline-client' || simulateDisconnect;
  const targetBaseUrl = isSimulatedDisconnect ? UNREACHABLE_DIAGNOSTIC_URL : envDefaultUrl;
  const targetSource = describeTargetSource(executionMode, simulateDisconnect, envDefaultUrl);

  const [urlValidationError, setUrlValidationError] = useState<string | null>(null);
  const [autoPollEnabled, setAutoPollEnabled] = useState<boolean>(true);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [isBackgroundProbing, setIsBackgroundProbing] = useState<boolean>(false);
  const [isTransmitting, setIsTransmitting] = useState<boolean>(false);
  const [lastAutoCheckedAt, setLastAutoCheckedAt] = useState<string | null>(null);
  const [report, setReport] = useState<OnePiceBridgeDiagnosticsReport | null>(null);
  const [telemetry, setTelemetry] = useState<OnePiceBridgeTelemetry | null>(null);
  const [transmissionResult, setTransmissionResult] =
    useState<TransmissionDisplayEntry | null>(null);

  const clientRef = useRef<OnePiceBridgeClient | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const requestSeqRef = useRef<number>(0);
  const manualBusyRef = useRef<boolean>(false);

  const ensureClientForUrl = useCallback((baseUrl: string): OnePiceBridgeClient | null => {
    const clean = baseUrl.trim().replace(/\/+$/, '');
    const placeholderWarning = detectUrlPlaceholderWarning(clean);
    if (placeholderWarning) {
      setUrlValidationError(placeholderWarning);
      return null;
    }
    if (clientRef.current && activeUrlRef.current === clean) {
      setUrlValidationError(null);
      return clientRef.current;
    }
    const previousUrl = activeUrlRef.current;
    try {
      const nextClient = createOnePiceBridgeClient({
        baseUrl: clean,
        channel: 'auto',
        clientId: 'one-pice-ui-diagnostics',
        timeoutMs: 1800,
        retries: 0,
      });
      clientRef.current = nextClient;
      activeUrlRef.current = clean;
      if (previousUrl !== null && previousUrl !== clean) {
        setTransmissionResult(null);
      }
      setUrlValidationError(null);
      return nextClient;
    } catch (err) {
      setUrlValidationError(
        err instanceof Error ? err.message : 'URL inválida para el puente de TITÁN.'
      );
      return null;
    }
  }, []);

  const runLiveProbe = useCallback(
    async (explicitBaseUrl?: string, options: { background?: boolean } = {}) => {
      const isBackground = Boolean(options.background);
      if (isBackground && manualBusyRef.current) {
        return;
      }

      const effectiveUrl = (explicitBaseUrl ?? targetBaseUrl).trim().replace(/\/+$/, '');
      const client = ensureClientForUrl(effectiveUrl);
      if (!client) return;

      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      if (isBackground) {
        setIsBackgroundProbing(true);
      } else {
        manualBusyRef.current = true;
        setIsProbing(true);
      }

      try {
        const nextReport = await client.probeDiagnostics();
        if (requestSeqRef.current !== seq) return;
        setReport(nextReport);
        setTelemetry(nextReport.telemetry);
        setLastAutoCheckedAt(nextReport.probedAt);
      } finally {
        if (isBackground) {
          setIsBackgroundProbing(false);
        } else {
          manualBusyRef.current = false;
          if (requestSeqRef.current === seq) {
            setIsProbing(false);
          }
        }
      }
    },
    [ensureClientForUrl, targetBaseUrl]
  );

  const runRealTransmission = useCallback(
    async (explicitBaseUrl?: string) => {
      const effectiveUrl = (explicitBaseUrl ?? targetBaseUrl).trim().replace(/\/+$/, '');
      const client = ensureClientForUrl(effectiveUrl);
      if (!client) return;

      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      manualBusyRef.current = true;
      setIsTransmitting(true);

      try {
        let seqBefore = client.getTelemetry().lastSeq;
        if (seqBefore === null && client.getTelemetry().state === 'idle') {
          const preHealth = await client.safeHealthCheck();
          if (requestSeqRef.current !== seq) return;
          if (!preHealth.ok) {
            const failedTelemetry = client.getTelemetry();
            setTransmissionResult({
              ok: false,
              transportMode: 'local-fallback',
              usedFallback: true,
              recordId: 'no-enviado',
              resource: 'diagnostics-probe',
              sentAt: new Date().toISOString(),
              roundTripLatencyMs: failedTelemetry.lastLatencyMs ?? 0,
              pushSeq: null,
              pullMatchedRecord: null,
              verifiedRoundTrip: false,
              bridgeStoreRecordsCount: failedTelemetry.bridgeStoreRecordsCount,
              error: preHealth.error.message,
              telemetry: failedTelemetry,
              seqBefore: null,
              seqAfter: null,
            });
            setTelemetry(failedTelemetry);
            return;
          }
          seqBefore = preHealth.data.syncQueue?.lastSeq ?? client.getTelemetry().lastSeq;
        }

        const result = await client.runSyncTransmissionTest({
          label: 'Prueba real pushBatch + pullBatch desde panel TITÁN',
          resource: 'diagnostics-probe',
        });
        if (requestSeqRef.current !== seq) return;
        setTransmissionResult({
          ...result,
          seqBefore,
          seqAfter: result.pushSeq,
        });
        setTelemetry(result.telemetry);
      } finally {
        manualBusyRef.current = false;
        if (requestSeqRef.current === seq) {
          setIsTransmitting(false);
        }
      }
    },
    [ensureClientForUrl, targetBaseUrl]
  );

  // Verificación real automática al montar y cuando cambia `executionMode` o `VITE_TITAN_BRIDGE_URL`
  useEffect(() => {
    void runLiveProbe(targetBaseUrl, { background: false });
  }, [runLiveProbe, targetBaseUrl]);

  // Verificación periódica automática en segundo plano cada 12s (sin bloquear ni pisar acciones manuales)
  useEffect(() => {
    if (!autoPollEnabled) return;
    const intervalId = window.setInterval(() => {
      if (manualBusyRef.current) return;
      if (detectUrlPlaceholderWarning(targetBaseUrl)) return;
      void runLiveProbe(targetBaseUrl, { background: true });
    }, AUTO_POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [autoPollEnabled, runLiveProbe, targetBaseUrl]);

  const envPlaceholderWarning = detectUrlPlaceholderWarning(targetBaseUrl);
  const isManualBusy = isProbing || isTransmitting;
  const effectiveTelemetry = telemetry ?? clientRef.current?.getTelemetry() ?? null;
  const isInitialPending = !effectiveTelemetry || (effectiveTelemetry.state === 'idle' && isProbing);
  const isConnected = effectiveTelemetry?.state === 'connected';
  const transportLabel = isConnected
    ? `HTTP/JSON-RPC 2.0 real (${effectiveTelemetry.channel.toUpperCase()})`
    : 'RESPALDO LOCAL (desconectado · sin respuesta HTTP/JSON-RPC)';
  const originInfo = classifyTargetOrigin(targetBaseUrl);

  const queriedEndpoint = formatEndpointDisplay(
    targetBaseUrl,
    effectiveTelemetry?.lastEndpointUrl ?? null
  );

  return (
    <section
      aria-label="Diagnóstico de conexión y transmisión HTTP-RPC de TITÁN"
      className="mb-6 bg-white border border-slate-200 rounded-xl p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-slate-100">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              data-testid="bridge-connection-badge"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold tracking-wide rounded-md border ${
                isInitialPending
                  ? 'bg-slate-100 text-slate-700 border-slate-200'
                  : isConnected
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {isInitialPending ? (
                <Activity className="w-3.5 h-3.5 animate-pulse" aria-hidden="true" />
              ) : isConnected ? (
                <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {isInitialPending
                  ? 'VERIFICANDO ENLACE...'
                  : isConnected
                    ? 'CONECTADO'
                    : 'DESCONECTADO'}
              </span>
            </span>

            <span className="text-xs font-semibold text-slate-800">
              {isInitialPending ? 'Consultando descubrimiento y RPC real...' : transportLabel}
            </span>

            <span
              data-testid="bridge-origin-kind"
              className={`font-mono text-[11px] px-2 py-0.5 rounded border font-semibold ${
                originInfo.kind === 'same-origin'
                  ? 'bg-slate-100 text-slate-800 border-slate-300'
                  : 'bg-indigo-50 text-indigo-800 border-indigo-200'
              }`}
            >
              {originInfo.label}
            </span>

            {effectiveTelemetry?.nodeId && (
              <span className="font-mono text-[11px] text-slate-500">
                nodo: {effectiveTelemetry.nodeId}
              </span>
            )}

            {report?.discovery && (
              <span
                className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
                  report.discovery.authRequired
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                {report.discovery.authRequired
                  ? 'RPC protegido (Bearer)'
                  : 'RPC abierto (dev local)'}
              </span>
            )}

            {lastDialogueMeta && (
              <span
                className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
                  lastDialogueMeta.fallbackUsed
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                {lastDialogueMeta.fallbackUsed
                  ? 'Último diálogo: RESPALDO LOCAL'
                  : 'Último diálogo: HTTP real'}
              </span>
            )}
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {effectiveTelemetry?.reason ??
              'Preparando verificación real contra /.well-known/titan-bridge y /api/titan/bridge/rpc.'}{' '}
            <span className="text-slate-500">{originInfo.detail}</span>
            {executionMode === 'fallback' &&
              ' (Modo prueba "Local" activo en chat: las charlas fuerzan respaldo determinista sin afectar la sonda real del puente.)'}
          </p>
        </div>

        <div className="flex flex-col items-start lg:items-end gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="bridge-disconnect-toggle"
              aria-pressed={isSimulatedDisconnect}
              disabled={executionMode === 'offline-client' || isManualBusy}
              onClick={() => setSimulateDisconnect((prev) => !prev)}
              className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                isSimulatedDisconnect
                  ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
              title="Alterna entre el destino configurado y el puerto cerrado controlado 127.0.0.1:59999"
            >
              {isSimulatedDisconnect
                ? 'Destino: Desconexión (59999)'
                : 'Simular desconexión'}
            </button>
            <button
              type="button"
              aria-pressed={autoPollEnabled}
              onClick={() => setAutoPollEnabled((prev) => !prev)}
              className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                autoPollEnabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
              }`}
              title="Activa o pausa la verificación periódica automática cada 12 segundos"
            >
              {autoPollEnabled
                ? isBackgroundProbing
                  ? 'Auto: ON (sondeando...)'
                  : 'Auto: ON (12s)'
                : 'Auto: OFF'}
            </button>
            <button
              type="button"
              onClick={() => void runLiveProbe(targetBaseUrl, { background: false })}
              disabled={isManualBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isProbing ? 'Probando...' : 'Probar enlace ahora'}</span>
            </button>
            <button
              type="button"
              onClick={() => void runRealTransmission()}
              disabled={isManualBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Send
                className={`w-3.5 h-3.5 ${isTransmitting ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>{isTransmitting ? 'Transmitiendo...' : 'Enviar prueba real'}</span>
            </button>
          </div>
          <p
            data-testid="bridge-configured-source"
            className="text-[11px] text-slate-600 font-mono bg-slate-50 border border-slate-200 rounded-md px-2 py-0.5"
          >
            {targetSource.badgeLabel}
          </p>
        </div>
      </div>

      {(envPlaceholderWarning || urlValidationError) && (
        <div
          role="alert"
          className="mt-3 p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>{envPlaceholderWarning || urlValidationError}</span>
        </div>
      )}

      <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 min-w-0">
          <dt className="text-[11px] font-medium text-slate-500">
            URL / endpoint ({originInfo.kind === 'same-origin' ? 'mismo servidor' : 'externo'})
          </dt>
          <dd
            className="mt-1 font-mono text-[11px] text-slate-900 break-all"
            title={queriedEndpoint}
          >
            {queriedEndpoint}
          </dd>
          <dd
            data-testid="bridge-url-provenance"
            className="mt-0.5 font-mono text-[10px] text-slate-600 break-words"
          >
            procedencia: {targetSource.provenanceText}
          </dd>
          {effectiveTelemetry?.lastMethod && (
            <dd className="mt-0.5 font-mono text-[10px] text-slate-500">
              último método: {effectiveTelemetry.lastMethod}
            </dd>
          )}
        </div>

        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5">
          <dt className="text-[11px] font-medium text-slate-500">Última transmisión exitosa</dt>
          <dd className="mt-1 font-mono text-[11px] text-slate-900 tabular-nums">
            {formatLocalTimestamp(effectiveTelemetry?.lastSuccessAt ?? null)}
          </dd>
          {effectiveTelemetry?.lastAttemptAt && (
            <dd className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
              último intento: {formatLocalTimestamp(effectiveTelemetry.lastAttemptAt)}
            </dd>
          )}
        </div>

        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5">
          <dt className="text-[11px] font-medium text-slate-500">Latencia real HTTP-RPC</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
            {effectiveTelemetry?.lastLatencyMs !== null &&
            effectiveTelemetry?.lastLatencyMs !== undefined
              ? `${effectiveTelemetry.lastLatencyMs} ms`
              : '—'}
          </dd>
          <dd className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
            sonda completa: {report ? `${report.probeLatencyMs} ms` : '—'}
          </dd>
        </div>

        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5">
          <dt className="text-[11px] font-medium text-slate-500">Peticiones y bytes reales</dt>
          <dd className="mt-1 font-mono text-[11px] text-slate-900 tabular-nums">
            env: {effectiveTelemetry?.requestsSent ?? 0} · ok:{' '}
            {effectiveTelemetry?.responsesReceived ?? 0} · fallos:{' '}
            {effectiveTelemetry?.failedRequests ?? 0}
          </dd>
          <dd className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
            TX {formatBytes(effectiveTelemetry?.bytesSent ?? 0)} · RX{' '}
            {formatBytes(effectiveTelemetry?.bytesReceived ?? 0)}
          </dd>
        </div>

        <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5">
          <dt className="text-[11px] font-medium text-slate-500">Sincronización (lastSeq / cola)</dt>
          <dd className="mt-1 font-mono text-[11px] text-slate-900 tabular-nums">
            lastSeq: {effectiveTelemetry?.lastSeq !== null && effectiveTelemetry?.lastSeq !== undefined ? effectiveTelemetry.lastSeq : '—'} · almacén:{' '}
            {effectiveTelemetry?.bridgeStoreRecordsCount !== null &&
            effectiveTelemetry?.bridgeStoreRecordsCount !== undefined
              ? effectiveTelemetry.bridgeStoreRecordsCount
              : '—'}
          </dd>
          <dd className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
            pendientes: {effectiveTelemetry?.boardPendingSyncCount ?? '—'} · RPC srv:{' '}
            {effectiveTelemetry?.serverRpcRequestsTotal ?? '—'}
          </dd>
        </div>
      </dl>

      <div
        data-testid="bridge-roundtrip-result"
        className={`mt-3 px-3 py-2.5 rounded-lg border text-xs ${
          !transmissionResult
            ? 'bg-slate-50 border-slate-200 text-slate-600'
            : transmissionResult.ok
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : 'bg-rose-50 border-rose-200 text-rose-900'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Prueba de transmisión real (sync.pushBatch + sync.pullBatch):</span>
          </div>
          <span className="font-mono text-[11px] font-bold">
            {!transmissionResult
              ? 'SIN ENVÍO REAL EJECUTADO AÚN'
              : transmissionResult.ok && transmissionResult.verifiedRoundTrip
                ? 'TRANSMISIÓN HTTP/JSON-RPC REAL CONFIRMADA'
                : 'FALLO HTTP/JSON-RPC · EN RESPALDO LOCAL'}
          </span>
        </div>
        {transmissionResult ? (
          <div className="mt-1.5 font-mono text-[11px] flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
            <span>id: {transmissionResult.recordId}</span>
            <span>recurso: {transmissionResult.resource}</span>
            <span>
              lastSeq: antes {transmissionResult.seqBefore !== null ? transmissionResult.seqBefore : '—'} {'->'} después{' '}
              {transmissionResult.seqAfter !== null ? transmissionResult.seqAfter : '—'}
              {transmissionResult.seqBefore !== null && transmissionResult.seqAfter !== null
                ? ` (${
                    transmissionResult.seqAfter > transmissionResult.seqBefore
                      ? `+${transmissionResult.seqAfter - transmissionResult.seqBefore} incrementado`
                      : 'sin incremento'
                  })`
                : transmissionResult.seqAfter !== null
                  ? ` (secuencia #${transmissionResult.seqAfter})`
                  : ' (falló envío)'}
            </span>
            <span>
              lectura pullBatch: {transmissionResult.pullMatchedRecord ? 'confirmada' : 'no recibida'}
            </span>
            <span>
              almacén:{' '}
              {transmissionResult.bridgeStoreRecordsCount !== null
                ? transmissionResult.bridgeStoreRecordsCount
                : '—'}
            </span>
            <span>ida y vuelta: {transmissionResult.roundTripLatencyMs} ms</span>
            <span>enviado: {formatLocalTimestamp(transmissionResult.sentAt)}</span>
          </div>
        ) : (
          <p className="mt-1 text-[11px] text-slate-500">
            Pulsa «Enviar prueba real» para escribir un registro único en TITÁN vía sync.pushBatch y
            verificar su lectura inmediata vía sync.pullBatch (mostrando lastSeq antes y después).
          </p>
        )}
      </div>

      <div
        data-testid="bridge-app-to-app-status"
        className={`mt-3 px-3 py-2.5 rounded-lg border text-xs ${
          (effectiveTelemetry?.serverExternalRpcRequestsTotal ?? 0) > 0
            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
            : isConnected
              ? 'bg-indigo-50/60 border-indigo-200 text-slate-800'
              : 'bg-slate-50 border-slate-200 text-slate-700'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            Enlace App ↔ App (TITÁN ↔ ONE PICE):
          </span>
          <span className="font-mono text-[11px] font-semibold">
            {isConnected
              ? (effectiveTelemetry?.serverExternalRpcRequestsTotal ?? 0) > 0
                ? 'TRÁFICO EXTERNO ONE PICE ACTIVO'
                : 'PUENTE ACTIVO · ESPERANDO LLAMADA EXTERNA DE ONE PICE'
              : 'PUENTE NO ALCANZABLE DESDE ESTE CLIENTE'}
          </span>
        </div>
        <div className="mt-1 space-y-1 text-[11px]">
          <p className="font-mono">
            {(effectiveTelemetry?.serverExternalRpcRequestsTotal ?? 0) > 0
              ? `Último cliente externo: ${effectiveTelemetry?.serverLastExternalClientId ?? '—'} · canal: ${effectiveTelemetry?.serverLastExternalChannel ?? '—'} · hora: ${formatLocalTimestamp(effectiveTelemetry?.serverLastExternalRpcAt ?? null)} · RPC externas: ${effectiveTelemetry?.serverExternalRpcRequestsTotal}`
              : effectiveTelemetry?.serverRpcRequestsTotal !== null &&
                  effectiveTelemetry?.serverRpcRequestsTotal !== undefined
                ? `Último cliente recibido: ${effectiveTelemetry.serverLastClientId ?? '—'} (${effectiveTelemetry.serverLastChannel ?? '—'}) · Solo ha respondido a diagnósticos internos de este mismo servidor (${effectiveTelemetry.serverRpcRequestsTotal} RPC internas, 0 externas).`
                : 'Sin telemetría de clientes externos disponible mientras el puente está desconectado.'}
            {lastAutoCheckedAt
              ? ` · Última auto-verificación: ${formatLocalTimestamp(lastAutoCheckedAt)}`
              : ''}
          </p>
          <p className="text-slate-600">
            {(effectiveTelemetry?.serverExternalRpcRequestsTotal ?? 0) > 0
              ? 'Integración app ↔ app confirmada: el servidor de TITÁN ya recibió llamadas HTTP/JSON-RPC reales desde un cliente externo.'
              : `Qué falta en el proyecto externo de ONE PICE: apuntar OnePiceBridgeClient a ${
                  typeof window !== 'undefined' && window.location?.origin
                    ? window.location.origin
                    : 'la URL de este servidor TITÁN'
                } (GET /.well-known/titan-bridge y POST /api/titan/bridge/rpc con cabecera X-Titan-Client).`}
          </p>
        </div>
      </div>

      <div
        className={`mt-3 px-3 py-2 rounded-lg border text-xs flex items-start gap-2 ${
          effectiveTelemetry?.lastError
            ? 'bg-rose-50 border-rose-200 text-rose-800'
            : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}
      >
        {effectiveTelemetry?.lastError ? (
          <>
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" aria-hidden="true" />
            <div className="min-w-0">
              <span className="font-semibold">Último error real: </span>
              <span className="font-mono break-words">
                [{effectiveTelemetry.lastError.kind}
                {effectiveTelemetry.lastError.method
                  ? ` · ${effectiveTelemetry.lastError.method}`
                  : ''}
                {effectiveTelemetry.lastError.statusCode !== undefined
                  ? ` · HTTP ${effectiveTelemetry.lastError.statusCode}`
                  : ''}
                ] {effectiveTelemetry.lastError.message}
              </span>
            </div>
          </>
        ) : (
          <>
            <CheckCircle2
              className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600"
              aria-hidden="true"
            />
            <span>
              Último error real: ninguno.{' '}
              {executionMode === 'offline-client'
                ? 'Modo "Sin red" activo: probando puerto cerrado real.'
                : 'Enlace listo para verificar y transmitir contra el puerto HTTP-RPC.'}
            </span>
          </>
        )}
      </div>
    </section>
  );
};
