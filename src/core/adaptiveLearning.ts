import type {
  AdaptiveFocusPreference,
  AdaptiveLearningProfile,
  AdaptiveLearningSummary,
  AffinityBand,
} from './dialogueTypes.ts';

/**
 * APRENDIZAJE ADAPTATIVO Y RETROALIMENTACIÓN LIGERA — PISO 9
 *
 * Mantiene un perfil compacto por sesión/personaje con coste mínimo de CPU y RAM:
 * - Contabiliza intenciones frecuentes (top 4 acotadas).
 * - Registra temas de lore consultados (máximo 3).
 * - Ajusta suavemente la puntuación de afinidad (0..100) según el trato del jugador.
 * - Deduce una preferencia de enfoque (`lore`, `tactico`, `navegacion`, `camaraderia`, `equilibrado`).
 */

const DEFAULT_AFFINITY_SCORE = 55;
const MAX_TRACKED_INTENTS = 4;
const MAX_TRACKED_TOPICS = 3;

const POSITIVE_FEEDBACK_REGEX =
  /\b(gracias|genial|excelente|buen trabajo|bien hecho|amigo|camarada|capitan|capitán|confio|confío|equipo|anota|ayuda|juntos|bravo)\b/i;

const NEGATIVE_FEEDBACK_REGEX =
  /\b(inutil|inútil|tonto|callate|cállate|molestas|estorbo|odio|pesimo|pésimo|largo de aqui|largo de aquí)\b/i;

export function scoreToAffinityBand(score: number): AffinityBand {
  if (score < 25) return 'desconfiado';
  if (score < 45) return 'desconocido';
  if (score < 70) return 'cordial';
  if (score < 88) return 'aliado';
  return 'cercano';
}

export function bandToBaselineScore(band: AffinityBand): number {
  switch (band) {
    case 'desconfiado':
      return 15;
    case 'desconocido':
      return 35;
    case 'cordial':
      return 55;
    case 'aliado':
      return 78;
    case 'cercano':
      return 94;
  }
}

export function createDefaultAdaptiveProfile(
  initialAffinity?: AffinityBand
): AdaptiveLearningProfile {
  const score = initialAffinity
    ? bandToBaselineScore(initialAffinity)
    : DEFAULT_AFFINITY_SCORE;

  return {
    interactionCount: 0,
    affinityScore: score,
    affinityBand: scoreToAffinityBand(score),
    frequentIntents: {},
    favoriteLoreTopics: [],
    focusPreference: 'equilibrado',
    updatedAt: new Date().toISOString(),
  };
}

function inferFocusPreference(
  frequentIntents: Record<string, number>,
  favoriteLoreTopics: string[]
): AdaptiveFocusPreference {
  const loreCount = (frequentIntents.lore ?? 0) + (favoriteLoreTopics.includes('siglo-vacio-poneglifos') ? 1 : 0);
  const tacticalCount = (frequentIntents.combate ?? 0) + (frequentIntents.mision ?? 0);
  const navCount = frequentIntents.rumbo ?? 0;
  const socialCount = (frequentIntents.saludo ?? 0) + (frequentIntents.ayuda ?? 0) + (frequentIntents.memoria ?? 0);

  const rawCandidates: Array<{ key: AdaptiveFocusPreference; score: number }> = [
    { key: 'lore', score: loreCount },
    { key: 'tactico', score: tacticalCount },
    { key: 'navegacion', score: navCount },
    { key: 'camaraderia', score: socialCount },
  ];
  const candidates = rawCandidates.sort((a, b) => b.score - a.score);

  if (candidates[0].score >= 2) {
    return candidates[0].key;
  }
  return 'equilibrado';
}

function clampIntentsMap(map: Record<string, number>): Record<string, number> {
  const sorted = Object.entries(map)
    .filter(([key, val]) => key.trim().length > 0 && typeof val === 'number' && val > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TRACKED_INTENTS);

  return Object.fromEntries(sorted);
}

/**
 * Actualiza el perfil adaptativo con la nueva interacción de forma determinista y ligera.
 */
export function updateAdaptiveProfile(
  existing: AdaptiveLearningProfile | undefined,
  input: {
    message: string;
    intentDetected: string;
    worldTopicsUsed: string[];
    explicitAffinity?: AffinityBand | number;
    usedToolsCount?: number;
  }
): AdaptiveLearningProfile {
  const base = existing ? { ...existing } : createDefaultAdaptiveProfile();

  let score = base.affinityScore;
  if (typeof input.explicitAffinity === 'number' && !Number.isNaN(input.explicitAffinity)) {
    score = Math.max(0, Math.min(100, Math.round(input.explicitAffinity)));
  } else if (typeof input.explicitAffinity === 'string') {
    const cleanBand = input.explicitAffinity.trim().toLowerCase();
    const safeBand: AffinityBand =
      cleanBand === 'desconfiado' ||
      cleanBand === 'desconocido' ||
      cleanBand === 'cordial' ||
      cleanBand === 'aliado' ||
      cleanBand === 'cercano'
        ? cleanBand
        : 'cordial';
    score = bandToBaselineScore(safeBand);
  } else {
    const cleanMsg = input.message
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (NEGATIVE_FEEDBACK_REGEX.test(cleanMsg)) {
      score = Math.max(5, score - 12);
    } else if (POSITIVE_FEEDBACK_REGEX.test(cleanMsg)) {
      score = Math.min(100, score + 8);
    } else {
      // Cada intercambio respetuoso o uso de pista fortalece ligeramente el vínculo
      score = Math.min(100, score + (input.usedToolsCount && input.usedToolsCount > 0 ? 5 : 4));
    }
  }

  const nextIntents: Record<string, number> = {
    ...(base.frequentIntents || {}),
    [input.intentDetected]: (base.frequentIntents?.[input.intentDetected] ?? 0) + 1,
  };

  const mergedTopics = [...(base.favoriteLoreTopics || [])];
  for (const topic of input.worldTopicsUsed) {
    if (topic && !mergedTopics.includes(topic)) {
      mergedTopics.unshift(topic);
    }
  }

  const favoriteLoreTopics = mergedTopics.slice(0, MAX_TRACKED_TOPICS);
  const frequentIntents = clampIntentsMap(nextIntents);
  const focusPreference = inferFocusPreference(frequentIntents, favoriteLoreTopics);

  return {
    interactionCount: base.interactionCount + 1,
    affinityScore: score,
    affinityBand: scoreToAffinityBand(score),
    frequentIntents,
    favoriteLoreTopics,
    focusPreference,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Resume el perfil adaptativo en una vista compacta para `metadata` y `contextManager`.
 */
export function summarizeAdaptiveProfile(
  profile: AdaptiveLearningProfile
): AdaptiveLearningSummary {
  const topIntentEntry = Object.entries(profile.frequentIntents).sort((a, b) => b[1] - a[1])[0];
  const topIntent = topIntentEntry?.[0] ?? 'general';

  const topicsLabel =
    profile.favoriteLoreTopics.length > 0
      ? profile.favoriteLoreTopics.slice(0, 2).join(', ')
      : 'general';

  const summaryNote = `${profile.interactionCount} turnos · enfoque ${profile.focusPreference} · afinidad ${profile.affinityScore} (${profile.affinityBand}) · temas: ${topicsLabel}`;

  return {
    interactionCount: profile.interactionCount,
    affinityScore: profile.affinityScore,
    affinityBand: profile.affinityBand,
    focusPreference: profile.focusPreference,
    topIntent,
    favoriteTopics: [...profile.favoriteLoreTopics],
    summaryNote,
  };
}
