import { createDialogueEngine } from '../core/dialogueEngine.ts';
import type { DialogueResponse, SceneCoordinationResult } from '../core/dialogueTypes.ts';
import {
  executeImageWithFallback,
  executeMusicWithFallback,
  stampLocalAudioAsset,
  stampLocalImageAsset,
  type TitanImageGenerationAdapter,
  type TitanMusicGenerationAdapter,
} from './titanMediaAdapters.ts';
import { optimizeVisualArtDirection } from './titanArtDirector.ts';
import {
  analyzeOpenMusicBlueprint,
  composeVisualBlueprint,
  generateProceduralSvgImage,
  generateProceduralWavAudio,
} from './titanMediaSynth.ts';
import type {
  TitanCanvasArtifact,
  TitanCanvasInput,
  TitanCanvasOutput,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanFunctionMetadata,
  TitanFunctionOutputMap,
  TitanImageInput,
  TitanImageOutput,
  TitanImageSpec,
  TitanMediaOrigin,
  TitanMusicInput,
  TitanMusicOutput,
  TitanMusicSpec,
  TitanOnePiceInput,
  TitanOnePiceOutput,
} from './titanTypes.ts';

/**
 * REGISTRO DE FUNCIONES DE TITÁN (src/titan/titanFunctions.ts)
 *
 * Coloca `one_pice` exactamente al mismo nivel conceptual que `crear_imagenes`,
 * `crear_musica` y `canvas`. Cada función ofrece ejecución local determinista
 * ultra-ligera (<5 ms, apta para móviles/sin GPU) más gancho opcional a modelo externo.
 */

export const TITAN_FUNCTION_CATALOG: TitanFunctionMetadata[] = [
  {
    id: 'one_pice',
    displayName: 'One Pice',
    area: 'mundo-juego',
    description:
      'Charla inmersiva, memoria de mundo, multi-agente y coordinación dinámica de escenas para tripulantes, NPCs de isla y capitanes de barco.',
    keywords: [
      'one pice',
      'vega',
      'nerea',
      'robina',
      'morgana',
      'beto',
      'choppo',
      'broko',
      'jinbo',
      'poneglifo',
      'poneglifos',
      'siglo vacio',
      'reyes del mar',
      'emperadores del mar',
      'cima pirata',
      'tripulacion de one pice',
    ],
    supportsOfflineFallback: true,
  },
  {
    id: 'crear_imagenes',
    displayName: 'Crea imágenes',
    area: 'arte-visual',
    description:
      'Genera arte visual renderizable (SVG vectorial local o adaptador externo) con composición, paleta y formato listos para mostrar.',
    keywords: [
      'crear imagen',
      'crea una imagen',
      'generar imagen',
      'genera una imagen',
      'hacer imagen',
      'dibujar',
      'dibuja',
      'dibujame',
      'ilustrar',
      'ilustra',
      'crear ilustracion',
      'hacer un dibujo',
      'crear un boceto',
      'editar foto',
      'generar foto',
      'crear foto',
      'crear portada',
      'crear cartel',
      'disenar portada',
      'escena visual',
    ],
    supportsOfflineFallback: true,
  },
  {
    id: 'crear_musica',
    displayName: 'Crear música',
    area: 'audio-musica',
    description:
      'Compone y sintetiza pistas de audio reproducibles (WAV PCM y secuencia armónica por BPM, tonalidad y estilo).',
    keywords: [
      'musica',
      'cancion',
      'pista musical',
      'melodia',
      'banda sonora',
      'bpm',
      'soundtrack',
      'jazz',
      'synthwave',
      'lofi',
      'lo-fi',
      'ambient',
      'bossa nova',
    ],
    supportsOfflineFallback: true,
  },
  {
    id: 'canvas',
    displayName: 'Canvas',
    area: 'estudio-canvas',
    description:
      'Redacta documentos claros, arma presentaciones por diapositivas o estructura módulos de código editables.',
    keywords: [
      'canvas',
      'diapositivas',
      'presentacion',
      'borrador',
      'guion',
      'programar',
      'codigo',
      'typescript',
      'javascript',
      'modulo',
      'resumen estructurado',
    ],
    supportsOfflineFallback: true,
  },
];

export type TitanFunctionCategoryId =
  | 'creacion-visual'
  | 'creacion-audio'
  | 'codigo-proyectos'
  | 'investigacion-analisis'
  | 'aprendizaje-coordinacion'
  | 'mundo-personajes';

export type TitanCategorizedFunctionStatus = 'active' | 'stub';

export type TitanCategorizedActionType =
  | 'function'
  | 'coordinate'
  | 'decisions'
  | 'lab'
  | 'stub';

export interface TitanCategorizedFunctionItem {
  id: string;
  label: string;
  subtitle: string;
  status: TitanCategorizedFunctionStatus;
  actionType: TitanCategorizedActionType;
  linkedFunctionId?: TitanFunctionId;
  fallbackSuggestionId?: TitanFunctionId;
  hasLabToggle?: boolean;
  summary: string;
  starterPrompts: string[];
  plannedScope?: string;
}

export interface TitanFunctionCategoryGroup {
  id: TitanFunctionCategoryId;
  title: string;
  description: string;
  items: TitanCategorizedFunctionItem[];
}

export const TITAN_FUNCTION_CATEGORIES: TitanFunctionCategoryGroup[] = [
  {
    id: 'creacion-visual',
    title: 'Creación visual',
    description: 'Generación de escenas, bocetos y portadas listas para ver o descargar.',
    items: [
      {
        id: 'crear_imagenes',
        label: 'Crea imágenes',
        subtitle: 'Visualiza y edita',
        status: 'active',
        actionType: 'function',
        linkedFunctionId: 'crear_imagenes',
        summary: 'Genera ilustraciones y escenas con paleta, formato y descarga directa.',
        starterPrompts: [
          'Faro minimalista sobre acantilado iluminado al atardecer',
          'Ciudad futurista nocturna con rascacielos y luces de neón',
          'Volcán en erupción sobre isla con arrecife al anochecer',
        ],
      },
      {
        id: 'storyboard-visual',
        label: 'Storyboard por capas',
        subtitle: 'Secuencias multi-cuadro',
        status: 'stub',
        actionType: 'stub',
        fallbackSuggestionId: 'crear_imagenes',
        summary: 'Secuencias multi-cuadro y edición dirigida por regiones.',
        plannedScope:
          'Permitirá encadenar viñetas consistentes y retocar zonas concretas sobre imágenes existentes.',
        starterPrompts: [],
      },
    ],
  },
  {
    id: 'creacion-audio',
    title: 'Audio',
    description: 'Composición y síntesis musical reproducible al instante.',
    items: [
      {
        id: 'crear_musica',
        label: 'Crear música',
        subtitle: 'Crea pistas de audio',
        status: 'active',
        actionType: 'function',
        linkedFunctionId: 'crear_musica',
        summary: 'Compone pistas musicales reproducibles por estilo, ritmo (BPM) y tonalidad.',
        starterPrompts: [
          'Melodía ambiental synth cálida con piano suave y pulso constante',
          'Tema épico de batalla con percusión intensa y cuerdas',
          'Tema folk acústico alegre con violín y guitarra de viaje',
        ],
      },
      {
        id: 'diseno-sonoro',
        label: 'Diseño sonoro',
        subtitle: 'Efectos y paisajes ambientales',
        status: 'stub',
        actionType: 'stub',
        fallbackSuggestionId: 'crear_musica',
        summary: 'Paisajes ambientales adaptativos y efectos puntuales para escenas.',
        plannedScope:
          'Integrará capas de viento, oleaje, pasos y transiciones dinámicas sincronizadas con audio.',
        starterPrompts: [],
      },
    ],
  },
  {
    id: 'codigo-proyectos',
    title: 'Código y creación',
    description: 'Documentos claros, presentaciones y módulos de código editables.',
    items: [
      {
        id: 'canvas',
        label: 'Canvas',
        subtitle: 'Programa, escribe o crea diapositivas',
        status: 'active',
        actionType: 'function',
        linkedFunctionId: 'canvas',
        summary: 'Redacta documentos, diapositivas o código modular con edición en vivo.',
        starterPrompts: [
          'Plan de trabajo modular con objetivos, arquitectura y siguientes pasos',
          'Módulo TypeScript limpio para validar y formatear tareas de proyecto',
          'Presentación ejecutiva de 4 diapositivas sobre producto y métricas',
        ],
      },
    ],
  },
  {
    id: 'investigacion-analisis',
    title: 'Investigación',
    description: 'Informes profundos, contraste de decisiones y trazabilidad.',
    items: [
      {
        id: 'deep-research',
        label: 'Deep Research',
        subtitle: 'Obtén informes detallados',
        status: 'stub',
        actionType: 'stub',
        fallbackSuggestionId: 'canvas',
        hasLabToggle: true,
        summary: 'Lectura comparada de fuentes extensas y resúmenes con trazabilidad.',
        plannedScope:
          'Cruzar múltiples documentos largos y extraer informes verificados con fuentes citadas.',
        starterPrompts: [],
      },
      {
        id: 'analisis-decisiones',
        label: 'Memoria de decisiones',
        subtitle: 'Detecta contradicciones y criterios',
        status: 'active',
        actionType: 'decisions',
        fallbackSuggestionId: 'canvas',
        summary: 'Registra decisiones clave de sesión y detecta contradicciones automáticamente.',
        starterPrompts: [
          'Registra y revisa la coherencia de nuestras decisiones recientes de arquitectura',
        ],
      },
    ],
  },
  {
    id: 'aprendizaje-coordinacion',
    title: 'Aprendizaje y Labs',
    description: 'Aprendizaje paso a paso, coordinación entre especialistas y pruebas.',
    items: [
      {
        id: 'aprendizaje-guiado',
        label: 'Aprendizaje guiado',
        subtitle: 'Obtén ayuda paso a paso',
        status: 'stub',
        actionType: 'stub',
        fallbackSuggestionId: 'canvas',
        hasLabToggle: true,
        summary: 'Rutas de estudio interactivas por nivel con ejercicios y retroalimentación.',
        plannedScope:
          'Guiará sesiones progresivas adaptadas al ritmo del estudiante sin saltar pasos.',
        starterPrompts: [],
      },
      {
        id: 'coordinacion-proyectos',
        label: 'Coordinación y personalización',
        subtitle: 'Descompone proyectos en 5 etapas',
        status: 'active',
        actionType: 'coordinate',
        hasLabToggle: true,
        summary:
          'Descompone objetivos complejos entre arte, música, Canvas y mundo en 5 etapas verificables.',
        starterPrompts: [
          'Ilustración de faro al atardecer, melodía ambiental synth y resumen en canvas',
          'Duelo pirata bajo tormenta con música intensa y documento de plan en canvas',
        ],
      },
      {
        id: 'laboratorio-aislado',
        label: 'Laboratorio aislado',
        subtitle: 'Pruebas sin mutar producción',
        status: 'active',
        actionType: 'lab',
        hasLabToggle: true,
        summary:
          'Ejecuta sondas y verificaciones controladas en memoria limpia sin alterar la charla.',
        starterPrompts: [],
      },
    ],
  },
  {
    id: 'mundo-personajes',
    title: 'Mundo y personajes',
    description: 'Diálogo inmersivo estrictamente ceñido al lore marítimo de ONE PICE.',
    items: [
      {
        id: 'one_pice',
        label: 'One Pice',
        subtitle: 'Conversa en personaje con lore estricto',
        status: 'active',
        actionType: 'function',
        linkedFunctionId: 'one_pice',
        summary:
          'Conversa con Robina, Vega, Nerea, Morgana o Jinbo dentro de su mundo y lore estricto.',
        starterPrompts: [
          'Robina, ¿qué pista deja el Siglo Vacío en los poneglifos de esta isla?',
          'Vega, ¿cómo empezó nuestra travesía tras el naufragio?',
          'Nerea, ¿qué ruta recomiendas para esquivar las patrullas de la Marina?',
        ],
      },
    ],
  },
];

export type TitanExternalEnhancer = <K extends TitanFunctionId>(
  functionId: K,
  input: TitanFunctionInputMap[K],
  localDraft: TitanFunctionOutputMap[K]
) => Promise<Partial<TitanFunctionOutputMap[K]> | undefined>;

export interface TitanFunctionHandlerContext {
  onePiceEngine: ReturnType<typeof createDialogueEngine>;
  externalEnhancer?: TitanExternalEnhancer;
  imageAdapter?: TitanImageGenerationAdapter;
  musicAdapter?: TitanMusicGenerationAdapter;
  allowRemoteOffload?: boolean;
  mediaTimeoutMs?: number;
  sharedWorkspaceContext?: string;
}

export type TitanFunctionHandler<K extends TitanFunctionId> = (
  input: TitanFunctionInputMap[K],
  ctx: TitanFunctionHandlerContext
) => Promise<{
  output: TitanFunctionOutputMap[K];
  provider: 'titan-local' | 'titan-hybrid' | 'one-pice-engine';
  origin: TitanMediaOrigin;
  fallbackUsed: boolean;
  fallbackReason?: string;
  mediaOrigin?: TitanMediaOrigin;
  mediaAdapterName?: string;
}>;

function cleanText(raw: string | undefined, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/\s+/g, ' ').trim();
}

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Tiempo límite de función TITÁN agotado (${timeoutMs} ms)`));
    }, timeoutMs);

    promise
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// === 1. HANDLER `one_pice` ===
function inferCrewBotFromPrompt(prompt: string): string {
  const norm = normalizePlain(prompt);
  const candidates = ['robina', 'nerea', 'morgana', 'choppo', 'beto', 'broko', 'jinbo', 'vega'];
  for (const id of candidates) {
    if (norm.includes(id)) return id;
  }
  if (/\b(poneglifo|siglo vacio|historia|ruina)\b/.test(norm)) return 'robina';
  if (/\b(mapa|tormenta|rumbo|clima|corriente)\b/.test(norm)) return 'nerea';
  if (/\b(herid|curar|remedio|medicina)\b/.test(norm)) return 'choppo';
  if (/\b(espada|combate|duelo|cubierta)\b/.test(norm)) return 'morgana';
  if (/\b(comida|cocina|viveres)\b/.test(norm)) return 'beto';
  if (/\b(musica|violin|hueso|piel)\b/.test(norm)) return 'broko';
  if (/\b(timon|corriente|oleaje)\b/.test(norm)) return 'jinbo';
  return 'vega';
}

const handleOnePice: TitanFunctionHandler<'one_pice'> = async (input, ctx) => {
  const mode = input.mode === 'coordinate' || input.coordination ? 'coordinate' : 'dialogue';

  if (mode === 'coordinate') {
    const coordReq = input.coordination ?? {
      message: cleanText(input.prompt, 'Evalúa la situación actual de nuestra travesía.'),
      sessionPrefix: input.ephemeral ? undefined : input.sessionId,
      forceFallback: input.forceFallback,
      source: input.source ?? 'titan-one-pice',
    };

    const coordForceFallback =
      input.forceFallback ??
      (input.allowRemoteOffload === false ? true : coordReq.forceFallback);

    const coordinationResult: SceneCoordinationResult = await ctx.onePiceEngine.coordinateScene({
      ...coordReq,
      forceFallback: coordForceFallback,
      sessionPrefix: input.ephemeral ? undefined : (coordReq.sessionPrefix ?? input.sessionId),
      source: coordReq.source ?? input.source ?? 'titan-one-pice',
    });

    const summaryText =
      coordinationResult.supportAgents.length > 0
        ? `${coordinationResult.leadAgent.botName}: ${coordinationResult.leadAgent.response.reply} (Apoyos: ${coordinationResult.supportAgents.map((s) => s.botName).join(', ')})`
        : `${coordinationResult.leadAgent.botName}: ${coordinationResult.leadAgent.response.reply}`;

    const origin: TitanMediaOrigin = coordinationResult.usedFallback
      ? 'local-fallback'
      : 'remote-adapter';

    return {
      output: {
        kind: 'one_pice',
        mode: 'coordinate',
        summaryText,
        coordinationResult,
      },
      provider: coordinationResult.usedFallback ? 'titan-local' : 'one-pice-engine',
      origin,
      fallbackUsed: coordinationResult.usedFallback,
      fallbackReason: coordinationResult.leadAgent.response.metadata.fallbackReason,
      mediaAdapterName: coordinationResult.usedFallback
        ? 'one-pice-local-engine'
        : 'one-pice-external-model',
    };
  }

  const fallbackPrompt = cleanText(input.prompt, '¿Cuál es nuestro rumbo actual?');
  const dialogueReq = input.dialogue ?? {
    botId: input.botId || inferCrewBotFromPrompt(fallbackPrompt),
    message: fallbackPrompt,
    sessionId: input.ephemeral ? undefined : input.sessionId,
    forceFallback: input.forceFallback,
    source: input.source ?? 'titan-one-pice',
  };

  const dialogueForceFallback =
    input.forceFallback ??
    (input.allowRemoteOffload === false ? true : dialogueReq.forceFallback);

  const dialogueResult: DialogueResponse = await ctx.onePiceEngine.replyTo({
    ...dialogueReq,
    sessionId: input.ephemeral ? undefined : (dialogueReq.sessionId ?? input.sessionId),
    forceFallback: dialogueForceFallback,
    source: dialogueReq.source ?? input.source ?? 'titan-one-pice',
  });

  const origin: TitanMediaOrigin = dialogueResult.metadata.fallbackUsed
    ? 'local-fallback'
    : 'remote-adapter';

  return {
    output: {
      kind: 'one_pice',
      mode: 'dialogue',
      summaryText: `${dialogueResult.metadata.botName}: ${dialogueResult.reply}`,
      dialogueResult,
    },
    provider: dialogueResult.metadata.fallbackUsed ? 'titan-local' : 'one-pice-engine',
    origin,
    fallbackUsed: dialogueResult.metadata.fallbackUsed,
    fallbackReason: dialogueResult.metadata.fallbackReason,
    mediaAdapterName: dialogueResult.metadata.fallbackUsed
      ? 'one-pice-local-engine'
      : 'one-pice-external-model',
  };
};

// === 2. HANDLER `crear_imagenes` ===
function buildLocalImageOutput(
  input: TitanImageInput,
  sharedContext?: string
): TitanImageOutput {
  const prompt = cleanText(input.prompt, 'Escena creativa equilibrada por capas');
  const norm = normalizePlain(prompt);
  const aspectRatio = input.aspectRatio ?? '16:9';
  const refNotes = cleanText(input.referenceNotes);

  const artDirection = optimizeVisualArtDirection({
    prompt,
    action: input.action,
    style: input.style,
    stylePreset: input.stylePreset,
    aspectRatio,
    palette: input.palette,
    referenceNotes: refNotes,
    previousImageContext: input.previousImageContext,
  });

  const action =
    input.action ??
    (artDirection.isIterativeEdit || /\b(edita|cambia|ajusta|quita|agrega)\b/.test(norm)
      ? 'edit'
      : 'create');

  const synthesisPrompt = artDirection.isIterativeEdit ? artDirection.subject : prompt;
  const effectivePalette =
    input.palette && input.palette.length > 0
      ? input.palette
      : artDirection.paletteHex.length >= 4
        ? artDirection.paletteHex
        : undefined;

  const blueprint = composeVisualBlueprint(synthesisPrompt, effectivePalette);

  const styleDirection =
    cleanText(input.style) ||
    (artDirection.styleId !== 'auto'
      ? `${artDirection.styleLabel} · ${blueprint.styleDescription}`
      : blueprint.styleDescription);
  const composition =
    artDirection.styleId !== 'auto' || artDirection.isIterativeEdit
      ? `${blueprint.compositionDescription}. ${artDirection.framing}`
      : blueprint.compositionDescription;
  const lighting =
    artDirection.styleId !== 'auto'
      ? `${blueprint.lightingDescription} (${artDirection.lighting})`
      : blueprint.lightingDescription;
  const palette =
    input.palette && input.palette.length > 0
      ? input.palette.slice(0, 5)
      : artDirection.paletteHex.length > 0
        ? artDirection.paletteHex
        : blueprint.paletteLabels;

  const cleanSharedContext = sharedContext
    ? sharedContext.replace(/\[(?:one_pice|crear_imagenes|crear_musica|canvas)\]\s*/gi, '').trim()
    : '';
  const contextHint = cleanSharedContext
    ? ` Referencia de contexto: ${cleanSharedContext.slice(0, 120)}.`
    : '';

  const visualPrompt = `${artDirection.optimizedPrompt}${contextHint}`.trim();

  const editSteps =
    action === 'edit'
      ? [
          artDirection.continuityNote || 'Preservar identidad y proporciones de los sujetos principales.',
          `Aplicar ajuste solicitado sobre ${prompt.slice(0, 80)}.`,
          `Unificar iluminación (${lighting}) y paleta (${palette.join(', ')}).`,
        ]
      : undefined;

  const spec: TitanImageSpec = {
    action,
    visualPrompt,
    negativeConstraints: [
      'sin texto superpuesto ilegible',
      'sin marcas de agua ni marcos artificiales',
      'sin anatomía deformada ni exceso de ruido visual',
    ],
    aspectRatio,
    styleDirection,
    composition,
    lighting,
    palette,
    artDirection,
    composedLayers: {
      environment: blueprint.environment,
      subjects: blueprint.subjects,
      atmosphereEffects: blueprint.atmosphereEffects,
      colorMood: blueprint.colorMood,
      axes: {
        environment: `${blueprint.axes.environmentAxis.environment} (${blueprint.axes.environmentAxis.terrainModifier})`,
        actionOrientation: `${blueprint.axes.actionOrientationAxis.posture}, rumbo ${blueprint.axes.actionOrientationAxis.headingDeg}°, ${blueprint.axes.actionOrientationAxis.plurality}`,
        lightingAtmosphere: `${blueprint.axes.lightingAtmosphereAxis.timeOfDay} · ${blueprint.axes.lightingAtmosphereAxis.colorMood}`,
        dynamicEntities: blueprint.axes.entitiesAxis.openEntityTokens,
      },
    },
    ...(editSteps ? { editSteps } : {}),
  };

  const generatedImage = stampLocalImageAsset(
    generateProceduralSvgImage(synthesisPrompt, spec, effectivePalette)
  );

  return {
    kind: 'crear_imagenes',
    summaryText: `Imagen generada (${action}, ${aspectRatio}, ${generatedImage.width}x${generatedImage.height}, ${blueprint.sceneMotif}): ${styleDirection}.`,
    spec,
    generatedImage,
    renderReadyPayload: {
      prompt: visualPrompt,
      aspectRatio,
      mode: action,
    },
  };
}

const handleCrearImagenes: TitanFunctionHandler<'crear_imagenes'> = async (input, ctx) => {
  const localOutput = buildLocalImageOutput(input, ctx.sharedWorkspaceContext);
  const effectiveAllowRemote =
    typeof input.allowRemoteOffload === 'boolean'
      ? input.allowRemoteOffload
      : ctx.allowRemoteOffload;

  if (ctx.imageAdapter || !ctx.externalEnhancer) {
    const resolution = await executeImageWithFallback(
      input,
      localOutput.spec,
      localOutput.generatedImage,
      ctx.imageAdapter,
      {
        forceFallback: input.forceFallback,
        allowRemoteOffload: effectiveAllowRemote,
        timeoutMs: input.timeoutMs ?? ctx.mediaTimeoutMs,
      }
    );

    if (resolution.origin === 'remote-adapter') {
      return {
        output: {
          ...localOutput,
          summaryText:
            resolution.summaryOverride ??
            `Imagen generada vía adaptador remoto (${resolution.adapterName}, ${localOutput.spec.aspectRatio}, ${resolution.asset.width}x${resolution.asset.height}).`,
          generatedImage: resolution.asset,
        },
        provider: 'titan-hybrid',
        origin: 'remote-adapter',
        fallbackUsed: false,
        mediaOrigin: 'remote-adapter',
        mediaAdapterName: resolution.adapterName,
      };
    }

    return {
      output: {
        ...localOutput,
        generatedImage: resolution.asset,
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: resolution.fallbackReason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: resolution.adapterName,
    };
  }

  if (input.forceFallback || effectiveAllowRemote === false) {
    const reason = input.forceFallback
      ? 'Respaldo local solicitado manualmente'
      : 'Política local Tier 1 activa (allowRemoteOffload deshabilitado)';
    return {
      output: {
        ...localOutput,
        generatedImage: stampLocalImageAsset(localOutput.generatedImage, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  }

  try {
    const enhanced = await runWithTimeout(
      ctx.externalEnhancer('crear_imagenes', input, localOutput),
      input.timeoutMs ?? ctx.mediaTimeoutMs ?? 2500
    );
    if (enhanced && (enhanced.spec || enhanced.generatedImage)) {
      const nextSpec = enhanced.spec ?? localOutput.spec;
      const hasRemoteImage = Boolean(enhanced.generatedImage);
      const nextOrigin: TitanMediaOrigin = hasRemoteImage ? 'remote-adapter' : 'local-fallback';
      const nextAsset = enhanced.generatedImage
        ? {
            ...enhanced.generatedImage,
            origin: enhanced.generatedImage.origin ?? ('remote-adapter' as const),
            fallbackUsed: false,
          }
        : stampLocalImageAsset(
            generateProceduralSvgImage(nextSpec.visualPrompt, nextSpec, input.palette),
            'Especificación mejorada con respaldo SVG local'
          );
      return {
        output: {
          ...localOutput,
          ...enhanced,
          spec: nextSpec,
          generatedImage: nextAsset,
          kind: 'crear_imagenes',
        },
        provider: 'titan-hybrid',
        origin: nextOrigin,
        fallbackUsed: false,
        mediaOrigin: nextOrigin,
        mediaAdapterName: nextAsset.adapterName ?? 'external-enhancer',
      };
    }
    const reason = 'Adaptador externo sin cambios útiles; se usó arte local';
    return {
      output: {
        ...localOutput,
        generatedImage: stampLocalImageAsset(localOutput.generatedImage, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Error en adaptador de imagen';
    return {
      output: {
        ...localOutput,
        generatedImage: stampLocalImageAsset(localOutput.generatedImage, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  }
};

// === 3. HANDLER `crear_musica` ===
function buildLocalMusicOutput(
  input: TitanMusicInput,
  sharedContext?: string
): TitanMusicOutput {
  const prompt = cleanText(input.prompt, 'Melodía ambiental synth cálida con piano suave');
  const blueprint = analyzeOpenMusicBlueprint(prompt, input);

  const genre = blueprint.genreLabel;
  const mood = blueprint.moodLabel;
  const bpm = blueprint.bpm;
  const musicalKey = blueprint.musicalKey;
  const durationSec =
    typeof input.durationSec === 'number' && input.durationSec >= 15 && input.durationSec <= 240
      ? Math.round(input.durationSec)
      : 60;
  const instrumentalOnly = Boolean(input.instrumentalOnly);
  const instruments = blueprint.instruments;

  const sections: TitanMusicSpec['sections'] = [
    {
      name: 'Intro',
      bars: 4,
      energy: 'baja',
      arrangement: `${instruments[0]} abre el motivo en escala ${blueprint.scaleMode}.`,
    },
    {
      name: 'Desarrollo',
      bars: 8,
      energy: 'media',
      arrangement: `Entran ${instruments.slice(1, 3).join(' y ')} en compás ${blueprint.timeSignature} a ${bpm} BPM.`,
    },
    {
      name: 'Clímax',
      bars: 8,
      energy: blueprint.energy >= 0.65 ? 'alta' : 'media',
      arrangement: `Tema completo en ${musicalKey} con ${instruments[instruments.length - 1]} al frente.`,
    },
    {
      name: 'Cierre',
      bars: 4,
      energy: 'baja',
      arrangement: 'Resolución armónica limpia y decaimiento natural.',
    },
  ];

  const cleanSharedContext = sharedContext
    ? sharedContext.replace(/\[(?:one_pice|crear_imagenes|crear_musica|canvas)\]\s*/gi, '').trim()
    : '';
  const contextHint = cleanSharedContext ? ` Contexto integrado: ${cleanSharedContext.slice(0, 100)}.` : '';
  const audioPrompt = `${genre}, ánimo ${mood}, ${bpm} BPM en ${musicalKey} (${blueprint.timeSignature}), instrumentos: ${instruments.join(', ')}. Inspiración: ${prompt}.${contextHint}`.trim();

  const spec: TitanMusicSpec = {
    title: prompt.slice(0, 48),
    genre,
    mood,
    bpm,
    musicalKey,
    timeSignature: blueprint.timeSignature,
    durationSec,
    instrumentalOnly,
    instruments,
    sections,
    audioPrompt,
    styleBlend: blueprint.styleElements,
    compositionAxes: {
      rhythm: `${bpm} BPM (${blueprint.timeSignature}), síncopa=${blueprint.grooveSyncopation}, percusión=${blueprint.percussionIntensity}`,
      harmony: `${musicalKey} · modo ${blueprint.scaleMode}`,
      melody: `contorno ${blueprint.axes.melodyAxis.contour} · densidad arpegio=${blueprint.arpDensity}`,
      timbreTexture: `${blueprint.leadTimbre} · ${instruments.join(', ')}`,
    },
    ...(instrumentalOnly ? {} : { lyricHook: blueprint.lyricHook }),
  };

  const generatedAudio = stampLocalAudioAsset(generateProceduralWavAudio(prompt, spec));

  return {
    kind: 'crear_musica',
    summaryText: `Pista "${spec.title}" (${genre}, ${bpm} BPM, ${musicalKey}, clip reproducible ${generatedAudio.durationSec}s).`,
    spec,
    generatedAudio,
  };
}

const handleCrearMusica: TitanFunctionHandler<'crear_musica'> = async (input, ctx) => {
  const localOutput = buildLocalMusicOutput(input, ctx.sharedWorkspaceContext);
  const effectiveAllowRemote =
    typeof input.allowRemoteOffload === 'boolean'
      ? input.allowRemoteOffload
      : ctx.allowRemoteOffload;

  if (ctx.musicAdapter || !ctx.externalEnhancer) {
    const resolution = await executeMusicWithFallback(
      input,
      localOutput.spec,
      localOutput.generatedAudio,
      ctx.musicAdapter,
      {
        forceFallback: input.forceFallback,
        allowRemoteOffload: effectiveAllowRemote,
        timeoutMs: input.timeoutMs ?? ctx.mediaTimeoutMs,
      }
    );

    if (resolution.origin === 'remote-adapter') {
      return {
        output: {
          ...localOutput,
          summaryText:
            resolution.summaryOverride ??
            `Pista "${localOutput.spec.title}" generada vía adaptador remoto (${resolution.adapterName}, ${localOutput.spec.bpm} BPM, ${resolution.asset.durationSec}s).`,
          generatedAudio: resolution.asset,
        },
        provider: 'titan-hybrid',
        origin: 'remote-adapter',
        fallbackUsed: false,
        mediaOrigin: 'remote-adapter',
        mediaAdapterName: resolution.adapterName,
      };
    }

    return {
      output: {
        ...localOutput,
        generatedAudio: resolution.asset,
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: resolution.fallbackReason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: resolution.adapterName,
    };
  }

  if (input.forceFallback || effectiveAllowRemote === false) {
    const reason = input.forceFallback
      ? 'Respaldo local solicitado manualmente'
      : 'Política local Tier 1 activa (allowRemoteOffload deshabilitado)';
    return {
      output: {
        ...localOutput,
        generatedAudio: stampLocalAudioAsset(localOutput.generatedAudio, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  }

  try {
    const enhanced = await runWithTimeout(
      ctx.externalEnhancer('crear_musica', input, localOutput),
      input.timeoutMs ?? ctx.mediaTimeoutMs ?? 2500
    );
    if (enhanced && (enhanced.spec || enhanced.generatedAudio)) {
      const nextSpec = enhanced.spec ?? localOutput.spec;
      const hasRemoteAudio = Boolean(enhanced.generatedAudio);
      const nextOrigin: TitanMediaOrigin = hasRemoteAudio ? 'remote-adapter' : 'local-fallback';
      const nextAsset = enhanced.generatedAudio
        ? {
            ...enhanced.generatedAudio,
            origin: enhanced.generatedAudio.origin ?? ('remote-adapter' as const),
            fallbackUsed: false,
          }
        : stampLocalAudioAsset(
            generateProceduralWavAudio(input.prompt, nextSpec),
            'Partitura mejorada con respaldo WAV local'
          );
      return {
        output: {
          ...localOutput,
          ...enhanced,
          spec: nextSpec,
          generatedAudio: nextAsset,
          kind: 'crear_musica',
        },
        provider: 'titan-hybrid',
        origin: nextOrigin,
        fallbackUsed: false,
        mediaOrigin: nextOrigin,
        mediaAdapterName: nextAsset.adapterName ?? 'external-enhancer',
      };
    }
    const reason = 'Adaptador externo sin cambios útiles; se usó síntesis local';
    return {
      output: {
        ...localOutput,
        generatedAudio: stampLocalAudioAsset(localOutput.generatedAudio, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Error en adaptador musical';
    return {
      output: {
        ...localOutput,
        generatedAudio: stampLocalAudioAsset(localOutput.generatedAudio, reason),
      },
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: reason,
      mediaOrigin: 'local-fallback',
      mediaAdapterName: 'titan-media-synth-local',
    };
  }
};

// === 4. HANDLER `canvas` ===
function buildLocalCanvasOutput(
  input: TitanCanvasInput,
  sharedContext?: string
): TitanCanvasOutput {
  const prompt = cleanText(input.prompt, 'Borrador modular listo para editar');
  const norm = normalizePlain(prompt);
  const existing = input.existingArtifact;
  const hasBlockUpdates = Array.isArray(input.blockUpdates) && input.blockUpdates.length > 0;
  const isEditAction = input.action === 'edit' || Boolean(existing) || hasBlockUpdates;

  const mode: TitanCanvasArtifact['mode'] =
    input.mode ??
    existing?.mode ??
    (/\b(diapositiva|presentacion|pitch|deck|slides)\b/.test(norm)
      ? 'slides'
      : /\b(codigo|programar|funcion|typescript|javascript|script|api|clase)\b/.test(norm)
        ? 'code'
        : 'document');

  const title = cleanText(input.title) || existing?.title || prompt.slice(0, 60);
  const language = cleanText(input.language) || existing?.language || 'typescript';
  const cleanSharedContext = sharedContext
    ? sharedContext.replace(/\[(?:one_pice|crear_imagenes|crear_musica|canvas)\]\s*/gi, '').trim()
    : '';
  const contextLine = cleanSharedContext
    ? `Contexto integrado: ${cleanSharedContext.slice(0, 140)}.`
    : 'Estructura ligera generada de forma modular.';

  let blocks: TitanCanvasArtifact['blocks'];

  if (existing && Array.isArray(existing.blocks) && existing.blocks.length > 0) {
    blocks = existing.blocks.map((block) => ({ ...block }));
  } else if (mode === 'code') {
    blocks = [
      {
        heading: 'Módulo base modular',
        kind: 'code',
        content: [
          `// ${title} (${language})`,
          'export interface TaskInput { topic: string; priority?: "baja" | "media" | "alta"; }',
          'export interface TaskResult { ok: boolean; summary: string; }',
          '',
          'export function executeModuleTask(input: TaskInput): TaskResult {',
          '  const cleanTopic = input.topic.trim();',
          '  if (!cleanTopic) return { ok: false, summary: "Tema requerido" };',
          '  return { ok: true, summary: `Procesado: ${cleanTopic} (${input.priority ?? "media"})` };',
          '}',
        ].join('\n'),
      },
      {
        heading: 'Notas de integración',
        kind: 'section',
        content: `${contextLine} Mantener ejecución sin bloqueos y con validación de entrada.`,
      },
    ];
  } else if (mode === 'slides') {
    blocks = [
      {
        heading: `Diapositiva 1 · ${title}`,
        kind: 'slide',
        content: `Objetivo central: ${prompt}.\n${contextLine}`,
      },
      {
        heading: 'Diapositiva 2 · Propuesta y flujo operativo',
        kind: 'slide',
        content: '1. Entrada unificada.\n2. Ejecución modular sin sobrecarga.\n3. Respaldo determinista inmediato.',
      },
      {
        heading: 'Diapositiva 3 · Siguientes pasos',
        kind: 'slide',
        content: 'Validación en consola, pruebas con usuarios reales e iteración ágil.',
      },
    ];
  } else {
    blocks = [
      {
        heading: '1. Resumen ejecutivo',
        kind: 'section',
        content: `${prompt}. ${contextLine}`,
      },
      {
        heading: '2. Desarrollo estructurado',
        kind: 'section',
        content:
          'Define alcance claro, responsables por área, entregables concretos y criterios medibles sin duplicar lógica.',
      },
      {
        heading: '3. Checklist de cierre',
        kind: 'section',
        content: '- Verificar coherencia.\n- Confirmar rendimiento ligero.\n- Validar respaldo local.',
      },
    ];
  }

  let appliedUpdates = 0;
  if (hasBlockUpdates && input.blockUpdates) {
    for (const update of input.blockUpdates) {
      if (
        typeof update.index === 'number' &&
        Number.isInteger(update.index) &&
        update.index >= 0 &&
        update.index < blocks.length
      ) {
        const current = blocks[update.index];
        blocks[update.index] = {
          ...current,
          heading:
            typeof update.heading === 'string' && update.heading.trim()
              ? update.heading.trim()
              : current.heading,
          content: typeof update.content === 'string' ? update.content : current.content,
        };
        appliedUpdates += 1;
      }
    }
  } else if (isEditAction && existing && cleanText(input.prompt)) {
    const firstBlock = blocks[0];
    if (firstBlock) {
      blocks[0] = {
        ...firstBlock,
        content: `${firstBlock.content}\n\n[Revisión]: ${prompt}`.trim(),
      };
      appliedUpdates += 1;
    }
  }

  const summary = isEditAction
    ? `Canvas (${mode}) "${title}" actualizado (${blocks.length} bloques, ${appliedUpdates} bloque(s) editado(s)).`
    : `Borrador Canvas (${mode}) "${title}" con ${blocks.length} bloques listos para editar.`;

  const artifact: TitanCanvasArtifact = {
    mode,
    title,
    summary,
    ...(mode === 'code' ? { language } : {}),
    blocks,
  };

  return {
    kind: 'canvas',
    summaryText: artifact.summary,
    artifact,
  };
}

const handleCanvas: TitanFunctionHandler<'canvas'> = async (input, ctx) => {
  const localOutput = buildLocalCanvasOutput(input, ctx.sharedWorkspaceContext);
  const effectiveAllowRemote =
    typeof input.allowRemoteOffload === 'boolean'
      ? input.allowRemoteOffload
      : ctx.allowRemoteOffload;

  if (input.forceFallback || effectiveAllowRemote === false || !ctx.externalEnhancer) {
    return {
      output: localOutput,
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: input.forceFallback
        ? 'Respaldo local solicitado manualmente'
        : effectiveAllowRemote === false
          ? 'Política local Tier 1 activa (allowRemoteOffload deshabilitado)'
          : 'Modo local ligero sin adaptador externo',
      mediaAdapterName: 'titan-canvas-local',
    };
  }

  try {
    const enhanced = await runWithTimeout(
      ctx.externalEnhancer('canvas', input, localOutput),
      input.timeoutMs ?? ctx.mediaTimeoutMs ?? 2500
    );
    if (enhanced && enhanced.artifact) {
      return {
        output: {
          ...localOutput,
          ...enhanced,
          kind: 'canvas',
        },
        provider: 'titan-hybrid',
        origin: 'remote-adapter',
        fallbackUsed: false,
        mediaAdapterName: 'external-enhancer',
      };
    }
    return {
      output: localOutput,
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: 'Adaptador externo sin cambios útiles; se usó borrador local',
      mediaAdapterName: 'titan-canvas-local',
    };
  } catch (error) {
    return {
      output: localOutput,
      provider: 'titan-local',
      origin: 'local-fallback',
      fallbackUsed: true,
      fallbackReason: error instanceof Error ? error.message : 'Error en adaptador de canvas',
      mediaAdapterName: 'titan-canvas-local',
    };
  }
};

export interface TitanRegistry {
  listMetadata(): TitanFunctionMetadata[];
  getMetadata(id: TitanFunctionId): TitanFunctionMetadata | undefined;
  getHandler<K extends TitanFunctionId>(id: K): TitanFunctionHandler<K>;
}

export function createTitanFunctionRegistry(): TitanRegistry {
  const handlers: { [K in TitanFunctionId]: TitanFunctionHandler<K> } = {
    one_pice: handleOnePice,
    crear_imagenes: handleCrearImagenes,
    crear_musica: handleCrearMusica,
    canvas: handleCanvas,
  };

  return {
    listMetadata() {
      return TITAN_FUNCTION_CATALOG.map((item) => ({ ...item, keywords: [...item.keywords] }));
    },
    getMetadata(id) {
      return TITAN_FUNCTION_CATALOG.find((item) => item.id === id);
    },
    getHandler<K extends TitanFunctionId>(id: K): TitanFunctionHandler<K> {
      const handler = handlers[id];
      if (!handler) {
        throw new Error(`Función de TITÁN no registrada: ${String(id)}`);
      }
      return handler;
    },
  };
}
