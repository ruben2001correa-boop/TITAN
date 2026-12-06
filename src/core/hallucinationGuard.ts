import type { GuardStatus, NormalizedDialogueContext } from './dialogueTypes.ts';

/**
 * GUARDIA ANTI-ALUCINACIONES Y RUPTURA DE PERSONAJE — PISO 5
 *
 * Valida toda respuesta antes de entregarla al juego o cliente:
 * 1. Bloquea fugas técnicas (mención de IA, prompts, JSON, errores o instrucciones).
 * 2. Bloquea narración en tercera persona o ruptura de personaje.
 * 3. Bloquea anacronismos fuera del mundo y contradicciones directas al lore interno.
 * 4. Bloquea nombres copiables externos que puedan filtrarse desde modelos externos.
 */

export interface GuardValidationResult {
  status: GuardStatus;
  reply: string;
  reasons: string[];
}

const TECHNICAL_LEAK_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(como modelo de lenguaje|soy una ia|inteligencia artificial|asistente virtual|chatgpt|gemini|llm|openai|anthropic|claude)\b/i,
    reason: 'Mención de identidad de IA o modelo externo',
  },
  {
    pattern: /\b(system\s*instruction|prompt|api\s*key|json|respaldo local|fallback|inspect_scene_status|lookup_world_lore|record_session_note|toolRegistry|adaptiveLearning|reasoningChain|contextBudget|hallucinationGuard|systemMaturity|autonomousScout|titanCore|titanCoordinator|titanLab|decisionMemory|titanBoardBridge|titanMediaAdapters|titanServerMediaAdapters|titanDepartmentPlanner|titanWorkflow|titanEvolutionPanels|onePiceBridgeClient|titanHttpRpcBridge|bridgeDiagnosticsPanel|crear_imagenes|crear_musica|estudio-canvas|arte-visual|audio-musica|mundo-juego|one_pice|lastSeq|bridgeStoreRecordsCount|ephemeral|hybrid-board-module|server\.ts|GEMINI_API_KEY|process\.env)\b/i,
    reason: 'Fuga de términos técnicos o instrucciones internas',
  },
  {
    pattern: /\b(?:src|examples)\/[a-zA-Z0-9_./-]+\b/i,
    reason: 'Fuga de ruta interna del proyecto',
  },
  {
    pattern: /\b(en este videojuego|como personaje ficticio|en este juego de rol|seg[uú]n el cat[aá]logo interno|piso\s*(?:11|10|[1-9]))\b/i,
    reason: 'Ruptura de cuarta pared o fuga de arquitectura interna',
  },
];

const ANACHRONISM_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(internet|wifi|wi-fi|smartphone|tel[eé]fono m[oó]vil|celular|whatsapp|computadora|ordenador|laptop|tablet|bluetooth|bitcoin|criptomoneda|sat[eé]lite|satelite|algoritmo|base de datos|servidor|c[oó]digo fuente|codigo fuente|javascript|typescript|python|react|html|css|navegador|redes sociales|youtube|tiktok|instagram|twitch|discord|chatbot|correo electr[oó]nico|email|gps|radar digital|pel[ií]cula|anime|manga|c[oó]mic|videojuego)\b/i,
    reason: 'Término anacrónico ajeno al mundo marítimo',
  },
];

const COPYRIGHTED_EXTERNAL_NAMES = [
  'luffy',
  'zoro',
  'nami',
  'sanji',
  'usopp',
  'franky',
  'chopper',
  'nicorobin',
  'nico robin',
  'brook',
  'jinbe',
  'one piece',
  'eiichiro oda',
  'mugiwara',
  'shanks',
  'kaido',
  'big mom',
  'akainu',
  'kizaru',
  'aokiji',
  'doflamingo',
  'barbanegra',
  'blackbeard',
  'mihawk',
  'boa hancock',
  'portgas',
  'gol d roger',
  'gold roger',
  'akuma no mi',
  'fruta del diablo',
  'haki',
  'grand line',
  'red line',
  'marineford',
  'mary geoise',
  'east blue',
  'west blue',
  'north blue',
  'south blue',
  'straw hat',
  'sombrero de paja',
  'poneglyph',
  'thousand sunny',
  'going merry',
  'impel down',
  'enies lobby',
];

const WORLD_CONTRADICTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(el siglo vac[ií]o nunca existi[oó]|no existe ning[uú]n siglo vac[ií]o)/i,
    reason: 'Contradicción sobre la existencia del Siglo Vacío',
  },
  {
    pattern: /(no existen los poneglifos|los poneglifos son un mito falso)/i,
    reason: 'Contradicción sobre la existencia de los poneglifos',
  },
  {
    pattern: /(la marina apoya a los piratas|el gobierno mundial protege a los piratas|no existe la marina|no existe el gobierno mundial)/i,
    reason: 'Contradicción sobre el rol de la Marina y el Gobierno Mundial',
  },
  {
    pattern: /(nunca hubo un naufragio|vega no existe)/i,
    reason: 'Contradicción sobre el inicio del náufrago y Vega',
  },
  {
    pattern: /(no existen los reyes del mar|no hay emperadores del mar|aqu[ií] no hay piratas)/i,
    reason: 'Contradicción sobre los Emperadores, piratas o Reyes del Mar',
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectThirdPersonSelfNarration(reply: string, botName: string): string | null {
  const cleanName = botName.trim();
  if (!cleanName) return null;

  const escaped = escapeRegex(cleanName);
  // Ej: "Robina dice que...", "Vega recuerda aquel...", "Morgana está...", "Según Robina..."
  const thirdPersonVerbRegex = new RegExp(
    `\\b${escaped}\\s+(dice|responde|piensa|recuerda|cree|sabe|mira|asegura|explica|siente|prefiere|tiene|quiere|puede|est[aá]|es\\s+un|es\\s+una)\\b`,
    'i'
  );
  if (thirdPersonVerbRegex.test(reply)) {
    return `Narración en tercera persona usando "${cleanName}"`;
  }

  const narratorRefRegex = new RegExp(`\\b(seg[uú]n|perfil de|personaje de)\\s+${escaped}\\b`, 'i');
  if (narratorRefRegex.test(reply)) {
    return `Referencia externa de narrador sobre "${cleanName}"`;
  }

  return null;
}

function stripSpeakerPrefix(reply: string, botName: string): { text: string; changed: boolean } {
  const cleanName = botName.trim();
  if (!cleanName) return { text: reply, changed: false };

  const prefixRegex = new RegExp(`^${escapeRegex(cleanName)}\\s*:\\s*`, 'i');
  if (prefixRegex.test(reply)) {
    return { text: reply.replace(prefixRegex, '').trim(), changed: true };
  }
  return { text: reply, changed: false };
}

function clampSentenceLength(reply: string): { text: string; changed: boolean } {
  const trimmed = reply.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= 420) {
    return { text: trimmed, changed: false };
  }

  const sentences = trimmed.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length > 0) {
    const compact = sentences
      .slice(0, 3)
      .map((s) => s.trim())
      .join(' ')
      .trim();
    if (compact.length > 0 && compact.length <= 420) {
      return { text: compact, changed: true };
    }
  }

  return { text: `${trimmed.slice(0, 380).trim()}...`, changed: true };
}

/**
 * Valida una respuesta candidata frente a las reglas de primera persona,
 * coherencia del mundo interno y ausencia de fugas o alucinaciones.
 */
export function validateDialogueReply(
  rawReply: string,
  context: NormalizedDialogueContext
): GuardValidationResult {
  const reasons: string[] = [];
  let candidate = (rawReply ?? '').trim();

  if (!candidate) {
    return {
      status: 'fallback-triggered',
      reply: '',
      reasons: ['Respuesta vacía'],
    };
  }

  // 1. Chequeo de fugas técnicas o ruptura de cuarta pared
  for (const rule of TECHNICAL_LEAK_PATTERNS) {
    if (rule.pattern.test(candidate)) {
      reasons.push(rule.reason);
    }
  }

  // 2. Chequeo de términos anacrónicos fuera de época/mundo
  for (const rule of ANACHRONISM_PATTERNS) {
    if (rule.pattern.test(candidate)) {
      reasons.push(rule.reason);
    }
  }

  // 3. Chequeo de contradicciones directas al trasfondo del mundo
  for (const rule of WORLD_CONTRADICTION_PATTERNS) {
    if (rule.pattern.test(candidate)) {
      reasons.push(rule.reason);
    }
  }

  // 4. Chequeo de nombres externos copiables que no pertenecen al catálogo propio
  const normalizedLower = candidate
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  for (const externalName of COPYRIGHTED_EXTERNAL_NAMES) {
    const regex = new RegExp(`\\b${escapeRegex(externalName)}\\b`, 'i');
    if (regex.test(normalizedLower)) {
      reasons.push(`Nombre ajeno al catálogo interno detectado ("${externalName}")`);
    }
  }

  // 5. Chequeo de narración en tercera persona sobre el propio personaje
  const thirdPersonReason = detectThirdPersonSelfNarration(candidate, context.botName);
  if (thirdPersonReason) {
    reasons.push(thirdPersonReason);
  }

  if (reasons.length > 0) {
    return {
      status: 'fallback-triggered',
      reply: '',
      reasons,
    };
  }

  // 6. Saneamiento ligero si viene con prefijo "Nombre:" o excede la extensión de globo en juego
  const sanitizeReasons: string[] = [];
  const stripped = stripSpeakerPrefix(candidate, context.botName);
  if (stripped.changed) {
    candidate = stripped.text;
    sanitizeReasons.push('Se retiró prefijo de guion ("Nombre:") para mantener diálogo directo');
  }

  const clamped = clampSentenceLength(candidate);
  if (clamped.changed) {
    candidate = clamped.text;
    sanitizeReasons.push('Se ajustó la longitud para mantener diálogo compacto de juego');
  }

  if (!candidate) {
    return {
      status: 'fallback-triggered',
      reply: '',
      reasons: ['Texto vacío tras saneamiento'],
    };
  }

  return {
    status: sanitizeReasons.length > 0 ? 'sanitized' : 'passed',
    reply: candidate,
    reasons: sanitizeReasons,
  };
}
