import type {
  NormalizedDialogueContext,
  SceneStateInput,
  ToolExecutionMetrics,
  ToolExecutionRecord,
} from './dialogueTypes.ts';
import { findRelevantWorldFacts, WORLD_FACTS, WORLD_PILLARS } from './worldKnowledge.ts';

/**
 * REGISTRO Y EJECUTOR SEGURO DE HERRAMIENTAS — PISO 7
 *
 * Características:
 * 1. Validación estricta de argumentos (sin exponer archivos ni rutas del servidor).
 * 2. Timeout acotado por herramienta (`timeoutMs`, por defecto 350 ms).
 * 3. Aislamiento total de fallos: si una herramienta falla o expira, devuelve `{ ok: false }`
 *    sin tumbar ni bloquear el motor de charla ni el bucle del juego.
 */

export interface ToolRuntimeContext {
  message: string;
  characterId: string;
  botName: string;
  sessionKey?: string;
  rawSceneState?: SceneStateInput;
  sceneSummary?: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  explicitNote?: string;
}

export interface SafeToolResult {
  summary: string;
  data?: Record<string, unknown>;
}

export interface SafeToolDefinition<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  name: string;
  description: string;
  timeoutMs?: number;
  validateArgs: (rawArgs: unknown) => TArgs;
  execute: (args: TArgs, runtime: ToolRuntimeContext) => Promise<SafeToolResult> | SafeToolResult;
}

export interface ToolRegistry {
  register: <TArgs extends Record<string, unknown>>(tool: SafeToolDefinition<TArgs>) => void;
  listTools: () => Array<{ name: string; description: string }>;
  hasTool: (name: string) => boolean;
  runTool: (
    name: string,
    rawArgs: unknown,
    runtime: ToolRuntimeContext
  ) => Promise<ToolExecutionRecord>;
}

const DEFAULT_TOOL_TIMEOUT_MS = 350;
const MAX_NOTE_LENGTH = 140;
const MAX_NOTES_PER_SESSION = 5;

function cleanShortText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function runWithToolTimeout<T>(promise: Promise<T>, timeoutMs: number, toolName: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout ejecutando herramienta "${toolName}" (${timeoutMs} ms)`));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

/**
 * Crea un registro modular de herramientas seguras.
 * Incluye un almacén interno acotado para `record_session_note` (solo en memoria).
 */
export function createToolRegistry(options: { includeDefaultTools?: boolean } = {}): ToolRegistry {
  const tools = new Map<string, SafeToolDefinition<Record<string, unknown>>>();
  const sessionNotesStore = new Map<string, string[]>();

  function register<TArgs extends Record<string, unknown>>(tool: SafeToolDefinition<TArgs>): void {
    const cleanName = tool.name.trim();
    if (!cleanName) {
      throw new Error('El nombre de la herramienta no puede estar vacío.');
    }
    tools.set(cleanName, tool as unknown as SafeToolDefinition<Record<string, unknown>>);
  }

  function listTools(): Array<{ name: string; description: string }> {
    return Array.from(tools.values()).map((tool) => ({
      name: tool.name,
      description: tool.description,
    }));
  }

  function hasTool(name: string): boolean {
    return tools.has(name.trim());
  }

  async function runTool(
    name: string,
    rawArgs: unknown,
    runtime: ToolRuntimeContext
  ): Promise<ToolExecutionRecord> {
    const startedAt = Date.now();
    const cleanName = name.trim();
    const tool = tools.get(cleanName);

    if (!tool) {
      return {
        toolName: cleanName || 'unknown',
        ok: false,
        summary: 'Herramienta no registrada.',
        error: `La herramienta "${cleanName}" no existe en el registro.`,
        latencyMs: Date.now() - startedAt,
      };
    }

    const boundedTimeout = Math.max(50, Math.min(2000, tool.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS));

    try {
      const validatedArgs = tool.validateArgs(rawArgs);
      const result = await runWithToolTimeout(
        Promise.resolve(tool.execute(validatedArgs, runtime)),
        boundedTimeout,
        cleanName
      );

      return {
        toolName: cleanName,
        ok: true,
        summary: cleanShortText(result.summary, 240),
        data: result.data,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        toolName: cleanName,
        ok: false,
        summary: 'No pude consultar ese dato en este momento.',
        error: error instanceof Error ? error.message : 'Fallo desconocido en herramienta',
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  if (options.includeDefaultTools !== false) {
    // 1. inspect_scene_status: lee y resume el estado actual de escena/clima/peligro del contexto
    register({
      name: 'inspect_scene_status',
      description:
        'Lee y resume el estado actual de la escena, isla, clima y nivel de peligro del contexto.',
      timeoutMs: 200,
      validateArgs: (raw) => {
        const input = (raw && typeof raw === 'object' ? raw : {}) as { focus?: unknown };
        return {
          focus: cleanShortText(input.focus, 40) || 'general',
        };
      },
      execute: (_args, runtime) => {
        const scene = runtime.rawSceneState;
        if (!scene && !runtime.sceneSummary) {
          return {
            summary: 'Mar despejado sin alertas activas registradas en esta escena.',
            data: { dangerLevel: runtime.dangerLevel ?? 'bajo', hasScene: false },
          };
        }

        if (typeof scene === 'object' && scene !== null) {
          const island = cleanShortText(scene.island, 60) || 'aguas abiertas';
          const weather = cleanShortText(scene.weather, 60) || 'tiempo variable';
          const danger = scene.dangerLevel ?? runtime.dangerLevel ?? 'medio';
          const situation = cleanShortText(scene.situation, 100);
          const advice =
            danger === 'alto'
              ? 'alerta alta: conviene maniobra defensiva y guardia en cubierta'
              : danger === 'medio'
                ? 'precaución moderada: vigilar corrientes y horizonte'
                : 'aguas estables para avanzar';

          const parts = [
            `Zona: ${island}`,
            `clima: ${weather}`,
            `peligro: ${danger}`,
            situation ? `situación: ${situation}` : '',
            advice,
          ].filter(Boolean);

          return {
            summary: parts.join(', '),
            data: { island, weather, dangerLevel: danger, situation: situation || undefined },
          };
        }

        return {
          summary: `${runtime.sceneSummary ?? 'Escena activa'} (peligro ${runtime.dangerLevel ?? 'medio'}).`,
          data: {
            sceneSummary: runtime.sceneSummary,
            dangerLevel: runtime.dangerLevel ?? 'medio',
          },
        };
      },
    });

    // 2. lookup_world_lore: consulta hechos internos del mundo filtrados por tema o palabra clave
    register({
      name: 'lookup_world_lore',
      description:
        'Consulta hechos internos del mundo marítimo filtrados por tema o palabra clave sin exponer archivos.',
      timeoutMs: 200,
      validateArgs: (raw) => {
        const input = (raw && typeof raw === 'object' ? raw : {}) as { query?: unknown };
        const query = cleanShortText(input.query, 120);
        if (!query) {
          throw new Error('La consulta para lookup_world_lore debe contener texto.');
        }
        return { query };
      },
      execute: (args, runtime) => {
        const dummyProfile = {
          id: runtime.characterId,
          name: runtime.botName,
          title: '',
          isCrewMember: false,
          aliases: [],
          defaultTone: 'amigable',
          speechStyle: '',
          quirks: '',
          catchphrases: [],
          reactionAngles: {
            saludo: '',
            lore: '',
            rumbo: '',
            combate: '',
            comercio: '',
            mision: '',
            ayuda: '',
            despedida: '',
            general: '',
          },
          roleSummary: '',
          worldLink: '',
          knowledgeTopics: ['mares-rutas', 'siglo-vacio-poneglifos', 'marina-gobierno'],
          sampleReplies: [],
          samplePrompts: [],
        };

        const matches = findRelevantWorldFacts(args.query, dummyProfile, 1);
        const topFact = matches[0] ?? WORLD_FACTS[0];

        return {
          summary: `${topFact.topic}: ${topFact.firstPersonFact}`,
          data: {
            topics: [topFact.id],
            worldPillar: WORLD_PILLARS.protagonistArc,
          },
        };
      },
    });

    // 3. record_session_note: guarda una nota táctica breve dentro de la memoria segura de sesión
    register({
      name: 'record_session_note',
      description:
        'Guarda una nota táctica o pista breve en la memoria interna de la sesión actual.',
      timeoutMs: 200,
      validateArgs: (raw) => {
        const input = (raw && typeof raw === 'object' ? raw : {}) as {
          note?: unknown;
          sessionKey?: unknown;
        };
        const note = cleanShortText(input.note, MAX_NOTE_LENGTH);
        if (!note || note.length < 3) {
          throw new Error('La nota táctica debe tener al menos 3 caracteres.');
        }
        return {
          note,
          sessionKey: cleanShortText(input.sessionKey, 80) || 'default-session',
        };
      },
      execute: (args) => {
        const existing = sessionNotesStore.get(args.sessionKey) ?? [];
        const updated = existing.includes(args.note)
          ? existing
          : [...existing, args.note].slice(-MAX_NOTES_PER_SESSION);
        sessionNotesStore.set(args.sessionKey, updated);

        return {
          summary: `Pista anotada para esta travesía: "${args.note}".`,
          data: {
            sessionKey: args.sessionKey,
            notesCount: updated.length,
            recentNotes: updated,
          },
        };
      },
    });
  }

  return {
    register,
    listTools,
    hasTool,
    runTool,
  };
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Decide de forma acotada (máximo 2 herramientas por turno) qué herramientas seguras
 * conviene invocar según el mensaje, el rol, el estado de escena y los permisos del cliente.
 */
export async function runAutoSelectedTools(
  registry: ToolRegistry,
  context: NormalizedDialogueContext
): Promise<{
  records: ToolExecutionRecord[];
  metrics: ToolExecutionMetrics;
}> {
  if (context.toolsConfig?.enabled === false) {
    return {
      records: [],
      metrics: { invokedCount: 0, succeededCount: 0, failedCount: 0, totalToolLatencyMs: 0 },
    };
  }

  const allowedSet =
    Array.isArray(context.toolsConfig?.allowedTools) &&
    context.toolsConfig.allowedTools.length > 0
      ? new Set(context.toolsConfig.allowedTools.map((t) => t.trim()))
      : null;

  const canUse = (toolName: string) =>
    registry.hasTool(toolName) && (!allowedSet || allowedSet.has(toolName));

  const normalizedMsg = normalizeText(context.message);
  const plan: Array<{ name: string; args: Record<string, unknown> }> = [];

  // 1. Nota táctica explícita o petición de anotar pista
  const explicitNote = cleanShortText(context.toolsConfig?.note, MAX_NOTE_LENGTH);
  const wantsNote =
    Boolean(explicitNote) ||
    /\b(anota|apunta|guarda|pista|nota|recuerda esto)\b/.test(normalizedMsg);

  if (wantsNote && canUse('record_session_note')) {
    plan.push({
      name: 'record_session_note',
      args: {
        note: explicitNote || cleanShortText(context.message, MAX_NOTE_LENGTH),
        sessionKey: context.sessionKey || `bot:${context.characterId}`,
      },
    });
  }

  // 2. Inspección de escena si hay sceneState o se pregunta por peligro/clima/isla/situación
  const asksScene =
    Boolean(context.sceneSummary || context.dangerLevel) ||
    /\b(clima|tormenta|peligro|isla|puerto|escena|situacion|estado|patrulla|viento|ola)\b/.test(
      normalizedMsg
    );

  if (asksScene && canUse('inspect_scene_status')) {
    plan.push({
      name: 'inspect_scene_status',
      args: { focus: context.characterId },
    });
  }

  // 3. Consulta de lore si pregunta sobre el mundo o es historiadora/navegante/guía
  const asksLore =
    /\b(siglo vacio|poneglifo|marina|gobierno|emperador|reyes del mar|naufrago|naufragio|vega|ruta|historia|isla)\b/.test(
      normalizedMsg
    ) ||
    context.characterId === 'robina' ||
    context.characterId === 'aldeano';

  if (asksLore && canUse('lookup_world_lore')) {
    plan.push({
      name: 'lookup_world_lore',
      args: { query: context.message },
    });
  }

  // 4. Si el cliente autorizó herramientas personalizadas adicionales en allowedTools, ejecútalas de forma acotada
  if (allowedSet) {
    for (const customToolName of allowedSet) {
      if (
        customToolName !== 'inspect_scene_status' &&
        customToolName !== 'lookup_world_lore' &&
        customToolName !== 'record_session_note' &&
        registry.hasTool(customToolName) &&
        !plan.some((p) => p.name === customToolName)
      ) {
        plan.push({
          name: customToolName,
          args: { query: context.message, characterId: context.characterId },
        });
      }
    }
  }

  const boundedPlan = plan.slice(0, 2);
  if (boundedPlan.length === 0) {
    return {
      records: [],
      metrics: { invokedCount: 0, succeededCount: 0, failedCount: 0, totalToolLatencyMs: 0 },
    };
  }

  const runtime: ToolRuntimeContext = {
    message: context.message,
    characterId: context.characterId,
    botName: context.botName,
    sessionKey: context.sessionKey,
    rawSceneState: context.rawSceneState,
    sceneSummary: context.sceneSummary,
    dangerLevel: context.dangerLevel,
    explicitNote: explicitNote || undefined,
  };

  const records = await Promise.all(
    boundedPlan.map((step) => registry.runTool(step.name, step.args, runtime))
  );

  const succeededCount = records.filter((r) => r.ok).length;
  const failedCount = records.length - succeededCount;
  const totalToolLatencyMs = records.reduce((acc, r) => acc + r.latencyMs, 0);

  return {
    records,
    metrics: {
      invokedCount: records.length,
      succeededCount,
      failedCount,
      totalToolLatencyMs,
    },
  };
}
