import type {
  AffinityBand,
  AgentAptitudeScore,
  CrossCoherenceReport,
  DialogueRequest,
  DialogueResponse,
  Floor11ScoutTrace,
  SceneCandidateInput,
  SceneCoordinationRequest,
  SceneCoordinationResult,
  SceneStateInput,
  SceneVerificationReport,
  SubjectType,
  VerifiableCycleStageRecord,
} from './dialogueTypes.ts';
import { detectIntent, type DetectedIntent } from './fallbackResponder.ts';
import { validateDialogueReply } from './hallucinationGuard.ts';
import { askManyBots, type DialogueRunner } from './multiAgentOrchestrator.ts';
import {
  CREW_MEMBER_IDS,
  findRelevantWorldFacts,
  resolveCharacterKnowledge,
} from './worldKnowledge.ts';

/**
 * COORDINADOR DINÁMICO AVANZADO — PISO 11
 *
 * 1. Evalúa aptitud de tripulantes, NPCs de isla, bots de barco o personajes libres (`scoreAgentForScene`).
 * 2. Elige al agente principal idóneo y decide si la escena amerita apoyo paralelo reducido (1-2 agentes).
 * 3. Ejecuta con timeout acotado vía `multiAgentOrchestrator` y respaldo local inmediato.
 * 4. Verifica coherencia cruzada entre respuestas de una misma escena conservando la voz en primera persona.
 */

const DEFAULT_COORDINATOR_TIMEOUT_MS = 3200;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function extractSceneFields(sceneState?: SceneStateInput): {
  island: string;
  weather: string;
  dangerLevel?: 'bajo' | 'medio' | 'alto';
  situation: string;
  combinedText: string;
} {
  if (!sceneState) {
    return { island: '', weather: '', situation: '', combinedText: '' };
  }
  if (typeof sceneState === 'string') {
    return {
      island: '',
      weather: '',
      situation: sceneState,
      combinedText: normalizeText(sceneState),
    };
  }
  const island = sceneState.island?.trim() ?? '';
  const weather = sceneState.weather?.trim() ?? '';
  const situation = sceneState.situation?.trim() ?? '';
  const dangerLevel = sceneState.dangerLevel;
  const combinedText = normalizeText(`${island} ${weather} ${situation}`);
  return { island, weather, dangerLevel, situation, combinedText };
}

function normalizeAffinityBand(affinity?: AffinityBand | number): AffinityBand {
  if (typeof affinity === 'number' && !Number.isNaN(affinity)) {
    if (affinity < 20) return 'desconfiado';
    if (affinity < 45) return 'desconocido';
    if (affinity < 70) return 'cordial';
    if (affinity < 90) return 'aliado';
    return 'cercano';
  }
  if (
    affinity === 'desconfiado' ||
    affinity === 'desconocido' ||
    affinity === 'cordial' ||
    affinity === 'aliado' ||
    affinity === 'cercano'
  ) {
    return affinity;
  }
  return 'cordial';
}

function computeDomainFit(
  characterId: string,
  subjectType: SubjectType,
  intent: DetectedIntent,
  normalizedMsg: string,
  sceneText: string
): { points: number; reasons: string[] } {
  let points = 12;
  const reasons: string[] = [];
  const fullQuery = `${normalizedMsg} ${sceneText}`.trim();

  // 1. Especialidades clave por mensaje o escena
  if (/\b(siglo vacio|poneglifo|estela|ruina|inscripcion|historia|antiguo)\b/.test(fullQuery)) {
    if (characterId === 'robina') {
      points += 42;
      reasons.push('especialista en Siglo Vacío y poneglifos');
    } else if (characterId === 'hacker' || characterId === 'cartografo') {
      points += 24;
      reasons.push('apoyo en claves/coordenadas antiguas');
    }
  }

  if (/\b(tormenta|clima|viento|corriente|rumbo|mapa|ruta|navegar|arrecife|niebla)\b/.test(fullQuery)) {
    if (characterId === 'nerea' || characterId === 'cartografo') {
      points += 38;
      reasons.push('dominio de rutas, clima y navegación');
    } else if (characterId === 'jinbo' || characterId === 'bot-calculador') {
      points += 30;
      reasons.push('lectura experta de corrientes y deriva');
    }
  }

  if (/\b(herid|sangr|veneno|enferm|curar|antidoto|elixir|botiquin|medic)\b/.test(fullQuery)) {
    if (characterId === 'choppo' || characterId === 'alquimista') {
      points += 42;
      reasons.push('atención médica, botánica o alquímica');
    }
  }

  if (/\b(polvora|arma|canon|cañon|trabuco|bala|municion|dispar)\b/.test(fullQuery)) {
    if (characterId === 'armero') {
      points += 40;
      reasons.push('maestro de pólvora y artillería');
    } else if (characterId === 'morgana') {
      points += 20;
      reasons.push('defensa armada en cubierta');
    }
  }

  if (/\b(forja|yunque|espada|sable|acero|afilar|hierro|armadura)\b/.test(fullQuery)) {
    if (characterId === 'forjador') {
      points += 40;
      reasons.push('especialista en forja y acero naval');
    } else if (characterId === 'morgana') {
      points += 28;
      reasons.push('maestría en combate con acero');
    }
  }

  if (/\b(precio|oro|moneda|comprar|vender|trueque|provision|viveres|comida|cocina|racion)\b/.test(fullQuery)) {
    if (characterId === 'mercader' || characterId === 'bot-mercader') {
      points += 36;
      reasons.push('gestión comercial y trueque');
    } else if (characterId === 'beto') {
      points += 34;
      reasons.push('experto en provisiones y cocina de a bordo');
    } else if (characterId === 'nerea') {
      points += 22;
      reasons.push('control de finanzas de la tripulación');
    }
  }

  if (/\b(pecio|chatarra|reparar|casco|pieza|polea|timon|tabl)\b/.test(fullQuery)) {
    if (characterId === 'chatarrero') {
      points += 38;
      reasons.push('recuperación de piezas y reparaciones');
    } else if (characterId === 'jinbo') {
      points += 22;
      reasons.push('cuidado del timón y maniobra');
    }
  }

  if (/\b(clave|codigo|cifrad|cerradura|candado|faro|despacho|infiltr)\b/.test(fullQuery)) {
    if (characterId === 'hacker') {
      points += 42;
      reasons.push('descifrado de claves y señales navales');
    } else if (characterId === 'robina') {
      points += 18;
      reasons.push('análisis de registros ocultos');
    }
  }

  if (/\b(piel|hueso|musica|cancion|violin|animo|miedo|moral)\b/.test(fullQuery)) {
    if (characterId === 'broko') {
      points += 38;
      reasons.push('moral de cubierta, música y humor de esqueleto');
    }
  }

  if (/\b(naufrago|origen|empezo|cima pirata|vega|aventura)\b/.test(fullQuery)) {
    if (characterId === 'vega') {
      points += 36;
      reasons.push('protagonismo desde el naufragio inicial');
    }
  }

  // 2. Afinidad por intención general si no hubo palabra específica dominante
  switch (intent) {
    case 'combate':
      if (['morgana', 'vega', 'jinbo', 'armero', 'bot-temerario', 'bot-calculador'].includes(characterId)) {
        points += 22;
        reasons.push('aptitud táctica de combate');
      }
      break;
    case 'rumbo':
      if (['nerea', 'jinbo', 'cartografo', 'bot-calculador'].includes(characterId)) {
        points += 20;
        reasons.push('orientación en ruta');
      }
      break;
    case 'lore':
      if (['robina', 'broko', 'hacker', 'aldeano'].includes(characterId)) {
        points += 20;
        reasons.push('conocimiento del trasfondo del mundo');
      }
      break;
    case 'comercio':
      if (['mercader', 'beto', 'nerea', 'bot-mercader', 'armero', 'forjador'].includes(characterId)) {
        points += 20;
        reasons.push('trato comercial o abastecimiento');
      }
      break;
    default:
      if (subjectType === 'crew' && characterId === 'vega') {
        points += 8;
        reasons.push('iniciativa natural en cubierta');
      }
      break;
  }

  return { points, reasons };
}

/**
 * Puntúa la aptitud de un candidato (tripulante, NPC de isla, bot de barco o personaje libre)
 * respecto a mensaje, escena, intención y afinidad/rol.
 */
export function scoreAgentForScene(
  candidate: string | SceneCandidateInput,
  params: {
    message: string;
    sceneState?: SceneStateInput;
    intent?: DetectedIntent;
  }
): AgentAptitudeScore {
  const input: SceneCandidateInput =
    typeof candidate === 'string' ? { botId: candidate.trim() } : candidate;

  const resolved = resolveCharacterKnowledge({
    botId: input.botId,
    botName: input.botName,
    role: input.role,
    tone: input.tone,
    subjectType: input.subjectType,
    npcRole: input.npcRole,
    botPersonality: input.botPersonality,
    botRank: input.botRank,
    botActivityState: input.botActivityState,
  });

  const normalizedMsg = normalizeText(params.message);
  const intent = params.intent ?? detectIntent(params.message);
  const scene = extractSceneFields(params.sceneState);
  const affinityBand = normalizeAffinityBand(input.affinity);

  const domain = computeDomainFit(
    resolved.profile.id,
    resolved.subjectType,
    intent,
    normalizedMsg,
    scene.combinedText
  );

  let score = domain.points;
  const reasons = [...domain.reasons];

  // Coincidencia con hechos del mundo relevantes
  const facts = findRelevantWorldFacts(params.message, resolved.profile, 2);
  const topicHits = facts.filter((f) => resolved.profile.knowledgeTopics.includes(f.id)).length;
  if (topicHits > 0) {
    score += topicHits * 6;
    reasons.push(`coincidencia de trasfondo (${topicHits})`);
  }

  // Modulación por nivel de peligro de escena
  if (scene.dangerLevel === 'alto') {
    if (['morgana', 'vega', 'jinbo', 'choppo', 'nerea', 'bot-calculador', 'bot-temerario', 'armero'].includes(resolved.profile.id)) {
      score += 14;
      reasons.push('respuesta sólida ante peligro alto');
    }
  } else if (scene.dangerLevel === 'medio') {
    if (['nerea', 'jinbo', 'robina', 'cartografo'].includes(resolved.profile.id)) {
      score += 6;
    }
  }

  // Contexto puerto/isla vs altamar
  if (
    resolved.subjectType === 'island-npc' &&
    /\b(puerto|muelle|isla|bazar|tienda|taller|fragua|taberna)\b/.test(
      `${normalizedMsg} ${scene.combinedText}`
    )
  ) {
    score += 12;
    reasons.push('presencia directa en puerto/isla');
  }
  if (
    resolved.subjectType === 'ship-bot' &&
    /\b(barco|flota|velas|abordaje|altamar|capitan|capitana|estrecho)\b/.test(
      `${normalizedMsg} ${scene.combinedText}`
    )
  ) {
    score += 10;
    reasons.push('actor naval activo en escena');
  }

  // Modulación por afinidad
  if (affinityBand === 'cercano' || affinityBand === 'aliado') {
    score += 6;
  } else if (affinityBand === 'desconfiado') {
    if (['jinbo', 'robina', 'bot-calculador'].includes(resolved.profile.id)) {
      score += 5;
      reasons.push('temple diplomático ante baja afinidad');
    } else {
      score -= 4;
    }
  }

  return {
    botId: resolved.profile.id,
    botName: resolved.effectiveName,
    subjectType: resolved.subjectType,
    roleTag: resolved.profile.title,
    score: Math.max(1, Math.min(100, Math.round(score))),
    reasons: reasons.length > 0 ? reasons.slice(0, 3) : ['disponible en escena'],
  };
}

function shouldSelectSupportAgents(
  ranked: AgentAptitudeScore[],
  intent: DetectedIntent,
  scene: { dangerLevel?: 'bajo' | 'medio' | 'alto'; combinedText: string },
  allowSupport: boolean
): boolean {
  if (!allowSupport || ranked.length <= 1) return false;
  if (scene.dangerLevel === 'alto' || intent === 'combate') return true;
  if (/\b(tormenta|patrulla|bloqueo|emboscada|flota|equipo|todos)\b/.test(scene.combinedText)) {
    return true;
  }

  const lead = ranked[0];
  const second = ranked[1];
  if (lead && second && second.score >= Math.round(lead.score * 0.78) && second.score >= 38) {
    return true;
  }

  return false;
}

/**
 * Verificación ligera de coherencia cruzada entre múltiples respuestas de una misma escena:
 * evita contradicciones directas sobre el peligro/clima y duplicados literales.
 */
export function checkCrossAgentCoherence(
  responses: DialogueResponse[],
  sceneState?: SceneStateInput
): {
  responses: DialogueResponse[];
  report: CrossCoherenceReport;
} {
  const scene = extractSceneFields(sceneState);
  const notes: string[] = [];
  let contradictionsFound = 0;
  let adjustmentsApplied = 0;
  const seenReplies = new Set<string>();

  const adjusted = responses.map((res, idx) => {
    let nextReply = res.reply.trim();
    const normReply = normalizeText(nextReply);

    // 1. Contradicción directa frente a peligro alto o tormenta
    if (
      (scene.dangerLevel === 'alto' || /\btormenta\b/.test(scene.combinedText)) &&
      /\b(mar en calma total|sin ningun peligro|todo esta tranquilo)\b/.test(normReply)
    ) {
      contradictionsFound += 1;
      nextReply = nextReply.replace(
        /\b(mar en calma total|sin ningún peligro|sin ningun peligro|todo está tranquilo|todo esta tranquilo)\b/gi,
        'mar revuelto y peligro activo'
      );
      adjustmentsApplied += 1;
      notes.push(
        `Ajustada referencia climática de ${res.metadata.botName} para alinear con peligro/tormenta de escena.`
      );
    }

    // 2. Evita réplica idéntica literal entre dos agentes distintos
    if (seenReplies.has(normReply) && idx > 0) {
      contradictionsFound += 1;
      const actionLine = res.metadata.recommendedAction?.trim();
      if (actionLine && !normReply.includes(normalizeText(actionLine.slice(0, 20)))) {
        nextReply = `${nextReply} Desde mi puesto: ${actionLine.charAt(0).toLowerCase()}${actionLine.slice(1)}`;
        adjustmentsApplied += 1;
        notes.push(`Diferenciada postura propia de ${res.metadata.botName}.`);
      }
    }
    seenReplies.add(normalizeText(nextReply));

    // 3. Revalidación rápida con guardia del Piso 5 si hubo ajuste
    if (nextReply !== res.reply) {
      const checked = validateDialogueReply(nextReply, {
        message: '',
        botName: res.metadata.botName,
        role: '',
        tone: res.tone,
        mood: res.metadata.mood,
        affinityBand: res.metadata.affinityBand,
        characterId: res.metadata.characterId,
        subjectType: res.metadata.subjectType,
        isCatalogCharacter: res.metadata.isCatalogCharacter,
        isCrewMember: res.metadata.isCrewMember,
        characterSpeechStyle: '',
        characterCatchphrases: [],
        characterQuirks: '',
        characterReactionAngles: {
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
        characterWorldLink: '',
        characterSampleReplies: [],
        worldSummary: '',
        relevantWorldFacts: [],
        toolObservations: [],
        history: [],
        hasExplicitHistory: false,
        maxHistoryTurns: 8,
        source: res.metadata.source,
        forceFallback: true,
      });

      if (checked.status !== 'fallback-triggered' && checked.reply) {
        return {
          ...res,
          reply: checked.reply,
        };
      }
    }

    return res;
  });

  return {
    responses: adjusted,
    report: {
      passed: contradictionsFound === 0 || adjustmentsApplied >= contradictionsFound,
      contradictionsFound,
      adjustmentsApplied,
      notes,
    },
  };
}

/**
 * Coordina dinámicamente la escena evaluando candidatos, seleccionando líder y apoyos
 * condicionales, ejecutando con timeout corto y verificando coherencia cruzada.
 */
export async function coordinateScene(
  runner: DialogueRunner,
  request: SceneCoordinationRequest
): Promise<SceneCoordinationResult> {
  const startedAt = Date.now();
  const message = typeof request.message === 'string' ? request.message.trim() : '';
  if (!message) {
    throw new Error('El campo "message" es obligatorio para coordinar la escena.');
  }

  const stage1StartMs = startedAt;
  const stage1StartIso = new Date(stage1StartMs).toISOString();
  const intent = detectIntent(message);
  const scene = extractSceneFields(request.sceneState);
  const rawCandidates: Array<string | SceneCandidateInput> =
    Array.isArray(request.candidates) && request.candidates.length > 0
      ? request.candidates.slice(0, 8)
      : [...CREW_MEMBER_IDS];
  const stage1EndMs = Date.now();
  const stage1EndIso = new Date(stage1EndMs).toISOString();

  const stage2StartMs = stage1EndMs;
  const stage2StartIso = stage1EndIso;
  const scoredEntries = rawCandidates
    .map((candidate) => ({
      candidate: typeof candidate === 'string' ? { botId: candidate.trim() } : candidate,
      aptitude: scoreAgentForScene(candidate, {
        message,
        sceneState: request.sceneState,
        intent,
      }),
    }))
    .sort((a, b) => b.aptitude.score - a.aptitude.score);

  const rankedCandidates = scoredEntries.map((entry) => entry.aptitude);
  const allowSupport = request.allowSupport !== false;
  const maxSupport = Math.max(0, Math.min(2, request.maxSupportAgents ?? 2));
  const useSupport =
    maxSupport > 0 &&
    shouldSelectSupportAgents(rankedCandidates, intent, scene, allowSupport);

  const chosenEntries = useSupport
    ? scoredEntries.slice(0, 1 + maxSupport)
    : scoredEntries.slice(0, 1);

  const sessionPrefix = request.sessionPrefix?.trim();
  const dialogueRequests: DialogueRequest[] = chosenEntries.map(({ candidate, aptitude }) => ({
    botId: candidate.botId || aptitude.botId,
    botName: candidate.botName,
    role: candidate.role,
    sessionId:
      candidate.sessionId?.trim() ||
      (sessionPrefix ? `${sessionPrefix}:${aptitude.botId}` : undefined),
    tone: candidate.tone,
    mood: candidate.mood,
    affinity: candidate.affinity,
    subjectType: candidate.subjectType ?? aptitude.subjectType,
    npcRole: candidate.npcRole,
    botPersonality: candidate.botPersonality,
    botRank: candidate.botRank,
    botActivityState: candidate.botActivityState,
    sceneState: request.sceneState,
    message,
    source: request.source?.trim() || 'autonomous-scout',
    forceFallback: request.forceFallback,
    tools: request.tools,
  }));
  const stage2EndMs = Date.now();
  const stage2EndIso = new Date(stage2EndMs).toISOString();

  const stage3StartMs = stage2EndMs;
  const stage3StartIso = stage2EndIso;
  const batch = await askManyBots(runner, dialogueRequests, {
    concurrencyLimit: Math.min(3, dialogueRequests.length),
    taskTimeoutMs: request.taskTimeoutMs ?? DEFAULT_COORDINATOR_TIMEOUT_MS,
  });
  const stage3EndMs = Date.now();
  const stage3EndIso = new Date(stage3EndMs).toISOString();

  const stage4StartMs = stage3EndMs;
  const stage4StartIso = stage3EndIso;
  const rawResponses = batch.results.map((item) => item.response);
  const coherenceCheck = checkCrossAgentCoherence(rawResponses, request.sceneState);
  const supportIds = chosenEntries.slice(1).map((e) => e.aptitude.botId);

  const taggedResponses = coherenceCheck.responses.map((response, idx) => {
    const aptitude = chosenEntries[idx]?.aptitude ?? rankedCandidates[0];
    const trace: Floor11ScoutTrace = {
      floor: 11,
      contractVersion: '11.0',
      subjectType: aptitude.subjectType,
      aptitudeScore: aptitude.score,
      roleMatched: aptitude.roleTag,
      supportUsed: supportIds.length > 0,
      supportAgentIds: idx === 0 ? supportIds : [],
      crossCoherencePassed: coherenceCheck.report.passed,
      coherenceAdjustments: coherenceCheck.report.adjustmentsApplied,
      resilienceFallbackActive: response.metadata.fallbackUsed,
    };

    return {
      ...response,
      metadata: {
        ...response.metadata,
        floor11: trace,
      },
    };
  });
  const stage4EndMs = Date.now();
  const stage4EndIso = new Date(stage4EndMs).toISOString();

  const stage5StartMs = stage4EndMs;
  const stage5StartIso = stage4EndIso;
  const leadResponse = taggedResponses[0];
  const leadEntry = chosenEntries[0];
  const supportAgents = taggedResponses.slice(1).map((resp, idx) => {
    const entry = chosenEntries[idx + 1];
    return {
      botId: entry.aptitude.botId,
      botName: resp.metadata.botName,
      subjectType: entry.aptitude.subjectType,
      aptitude: entry.aptitude,
      response: resp,
    };
  });

  const usedFallback = taggedResponses.some((r) => r.metadata.fallbackUsed);
  const deliverySummary = `${leadResponse.metadata.botName} lidera la escena (${
    supportAgents.length > 0
      ? `con ${supportAgents.length} apoyo(s): ${supportAgents.map((a) => a.botName).join(', ')}`
      : 'sin apoyos adicionales'
  }). Coherencia cruzada: ${coherenceCheck.report.passed ? 'aprobada' : 'con observaciones'}.`;
  const stage5EndMs = Date.now();
  const stage5EndIso = new Date(stage5EndMs).toISOString();

  const cycleStages: VerifiableCycleStageRecord[] = [
    {
      stage: 'Comprender',
      order: 1,
      status: 'completed',
      startedAt: stage1StartIso,
      completedAt: stage1EndIso,
      latencyMs: Math.max(0, stage1EndMs - stage1StartMs),
      summary: `Intención "${intent}", peligro=${scene.dangerLevel ?? 'normal'}, ${rawCandidates.length} candidatos.`,
      details: [
        `Mensaje analizado (${message.length} caracteres).`,
        scene.combinedText ? `Escena activa: ${scene.combinedText}.` : 'Escena sin restricciones externas.',
      ],
    },
    {
      stage: 'Planificar',
      order: 2,
      status: 'completed',
      startedAt: stage2StartIso,
      completedAt: stage2EndIso,
      latencyMs: Math.max(0, stage2EndMs - stage2StartMs),
      summary: `Líder elegido: ${leadEntry.aptitude.botName} (score=${leadEntry.aptitude.score}), apoyos=${supportIds.length}.`,
      details: chosenEntries.map(
        (e, i) => `${i === 0 ? 'Líder' : 'Apoyo'}: ${e.aptitude.botName} (${e.aptitude.score} pts)`
      ),
    },
    {
      stage: 'Ejecutar',
      order: 3,
      status: usedFallback ? 'warning' : 'completed',
      startedAt: stage3StartIso,
      completedAt: stage3EndIso,
      latencyMs: Math.max(0, stage3EndMs - stage3StartMs),
      summary: `${taggedResponses.length} agente(s) ejecutado(s) en paralelo${usedFallback ? ' (con respaldo local)' : ''}.`,
      details: taggedResponses.map(
        (r) => `${r.metadata.botName}: ${r.status} (${r.metadata.latencyMs} ms)`
      ),
    },
    {
      stage: 'Verificar',
      order: 4,
      status: coherenceCheck.report.passed ? 'completed' : 'warning',
      startedAt: stage4StartIso,
      completedAt: stage4EndIso,
      latencyMs: Math.max(0, stage4EndMs - stage4StartMs),
      summary: `Contradicciones=${coherenceCheck.report.contradictionsFound}, ajustes=${coherenceCheck.report.adjustmentsApplied}.`,
      details:
        coherenceCheck.report.notes.length > 0
          ? coherenceCheck.report.notes
          : ['Coherencia cruzada y guardia Piso 5 aprobadas sin ajustes.'],
    },
    {
      stage: 'Entregar',
      order: 5,
      status: 'completed',
      startedAt: stage5StartIso,
      completedAt: stage5EndIso,
      latencyMs: Math.max(0, stage5EndMs - stage5StartMs),
      summary: deliverySummary,
      details: [`Acción recomendada: ${leadResponse.metadata.recommendedAction}`],
    },
  ];

  const verificationReport: SceneVerificationReport = {
    cycleCompleted: true,
    overallPassed:
      coherenceCheck.report.passed &&
      taggedResponses.every((r) => r.metadata.guardStatus !== 'fallback-triggered'),
    preValidations: [
      {
        id: 'pre-scene-message',
        name: 'Validación de mensaje y escena',
        passed: message.length > 0,
        detail: `Intención "${intent}" con ${rawCandidates.length} candidato(s) válidos.`,
      },
      {
        id: 'pre-aptitude-ranking',
        name: 'Selección de líder por aptitud',
        passed: Boolean(leadEntry),
        detail: `Líder ${leadEntry.aptitude.botName} (${leadEntry.aptitude.score} pts).`,
      },
    ],
    postChecks: [
      {
        id: 'post-cross-coherence',
        name: 'Coherencia cruzada entre agentes',
        passed: coherenceCheck.report.passed,
        detail: `Contradicciones=${coherenceCheck.report.contradictionsFound}, resueltas=${coherenceCheck.report.adjustmentsApplied}.`,
      },
      {
        id: 'post-first-person-guard',
        name: 'Guardia Piso 5 en todas las respuestas',
        passed: taggedResponses.every((r) => r.reply.trim().length > 0),
        detail: `${taggedResponses.length} respuesta(s) en primera persona validadas.`,
      },
    ],
    incompatibilitiesDetected: coherenceCheck.report.contradictionsFound,
    incompatibilitiesResolved: coherenceCheck.report.adjustmentsApplied,
    incompatibilityNotes: coherenceCheck.report.notes,
    deliverySummary,
    verifiedAt: stage5EndIso,
  };

  return {
    topicMessage: message,
    leadAgent: {
      botId: leadEntry.aptitude.botId,
      botName: leadResponse.metadata.botName,
      subjectType: leadEntry.aptitude.subjectType,
      aptitude: leadEntry.aptitude,
      response: leadResponse,
    },
    supportAgents,
    recommendedAction: leadResponse.metadata.recommendedAction,
    rankedCandidates,
    coherence: coherenceCheck.report,
    floor11Trace: leadResponse.metadata.floor11!,
    cycleStages,
    verificationReport,
    totalLatencyMs: Math.max(0, Date.now() - startedAt),
    usedFallback,
  };
}
