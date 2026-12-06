import type {
  TitanImageArtDirection,
  TitanImageAspectRatio,
  TitanPreviousImageContext,
} from './titanTypes.ts';

export interface TitanImageStylePreset {
  id: string;
  label: string;
  shortLabel: string;
  styleSummary: string;
  lightingHint: string;
  textures: string[];
  paletteHex?: string[];
}

export const TITAN_IMAGE_STYLE_PRESETS: TitanImageStylePreset[] = [
  {
    id: 'auto',
    label: 'Automático',
    shortLabel: 'Automático',
    styleSummary: 'Ilustración vectorial limpia adaptada al motivo',
    lightingHint: 'Iluminación atmosférica equilibrada con profundidad de planos',
    textures: ['gradientes suaves', 'siluetas nítidas', 'relieve de capas'],
  },
  {
    id: 'editorial',
    label: 'Ilustración editorial',
    shortLabel: 'Editorial',
    styleSummary: 'Lámina editorial moderna de alto contraste y trazo definido',
    lightingHint: 'Luz direccional cálida con sombras limpias',
    textures: ['tinta definida', 'papel satinado', 'bloques cromáticos'],
    paletteHex: ['#1e293b', '#334155', '#e2b887', '#f59e0b', '#0ea5e9'],
  },
  {
    id: 'cinematic',
    label: 'Cinematográfico',
    shortLabel: 'Cine',
    styleSummary: 'Encuadre cinematográfico dramático con atmósfera densa',
    lightingHint: 'Contraluz volumétrico con reflejos suaves y halo focal',
    textures: ['bruma en perspectiva', 'viñeteado sutil', 'alto contraste'],
    paletteHex: ['#090d16', '#1e293b', '#c2410c', '#fbbf24', '#38bdf8'],
  },
  {
    id: 'watercolor',
    label: 'Acuarela cálida',
    shortLabel: 'Acuarela',
    styleSummary: 'Acuarela orgánica con veladuras cálidas y bordes suaves',
    lightingHint: 'Luz natural difusa con reflejos translúcidos',
    textures: ['papel artesanal', 'veladuras acuosas', 'trazo orgánico'],
    paletteHex: ['#312e81', '#0f766e', '#fde68a', '#fb923c', '#38bdf8'],
  },
  {
    id: 'minimal',
    label: 'Minimalista',
    shortLabel: 'Minimal',
    styleSummary: 'Composición minimalista depurada con aire negativo',
    lightingHint: 'Luz uniforme y limpia sin ruido visual',
    textures: ['geometría pura', 'aire negativo', 'transiciones suaves'],
    paletteHex: ['#0f172a', '#475569', '#cbd5e1', '#f59e0b', '#0284c7'],
  },
  {
    id: 'neon',
    label: 'Neón nocturno',
    shortLabel: 'Neón',
    styleSummary: 'Estética nocturna de neón con acentos cian y magenta',
    lightingHint: 'Brillo nocturno cian y magenta con reflejos especulares',
    textures: ['reflejos de neón', 'atmósfera nocturna', 'halos luminosos'],
    paletteHex: ['#050816', '#1e1b4b', '#312e81', '#22d3ee', '#f43f5e'],
  },
];

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function findImageStylePreset(styleOrPresetId?: string): TitanImageStylePreset {
  const norm = normalizePlain(styleOrPresetId ?? '');
  if (!norm) return TITAN_IMAGE_STYLE_PRESETS[0];

  for (const preset of TITAN_IMAGE_STYLE_PRESETS) {
    if (
      norm === preset.id ||
      norm === normalizePlain(preset.label) ||
      norm === normalizePlain(preset.shortLabel)
    ) {
      return preset;
    }
  }

  if (/\b(editorial|revista|poster|cartel|comic)\b/.test(norm)) {
    return TITAN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'editorial')!;
  }
  if (/\b(cine|cinematograf|epico|dramatico|pelicula)\b/.test(norm)) {
    return TITAN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'cinematic')!;
  }
  if (/\b(acuarela|oleo|pintura|suave|calid)\b/.test(norm)) {
    return TITAN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'watercolor')!;
  }
  if (/\b(minimal|simple|limpio|geometric)\b/.test(norm)) {
    return TITAN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'minimal')!;
  }
  if (/\b(neon|cyberpunk|futurista|sintetico|nocturno)\b/.test(norm)) {
    return TITAN_IMAGE_STYLE_PRESETS.find((p) => p.id === 'neon')!;
  }

  return TITAN_IMAGE_STYLE_PRESETS[0];
}

function hasExplicitColorCue(normPrompt: string): boolean {
  return /\b(violeta|morado|purpura|lila|esmeralda|verde|dorado|oro|rosa|magenta|cian|turquesa|carmesi|rojo|azul|amarillo|naranja|negro|blanco)\b/.test(
    normPrompt
  );
}

export function isIterativeImageEditPrompt(
  prompt: string,
  action?: 'create' | 'edit' | 'storyboard',
  hasPreviousContext?: boolean
): boolean {
  if (action === 'edit') return true;
  if (!hasPreviousContext) return false;
  const norm = normalizePlain(prompt);
  return /\b(edita|editar|cambia|cambiar|ajusta|ajustar|quita|quitar|agrega|agregar|anade|anadir|ponle|ponerle|sobre la imagen|imagen anterior|misma escena|mismo estilo|hazla|hazlo|conviertelo|conviertela|mas oscur|mas luminos|ahora de noche|ahora al atardecer|sumale|agregale|cambiale)\b/.test(
    norm
  );
}

function resolveFramingByAspectRatio(
  aspectRatio: TitanImageAspectRatio,
  normPrompt: string
): string {
  if (/\b(primer plano|cerrado|detalle|macro)\b/.test(normPrompt)) {
    return 'Primer plano protagonista con fondo atmosférico suavizado';
  }
  if (aspectRatio === '9:16' || aspectRatio === '3:4') {
    return aspectRatio === '9:16'
      ? 'Encuadre vertical estilizado con aire superior y base sólida'
      : 'Encuadre vertical clásico 3:4 equilibrado en tercios';
  }
  if (aspectRatio === '16:9' || aspectRatio === '3:2') {
    return 'Encuadre panorámico amplio con profundidad de horizonte y tercios';
  }
  if (aspectRatio === '4:3') {
    return 'Encuadre clásico 4:3 con protagonista centrado-desplazado y plano medio';
  }
  return 'Encuadre cuadrado 1:1 simétrico con foco central limpio';
}

function stripEditImperatives(rawPrompt: string): string {
  return rawPrompt
    .replace(
      /^(?:por favor\s+)?(?:edita|editar|cambia|cambiar|ajusta|ajustar|agrega|agregar|añade|añadir|ponle|ponerle|quita|quitar|hazla|hazlo)\s+(?:a\s+|la\s+imagen\s+|esta\s+imagen\s+)?/i,
      ''
    )
    .trim();
}

export function optimizeVisualArtDirection(params: {
  prompt: string;
  action?: 'create' | 'edit' | 'storyboard';
  style?: string;
  stylePreset?: string;
  aspectRatio?: TitanImageAspectRatio;
  palette?: string[];
  referenceNotes?: string;
  previousImageContext?: TitanPreviousImageContext;
}): TitanImageArtDirection {
  const cleanPrompt = params.prompt.trim() || 'Escena creativa equilibrada';
  const normPrompt = normalizePlain(cleanPrompt);
  const aspectRatio: TitanImageAspectRatio = params.aspectRatio ?? '16:9';
  const prev = params.previousImageContext;

  const isIterativeEdit = isIterativeImageEditPrompt(
    cleanPrompt,
    params.action,
    Boolean(prev)
  );

  // Resolver estilo rápido considerando solicitud actual o continuidad previa
  const requestedStyle = params.stylePreset || params.style;
  let preset = findImageStylePreset(requestedStyle || cleanPrompt);
  if (preset.id === 'auto' && isIterativeEdit && prev?.styleId) {
    preset = findImageStylePreset(prev.styleId);
  }

  // En edición iterativa conservamos sujeto/escenario previo + aplicamos cambios pedidos
  const cleanedDelta = stripEditImperatives(cleanPrompt);
  const effectivePrompt =
    isIterativeEdit && prev
      ? `${prev.prompt}; ajuste solicitado: ${cleanedDelta || cleanPrompt}`
      : cleanPrompt;

  const normEffective = normalizePlain(effectivePrompt);
  const framing = resolveFramingByAspectRatio(aspectRatio, normEffective);

  const subjectFocus =
    isIterativeEdit && prev
      ? `${prev.prompt} (con ajuste: ${cleanedDelta || cleanPrompt})`
      : cleanPrompt;

  const lightingFromPrompt = /\b(tormenta|rayo|relampago)\b/.test(normEffective)
    ? 'Iluminación dramática de tormenta con destellos fríos y contraluz'
    : /\b(atardecer|amanecer|ocaso|dorado|alba)\b/.test(normEffective)
      ? 'Luz dorada rasante de atardecer con horizonte cálido'
      : /\b(noche|nocturn|oscuro|luna|estrellas)\b/.test(normEffective)
        ? 'Iluminación nocturna contrastada con focos luminosos focales'
        : preset.lightingHint;

  const composition =
    aspectRatio === '9:16' || aspectRatio === '3:4'
      ? 'Lectura vertical en tres planos: cielo/atmósfera superior, sujeto principal y base en primer plano'
      : 'Regla de tercios en tres planos: fondo atmosférico, sujeto protagonista y textura en primer plano';

  const customHex = (params.palette ?? []).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c.trim()));
  const paletteHex =
    customHex.length >= 4
      ? customHex.slice(0, 5)
      : !hasExplicitColorCue(normEffective) && preset.paletteHex
        ? preset.paletteHex
        : isIterativeEdit && prev && prev.paletteHex.length >= 4 && !hasExplicitColorCue(normPrompt)
          ? prev.paletteHex.slice(0, 5)
          : [];

  const continuityNote =
    isIterativeEdit && prev
      ? `Conserva la base visual de "${prev.prompt.slice(0, 70)}" (${prev.aspectRatio}) integrando: ${cleanedDelta || cleanPrompt}.`
      : undefined;

  const styleLabel =
    params.style?.trim() && preset.id === 'auto' ? params.style.trim() : preset.label;

  const optimizedPrompt = [
    subjectFocus,
    `Estilo: ${preset.id === 'auto' && params.style?.trim() ? params.style.trim() : preset.styleSummary}`,
    `Encuadre: ${framing}`,
    `Composición: ${composition}`,
    `Iluminación: ${lightingFromPrompt}`,
    `Texturas: ${preset.textures.join(', ')}`,
    params.referenceNotes?.trim() ? `Notas: ${params.referenceNotes.trim()}` : '',
    continuityNote ? `Continuidad: ${continuityNote}` : '',
  ]
    .filter(Boolean)
    .join('. ');

  return {
    styleId: preset.id,
    styleLabel,
    subject: subjectFocus,
    framing,
    composition,
    lighting: lightingFromPrompt,
    paletteHex,
    textures: [...preset.textures],
    isIterativeEdit,
    ...(continuityNote ? { continuityNote } : {}),
    optimizedPrompt,
  };
}
