import type {
  TitanGeneratedAudioAsset,
  TitanGeneratedImageAsset,
  TitanImageSpec,
  TitanMusicInput,
  TitanMusicNoteEvent,
  TitanMusicSpec,
} from './titanTypes.ts';

/**
 * MOTOR DE SÍNTESIS AL VUELO DE TITÁN (src/titan/titanMediaSynth.ts)
 *
 * Estructurado en 4 etapas explícitas (visual y musical) optimizado para móviles y equipos sin GPU:
 *   1. Lectura por ejes (`readVisualAxes` / `readMusicAxes`)
 *   2. Expansión coherente sin alucinaciones (`expandCoherentVisualPlan` / `expandOpenMusicPlan`)
 *   3. Composición espacial o estructural por capas (`composeOpenScene` / `composeMusicTimeline`)
 *   4. Síntesis al vuelo con presupuesto sano (`buildDynamicEntitySilhouette` + `generateProceduralSvgImage` / `generateProceduralWavAudio`)
 */

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export const MAX_SVG_PRIMITIVES = 92;

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += has1 ? BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += has2 ? BASE64_CHARS[b2 & 0x3f] : '=';
  }
  return out;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveDimensions(aspectRatio: TitanImageSpec['aspectRatio']): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '1:1':
      return { width: 640, height: 640 };
    case '4:3':
      return { width: 720, height: 540 };
    case '3:4':
      return { width: 540, height: 720 };
    case '3:2':
      return { width: 750, height: 500 };
    case '9:16':
      return { width: 450, height: 800 };
    case '16:9':
    default:
      return { width: 800, height: 450 };
  }
}

// ============================================================================
// MOTOR VISUAL EN 4 ETAPAS
// ============================================================================

export type TitanVisualMotif = string;

export type TitanVisualEnvironment =
  | 'mars-desert'
  | 'pool-water'
  | 'underwater-ocean'
  | 'deep-space'
  | 'desert-dunes'
  | 'volcano-island'
  | 'open-sea'
  | 'city-skyline'
  | 'forest-valley'
  | 'sky-clouds'
  | 'studio-portrait'
  | 'open-creative';

export type TitanVisualSubject =
  | 'duel-fighters'
  | 'spaceship'
  | 'airplane'
  | 'submarine'
  | 'ship'
  | 'lighthouse'
  | 'shark'
  | 'fish-school'
  | 'whale-dolphin'
  | 'bird-flock'
  | 'rover-vehicle'
  | 'creature-fauna'
  | 'architecture'
  | 'character-hero'
  | 'music-prop'
  | 'abstract-prism'
  | 'planet-celestial'
  | `dynamic:${string}`;

export type TitanEntityBodyForm =
  | 'balloon-dome'
  | 'segmented-train'
  | 'tower-spire'
  | 'winged-craft'
  | 'polyhedral-crystal'
  | 'fusiform-aquatic'
  | 'capsule-vessel'
  | 'wheeled-chassis'
  | 'optical-instrument'
  | 'organic-creature'
  | 'duel-pair'
  | 'celestial-orb'
  | 'culinary-stack'
  | 'cup-vessel';

export interface TitanDynamicEntitySpec {
  id: string;
  label: string;
  archetype: string;
  bodyForm: TitanEntityBodyForm;
  anchorZone: 'sky' | 'water' | 'horizon' | 'ground' | 'center';
  pluralCount: number;
  hasWings: boolean;
  hasFins: boolean;
  hasDorsalFin: boolean;
  hasWheels: boolean;
  hasStruts: boolean;
  hasDomeOrCabin: boolean;
  hasAntennaOrMast: boolean;
  propulsion: 'flame' | 'contrail' | 'bubbles' | 'beam' | 'glow' | 'none';
  organicSegments: number;
  seed: number;
}

export interface PaletteScheme {
  skyTop: string;
  skyMid: string;
  horizon: string;
  accent: string;
  secondaryAccent: string;
  midground: string;
  foreground: string;
  highlight: string;
}

export interface TitanVisualAxes {
  cleanPrompt: string;
  normPrompt: string;
  seed: number;
  environmentAxis: {
    environment: TitanVisualEnvironment;
    terrainModifier: 'none' | 'snowy' | 'canyon' | 'lake' | 'reef';
    horizonRatio: number;
  };
  entitiesAxis: {
    recognizedSubjects: string[];
    openEntityTokens: string[];
    allEntityLabels: string[];
  };
  actionOrientationAxis: {
    posture: 'flying' | 'diving' | 'grounded' | 'floating' | 'clashing' | 'orbiting';
    headingDeg: number;
    motionEnergy: number;
    plurality: 'single' | 'plural';
    framing: 'close-up' | 'wide' | 'standard';
  };
  lightingAtmosphereAxis: {
    timeOfDay: 'day' | 'sunset' | 'night' | 'storm' | 'underwater';
    requestedCelestials: {
      sun: boolean;
      moon: boolean;
      stars: boolean;
      rings: boolean;
    };
    effects: string[];
    colorMood: string;
    palette: PaletteScheme;
  };
}

export interface TitanCoherentVisualPlan {
  axes: TitanVisualAxes;
  entities: TitanDynamicEntitySpec[];
  sceneMotif: string;
  styleDescription: string;
  compositionDescription: string;
  lightingDescription: string;
  paletteLabels: string[];
  primitiveBudget: number;
}

export interface TitanEntitySlot {
  x: number;
  y: number;
  scale: number;
  rotationDeg: number;
  flip: boolean;
}

export interface TitanOpenSceneComposition {
  width: number;
  height: number;
  horizonY: number;
  slots: Array<{ entity: TitanDynamicEntitySpec; slot: TitanEntitySlot }>;
  skyParticlesBudget: number;
  bubbleParticlesBudget: number;
  envDetailBudget: number;
}

export interface TitanVisualBlueprint {
  environment: TitanVisualEnvironment;
  subjects: string[];
  atmosphereEffects: string[];
  colorMood: string;
  sceneMotif: string;
  styleDescription: string;
  compositionDescription: string;
  lightingDescription: string;
  paletteLabels: string[];
  axes: TitanVisualAxes;
  plan: TitanCoherentVisualPlan;
}

// Palabras de entorno, estilo, conectores o atributos que NO deben convertirse en entidades fantasma
const VISUAL_NON_ENTITY_STOPWORDS = new Set([
  'un', 'una', 'unos', 'unas', 'el', 'la', 'los', 'las', 'lo', 'de', 'del', 'al', 'en', 'con', 'sin',
  'por', 'para', 'sobre', 'bajo', 'entre', 'hacia', 'desde', 'hasta', 'junto', 'tras', 'ante', 'como',
  'y', 'o', 'e', 'u', 'que', 'se', 'su', 'sus', 'mi', 'tu', 'muy', 'mas', 'menos', 'todo', 'toda',
  'imagen', 'ilustracion', 'dibujo', 'boceto', 'foto', 'visual', 'escena', 'arte', 'pintura', 'poster',
  'cartel', 'portada', 'cuadro', 'render', 'crea', 'crear', 'genera', 'generar', 'haz', 'hacer', 'dibuja',
  'dibujar', 'ilustra', 'ilustrar', 'visualiza', 'edita', 'editar', 'cambia', 'ajusta', 'estilo', 'fondo',
  // Entornos y tiempo
  'mar', 'oceano', 'ola', 'olas', 'agitadas', 'altamar', 'costa', 'acantilado', 'muelle', 'puerto', 'arrecife',
  'isla', 'archipielago', 'volcan', 'lava', 'erupcion', 'magma', 'crater', 'piscina', 'alberca', 'pileta',
  'azulejos', 'marte', 'marciano', 'marciana', 'planeta', 'rojo', 'rojas', 'duna', 'dunas', 'desierto',
  'arena', 'oasis', 'canon', 'canyon', 'valle', 'montana', 'montanas', 'bosque', 'selva', 'pradera', 'lago',
  'laguna', 'rio', 'cascada', 'glaciar', 'artico', 'nieve', 'nevado', 'nevada', 'hielo', 'espacio',
  'espacial', 'galaxia', 'cosmos', 'nebulosa', 'orbita', 'universo', 'estrellas', 'estrella', 'cielo',
  'nube', 'nubes', 'nublado', 'ciudad', 'urbano', 'urbana', 'rascacielos', 'calle', 'avenida', 'neon',
  'nocturno', 'nocturna', 'noche', 'dia', 'tarde', 'atardecer', 'amanecer', 'anochecer', 'ocaso', 'alba',
  'sol', 'luna', 'tormenta', 'rayo', 'rayos', 'relampago', 'relampagos', 'lluvia', 'aguacero', 'bruma',
  'niebla', 'viento', 'agua', 'aguas', 'profundo', 'profunda', 'profundas', 'abismo', 'sumergido', 'sumergida',
  // Adjetivos, acciones, términos musicales/canvas y colores frecuentes
  'minimalista', 'futurista', 'antiguo', 'antigua', 'gigante', 'enorme', 'pequeno', 'pequena', 'grande',
  'costero', 'costera', 'tormentoso', 'tormentosa', 'epico', 'epica', 'sereno', 'serena', 'calmo', 'calma',
  'tranquilo', 'tranquila', 'intenso', 'intensa', 'suave', 'agitado', 'agitada',
  'musica', 'cancion', 'pista', 'melodia', 'ritmo', 'audio', 'synthwave', 'synth', 'lofi', 'ambient',
  'jazz', 'bossa', 'tango', 'banda', 'sonora', 'canvas', 'plan', 'resumen', 'guion', 'diapositiva',
  'diapositivas', 'codigo', 'modulo', 'archivo', 'documento',
  'dorado', 'dorada', 'oro', 'azul', 'rojo', 'roja', 'verde', 'violeta', 'morado', 'purpura', 'lila',
  'esmeralda', 'cian', 'turquesa', 'rosa', 'magenta', 'carmesi', 'negro', 'negra', 'blanco', 'blanca',
  'oscuro', 'oscura', 'claro', 'clara', 'luminoso', 'luminosa', 'iluminado', 'iluminada', 'brillante',
  'bioluminiscente', 'flotante', 'flotando', 'volando', 'cruzando', 'nadando', 'navegando', 'aterrizando',
  'posado', 'posada', 'primer', 'plano', 'cerrado', 'detalle', 'macro', 'equilibrado', 'libre', 'real',
  'mecanico', 'mecanica', 'electrico', 'electrica', 'magnetico', 'magnetica', 'cristalino', 'cristalina',
  'geometria', 'geometrica', 'abstracto', 'abstracta', 'energia', 'ondas', 'onda', 'chispas', 'fuego',
  'luces', 'luz', 'colores', 'capas', 'fondo', 'marino', 'marina', 'aereo', 'aerea', 'solar', 'lunar',
]);

// Raíces ya cubiertas por sujetos reconocidos
const RECOGNIZED_ENTITY_WORDS = new Set([
  'combate', 'duelo', 'batalla', 'pelea', 'espada', 'espadas', 'sable', 'sables', 'espadachin', 'guerrero',
  'samurai', 'caballero', 'abordaje', 'pirata', 'piratas',
  'nave', 'cohete', 'transbordador', 'ovni', 'platillo', 'estacion', 'capsula', 'astronave', 'starship',
  'avion', 'aviones', 'aeroplano', 'jet', 'caza', 'avioneta', 'boeing', 'aeronave', 'helicoptero',
  'submarino', 'submarinos', 'batiscafo', 'sumergible', 'nautilus',
  'tiburon', 'tiburones', 'escualo', 'escualos',
  'pez', 'peces', 'cardumen', 'banco', 'trucha', 'salmon', 'carpa',
  'ballena', 'ballenas', 'delfin', 'delfines', 'orca', 'orcas',
  'ave', 'aves', 'pajaro', 'pajaros', 'gaviota', 'gaviotas', 'aguila', 'halcon', 'cuervo', 'buho', 'fenix',
  'barco', 'bergantin', 'galeon', 'velero', 'navio', 'flota', 'vela', 'velas',
  'faro', 'faros',
  'rover', 'auto', 'coche', 'carro', 'moto', 'vehiculo', 'camion', 'tanque', 'robot', 'mecha', 'androide',
  'explorador',
  'dragon', 'gato', 'lobo', 'zorro', 'mariposa', 'tortuga', 'criatura', 'pulpo', 'medusa',
  'castillo', 'piramide', 'templo', 'torre', 'puente', 'cupula', 'monumento', 'ruina', 'catedral', 'arco',
  'astronauta', 'buzo', 'capitan', 'heroe', 'heroina', 'viajero', 'persona', 'retrato', 'silueta', 'figura',
  'mago', 'bruja',
  'guitarra', 'piano', 'violin', 'bateria', 'saxofon', 'trompeta',
  'prisma', 'prismas', 'fractal', 'espiral', 'cubo', 'cristal',
  'anillo', 'anillos', 'saturno', 'cometa', 'eclipse',
]);

export function detectVisualEnvironment(normPrompt: string): TitanVisualEnvironment {
  if (/\b(piscina|alberca|pileta|azulejos|natacion|chapoteadero)\b/.test(normPrompt)) {
    return 'pool-water';
  }
  if (/\b(marte|marciano|marciana|planeta rojo|dunas rojas|suelo marciano)\b/.test(normPrompt)) {
    return 'mars-desert';
  }
  if (/\b(volcan|lava|erupcion|magma|crater|isla|archipielago)\b/.test(normPrompt)) {
    return 'volcano-island';
  }
  if (
    /\b(fondo marino|arrecife|coral|abismo marino|bajo el mar|bajo el agua|bajo agua|mar profundo|aguas profundas|sumergid[oa]|buceo)\b/.test(
      normPrompt
    )
  ) {
    return 'underwater-ocean';
  }
  if (/\b(desierto|duna|dunas|arena|oasis|canon|canyon|sabana)\b/.test(normPrompt)) {
    return 'desert-dunes';
  }
  if (
    /\b(ciudad|arquitectura|edificio|urbano|urbana|rascacielos|metropoli|neon|calle|avenida|cyberpunk)\b/.test(
      normPrompt
    )
  ) {
    return 'city-skyline';
  }
  if (
    /\b(bosque|montana|montanas|selva|valle|pradera|naturaleza|pinos|cascada|lago|laguna|glaciar|artico|nieve|nevado)\b/.test(
      normPrompt
    )
  ) {
    return 'forest-valley';
  }
  if (
    /\b(espacio|galaxia|cosmos|nebulosa|orbita|universo|agujero negro|asteroide|estrellas)\b/.test(
      normPrompt
    )
  ) {
    return 'deep-space';
  }
  if (/\b(mar|oceano|ola|oleaje|altamar|acantilado|muelle|puerto|costa)\b/.test(normPrompt)) {
    return 'open-sea';
  }
  if (
    /\b(cielo|nubes|avion|aviones|aeroplano|jet|caza|avioneta|helicoptero|gaviota|aguila|globo aerostatico)\b/.test(
      normPrompt
    )
  ) {
    return 'sky-clouds';
  }
  if (/\b(barco|bergantin|galeon|velero|navio|pirata)\b/.test(normPrompt)) {
    return 'open-sea';
  }
  if (
    /\b(submarino|tiburon|tiburones|escualo|pez|peces|cardumen|ballena|delfin|orca|medusa|kraken|pulpo)\b/.test(
      normPrompt
    )
  ) {
    return 'underwater-ocean';
  }
  if (/\b(retrato|rostro|busto|perfil)\b/.test(normPrompt)) {
    return 'studio-portrait';
  }
  return 'open-creative';
}

export function detectVisualSubjects(
  normPrompt: string,
  environment: TitanVisualEnvironment
): string[] {
  const subjects: string[] = [];

  if (
    /\b(combate|duelo|batalla|pelea|espada|sable|espadachin|guerrero|samurai|caballero|abordaje|chispas)\b/.test(
      normPrompt
    )
  ) {
    subjects.push('duel-fighters');
  }

  const explicitSpaceship =
    /\b(nave espacial|cohete|transbordador|ovni|platillo|estacion espacial|capsula espacial|astronave|starship)\b/.test(
      normPrompt
    ) ||
    (/\bnave\b/.test(normPrompt) &&
      !/\b(barco|pirata|vela|velas|mar|oceano|galeon|navio|bergantin)\b/.test(normPrompt));

  if (explicitSpaceship) {
    subjects.push('spaceship');
  }

  if (/\b(avion|aviones|aeroplano|jet|caza|avioneta|boeing|aeronave|helicoptero)\b/.test(normPrompt)) {
    subjects.push('airplane');
  }

  if (/\b(submarino|batiscafo|sumergible|nautilus)\b/.test(normPrompt)) {
    subjects.push('submarine');
  }

  if (/\b(tiburon|tiburones|escualo|escualos)\b/.test(normPrompt)) {
    subjects.push('shark');
  }

  if (/\b(pez|peces|cardumen|banco de peces|trucha|salmon|carpa)\b/.test(normPrompt)) {
    subjects.push('fish-school');
  }

  if (/\b(ballena|ballenas|delfin|delfines|orca|orcas)\b/.test(normPrompt)) {
    subjects.push('whale-dolphin');
  }

  if (/\b(ave|aves|pajaro|pajaros|gaviota|gaviotas|aguila|halcon|cuervo|buho|fenix)\b/.test(normPrompt)) {
    subjects.push('bird-flock');
  }

  if (/\b(barco|bergantin|galeon|velero|navio|flota|pirata|velas)\b/.test(normPrompt)) {
    subjects.push('ship');
  }

  if (/\b(faro)\b/.test(normPrompt)) {
    subjects.push('lighthouse');
  }

  if (
    /\b(rover|auto|coche|carro|moto|vehiculo|camion|tanque|robot|mecha|androide)\b/.test(
      normPrompt
    )
  ) {
    subjects.push('rover-vehicle');
  }

  if (/\b(medusa|pulpo|dragon|gato|lobo|zorro|mariposa|tortuga|criatura)\b/.test(normPrompt)) {
    subjects.push('creature-fauna');
  }

  if (
    /\b(castillo|piramide|templo|torre|puente|cupula|monumento|ruina|catedral|arco)\b/.test(
      normPrompt
    )
  ) {
    subjects.push('architecture');
  }

  if (
    /\b(astronauta|buzo|capitan|heroe|heroina|viajero|persona|retrato|silueta|figura|mago|bruja)\b/.test(
      normPrompt
    )
  ) {
    subjects.push('character-hero');
  }

  if (/\b(guitarra|piano|violin|nota musical|bateria|saxofon|trompeta)\b/.test(normPrompt)) {
    subjects.push('music-prop');
  }

  if (
    /\b(geometria|prisma|prismas|ondas de energia|fractal|espiral|cubo|abstracto|abstracta)\b/.test(
      normPrompt
    )
  ) {
    subjects.push('abstract-prism');
  }

  if (
    /\b(planeta|anillo|anillos|saturno|cometa|eclipse)\b/.test(normPrompt) &&
    environment !== 'mars-desert'
  ) {
    subjects.push('planet-celestial');
  }

  // Solo si pidió espacio profundo puro sin otro sujeto ni entidad abierta específica
  const openTokens = extractOpenEntityTokens(normPrompt);
  if (subjects.length === 0 && openTokens.length === 0) {
    if (environment === 'deep-space') {
      subjects.push('planet-celestial');
    } else if (environment === 'studio-portrait') {
      subjects.push('character-hero');
    }
  }

  for (const token of openTokens) {
    if (subjects.length >= 3) break;
    const slug = `dynamic:${token}`;
    if (!subjects.includes(slug)) {
      subjects.push(slug);
    }
  }

  return subjects.slice(0, 3);
}

function extractOpenEntityTokens(normPrompt: string): string[] {
  const cleaned = normPrompt
    .replace(/\b(reloj de arena)\b/g, 'reloj_arena')
    .replace(/\b(globo aerostatico)\b/g, 'globo_aerostatico')
    .replace(/\b(molino de viento)\b/g, 'molino_viento')
    .replace(/\b(tren electrico|tren magnetico)\b/g, 'tren');

  const rawWords = cleaned
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const candidates: string[] = [];
  for (const word of rawWords) {
    if (/^\d+$/.test(word)) continue;
    if (VISUAL_NON_ENTITY_STOPWORDS.has(word)) continue;
    if (RECOGNIZED_ENTITY_WORDS.has(word)) continue;
    if (!candidates.includes(word)) {
      candidates.push(word);
    }
  }
  return candidates.slice(0, 2);
}

function applyPromptColorOverrides(normPrompt: string, base: PaletteScheme): PaletteScheme {
  const next = { ...base };
  if (/\b(violeta|morado|purpura|lila)\b/.test(normPrompt)) {
    next.skyMid = '#4c1d95';
    next.secondaryAccent = '#c084fc';
    next.accent = '#f472b6';
  }
  if (/\b(esmeralda|verde neon)\b/.test(normPrompt)) {
    next.accent = '#34d399';
    next.secondaryAccent = '#a3e635';
  }
  if (/\b(dorado|oro)\b/.test(normPrompt)) {
    next.accent = '#fbbf24';
  }
  if (/\b(rosa|magenta)\b/.test(normPrompt)) {
    next.secondaryAccent = '#f43f5e';
  }
  if (/\b(cian|turquesa)\b/.test(normPrompt)) {
    next.accent = '#22d3ee';
  }
  if (/\b(carmesi|rojo)\b/.test(normPrompt) && !/\bmarte\b/.test(normPrompt)) {
    next.secondaryAccent = '#ef4444';
  }
  return next;
}

function selectPaletteScheme(
  normPrompt: string,
  env: TitanVisualEnvironment,
  primarySubject: string | undefined,
  effects: string[],
  userPalette?: string[]
): PaletteScheme {
  const customHex = (userPalette ?? []).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c.trim()));
  if (customHex.length >= 4) {
    return {
      skyTop: customHex[0],
      skyMid: customHex[1],
      horizon: customHex[2],
      accent: customHex[3],
      secondaryAccent: customHex[4] ?? customHex[3],
      midground: customHex[0],
      foreground: '#0f172a',
      highlight: '#f8fafc',
    };
  }

  const isStorm = effects.includes('storm-lightning');
  const isSunset = /\b(atardecer|amanecer|ocaso|dorado|alba|fuego)\b/.test(normPrompt);
  const isNight = /\b(noche|nocturn|oscuro|medianoche|espacio)\b/.test(normPrompt);

  let base: PaletteScheme;

  if (primarySubject === 'duel-fighters' && env !== 'pool-water' && env !== 'mars-desert') {
    base = isStorm
      ? {
          skyTop: '#090d16',
          skyMid: '#3b0764',
          horizon: '#b91c1c',
          accent: '#fbbf24',
          secondaryAccent: '#38bdf8',
          midground: '#1e1b4b',
          foreground: '#05070e',
          highlight: '#fef3c7',
        }
      : {
          skyTop: '#1f1024',
          skyMid: '#7f1d1d',
          horizon: '#ea580c',
          accent: '#fde047',
          secondaryAccent: '#fb7185',
          midground: '#2d1b3d',
          foreground: '#0c0a14',
          highlight: '#fffbeb',
        };
  } else {
    switch (env) {
      case 'mars-desert':
        base = {
          skyTop: '#240f17',
          skyMid: '#7c2d12',
          horizon: '#ea580c',
          accent: '#fdba74',
          secondaryAccent: '#38bdf8',
          midground: '#9a3412',
          foreground: '#431407',
          highlight: '#ffedd5',
        };
        break;
      case 'pool-water':
        base = {
          skyTop: '#cffafe',
          skyMid: '#06b6d4',
          horizon: '#0891b2',
          accent: '#fde047',
          secondaryAccent: '#67e8f9',
          midground: '#0e7490',
          foreground: '#164e63',
          highlight: '#ecfeff',
        };
        break;
      case 'underwater-ocean':
        base = {
          skyTop: '#06374a',
          skyMid: '#0e7490',
          horizon: '#22d3ee',
          accent: '#7dd3fc',
          secondaryAccent: '#38bdf8',
          midground: '#0c4a6e',
          foreground: '#042536',
          highlight: '#e0f2fe',
        };
        break;
      case 'sky-clouds':
        base = isStorm
          ? {
              skyTop: '#0f172a',
              skyMid: '#1e293b',
              horizon: '#475569',
              accent: '#fbbf24',
              secondaryAccent: '#60a5fa',
              midground: '#334155',
              foreground: '#0f172a',
              highlight: '#e2e8f0',
            }
          : isSunset
            ? {
                skyTop: '#1e3a8a',
                skyMid: '#c2410c',
                horizon: '#fbbf24',
                accent: '#fef08a',
                secondaryAccent: '#38bdf8',
                midground: '#1e293b',
                foreground: '#0f172a',
                highlight: '#fffbeb',
              }
            : {
                skyTop: '#0369a1',
                skyMid: '#38bdf8',
                horizon: '#bae6fd',
                accent: '#f8fafc',
                secondaryAccent: '#0284c7',
                midground: '#334155',
                foreground: '#0f172a',
                highlight: '#ffffff',
              };
        break;
      case 'desert-dunes':
        base = {
          skyTop: '#1e293b',
          skyMid: '#c2410c',
          horizon: '#f59e0b',
          accent: '#fef08a',
          secondaryAccent: '#38bdf8',
          midground: '#9a3412',
          foreground: '#451a03',
          highlight: '#fffbeb',
        };
        break;
      case 'volcano-island':
        base = /\b(volcan|lava|erupcion|crater)\b/.test(normPrompt)
          ? {
              skyTop: '#111827',
              skyMid: '#451a03',
              horizon: '#dc2626',
              accent: '#fb923c',
              secondaryAccent: '#fde047',
              midground: '#1e293b',
              foreground: '#090d16',
              highlight: '#fef08a',
            }
          : {
              skyTop: '#0c4a6e',
              skyMid: '#0284c7',
              horizon: '#bae6fd',
              accent: '#facc15',
              secondaryAccent: '#2dd4bf',
              midground: '#0f766e',
              foreground: '#064e3b',
              highlight: '#f0fdfa',
            };
        break;
      case 'city-skyline':
        base = {
          skyTop: '#090d16',
          skyMid: '#1e1b4b',
          horizon: '#1d4ed8',
          accent: '#38bdf8',
          secondaryAccent: '#f43f5e',
          midground: '#1e293b',
          foreground: '#09090b',
          highlight: '#e0f2fe',
        };
        break;
      case 'deep-space':
        base = {
          skyTop: '#020617',
          skyMid: '#1e1b4b',
          horizon: '#4f46e5',
          accent: '#fbbf24',
          secondaryAccent: '#a855f7',
          midground: '#312e81',
          foreground: '#090d16',
          highlight: '#f8fafc',
        };
        break;
      case 'forest-valley':
        base = isNight
          ? {
              skyTop: '#020617',
              skyMid: '#0f172a',
              horizon: '#1e3a8a',
              accent: '#38bdf8',
              secondaryAccent: '#a7f3d0',
              midground: '#1e293b',
              foreground: '#064e3b',
              highlight: '#e0f2fe',
            }
          : isSunset
            ? {
                skyTop: '#1e1b4b',
                skyMid: '#be123c',
                horizon: '#fb923c',
                accent: '#fde047',
                secondaryAccent: '#4ade80',
                midground: '#1e293b',
                foreground: '#052e16',
                highlight: '#fef3c7',
              }
            : {
                skyTop: '#0f292e',
                skyMid: '#1d4e4f',
                horizon: '#84cc16',
                accent: '#fde047',
                secondaryAccent: '#34d399',
                midground: '#134e4a',
                foreground: '#052e16',
                highlight: '#ecfccb',
              };
        break;
      case 'open-sea':
        base = isStorm
          ? {
              skyTop: '#0b1120',
              skyMid: '#1e293b',
              horizon: '#334155',
              accent: '#fbbf24',
              secondaryAccent: '#60a5fa',
              midground: '#0f172a',
              foreground: '#070b14',
              highlight: '#f8fafc',
            }
          : isSunset
            ? {
                skyTop: '#172554',
                skyMid: '#9a3412',
                horizon: '#f59e0b',
                accent: '#fef08a',
                secondaryAccent: '#38bdf8',
                midground: '#1e3a5f',
                foreground: '#0f172a',
                highlight: '#fffbeb',
              }
            : {
                skyTop: '#0c4a6e',
                skyMid: '#0284c7',
                horizon: '#7dd3fc',
                accent: '#fde047',
                secondaryAccent: '#38bdf8',
                midground: '#0369a1',
                foreground: '#082f49',
                highlight: '#f0f9ff',
              };
        break;
      case 'studio-portrait':
        base = {
          skyTop: '#18181b',
          skyMid: '#334155',
          horizon: '#64748b',
          accent: '#f59e0b',
          secondaryAccent: '#38bdf8',
          midground: '#1e293b',
          foreground: '#09090b',
          highlight: '#f8fafc',
        };
        break;
      case 'open-creative':
      default:
        base = isStorm
          ? {
              skyTop: '#090d16',
              skyMid: '#1e293b',
              horizon: '#475569',
              accent: '#38bdf8',
              secondaryAccent: '#f59e0b',
              midground: '#1e1b4b',
              foreground: '#020617',
              highlight: '#f1f5f9',
            }
          : {
              skyTop: '#0f172a',
              skyMid: '#1d4ed8',
              horizon: '#38bdf8',
              accent: '#fbbf24',
              secondaryAccent: '#f43f5e',
              midground: '#1e293b',
              foreground: '#0b1120',
              highlight: '#f8fafc',
            };
        break;
    }
  }

  return applyPromptColorOverrides(normPrompt, base);
}

/**
 * ETAPA VISUAL 1: LECTURA POR EJES
 * Separa entorno, entidades (cerradas y abiertas), acción/orientación e iluminación/atmósfera.
 */
export function readVisualAxes(prompt: string, userPalette?: string[]): TitanVisualAxes {
  const cleanPrompt = prompt.trim() || 'Escena creativa equilibrada';
  const normPrompt = normalizePlain(cleanPrompt);
  const seed = hashSeed(normPrompt);

  // Eje 1: Entorno
  const environment = detectVisualEnvironment(normPrompt);
  const terrainModifier: TitanVisualAxes['environmentAxis']['terrainModifier'] =
    /\b(glaciar|nieve|nevado|artico|iceberg|hielo)\b/.test(normPrompt)
      ? 'snowy'
      : /\b(canon|canyon|barranco|acantilado)\b/.test(normPrompt)
        ? 'canyon'
        : /\b(lago|laguna|rio)\b/.test(normPrompt)
          ? 'lake'
          : /\b(arrecife|coral)\b/.test(normPrompt)
            ? 'reef'
            : 'none';
  const horizonRatio =
    environment === 'pool-water' || environment === 'underwater-ocean' ? 0.2 : 0.62;

  // Eje 2: Sujetos / Entidades (reconocidas + abiertas al vuelo)
  const allSubjects = detectVisualSubjects(normPrompt, environment);
  const recognizedSubjects = allSubjects.filter((s) => !s.startsWith('dynamic:'));
  const openEntityTokens = allSubjects
    .filter((s) => s.startsWith('dynamic:'))
    .map((s) => s.slice('dynamic:'.length));

  // Eje 3: Acción y Orientación
  const isFlying = /\b(volando|vuela|vuelo|en el cielo|sobrevolando|elevandose|despegando|avion|globo|dron|ave|gaviota)\b/.test(
    normPrompt
  );
  const isDiving = /\b(bajo|sumergid[oa]|buceando|nadando|bajo el mar|bajo de una piscina|submarino|tiburon|peces|cardumen)\b/.test(
    normPrompt
  );
  const isClashing = /\b(duelo|combate|batalla|luchando|chispas|abordaje)\b/.test(normPrompt);
  const isOrbiting = /\b(orbita|espacio|espacial|galaxia|satelite)\b/.test(normPrompt);
  const isGrounded = /\b(posad[oa]|aterrizad[oa]|estacionad[oa]|en el suelo|cruzando|sobre rieles|tren|rover|faro|molino|castillo|templo)\b/.test(
    normPrompt
  );

  const posture: TitanVisualAxes['actionOrientationAxis']['posture'] = isClashing
    ? 'clashing'
    : isDiving
      ? 'diving'
      : isGrounded
        ? 'grounded'
        : isFlying
          ? 'flying'
          : isOrbiting
            ? 'orbiting'
            : 'floating';

  const headingDeg = /\b(subiendo|despegando|ascendiendo)\b/.test(normPrompt)
    ? -12
    : /\b(bajando|descendiendo|picada)\b/.test(normPrompt)
      ? 12
      : isFlying
        ? -6
        : 0;

  const plurality: 'single' | 'plural' =
    /\b(tiburones|escualos|peces|cardumen|bandada|aves|pajaros|gaviotas|aviones|barcos|flota|naves|varios|multiples)\b/.test(
      normPrompt
    )
      ? 'plural'
      : 'single';

  const framing: 'close-up' | 'wide' | 'standard' =
    /\b(primer plano|cerrado|detalle|macro)\b/.test(normPrompt)
      ? 'close-up'
      : /\b(panoramica|horizonte amplio|lejano)\b/.test(normPrompt)
        ? 'wide'
        : 'standard';

  // Eje 4: Iluminación y Atmósfera (cero celestes si no se pidieron explícitamente)
  const effects: string[] = [];
  if (/\b(tormenta|rayo|relampago|huracan)\b/.test(normPrompt)) {
    effects.push('storm-lightning', 'storm-clouds');
  }
  if (/\b(lluvia|aguacero|llovizna)\b/.test(normPrompt)) {
    effects.push('rain-streaks');
  }
  if (/\b(nube|nubes|nublado)\b/.test(normPrompt) || environment === 'sky-clouds') {
    effects.push('clouds');
  }
  const wantsStars =
    environment === 'deep-space' ||
    /\b(noche|nocturn|estrella|estrellas|cosmos|galaxia)\b/.test(normPrompt);
  if (wantsStars) {
    effects.push('stars');
  }
  if (
    environment === 'pool-water' ||
    environment === 'underwater-ocean' ||
    recognizedSubjects.includes('submarine') ||
    recognizedSubjects.includes('shark') ||
    recognizedSubjects.includes('fish-school')
  ) {
    effects.push('caustics', 'bubbles');
  }
  if (environment === 'mars-desert' || environment === 'desert-dunes') {
    effects.push('dust-haze');
  }
  if (/\b(nieve|hielo|invierno|glaciar|nevado)\b/.test(normPrompt)) {
    effects.push('snowflakes');
  }
  const wantsSun = /\b(sol|atardecer|amanecer|ocaso|alba|mediodia)\b/.test(normPrompt);
  if (wantsSun) {
    effects.push('sun-disc');
  }
  if (
    recognizedSubjects.includes('duel-fighters') ||
    /\b(chispas|lava|fuego|erupcion)\b/.test(normPrompt)
  ) {
    effects.push('sparks');
  }
  if (effects.length === 0) effects.push('clean-atmosphere');

  const isStorm = effects.includes('storm-lightning');
  const isNight = /\b(noche|nocturn|oscuro|medianoche|espacio)\b/.test(normPrompt);
  const isSunset = /\b(atardecer|amanecer|ocaso|dorado|alba)\b/.test(normPrompt);
  const timeOfDay: TitanVisualAxes['lightingAtmosphereAxis']['timeOfDay'] = isStorm
    ? 'storm'
    : environment === 'pool-water' || environment === 'underwater-ocean'
      ? 'underwater'
      : isNight
        ? 'night'
        : isSunset
          ? 'sunset'
          : 'day';

  const colorMood = isStorm
    ? 'tormentoso y contrastado'
    : isNight
      ? 'nocturno luminoso'
      : isSunset
        ? 'cálido de hora dorada'
        : environment === 'pool-water'
          ? 'acuático cristalino'
          : environment === 'mars-desert'
            ? 'marciano oxidado y atmosférico'
            : environment === 'sky-clouds'
              ? 'aéreo luminoso de cielos amplios'
              : 'equilibrado y nítido';

  const palette = selectPaletteScheme(
    normPrompt,
    environment,
    allSubjects[0],
    effects,
    userPalette
  );

  return {
    cleanPrompt,
    normPrompt,
    seed,
    environmentAxis: {
      environment,
      terrainModifier,
      horizonRatio,
    },
    entitiesAxis: {
      recognizedSubjects,
      openEntityTokens,
      allEntityLabels: allSubjects,
    },
    actionOrientationAxis: {
      posture,
      headingDeg,
      motionEnergy: isClashing || isStorm ? 0.9 : isFlying || isDiving ? 0.65 : 0.4,
      plurality,
      framing,
    },
    lightingAtmosphereAxis: {
      timeOfDay,
      requestedCelestials: {
        sun: wantsSun,
        moon: /\b(luna|lunas|fobos|deimos|noche)\b/.test(normPrompt),
        stars: wantsStars,
        rings: /\b(anillo|anillos|saturno)\b/.test(normPrompt) && environment !== 'mars-desert',
      },
      effects: Array.from(new Set(effects)),
      colorMood,
      palette,
    },
  };
}

function inferEntitySpecFromToken(
  subjectKey: string,
  axes: TitanVisualAxes,
  slotIndex: number
): TitanDynamicEntitySpec {
  const { environment } = axes.environmentAxis;
  const { posture, plurality } = axes.actionOrientationAxis;
  const norm = axes.normPrompt;
  const isDynamic = subjectKey.startsWith('dynamic:');
  const token = isDynamic ? subjectKey.slice('dynamic:'.length) : subjectKey;
  const entitySeed = hashSeed(`${axes.seed}|${subjectKey}|${slotIndex}`);

  const defaultAnchorForPosture = (): TitanDynamicEntitySpec['anchorZone'] => {
    if (posture === 'diving' || environment === 'pool-water' || environment === 'underwater-ocean') {
      return 'water';
    }
    if (posture === 'flying') return 'sky';
    if (posture === 'grounded') return 'horizon';
    return 'center';
  };

  if (!isDynamic) {
    switch (subjectKey) {
      case 'shark':
        return {
          id: subjectKey,
          label: 'tiburón con aleta dorsal y branquias',
          archetype: 'shark',
          bodyForm: 'fusiform-aquatic',
          anchorZone: 'water',
          pluralCount: plurality === 'plural' ? 3 : 1,
          hasWings: false,
          hasFins: true,
          hasDorsalFin: true,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'fish-school':
        return {
          id: subjectKey,
          label: 'cardumen de peces en formación',
          archetype: 'fish-school',
          bodyForm: 'fusiform-aquatic',
          anchorZone: 'water',
          pluralCount: 7,
          hasWings: false,
          hasFins: true,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'whale-dolphin':
        return {
          id: subjectKey,
          label: 'cetáceo marino con aleta caudal',
          archetype: 'whale-dolphin',
          bodyForm: 'fusiform-aquatic',
          anchorZone: 'water',
          pluralCount: 1,
          hasWings: false,
          hasFins: true,
          hasDorsalFin: true,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'airplane':
        return {
          id: subjectKey,
          label: 'avión en vuelo con alas en flecha y estela',
          archetype: 'airplane',
          bodyForm: 'winged-craft',
          anchorZone: 'sky',
          pluralCount: 1,
          hasWings: true,
          hasFins: true,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: true,
          hasAntennaOrMast: false,
          propulsion: 'contrail',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'bird-flock':
        return {
          id: subjectKey,
          label: 'bandada de aves en vuelo',
          archetype: 'bird-flock',
          bodyForm: 'winged-craft',
          anchorZone: 'sky',
          pluralCount: 4,
          hasWings: true,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'spaceship':
        return {
          id: subjectKey,
          label: 'nave espacial con cabina y propulsores',
          archetype: 'spaceship',
          bodyForm: 'capsule-vessel',
          anchorZone:
            environment === 'mars-desert' || environment === 'desert-dunes' ? 'horizon' : 'center',
          pluralCount: 1,
          hasWings: true,
          hasFins: true,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: /\b(aterriz|posada|suelo|estacionada)\b/.test(norm),
          hasDomeOrCabin: true,
          hasAntennaOrMast: true,
          propulsion: /\b(aterriz|posada|suelo|estacionada)\b/.test(norm) ? 'none' : 'flame',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'submarine':
        return {
          id: subjectKey,
          label: 'submarino con escotillas y periscopio',
          archetype: 'submarine',
          bodyForm: 'capsule-vessel',
          anchorZone: 'water',
          pluralCount: 1,
          hasWings: false,
          hasFins: true,
          hasDorsalFin: true,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: true,
          hasAntennaOrMast: true,
          propulsion: 'bubbles',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'ship':
        return {
          id: subjectKey,
          label: 'navío de velas desplegadas',
          archetype: 'ship',
          bodyForm: 'capsule-vessel',
          anchorZone: environment === 'deep-space' ? 'center' : 'water',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: true,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'lighthouse':
        return {
          id: subjectKey,
          label: 'faro costero con haz direccional',
          archetype: 'lighthouse',
          bodyForm: 'tower-spire',
          anchorZone: 'horizon',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: true,
          hasAntennaOrMast: true,
          propulsion: 'beam',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'duel-fighters':
        return {
          id: subjectKey,
          label: 'duelo dinámico con choque luminoso',
          archetype: 'duel-fighters',
          bodyForm: 'duel-pair',
          anchorZone: 'horizon',
          pluralCount: 2,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'glow',
          organicSegments: 2,
          seed: entitySeed,
        };
      case 'rover-vehicle':
        return {
          id: subjectKey,
          label: 'vehículo o autómata explorador',
          archetype: 'rover-vehicle',
          bodyForm: 'wheeled-chassis',
          anchorZone: 'horizon',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: true,
          hasStruts: false,
          hasDomeOrCabin: true,
          hasAntennaOrMast: true,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'creature-fauna':
        return {
          id: subjectKey,
          label: 'criatura orgánica protagonista',
          archetype: 'creature-fauna',
          bodyForm: 'organic-creature',
          anchorZone: defaultAnchorForPosture(),
          pluralCount: 1,
          hasWings: /\b(dragon|mariposa)\b/.test(norm),
          hasFins: /\b(medusa|pulpo|tortuga)\b/.test(norm),
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: true,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: /\b(bioluminiscente|luminos)\b/.test(norm) ? 'glow' : 'none',
          organicSegments: 3,
          seed: entitySeed,
        };
      case 'architecture':
        return {
          id: subjectKey,
          label: 'estructura arquitectónica',
          archetype: 'architecture',
          bodyForm: 'tower-spire',
          anchorZone: 'horizon',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: true,
          hasAntennaOrMast: true,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'character-hero':
        return {
          id: subjectKey,
          label: 'figura protagonista estilizada',
          archetype: 'character-hero',
          bodyForm: 'organic-creature',
          anchorZone: 'horizon',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'music-prop':
        return {
          id: subjectKey,
          label: 'motivo instrumental protagonista',
          archetype: 'music-prop',
          bodyForm: 'optical-instrument',
          anchorZone: 'center',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: true,
          propulsion: 'glow',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'planet-celestial':
        return {
          id: subjectKey,
          label: 'cuerpo planetario en el cielo',
          archetype: 'planet-celestial',
          bodyForm: 'celestial-orb',
          anchorZone: 'sky',
          pluralCount: 1,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'none',
          organicSegments: 1,
          seed: entitySeed,
        };
      case 'abstract-prism':
      default:
        return {
          id: subjectKey,
          label: 'prismas geométricos y ondas de energía',
          archetype: 'abstract-prism',
          bodyForm: 'polyhedral-crystal',
          anchorZone: 'center',
          pluralCount: 3,
          hasWings: false,
          hasFins: false,
          hasDorsalFin: false,
          hasWheels: false,
          hasStruts: false,
          hasDomeOrCabin: false,
          hasAntennaOrMast: false,
          propulsion: 'glow',
          organicSegments: 3,
          seed: entitySeed,
        };
    }
  }

  // Construcción paramétrica de entidad abierta NO prearmada a partir de rasgos semánticos del token
  const cleanLabel = token.replace(/_/g, ' ');
  let bodyForm: TitanEntityBodyForm = 'polyhedral-crystal';
  let anchorZone = defaultAnchorForPosture();
  let propulsion: TitanDynamicEntitySpec['propulsion'] = 'none';
  let hasWings = false;
  let hasFins = false;
  let hasWheels = false;
  let hasStruts = false;
  let hasDomeOrCabin = true;
  let hasAntennaOrMast = false;
  let organicSegments = 1;

  if (/(globo|aerostatico|dirigible|paracaidas|farol|linterna|burbuja|medusa)/.test(token)) {
    bodyForm = 'balloon-dome';
    anchorZone = 'sky';
    propulsion = 'glow';
    hasStruts = true;
  } else if (/(tren|ferrocarril|tranvia|vagon|serpiente|gusano|cienpies|oruga)/.test(token)) {
    bodyForm = 'segmented-train';
    anchorZone = 'horizon';
    hasWheels = /(tren|ferrocarril|tranvia|vagon)/.test(token);
    organicSegments = 3;
    propulsion = 'glow';
  } else if (/(molino|reloj|brujula|solenoide|helice|turbina|ventilador)/.test(token)) {
    bodyForm = /(reloj|brujula)/.test(token) ? 'polyhedral-crystal' : 'tower-spire';
    anchorZone = /(reloj|brujula)/.test(token) ? 'center' : 'horizon';
    hasWings = /molino/.test(token);
    hasAntennaOrMast = true;
  } else if (/(telescopio|microscopio|canon|satelite|radar|antena|faro)/.test(token)) {
    bodyForm = 'optical-instrument';
    anchorZone = /satelite/.test(token) ? 'sky' : 'horizon';
    hasStruts = true;
    hasAntennaOrMast = true;
    hasWings = /satelite/.test(token);
  } else if (/(dron|cuadricoptero|libelula|abeja|murcielago|colibri|pterodactilo)/.test(token)) {
    bodyForm = 'winged-craft';
    anchorZone = 'sky';
    hasWings = true;
    propulsion = 'glow';
  } else if (/(escarabajo|cangrejo|arana|camaleon|lagarto|dinosaurio|kraken|calamar)/.test(token)) {
    bodyForm = 'organic-creature';
    anchorZone = /(kraken|calamar)/.test(token) ? 'water' : 'horizon';
    hasStruts = true;
    hasFins = /(kraken|calamar)/.test(token);
    organicSegments = 3;
  } else if (/(hamburguesa|hamburguesas|burger|sandwich|torta|pastel|pizza)/.test(token)) {
    bodyForm = 'culinary-stack';
    anchorZone = 'center';
    hasDomeOrCabin = true;
    organicSegments = 3;
  } else if (/(cafe|taza|copa|vaso|botella|lampara|farolillo)/.test(token)) {
    bodyForm = 'cup-vessel';
    anchorZone = 'center';
    propulsion = 'glow';
  } else if (/(arbol|pino|palmera|cactus|flor|planta|hongo|seta)/.test(token)) {
    bodyForm = 'tower-spire';
    anchorZone = 'horizon';
    hasDomeOrCabin = true;
    organicSegments = 2;
  } else {
    // Heurística abierta por semilla cuando el sustantivo es completamente inédito
    const forms: TitanEntityBodyForm[] = [
      'polyhedral-crystal',
      'winged-craft',
      'optical-instrument',
      'organic-creature',
    ];
    bodyForm = forms[entitySeed % forms.length];
    hasAntennaOrMast = entitySeed % 2 === 0;
    hasStruts = anchorZone === 'horizon';
    hasWings = bodyForm === 'winged-craft';
  }

  return {
    id: subjectKey,
    label: cleanLabel,
    archetype: 'open-dynamic',
    bodyForm,
    anchorZone,
    pluralCount: 1,
    hasWings,
    hasFins,
    hasDorsalFin: false,
    hasWheels,
    hasStruts,
    hasDomeOrCabin,
    hasAntennaOrMast,
    propulsion,
    organicSegments,
    seed: entitySeed,
  };
}

function resolveCanonicalOrCompositeMotif(
  environment: TitanVisualEnvironment,
  subjects: string[]
): string {
  const mainSubject = subjects[0];

  if (mainSubject === 'duel-fighters' && (environment === 'open-sea' || environment === 'open-creative')) {
    return 'combat-duel';
  }
  if (environment === 'volcano-island' && subjects.length === 0) {
    return 'volcano-island';
  }
  if (environment === 'city-skyline' && subjects.length === 0) {
    return 'city-lights';
  }
  if (environment === 'open-creative' && mainSubject === 'abstract-prism') {
    return 'abstract-dynamic';
  }
  if (mainSubject === 'lighthouse' && environment === 'open-sea') {
    return 'lighthouse-coast';
  }
  if (mainSubject === 'ship' && environment === 'open-sea') {
    return 'ship-voyage';
  }
  if (environment === 'deep-space' && mainSubject === 'planet-celestial' && subjects.length === 1) {
    return 'space-cosmos';
  }
  if (environment === 'underwater-ocean' && subjects.length === 0) {
    return 'underwater-reef';
  }
  if (environment === 'forest-valley' && subjects.length === 0) {
    return 'forest-mountain';
  }
  if (environment === 'studio-portrait' && mainSubject === 'character-hero') {
    return 'portrait-character';
  }

  if (subjects.length > 0) {
    return `${subjects.join('+')}+${environment}`;
  }
  return environment;
}

const ENV_LABELS_ES: Record<TitanVisualEnvironment, string> = {
  'mars-desert': 'superficie marciana rojiza con cráteres y mesetas',
  'pool-water': 'piscina cristalina con retícula de azulejos y reflejos cáusticos',
  'underwater-ocean': 'mar profundo con luces filtradas y relieve submarino',
  'deep-space': 'espacio profundo con nebulosas y campo estelar',
  'desert-dunes': 'desierto de dunas amplias y horizonte despejado',
  'volcano-island': 'macizo insular y relieve volcánico sobre el agua',
  'open-sea': 'mar abierto con oleaje y espuma costera',
  'city-skyline': 'horizonte urbano de rascacielos iluminados',
  'forest-valley': 'cordillera y valle natural en capas atmosféricas',
  'sky-clouds': 'cielo abierto con capas de nubes y horizonte limpio',
  'studio-portrait': 'fondo editorial limpio con banda de contraste',
  'open-creative': 'escenario atmosférico limpio compuesto por capas',
};

/**
 * ETAPA VISUAL 2: EXPANSIÓN COHERENTE SIN ALUCINACIONES
 * Traduce los ejes en especificaciones morfológicas coherentes y establece el presupuesto SVG.
 */
export function expandCoherentVisualPlan(axes: TitanVisualAxes): TitanCoherentVisualPlan {
  const { environment } = axes.environmentAxis;
  const entities = axes.entitiesAxis.allEntityLabels.map((subjKey, idx) =>
    inferEntitySpecFromToken(subjKey, axes, idx)
  );
  const sceneMotif = resolveCanonicalOrCompositeMotif(environment, axes.entitiesAxis.allEntityLabels);

  const envDesc = ENV_LABELS_ES[environment];
  const subjDesc =
    entities.length > 0
      ? entities.map((e) => e.label).join(' junto a ')
      : 'relieve limpio del escenario';

  const styleDescription =
    entities.length > 0
      ? `Ilustración vectorial al vuelo combinando ${subjDesc} sobre ${envDesc}`
      : `Arte vectorial limpio (${axes.lightingAtmosphereAxis.colorMood}) centrado en ${envDesc}`;

  const compositionDescription =
    entities.length > 1
      ? `Escena multicapa con ${entities[0].label} al centro y ${entities
          .slice(1)
          .map((e) => e.label)
          .join(', ')} en planos secundarios sobre ${envDesc}`
      : `Encuadre directo de ${subjDesc} integrado dentro de ${envDesc} (${axes.actionOrientationAxis.posture})`;

  const lightingDescription = axes.lightingAtmosphereAxis.effects.includes('storm-lightning')
    ? 'Nubes densas, relámpagos y contraluz frío sobre la escena'
    : environment === 'pool-water'
      ? 'Luz cenital filtrada en el agua con reflejos cáusticos sobre azulejos'
      : environment === 'mars-desert'
        ? 'Luz rasante ocre marciana con relieve en primer plano'
        : axes.lightingAtmosphereAxis.timeOfDay === 'night'
          ? 'Iluminación nocturna de contraste con focos cálidos y cian'
          : 'Iluminación atmosférica limpia coherente con el entorno';

  const paletteLabels =
    environment === 'mars-desert'
      ? ['Cielo ocre oscuro', 'Terracota Marte', 'Ámbar cálido', 'Titanio claro']
      : environment === 'pool-water'
        ? ['Turquesa piscina', 'Cian cristal', 'Azul azulejo', 'Blanco espuma']
        : environment === 'sky-clouds'
          ? ['Azul cielo', 'Celeste claro', 'Blanco nube', 'Acero aeronáutico']
          : environment === 'deep-space'
            ? ['Negro cosmos', 'Violeta nebulosa', 'Dorado estelar', 'Cian orbital']
            : ['Azul profundo', 'Cian atmosférico', 'Ámbar acento', 'Pizarra'];

  return {
    axes,
    entities,
    sceneMotif,
    styleDescription,
    compositionDescription,
    lightingDescription,
    paletteLabels,
    primitiveBudget: MAX_SVG_PRIMITIVES,
  };
}

/**
 * ETAPA VISUAL 3: COMPOSICIÓN ESPACIAL POR CAPAS
 * Ubica las entidades en planos espaciales no solapados respetando presupuesto ligero móvil.
 */
export function composeOpenScene(
  axes: TitanVisualAxes,
  plan: TitanCoherentVisualPlan,
  width: number,
  height: number
): TitanOpenSceneComposition {
  const horizonY = Math.round(height * axes.environmentAxis.horizonRatio);
  const env = axes.environmentAxis.environment;
  const isCloseUp = axes.actionOrientationAxis.framing === 'close-up';

  const slots = plan.entities.map((entity, idx) => {
    const x =
      idx === 0
        ? Math.round(width * (entity.archetype === 'lighthouse' ? 0.68 : 0.5))
        : idx === 1
          ? Math.round(width * 0.77)
          : Math.round(width * 0.23);

    const baseScale = (isCloseUp ? 1.14 : 1) * (idx === 0 ? 1 : 0.68);
    let y = Math.round(horizonY - 34);

    if (entity.anchorZone === 'sky') {
      y = env === 'sky-clouds' ? Math.round(height * 0.4) : Math.round(height * 0.28);
    } else if (entity.anchorZone === 'water') {
      y =
        env === 'pool-water' || env === 'underwater-ocean'
          ? Math.round(height * 0.53)
          : Math.round(horizonY + 34);
    } else if (entity.anchorZone === 'horizon') {
      y =
        entity.archetype === 'spaceship'
          ? Math.round(horizonY - 26)
          : Math.round(horizonY + 8);
    } else if (entity.anchorZone === 'center') {
      y = Math.round(height * 0.48);
    }

    return {
      entity,
      slot: {
        x,
        y,
        scale: baseScale,
        rotationDeg: entity.anchorZone === 'sky' ? axes.actionOrientationAxis.headingDeg : 0,
        flip: false,
      },
    };
  });

  const skyParticlesBudget = axes.environmentAxis.environment === 'deep-space' ? 28 : 16;
  const bubbleParticlesBudget = axes.lightingAtmosphereAxis.effects.includes('bubbles') ? 10 : 0;
  const envDetailBudget = 24;

  return {
    width,
    height,
    horizonY,
    slots,
    skyParticlesBudget,
    bubbleParticlesBudget,
    envDetailBudget,
  };
}

export function composeVisualBlueprint(
  prompt: string,
  userPalette?: string[]
): TitanVisualBlueprint {
  const axes = readVisualAxes(prompt, userPalette);
  const plan = expandCoherentVisualPlan(axes);

  return {
    environment: axes.environmentAxis.environment,
    subjects: axes.entitiesAxis.allEntityLabels,
    atmosphereEffects: axes.lightingAtmosphereAxis.effects,
    colorMood: axes.lightingAtmosphereAxis.colorMood,
    sceneMotif: plan.sceneMotif,
    styleDescription: plan.styleDescription,
    compositionDescription: plan.compositionDescription,
    lightingDescription: plan.lightingDescription,
    paletteLabels: plan.paletteLabels,
    axes,
    plan,
  };
}

export function detectVisualMotif(normPrompt: string): TitanVisualMotif {
  return composeVisualBlueprint(normPrompt).sceneMotif;
}

// === CONSTRUCTORES DE ENTORNO Y SILUETAS AL VUELO (ETAPA 4) ===

function buildWavesLayer(
  width: number,
  height: number,
  horizonY: number,
  colors: PaletteScheme,
  rng: () => number,
  agitated: boolean
): string {
  const rows: string[] = [];
  const bandCount = agitated ? 4 : 3;
  for (let b = 0; b < bandCount; b += 1) {
    const baseY = Math.round(horizonY + (b / bandCount) * (height - horizonY) * 0.78);
    const amp = agitated ? 12 + b * 4 : 5 + b * 2;
    const step = Math.round(width / 6);
    const pts: string[] = [`M 0 ${baseY}`];
    for (let x = 0; x < width; x += step) {
      const midX = x + Math.round(step / 2);
      const nextX = Math.min(width, x + step);
      const peakY = Math.round(baseY - amp * (0.7 + rng() * 0.6));
      const troughY = Math.round(baseY + amp * 0.35);
      pts.push(`Q ${midX} ${peakY} ${nextX} ${troughY}`);
    }
    pts.push(`L ${width} ${height} L 0 ${height} Z`);
    const fill = b % 2 === 0 ? colors.midground : colors.foreground;
    const op = (0.45 + b * 0.16).toFixed(2);
    rows.push(`<path d="${pts.join(' ')}" fill="${fill}" fill-opacity="${op}" />`);
    if (b >= 1) {
      rows.push(
        `<path d="${pts.slice(0, -1).join(' ')}" fill="none" stroke="${colors.highlight}" stroke-opacity="${agitated ? '0.36' : '0.18'}" stroke-width="${agitated ? '1.8' : '1.1'}" />`
      );
    }
  }
  return rows.join('');
}

function buildCloudBank(width: number, height: number, colors: PaletteScheme, darkStorm: boolean): string {
  const fill = darkStorm ? colors.foreground : colors.highlight;
  const opacity = darkStorm ? '0.78' : '0.45';
  const y1 = Math.round(height * 0.14);
  const y2 = Math.round(height * 0.22);
  return `
    <path d="M -20 ${y1} Q ${Math.round(width * 0.12)} ${y1 - 44} ${Math.round(width * 0.28)} ${y1 - 12} Q ${Math.round(width * 0.44)} ${y1 - 52} ${Math.round(width * 0.62)} ${y1 - 14} Q ${Math.round(width * 0.8)} ${y1 - 48} ${width + 20} ${y1 - 8} L ${width + 20} 0 L -20 0 Z" fill="${fill}" fill-opacity="${opacity}" />
    <ellipse cx="${Math.round(width * 0.24)}" cy="${y2}" rx="86" ry="22" fill="${fill}" fill-opacity="${darkStorm ? '0.48' : '0.32'}" />
    <ellipse cx="${Math.round(width * 0.72)}" cy="${Math.round(y2 + 12)}" rx="102" ry="24" fill="${fill}" fill-opacity="${darkStorm ? '0.42' : '0.28'}" />
  `;
}

function renderEnvironmentLayer(
  axes: TitanVisualAxes,
  composition: TitanOpenSceneComposition,
  colors: PaletteScheme,
  rng: () => number
): string {
  const { width, height, horizonY } = composition;
  const env = axes.environmentAxis.environment;
  const modifier = axes.environmentAxis.terrainModifier;
  const normPrompt = axes.normPrompt;
  const isStorm = axes.lightingAtmosphereAxis.effects.includes('storm-lightning');
  const hasDuel = axes.entitiesAxis.recognizedSubjects.includes('duel-fighters');
  const wantsMoons = axes.lightingAtmosphereAxis.requestedCelestials.moon;

  if (env === 'pool-water') {
    const surfaceY = Math.round(height * 0.19);
    const floorY = Math.round(height * 0.78);
    const tileLines: string[] = [];
    for (let x = 0; x <= width; x += Math.round(width / 6)) {
      const topX = Math.round(width * 0.5 + (x - width * 0.5) * 0.72);
      tileLines.push(
        `<line x1="${topX}" y1="${surfaceY}" x2="${topX}" y2="${floorY}" stroke="${colors.highlight}" stroke-opacity="0.16" stroke-width="1" />`,
        `<line x1="${topX}" y1="${floorY}" x2="${x}" y2="${height}" stroke="${colors.highlight}" stroke-opacity="0.24" stroke-width="1.2" />`
      );
    }
    for (let row = 0; row < 3; row += 1) {
      const ry = Math.round(surfaceY + ((floorY - surfaceY) * (row + 1)) / 4);
      tileLines.push(
        `<line x1="0" y1="${ry}" x2="${width}" y2="${ry}" stroke="${colors.highlight}" stroke-opacity="0.16" stroke-width="1" />`
      );
    }
    const rays: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const rx = Math.round(width * (0.18 + i * 0.26));
      rays.push(
        `<polygon points="${rx},${surfaceY} ${rx + 46},${surfaceY} ${rx + 115},${height} ${rx + 26},${height}" fill="${colors.highlight}" fill-opacity="0.13" />`
      );
    }
    return `
      <rect width="${width}" height="${surfaceY}" fill="${colors.skyTop}" fill-opacity="0.92" />
      <rect y="${surfaceY}" width="${width}" height="${height - surfaceY}" fill="url(#skyGrad)" />
      <path d="M 0 ${surfaceY} Q ${Math.round(width * 0.25)} ${surfaceY - 9} ${Math.round(width * 0.5)} ${surfaceY} T ${width} ${surfaceY} L ${width} ${surfaceY + 18} L 0 ${surfaceY + 18} Z" fill="${colors.highlight}" fill-opacity="0.45" />
      <rect x="0" y="${floorY}" width="${width}" height="${height - floorY}" fill="${colors.foreground}" fill-opacity="0.45" />
      ${tileLines.join('')}
      ${rays.join('')}
    `;
  }

  if (env === 'mars-desert') {
    const mesaY = Math.round(horizonY - 26);
    const moonsMarkup = wantsMoons
      ? `<circle cx="${Math.round(width * 0.8)}" cy="${Math.round(height * 0.18)}" r="9" fill="${colors.highlight}" fill-opacity="0.65" />`
      : '';
    return `
      ${moonsMarkup}
      <polygon points="0,${horizonY} ${Math.round(width * 0.12)},${mesaY - 18} ${Math.round(width * 0.28)},${mesaY - 18} ${Math.round(width * 0.36)},${horizonY} ${Math.round(width * 0.64)},${horizonY} ${Math.round(width * 0.74)},${mesaY - 32} ${Math.round(width * 0.9)},${mesaY - 28} ${width},${horizonY}" fill="${colors.midground}" fill-opacity="0.72" />
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      <path d="M 0 ${horizonY + 26} Q ${Math.round(width * 0.35)} ${horizonY + 8} ${Math.round(width * 0.72)} ${horizonY + 34} T ${width} ${horizonY + 20} L ${width} ${height} L 0 ${height} Z" fill="${colors.foreground}" fill-opacity="0.55" />
      <ellipse cx="${Math.round(width * 0.24)}" cy="${Math.round(height * 0.83)}" rx="48" ry="11" fill="${colors.foreground}" fill-opacity="0.7" stroke="${colors.horizon}" stroke-opacity="0.42" stroke-width="2" />
      <ellipse cx="${Math.round(width * 0.78)}" cy="${Math.round(height * 0.87)}" rx="34" ry="8" fill="${colors.foreground}" fill-opacity="0.65" stroke="${colors.horizon}" stroke-opacity="0.35" stroke-width="1.5" />
    `;
  }

  if (env === 'sky-clouds') {
    const clouds = buildCloudBank(width, height, colors, isStorm);
    return `
      ${clouds}
      <path d="M 0 ${height} L 0 ${Math.round(height * 0.8)} Q ${Math.round(width * 0.28)} ${Math.round(height * 0.72)} ${Math.round(width * 0.56)} ${Math.round(height * 0.82)} T ${width} ${Math.round(height * 0.77)} L ${width} ${height} Z" fill="${colors.highlight}" fill-opacity="0.22" />
    `;
  }

  if (env === 'desert-dunes') {
    const canyonBackdrop =
      modifier === 'canyon'
        ? `<polygon points="0,${horizonY} ${Math.round(width * 0.14)},${horizonY - 68} ${Math.round(width * 0.32)},${horizonY - 64} ${Math.round(width * 0.42)},${horizonY} ${Math.round(width * 0.62)},${horizonY} ${Math.round(width * 0.74)},${horizonY - 82} ${Math.round(width * 0.92)},${horizonY - 76} ${width},${horizonY}" fill="${colors.midground}" fill-opacity="0.78" />`
        : '';
    return `
      ${canyonBackdrop}
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      <path d="M 0 ${horizonY + 22} Q ${Math.round(width * 0.28)} ${horizonY - 24} ${Math.round(width * 0.64)} ${horizonY + 26} T ${width} ${horizonY + 10} L ${width} ${height} L 0 ${height} Z" fill="${colors.midground}" fill-opacity="0.82" />
      <path d="M 0 ${Math.round(height * 0.82)} Q ${Math.round(width * 0.5)} ${Math.round(height * 0.7)} ${width} ${Math.round(height * 0.84)} L ${width} ${height} L 0 ${height} Z" fill="${colors.foreground}" />
    `;
  }

  if (env === 'underwater-ocean') {
    const rays: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const rx = Math.round(width * (0.18 + i * 0.26));
      rays.push(
        `<polygon points="${rx},0 ${rx + 42},0 ${rx + 125},${height} ${rx + 28},${height}" fill="${colors.highlight}" fill-opacity="0.1" />`
      );
    }
    const surfaceWaveY = Math.round(height * 0.14);
    return `
      <rect width="${width}" height="${height}" fill="url(#skyGrad)" />
      <path d="M 0 ${surfaceWaveY} Q ${Math.round(width * 0.25)} ${surfaceWaveY - 10} ${Math.round(width * 0.5)} ${surfaceWaveY} T ${width} ${surfaceWaveY} L ${width} 0 L 0 0 Z" fill="${colors.highlight}" fill-opacity="0.2" />
      ${rays.join('')}
      <path d="M 0 ${height} L 0 ${Math.round(height * 0.8)} Q ${Math.round(width * 0.25)} ${Math.round(height * 0.71)} ${Math.round(width * 0.48)} ${Math.round(height * 0.82)} T ${width} ${Math.round(height * 0.76)} L ${width} ${height} Z" fill="${colors.foreground}" />
    `;
  }

  if (env === 'deep-space') {
    return `
      <ellipse cx="${Math.round(width * 0.35)}" cy="${Math.round(height * 0.34)}" rx="${Math.round(width * 0.34)}" ry="${Math.round(height * 0.14)}" transform="rotate(-16 ${Math.round(width * 0.35)} ${Math.round(height * 0.34)})" fill="${colors.secondaryAccent}" fill-opacity="0.16" />
      <path d="M 0 ${height} Q ${Math.round(width * 0.5)} ${Math.round(height * 0.8)} ${width} ${height} Z" fill="${colors.foreground}" fill-opacity="0.65" />
    `;
  }

  if (env === 'volcano-island') {
    const cx = Math.round(width * 0.52);
    const baseLeft = Math.round(width * 0.14);
    const baseRight = Math.round(width * 0.9);
    const peakY = Math.round(height * 0.25);
    const isErupting = /\b(volcan|lava|erupcion|crater|magma)\b/.test(normPrompt);
    return `
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      ${buildWavesLayer(width, height, horizonY, colors, rng, isStorm || hasDuel)}
      <polygon points="${baseLeft},${horizonY + 24} ${cx - 95},${horizonY - 60} ${cx - 34},${peakY} ${cx + 34},${peakY} ${cx + 105},${horizonY - 52} ${baseRight},${horizonY + 24}" fill="${colors.foreground}" />
      ${
        isErupting
          ? `
        <polygon points="${cx - 28},${peakY} ${cx - 58},24 ${cx + 58},24 ${cx + 28},${peakY}" fill="${colors.accent}" fill-opacity="0.32" />
        <path d="M ${cx - 12} ${peakY} Q ${cx - 24} ${peakY + 60} ${cx - 8} ${horizonY + 12}" fill="none" stroke="${colors.accent}" stroke-width="6" stroke-linecap="round" />
        <path d="M ${cx + 8} ${peakY} Q ${cx + 32} ${peakY + 55} ${cx + 42} ${horizonY + 8}" fill="none" stroke="${colors.secondaryAccent}" stroke-width="4.5" stroke-linecap="round" />
        <ellipse cx="${cx}" cy="${peakY}" rx="34" ry="8" fill="${colors.secondaryAccent}" />
      `
          : `
        <path d="M ${baseLeft + 20} ${horizonY + 18} Q ${cx} ${horizonY - 12} ${baseRight - 20} ${horizonY + 18}" fill="${colors.secondaryAccent}" fill-opacity="0.7" />
      `
      }
    `;
  }

  if (env === 'city-skyline') {
    const buildings: string[] = [];
    const cols = 10;
    const step = Math.ceil(width / cols);
    for (let i = 0; i < cols; i += 1) {
      const bx = i * step;
      const bh = Math.round(height * (0.18 + rng() * 0.34));
      const by = horizonY - bh + 24;
      const tone = i % 2 === 0 ? colors.foreground : colors.midground;
      buildings.push(`<rect x="${bx}" y="${by}" width="${step - 2}" height="${bh + 40}" fill="${tone}" />`);
      buildings.push(
        `<rect x="${bx + 6}" y="${by + 12}" width="${Math.max(4, step - 14)}" height="4" fill="${i % 3 === 0 ? colors.secondaryAccent : colors.accent}" fill-opacity="0.76" />`
      );
    }
    return `
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      ${buildings.join('')}
    `;
  }

  if (env === 'forest-valley') {
    const ridge1: string[] = [`0,${horizonY}`];
    const ridge2: string[] = [`0,${horizonY + 12}`];
    for (let i = 0; i <= 6; i += 1) {
      const x = Math.round((i / 6) * width);
      ridge1.push(`${x},${Math.round(horizonY - 22 - rng() * 88)}`);
      ridge2.push(`${x},${Math.round(horizonY + 8 - rng() * 44)}`);
    }
    ridge1.push(`${width},${horizonY}`);
    ridge2.push(`${width},${horizonY + 12}`);

    const ridgeFill = modifier === 'snowy' ? colors.highlight : colors.midground;
    const trees: string[] = [];
    if (modifier !== 'snowy') {
      for (let i = 0; i < 8; i += 1) {
        const tx = Math.round((i / 7) * width + (rng() - 0.5) * 18);
        const th = Math.round(32 + rng() * 36);
        const ty = Math.round(horizonY + 26);
        trees.push(
          `<polygon points="${tx},${ty - th} ${tx - 15},${ty} ${tx + 15},${ty}" fill="${colors.foreground}" />`
        );
      }
    }
    return `
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      <polygon points="${ridge1.join(' ')}" fill="${ridgeFill}" fill-opacity="${modifier === 'snowy' ? '0.62' : '0.78'}" />
      <polygon points="${ridge2.join(' ')}" fill="${colors.foreground}" fill-opacity="0.68" />
      ${trees.join('')}
    `;
  }

  if (env === 'open-sea') {
    return `
      <rect x="0" y="${horizonY}" width="${width}" height="${height - horizonY}" fill="url(#groundGrad)" />
      ${buildWavesLayer(width, height, horizonY, colors, rng, isStorm || hasDuel)}
    `;
  }

  if (env === 'studio-portrait') {
    return `<polygon points="0,0 ${Math.round(width * 0.62)},0 ${Math.round(width * 0.38)},${height} 0,${height}" fill="${colors.midground}" fill-opacity="0.42" />`;
  }

  const waveY = Math.round(height * 0.66);
  return `
    <path d="M 0 ${waveY} C ${Math.round(width * 0.3)} ${waveY - 40}, ${Math.round(width * 0.7)} ${waveY + 40}, ${width} ${waveY - 10} L ${width} ${height} L 0 ${height} Z" fill="${colors.foreground}" fill-opacity="0.64" />
  `;
}

function renderSharkGraphic(
  x: number,
  y: number,
  scale: number,
  colors: PaletteScheme,
  flip = false
): string {
  const dir = flip ? -scale : scale;
  return `
    <g transform="translate(${x} ${y}) scale(${dir.toFixed(2)} ${scale.toFixed(2)})">
      <path d="M -8 -18 L 12 -52 L 24 -16 Z" fill="${colors.foreground}" />
      <path d="M 8 10 L -14 34 L 24 16 Z" fill="${colors.foreground}" />
      <path d="M -98 -2 Q -68 -24 12 -20 Q 58 -16 96 2 Q 52 20 -4 18 Q -64 18 -98 -2 Z" fill="${colors.midground}" stroke="${colors.foreground}" stroke-width="2" />
      <path d="M -78 4 Q -10 17 84 4 Q 36 16 -24 14 Z" fill="${colors.highlight}" fill-opacity="0.72" />
      <path d="M -94 -2 L -126 -30 L -112 -2 L -128 24 Z" fill="${colors.foreground}" />
      <line x1="28" y1="-6" x2="26" y2="8" stroke="${colors.foreground}" stroke-width="2" />
      <line x1="35" y1="-6" x2="33" y2="8" stroke="${colors.foreground}" stroke-width="2" />
      <circle cx="68" cy="-4" r="2.8" fill="${colors.highlight}" />
    </g>
  `;
}

/**
 * ETAPA VISUAL 4A: CONSTRUCTOR DE SILUETAS AL VUELO
 * Ensambla cuerpos, estructuras, apéndices y detalles a partir del genoma morfológico y la semilla,
 * tanto para entidades reconocidas como para conceptos abiertos no prearmados.
 */
export function buildDynamicEntitySilhouette(
  entity: TitanDynamicEntitySpec,
  slot: TitanEntitySlot,
  colors: PaletteScheme,
  rng: () => number,
  dimensions: { width: number; height: number; horizonY: number }
): string {
  const { width, height, horizonY } = dimensions;
  const { x, y, scale, rotationDeg } = slot;

  switch (entity.archetype) {
    case 'airplane': {
      return `
        <g transform="translate(${x} ${y}) rotate(${rotationDeg || -6}) scale(${scale.toFixed(2)})">
          <line x1="-185" y1="-2" x2="-92" y2="-2" stroke="${colors.highlight}" stroke-opacity="0.52" stroke-width="3" stroke-linecap="round" />
          <line x1="-170" y1="12" x2="-82" y2="12" stroke="${colors.highlight}" stroke-opacity="0.38" stroke-width="2" stroke-linecap="round" />
          <polygon points="-32,-6 -68,-44 -48,-44 -6,-6" fill="${colors.midground}" />
          <polygon points="-76,-6 -98,-46 -80,-46 -56,-6" fill="${colors.secondaryAccent}" />
          <path d="M -88 -6 L 56 -12 Q 108 -10 124 2 Q 108 14 56 14 L -84 10 Z" fill="${colors.highlight}" stroke="${colors.foreground}" stroke-width="2.5" />
          <line x1="-68" y1="2" x2="96" y2="2" stroke="${colors.secondaryAccent}" stroke-width="3" />
          <path d="M 68 -10 Q 94 -9 106 -1 L 70 -1 Z" fill="${colors.foreground}" />
          <polygon points="-6,6 -52,48 -24,48 26,6" fill="${colors.highlight}" stroke="${colors.foreground}" stroke-width="2.2" />
          <rect x="-12" y="14" width="24" height="10" rx="4" fill="${colors.foreground}" />
        </g>
      `;
    }

    case 'shark': {
      const primary = renderSharkGraphic(x, y, scale, colors, false);
      const secondary =
        entity.pluralCount > 1
          ? renderSharkGraphic(Math.round(width * 0.22), Math.round(y + 48), 0.56, colors, true) +
            renderSharkGraphic(Math.round(width * 0.8), Math.round(y - 34), 0.44, colors, false)
          : '';
      return `${secondary}${primary}`;
    }

    case 'fish-school': {
      const offsets = [
        [-90, -28, 0.9],
        [-40, 12, 1.0],
        [10, -18, 1.1],
        [56, 22, 0.95],
        [-12, 42, 0.85],
        [88, -8, 0.8],
      ];
      return offsets
        .map(
          ([dx, dy, sc]) => `
            <g transform="translate(${x + dx} ${y + dy}) scale(${(sc * scale).toFixed(2)})">
              <path d="M -22 0 Q 0 -14 22 0 Q 0 14 -22 0 Z" fill="${colors.accent}" fill-opacity="0.9" />
              <polygon points="-18,0 -30,-10 -30,10" fill="${colors.secondaryAccent}" />
              <circle cx="11" cy="-2" r="2" fill="${colors.foreground}" />
            </g>
          `
        )
        .join('');
    }

    case 'whale-dolphin': {
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <path d="M -94 12 Q -30 -40 48 -18 Q 84 -6 104 16 Q 60 28 18 24 Q -42 32 -94 12 Z" fill="${colors.foreground}" stroke="${colors.secondaryAccent}" stroke-width="2" />
          <polygon points="-90,12 -122,-14 -112,12 -124,32" fill="${colors.foreground}" />
          <path d="M -6 -20 Q 12 -46 30 -18 Z" fill="${colors.midground}" />
          <circle cx="62" cy="4" r="3.5" fill="${colors.highlight}" />
        </g>
      `;
    }

    case 'bird-flock': {
      const birds = [
        [0, 0, 1],
        [-72, 22, 0.78],
        [68, 18, 0.82],
        [-128, -14, 0.65],
      ];
      return birds
        .map(([dx, dy, sc]) => {
          const bx = x + dx;
          const by = y + dy;
          return `<path d="M ${bx - Math.round(28 * sc)} ${by + Math.round(8 * sc)} Q ${bx - Math.round(12 * sc)} ${by - Math.round(16 * sc)} ${bx} ${by} Q ${bx + Math.round(12 * sc)} ${by - Math.round(16 * sc)} ${bx + Math.round(28 * sc)} ${by + Math.round(8 * sc)}" fill="none" stroke="${colors.foreground}" stroke-width="${(3 * sc).toFixed(1)}" stroke-linecap="round" />`;
        })
        .join('');
    }

    case 'spaceship': {
      return `
        <g transform="translate(${x} ${y}) rotate(${rotationDeg}) scale(${scale.toFixed(2)})">
          ${
            entity.hasStruts
              ? `
                <line x1="-26" y1="22" x2="-46" y2="54" stroke="${colors.foreground}" stroke-width="5" stroke-linecap="round" />
                <line x1="26" y1="22" x2="46" y2="54" stroke="${colors.foreground}" stroke-width="5" stroke-linecap="round" />
                <line x1="-54" y1="54" x2="-38" y2="54" stroke="${colors.accent}" stroke-width="4" />
                <line x1="38" y1="54" x2="54" y2="54" stroke="${colors.accent}" stroke-width="4" />
              `
              : `
                <polygon points="-14,22 14,22 24,78 -24,78" fill="${colors.accent}" fill-opacity="0.45" />
                <polygon points="-7,22 7,22 10,64 -10,64" fill="${colors.highlight}" fill-opacity="0.72" />
              `
          }
          <polygon points="-64,14 -24,-22 -24,18" fill="${colors.secondaryAccent}" />
          <polygon points="64,14 24,-22 24,18" fill="${colors.secondaryAccent}" />
          <path d="M 0 -76 C 24 -44 32 0 26 24 L -26 24 C -32 0 -24 -44 0 -76 Z" fill="${colors.highlight}" stroke="${colors.foreground}" stroke-width="3" />
          <path d="M -16 24 L 16 24 L 12 32 L -12 32 Z" fill="${colors.foreground}" />
          <ellipse cx="0" cy="-28" rx="12" ry="18" fill="${colors.secondaryAccent}" stroke="${colors.foreground}" stroke-width="2.5" />
          <circle cx="0" cy="-32" r="5" fill="${colors.highlight}" fill-opacity="0.85" />
          <line x1="0" y1="-76" x2="0" y2="-94" stroke="${colors.accent}" stroke-width="3" stroke-linecap="round" />
        </g>
      `;
    }

    case 'submarine': {
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <path d="M -26 -30 L -26 -54 L -8 -54 L -4 -30 Z" fill="${colors.foreground}" />
          <path d="M -16 -54 L -16 -74 L -4 -74" fill="none" stroke="${colors.accent}" stroke-width="4" stroke-linecap="round" />
          <polygon points="-98,0 -114,-16 -114,16" fill="${colors.secondaryAccent}" />
          <ellipse cx="0" cy="0" rx="94" ry="30" fill="${colors.foreground}" stroke="${colors.secondaryAccent}" stroke-width="2.5" />
          <path d="M -68 6 L 72 6" stroke="${colors.accent}" stroke-width="3" stroke-opacity="0.82" />
          <circle cx="-38" cy="-4" r="9" fill="${colors.accent}" stroke="${colors.highlight}" stroke-width="2" />
          <circle cx="0" cy="-4" r="9" fill="${colors.accent}" stroke="${colors.highlight}" stroke-width="2" />
          <circle cx="38" cy="-4" r="9" fill="${colors.accent}" stroke="${colors.highlight}" stroke-width="2" />
          <polygon points="84,-6 156,-34 156,28 84,6" fill="${colors.accent}" fill-opacity="0.22" />
        </g>
      `;
    }

    case 'ship': {
      const sy = Math.round(horizonY + (height - horizonY) * 0.34);
      return `
        <g transform="translate(${x} ${sy}) scale(${scale.toFixed(2)})">
          <polygon points="-102,0 114,0 80,30 -78,30" fill="${colors.foreground}" />
          <line x1="104" y1="2" x2="148" y2="-18" stroke="${colors.foreground}" stroke-width="4.5" />
          <rect x="-26" y="-118" width="5" height="118" fill="${colors.foreground}" />
          <rect x="24" y="-134" width="6" height="134" fill="${colors.foreground}" />
          <path d="M -20 -112 Q 14 -68 -18 -18 Z" fill="${colors.accent}" fill-opacity="0.9" />
          <path d="M 30 -128 Q 84 -74 32 -16 Z" fill="${colors.highlight}" fill-opacity="0.94" />
          <polygon points="24,-134 -6,-127 24,-120" fill="${colors.secondaryAccent}" />
        </g>
      `;
    }

    case 'lighthouse': {
      const fy = Math.round(horizonY + 18);
      const towerH = Math.round(height * 0.36);
      const topY = fy - towerH;
      return `
        <polygon points="${x - 140},${height} ${x - 46},${fy - 24} ${x + 56},${fy - 10} ${x + 145},${height}" fill="${colors.foreground}" />
        <polygon points="${x - 15},${fy - 16} ${x + 15},${fy - 16} ${x + 10},${topY} ${x - 10},${topY}" fill="${colors.highlight}" />
        <rect x="${x - 13}" y="${topY - 14}" width="26" height="14" rx="2" fill="${colors.foreground}" />
        <circle cx="${x}" cy="${topY - 7}" r="6.5" fill="${colors.accent}" />
        <polygon points="${x},${topY - 7} 0,${topY - 62} 0,${topY + 46}" fill="url(#beamGrad)" />
      `;
    }

    case 'duel-fighters': {
      const cy = Math.round(horizonY * 0.78);
      const leftX = Math.round(x - 110 * scale);
      const rightX = Math.round(x + 110 * scale);
      const feetY = Math.round(horizonY + 18);
      return `
        <polygon points="0,${Math.round(height * 0.18)} ${width},0 ${width},${Math.round(height * 0.36)} 0,${Math.round(height * 0.72)}" fill="${colors.accent}" fill-opacity="0.11" />
        <g fill="${colors.foreground}">
          <path d="M ${leftX - 36} ${feetY} L ${leftX - 8} ${cy + 10} L ${leftX - 24} ${cy - 44} L ${leftX + 16} ${cy - 34} L ${leftX + 34} ${feetY} Z" />
          <circle cx="${leftX - 8}" cy="${cy - 62}" r="16" />
          <path d="M ${rightX + 36} ${feetY} L ${rightX + 8} ${cy + 12} L ${rightX + 26} ${cy - 44} L ${rightX - 16} ${cy - 32} L ${rightX - 34} ${feetY} Z" />
          <circle cx="${rightX + 8}" cy="${cy - 62}" r="16" />
        </g>
        <path d="M ${leftX + 12} ${cy - 22} Q ${x - 10} ${cy - 56} ${x + 28} ${cy - 78}" fill="none" stroke="${colors.highlight}" stroke-width="5" stroke-linecap="round" />
        <path d="M ${rightX - 12} ${cy - 20} Q ${x + 10} ${cy - 54} ${x - 28} ${cy - 78}" fill="none" stroke="${colors.secondaryAccent}" stroke-width="5" stroke-linecap="round" />
        <polygon points="${x},${cy - 88} ${x + 10},${cy - 64} ${x + 34},${cy - 62} ${x + 14},${cy - 48} ${x + 24},${cy - 24} ${x},${cy - 40} ${x - 24},${cy - 24} ${x - 14},${cy - 48} ${x - 34},${cy - 62} ${x - 10},${cy - 64}" fill="${colors.accent}" />
      `;
    }

    case 'rover-vehicle': {
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <rect x="-56" y="-26" width="112" height="28" rx="6" fill="${colors.foreground}" stroke="${colors.accent}" stroke-width="2" />
          <rect x="-32" y="-50" width="54" height="24" rx="4" fill="${colors.midground}" />
          <rect x="-24" y="-44" width="38" height="12" rx="2" fill="${colors.secondaryAccent}" fill-opacity="0.85" />
          <circle cx="-38" cy="8" r="14" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="3" />
          <circle cx="0" cy="8" r="14" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="3" />
          <circle cx="38" cy="8" r="14" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="3" />
          <line x1="36" y1="-50" x2="48" y2="-74" stroke="${colors.accent}" stroke-width="3" />
          <circle cx="48" cy="-74" r="5" fill="${colors.accent}" />
        </g>
      `;
    }

    case 'creature-fauna': {
      const isJelly = entity.hasFins && !entity.hasWings;
      if (isJelly) {
        return `
          <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
            <path d="M -38 0 C -38 -42 38 -42 38 0 Z" fill="${colors.secondaryAccent}" fill-opacity="0.78" stroke="${colors.highlight}" stroke-width="2" />
            <path d="M -22 0 Q -28 32 -18 58 M -6 0 Q 2 34 -4 64 M 12 0 Q 18 32 10 60 M 26 0 Q 32 28 24 52" fill="none" stroke="${colors.accent}" stroke-width="3" stroke-linecap="round" />
          </g>
        `;
      }
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <path d="M -64 14 Q -18 -26 36 -14 Q 68 -4 86 14 Q 44 26 -64 14 Z" fill="${colors.foreground}" stroke="${colors.accent}" stroke-width="2" />
          <polygon points="-14,-14 -46,-54 14,-22" fill="${colors.secondaryAccent}" fill-opacity="0.88" />
          <circle cx="52" cy="2" r="3.5" fill="${colors.accent}" />
        </g>
      `;
    }

    case 'architecture': {
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <polygon points="-84,0 -62,-92 -18,-92 -18,-132 18,-132 18,-92 62,-92 84,0" fill="${colors.foreground}" />
          <polygon points="-24,-132 0,-168 24,-132" fill="${colors.accent}" />
          <rect x="-12" y="-44" width="24" height="44" rx="12" fill="${colors.secondaryAccent}" fill-opacity="0.72" />
        </g>
      `;
    }

    case 'character-hero': {
      const r = Math.round(Math.min(width, height) * 0.11 * scale);
      return `
        <circle cx="${x}" cy="${y - r}" r="${r}" fill="${colors.foreground}" />
        <path d="M ${x - r * 2.1} ${y + r * 2} Q ${x - r * 1.5} ${y + 6} ${x} ${y + 4} Q ${x + r * 1.5} ${y + 6} ${x + r * 2.1} ${y + r * 2} Z" fill="${colors.foreground}" />
      `;
    }

    case 'music-prop': {
      return `
        <g transform="translate(${x} ${y}) scale(${scale.toFixed(2)})">
          <circle cx="-18" cy="24" r="24" fill="${colors.foreground}" stroke="${colors.accent}" stroke-width="3" />
          <circle cx="24" cy="14" r="20" fill="${colors.foreground}" stroke="${colors.secondaryAccent}" stroke-width="3" />
          <path d="M 0 18 L 0 -58 L 42 -70 L 42 8" fill="none" stroke="${colors.highlight}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        </g>
      `;
    }

    case 'planet-celestial': {
      const pr = Math.round(Math.min(width, height) * 0.14 * scale);
      return `
        <circle cx="${x}" cy="${y}" r="${pr}" fill="url(#planetGrad)" />
        <ellipse cx="${x}" cy="${y}" rx="${Math.round(pr * 1.9)}" ry="${Math.round(pr * 0.38)}" transform="rotate(-14 ${x} ${y})" fill="none" stroke="${colors.accent}" stroke-width="3.5" stroke-opacity="0.8" />
      `;
    }

    case 'abstract-prism': {
      const shapes: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const rx = Math.round(x + (rng() - 0.5) * width * 0.28);
        const ry = Math.round(height * (0.3 + rng() * 0.32));
        const rr = Math.round(Math.min(width, height) * (0.1 + rng() * 0.15) * scale);
        const stroke = i % 2 === 0 ? colors.accent : colors.secondaryAccent;
        shapes.push(
          `<circle cx="${rx}" cy="${ry}" r="${rr}" fill="none" stroke="${stroke}" stroke-width="${2 + i}" stroke-opacity="0.58" />`
        );
      }
      for (let p = 0; p < 4; p += 1) {
        const x1 = Math.round(x + (rng() - 0.5) * 180);
        const y1 = Math.round(height * (0.28 + rng() * 0.34));
        const x2 = Math.round(x1 + (rng() - 0.5) * 190);
        const y2 = Math.round(y1 + (rng() - 0.5) * 160);
        const x3 = Math.round(x1 + (rng() - 0.5) * 190);
        const y3 = Math.round(y1 + (rng() - 0.5) * 160);
        const fill = p % 2 === 0 ? colors.accent : colors.secondaryAccent;
        shapes.push(
          `<polygon points="${x1},${y1} ${x2},${y2} ${x3},${y3}" fill="${fill}" fill-opacity="${(0.18 + rng() * 0.24).toFixed(2)}" />`
        );
      }
      return shapes.join('');
    }

    // === ENSAMBLADOR ABIERTO AL VUELO PARA CONCEPTOS NO PREARMADOS ===
    case 'open-dynamic':
    default: {
      const eRng = createRng(entity.seed);
      const parts: string[] = [];

      if (entity.bodyForm === 'balloon-dome') {
        // Envolvente aerostática rayada + llama + canasta suspendida
        parts.push(
          `<path d="M 0 -92 C 58 -92 64 -18 22 22 L -22 22 C -64 -18 -58 -92 0 -92 Z" fill="${colors.secondaryAccent}" stroke="${colors.foreground}" stroke-width="2.5" />`,
          `<path d="M 0 -92 C 26 -72 28 -18 10 22 L -10 22 C -28 -18 -26 -72 0 -92 Z" fill="${colors.accent}" fill-opacity="0.86" />`,
          `<line x1="-18" y1="22" x2="-14" y2="54" stroke="${colors.foreground}" stroke-width="2" />`,
          `<line x1="18" y1="22" x2="14" y2="54" stroke="${colors.foreground}" stroke-width="2" />`,
          `<ellipse cx="0" cy="34" rx="7" ry="10" fill="${colors.highlight}" fill-opacity="0.88" />`,
          `<rect x="-20" y="54" width="40" height="24" rx="4" fill="${colors.foreground}" stroke="${colors.accent}" stroke-width="2" />`
        );
      } else if (entity.bodyForm === 'segmented-train') {
        // Múltiples módulos articulados + faro frontal + ruedas/patas
        const count = Math.max(2, entity.organicSegments);
        for (let i = 0; i < count; i += 1) {
          const cx = -68 + i * 68;
          parts.push(
            `<rect x="${cx - 28}" y="-34" width="56" height="32" rx="${i === count - 1 ? 10 : 4}" fill="${i === count - 1 ? colors.highlight : colors.foreground}" stroke="${colors.secondaryAccent}" stroke-width="2.2" />`,
            `<rect x="${cx - 20}" y="-26" width="40" height="10" rx="2" fill="${colors.accent}" fill-opacity="0.82" />`
          );
          if (entity.hasWheels) {
            parts.push(
              `<circle cx="${cx - 14}" cy="4" r="7" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="2" />`,
              `<circle cx="${cx + 14}" cy="4" r="7" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="2" />`
            );
          }
          if (i < count - 1) {
            parts.push(`<line x1="${cx + 28}" y1="-16" x2="${cx + 40}" y2="-16" stroke="${colors.accent}" stroke-width="3" />`);
          }
        }
        parts.push(
          `<polygon points="${-68 + (count - 1) * 68 + 28},-20 ${-68 + (count - 1) * 68 + 110},-42 ${-68 + (count - 1) * 68 + 110},4" fill="${colors.accent}" fill-opacity="0.24" />`
        );
      } else if (entity.bodyForm === 'tower-spire') {
        // Estructura vertical articulada (molino, torre botánica, reloj torre)
        parts.push(
          `<polygon points="-32,14 -16,-78 16,-78 32,14" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="2" />`,
          `<rect x="-20" y="-92" width="40" height="16" rx="4" fill="${colors.midground}" />`
        );
        if (entity.hasWings) {
          parts.push(
            `<line x1="-58" y1="-132" x2="58" y2="-32" stroke="${colors.accent}" stroke-width="5" stroke-linecap="round" />`,
            `<line x1="58" y1="-132" x2="-58" y2="-32" stroke="${colors.highlight}" stroke-width="5" stroke-linecap="round" />`,
            `<circle cx="0" cy="-82" r="8" fill="${colors.secondaryAccent}" />`
          );
        } else {
          parts.push(
            `<ellipse cx="0" cy="-96" rx="44" ry="26" fill="${colors.secondaryAccent}" fill-opacity="0.82" />`,
            `<circle cx="0" cy="-98" r="14" fill="${colors.accent}" />`
          );
        }
      } else if (entity.bodyForm === 'optical-instrument') {
        // Telescopio / radar / instrumento direccional sobre trípode o soporte orbital
        if (entity.hasStruts) {
          parts.push(
            `<line x1="0" y1="-18" x2="-32" y2="28" stroke="${colors.foreground}" stroke-width="4" stroke-linecap="round" />`,
            `<line x1="0" y1="-18" x2="32" y2="28" stroke="${colors.foreground}" stroke-width="4" stroke-linecap="round" />`
          );
        }
        if (entity.hasWings) {
          parts.push(
            `<rect x="-86" y="-44" width="48" height="24" rx="3" fill="${colors.secondaryAccent}" stroke="${colors.highlight}" stroke-width="1.5" />`,
            `<rect x="38" y="-44" width="48" height="24" rx="3" fill="${colors.secondaryAccent}" stroke="${colors.highlight}" stroke-width="1.5" />`
          );
        }
        parts.push(
          `<g transform="rotate(-24 0 -28)"><rect x="-42" y="-42" width="84" height="26" rx="6" fill="${colors.highlight}" stroke="${colors.foreground}" stroke-width="2.5" /><circle cx="42" cy="-29" r="11" fill="${colors.accent}" /></g>`
        );
      } else if (entity.bodyForm === 'winged-craft') {
        // Dron / ente alado simétrico construido por semilla
        const wingSpan = Math.round(74 + eRng() * 24);
        parts.push(
          `<polygon points="-${wingSpan},-14 -16,-4 -16,10 -${Math.round(wingSpan * 0.72)},14" fill="${colors.secondaryAccent}" fill-opacity="0.9" />`,
          `<polygon points="${wingSpan},-14 16,-4 16,10 ${Math.round(wingSpan * 0.72)},14" fill="${colors.secondaryAccent}" fill-opacity="0.9" />`,
          `<ellipse cx="0" cy="2" rx="28" ry="18" fill="${colors.foreground}" stroke="${colors.highlight}" stroke-width="2" />`,
          `<circle cx="0" cy="-2" r="8" fill="${colors.accent}" />`
        );
      } else if (entity.bodyForm === 'organic-creature') {
        // Criatura articulada por semilla (caparazón/dorso + extremidades + ojo/sensor)
        parts.push(
          `<path d="M -52 10 C -44 -34 44 -34 56 10 Q 12 24 -52 10 Z" fill="${colors.foreground}" stroke="${colors.accent}" stroke-width="2.2" />`,
          `<path d="M -34 -6 Q 0 -24 34 -4" fill="none" stroke="${colors.secondaryAccent}" stroke-width="4" stroke-linecap="round" />`,
          `<line x1="-26" y1="14" x2="-38" y2="34" stroke="${colors.foreground}" stroke-width="4" stroke-linecap="round" />`,
          `<line x1="0" y1="16" x2="2" y2="36" stroke="${colors.foreground}" stroke-width="4" stroke-linecap="round" />`,
          `<line x1="28" y1="14" x2="40" y2="34" stroke="${colors.foreground}" stroke-width="4" stroke-linecap="round" />`,
          `<circle cx="34" cy="-4" r="5" fill="${colors.highlight}" />`
        );
      } else if (entity.bodyForm === 'culinary-stack') {
        // Silueta multicapa estilizada para hamburguesa / bocado protagonista
        parts.push(
          `<ellipse cx="0" cy="44" rx="84" ry="12" fill="${colors.foreground}" fill-opacity="0.45" />`,
          `<path d="M -62 24 Q 0 38 62 24 L 58 38 Q 0 46 -58 38 Z" fill="#d97706" stroke="${colors.foreground}" stroke-width="2.2" />`,
          `<rect x="-66" y="6" width="132" height="18" rx="8" fill="#5c2d16" stroke="${colors.foreground}" stroke-width="2" />`,
          `<polygon points="-62,6 -20,18 6,6 32,18 62,6" fill="#facc15" fill-opacity="0.92" />`,
          `<path d="M -68 2 Q -36 -10 0 2 Q 36 -10 68 2" fill="none" stroke="#4ade80" stroke-width="6" stroke-linecap="round" />`,
          `<rect x="-56" y="-8" width="112" height="8" rx="4" fill="#ef4444" />`,
          `<path d="M -62 -10 C -58 -62 58 -62 62 -10 Z" fill="#f59e0b" stroke="${colors.foreground}" stroke-width="2.2" />`,
          `<circle cx="-22" cy="-36" r="2.4" fill="${colors.highlight}" />`,
          `<circle cx="4" cy="-44" r="2.4" fill="${colors.highlight}" />`,
          `<circle cx="24" cy="-32" r="2.4" fill="${colors.highlight}" />`
        );
      } else if (entity.bodyForm === 'cup-vessel') {
        parts.push(
          `<ellipse cx="0" cy="48" rx="68" ry="11" fill="${colors.foreground}" fill-opacity="0.45" />`,
          `<path d="M -42 -22 L 42 -22 L 32 36 Q 0 46 -32 36 Z" fill="${colors.highlight}" stroke="${colors.foreground}" stroke-width="2.4" />`,
          `<path d="M 40 -10 C 64 -10 64 20 35 20" fill="none" stroke="${colors.highlight}" stroke-width="6" stroke-linecap="round" />`,
          `<ellipse cx="0" cy="-22" rx="42" ry="9" fill="${colors.accent}" stroke="${colors.foreground}" stroke-width="2" />`,
          `<path d="M -14 -40 Q -20 -58 -8 -74 M 8 -38 Q 16 -56 6 -72" fill="none" stroke="${colors.highlight}" stroke-opacity="0.65" stroke-width="3" stroke-linecap="round" />`
        );
      } else {
        // Forma poliédrica articulada (ej. reloj de arena, cristal, artefacto inédito)
        const hHalf = Math.round(48 + eRng() * 14);
        const wHalf = Math.round(36 + eRng() * 12);
        parts.push(
          `<polygon points="${-wHalf},${-hHalf} ${wHalf},${-hHalf} 0,0" fill="${colors.highlight}" fill-opacity="0.86" stroke="${colors.foreground}" stroke-width="2.2" />`,
          `<polygon points="${-wHalf},${hHalf} ${wHalf},${hHalf} 0,0" fill="${colors.secondaryAccent}" fill-opacity="0.86" stroke="${colors.foreground}" stroke-width="2.2" />`,
          `<line x1="${-wHalf - 6}" y1="${-hHalf}" x2="${wHalf + 6}" y2="${-hHalf}" stroke="${colors.accent}" stroke-width="4" stroke-linecap="round" />`,
          `<line x1="${-wHalf - 6}" y1="${hHalf}" x2="${wHalf + 6}" y2="${hHalf}" stroke="${colors.accent}" stroke-width="4" stroke-linecap="round" />`,
          `<circle cx="0" cy="0" r="6" fill="${colors.accent}" />`
        );
      }

      return `<g transform="translate(${x} ${y}) rotate(${rotationDeg}) scale(${scale.toFixed(2)})" data-dynamic-entity="${escapeXml(entity.label)}">${parts.join('')}</g>`;
    }
  }
}

function countSvgPrimitives(svgMarkup: string): number {
  const matches = svgMarkup.match(/<(?:path|circle|ellipse|rect|polygon|polyline|line)\b/g);
  return matches ? matches.length : 0;
}

/**
 * ETAPA VISUAL 4B: SÍNTESIS SVG FINAL CON LÍMITE SANO DE PRIMITIVAS
 */
export function generateProceduralSvgImage(
  prompt: string,
  spec: TitanImageSpec,
  customPalette?: string[]
): TitanGeneratedImageAsset {
  const axes = readVisualAxes(prompt, customPalette);
  const plan = expandCoherentVisualPlan(axes);
  const { width, height } = resolveDimensions(spec.aspectRatio);
  const composition = composeOpenScene(axes, plan, width, height);
  const seed = hashSeed(
    `${axes.normPrompt}|${plan.sceneMotif}|${spec.aspectRatio}|${spec.action}|${spec.styleDirection}`
  );
  const rng = createRng(seed);
  const colors = axes.lightingAtmosphereAxis.palette;

  const isStorm = axes.lightingAtmosphereAxis.effects.includes('storm-lightning');
  const isRain = axes.lightingAtmosphereAxis.effects.includes('rain-streaks');
  const wantsSun = axes.lightingAtmosphereAxis.requestedCelestials.sun;
  const wantsStars = axes.lightingAtmosphereAxis.requestedCelestials.stars;
  const wantsBubbles = axes.lightingAtmosphereAxis.effects.includes('bubbles');
  const hasDuel = axes.entitiesAxis.recognizedSubjects.includes('duel-fighters');
  const isCloseUp = axes.actionOrientationAxis.framing === 'close-up';

  const { horizonY } = composition;
  const sunX = Math.round(width * (0.24 + rng() * 0.52));
  const sunY = Math.round(horizonY - height * (0.14 + rng() * 0.16));
  const sunR = Math.round(Math.min(width, height) * (isCloseUp ? 0.12 : 0.085));

  const skyParticles: string[] = [];
  const waterBubbles: string[] = [];
  if (wantsStars || wantsBubbles || isStorm || isRain || hasDuel) {
    const limit = composition.skyParticlesBudget;
    for (let i = 0; i < limit; i += 1) {
      const px = Math.round(rng() * width);
      const py = Math.round(rng() * horizonY);
      if ((isStorm || isRain) && i % 2 === 0) {
        skyParticles.push(
          `<line x1="${px}" y1="${py}" x2="${px - 10}" y2="${py + 22}" stroke="${colors.highlight}" stroke-opacity="0.26" stroke-width="1.3" />`
        );
      } else if (hasDuel) {
        const r = (1.1 + rng() * 2.1).toFixed(1);
        const fill = i % 3 === 0 ? colors.secondaryAccent : colors.accent;
        skyParticles.push(
          `<circle cx="${px}" cy="${py}" r="${r}" fill="${fill}" fill-opacity="${(0.45 + rng() * 0.45).toFixed(2)}" />`
        );
      } else if (wantsStars) {
        const r = (0.9 + rng() * 1.8).toFixed(1);
        skyParticles.push(
          `<circle cx="${px}" cy="${py}" r="${r}" fill="${colors.highlight}" fill-opacity="${(0.32 + rng() * 0.58).toFixed(2)}" />`
        );
      }

      if (wantsBubbles && waterBubbles.length < composition.bubbleParticlesBudget && i % 2 === 0) {
        const minWaterY =
          axes.environmentAxis.environment === 'pool-water' ||
          axes.environmentAxis.environment === 'underwater-ocean'
            ? Math.round(height * 0.24)
            : horizonY + 14;
        const maxWaterY = Math.round(height * 0.92);
        const by = Math.round(minWaterY + rng() * Math.max(20, maxWaterY - minWaterY));
        const br = (2 + rng() * 3.8).toFixed(1);
        waterBubbles.push(
          `<circle cx="${px}" cy="${by}" r="${br}" fill="none" stroke="${colors.highlight}" stroke-opacity="0.48" stroke-width="1.2" />`
        );
      }
    }
  }

  let backdropGlow = '';
  if (
    wantsSun &&
    axes.environmentAxis.environment !== 'deep-space' &&
    axes.environmentAxis.environment !== 'underwater-ocean' &&
    axes.environmentAxis.environment !== 'pool-water'
  ) {
    backdropGlow = `<circle cx="${sunX}" cy="${sunY}" r="${Math.round(sunR * 2.1)}" fill="url(#sunGlow)" />`;
    if (!hasDuel) {
      backdropGlow += `<circle cx="${sunX}" cy="${sunY}" r="${sunR}" fill="${colors.accent}" fill-opacity="0.82" />`;
    }
  }

  const environmentLayer = renderEnvironmentLayer(axes, composition, colors, rng);
  const subjectLayers = composition.slots
    .map(({ entity, slot }) =>
      buildDynamicEntitySilhouette(entity, slot, colors, rng, { width, height, horizonY })
    )
    .join('');

  const stormClouds =
    isStorm && axes.environmentAxis.environment !== 'sky-clouds'
      ? buildCloudBank(width, height, colors, true)
      : '';

  const lightningLayer = isStorm
    ? `<polyline points="${Math.round(width * 0.22)},18 ${Math.round(width * 0.19)},${Math.round(height * 0.24)} ${Math.round(width * 0.25)},${Math.round(height * 0.27)} ${Math.round(width * 0.18)},${horizonY - 18}" fill="none" stroke="${colors.accent}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.9" />`
    : '';

  const styleId = spec.artDirection?.styleId ?? 'auto';
  const styleAtmosphereOverlay =
    styleId === 'neon'
      ? `<line x1="0" y1="${horizonY}" x2="${width}" y2="${horizonY}" stroke="${colors.accent}" stroke-width="2.2" stroke-opacity="0.72" />`
      : styleId === 'cinematic'
        ? `<rect width="${width}" height="${height}" fill="url(#atmoVignette)" />`
        : styleId === 'watercolor'
          ? `<ellipse cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.45)}" rx="${Math.round(width * 0.48)}" ry="${Math.round(height * 0.42)}" fill="${colors.highlight}" fill-opacity="0.09" />`
          : '';

  // Verificación de presupuesto sano de primitivas SVG para móviles y equipos sin GPU
  let activeSkyParticles = skyParticles;
  let activeBubbles = waterBubbles;
  const assembleSvg = (skyP: string[], bubP: string[]) =>
    [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" data-motif="${escapeXml(plan.sceneMotif)}" data-env="${axes.environmentAxis.environment}" data-style="${escapeXml(styleId)}" data-subjects="${escapeXml(axes.entitiesAxis.allEntityLabels.join(','))}" role="img" aria-label="${escapeXml(axes.cleanPrompt)}">`,
      '<defs>',
      `  <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">`,
      `    <stop offset="0%" stop-color="${colors.skyTop}" />`,
      `    <stop offset="56%" stop-color="${colors.skyMid}" />`,
      `    <stop offset="100%" stop-color="${colors.horizon}" />`,
      '  </linearGradient>',
      `  <linearGradient id="groundGrad" x1="0" y1="0" x2="0" y2="1">`,
      `    <stop offset="0%" stop-color="${colors.midground}" />`,
      `    <stop offset="100%" stop-color="${colors.foreground}" />`,
      '  </linearGradient>',
      `  <radialGradient id="atmoGlow" cx="50%" cy="42%" r="60%">`,
      `    <stop offset="0%" stop-color="${colors.highlight}" stop-opacity="0.16" />`,
      `    <stop offset="100%" stop-color="${colors.skyTop}" stop-opacity="0" />`,
      '  </radialGradient>',
      `  <radialGradient id="atmoVignette" cx="50%" cy="50%" r="72%">`,
      `    <stop offset="55%" stop-color="${colors.skyTop}" stop-opacity="0" />`,
      `    <stop offset="100%" stop-color="#020617" stop-opacity="0.34" />`,
      '  </radialGradient>',
      `  <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">`,
      `    <stop offset="0%" stop-color="${colors.accent}" stop-opacity="0.95" />`,
      `    <stop offset="55%" stop-color="${colors.horizon}" stop-opacity="0.4" />`,
      `    <stop offset="100%" stop-color="${colors.horizon}" stop-opacity="0" />`,
      '  </radialGradient>',
      `  <linearGradient id="beamGrad" x1="1" y1="0.5" x2="0" y2="0.5">`,
      `    <stop offset="0%" stop-color="${colors.accent}" stop-opacity="0.68" />`,
      `    <stop offset="100%" stop-color="${colors.accent}" stop-opacity="0" />`,
      '  </linearGradient>',
      `  <linearGradient id="planetGrad" x1="0" y1="0" x2="1" y2="1">`,
      `    <stop offset="0%" stop-color="${colors.accent}" />`,
      `    <stop offset="100%" stop-color="${colors.secondaryAccent}" />`,
      '  </linearGradient>',
      '</defs>',
      `<rect width="${width}" height="${height}" fill="url(#skyGrad)" />`,
      `<rect width="${width}" height="${height}" fill="url(#atmoGlow)" />`,
      ...skyP,
      backdropGlow,
      environmentLayer,
      ...bubP,
      stormClouds,
      lightningLayer,
      subjectLayers,
      styleAtmosphereOverlay,
      '</svg>',
    ]
      .filter(Boolean)
      .join('\n');

  let svgMarkup = assembleSvg(activeSkyParticles, activeBubbles);
  let primitiveCount = countSvgPrimitives(svgMarkup);
  if (primitiveCount > MAX_SVG_PRIMITIVES) {
    const excess = primitiveCount - MAX_SVG_PRIMITIVES;
    activeSkyParticles = activeSkyParticles.slice(0, Math.max(4, activeSkyParticles.length - excess));
    activeBubbles = activeBubbles.slice(0, Math.max(2, activeBubbles.length - Math.floor(excess / 2)));
    svgMarkup = assembleSvg(activeSkyParticles, activeBubbles);
    primitiveCount = countSvgPrimitives(svgMarkup);
  }

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  return {
    mimeType: 'image/svg+xml',
    dataUrl,
    width,
    height,
    paletteHex: [
      colors.skyTop,
      colors.skyMid,
      colors.horizon,
      colors.accent,
      colors.secondaryAccent,
    ],
    seed,
    sceneMotif: plan.sceneMotif,
    primitiveCount,
    composedElements: {
      environment: axes.environmentAxis.environment,
      subjects: axes.entitiesAxis.allEntityLabels,
      atmosphereEffects: axes.lightingAtmosphereAxis.effects,
      ...(axes.entitiesAxis.openEntityTokens.length > 0
        ? { dynamicEntities: axes.entitiesAxis.openEntityTokens }
        : {}),
    },
    provider: 'local-procedural-svg',
  };
}

// ============================================================================
// MOTOR MUSICAL EN 4 ETAPAS (PULSO + ARMONÍA + MELODÍA + TIMBRE/PCM)
// ============================================================================

export type TitanMusicStyleProfile =
  | 'battle-action'
  | 'synth-pulse'
  | 'calm-ambient'
  | 'mystery-cinematic'
  | 'folk-voyage'
  | 'orchestral-melodic'
  | 'jazz-groove'
  | 'space-ambient'
  | 'rock-drive'
  | string;

export type TitanLeadTimbre =
  | 'bright-synth'
  | 'warm-piano'
  | 'bowed-string'
  | 'plucked-guitar'
  | 'bell-crystal'
  | 'brass-lead'
  | 'flute-air';

export type TitanScaleMode =
  | 'major'
  | 'natural-minor'
  | 'harmonic-minor'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'pentatonic';

export interface TitanMusicAxes {
  cleanPrompt: string;
  normText: string;
  seed: number;
  styleElements: string[];
  primaryProfile: string;
  rhythmAxis: {
    bpm: number;
    timeSignature: '4/4' | '3/4' | '6/8';
    grooveSyncopation: number;
    percussionIntensity: number;
  };
  harmonyAxis: {
    musicalKey: string;
    rootMidi: number;
    scaleMode: TitanScaleMode;
    progressionOffsets: number[];
  };
  melodyAxis: {
    contour: 'arch' | 'ascending' | 'descending' | 'ostinato' | 'call-response';
    arpDensity: number;
    energy: number;
  };
  timbreTextureAxis: {
    leadTimbre: TitanLeadTimbre;
    genreLabel: string;
    moodLabel: string;
    instruments: string[];
  };
}

export interface OpenMusicBlueprint {
  primaryProfile: string;
  styleElements: string[];
  genreLabel: string;
  moodLabel: string;
  bpm: number;
  musicalKey: string;
  rootMidi: number;
  scaleMode: TitanScaleMode;
  timeSignature: '4/4' | '3/4' | '6/8';
  instruments: string[];
  leadTimbre: TitanLeadTimbre;
  arpDensity: number;
  grooveSyncopation: number;
  percussionIntensity: number;
  energy: number;
  lyricHook: string;
  axes: TitanMusicAxes;
}

export interface TitanMusicTimeline {
  clipDurationSec: number;
  totalBeats: number;
  beatSec: number;
  noteSequence: TitanMusicNoteEvent[];
}

const CHROMATIC_KEYS: Array<{
  match: RegExp;
  rootMidi: number;
  label: string;
  minorHint?: boolean;
}> = [
  { match: /\b(?:re menor|d minor|dm)\b/i, rootMidi: 62, label: 'Re menor', minorHint: true },
  { match: /\b(?:mi menor|e minor|em)\b/i, rootMidi: 64, label: 'Mi menor', minorHint: true },
  { match: /\b(?:la menor|a minor|am)\b/i, rootMidi: 57, label: 'La menor', minorHint: true },
  { match: /\b(?:si menor|b minor|bm)\b/i, rootMidi: 59, label: 'Si menor', minorHint: true },
  { match: /\b(?:do menor|c minor|cm)\b/i, rootMidi: 60, label: 'Do menor', minorHint: true },
  { match: /\b(?:fa menor|f minor|fm)\b/i, rootMidi: 53, label: 'Fa menor', minorHint: true },
  { match: /\b(?:sol menor|g minor|gm)\b/i, rootMidi: 55, label: 'Sol menor', minorHint: true },
  { match: /\b(?:sol mayor|g major)\b/i, rootMidi: 55, label: 'Sol mayor', minorHint: false },
  { match: /\b(?:fa mayor|f major)\b/i, rootMidi: 53, label: 'Fa mayor', minorHint: false },
  { match: /\b(?:re mayor|d major)\b/i, rootMidi: 62, label: 'Re mayor', minorHint: false },
  { match: /\b(?:la mayor|a major)\b/i, rootMidi: 57, label: 'La mayor', minorHint: false },
  { match: /\b(?:mi mayor|e major)\b/i, rootMidi: 64, label: 'Mi mayor', minorHint: false },
  { match: /\b(?:do mayor|c major)\b/i, rootMidi: 60, label: 'Do mayor', minorHint: false },
];

export function detectMusicStyleElements(normText: string): string[] {
  const elements: string[] = [];

  if (
    /\b(combate|duelo|batalla|tormenta|pirata|epico|accion|peligro|guerra|cañon|tenso|heroico)\b/.test(
      normText
    )
  ) {
    elements.push('battle-action');
  }
  if (
    /\b(synthwave|electronica|techno|cyber|cibernetic[oa]|futuro|arcade|pulso|neon|retro|synth|sintetico|house|trance|electro)\b/.test(
      normText
    )
  ) {
    elements.push('synth-pulse');
  }
  if (
    /\b(misterio|secreto|enigma|sigilo|suspenso|oscuro|cueva|ruina|abismo|submarino|submarina|tango)\b/.test(
      normText
    )
  ) {
    elements.push('mystery-cinematic');
  }
  if (
    /\b(folk|acustico|taberna|alegre|fiesta|guitarra|violin|acordeon|bandoneon|camino|celta|bossa|cumbia|tribal)\b/.test(
      normText
    )
  ) {
    elements.push('folk-voyage');
  }
  if (
    /\b(calma|calmo|ambiental|ambient|suave|piano|lofi|lo-fi|relajante|sereno|descanso|niebla|piscina|flotar)\b/.test(
      normText
    )
  ) {
    elements.push('calm-ambient');
  }
  if (/\b(jazz|blues|funk|soul|groove|swing|saxofon|improvisacion|bossa nova)\b/.test(normText)) {
    elements.push('jazz-groove');
  }
  if (/\b(espacio|espacial|marte|galaxia|cosmos|orbital|estelar|nebulosa|ciencia ficcion)\b/.test(normText)) {
    elements.push('space-ambient');
  }
  if (/\b(rock|metal|punk|distorsion|electrica|bateria fuerte)\b/.test(normText)) {
    elements.push('rock-drive');
  }

  if (elements.length === 0) {
    elements.push('orchestral-melodic');
  }

  return elements;
}

export function detectMusicStyleProfile(normText: string): TitanMusicStyleProfile {
  const elements = detectMusicStyleElements(normText);
  if (elements.length === 1) return elements[0];
  if (
    elements.includes('battle-action') &&
    !elements.includes('jazz-groove') &&
    !elements.includes('synth-pulse') &&
    !elements.includes('calm-ambient')
  ) {
    return 'battle-action';
  }
  if (
    elements.includes('synth-pulse') &&
    !elements.includes('folk-voyage') &&
    !elements.includes('jazz-groove') &&
    !elements.includes('calm-ambient')
  ) {
    return 'synth-pulse';
  }
  if (
    elements.includes('calm-ambient') &&
    !elements.includes('battle-action') &&
    !elements.includes('jazz-groove') &&
    !elements.includes('rock-drive')
  ) {
    return 'calm-ambient';
  }
  if (
    elements.includes('folk-voyage') &&
    !elements.includes('synth-pulse') &&
    !elements.includes('jazz-groove') &&
    !elements.includes('mystery-cinematic')
  ) {
    return 'folk-voyage';
  }
  return elements.join('+');
}

function resolveScaleMode(normText: string, styleElements: string[]): TitanScaleMode {
  if (/\b(lidio|lydian)\b/.test(normText) || styleElements.includes('space-ambient')) {
    return 'lydian';
  }
  if (/\b(dorico|dorian)\b/.test(normText) || styleElements.includes('jazz-groove')) {
    return 'dorian';
  }
  if (/\b(frigio|phrygian)\b/.test(normText) || styleElements.includes('mystery-cinematic')) {
    return 'phrygian';
  }
  if (/\b(mixolidio|mixolydian)\b/.test(normText) || styleElements.includes('folk-voyage')) {
    return 'mixolydian';
  }
  if (styleElements.includes('battle-action') || styleElements.includes('rock-drive')) {
    return 'harmonic-minor';
  }
  if (styleElements.includes('calm-ambient')) {
    return /\b(triste|melancol|oscuro|nocturn)\b/.test(normText) ? 'natural-minor' : 'pentatonic';
  }
  if (styleElements.includes('synth-pulse')) {
    return 'natural-minor';
  }
  return /\b(menor|oscuro|triste)\b/.test(normText) ? 'natural-minor' : 'major';
}

function buildScaleIntervals(scaleMode: TitanScaleMode): number[] {
  switch (scaleMode) {
    case 'lydian':
      return [0, 2, 4, 6, 7, 9, 11, 12];
    case 'dorian':
      return [0, 2, 3, 5, 7, 9, 10, 12];
    case 'phrygian':
      return [0, 1, 3, 5, 7, 8, 10, 12];
    case 'mixolydian':
      return [0, 2, 4, 5, 7, 9, 10, 12];
    case 'harmonic-minor':
      return [0, 2, 3, 5, 7, 8, 11, 12];
    case 'pentatonic':
      return [0, 2, 4, 7, 9, 12, 14, 16];
    case 'natural-minor':
      return [0, 2, 3, 5, 7, 8, 10, 12];
    case 'major':
    default:
      return [0, 2, 4, 5, 7, 9, 11, 12];
  }
}

function resolveLeadTimbre(normText: string, styleElements: string[]): TitanLeadTimbre {
  if (/\b(campana|cristal|marimba|celesta|agua|piscina|submarin[oa])\b/.test(normText)) {
    return 'bell-crystal';
  }
  if (/\b(flauta|viento|silbido)\b/.test(normText)) return 'flute-air';
  if (/\b(guitarra|bossa|cuerda pulsada|arpa)\b/.test(normText)) return 'plucked-guitar';
  if (/\b(violin|chelo|cuerdas|bandoneon|acordeon|tango)\b/.test(normText)) return 'bowed-string';
  if (/\b(trompeta|metales|saxofon|laton)\b/.test(normText)) return 'brass-lead';
  if (/\b(piano|teclado|lofi|lo-fi)\b/.test(normText)) return 'warm-piano';
  if (styleElements.includes('synth-pulse') || styleElements.includes('rock-drive')) {
    return 'bright-synth';
  }
  if (styleElements.includes('space-ambient')) return 'bell-crystal';
  if (styleElements.includes('folk-voyage')) return 'plucked-guitar';
  if (styleElements.includes('calm-ambient')) return 'warm-piano';
  return 'bowed-string';
}

/**
 * ETAPA MUSICAL 1: LECTURA POR EJES
 * Separa ritmo, armonía, melodía y timbre/textura desde el prompt libre.
 */
export function readMusicAxes(
  prompt: string,
  input: Partial<TitanMusicInput> = {}
): TitanMusicAxes {
  const cleanPrompt = (prompt || '').trim() || 'Melodía libre combinada';
  const normText = normalizePlain(`${cleanPrompt} ${input.genre ?? ''} ${input.mood ?? ''}`);
  const styleElements = detectMusicStyleElements(normText);
  const primaryProfile = detectMusicStyleProfile(normText);
  const seed = hashSeed(`${normText}|${styleElements.join(',')}`);

  // Eje 1: Ritmo y pulso
  const explicitTextBpmMatch = normText.match(/\b(\d{2,3})\s*bpm\b/);
  const explicitTextBpm = explicitTextBpmMatch ? Number(explicitTextBpmMatch[1]) : undefined;
  const tempoByTag: Record<string, number> = {
    'battle-action': 138,
    'rock-drive': 134,
    'folk-voyage': 126,
    'synth-pulse': 122,
    'jazz-groove': 108,
    'orchestral-melodic': 112,
    'mystery-cinematic': 96,
    'space-ambient': 88,
    'calm-ambient': 82,
  };
  let blendedBpm =
    styleElements.reduce((sum, tag) => sum + (tempoByTag[tag] ?? 110), 0) / styleElements.length;
  if (/\b(rapido|frenetico|acelerado|intenso)\b/.test(normText)) blendedBpm += 16;
  if (/\b(lento|pausado|muy suave|meditativo)\b/.test(normText)) blendedBpm -= 16;
  if (!input.bpm && !explicitTextBpm && styleElements.length > 1) {
    blendedBpm += ((seed % 9) - 4) * 2;
  }

  const bpm =
    typeof input.bpm === 'number' && input.bpm >= 50 && input.bpm <= 200
      ? Math.round(input.bpm)
      : explicitTextBpm && explicitTextBpm >= 50 && explicitTextBpm <= 200
        ? Math.round(explicitTextBpm)
        : Math.max(58, Math.min(185, Math.round(blendedBpm)));

  const timeSignature: '4/4' | '3/4' | '6/8' = /\b(vals|waltz|3\/4|tango)\b/.test(normText)
    ? '3/4'
    : /\b(6\/8|celta|balada)\b/.test(normText)
      ? '6/8'
      : '4/4';

  const grooveSyncopation =
    styleElements.includes('jazz-groove') || styleElements.includes('folk-voyage') ? 0.75 : 0.3;

  const percussionIntensity = /\b(sin bateria|sin percusion|solo piano|solo guitarra)\b/.test(normText)
    ? 0
    : styleElements.includes('battle-action') || styleElements.includes('rock-drive') || /\btribal\b/.test(normText)
      ? 0.92
      : styleElements.includes('calm-ambient') || styleElements.includes('space-ambient')
        ? 0.38
        : 0.62;

  // Eje 2: Armonía
  const scaleMode = resolveScaleMode(normText, styleElements);
  const matchedKey = CHROMATIC_KEYS.find((k) => k.match.test(normText));
  let rootMidi = matchedKey?.rootMidi;
  let musicalKey = matchedKey?.label;
  if (!musicalKey) {
    const keyPool =
      scaleMode === 'harmonic-minor' || scaleMode === 'phrygian' || scaleMode === 'natural-minor'
        ? [
            { rootMidi: 62, label: 'Re menor' },
            { rootMidi: 57, label: 'La menor' },
            { rootMidi: 64, label: 'Mi menor' },
            { rootMidi: 60, label: 'Do menor' },
            { rootMidi: 55, label: 'Sol menor' },
          ]
        : [
            { rootMidi: 55, label: 'Sol mayor' },
            { rootMidi: 53, label: 'Fa mayor' },
            { rootMidi: 60, label: 'Do mayor' },
            { rootMidi: 62, label: 'Re mayor' },
            { rootMidi: 57, label: 'La mayor' },
          ];
    if (primaryProfile === 'calm-ambient') {
      rootMidi = 55;
      musicalKey = 'Sol mayor';
    } else if (primaryProfile === 'folk-voyage') {
      rootMidi = 53;
      musicalKey = 'Fa mayor';
    } else if (primaryProfile === 'battle-action') {
      rootMidi = 62;
      musicalKey = 'Re menor';
    } else if (primaryProfile === 'synth-pulse') {
      rootMidi = 57;
      musicalKey = 'La menor';
    } else if (primaryProfile === 'mystery-cinematic') {
      rootMidi = 64;
      musicalKey = 'Mi menor';
    } else {
      const picked = keyPool[seed % keyPool.length];
      rootMidi = picked.rootMidi;
      musicalKey = picked.label;
    }
  }

  const candidateProgressions: number[][] = [
    [0, 5, 3, 4],
    [0, 2, 5, 4],
    [0, 3, 4, 5],
    [0, 4, 5, 3],
    [0, 1, 4, 0],
    [1, 4, 0, 5],
  ];
  const progIdx = styleElements.includes('jazz-groove')
    ? 5
    : styleElements.includes('mystery-cinematic')
      ? 4
      : seed % candidateProgressions.length;

  // Eje 3: Melodía
  const contours: Array<TitanMusicAxes['melodyAxis']['contour']> = [
    'arch',
    'ascending',
    'descending',
    'ostinato',
    'call-response',
  ];
  const contour = contours[seed % contours.length];
  const energy =
    styleElements.includes('battle-action') || styleElements.includes('rock-drive')
      ? 0.9
      : styleElements.includes('synth-pulse') || styleElements.includes('folk-voyage')
        ? 0.72
        : styleElements.includes('jazz-groove')
          ? 0.62
          : 0.42;
  const arpDensity =
    styleElements.includes('synth-pulse') ||
    styleElements.includes('space-ambient') ||
    styleElements.includes('calm-ambient')
      ? 0.85
      : 0.55;

  // Eje 4: Timbre y textura
  const leadTimbre = resolveLeadTimbre(normText, styleElements);
  const tagGenreNames: Record<string, string> = {
    'battle-action': 'Orquestal épico y percusión intensa',
    'synth-pulse': 'Synthwave y electrónica melódica',
    'calm-ambient': 'Ambiental atmosférico y piano cálido',
    'mystery-cinematic': 'Cinematográfico de suspenso',
    'folk-voyage': 'Folk acústico',
    'jazz-groove': 'Jazz groove y armonía modal',
    'space-ambient': 'Electrónica espacial atmosférica',
    'rock-drive': 'Rock instrumental rítmico',
    'orchestral-melodic': 'Fusión instrumental melódica',
  };
  const genreLabel =
    input.genre?.trim() ||
    (styleElements.length === 1
      ? tagGenreNames[styleElements[0]] ?? 'Fusión instrumental creativa'
      : `Fusión ${styleElements.map((t) => tagGenreNames[t]?.split(' ')[0] ?? t).join(' + ')}`);
  const moodLabel =
    input.mood?.trim() ||
    (styleElements.includes('battle-action')
      ? 'tenso y enérgico'
      : styleElements.includes('jazz-groove')
        ? 'cálido y con swing'
        : styleElements.includes('space-ambient')
          ? 'cósmico y expansivo'
          : styleElements.includes('calm-ambient')
            ? 'sereno y envolvente'
            : styleElements.includes('mystery-cinematic')
              ? 'enigmático e intrigante'
              : 'expresivo y dinámico');

  const instruments: string[] = [];
  if (leadTimbre === 'bell-crystal') instruments.push('Campanas cristalinas y marimba');
  if (leadTimbre === 'warm-piano') instruments.push('Piano cálido');
  if (leadTimbre === 'plucked-guitar') instruments.push('Guitarra pulsada');
  if (leadTimbre === 'bowed-string') instruments.push('Cuerdas y bandoneón expresivo');
  if (leadTimbre === 'bright-synth') instruments.push('Sintetizador melódico');
  if (leadTimbre === 'brass-lead') instruments.push('Metales y saxofón');
  if (leadTimbre === 'flute-air') instruments.push('Flauta atmosférica');
  instruments.push(
    styleElements.includes('synth-pulse') || styleElements.includes('space-ambient')
      ? 'Arpegiador modular'
      : 'Pad armónico'
  );
  instruments.push(
    styleElements.includes('jazz-groove')
      ? 'Bajo caminante'
      : styleElements.includes('battle-action') || styleElements.includes('rock-drive')
        ? 'Bajo marcado'
        : 'Bajo profundo'
  );
  instruments.push(
    percussionIntensity === 0
      ? 'Resonancia acústica'
      : styleElements.includes('battle-action') || /\btribal\b/.test(normText)
        ? 'Percusión intensa'
        : 'Percusión rítmica'
  );

  return {
    cleanPrompt,
    normText,
    seed,
    styleElements,
    primaryProfile,
    rhythmAxis: {
      bpm,
      timeSignature,
      grooveSyncopation,
      percussionIntensity,
    },
    harmonyAxis: {
      musicalKey,
      rootMidi: rootMidi ?? 60,
      scaleMode,
      progressionOffsets: candidateProgressions[progIdx],
    },
    melodyAxis: {
      contour,
      arpDensity,
      energy,
    },
    timbreTextureAxis: {
      leadTimbre,
      genreLabel,
      moodLabel,
      instruments: Array.from(new Set(instruments)).slice(0, 4),
    },
  };
}

/**
 * ETAPA MUSICAL 2: EXPANSIÓN COHERENTE
 */
export function expandOpenMusicPlan(axes: TitanMusicAxes): OpenMusicBlueprint {
  return {
    primaryProfile: axes.primaryProfile,
    styleElements: axes.styleElements,
    genreLabel: axes.timbreTextureAxis.genreLabel,
    moodLabel: axes.timbreTextureAxis.moodLabel,
    bpm: axes.rhythmAxis.bpm,
    musicalKey: axes.harmonyAxis.musicalKey,
    rootMidi: axes.harmonyAxis.rootMidi,
    scaleMode: axes.harmonyAxis.scaleMode,
    timeSignature: axes.rhythmAxis.timeSignature,
    instruments: axes.timbreTextureAxis.instruments,
    leadTimbre: axes.timbreTextureAxis.leadTimbre,
    arpDensity: axes.melodyAxis.arpDensity,
    grooveSyncopation: axes.rhythmAxis.grooveSyncopation,
    percussionIntensity: axes.rhythmAxis.percussionIntensity,
    energy: axes.melodyAxis.energy,
    lyricHook: `Tema al vuelo (${axes.timbreTextureAxis.genreLabel.toLowerCase()}) guiado por "${axes.cleanPrompt.slice(0, 60)}".`,
    axes,
  };
}

export function analyzeOpenMusicBlueprint(
  prompt: string,
  input: Partial<TitanMusicInput> = {}
): OpenMusicBlueprint {
  return expandOpenMusicPlan(readMusicAxes(prompt, input));
}

function midiToHz(midi: number): number {
  return Number((440 * Math.pow(2, (midi - 69) / 12)).toFixed(2));
}

/**
 * ETAPA MUSICAL 3: COMPOSICIÓN ESTRUCTURAL POR CAPAS
 */
export function composeMusicTimeline(blueprint: OpenMusicBlueprint): TitanMusicTimeline {
  const { axes } = blueprint;
  const rng = createRng(axes.seed);
  const scale = buildScaleIntervals(blueprint.scaleMode);
  const bpm = Math.max(50, Math.min(200, blueprint.bpm));
  const beatSec = 60 / bpm;

  // Duración segura y liviana para móviles (8.0s - 12.5s)
  const rawBeats = Math.max(12, Math.min(26, Math.round(10.5 / beatSec)));
  const barBeats = blueprint.timeSignature === '3/4' ? 3 : 2;
  const totalBeats =
    rawBeats % barBeats === 0 ? rawBeats : rawBeats + (barBeats - (rawBeats % barBeats));
  const clipDurationSec = Number(Math.min(12.5, Math.max(8.0, totalBeats * beatSec)).toFixed(2));

  const noteSequence: TitanMusicNoteEvent[] = [];
  const progressionOffsets = axes.harmonyAxis.progressionOffsets;

  // Capa 1: Bajo
  const bassStepBeats =
    blueprint.energy >= 0.7 || blueprint.grooveSyncopation >= 0.6 ? 0.5 : 1;
  for (let beat = 0; beat < totalBeats; beat += bassStepBeats) {
    const timeSec = Number((beat * beatSec).toFixed(3));
    if (timeSec >= clipDurationSec - 0.12) break;
    const chordIdx = Math.floor(beat / 2) % progressionOffsets.length;
    const degree = progressionOffsets[chordIdx];
    const walkingLift =
      blueprint.grooveSyncopation >= 0.5 && Math.round(beat * 2) % 2 === 1 ? 2 : 0;
    const octaveShift =
      blueprint.styleElements.includes('synth-pulse') && Math.round(beat * 2) % 2 === 1 ? 0 : -12;
    const bassMidi =
      blueprint.rootMidi + octaveShift + scale[(degree + walkingLift) % scale.length];
    const durSec = Number(
      Math.min(beatSec * bassStepBeats * 0.9, clipDurationSec - timeSec).toFixed(3)
    );
    noteSequence.push({
      timeSec,
      durationSec: durSec,
      frequencyHz: midiToHz(bassMidi),
      velocity: Number((0.34 + blueprint.energy * 0.18).toFixed(2)),
      voice: 'bass',
    });
  }

  // Capa 2: Colchón armónico + arpegio/contramelodía
  for (let beat = 0; beat < totalBeats; beat += 2) {
    const timeSec = Number((beat * beatSec).toFixed(3));
    if (timeSec >= clipDurationSec - 0.15) break;
    const chordIdx = Math.floor(beat / 2) % progressionOffsets.length;
    const degree = progressionOffsets[chordIdx];
    const durSec = Number(Math.min(beatSec * 1.9, clipDurationSec - timeSec).toFixed(3));

    const rootNote = blueprint.rootMidi + scale[degree % scale.length];
    const thirdMidi = blueprint.rootMidi + scale[(degree + 2) % scale.length];
    const fifthMidi = blueprint.rootMidi + scale[(degree + 4) % scale.length];
    const seventhMidi = blueprint.rootMidi + scale[(degree + 6) % scale.length];

    noteSequence.push(
      {
        timeSec,
        durationSec: durSec,
        frequencyHz: midiToHz(thirdMidi),
        velocity: 0.17,
        voice: 'pad',
      },
      {
        timeSec,
        durationSec: durSec,
        frequencyHz: midiToHz(fifthMidi),
        velocity: 0.16,
        voice: 'pad',
      }
    );
    if (blueprint.styleElements.includes('jazz-groove') || blueprint.scaleMode === 'lydian') {
      noteSequence.push({
        timeSec,
        durationSec: durSec,
        frequencyHz: midiToHz(seventhMidi),
        velocity: 0.13,
        voice: 'pad',
      });
    }

    const arpNotes = [rootNote + 12, fifthMidi + 12, thirdMidi + 12, seventhMidi + 12];
    const arpStep = beatSec * 0.5;
    for (let a = 0; a < 4; a += 1) {
      if (blueprint.arpDensity < 0.6 && a % 2 === 1) continue;
      const at = Number((timeSec + a * arpStep).toFixed(3));
      if (at >= clipDurationSec - 0.1) break;
      noteSequence.push({
        timeSec: at,
        durationSec: Number(Math.min(arpStep * 0.9, clipDurationSec - at).toFixed(3)),
        frequencyHz: midiToHz(arpNotes[a]),
        velocity: 0.15,
        voice: 'pad',
      });
    }
  }

  // Capa 3: Melodía con contorno determinado por eje melódico
  const motifPattern: number[] = [];
  for (let m = 0; m < 8; m += 1) {
    if (axes.melodyAxis.contour === 'ascending') {
      motifPattern.push(m % 7);
    } else if (axes.melodyAxis.contour === 'descending') {
      motifPattern.push(6 - (m % 7));
    } else if (axes.melodyAxis.contour === 'ostinato') {
      motifPattern.push(m % 2 === 0 ? 0 : 4);
    } else if (axes.melodyAxis.contour === 'arch') {
      motifPattern.push(m < 4 ? m * 2 : (7 - m) * 2);
    } else {
      motifPattern.push(Math.floor(rng() * 7));
    }
  }
  const stepBeats = blueprint.energy >= 0.7 ? 0.5 : blueprint.energy <= 0.44 ? 1.0 : 0.75;

  let stepIdx = 0;
  for (let beat = 0; beat < totalBeats; beat += stepBeats) {
    const swingShift =
      blueprint.grooveSyncopation >= 0.6 && stepIdx % 2 === 1 ? stepBeats * 0.12 : 0;
    const timeSec = Number(((beat + swingShift) * beatSec).toFixed(3));
    if (timeSec >= clipDurationSec - 0.12) break;

    if (rng() > 0.86 && stepIdx > 0) {
      stepIdx += 1;
      continue;
    }

    const chordDegree = progressionOffsets[Math.floor(beat / 2) % progressionOffsets.length];
    const motifOffset = motifPattern[stepIdx % motifPattern.length];
    const scaleIndex = (chordDegree + motifOffset) % scale.length;
    const octaveOffset =
      blueprint.leadTimbre === 'bell-crystal' && stepIdx % 3 === 2 ? 24 : 12;
    const leadMidi = blueprint.rootMidi + octaveOffset + scale[scaleIndex];
    const noteDur = Number(
      Math.min(beatSec * (blueprint.energy <= 0.45 ? 1.15 : 0.7), clipDurationSec - timeSec).toFixed(3)
    );

    noteSequence.push({
      timeSec,
      durationSec: noteDur,
      frequencyHz: midiToHz(leadMidi),
      velocity: Number((0.28 + blueprint.energy * 0.14 + rng() * 0.06).toFixed(2)),
      voice: 'lead',
    });
    stepIdx += 1;
  }

  // Capa 4: Percusión
  if (blueprint.percussionIntensity > 0) {
    for (let beat = 0; beat < totalBeats; beat += 0.5) {
      const timeSec = Number((beat * beatSec).toFixed(3));
      if (timeSec >= clipDurationSec - 0.08) break;
      const isWholeBeat = Math.abs(beat - Math.round(beat)) < 0.01;
      if (blueprint.percussionIntensity < 0.45 && !isWholeBeat) continue;

      const isDownbeat = isWholeBeat && Math.round(beat) % 2 === 0;
      const isBackbeat = isWholeBeat && Math.round(beat) % 2 === 1;
      noteSequence.push({
        timeSec,
        durationSec: isDownbeat ? 0.14 : isBackbeat ? 0.1 : 0.05,
        frequencyHz: isDownbeat ? 66 : isBackbeat ? 180 : 280,
        velocity: Number(
          ((isDownbeat ? 0.42 : isBackbeat ? 0.28 : 0.16) * blueprint.percussionIntensity).toFixed(2)
        ),
        voice: 'percussion',
      });
    }
  }

  noteSequence.sort((a, b) => a.timeSec - b.timeSec);
  return { clipDurationSec, totalBeats, beatSec, noteSequence };
}

function encodeMonoWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeAscii(offset: number, text: string) {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  }

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, Math.round(clamped * 32767), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * ETAPA MUSICAL 4: SÍNTESIS WAV PCM AL VUELO LIGERA PARA MÓVILES
 */
export function synthesizeMusicWav(
  timeline: TitanMusicTimeline,
  blueprint: OpenMusicBlueprint,
  spec: TitanMusicSpec
): TitanGeneratedAudioAsset {
  const sampleRate = 16000;
  const totalSamples = Math.floor(timeline.clipDurationSec * sampleRate);
  const mix = new Float32Array(totalSamples);
  const seed = blueprint.axes.seed;

  for (const ev of timeline.noteSequence) {
    const startIdx = Math.max(0, Math.floor(ev.timeSec * sampleRate));
    const endIdx = Math.min(totalSamples, startIdx + Math.floor(ev.durationSec * sampleRate));
    const span = Math.max(1, endIdx - startIdx);
    const attackSamples = Math.max(
      1,
      Math.floor(
        sampleRate *
          (ev.voice === 'pad'
            ? 0.055
            : ev.voice === 'lead' && blueprint.leadTimbre === 'bowed-string'
              ? 0.04
              : 0.008)
      )
    );
    const releaseSamples = Math.max(1, Math.floor(sampleRate * (ev.voice === 'pad' ? 0.12 : 0.05)));

    for (let i = startIdx; i < endIdx; i += 1) {
      const local = i - startIdx;
      const t = local / sampleRate;
      const envAttack = local < attackSamples ? local / attackSamples : 1;
      const remaining = endIdx - i;
      const envRelease = remaining < releaseSamples ? remaining / releaseSamples : 1;
      const decayRate =
        ev.voice === 'percussion'
          ? 26
          : blueprint.leadTimbre === 'bell-crystal' || blueprint.leadTimbre === 'plucked-guitar'
            ? 2.4
            : 1.3;
      const decay =
        ev.voice === 'percussion'
          ? Math.exp(-t * decayRate)
          : Math.exp((-t * decayRate) / Math.max(0.22, span / sampleRate));
      const env = envAttack * envRelease * decay * ev.velocity;

      let wave = 0;
      if (ev.voice === 'percussion') {
        if (ev.frequencyHz > 130) {
          const noiseSeed = Math.sin((i + seed) * 12.9898) * 43758.5453;
          const noise = (noiseSeed - Math.floor(noiseSeed)) * 2 - 1;
          wave = 0.58 * noise + 0.42 * Math.sin(2 * Math.PI * ev.frequencyHz * t);
        } else {
          const pitchDrop = ev.frequencyHz * Math.exp(-t * 15);
          wave = Math.sin(2 * Math.PI * pitchDrop * t);
        }
      } else if (ev.voice === 'bass') {
        wave =
          blueprint.energy >= 0.72
            ? 0.62 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
              0.26 * Math.sin(2 * Math.PI * ev.frequencyHz * 2 * t) +
              0.12 * Math.sin(2 * Math.PI * ev.frequencyHz * 3 * t)
            : 0.82 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
              0.18 * Math.sin(2 * Math.PI * ev.frequencyHz * 2 * t);
      } else if (ev.voice === 'pad') {
        wave =
          0.68 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
          0.32 * Math.sin(2 * Math.PI * ev.frequencyHz * 1.004 * t);
      } else if (blueprint.leadTimbre === 'bell-crystal') {
        wave =
          0.66 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
          0.24 * Math.sin(2 * Math.PI * ev.frequencyHz * 2 * t) +
          0.1 * Math.sin(2 * Math.PI * ev.frequencyHz * 4 * t);
      } else if (blueprint.leadTimbre === 'bright-synth' || blueprint.leadTimbre === 'brass-lead') {
        wave =
          0.56 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
          0.26 * Math.sin(2 * Math.PI * ev.frequencyHz * 2 * t) +
          0.18 * Math.sin(2 * Math.PI * ev.frequencyHz * 3 * t);
      } else {
        wave =
          0.74 * Math.sin(2 * Math.PI * ev.frequencyHz * t) +
          0.2 * Math.sin(2 * Math.PI * ev.frequencyHz * 2 * t) +
          0.06 * Math.sin(2 * Math.PI * ev.frequencyHz * 3 * t);
      }

      mix[i] += wave * env;
    }
  }

  const fadeEdge = Math.min(totalSamples, Math.floor(sampleRate * 0.05));
  for (let i = 0; i < totalSamples; i += 1) {
    let val = Math.tanh(mix[i] * 0.9);
    if (i < fadeEdge) {
      val *= i / fadeEdge;
    } else if (i > totalSamples - fadeEdge) {
      val *= (totalSamples - i) / fadeEdge;
    }
    mix[i] = val;
  }

  const wavBytes = encodeMonoWav16(mix, sampleRate);
  const dataUrl = `data:audio/wav;base64,${bytesToBase64(wavBytes)}`;

  return {
    mimeType: 'audio/wav',
    dataUrl,
    sampleRate,
    channels: 1,
    durationSec: timeline.clipDurationSec,
    byteLength: wavBytes.byteLength,
    bpm: spec.bpm,
    musicalKey: spec.musicalKey || blueprint.musicalKey,
    seed,
    styleProfile: blueprint.primaryProfile,
    styleElements: blueprint.styleElements,
    noteSequence: timeline.noteSequence,
    provider: 'local-pcm-synth',
  };
}

export function generateProceduralWavAudio(
  prompt: string,
  spec: TitanMusicSpec
): TitanGeneratedAudioAsset {
  const axes = readMusicAxes(`${prompt} ${spec.genre} ${spec.mood}`, {
    bpm: spec.bpm,
    genre: spec.genre,
    mood: spec.mood,
  });
  const blueprint = expandOpenMusicPlan(axes);
  const timeline = composeMusicTimeline(blueprint);
  return synthesizeMusicWav(timeline, blueprint, spec);
}
