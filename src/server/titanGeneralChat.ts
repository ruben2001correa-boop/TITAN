import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  TitanConsultOptions,
  TitanDeliberationConsultResult,
} from '../titan/titanTypes.ts';
import { hasExternalModelConfigured } from './geminiAdapter.ts';

export interface TitanGeneralChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface TitanGeneralChatSource {
  title: string;
  uri: string;
}

export interface TitanGeneralChatRequest {
  message: string;
  history?: TitanGeneralChatTurn[];
  userName?: string;
  sessionId?: string;
  includeSources?: boolean;
  deepResearch?: boolean;
  consultRunner?: (
    query: string,
    options?: TitanConsultOptions
  ) => Promise<TitanDeliberationConsultResult>;
}

export interface TitanGeneralChatResponse {
  ok: true;
  reply: string;
  model: string;
  sources: TitanGeneralChatSource[];
  latencyMs: number;
  fallbackUsed?: boolean;
  deliberation?: {
    consultId: string;
    serverTimestamp: string;
    sourceOrigin: 'live-web' | 'cache' | 'offline-fallback';
    providersUsed?: string[];
    confidenceScore: number;
    confidenceBand: 'alta' | 'media' | 'baja';
    rigorScore: number;
    cacheHit: boolean;
    faultsCount: number;
    learningApplied: boolean;
  };
}

const TITAN_GENERAL_SYSTEM_INSTRUCTION = [
  'Eres TITÁN, un asistente de inteligencia artificial general, claro, directo y útil.',
  'Responde en español natural y preciso a lo que el usuario pregunta o solicita.',
  'Reglas estrictas de comportamiento:',
  '1. Responde de forma directa a preguntas generales, factuales, técnicas, cotidianas o de conversación sin usar plantillas rígidas ni encabezados artificiales.',
  '2. NO asumas ningún rol de ficción, personajes marítimos, piratas ni universos de juego (salvo que el usuario pregunte explícitamente por ellos, y en ese caso responde de manera objetiva e informativa).',
  '3. No menciones funciones internas, rutas de archivos, variables de entorno, tribunales internos ni detalles de arquitectura.',
  '4. Si recibes contexto de verificación previo, respeta los hechos aceptados, incluye los matices necesarios con naturalidad y no presentes como confirmados datos marcados como no verificados.',
].join('\n');

const TITAN_DIRECT_FALLBACK_INSTRUCTION = [
  'Eres TITÁN, un asistente conversacional útil, respetuoso y objetivo.',
  'Responde siempre en español con una explicación informativa, equilibrada y práctica sobre la consulta del usuario.',
  'Si el tema es complejo o delicado, ofrece contexto objetivo, criterios seguros y pasos útiles sin evadir ni dejar la respuesta vacía.',
].join('\n');

function sanitizeChatHistory(raw?: TitanGeneralChatTurn[]): TitanGeneralChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (turn): turn is TitanGeneralChatTurn =>
        Boolean(turn) &&
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.text === 'string' &&
        turn.text.trim().length > 0
    )
    .slice(-8)
    .map((turn) => ({
      role: turn.role,
      text: turn.text.trim().slice(0, 1200),
    }));
}

function isTrivialGreetingOrMath(rawMessage: string): boolean {
  const norm = rawMessage
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|que tal|hey|saludos|gracias|muchas gracias)\b[!.?]*$/.test(norm)) {
    return true;
  }
  return /^(?:cuanto es\s*)?-?\d+(?:\.\d+)?\s*[+\-*/x]\s*-?\d+(?:\.\d+)?\??$/.test(norm);
}

export function shouldExposeChatSources(
  rawMessage: string,
  options?: { includeSources?: boolean; deepResearch?: boolean }
): boolean {
  if (options?.includeSources === true || options?.deepResearch === true) {
    return true;
  }
  const norm = rawMessage
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  return /\b(fuente|fuentes|enlace|enlaces|link|links|referencia|referencias|bibliografia|cita bibliografica|citas bibliograficas|citar fuentes|url|urls|de donde sacaste|de donde sale|basado en que|con fuentes|con enlaces|mostrar fuentes|muestra las fuentes|dame fuentes|dame enlaces|pasame el link|pasame los links|sitios web|paginas web|deep research)\b/.test(
    norm
  );
}

export function stripUnsolicitedSourceBlocks(rawText: string): string {
  if (!rawText) return '';
  let cleaned = rawText
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/gi, '$1')
    .replace(/\(\s*https?:\/\/[^)\s]+\s*\)/gi, '')
    .replace(
      /(?:\r?\n){1,2}(?:\*\*|__)?(?:Fuentes|Referencias|Enlaces|Bibliograf[ií]a|Sitios consultados)(?:\*\*|__)?\s*:[\s\S]*$/i,
      ''
    )
    .trim();
  cleaned = cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return cleaned || rawText.trim();
}

function extractGroundingSources(response: unknown): TitanGeneralChatSource[] {
  const candidate = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
    }
  )?.candidates?.[0];
  const chunks = candidate?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const seen = new Set<string>();
  const sources: TitanGeneralChatSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({
      title: chunk?.web?.title?.trim() || uri,
      uri,
    });
    if (sources.length >= 4) break;
  }
  return sources;
}

function mergeSources(
  primary: TitanGeneralChatSource[],
  secondary: TitanGeneralChatSource[]
): TitanGeneralChatSource[] {
  const seen = new Set<string>();
  const merged: TitanGeneralChatSource[] = [];
  for (const src of [...primary, ...secondary]) {
    const uri = src?.uri?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    merged.push({ title: src.title?.trim() || uri, uri });
    if (merged.length >= 5) break;
  }
  return merged;
}

function extractResponseText(response: unknown): string {
  const res = response as {
    text?: string;
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  };

  const directText = typeof res?.text === 'string' ? res.text.trim() : '';
  if (directText) return directText;

  const parts = res?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .filter((part) => !part?.thought && typeof part?.text === 'string')
      .map((part) => part.text!.trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    if (joined) return joined;
  }

  return '';
}

function extractFinishReason(response: unknown): string | undefined {
  const res = response as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string }>;
  };
  return res?.candidates?.[0]?.finishReason || res?.promptFeedback?.blockReason;
}

export function buildGeneralChatFallbackReply(rawMessage: string, _reason?: string): string {
  const clean = rawMessage.trim();
  const norm = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|que tal|hey|saludos)\b/.test(norm)) {
    return '¡Hola! Soy TITÁN. Cuéntame qué necesitas consultar, analizar o resolver hoy.';
  }

  if (/^(gracias|muchas gracias|te lo agradezco)\b/.test(norm)) {
    return '¡De nada! Si quieres seguir profundizando en cualquier otro tema, aquí estoy.';
  }

  if (/\b(que dia es|fecha de hoy|que fecha|dia de hoy|que hora es)\b/.test(norm)) {
    const now = new Date();
    const formattedDate = now.toLocaleDateString('es-ES', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    return `Hoy es ${formattedDate}. Si necesitas organizar fechas, plazos o una agenda, dime qué quieres planificar.`;
  }

  const mathMatch = norm.match(
    /(?:cuanto es\s*)?(-?\d+(?:\.\d+)?)\s*([+\-*/x])\s*(-?\d+(?:\.\d+)?)/
  );
  if (mathMatch) {
    const a = Number(mathMatch[1]);
    const op = mathMatch[2];
    const b = Number(mathMatch[3]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const result =
        op === '+'
          ? a + b
          : op === '-'
            ? a - b
            : op === '*' || op === 'x'
              ? a * b
              : b !== 0
                ? a / b
                : null;
      if (result !== null) {
        return `El resultado es ${Number.isInteger(result) ? result : Number(result.toFixed(4))}.`;
      }
    }
  }

  if (
    /\b(salud|sintoma|dolor|medicamento|ansiedad|depresion|suicidio|autolesion|legal|demanda|denuncia|violencia|abuso|crisis)\b/.test(
      norm
    )
  ) {
    return (
      `Sobre tu consulta ("${clean.slice(0, 120)}"), conviene abordarla con cuidado e información verificada. ` +
      'Si se trata de una situación médica, emocional o legal urgente, acude a un profesional calificado o a los servicios de atención y emergencia de tu localidad. ' +
      'Si buscas información general o pasos prácticos para orientarte mejor, dime qué aspecto concreto te interesa revisar.'
    );
  }

  const topicSnippet = clean.replace(/[¿?¡!]+/g, '').trim().slice(0, 110);
  return (
    `Respecto a "${topicSnippet}", no pude recuperar en este instante una respuesta completa del servicio externo, ` +
    'pero puedo ayudarte a abordarlo paso a paso. Si buscas una definición, comparación, ejemplo práctico o recomendación concreta sobre este tema, indícame el enfoque que prefieres y lo desarrollamos de inmediato.'
  );
}

export async function runTitanGeneralChat(
  request: TitanGeneralChatRequest
): Promise<TitanGeneralChatResponse> {
  const message = typeof request.message === 'string' ? request.message.trim() : '';
  if (!message) {
    throw new Error('El mensaje no puede estar vacío.');
  }

  const startedAt = Date.now();
  const skipDeliberation = isTrivialGreetingOrMath(message);
  const exposeSources = shouldExposeChatSources(message, {
    includeSources: request.includeSources,
    deepResearch: request.deepResearch,
  });

  // Flujo consolidado previo (búsqueda con caché -> multi-agente -> juicio crítico -> juzgado -> aprendizaje moderado)
  let deliberation: TitanDeliberationConsultResult | undefined;
  if (!skipDeliberation && typeof request.consultRunner === 'function') {
    try {
      deliberation = await request.consultRunner(message, {
        sessionId: request.sessionId,
      });
    } catch {
      deliberation = undefined;
    }
  }

  const deliberationSources: TitanGeneralChatSource[] =
    deliberation?.search.sources.map((s) => ({ title: s.title, uri: s.uri })) ?? [];
  const serverNowIso = deliberation?.serverTimestamp ?? new Date().toISOString();
  const humanServerDate = new Date(serverNowIso).toLocaleDateString('es-ES', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });

  if (!hasExternalModelConfigured()) {
    const rawFallbackReply =
      deliberation && !deliberation.search.offlineFallback && deliberation.finalAnswer
        ? deliberation.finalAnswer
        : buildGeneralChatFallbackReply(message, 'NO_API_KEY');
    const fallbackReply = exposeSources
      ? rawFallbackReply
      : stripUnsolicitedSourceBlocks(rawFallbackReply);
    return {
      ok: true,
      reply: fallbackReply,
      model: 'titan-respaldo-natural',
      sources: exposeSources ? deliberationSources : [],
      latencyMs: Math.max(0, Date.now() - startedAt),
      fallbackUsed: true,
      ...(deliberation
        ? {
            deliberation: {
              consultId: deliberation.consultId,
              serverTimestamp: serverNowIso,
              sourceOrigin: deliberation.search.sourceOrigin,
              ...(deliberation.search.providersUsed
                ? { providersUsed: deliberation.search.providersUsed }
                : {}),
              confidenceScore: deliberation.verdict.confidenceScore,
              confidenceBand: deliberation.verdict.confidenceBand,
              rigorScore: deliberation.criticalJudgment.overallRigorScore,
              cacheHit: deliberation.search.cacheHit,
              faultsCount: deliberation.faultsAndImprovements.length,
              learningApplied: deliberation.learningUpdate.applied,
            },
          }
        : {}),
    };
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const history = sanitizeChatHistory(request.history);
  const liveSnippetsBlock =
    deliberation && !deliberation.search.offlineFallback
      ? deliberation.search.sources
          .map((s) => `- ${s.title}${s.snippet ? `: ${s.snippet}` : ''}`)
          .slice(0, 4)
          .join('\n')
      : '';

  const deliberationNote =
    deliberation && !deliberation.search.offlineFallback
      ? [
          '\n[Contexto interno verificado en vivo para redactar tu respuesta natural — NO cites estas etiquetas:]',
          `Origen de búsqueda: ${deliberation.search.sourceOrigin} (${deliberation.search.provider})${deliberation.search.providersUsed?.length ? ` · Fuentes directas: ${deliberation.search.providersUsed.join(', ')}` : ''} · Fecha servidor: ${serverNowIso}`,
          `Evidencia resumida: ${deliberation.search.summary}`,
          liveSnippetsBlock ? `Snippets descargados en vivo:\n${liveSnippetsBlock}` : '',
          deliberation.verdict.accepted.length > 0
            ? `Hechos aceptados y vigentes: ${deliberation.verdict.accepted.map((i) => i.statement).join(' | ')}`
            : '',
          deliberation.verdict.qualified.length > 0
            ? `Matices requeridos: ${deliberation.verdict.qualified.map((i) => i.statement).join(' | ')}`
            : '',
          deliberation.verdict.rejected.length > 0
            ? `Datos descartados por obsolescencia o falta de verificación (NO los uses como vigentes): ${deliberation.verdict.rejected.map((i) => i.statement).join(' | ')}`
            : '',
          deliberation.criticalJudgment.unresolvedGaps.length > 0
            ? `Cautelas: ${deliberation.criticalJudgment.unresolvedGaps.join(' | ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

  const contents = [
    ...history.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: message }],
    },
  ];

  const userNameNote =
    typeof request.userName === 'string' && request.userName.trim()
      ? `\nEl usuario se llama ${request.userName.trim().slice(0, 40)}.`
      : '';

  const temporalClockNote = [
    `\nFecha y hora actual real del servidor: ${serverNowIso} (${humanServerDate} UTC).`,
    'Toma esta fecha como el presente autoritativo. Descarta cualquier dato de tu entrenamiento previo que haya quedado desactualizado respecto a esta fecha y prioriza la evidencia descargada en vivo.',
  ].join('\n');

  const sourceVisibilityNote = exposeSources
    ? ''
    : '\nNo agregues listas de enlaces, URLs ni pies de fuentes o referencias en tu respuesta, ya que el usuario no las solicitó.';

  const systemInstruction = `${TITAN_GENERAL_SYSTEM_INSTRUCTION}${temporalClockNote}${userNameNote}${sourceVisibilityNote}${deliberationNote}`;
  const model = 'gemini-4-hydrogen';

  let reply = '';
  let sources: TitanGeneralChatSource[] = [...deliberationSources];
  let lastFinishReason: string | undefined;

  // Intento 1: con grounding web si aún no hay fuentes cacheadas vigentes, o directo si ya las trajo el flujo consolidado
  try {
    const response1 = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        ...(deliberationSources.length === 0 ? { tools: [{ googleSearch: {} }] } : {}),
      },
    });
    reply = extractResponseText(response1);
    sources = mergeSources(sources, extractGroundingSources(response1));
    lastFinishReason = extractFinishReason(response1);
  } catch {
    reply = '';
  }

  // Intento 2: sin herramientas externas cuando el intento 1 falló o vino vacío
  if (!reply) {
    try {
      const response2 = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      reply = extractResponseText(response2);
      lastFinishReason = extractFinishReason(response2);
    } catch {
      reply = '';
    }
  }

  // Intento 3: turno directo limpio con instrucción objetiva si sigue vacío/bloqueado
  if (!reply) {
    try {
      const response3 = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: message }] }],
        config: {
          systemInstruction: `${TITAN_DIRECT_FALLBACK_INSTRUCTION}${userNameNote}`,
        },
      });
      reply = extractResponseText(response3);
      lastFinishReason = extractFinishReason(response3);
    } catch {
      reply = '';
    }
  }

  // Respaldo garantizado: nunca devolver error de respuesta vacía
  let fallbackUsed = false;
  if (!reply) {
    reply =
      deliberation && !deliberation.search.offlineFallback && deliberation.finalAnswer
        ? deliberation.finalAnswer
        : buildGeneralChatFallbackReply(message, lastFinishReason);
    if (!deliberation || deliberation.search.offlineFallback) {
      sources = [];
    }
    fallbackUsed = true;
  }

  const finalReply = exposeSources ? reply : stripUnsolicitedSourceBlocks(reply);

  return {
    ok: true,
    reply: finalReply,
    model: fallbackUsed ? 'titan-respaldo-natural' : model,
    sources: exposeSources ? sources : [],
    latencyMs: Math.max(0, Date.now() - startedAt),
    ...(fallbackUsed ? { fallbackUsed: true } : {}),
    ...(deliberation
      ? {
          deliberation: {
            consultId: deliberation.consultId,
            serverTimestamp: serverNowIso,
            sourceOrigin: deliberation.search.sourceOrigin,
            ...(deliberation.search.providersUsed
              ? { providersUsed: deliberation.search.providersUsed }
              : {}),
            confidenceScore: deliberation.verdict.confidenceScore,
            confidenceBand: deliberation.verdict.confidenceBand,
            rigorScore: deliberation.criticalJudgment.overallRigorScore,
            cacheHit: deliberation.search.cacheHit,
            faultsCount: deliberation.faultsAndImprovements.length,
            learningApplied: deliberation.learningUpdate.applied,
          },
        }
      : {}),
  };
}
