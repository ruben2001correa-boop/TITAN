import type {
  BudgetedContext,
  DialogueTurn,
  NormalizedDialogueContext,
} from './dialogueTypes.ts';

/**
 * GESTOR DE PRESUPUESTO DE CONTEXTO — PISOS 5 AL 9
 *
 * Mantiene el contexto enviado al modelo/motor dentro de un presupuesto estricto
 * de caracteres y tokens estimados:
 * - Conserva íntegros los últimos 4 turnos de la conversación.
 * - Compacta los turnos más antiguos en una sola línea breve de resumen.
 * - Incluye observaciones acotadas de herramientas (Piso 7), postura (Piso 8) y señal adaptativa (Piso 9).
 */

export interface ContextBudgetOptions {
  /** Máximo de caracteres permitidos en el bloque de contexto (por defecto: 1800). */
  maxContextChars?: number;
  /** Número de turnos recientes que se conservan sin compactar (por defecto: 4). */
  keepRecentTurns?: number;
}

const DEFAULT_MAX_CONTEXT_CHARS = 1800;
const DEFAULT_KEEP_RECENT_TURNS = 4;

function truncateCleanly(text: string, maxChars: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 3) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 3).trim()}...`;
}

function compactOlderTurns(turns: DialogueTurn[], botName: string): string | undefined {
  if (turns.length === 0) return undefined;

  const snippets = turns.map((turn) => {
    const label = turn.speaker === 'user' ? 'Jugador' : botName;
    return `${label}: "${truncateCleanly(turn.text, 48)}"`;
  });

  const joined = `Resumen previo (${turns.length} turnos): ${snippets.join(' | ')}`;
  return truncateCleanly(joined, 260);
}

/**
 * Construye el contexto presupuestado listo para usar tanto por el adaptador externo
 * como por el motor local, calculando `contextChars`, `estimatedTokens` y `compactedTurnsCount`.
 */
export function buildBudgetedContext(
  context: NormalizedDialogueContext,
  options: ContextBudgetOptions = {}
): BudgetedContext {
  const maxContextChars = Math.max(600, options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS);
  const keepRecentTurns = Math.max(2, options.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS);

  const history = context.history;
  const splitIndex = Math.max(0, history.length - keepRecentTurns);
  const olderTurns = history.slice(0, splitIndex);
  const recentHistory = history.slice(splitIndex).map((turn) => ({
    speaker: turn.speaker,
    text: truncateCleanly(turn.text, 220),
  }));

  let roleText = truncateCleanly(context.role, 260);
  let worldLinkText = truncateCleanly(context.characterWorldLink, 220);
  let worldSummaryText = truncateCleanly(context.worldSummary, 340);
  let factsText = context.relevantWorldFacts
    .slice(0, 2)
    .map((fact) => `${fact.topic}: ${truncateCleanly(fact.summary, 200)}`);
  let toolNotesText = context.toolObservations
    .filter((obs) => obs.ok && obs.summary.trim().length > 0)
    .slice(0, 2)
    .map((obs) => `${obs.toolName}: ${truncateCleanly(obs.summary, 180)}`);
  let recommendedActionText = context.reasoningChain?.recommendedAction
    ? truncateCleanly(context.reasoningChain.recommendedAction, 150)
    : undefined;
  let adaptiveSummaryText =
    context.adaptiveProfile && context.adaptiveProfile.interactionCount > 0
      ? truncateCleanly(context.adaptiveProfile.summaryNote, 120)
      : undefined;
  const sceneText = context.sceneSummary ? truncateCleanly(context.sceneSummary, 160) : undefined;
  let compactedHistorySummary = compactOlderTurns(olderTurns, context.botName);

  const measureChars = () => {
    const recentChars = recentHistory.reduce((acc, t) => acc + t.text.length + 10, 0);
    const factsChars = factsText.reduce((acc, f) => acc + f.length, 0);
    const toolsChars = toolNotesText.reduce((acc, n) => acc + n.length, 0);
    return (
      context.message.length +
      roleText.length +
      worldLinkText.length +
      worldSummaryText.length +
      factsChars +
      toolsChars +
      (recommendedActionText?.length ?? 0) +
      (adaptiveSummaryText?.length ?? 0) +
      (sceneText?.length ?? 0) +
      (compactedHistorySummary?.length ?? 0) +
      recentChars
    );
  };

  // Ajuste progresivo si el contexto supera el presupuesto máximo.
  if (measureChars() > maxContextChars) {
    worldSummaryText = truncateCleanly(worldSummaryText, 180);
  }
  if (measureChars() > maxContextChars && compactedHistorySummary) {
    compactedHistorySummary = truncateCleanly(compactedHistorySummary, 140);
  }
  if (measureChars() > maxContextChars && factsText.length > 1) {
    factsText = factsText.slice(0, 1);
  }
  if (measureChars() > maxContextChars && toolNotesText.length > 1) {
    toolNotesText = toolNotesText.slice(0, 1);
  }
  if (measureChars() > maxContextChars) {
    roleText = truncateCleanly(roleText, 160);
    worldLinkText = truncateCleanly(worldLinkText, 140);
    if (recommendedActionText) {
      recommendedActionText = truncateCleanly(recommendedActionText, 100);
    }
    if (adaptiveSummaryText) {
      adaptiveSummaryText = truncateCleanly(adaptiveSummaryText, 85);
    }
  }

  const contextChars = measureChars();
  const estimatedTokens = Math.ceil(contextChars / 4);

  return {
    roleText,
    worldLinkText,
    worldSummaryText,
    factsText,
    toolNotesText,
    recommendedActionText,
    adaptiveSummaryText,
    sceneText,
    compactedHistorySummary,
    recentHistory,
    metrics: {
      estimatedTokens,
      contextChars,
      compactedTurnsCount: olderTurns.length,
      recentTurnsKept: recentHistory.length,
    },
  };
}
