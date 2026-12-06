import type {
  TitanGeneratedAudioAsset,
  TitanGeneratedImageAsset,
  TitanImageInput,
  TitanImageSpec,
  TitanMediaOrigin,
  TitanMusicInput,
  TitanMusicSpec,
} from './titanTypes.ts';

/**
 * ADAPTADORES REALES DE IMAGEN Y MÚSICA PARA TITÁN (src/titan/titanMediaAdapters.ts)
 *
 * - Define puertos desacoplados para generación real de imagen y audio vía endpoint HTTP
 *   configurable o cliente programático inyectado.
 * - Aplica timeouts cortos por defecto (2200 ms) para cuidar móviles y equipos sin GPU.
 * - Garantiza respaldo local determinista inmediato (`titanMediaSynth.ts`) ante modo offline,
 *   falta de configuración, bloqueo de política `allowRemoteOffload`, error o timeout.
 * - 100% compatible con navegador y servidor (sin dependencias Node ni exposición de secretos).
 */

export const DEFAULT_MEDIA_ADAPTER_TIMEOUT_MS = 2200;

export interface TitanRemoteImageRequest {
  prompt: string;
  spec: TitanImageSpec;
  action: TitanImageSpec['action'];
  aspectRatio: TitanImageSpec['aspectRatio'];
  styleDirection: string;
  palette: string[];
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface TitanRemoteImageResponse {
  dataUrl?: string;
  base64?: string;
  mimeType?: TitanGeneratedImageAsset['mimeType'];
  width?: number;
  height?: number;
  paletteHex?: string[];
  adapterName?: string;
  summaryText?: string;
}

export interface TitanRemoteMusicRequest {
  prompt: string;
  spec: TitanMusicSpec;
  genre: string;
  mood: string;
  bpm: number;
  musicalKey: string;
  durationSec: number;
  instrumentalOnly: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface TitanRemoteAudioResponse {
  dataUrl?: string;
  base64?: string;
  mimeType?: TitanGeneratedAudioAsset['mimeType'];
  sampleRate?: number;
  channels?: 1 | 2;
  durationSec?: number;
  byteLength?: number;
  adapterName?: string;
  summaryText?: string;
}

export interface TitanImageGenerationAdapter {
  readonly name: string;
  isConfigured(): boolean;
  generateImage(request: TitanRemoteImageRequest): Promise<TitanRemoteImageResponse | undefined>;
}

export interface TitanMusicGenerationAdapter {
  readonly name: string;
  isConfigured(): boolean;
  generateMusic(request: TitanRemoteMusicRequest): Promise<TitanRemoteAudioResponse | undefined>;
}

export interface TitanHttpMediaAdapterConfig {
  name?: string;
  endpointUrl?: string;
  authToken?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  allowPrivateNetwork?: boolean;
}

export interface TitanMediaExecutionPolicy {
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
  isOnline?: boolean;
}

export interface TitanMediaAdapterResolution<TAsset> {
  asset: TAsset;
  origin: TitanMediaOrigin;
  fallbackUsed: boolean;
  fallbackReason?: string;
  adapterName: string;
  adapterLatencyMs: number;
  summaryOverride?: string;
}

const VALID_IMAGE_MIME = new Set<TitanGeneratedImageAsset['mimeType']>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);

const VALID_AUDIO_MIME = new Set<TitanGeneratedAudioAsset['mimeType']>([
  'audio/wav',
  'audio/mpeg',
  'audio/ogg',
  'audio/webm',
]);

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match172 = host.match(/^172\.(\d{1,3})\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

const APPROVED_LOOPBACK_MEDIA_PATHS = new Set<string>([
  '/api/titan/local-media-adapter/image',
  '/api/titan/local-media-adapter/music',
]);

export function isApprovedLoopbackMediaAdapterUrl(rawUrl: string | undefined): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      return false;
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return false;
    }
    return APPROVED_LOOPBACK_MEDIA_PATHS.has(parsed.pathname);
  } catch {
    return false;
  }
}

export function isSafeAdapterEndpointUrl(
  rawUrl: string | undefined,
  allowPrivateNetwork = false
): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  if (isApprovedLoopbackMediaAdapterUrl(rawUrl)) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (!allowPrivateNetwork && isPrivateOrLocalHostname(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeAdapterReason(rawReason: unknown): string {
  const raw =
    rawReason instanceof Error
      ? rawReason.message
      : typeof rawReason === 'string'
        ? rawReason
        : 'Error desconocido en adaptador remoto';
  return raw
    .replace(/https?:\/\/[^\s)]+/gi, '[endpoint-remoto]')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [reservado]')
    .replace(/\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/gi, '[recurso interno]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function clampTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) {
    return DEFAULT_MEDIA_ADAPTER_TIMEOUT_MS;
  }
  return Math.max(20, Math.min(8000, Math.round(timeoutMs)));
}

function isNetworkOnline(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function normalizeImageDataUrl(
  response: TitanRemoteImageResponse | undefined
): { dataUrl: string; mimeType: TitanGeneratedImageAsset['mimeType'] } | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const fallbackMime: TitanGeneratedImageAsset['mimeType'] =
    response.mimeType && VALID_IMAGE_MIME.has(response.mimeType)
      ? response.mimeType
      : 'image/png';

  if (typeof response.dataUrl === 'string' && response.dataUrl.trim()) {
    const candidate = response.dataUrl.trim();
    if (candidate.startsWith('data:image/')) {
      const mimeMatch = candidate.match(/^data:(image\/[a-zA-Z0-9.+-]+)[;,]/);
      const detectedMime = mimeMatch?.[1] as TitanGeneratedImageAsset['mimeType'] | undefined;
      return {
        dataUrl: candidate,
        mimeType: detectedMime && VALID_IMAGE_MIME.has(detectedMime) ? detectedMime : fallbackMime,
      };
    }
    if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
      return { dataUrl: candidate, mimeType: fallbackMime };
    }
  }

  if (typeof response.base64 === 'string' && response.base64.trim().length > 12) {
    const cleanB64 = response.base64.trim().replace(/\s+/g, '');
    return {
      dataUrl: `data:${fallbackMime};base64,${cleanB64}`,
      mimeType: fallbackMime,
    };
  }

  return undefined;
}

function normalizeAudioDataUrl(
  response: TitanRemoteAudioResponse | undefined
): { dataUrl: string; mimeType: TitanGeneratedAudioAsset['mimeType'] } | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const fallbackMime: TitanGeneratedAudioAsset['mimeType'] =
    response.mimeType && VALID_AUDIO_MIME.has(response.mimeType)
      ? response.mimeType
      : 'audio/mpeg';

  if (typeof response.dataUrl === 'string' && response.dataUrl.trim()) {
    const candidate = response.dataUrl.trim();
    if (candidate.startsWith('data:audio/')) {
      const mimeMatch = candidate.match(/^data:(audio\/[a-zA-Z0-9.+-]+)[;,]/);
      const detectedMime = mimeMatch?.[1] as TitanGeneratedAudioAsset['mimeType'] | undefined;
      return {
        dataUrl: candidate,
        mimeType: detectedMime && VALID_AUDIO_MIME.has(detectedMime) ? detectedMime : fallbackMime,
      };
    }
    if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
      return { dataUrl: candidate, mimeType: fallbackMime };
    }
  }

  if (typeof response.base64 === 'string' && response.base64.trim().length > 12) {
    const cleanB64 = response.base64.trim().replace(/\s+/g, '');
    return {
      dataUrl: `data:${fallbackMime};base64,${cleanB64}`,
      mimeType: fallbackMime,
    };
  }

  return undefined;
}

async function callWithAbortTimeout<T>(
  runner: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  timeoutLabel: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      runner(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(timeoutLabel));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createCustomImageAdapter(
  name: string,
  generateFn: (request: TitanRemoteImageRequest) => Promise<TitanRemoteImageResponse | undefined>,
  configured = true
): TitanImageGenerationAdapter {
  return {
    name,
    isConfigured: () => configured,
    generateImage: generateFn,
  };
}

export function createCustomMusicAdapter(
  name: string,
  generateFn: (request: TitanRemoteMusicRequest) => Promise<TitanRemoteAudioResponse | undefined>,
  configured = true
): TitanMusicGenerationAdapter {
  return {
    name,
    isConfigured: () => configured,
    generateMusic: generateFn,
  };
}

export function createHttpImageAdapter(
  config: TitanHttpMediaAdapterConfig = {}
): TitanImageGenerationAdapter {
  const adapterName = config.name?.trim() || 'http-image-adapter';
  const endpointUrl = config.endpointUrl?.trim() || '';
  const allowPrivate = Boolean(config.allowPrivateNetwork);
  const configured = isSafeAdapterEndpointUrl(endpointUrl, allowPrivate);
  const fetchImpl = config.fetchFn ?? (typeof fetch === 'function' ? fetch : undefined);

  return {
    name: adapterName,
    isConfigured: () => configured && Boolean(fetchImpl),
    async generateImage(request: TitanRemoteImageRequest) {
      if (!configured || !fetchImpl) return undefined;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(config.headers ?? {}),
      };
      if (config.authToken?.trim()) {
        headers.Authorization = `Bearer ${config.authToken.trim()}`;
      }

      const response = await fetchImpl(endpointUrl, {
        method: 'POST',
        headers,
        signal: request.signal,
        body: JSON.stringify({
          prompt: request.prompt,
          action: request.action,
          aspectRatio: request.aspectRatio,
          styleDirection: request.styleDirection,
          palette: request.palette,
          spec: request.spec,
        }),
      });

      if (!response.ok) {
        throw new Error(`El adaptador de imagen respondió HTTP ${response.status}`);
      }

      const payload = (await response.json()) as TitanRemoteImageResponse;
      return {
        ...payload,
        adapterName: payload.adapterName ?? adapterName,
      };
    },
  };
}

export function createHttpMusicAdapter(
  config: TitanHttpMediaAdapterConfig = {}
): TitanMusicGenerationAdapter {
  const adapterName = config.name?.trim() || 'http-music-adapter';
  const endpointUrl = config.endpointUrl?.trim() || '';
  const allowPrivate = Boolean(config.allowPrivateNetwork);
  const configured = isSafeAdapterEndpointUrl(endpointUrl, allowPrivate);
  const fetchImpl = config.fetchFn ?? (typeof fetch === 'function' ? fetch : undefined);

  return {
    name: adapterName,
    isConfigured: () => configured && Boolean(fetchImpl),
    async generateMusic(request: TitanRemoteMusicRequest) {
      if (!configured || !fetchImpl) return undefined;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(config.headers ?? {}),
      };
      if (config.authToken?.trim()) {
        headers.Authorization = `Bearer ${config.authToken.trim()}`;
      }

      const response = await fetchImpl(endpointUrl, {
        method: 'POST',
        headers,
        signal: request.signal,
        body: JSON.stringify({
          prompt: request.prompt,
          genre: request.genre,
          mood: request.mood,
          bpm: request.bpm,
          musicalKey: request.musicalKey,
          durationSec: request.durationSec,
          instrumentalOnly: request.instrumentalOnly,
          spec: request.spec,
        }),
      });

      if (!response.ok) {
        throw new Error(`El adaptador musical respondió HTTP ${response.status}`);
      }

      const payload = (await response.json()) as TitanRemoteAudioResponse;
      return {
        ...payload,
        adapterName: payload.adapterName ?? adapterName,
      };
    },
  };
}

export function stampLocalImageAsset(
  localAsset: TitanGeneratedImageAsset,
  fallbackReason?: string,
  adapterLatencyMs = 0
): TitanGeneratedImageAsset {
  return {
    ...localAsset,
    provider: 'local-procedural-svg',
    origin: 'local-fallback',
    adapterName: 'titan-media-synth-local',
    adapterLatencyMs,
    fallbackUsed: true,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

export function stampLocalAudioAsset(
  localAsset: TitanGeneratedAudioAsset,
  fallbackReason?: string,
  adapterLatencyMs = 0
): TitanGeneratedAudioAsset {
  return {
    ...localAsset,
    provider: 'local-pcm-synth',
    origin: 'local-fallback',
    adapterName: 'titan-media-synth-local',
    adapterLatencyMs,
    fallbackUsed: true,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

export async function executeImageWithFallback(
  input: TitanImageInput,
  localSpec: TitanImageSpec,
  localAsset: TitanGeneratedImageAsset,
  adapter: TitanImageGenerationAdapter | undefined,
  policy: TitanMediaExecutionPolicy = {}
): Promise<TitanMediaAdapterResolution<TitanGeneratedImageAsset>> {
  const startedAt = Date.now();
  const timeoutMs = clampTimeoutMs(policy.timeoutMs ?? input.timeoutMs);

  const buildFallback = (reason: string): TitanMediaAdapterResolution<TitanGeneratedImageAsset> => {
    const elapsed = Math.max(0, Date.now() - startedAt);
    return {
      asset: stampLocalImageAsset(localAsset, reason, elapsed),
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      adapterName: 'titan-media-synth-local',
      adapterLatencyMs: elapsed,
    };
  };

  if (policy.forceFallback || input.forceFallback) {
    return buildFallback('Respaldo local solicitado manualmente');
  }
  if (policy.allowRemoteOffload === false) {
    return buildFallback('Política local Tier 1 activa (allowRemoteOffload deshabilitado)');
  }
  if (!isNetworkOnline(policy.isOnline)) {
    return buildFallback('Sin conexión de red; se activó arte SVG local inmediato');
  }
  if (!adapter || !adapter.isConfigured()) {
    return buildFallback('Sin adaptador remoto de imagen configurado; se usó arte local');
  }

  try {
    const remoteRes = await callWithAbortTimeout(
      (signal) =>
        adapter.generateImage({
          prompt: localSpec.visualPrompt,
          spec: localSpec,
          action: localSpec.action,
          aspectRatio: localSpec.aspectRatio,
          styleDirection: localSpec.styleDirection,
          palette: localSpec.palette,
          timeoutMs,
          signal,
        }),
      timeoutMs,
      `Timeout en adaptador remoto de imagen (${timeoutMs} ms)`
    );

    const normalized = normalizeImageDataUrl(remoteRes);
    if (!normalized) {
      return buildFallback('Adaptador de imagen sin contenido válido; se usó arte local');
    }

    const elapsed = Math.max(0, Date.now() - startedAt);
    const adapterName = remoteRes?.adapterName?.trim() || adapter.name;
    const remoteAsset: TitanGeneratedImageAsset = {
      ...localAsset,
      mimeType: normalized.mimeType,
      dataUrl: normalized.dataUrl,
      width:
        typeof remoteRes?.width === 'number' && remoteRes.width > 0
          ? Math.round(remoteRes.width)
          : localAsset.width,
      height:
        typeof remoteRes?.height === 'number' && remoteRes.height > 0
          ? Math.round(remoteRes.height)
          : localAsset.height,
      paletteHex:
        Array.isArray(remoteRes?.paletteHex) && remoteRes.paletteHex.length > 0
          ? remoteRes.paletteHex.slice(0, 6)
          : localAsset.paletteHex,
      provider: 'remote-adapter',
      origin: 'remote-adapter',
      adapterName,
      adapterLatencyMs: elapsed,
      fallbackUsed: false,
    };

    return {
      asset: remoteAsset,
      origin: 'remote-adapter',
      fallbackUsed: false,
      adapterName,
      adapterLatencyMs: elapsed,
      ...(typeof remoteRes?.summaryText === 'string' && remoteRes.summaryText.trim()
        ? { summaryOverride: remoteRes.summaryText.trim() }
        : {}),
    };
  } catch (error) {
    return buildFallback(sanitizeAdapterReason(error));
  }
}

export async function executeMusicWithFallback(
  input: TitanMusicInput,
  localSpec: TitanMusicSpec,
  localAsset: TitanGeneratedAudioAsset,
  adapter: TitanMusicGenerationAdapter | undefined,
  policy: TitanMediaExecutionPolicy = {}
): Promise<TitanMediaAdapterResolution<TitanGeneratedAudioAsset>> {
  const startedAt = Date.now();
  const timeoutMs = clampTimeoutMs(policy.timeoutMs ?? input.timeoutMs);

  const buildFallback = (reason: string): TitanMediaAdapterResolution<TitanGeneratedAudioAsset> => {
    const elapsed = Math.max(0, Date.now() - startedAt);
    return {
      asset: stampLocalAudioAsset(localAsset, reason, elapsed),
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      adapterName: 'titan-media-synth-local',
      adapterLatencyMs: elapsed,
    };
  };

  if (policy.forceFallback || input.forceFallback) {
    return buildFallback('Respaldo local solicitado manualmente');
  }
  if (policy.allowRemoteOffload === false) {
    return buildFallback('Política local Tier 1 activa (allowRemoteOffload deshabilitado)');
  }
  if (!isNetworkOnline(policy.isOnline)) {
    return buildFallback('Sin conexión de red; se activó síntesis WAV local inmediata');
  }
  if (!adapter || !adapter.isConfigured()) {
    return buildFallback('Sin adaptador remoto musical configurado; se usó síntesis WAV local');
  }

  try {
    const remoteRes = await callWithAbortTimeout(
      (signal) =>
        adapter.generateMusic({
          prompt: localSpec.audioPrompt,
          spec: localSpec,
          genre: localSpec.genre,
          mood: localSpec.mood,
          bpm: localSpec.bpm,
          musicalKey: localSpec.musicalKey,
          durationSec: localSpec.durationSec,
          instrumentalOnly: localSpec.instrumentalOnly,
          timeoutMs,
          signal,
        }),
      timeoutMs,
      `Timeout en adaptador remoto musical (${timeoutMs} ms)`
    );

    const normalized = normalizeAudioDataUrl(remoteRes);
    if (!normalized) {
      return buildFallback('Adaptador musical sin audio válido; se usó síntesis WAV local');
    }

    const elapsed = Math.max(0, Date.now() - startedAt);
    const adapterName = remoteRes?.adapterName?.trim() || adapter.name;
    const remoteAsset: TitanGeneratedAudioAsset = {
      ...localAsset,
      mimeType: normalized.mimeType,
      dataUrl: normalized.dataUrl,
      sampleRate:
        typeof remoteRes?.sampleRate === 'number' && remoteRes.sampleRate > 0
          ? Math.round(remoteRes.sampleRate)
          : localAsset.sampleRate,
      channels: remoteRes?.channels === 2 ? 2 : localAsset.channels,
      durationSec:
        typeof remoteRes?.durationSec === 'number' && remoteRes.durationSec > 0
          ? Number(remoteRes.durationSec.toFixed(2))
          : localAsset.durationSec,
      byteLength:
        typeof remoteRes?.byteLength === 'number' && remoteRes.byteLength > 0
          ? Math.round(remoteRes.byteLength)
          : normalized.dataUrl.length,
      provider: 'remote-adapter',
      origin: 'remote-adapter',
      adapterName,
      adapterLatencyMs: elapsed,
      fallbackUsed: false,
    };

    return {
      asset: remoteAsset,
      origin: 'remote-adapter',
      fallbackUsed: false,
      adapterName,
      adapterLatencyMs: elapsed,
      ...(typeof remoteRes?.summaryText === 'string' && remoteRes.summaryText.trim()
        ? { summaryOverride: remoteRes.summaryText.trim() }
        : {}),
    };
  } catch (error) {
    return buildFallback(sanitizeAdapterReason(error));
  }
}
