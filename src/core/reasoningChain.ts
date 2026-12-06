import type {
  NormalizedDialogueContext,
  ReasoningChainResult,
  ReasoningStepRecord,
} from './dialogueTypes.ts';
import { detectIntent, type DetectedIntent } from './fallbackResponder.ts';

/**
 * RAZONAMIENTO ENCADENADO / DECISIÓN MULTI-PASO — PISO 8
 *
 * Encadena 3 pasos cortos y acotados antes de responder:
 *   1. analisis  -> Lee contexto, intención, ánimo, afinidad y peligro/escena.
 *   2. evidencia -> Contrasta herramientas seguras (Piso 7) y hechos del mundo.
 *   3. postura   -> Define una acción o postura concreta del personaje en primera persona.
 *
 * Opera con timeout corto (150 ms por defecto) y caída determinista instantánea
 * para nunca bloquear el bucle del juego ni saturar equipos sin GPU dedicada.
 */

export interface ReasoningChainOptions {
  timeoutMs?: number;
}

const DEFAULT_REASONING_TIMEOUT_MS = 150;

function pickCharacterStance(
  characterId: string,
  intent: DetectedIntent,
  dangerLevel: 'bajo' | 'medio' | 'alto' | undefined,
  hasNoteSaved: boolean
): string {
  if (hasNoteSaved) {
    switch (characterId) {
      case 'robina':
        return 'Registrar esta pista en mis apuntes de campo y cotejarla con las estelas.';
      case 'nerea':
        return 'Anotar el dato sobre la carta náutica y ajustar la ruta evitando riesgos.';
      case 'broko':
        return 'Guardar esta pista en memoria (en mi cráneo hueco) y mantener la moral arriba.';
      default:
        return 'Conservar esta pista táctica presente para el siguiente movimiento.';
    }
  }

  if (dangerLevel === 'alto' || intent === 'combate') {
    switch (characterId) {
      case 'vega':
        return 'Avanzar al frente con la tripulación y abrir brecha sin retroceder.';
      case 'beto':
        return 'Defender cubierta con patadas rápidas y proteger provisiones.';
      case 'nerea':
        return 'Aprovechar el viento lateral para sacar la nave del cerco enemigo.';
      case 'morgana':
        return 'Sostener la primera línea en proa con el acero desenvainado.';
      case 'choppo':
        return 'Preparar vendajes y antídotos en retaguardia para asistir heridos.';
      case 'robina':
        return 'Mantener la calma analítica y proteger información o reliquias clave.';
      case 'broko':
        return 'Acompañar la defensa con humor de esqueleto, estoque listo y música de ánimo.';
      case 'jinbo':
        return 'Estabilizar el timón leyendo el reflujo para mantener la nave entera.';
      case 'aldeano':
        return 'Evitar patrullas en el muelle y señalar rutas discretas por la costa.';
      case 'armero':
      case 'forjador':
        return 'Asegurar pólvora seca, calibres y acero templado antes del choque.';
      case 'alquimista':
        return 'Preparar antídotos rápidos y mezclas tácticas para emergencias.';
      case 'bot-temerario':
        return 'Acelerar de frente buscando el choque directo y ventaja de abordaje.';
      case 'bot-calculador':
        return 'Evaluar viento lateral y distancia de cañón antes de comprometer mi casco.';
      case 'bot-territorial':
        return 'Cerrar mi línea de boyas y defender el sector sin ceder paso.';
      case 'bot-mercader':
        return 'Proteger la carga de la bodega y evitar enfrentamientos costosos.';
      case 'bot-ambicioso':
        return 'Imponer respeto frente a rivales para ganar reputación en el mar.';
      default:
        return 'Sostener mi puesto en cubierta y coordinar defensa con la tripulación.';
    }
  }

  if (intent === 'comercio') {
    switch (characterId) {
      case 'mercader':
      case 'bot-mercader':
        return 'Negociar trueque equilibrado protegiendo víveres y margen comercial.';
      case 'armero':
      case 'forjador':
      case 'chatarrero':
        return 'Revisar equipamiento, piezas y acero antes de cerrar trato.';
      case 'alquimista':
        return 'Ofrecer antídotos o ingredientes raros según necesidad de travesía.';
      default:
        break;
    }
  }

  if (intent === 'rumbo' || intent === 'mision') {
    switch (characterId) {
      case 'nerea':
      case 'cartografo':
        return 'Trazar ruta óptima en el mapa cuidando clima, corrientes y escollos.';
      case 'jinbo':
        return 'Ajustar el timón al pulso de la corriente antes de virar.';
      case 'hacker':
        return 'Descifrar claves de señales y turnos de patrulla para abrir paso seguro.';
      case 'morgana':
        return 'Dejar la orientación en tierra a Nerea y vigilar el frente.';
      case 'bot-calculador':
        return 'Calcular deriva, riesgos de flota y salida de escape antes de avanzar.';
      default:
        return 'Alinear mi rol a bordo para avanzar hacia el siguiente destino con seguridad.';
    }
  }

  if (intent === 'lore') {
    switch (characterId) {
      case 'robina':
      case 'hacker':
        return 'Conectar los indicios del Siglo Vacío y claves ocultas con nuestra ruta actual.';
      case 'broko':
        return 'Recordar viejas crónicas marineras entre canciones y humor de huesos.';
      default:
        return 'Compartir lo que he vivido en estos mares desde mi propia experiencia.';
    }
  }

  return 'Responder en primera persona desde mi oficio y actitud propia.';
}

const FOCUS_STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'hacia', 'desde', 'hasta', 'con', 'sin', 'una', 'unos', 'unas',
  'que', 'cual', 'quien', 'donde', 'cuando', 'porque', 'pero', 'esta', 'este', 'esto', 'esos',
  'esas', 'aqui', 'alla', 'todo', 'toda', 'todos', 'todas', 'hola', 'buenos', 'dias', 'tardes',
  'noches', 'dime', 'puedes', 'necesito', 'quiero', 'vamos', 'tiene', 'tienes', 'hacer', 'algo',
]);

function extractPromptFocusTerms(message: string): string[] {
  const clean = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s-]/g, ' ')
    .trim();
  if (!clean) return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const token of clean.split(/\s+/)) {
    if (token.length < 4 || FOCUS_STOPWORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    terms.push(token);
    if (terms.length >= 4) break;
  }
  return terms;
}

/**
 * Construye de forma síncrona y determinista los 3 pasos de razonamiento para respaldo inmediato.
 */
export function buildInstantReasoningFallback(
  context: NormalizedDialogueContext,
  startedAt = Date.now(),
  fallbackUsed = false
): ReasoningChainResult {
  const intent = detectIntent(context.message);
  const dangerText = context.dangerLevel ? `peligro ${context.dangerLevel}` : 'peligro bajo/normal';
  const sceneText = context.sceneSummary ? `en "${context.sceneSummary}"` : 'sin alerta de escena';
  const focusTerms = extractPromptFocusTerms(context.message);
  const focusClause = focusTerms.length > 0 ? `, foco [${focusTerms.join(', ')}]` : '';

  const step1: ReasoningStepRecord = {
    step: 1,
    stage: 'analisis',
    summary: `Intención "${intent}", ánimo ${context.mood}, relación ${context.affinityBand}, ${dangerText} (${sceneText})${focusClause}.`,
  };

  const okTools = context.toolObservations.filter((obs) => obs.ok);
  const hasNoteSaved = okTools.some((t) => t.toolName === 'record_session_note');
  const worldTopics = context.relevantWorldFacts.map((f) => f.topic);

  const evidenceParts: string[] = [];
  if (okTools.length > 0) {
    evidenceParts.push(`herramientas (${okTools.map((t) => t.toolName).join(', ')})`);
  }
  if (worldTopics.length > 0) {
    evidenceParts.push(`hechos del mundo (${worldTopics.join(', ')})`);
  }
  if (context.history.length > 0) {
    evidenceParts.push(`memoria reciente (${context.history.length} turnos)`);
  }

  const step2: ReasoningStepRecord = {
    step: 2,
    stage: 'evidencia',
    summary:
      evidenceParts.length > 0
        ? `Contrastado con ${evidenceParts.join(' + ')}.`
        : 'Sin herramientas externas necesarias; me apoyo en el perfil propio del personaje.',
  };

  const recommendedAction = pickCharacterStance(
    context.characterId,
    intent,
    context.dangerLevel,
    hasNoteSaved
  );

  const step3: ReasoningStepRecord = {
    step: 3,
    stage: 'postura',
    summary: recommendedAction,
  };

  return {
    steps: [step1, step2, step3],
    recommendedAction,
    latencyMs: Math.max(0, Date.now() - startedAt),
    fallbackUsed,
  };
}

/**
 * Ejecuta el razonamiento encadenado con timeout corto y respaldo instantáneo.
 */
export async function runReasoningChain(
  context: NormalizedDialogueContext,
  options: ReasoningChainOptions = {}
): Promise<ReasoningChainResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(25, Math.min(500, options.timeoutMs ?? DEFAULT_REASONING_TIMEOUT_MS));

  try {
    const computePromise = Promise.resolve().then(() =>
      buildInstantReasoningFallback(context, startedAt, false)
    );

    const result = await new Promise<ReasoningChainResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout razonamiento (${timeoutMs} ms)`));
      }, timeoutMs);

      computePromise
        .then((val) => {
          clearTimeout(timer);
          resolve(val);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });

    return result;
  } catch {
    return buildInstantReasoningFallback(context, startedAt, true);
  }
}
