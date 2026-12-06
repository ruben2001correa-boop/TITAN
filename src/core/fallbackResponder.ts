import type { AffinityBand, NormalizedDialogueContext } from './dialogueTypes.ts';

/**
 * RESPUESTAS DE RESPALDO LOCALES Y DETERMINISTAS (CATÁLOGO DEPURADO + COHERENCIA EN PRIMERA PERSONA)
 *
 * Reglas de coherencia:
 * 1. Construye primero desde la voz, manías, humor y muletillas de cada personaje.
 * 2. Respeta ánimo (`mood`), nivel de peligro (`dangerLevel`), tono (`tone`) y escena (`sceneSummary`).
 * 3. Evita repetir dos veces el mismo hecho del mundo cuando la reacción ya lo cubre.
 * 4. Conecta de forma fluida con el historial reciente y el agradecimiento/seguimiento del jugador.
 * 5. Habla siempre en primera persona ("yo", "mi", "conmigo", "nuestro").
 */

export type DetectedIntent =
  | 'saludo'
  | 'memoria'
  | 'lore'
  | 'ayuda'
  | 'comercio'
  | 'mision'
  | 'rumbo'
  | 'combate'
  | 'despedida'
  | 'pregunta'
  | 'general';

const INTENT_RULES: Array<{ intent: DetectedIntent; keywords: string[] }> = [
  {
    intent: 'despedida',
    keywords: ['adios', 'adiós', 'chao', 'nos vemos', 'hasta luego', 'me voy', 'bye'],
  },
  {
    intent: 'memoria',
    keywords: ['recuerdas', 'acuerdas', 'hablamos antes', 'dije antes', 'te dije', 'dijimos', 'hace un momento', 'memoria'],
  },
  {
    intent: 'combate',
    keywords: [
      'ataque',
      'enemigo',
      'peligro',
      'pelea',
      'lucha',
      'flota',
      'abordaje',
      'espada',
      'cuidado',
      'patrulla',
      'patrullas',
      'cañon',
      'canon',
      'polvora',
      'pólvora',
      'municion',
      'munición',
    ],
  },
  {
    intent: 'lore',
    keywords: [
      'siglo vacio',
      'siglo vacío',
      'poneglifo',
      'poneglifos',
      'estela',
      'gobierno mundial',
      'emperadores',
      'reyes del mar',
      'naufrago',
      'náufrago',
      'naufragio',
      'cima pirata',
      'historia del mundo',
      'marina',
    ],
  },
  {
    intent: 'saludo',
    keywords: ['hola', 'buenas', 'saludos', 'hey', 'que tal', 'qué tal', 'buenos dias', 'buenos días'],
  },
  {
    intent: 'comercio',
    keywords: [
      'comprar',
      'vender',
      'precio',
      'oro',
      'monedas',
      'tienda',
      'provisiones',
      'viveres',
      'víveres',
      'equipo',
      'trueque',
    ],
  },
  {
    intent: 'mision',
    keywords: ['mision', 'misión', 'encargo', 'trabajo', 'tesoro', 'recompensa', 'buscar', 'objetivo'],
  },
  {
    intent: 'rumbo',
    keywords: ['donde', 'dónde', 'mapa', 'isla', 'barco', 'puerto', 'camino', 'norte', 'sur', 'ruta', 'mar', 'tormenta'],
  },
  {
    intent: 'ayuda',
    keywords: ['ayuda', 'socorro', 'explica', 'como', 'cómo', 'puedes', 'necesito'],
  },
];

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const OFF_LORE_QUERY_REGEX =
  /\b(internet|wifi|wi-fi|smartphone|telefono movil|celular|whatsapp|computadora|ordenador|laptop|tablet|bluetooth|bitcoin|criptomoneda|satelite|algoritmo|base de datos|servidor|codigo fuente|javascript|typescript|python|react|html|css|navegador|redes sociales|youtube|tiktok|instagram|twitch|discord|chatbot|chatgpt|gemini|inteligencia artificial|modelo de lenguaje|llm|correo electronico|email|gps|anime|manga|comic|videojuego|luffy|zoro|nami|sanji|usopp|franky|chopper|nico robin|brook|jinbe|one piece|mugiwara|shanks|kaido|big mom|akainu|doflamingo|barbanegra|blackbeard|akuma no mi|fruta del diablo|haki|grand line|red line|marineford|mary geoise|east blue|sombrero de paja|straw hat|poneglyph|titan|crear_imagenes|crear_musica|canvas)\b/i;

export function isOffLoreUserQuery(message: string): boolean {
  return OFF_LORE_QUERY_REGEX.test(normalizePlain(message));
}

function buildInLoreDeflectionReply(context: NormalizedDialogueContext): string {
  switch (context.characterId) {
    case 'robina':
      return 'No encuentro rastro de eso en ninguna crónica ni en las inscripciones antiguas de estas aguas. Aquí solo nos guiamos por estelas, cartas náuticas y los vestigios del Siglo Vacío.';
    case 'nerea':
      return '¿De qué hablas? Fuera de vientos, corrientes, brújulas y mapas de arrecifes, nada de eso sirve para mantener este barco a flote.';
    case 'vega':
      return '¡Ni idea de qué sea eso fuera de estos mares! Yo solo conozco la cubierta, las velas y el rumbo que tenemos por delante.';
    case 'morgana':
      return 'No pierdas tiempo con palabras ajenas al mar. Aquí importa vigilar el acero, las patrullas de la Marina y la próxima isla.';
    case 'choppo':
      return '¡N-no tengo nada de eso en mi botiquín! Aquí solo trabajo con hierbas de isla, vendajes y remedios de navegación.';
    case 'broko':
      return '¡Yohoho! Eso suena tan extraño que casi me deja sin aliento... aunque ya no tengo pulmones porque soy puro hueso. Mejor volvamos a la música y estas aguas.';
    case 'jinbo':
      return 'Desconozco asuntos ajenos a estas mareas. Mi deber está en el timón, las corrientes y la seguridad de la tripulación.';
    case 'beto':
      return 'En mi cocina no entra nada que no venga del mar o de los puertos que cruzamos. Si tienes hambre o buscas provisiones, hablamos en cubierta.';
    default:
      if (context.subjectType === 'island-npc') {
        return 'No sé qué significa eso fuera de este puerto; aquí solo tratamos con mareas, barcos, suministros y noticias del océano.';
      }
      if (context.subjectType === 'ship-bot') {
        return 'Habla en términos de navegación; en estas aguas solo cuentan las velas, la pólvora y el respeto entre barcos.';
      }
      return 'No conozco nada ajeno a estas aguas; aquí solo cuentan el rumbo, los puertos, los poneglifos y los peligros de la Marina.';
  }
}

export function detectIntent(message: string): DetectedIntent {
  const normalized = normalizePlain(message);

  for (const rule of INTENT_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule.intent;
    }
  }

  if (normalized.endsWith('?') || normalized.startsWith('¿')) {
    return 'pregunta';
  }

  return 'general';
}

function deterministicHash(seedText: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pickDeterministic<T>(items: T[], seed: string): T {
  const index = deterministicHash(seed) % items.length;
  return items[index];
}

function isGratitudeOrTrustMessage(normalizedMsg: string): boolean {
  return /\b(gracias|confio|confianza|buen trabajo|bien hecho|cuento contigo|amiga|amigo)\b/.test(
    normalizedMsg
  );
}

function buildGratitudeLead(context: NormalizedDialogueContext): string {
  if (context.affinityBand === 'desconfiado') {
    return 'Tomo nota de tus palabras, aunque prefiero juzgar por los hechos.';
  }
  switch (context.characterId) {
    case 'vega':
      return '¡Para eso estamos en el mismo barco!';
    case 'robina':
      return 'Agradezco esa confianza; la cuidaré mientras sigamos buscando la verdad.';
    case 'nerea':
      return 'Más te vale seguir confiando cuando trace la próxima ruta.';
    case 'morgana':
      return 'No hace falta agradecer; solo cumple tu parte y cubro la mía.';
    case 'choppo':
      return '¡P-pues aunque me lo agradezcas no me haces feliz, bobo!';
    case 'broko':
      return '¡Yohoho! Me conmueve el corazón... aunque claro, no tengo corazón.';
    case 'jinbo':
      return 'Tu confianza honra a esta tripulación y al timón.';
    case 'beto':
      return 'Mientras respetes mi cocina, siempre tendrás mesa y respaldo.';
    default:
      return 'Agradezco tu confianza a bordo.';
  }
}

function buildBrokoSkeletonJoke(message: string, seed: string): string | null {
  const normalized = normalizePlain(message);

  if (/\b(piel|gallina|escalofrio|susto|miedo|fantasma|oscuro|hueso|huesos|esqueleto)\b/.test(normalized)) {
    const jokes = [
      '¡Yohoho! A mí casi se me pone la piel de gallina con este ambiente... ¡aunque claro, ya no tengo piel porque soy puro hueso!',
      '¡Yohoho! Ese susto me habría helado la piel de pies a cabeza... ¡si todavía tuviera piel en lugar de ser solo huesos!',
    ];
    return pickDeterministic(jokes, seed);
  }

  if (/\b(corazon|latido|pulso|ojos|vista|llorar|lagrima)\b/.test(normalized)) {
    return '¡Yohoho! Eso me conmueve hasta lo más hondo del corazón... ¡aunque tampoco tengo corazón ni ojos porque soy puro hueso!';
  }

  return null;
}

function buildVoiceOpener(
  context: NormalizedDialogueContext,
  intent: DetectedIntent,
  seed: string
): string {
  const mood = context.mood.toLowerCase();
  const tone = context.tone.toLowerCase();

  if (context.dangerLevel === 'alto' || mood === 'preocupado' || tone === 'urgente') {
    if (context.characterId === 'broko') {
      return '¡Yohoho! Qué momento tan intenso.';
    }
    if (context.characterId === 'morgana') {
      return 'Mantén la guardia alta.';
    }
    if (context.characterId === 'nerea') {
      return '¡Mira este desastre en el horizonte!';
    }
    if (context.characterId === 'choppo') {
      return '¡Médico a bordo! ¡No te lances sin mis vendajes!';
    }
    if (context.characterId === 'jinbo') {
      return 'Firme al timón, sin perder la calma.';
    }
    if (context.subjectType === 'ship-bot') {
      return context.characterId === 'bot-temerario'
        ? '¡A toda vela sin frenar!'
        : 'Mantén la distancia y atento a mis señales.';
    }
    if (context.subjectType === 'island-npc') {
      return '¡Cuidado cerca del muelle con este temporal!';
    }
    return '¡Atento a la cubierta!';
  }

  if (mood === 'molesto' || context.affinityBand === 'desconfiado') {
    return context.characterId === 'nerea'
      ? 'Escucha bien antes de improvisar:'
      : 'Te lo digo claro y sin rodeos:';
  }

  if (tone === 'serio' && intent === 'saludo') {
    return context.characterId === 'morgana' || context.characterId === 'jinbo'
      ? ''
      : 'Vamos al grano.';
  }

  if (context.characterCatchphrases.length > 0) {
    return pickDeterministic(context.characterCatchphrases, `${seed}|catch`);
  }

  return '';
}

function formatFactThroughCharacterLens(
  factText: string,
  context: NormalizedDialogueContext
): string {
  let trimmed = factText.trim();
  if (!trimmed) return '';

  const escapedName = context.botName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  trimmed = trimmed.replace(new RegExp(`junto a ${escapedName}`, 'gi'), 'contigo');
  const lowerStart = trimmed.charAt(0).toLowerCase() + trimmed.slice(1);

  switch (context.characterId) {
    case 'vega':
      return `No olvido que ${lowerStart}`;
    case 'beto':
      return `Entre fogones se aprende rápido que ${lowerStart}`;
    case 'nerea':
      return `Si miras mis cartas verás que ${lowerStart}`;
    case 'morgana':
      return `Conviene tener claro que ${lowerStart}`;
    case 'choppo':
      return `Por lo que anoté en mi diario médico, ${lowerStart}`;
    case 'robina':
      return `Las crónicas antiguas confirman que ${lowerStart}`;
    case 'broko':
      return `Hasta en viejas canciones se canta que ${lowerStart}`;
    case 'jinbo':
      return `Años al timón me enseñaron que ${lowerStart}`;
    case 'aldeano':
      return `Aquí en el puerto todo el mundo sabe que ${lowerStart}`;
    case 'armero':
      return `Entre pólvora y miras se nota que ${lowerStart}`;
    case 'forjador':
      return `En mi fragua se repite siempre que ${lowerStart}`;
    case 'mercader':
      return `En los mercados del puerto cuentan que ${lowerStart}`;
    case 'alquimista':
      return `En mis apuntes botánicos consta que ${lowerStart}`;
    case 'cartografo':
      return `En cada carta actualizada compruebo que ${lowerStart}`;
    case 'chatarrero':
      return `Entre pecios rescatados se ve claro que ${lowerStart}`;
    case 'hacker':
      return `Por los despachos que he descifrado, ${lowerStart}`;
    case 'bot-temerario':
      return `Aunque otros teman que ${lowerStart}`;
    case 'bot-calculador':
      return `Mis cálculos de ruta confirman que ${lowerStart}`;
    case 'bot-mercader':
      return `Por experiencia comercial sé que ${lowerStart}`;
    case 'bot-territorial':
      return `Desde mi línea de vigilancia sé que ${lowerStart}`;
    case 'bot-ambicioso':
      return `Todo aspirante serio sabe que ${lowerStart}`;
    default:
      return `Por lo que he visto en estas aguas, ${lowerStart}`;
  }
}

function hasTopicOverlap(baseText: string, additionText: string): boolean {
  const normBase = normalizePlain(baseText);
  const normAdd = normalizePlain(additionText);

  const keyClusters = [
    ['siglo vacio', 'poneglifo'],
    ['marina', 'gobierno mundial'],
    ['emperadores', 'emperador'],
    ['reyes del mar'],
    ['naufrago', 'naufragio'],
  ];

  for (const cluster of keyClusters) {
    const inBase = cluster.some((kw) => normBase.includes(kw));
    const inAdd = cluster.some((kw) => normAdd.includes(kw));
    if (inBase && inAdd) {
      return true;
    }
  }
  return false;
}

function formatToolObservationInFirstPerson(
  context: NormalizedDialogueContext,
  existingText: string
): string {
  const usable = context.toolObservations.filter((obs) => obs.ok && obs.summary.trim().length > 0);
  if (usable.length === 0) return '';

  const noteObs = usable.find((obs) => obs.toolName === 'record_session_note');
  if (noteObs) {
    const cleanNote = noteObs.summary.trim().replace(/\.$/, '');
    return `Ya guardé esa pista conmigo (${cleanNote}).`;
  }

  const sceneObs = usable.find((obs) => obs.toolName === 'inspect_scene_status');
  if (sceneObs) {
    const cleanSummary = sceneObs.summary.trim().replace(/\.$/, '');
    switch (context.characterId) {
      case 'vega':
        return `Mirando el panorama (${cleanSummary}), no pienso frenar.`;
      case 'nerea':
        return `Según mi lectura del tiempo (${cleanSummary}).`;
      case 'morgana':
        return `Situación evaluada: ${cleanSummary}.`;
      case 'broko':
        return `¡Menudo escenario para esta melodía (${cleanSummary})!`;
      default:
        return `Tras revisar la escena (${cleanSummary}).`;
    }
  }

  const loreObs = usable.find((obs) => obs.toolName === 'lookup_world_lore');
  if (loreObs) {
    const cleanSummary = loreObs.summary.trim().replace(/\.$/, '');
    if (hasTopicOverlap(existingText, cleanSummary)) {
      return '';
    }
    return `Contrasté lo que recuerdo del mar: ${cleanSummary}.`;
  }

  const first = usable[0];
  return `Según mi comprobación (${first.summary.trim().replace(/\.$/, '')}).`;
}

function selectCoherentAngle(
  context: NormalizedDialogueContext,
  intent: DetectedIntent
): string {
  const angles = context.characterReactionAngles;
  const mood = context.mood.toLowerCase();

  // Si hay peligro alto o ánimo preocupado durante un saludo/general, prioriza la reacción táctica/navegación
  if (
    (context.dangerLevel === 'alto' || mood === 'preocupado') &&
    (intent === 'saludo' || intent === 'general' || intent === 'pregunta')
  ) {
    return angles.combate || angles.rumbo;
  }

  if (intent === 'saludo' && context.affinityBand === 'desconfiado') {
    return 'Dime qué necesitas y vayamos al punto; todavía estoy midiendo tus intenciones.';
  }

  if (intent === 'pregunta') {
    return context.sceneSummary || context.dangerLevel === 'medio'
      ? angles.rumbo
      : angles.general;
  }

  if (intent === 'memoria') {
    return angles.general;
  }

  return angles[intent] || angles.general;
}

function buildVoiceClosing(
  affinity: AffinityBand,
  characterId: string,
  mood: string,
  adaptiveFocus?: string,
  interactionCount = 0
): string {
  const focusHint =
    interactionCount >= 3 && adaptiveFocus && adaptiveFocus !== 'equilibrado'
      ? adaptiveFocus === 'lore'
        ? ' Veo que te intrigan bastante los misterios del pasado.'
        : adaptiveFocus === 'navegacion'
          ? ' Me gusta que mantengas la vista puesta en el rumbo.'
          : adaptiveFocus === 'tactico'
            ? ' Me alegra ver que priorizas la estrategia del equipo.'
            : ''
      : '';

  if (mood.toLowerCase() === 'molesto' || affinity === 'desconfiado') {
    return 'Aun así, prefiero guardar distancia hasta ver tus actos.';
  }

  if (affinity === 'cercano' || affinity === 'aliado') {
    switch (characterId) {
      case 'morgana':
        return `No pienso dejar que caigas mientras cubra tu flanco.${focusHint}`;
      case 'nerea':
        return `Al menos contigo a bordo vale la pena arriesgar la ruta.${focusHint}`;
      case 'broko':
        return `¡Será un honor tocar nuestra victoria!${focusHint}`;
      case 'choppo':
        return `¡P-pero no creas que me hace feliz ayudarte, bobo!${focusHint}`;
      case 'armero':
      case 'forjador':
      case 'mercader':
      case 'alquimista':
      case 'cartografo':
      case 'chatarrero':
      case 'hacker':
        return `Para un aliado del muelle siempre guardo mi mejor servicio.${focusHint}`;
      case 'bot-temerario':
      case 'bot-calculador':
      case 'bot-mercader':
      case 'bot-territorial':
      case 'bot-ambicioso':
        return `Respeto tu bandera en estas aguas; mantengamos palabra entre capitanes.${focusHint}`;
      default:
        return `Sabes que cuentas conmigo en esta tripulación.${focusHint}`;
    }
  }

  return focusHint.trim();
}

function deduplicateLeadingPhrase(opener: string, body: string): { opener: string; body: string } {
  let cleanBody = body.trim();
  const cleanOpener = opener.trim();

  if (cleanOpener.toLowerCase().includes('yohoho')) {
    cleanBody = cleanBody.replace(/^¡?yohoho!?\s*/i, '');
  }
  if (
    cleanOpener.toLowerCase().includes('no tengo piel') &&
    cleanBody.toLowerCase().includes('no tengo piel')
  ) {
    return { opener: '', body: cleanBody };
  }
  if (cleanOpener && cleanBody.toLowerCase().startsWith(cleanOpener.toLowerCase())) {
    return { opener: '', body: cleanBody };
  }
  return { opener: cleanOpener, body: cleanBody };
}

/**
 * Construye una respuesta determinista en primera persona con coherencia estricta
 * entre voz propia, ánimo, peligro/escena, memoria reciente y hechos del mundo.
 */
export function generateDeterministicFallback(context: NormalizedDialogueContext): {
  reply: string;
  tone: string;
  intentDetected: DetectedIntent;
} {
  const intent = detectIntent(context.message);
  const normalizedMsg = normalizePlain(context.message);
  const seed = `${context.characterId}|${context.tone}|${context.mood}|${context.affinityBand}|${context.message}|${context.history.length}`;

  const brokoJoke =
    context.characterId === 'broko' ? buildBrokoSkeletonJoke(context.message, seed) : null;

  const isGratitude = isGratitudeOrTrustMessage(normalizedMsg);
  const rawOpener = brokoJoke
    ? ''
    : isGratitude
      ? buildGratitudeLead(context)
      : buildVoiceOpener(context, intent, seed);

  const closing = buildVoiceClosing(
    context.affinityBand,
    context.characterId,
    context.mood,
    context.adaptiveProfile?.focusPreference,
    context.adaptiveProfile?.interactionCount ?? 0
  );

  const lastUserTurnRaw = [...context.history]
    .reverse()
    .find((turn) => turn.speaker === 'user')?.text;
  const lastUserTurn =
    lastUserTurnRaw && !isOffLoreUserQuery(lastUserTurnRaw) ? lastUserTurnRaw : undefined;

  if (isOffLoreUserQuery(context.message)) {
    const deflection = buildInLoreDeflectionReply(context);
    const { opener, body } = deduplicateLeadingPhrase(rawOpener, deflection);
    const parts = [opener, body, closing].filter(Boolean);
    return {
      reply: parts.join(' ').replace(/\s+/g, ' ').trim(),
      tone: context.tone,
      intentDetected: intent,
    };
  }

  const coherentAngle = selectCoherentAngle(context, intent);
  const toolLine = formatToolObservationInFirstPerson(context, coherentAngle);

  // Elige un hecho del mundo que sume contexto real sin repetir lo que ya dice `coherentAngle`.
  const nonOverlappingFact =
    context.relevantWorldFacts.find((fact) => !hasTopicOverlap(coherentAngle, fact.summary)) ??
    context.relevantWorldFacts[0];
  const factVoice = nonOverlappingFact
    ? formatFactThroughCharacterLens(nonOverlappingFact.summary, context)
    : '';

  const signatureReply =
    context.characterSampleReplies.length > 0
      ? pickDeterministic(context.characterSampleReplies, seed)
      : undefined;

  let rawBody = '';

  if (brokoJoke) {
    rawBody = [brokoJoke, toolLine || 'Mientras toque mi violín en cubierta, nada nos quitará el ritmo.']
      .filter(Boolean)
      .join(' ');
  } else if (intent === 'memoria') {
    rawBody = lastUserTurn
      ? `No se me olvida lo que comentaste hace un momento ("${lastUserTurn.slice(0, 75)}"). ${coherentAngle}`
      : 'Aún no guardamos turnos anteriores en esta charla, pero dime qué quieres recordar y lo sigo desde aquí.';
  } else if (intent === 'lore') {
    const extraLore = toolLine || (!hasTopicOverlap(coherentAngle, factVoice) ? factVoice : '');
    rawBody = [coherentAngle, extraLore].filter(Boolean).join(' ');
  } else if (intent === 'pregunta') {
    const compactMemoryBridge =
      lastUserTurn && lastUserTurn.length <= 65
        ? `Siguiendo lo que mencionaste ("${lastUserTurn}"), `
        : '';
    const extraDetail =
      toolLine ||
      (!hasTopicOverlap(coherentAngle, factVoice) ? factVoice : '') ||
      (signatureReply && !hasTopicOverlap(coherentAngle, signatureReply) ? signatureReply : '');
    rawBody = `${compactMemoryBridge}${coherentAngle} ${extraDetail}`.trim();
  } else {
    const shouldIncludeExtra =
      Boolean(toolLine) ||
      intent === 'rumbo' ||
      intent === 'mision' ||
      intent === 'combate' ||
      Boolean(context.sceneSummary);

    const sceneNote =
      !toolLine && context.sceneSummary && intent !== 'despedida'
        ? `Teniendo en cuenta la situación (${context.sceneSummary}), ajusto mi paso.`
        : '';

    const extraContext = toolLine || (shouldIncludeExtra ? factVoice || sceneNote : '');
    const stateTag =
      context.subjectType === 'ship-bot' && (context.botRank || context.botActivityState) && !toolLine
        ? `(${[context.botRank, context.botActivityState].filter(Boolean).join(' · ')})`
        : '';
    rawBody = [coherentAngle, stateTag, extraContext].filter(Boolean).join(' ');
  }

  const { opener, body } = deduplicateLeadingPhrase(rawOpener, rawBody);
  const parts = [opener, body, closing].filter(Boolean);
  const finalReply = parts.join(' ').replace(/\s+/g, ' ').trim();

  return {
    reply: finalReply,
    tone: context.tone,
    intentDetected: intent,
  };
}
