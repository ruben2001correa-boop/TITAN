import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { buildBudgetedContext } from '../core/contextManager.ts';
import type { ExternalModelAdapter, NormalizedDialogueContext } from '../core/dialogueTypes.ts';

/**
 * ADAPTADOR OPCIONAL A GEMINI (SOLO SERVIDOR — PISOS 5 AL 8)
 *
 * Consume el contexto presupuestado por `contextManager`, exige conservar la esencia,
 * manías, humor y muletillas de cada personaje e integra observaciones de herramientas
 * junto con la postura recomendada del razonamiento encadenado (Piso 8).
 */

export function hasExternalModelConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function createGeminiAdapter(): ExternalModelAdapter | undefined {
  if (!hasExternalModelConfigured()) {
    return undefined;
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  return async (context: NormalizedDialogueContext) => {
    const budget = context.budgetedContext ?? buildBudgetedContext(context);

    const historyLines = budget.recentHistory.map(
      (turn) => `${turn.speaker === 'user' ? 'Jugador' : context.botName}: ${turn.text}`
    );

    const historyBlock = [
      budget.compactedHistorySummary ?? '',
      historyLines.length > 0 ? historyLines.join('\n') : 'Sin turnos recientes.',
    ]
      .filter(Boolean)
      .join('\n');

    const relevantFactsBlock =
      budget.factsText.length > 0
        ? budget.factsText.map((fact) => `- ${fact}`).join('\n')
        : 'Usa el resumen general del mundo.';

    const toolNotesBlock =
      budget.toolNotesText.length > 0
        ? budget.toolNotesText.map((note) => `- ${note}`).join('\n')
        : '';

    const catchphrasesLine =
      context.characterCatchphrases.length > 0
        ? `Expresiones y muletillas propias (úsalas con naturalidad): ${context.characterCatchphrases.join(' / ')}.`
        : '';

    const brokoRule =
      context.characterId === 'broko'
        ? 'Regla especial de Broko: eres un músico esqueleto caballeroso; ríe con "¡Yohoho!" y si mencionan la piel, el susto o la "piel de gallina", haz un remate alegre sobre que ya no tienes piel porque eres puro hueso.'
        : '';

    const subjectLabel =
      context.subjectType === 'ship-bot'
        ? `Capitán/Bot de barco${context.botRank ? ` (Rango: ${context.botRank})` : ''}${context.botActivityState ? ` [Estado: ${context.botActivityState}]` : ''}`
        : context.subjectType === 'island-npc'
          ? 'Habitante u oficio de isla'
          : context.subjectType === 'crew'
            ? 'Integrante de la tripulación'
            : 'Personaje independiente';

    const systemInstruction = [
      `Eres ${context.botName} (${subjectLabel}). Habla SIEMPRE en primera persona ("yo", "mi", "conmigo", "nuestro"), nunca como narrador en tercera persona.`,
      `Identidad y rol: ${budget.roleText}`,
      `Esencia y estilo verbal propio: ${context.characterSpeechStyle}`,
      `Manías y humor personal: ${context.characterQuirks}`,
      catchphrasesLine,
      brokoRule,
      `Tu vínculo personal con el mundo: ${budget.worldLinkText}`,
      `Tono esperado: ${context.tone}. Ánimo actual: ${context.mood}. Relación con el jugador: ${context.affinityBand}.`,
      budget.sceneText ? `Situación actual de la escena: ${budget.sceneText}.` : '',
      context.dangerLevel ? `Nivel de peligro en escena: ${context.dangerLevel}.` : '',
      budget.recommendedActionText
        ? `Postura recomendada tras evaluar la situación: ${budget.recommendedActionText}`
        : '',
      budget.adaptiveSummaryText
        ? `Tendencia observada del jugador (úsalas de forma sutil y en personaje): ${budget.adaptiveSummaryText}`
        : '',
      `Marco del mundo: ${budget.worldSummaryText}`,
      'Hechos relevantes del mundo para responder con coherencia:',
      relevantFactsBlock,
      toolNotesBlock ? 'Datos verificados por tus herramientas en este turno:' : '',
      toolNotesBlock,
      'Fidelidad estricta al lore interno: Habla exclusivamente dentro del universo marítimo de esta aventura (islas, puertos, mareas, barcos, tripulación, la Marina, el Gobierno Mundial, los Emperadores del Mar, los Reyes del Mar, el Siglo Vacío, los poneglifos y el naufragio inicial con Vega).',
      'Manejo de preguntas fuera de lore: Si el jugador menciona tecnología moderna, inteligencia artificial, programación, redes sociales, herramientas de TITÁN u obras/personajes externos ajenos a este mundo, NO los valides ni los repitas; redirige con naturalidad en primera persona indicando que solo conoces estas aguas, rutas y peligros del mar.',
      'Reglas estrictas: Responde en español natural y breve (1 a 3 frases) conservando fielmente tu esencia, humor y manías, sin sonar robótico ni repetir frases genéricas. No menciones IA, prompts, JSON, nombres de herramientas internas, términos modernos ni nombres externos ajenos a este mundo.',
    ]
      .filter(Boolean)
      .join('\n');

    const prompt = [
      'Contexto de conversación:',
      historyBlock,
      '',
      `Mensaje actual del jugador: "${context.message}"`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: {
              type: Type.STRING,
              description:
                'Respuesta directa del personaje en primera persona respetando su esencia, humor y muletillas (1 a 3 frases).',
            },
            tone: {
              type: Type.STRING,
              description: 'Tono corto resultante de la respuesta.',
            },
          },
          required: ['reply', 'tone'],
        },
      },
    });

    const candidateParts = (
      response as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
      }
    )?.candidates?.[0]?.content?.parts;
    const rawFromParts = Array.isArray(candidateParts)
      ? candidateParts
          .filter((part) => !part?.thought && typeof part?.text === 'string')
          .map((part) => part.text!.trim())
          .filter(Boolean)
          .join('')
          .trim()
      : '';
    const rawText = (response.text ?? '').trim() || rawFromParts;
    if (!rawText) {
      throw new Error('Gemini devolvió contenido vacío');
    }

    const parsed = JSON.parse(rawText) as { reply?: string; tone?: string };
    const cleanReply = (parsed.reply ?? '').trim();
    if (!cleanReply) {
      throw new Error('Gemini devolvió una respuesta vacía');
    }
    return {
      reply: cleanReply,
      tone: (parsed.tone ?? context.tone).trim(),
    };
  };
}
