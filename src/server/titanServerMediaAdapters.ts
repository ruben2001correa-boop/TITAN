import {
  createHttpImageAdapter,
  createHttpMusicAdapter,
  DEFAULT_MEDIA_ADAPTER_TIMEOUT_MS,
  type TitanImageGenerationAdapter,
  type TitanMusicGenerationAdapter,
  type TitanRemoteAudioResponse,
  type TitanRemoteImageRequest,
  type TitanRemoteImageResponse,
  type TitanRemoteMusicRequest,
} from '../titan/titanMediaAdapters.ts';
import { optimizeVisualArtDirection } from '../titan/titanArtDirector.ts';
import {
  analyzeOpenMusicBlueprint,
  composeVisualBlueprint,
  generateProceduralSvgImage,
  generateProceduralWavAudio,
} from '../titan/titanMediaSynth.ts';
import type { TitanImageSpec, TitanMusicSpec } from '../titan/titanTypes.ts';

/**
 * FÁBRICA Y HANDLERS LOCALES DE MEDIOS EN SERVIDOR (src/server/titanServerMediaAdapters.ts)
 *
 * - Lee exclusivamente variables de entorno privadas del servidor sin exponer secretos.
 * - Provee handlers validados para los endpoints loopback `/api/titan/local-media-adapter/image`
 *   y `/api/titan/local-media-adapter/music`, reutilizando la síntesis local de TITÁN.
 */

export interface ServerTitanMediaAdaptersBundle {
  imageAdapter?: TitanImageGenerationAdapter;
  musicAdapter?: TitanMusicGenerationAdapter;
  imageConfigured: boolean;
  musicConfigured: boolean;
  allowRemoteOffloadDefault: boolean;
  timeoutMs: number;
}

const VALID_ASPECT_RATIOS = new Set<TitanImageSpec['aspectRatio']>([
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
  '3:2',
]);

const VALID_IMAGE_ACTIONS = new Set<TitanImageSpec['action']>([
  'create',
  'edit',
  'storyboard',
]);

function normalizeString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizePalette(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 6);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function runLocalLoopbackImageAdapter(rawBody: unknown): TitanRemoteImageResponse {
  const body = (rawBody && typeof rawBody === 'object'
    ? rawBody
    : {}) as Partial<TitanRemoteImageRequest>;

  const rawPrompt =
    normalizeString(body.prompt, 600) ||
    normalizeString(body.spec?.visualPrompt, 600);
  if (!rawPrompt) {
    throw new Error('El campo "prompt" es obligatorio para el adaptador local de imagen.');
  }

  const aspectCandidate = body.aspectRatio ?? body.spec?.aspectRatio;
  const aspectRatio: TitanImageSpec['aspectRatio'] =
    aspectCandidate && VALID_ASPECT_RATIOS.has(aspectCandidate)
      ? aspectCandidate
      : '16:9';

  const actionCandidate = body.action ?? body.spec?.action;
  const action: TitanImageSpec['action'] =
    actionCandidate && VALID_IMAGE_ACTIONS.has(actionCandidate)
      ? actionCandidate
      : 'create';

  const palette = sanitizePalette(body.palette ?? body.spec?.palette);
  const artDirection = optimizeVisualArtDirection({
    prompt: rawPrompt,
    action,
    style: normalizeString(body.styleDirection ?? body.spec?.styleDirection, 160),
    aspectRatio,
    palette,
  });
  const effectivePalette =
    palette ?? (artDirection.paletteHex.length >= 4 ? artDirection.paletteHex : undefined);
  const blueprint = composeVisualBlueprint(rawPrompt, effectivePalette);

  const spec: TitanImageSpec = {
    action,
    visualPrompt: rawPrompt,
    negativeConstraints:
      Array.isArray(body.spec?.negativeConstraints) && body.spec.negativeConstraints.length > 0
        ? body.spec.negativeConstraints.slice(0, 6).map((s) => String(s).slice(0, 80))
        : ['sin marcas de agua ni texto ilegible'],
    aspectRatio,
    styleDirection:
      normalizeString(body.styleDirection ?? body.spec?.styleDirection, 160) ||
      blueprint.styleDescription,
    composition:
      normalizeString(body.spec?.composition, 160) || blueprint.compositionDescription,
    lighting: normalizeString(body.spec?.lighting, 160) || blueprint.lightingDescription,
    palette: effectivePalette ?? blueprint.paletteLabels,
    artDirection: body.spec?.artDirection ?? artDirection,
  };

  const asset = generateProceduralSvgImage(rawPrompt, spec, effectivePalette);
  return {
    dataUrl: asset.dataUrl,
    mimeType: asset.mimeType,
    width: asset.width,
    height: asset.height,
    paletteHex: asset.paletteHex,
    adapterName: 'titan-loopback-image-adapter',
    summaryText: `Imagen generada vía adaptador HTTP local (${action}, ${aspectRatio}, ${asset.width}x${asset.height}).`,
  };
}

export function runLocalLoopbackMusicAdapter(rawBody: unknown): TitanRemoteAudioResponse {
  const body = (rawBody && typeof rawBody === 'object'
    ? rawBody
    : {}) as Partial<TitanRemoteMusicRequest>;

  const rawPrompt =
    normalizeString(body.prompt, 600) ||
    normalizeString(body.spec?.audioPrompt, 600);
  if (!rawPrompt) {
    throw new Error('El campo "prompt" es obligatorio para el adaptador local de música.');
  }

  const requestedBpm =
    typeof body.bpm === 'number' && Number.isFinite(body.bpm)
      ? Math.max(60, Math.min(200, Math.round(body.bpm)))
      : typeof body.spec?.bpm === 'number' && Number.isFinite(body.spec.bpm)
        ? Math.max(60, Math.min(200, Math.round(body.spec.bpm)))
        : undefined;

  const requestedDuration =
    typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
      ? Math.max(5, Math.min(240, Math.round(body.durationSec)))
      : typeof body.spec?.durationSec === 'number' && Number.isFinite(body.spec.durationSec)
        ? Math.max(5, Math.min(240, Math.round(body.spec.durationSec)))
        : 60;

  const genreHint = normalizeString(body.genre ?? body.spec?.genre, 80);
  const moodHint = normalizeString(body.mood ?? body.spec?.mood, 80);
  const blueprint = analyzeOpenMusicBlueprint(rawPrompt, {
    prompt: rawPrompt,
    ...(genreHint ? { genre: genreHint } : {}),
    ...(moodHint ? { mood: moodHint } : {}),
    ...(requestedBpm ? { bpm: requestedBpm } : {}),
  });

  const spec: TitanMusicSpec = {
    title: normalizeString(body.spec?.title, 60) || rawPrompt.slice(0, 48),
    genre: genreHint || blueprint.genreLabel,
    mood: moodHint || blueprint.moodLabel,
    bpm: requestedBpm ?? blueprint.bpm,
    musicalKey: normalizeString(body.musicalKey ?? body.spec?.musicalKey, 40) || blueprint.musicalKey,
    timeSignature: normalizeString(body.spec?.timeSignature, 16) || blueprint.timeSignature,
    durationSec: requestedDuration,
    instrumentalOnly: Boolean(body.instrumentalOnly ?? body.spec?.instrumentalOnly),
    instruments:
      Array.isArray(body.spec?.instruments) && body.spec.instruments.length > 0
        ? body.spec.instruments.slice(0, 6).map((s) => String(s).slice(0, 40))
        : blueprint.instruments,
    sections:
      Array.isArray(body.spec?.sections) && body.spec.sections.length > 0
        ? body.spec.sections
        : [
            {
              name: 'Tema principal',
              bars: 8,
              energy: blueprint.energy >= 0.65 ? 'alta' : 'media',
              arrangement: `Arreglo loopback en ${blueprint.musicalKey} a ${requestedBpm ?? blueprint.bpm} BPM.`,
            },
          ],
    audioPrompt: rawPrompt,
  };

  const asset = generateProceduralWavAudio(rawPrompt, spec);
  return {
    dataUrl: asset.dataUrl,
    mimeType: asset.mimeType,
    sampleRate: asset.sampleRate,
    channels: asset.channels,
    durationSec: asset.durationSec,
    byteLength: asset.byteLength,
    adapterName: 'titan-loopback-music-adapter',
    summaryText: `Pista "${spec.title}" generada vía adaptador HTTP local (${spec.genre}, ${spec.bpm} BPM, ${asset.durationSec}s).`,
  };
}

export function createServerTitanMediaAdapters(): ServerTitanMediaAdaptersBundle {
  const imageUrl = process.env.TITAN_IMAGE_ADAPTER_URL?.trim();
  const imageToken = process.env.TITAN_IMAGE_ADAPTER_TOKEN?.trim();
  const musicUrl = process.env.TITAN_MUSIC_ADAPTER_URL?.trim();
  const musicToken = process.env.TITAN_MUSIC_ADAPTER_TOKEN?.trim();
  const allowPrivate = process.env.TITAN_ALLOW_PRIVATE_ADAPTERS === 'true';

  const parsedTimeout = Number(process.env.TITAN_MEDIA_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 200 && parsedTimeout <= 8000
      ? Math.round(parsedTimeout)
      : DEFAULT_MEDIA_ADAPTER_TIMEOUT_MS;

  const imageAdapter = imageUrl
    ? createHttpImageAdapter({
        name: 'server-http-image-adapter',
        endpointUrl: imageUrl,
        authToken: imageToken,
        timeoutMs,
        allowPrivateNetwork: allowPrivate,
      })
    : undefined;

  const musicAdapter = musicUrl
    ? createHttpMusicAdapter({
        name: 'server-http-music-adapter',
        endpointUrl: musicUrl,
        authToken: musicToken,
        timeoutMs,
        allowPrivateNetwork: allowPrivate,
      })
    : undefined;

  const imageConfigured = Boolean(imageAdapter?.isConfigured());
  const musicConfigured = Boolean(musicAdapter?.isConfigured());

  // Perfil Tier 1 mantiene allowRemoteOffload=false salvo habilitación explícita de servidor.
  const allowRemoteOffloadDefault =
    process.env.TITAN_ALLOW_REMOTE_MEDIA === 'true' && (imageConfigured || musicConfigured);

  return {
    imageAdapter: imageConfigured ? imageAdapter : undefined,
    musicAdapter: musicConfigured ? musicAdapter : undefined,
    imageConfigured,
    musicConfigured,
    allowRemoteOffloadDefault,
    timeoutMs,
  };
}
