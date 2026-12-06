import type {
  TitanArea,
  TitanAtmosphere,
  TitanCycleStageRecord,
  TitanDecisionInput,
  TitanDepartmentPlanOptions,
  TitanDepartmentPlanResult,
  TitanDepartmentStepResult,
  TitanDepartmentTaskSpec,
  TitanDetailedVerificationReport,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanIncompatibilityIssue,
  TitanRecordDecisionOutcome,
  TitanRemediationActionRecord,
  TitanVerificationCheckItem,
} from './titanTypes.ts';

/**
 * PLANIFICADOR POR DEPARTAMENTOS Y DETECTOR DE INCOMPATIBILIDADES DE TITÁN
 * (src/titan/titanDepartmentPlanner.ts)
 *
 * 1. Divide objetivos complejos en tareas por departamento (`mundo-juego`, `arte-visual`,
 *    `audio-musica`, `estudio-canvas`, `general`) con orden de dependencias por oleadas.
 * 2. Ejecuta cada oleada con concurrencia acotada (1 a 3 tareas) y respaldo local inmediato.
 * 3. Detecta incompatibilidades previas y posteriores (conflictos de tono/ambientación,
 *    tareas duplicadas o contradictorias, dependencias faltantes y fugas internas),
 *    aplicando resolución automática opcional o advertencia explícita.
 */

export interface TitanDepartmentExecutor {
  runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>>;
  recordDecision?: (
    sessionId: string | undefined,
    input: TitanDecisionInput
  ) => TitanRecordDecisionOutcome | undefined;
}

const INTERNAL_LEAK_RE =
  /\b(?:src\/[a-zA-Z0-9_./-]+|examples\/[a-zA-Z0-9_./-]+|server\.ts|titanCore|titanWorkspace|titanDepartmentPlanner|titanMediaAdapters|titanServerMediaAdapters|titanBoardBridge|hybrid-board-module|GEMINI_API_KEY|process\.env|\.env)\b/gi;

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function inferAtmosphereFromText(text: string): TitanAtmosphere {
  const norm = normalizePlain(text);
  if (/\b(tormenta|rayo|peligro|combate|batalla|duelo|emboscada|alerta|patrulla|erupcion|volcan)\b/.test(norm)) {
    return 'tormenta';
  }
  if (/\b(epico|aventura|gloria|conquista|cima|grandioso|zarpar|heroico)\b/.test(norm)) {
    return 'epico';
  }
  if (/\b(calma|suave|tranquil|descanso|puerto sereno|relajad|brisa suave|fogata|sereno|lofi)\b/.test(norm)) {
    return 'calma';
  }
  if (/\b(misterio|siglo vacio|poneglifo|niebla|secreto|cifra|enigma|suspenso|oscuro)\b/.test(norm)) {
    return 'misterio';
  }
  return 'neutral';
}

function inferClauseAtmosphere(
  fullGoal: string,
  clauseMatcher: RegExp,
  fallbackAtm: TitanAtmosphere
): TitanAtmosphere {
  const clauses = fullGoal
    .split(/[,;.]|\b(?:y|con|pero|mientras|ademas|más|mas)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const normClause = normalizePlain(clause);
    if (clauseMatcher.test(normClause)) {
      const detected = inferAtmosphereFromText(clause);
      if (detected !== 'neutral') {
        return detected;
      }
    }
  }
  return fallbackAtm;
}

function areAtmospheresConflicting(a: TitanAtmosphere, b: TitanAtmosphere): boolean {
  if (a === 'neutral' || b === 'neutral' || a === b) return false;
  const highEnergy = new Set<TitanAtmosphere>(['tormenta', 'epico']);
  if (highEnergy.has(a) && b === 'calma') return true;
  if (highEnergy.has(b) && a === 'calma') return true;
  return false;
}

function extractTaskText(task: TitanDepartmentTaskSpec): string {
  const input = task.input as unknown as Record<string, unknown>;
  const parts = [
    task.title,
    typeof input.prompt === 'string' ? input.prompt : '',
    typeof input.style === 'string' ? input.style : '',
    typeof input.mood === 'string' ? input.mood : '',
  ];
  const dialogue = input.dialogue as { message?: unknown } | undefined;
  if (dialogue && typeof dialogue.message === 'string') {
    parts.push(dialogue.message);
  }
  return parts.filter(Boolean).join(' ');
}

function alignTaskAtmosphere(
  task: TitanDepartmentTaskSpec,
  target: TitanAtmosphere
): TitanDepartmentTaskSpec {
  const nextInput = { ...(task.input as unknown as Record<string, unknown>) };
  const suffix =
    target === 'tormenta'
      ? 'Atmósfera intensa de tormenta y alta tensión.'
      : target === 'epico'
        ? 'Atmósfera épica de gran escala.'
        : target === 'calma'
          ? 'Atmósfera serena y equilibrada.'
          : 'Atmósfera enigmática y reservada.';

  // Preservar íntegramente el prompt original sin recortar palabras clave de escena (ej. piratas, tormenta, sables).
  if (typeof nextInput.prompt === 'string') {
    const trimmedPrompt = nextInput.prompt.trim();
    if (trimmedPrompt && !trimmedPrompt.includes(suffix)) {
      nextInput.prompt = trimmedPrompt;
    }
  }

  if (task.functionId === 'crear_musica') {
    if (target === 'tormenta' || target === 'epico') {
      nextInput.mood = target === 'tormenta' ? 'tenso y heroico' : 'épico y dinámico';
      nextInput.bpm = typeof nextInput.bpm === 'number' && nextInput.bpm >= 115 ? nextInput.bpm : 132;
    } else if (target === 'calma') {
      nextInput.mood = 'sereno y cálido';
      nextInput.bpm = 82;
    } else if (target === 'misterio') {
      nextInput.mood = 'intrigante y envolvente';
      nextInput.bpm = 96;
    }
  }

  if (task.functionId === 'crear_imagenes') {
    const prevStyle = typeof nextInput.style === 'string' ? nextInput.style.trim() : '';
    const prevNotes = typeof nextInput.referenceNotes === 'string' ? nextInput.referenceNotes.trim() : '';
    nextInput.referenceNotes = prevNotes ? `${prevNotes}. ${suffix}` : suffix;
    if (target === 'tormenta' && !prevStyle) {
      nextInput.style = 'Ilustración en tormenta con contraste dramático';
    } else if (target === 'calma' && !prevStyle) {
      nextInput.style = 'Ilustración luminosa y serena de atmósfera tranquila';
    }
  }

  return {
    ...task,
    atmosphereHint: target,
    input: nextInput as TitanFunctionInputMap[typeof task.functionId],
  };
}

export function decomposeGoalIntoDepartmentTasks(
  goal: string,
  options: TitanDepartmentPlanOptions = {}
): TitanDepartmentTaskSpec[] {
  if (Array.isArray(options.customTasks) && options.customTasks.length > 0) {
    const areaDefaults: Record<TitanFunctionId, TitanArea> = {
      one_pice: 'mundo-juego',
      crear_imagenes: 'arte-visual',
      crear_musica: 'audio-musica',
      canvas: 'estudio-canvas',
    };
    return options.customTasks
      .slice(0, 8)
      .filter((task) => task && (task.functionId in areaDefaults))
      .map((task, idx) => ({
        ...task,
        id: typeof task.id === 'string' && task.id.trim() ? task.id.trim() : `custom-task-${idx + 1}`,
        department: task.department ?? areaDefaults[task.functionId],
        title: typeof task.title === 'string' && task.title.trim() ? task.title.trim() : `Tarea ${idx + 1}`,
        dependsOn: Array.isArray(task.dependsOn) ? [...task.dependsOn] : [],
        input: { ...(task.input ?? { prompt: goal }) },
      }));
  }

  const cleanGoal = goal.trim().slice(0, 800);
  const norm = normalizePlain(cleanGoal);
  const targetAtmosphere = options.atmosphere ?? inferAtmosphereFromText(cleanGoal);
  const common = {
    sessionId: options.sessionId,
    forceFallback: options.forceFallback,
    allowRemoteOffload: options.allowRemoteOffload,
    timeoutMs: options.timeoutMs,
    source: 'titan-department-planner',
  };

  const worldMatcher = /\b(one pice|vega|robina|nerea|morgana|jinbo|choppo|beto|broko|tripulacion|poneglifo|siglo vacio|marina|reyes del mar|emperadores|npc)\b/;
  const imageMatcher = /\b(imagen|imagenes|ilustracion|visual|escena|portada|cartel|dibujo|boceto|paisaje|retrato|arte|pintura|poster|foto|cuadro|render|nave espacial|submarino|piscina|marte|faro|volcan|ciudad|duelo|tiburon|tiburones|avion|aviones|cardumen|ballena)\b/;
  const musicMatcher = /\b(musica|cancion|pista|banda sonora|audio|melodia|ritmo|bpm|sonido|synth|synthwave|piano|violin|guitarra|soundtrack|partitura|jazz|lofi|lo-fi|ambient|bossa|rock|vals|flauta)\b/;
  const canvasMatcher = /\b(canvas|diapositiva|presentacion|documento|borrador|plan|guion|codigo|modulo|resumen|informe|arquitectura)\b/;

  const wantsWorld = worldMatcher.test(norm);
  const wantsImage = imageMatcher.test(norm);
  const wantsMusic = musicMatcher.test(norm);
  const wantsCanvas = canvasMatcher.test(norm);
  const wantsGeneral = /\b(checklist|general|coordinar|equipo|objetivo)\b/.test(norm);

  const tasks: TitanDepartmentTaskSpec[] = [];

  if (wantsWorld) {
    const worldAtm = options.atmosphere ?? inferClauseAtmosphere(cleanGoal, worldMatcher, targetAtmosphere);
    tasks.push({
      id: 'dep-mundo-juego',
      department: 'mundo-juego',
      functionId: 'one_pice',
      title: 'Evaluación narrativa y táctica en mundo One Pice',
      dependsOn: [],
      atmosphereHint: worldAtm,
      input: {
        ...common,
        area: 'mundo-juego',
        mode: /\b(tormenta|peligro|patrulla|equipo|todos)\b/.test(norm) ? 'coordinate' : 'dialogue',
        prompt: cleanGoal,
      },
    });
  }

  const baseDeps = wantsWorld ? ['dep-mundo-juego'] : [];

  if (wantsImage) {
    const imageAtm = options.atmosphere ?? inferClauseAtmosphere(cleanGoal, imageMatcher, targetAtmosphere);
    tasks.push({
      id: 'dep-arte-visual',
      department: 'arte-visual',
      functionId: 'crear_imagenes',
      title: 'Dirección visual y composición de escena',
      dependsOn: baseDeps,
      atmosphereHint: imageAtm,
      input: {
        ...common,
        area: 'arte-visual',
        prompt: cleanGoal,
        aspectRatio: '16:9',
      },
    });
  }

  if (wantsMusic) {
    const musicAtm = options.atmosphere ?? inferClauseAtmosphere(cleanGoal, musicMatcher, targetAtmosphere);
    tasks.push({
      id: 'dep-audio-musica',
      department: 'audio-musica',
      functionId: 'crear_musica',
      title: 'Diseño sonoro y partitura de ambiente',
      dependsOn: baseDeps,
      atmosphereHint: musicAtm,
      input: {
        ...common,
        area: 'audio-musica',
        prompt: cleanGoal,
        bpm: musicAtm === 'tormenta' ? 136 : musicAtm === 'calma' ? 82 : 114,
      },
    });
  }

  const canvasDeps = tasks.map((t) => t.id);

  if (wantsCanvas || tasks.length === 0) {
    tasks.push({
      id: 'dep-estudio-canvas',
      department: 'estudio-canvas',
      functionId: 'canvas',
      title: 'Consolidación estructurada en Canvas',
      dependsOn: canvasDeps,
      atmosphereHint: targetAtmosphere,
      input: {
        ...common,
        area: 'estudio-canvas',
        mode: /\b(codigo|modulo|programar|api)\b/.test(norm)
          ? 'code'
          : /\b(diapositiva|presentacion)\b/.test(norm)
            ? 'slides'
            : 'document',
        title: cleanGoal.slice(0, 56),
        prompt: cleanGoal,
      },
    });
  }

  if (wantsGeneral && tasks.length < 5) {
    tasks.push({
      id: 'dep-general',
      department: 'general',
      functionId: 'canvas',
      title: 'Checklist operativo general por áreas',
      dependsOn: tasks.map((t) => t.id).slice(-2),
      atmosphereHint: targetAtmosphere,
      input: {
        ...common,
        area: 'general',
        mode: 'document',
        title: 'Checklist General de Coordinación',
        prompt: `Checklist breve de verificación para: ${cleanGoal}`,
      },
    });
  }

  return tasks;
}

export function detectPrePlanIncompatibilities(
  tasks: TitanDepartmentTaskSpec[],
  goalAtmosphere: TitanAtmosphere,
  autoResolve: boolean
): {
  sanitizedTasks: TitanDepartmentTaskSpec[];
  issues: TitanIncompatibilityIssue[];
  anchorAtmosphere: TitanAtmosphere;
} {
  const issues: TitanIncompatibilityIssue[] = [];
  let working = tasks.map((t) => ({ ...t, dependsOn: [...t.dependsOn] }));

  // 1. Sanitización preventiva contra fugas de rutas o secretos en entradas
  working = working.map((task) => {
    const rawText = extractTaskText(task);
    if (INTERNAL_LEAK_RE.test(rawText)) {
      INTERNAL_LEAK_RE.lastIndex = 0;
      const nextInput = { ...(task.input as unknown as Record<string, unknown>) };
      if (typeof nextInput.prompt === 'string') {
        nextInput.prompt = nextInput.prompt.replace(INTERNAL_LEAK_RE, '[recurso interno]');
      }
      issues.push({
        id: `inc-leak-${task.id}`,
        phase: 'pre',
        severity: 'warning',
        kind: 'internal-leak',
        departments: [task.department],
        description: `La tarea "${task.title}" contenía referencias internas no publicables.`,
        resolved: true,
        resolutionApplied: 'Se limpió la referencia técnica antes de ejecutar.',
      });
      return {
        ...task,
        input: nextInput as TitanFunctionInputMap[typeof task.functionId],
      };
    }
    return task;
  });

  // 2. Detección de tareas duplicadas o contradictorias dentro del mismo departamento
  const seenByDept = new Map<TitanArea, TitanDepartmentTaskSpec>();
  const deduped: TitanDepartmentTaskSpec[] = [];

  for (const task of working) {
    const existing = seenByDept.get(task.department);
    if (!existing) {
      seenByDept.set(task.department, task);
      deduped.push(task);
      continue;
    }

    const atmA = existing.atmosphereHint ?? inferAtmosphereFromText(extractTaskText(existing));
    const atmB = task.atmosphereHint ?? inferAtmosphereFromText(extractTaskText(task));
    const isContradictory = areAtmospheresConflicting(atmA, atmB);

    issues.push({
      id: `inc-dept-${task.department}-${task.id}`,
      phase: 'pre',
      severity: isContradictory ? 'critical' : 'warning',
      kind: isContradictory ? 'contradictory-department-task' : 'duplicate-department-task',
      departments: [task.department],
      description: isContradictory
        ? `Conflicto interno en ${task.department}: "${existing.title}" (${atmA}) choca con "${task.title}" (${atmB}).`
        : `Tarea duplicada en departamento ${task.department} ("${task.title}").`,
      resolved: autoResolve,
      ...(autoResolve
        ? {
            resolutionApplied: `Se conservó la tarea principal "${existing.title}" y se omitió la duplicada.`,
          }
        : {}),
    });

    if (!autoResolve) {
      deduped.push(task);
    }
  }
  working = deduped;

  // 3. Validación de dependencias faltantes o ciclos (incluidos ciclos mutuos A -> B -> A)
  const validIds = new Set(working.map((t) => t.id));
  working = working.map((task) => {
    const invalidDeps = task.dependsOn.filter((dep) => dep === task.id || !validIds.has(dep));
    if (invalidDeps.length === 0) return task;

    issues.push({
      id: `inc-dep-${task.id}`,
      phase: 'pre',
      severity: 'warning',
      kind: 'missing-dependency',
      departments: [task.department],
      description: `La tarea "${task.title}" apunta a dependencias inexistentes o cíclicas (${invalidDeps.join(', ')}).`,
      resolved: autoResolve,
      ...(autoResolve
        ? { resolutionApplied: 'Se depuraron las dependencias inválidas para evitar bloqueos.' }
        : {}),
    });

    return {
      ...task,
      dependsOn: autoResolve
        ? task.dependsOn.filter((dep) => dep !== task.id && validIds.has(dep))
        : task.dependsOn,
    };
  });

  // Detección y corte seguro de ciclos mutuos en el grafo
  const depsById = new Map<string, string[]>(working.map((t) => [t.id, [...t.dependsOn]]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const cyclicBackEdges = new Map<string, Set<string>>();

  function detectCycleDfs(nodeId: string) {
    visiting.add(nodeId);
    for (const dep of depsById.get(nodeId) ?? []) {
      if (!validIds.has(dep)) continue;
      if (visiting.has(dep)) {
        const set = cyclicBackEdges.get(nodeId) ?? new Set<string>();
        set.add(dep);
        cyclicBackEdges.set(nodeId, set);
      } else if (!visited.has(dep)) {
        detectCycleDfs(dep);
      }
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
  }

  for (const task of working) {
    if (!visited.has(task.id)) detectCycleDfs(task.id);
  }

  if (cyclicBackEdges.size > 0) {
    working = working.map((task) => {
      const badDeps = cyclicBackEdges.get(task.id);
      if (!badDeps || badDeps.size === 0) return task;
      issues.push({
        id: `inc-cycle-${task.id}`,
        phase: 'pre',
        severity: 'warning',
        kind: 'missing-dependency',
        departments: [task.department],
        description: `Ciclo de dependencias detectado en "${task.title}" hacia (${Array.from(badDeps).join(', ')}).`,
        resolved: autoResolve,
        ...(autoResolve
          ? { resolutionApplied: 'Se rompió la arista cíclica para ejecutar en orden topológico.' }
          : {}),
      });
      return {
        ...task,
        dependsOn: autoResolve
          ? task.dependsOn.filter((d) => !badDeps.has(d))
          : task.dependsOn,
      };
    });
  }

  // 4. Conflicto de ambientación/tono entre departamentos (ej. escena tormenta vs música calma)
  const worldTask = working.find((t) => t.department === 'mundo-juego');
  const worldAtm = worldTask
    ? worldTask.atmosphereHint ?? inferAtmosphereFromText(extractTaskText(worldTask))
    : 'neutral';
  const anchorAtmosphere: TitanAtmosphere =
    goalAtmosphere !== 'neutral'
      ? goalAtmosphere
      : worldAtm !== 'neutral'
        ? worldAtm
        : inferAtmosphereFromText(working.map(extractTaskText).join(' '));

  if (anchorAtmosphere !== 'neutral') {
    working = working.map((task) => {
      const taskAtm = task.atmosphereHint ?? inferAtmosphereFromText(extractTaskText(task));
      if (!areAtmospheresConflicting(anchorAtmosphere, taskAtm)) {
        return { ...task, atmosphereHint: taskAtm === 'neutral' ? anchorAtmosphere : taskAtm };
      }

      issues.push({
        id: `inc-atm-${task.department}-${task.id}`,
        phase: 'pre',
        severity: 'warning',
        kind: 'atmosphere-conflict',
        departments: worldTask ? [worldTask.department, task.department] : [task.department],
        description: `Incompatibilidad de ambientación: ${task.department} usa tono "${taskAtm}" mientras la escena exige "${anchorAtmosphere}".`,
        resolved: autoResolve,
        ...(autoResolve
          ? {
              resolutionApplied: `Se alineó ${task.department} hacia atmósfera "${anchorAtmosphere}" antes de ejecutar.`,
            }
          : {}),
      });

      return autoResolve ? alignTaskAtmosphere(task, anchorAtmosphere) : task;
    });
  }

  return { sanitizedTasks: working, issues, anchorAtmosphere };
}

export function buildExecutionWaves(tasks: TitanDepartmentTaskSpec[]): TitanDepartmentTaskSpec[][] {
  const remaining = [...tasks];
  const completedIds = new Set<string>();
  const waves: TitanDepartmentTaskSpec[][] = [];

  while (remaining.length > 0) {
    const ready = remaining.filter((task) =>
      task.dependsOn.every((dep) => completedIds.has(dep))
    );

    if (ready.length === 0) {
      // Corte seguro ante cualquier ciclo residual
      waves.push([...remaining]);
      break;
    }

    waves.push(ready);
    for (const doneTask of ready) {
      completedIds.add(doneTask.id);
      const idx = remaining.indexOf(doneTask);
      if (idx >= 0) remaining.splice(idx, 1);
    }
  }

  return waves;
}

const COHERENCE_IGNORE_TOKENS = new Set([
  'imagen', 'imagenes', 'ilustracion', 'visual', 'escena', 'musica', 'cancion', 'pista',
  'audio', 'canvas', 'plan', 'con', 'para', 'bajo', 'sobre', 'entre', 'total', 'epica',
  'epico', 'calma', 'tormenta', 'suave', 'estilo', 'modo', 'duelo',
]);

function extractKeySubjects(goal: string): string[] {
  return normalizePlain(goal)
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 5 && !COHERENCE_IGNORE_TOKENS.has(tok))
    .slice(0, 6);
}

export function detectPostPlanIncompatibilities(
  steps: TitanDepartmentStepResult[],
  anchorAtmosphere: TitanAtmosphere,
  goal?: string,
  taskPrompts?: Map<string, string>
): TitanIncompatibilityIssue[] {
  const issues: TitanIncompatibilityIssue[] = [];
  const musicStep = steps.find((s) => s.functionId === 'crear_musica');
  const worldStep = steps.find((s) => s.functionId === 'one_pice');
  const imageStep = steps.find((s) => s.functionId === 'crear_imagenes');

  if (musicStep && musicStep.execution.output.kind === 'crear_musica') {
    const bpm = musicStep.execution.output.spec.bpm;
    const isStormGoal =
      anchorAtmosphere === 'tormenta' ||
      (worldStep?.execution.output.kind === 'one_pice' &&
        /\b(tormenta|peligro alto|alerta alta)\b/i.test(worldStep.execution.output.summaryText));

    if (isStormGoal && bpm < 95) {
      issues.push({
        id: 'inc-post-music-bpm',
        phase: 'post',
        severity: 'warning',
        kind: 'post-output-mismatch',
        departments: ['mundo-juego', 'audio-musica'],
        description: `La música resultó demasiado lenta (${bpm} BPM) frente a una escena de tormenta/peligro alto.`,
        resolved: false,
      });
    } else if (anchorAtmosphere === 'calma' && bpm > 110) {
      issues.push({
        id: 'inc-post-music-bpm',
        phase: 'post',
        severity: 'warning',
        kind: 'post-output-mismatch',
        departments: ['audio-musica'],
        description: `La música resultó demasiado acelerada (${bpm} BPM) frente a una escena de calma.`,
        resolved: false,
      });
    }
  }

  const imageReferenceText =
    imageStep ? (taskPrompts?.get(imageStep.taskId) ?? goal) : undefined;
  if (imageReferenceText && imageStep && imageStep.execution.output.kind === 'crear_imagenes') {
    const expectedTerms = extractKeySubjects(imageReferenceText);
    const actualPrompt = normalizePlain(imageStep.execution.output.spec.visualPrompt);
    const missingTerms = expectedTerms.filter((term) => !actualPrompt.includes(term));
    if (expectedTerms.length > 0 && missingTerms.length === expectedTerms.length) {
      issues.push({
        id: 'inc-post-image-prompt-drift',
        phase: 'post',
        severity: 'warning',
        kind: 'post-output-mismatch',
        departments: ['arte-visual'],
        description: `La dirección visual perdió los términos clave del objetivo (${missingTerms.join(', ')}).`,
        resolved: false,
      });
    }
  }

  for (const step of steps) {
    if (!step.execution.trace.verification.passed) {
      issues.push({
        id: `inc-post-ver-${step.taskId}`,
        phase: 'post',
        severity: 'critical',
        kind: 'post-output-mismatch',
        departments: [step.department],
        description: `Verificación incompleta en ${step.department}: ${step.execution.trace.verification.issues.join(' ')}`,
        resolved: false,
      });
    }
  }

  return issues;
}

/**
 * Ejecuta pruebas de verificación posterior y correcciones acotadas sobre pasos con
 * incompatibilidades o verificación fallida antes de consolidar la entrega.
 */
export async function runPostVerificationRemediations(params: {
  executor: TitanDepartmentExecutor;
  steps: TitanDepartmentStepResult[];
  tasksById: Map<string, TitanDepartmentTaskSpec>;
  postIssues: TitanIncompatibilityIssue[];
  anchorAtmosphere: TitanAtmosphere;
  cleanGoal: string;
  autoResolve: boolean;
  maxPasses?: number;
  sessionId?: string;
  forceFallback?: boolean;
  allowRemoteOffload?: boolean;
  timeoutMs?: number;
}): Promise<{
  steps: TitanDepartmentStepResult[];
  postIssues: TitanIncompatibilityIssue[];
  remediations: TitanRemediationActionRecord[];
}> {
  if (!params.autoResolve || params.postIssues.length === 0) {
    return {
      steps: params.steps,
      postIssues: params.postIssues,
      remediations: [],
    };
  }

  const maxPasses = Math.max(1, Math.min(2, params.maxPasses ?? 1));
  const workingSteps = [...params.steps];
  let workingIssues = params.postIssues.map((item) => ({ ...item }));
  const remediations: TitanRemediationActionRecord[] = [];

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const unresolved = workingIssues.filter((i) => !i.resolved);
    if (unresolved.length === 0) break;

    let anyUpstreamUpdated = false;

    for (const issue of unresolved) {
      if (issue.id === 'inc-post-music-bpm') {
        const idx = workingSteps.findIndex((s) => s.functionId === 'crear_musica');
        if (idx >= 0) {
          const step = workingSteps[idx];
          const task = params.tasksById.get(step.taskId);
          const baseInput = (task?.input ?? {
            prompt: params.cleanGoal,
          }) as TitanFunctionInputMap['crear_musica'];
          const correctedBpm =
            params.anchorAtmosphere === 'calma'
              ? 82
              : params.anchorAtmosphere === 'tormenta'
                ? 136
                : 120;
          const correctedMood =
            params.anchorAtmosphere === 'calma'
              ? 'sereno y equilibrado'
              : params.anchorAtmosphere === 'tormenta'
                ? 'tenso y heroico'
                : 'dinámico y enfocado';

          const nextExecution = await params.executor.runTitanFunction('crear_musica', {
            ...baseInput,
            area: step.department,
            bpm: correctedBpm,
            mood: correctedMood,
            sessionId: baseInput.sessionId ?? params.sessionId,
            forceFallback: params.forceFallback ?? baseInput.forceFallback ?? true,
            allowRemoteOffload: params.allowRemoteOffload ?? baseInput.allowRemoteOffload,
            timeoutMs: params.timeoutMs ?? baseInput.timeoutMs,
            source: 'titan-post-remediation',
          });

          const fixed = nextExecution.trace.verification.passed;
          remediations.push({
            id: `rem-music-${pass + 1}-${step.taskId}`,
            targetTaskId: step.taskId,
            department: step.department,
            functionId: 'crear_musica',
            reason: issue.description,
            actionTaken: `Se re-sintetizó música a ${correctedBpm} BPM (${correctedMood}) para alinear con atmósfera "${params.anchorAtmosphere}".`,
            succeeded: fixed,
            beforeLatencyMs: step.execution.trace.latencyMs,
            afterLatencyMs: nextExecution.trace.latencyMs,
          });

          if (fixed) {
            workingSteps[idx] = {
              ...step,
              origin: nextExecution.trace.origin ?? step.origin,
              execution: nextExecution,
            };
            issue.resolved = true;
            issue.resolutionApplied = `Corrección automática aplicada: pista re-generada a ${correctedBpm} BPM.`;
            anyUpstreamUpdated = true;
          }
        }
      } else if (issue.id === 'inc-post-image-prompt-drift') {
        const idx = workingSteps.findIndex((s) => s.functionId === 'crear_imagenes');
        if (idx >= 0) {
          const step = workingSteps[idx];
          const task = params.tasksById.get(step.taskId);
          const baseInput = (task?.input ?? {
            prompt: params.cleanGoal,
          }) as TitanFunctionInputMap['crear_imagenes'];

          const nextExecution = await params.executor.runTitanFunction('crear_imagenes', {
            ...baseInput,
            area: step.department,
            prompt: params.cleanGoal,
            referenceNotes: `Preservar sujetos clave de: ${params.cleanGoal.slice(0, 140)}`,
            sessionId: baseInput.sessionId ?? params.sessionId,
            forceFallback: params.forceFallback ?? baseInput.forceFallback ?? true,
            allowRemoteOffload: params.allowRemoteOffload ?? baseInput.allowRemoteOffload,
            timeoutMs: params.timeoutMs ?? baseInput.timeoutMs,
            source: 'titan-post-remediation',
          });

          const fixed = nextExecution.trace.verification.passed;
          remediations.push({
            id: `rem-img-${pass + 1}-${step.taskId}`,
            targetTaskId: step.taskId,
            department: step.department,
            functionId: 'crear_imagenes',
            reason: issue.description,
            actionTaken: 'Se regeneró dirección visual fijando los términos clave del objetivo.',
            succeeded: fixed,
            beforeLatencyMs: step.execution.trace.latencyMs,
            afterLatencyMs: nextExecution.trace.latencyMs,
          });

          if (fixed) {
            workingSteps[idx] = {
              ...step,
              origin: nextExecution.trace.origin ?? step.origin,
              execution: nextExecution,
            };
            issue.resolved = true;
            issue.resolutionApplied =
              'Corrección automática aplicada: dirección visual re-alineada con el objetivo.';
            anyUpstreamUpdated = true;
          }
        }
      } else if (issue.id.startsWith('inc-post-ver-')) {
        const targetId = issue.id.replace('inc-post-ver-', '');
        const idx = workingSteps.findIndex((s) => s.taskId === targetId);
        if (idx >= 0) {
          const step = workingSteps[idx];
          const task = params.tasksById.get(step.taskId);
          const baseInput = (task?.input ?? {
            prompt: params.cleanGoal,
          }) as TitanFunctionInputMap[typeof step.functionId];

          const nextExecution = await params.executor.runTitanFunction(step.functionId, {
            ...baseInput,
            area: step.department,
            sessionId: baseInput.sessionId ?? params.sessionId,
            forceFallback: true,
            source: 'titan-post-remediation',
          } as TitanFunctionInputMap[typeof step.functionId]);

          const fixed = nextExecution.trace.verification.passed;
          remediations.push({
            id: `rem-ver-${pass + 1}-${step.taskId}`,
            targetTaskId: step.taskId,
            department: step.department,
            functionId: step.functionId,
            reason: issue.description,
            actionTaken: `Se re-ejecutó ${step.functionId} con respaldo determinista verificado.`,
            succeeded: fixed,
            beforeLatencyMs: step.execution.trace.latencyMs,
            afterLatencyMs: nextExecution.trace.latencyMs,
          });

          if (fixed) {
            workingSteps[idx] = {
              ...step,
              origin: nextExecution.trace.origin ?? 'local-fallback',
              execution: nextExecution,
            };
            issue.resolved = true;
            issue.resolutionApplied =
              'Corrección automática aplicada: paso recuperado con verificación aprobada.';
            anyUpstreamUpdated = true;
          }
        }
      }
    }

    if (anyUpstreamUpdated) {
      const canvasIdx = workingSteps.findIndex((s) => s.functionId === 'canvas');
      if (canvasIdx >= 0) {
        const canvasStep = workingSteps[canvasIdx];
        const task = params.tasksById.get(canvasStep.taskId);
        const baseInput = (task?.input ?? {
          mode: 'document',
          prompt: params.cleanGoal,
        }) as TitanFunctionInputMap['canvas'];
        const upstreamSummaries = workingSteps
          .filter((_, i) => i !== canvasIdx)
          .map((s) => `[${s.department} · ${s.functionId}] ${s.execution.output.summaryText}`)
          .join(' | ');

        const refreshedCanvas = await params.executor.runTitanFunction('canvas', {
          ...baseInput,
          area: canvasStep.department,
          prompt: upstreamSummaries
            ? `${params.cleanGoal}\nResultados verificados y corregidos: ${upstreamSummaries}`
            : params.cleanGoal,
          sessionId: baseInput.sessionId ?? params.sessionId,
          forceFallback: params.forceFallback ?? baseInput.forceFallback ?? true,
          source: 'titan-post-remediation',
        });

        remediations.push({
          id: `rem-canvas-sync-${pass + 1}`,
          targetTaskId: canvasStep.taskId,
          department: canvasStep.department,
          functionId: 'canvas',
          reason: 'Actualización de entregable tras corrección previa',
          actionTaken: 'Se re-consolidó el bloque Canvas con las salidas corregidas.',
          succeeded: refreshedCanvas.trace.verification.passed,
          beforeLatencyMs: canvasStep.execution.trace.latencyMs,
          afterLatencyMs: refreshedCanvas.trace.latencyMs,
        });

        workingSteps[canvasIdx] = {
          ...canvasStep,
          origin: refreshedCanvas.trace.origin ?? canvasStep.origin,
          execution: refreshedCanvas,
        };
      }
    }

    const taskPrompts = new Map<string, string>();
    for (const [id, spec] of params.tasksById.entries()) {
      const rawPrompt = (spec.input as unknown as { prompt?: unknown })?.prompt;
      taskPrompts.set(
        id,
        typeof rawPrompt === 'string' && rawPrompt.trim() ? rawPrompt.trim() : params.cleanGoal
      );
    }
    const recheck = detectPostPlanIncompatibilities(
      workingSteps,
      params.anchorAtmosphere,
      params.cleanGoal,
      taskPrompts
    );

    const persistentIds = new Set(recheck.map((r) => r.id));
    workingIssues = workingIssues.map((existing) =>
      persistentIds.has(existing.id) ? { ...existing, resolved: false } : existing
    );
    for (const fresh of recheck) {
      if (!workingIssues.some((w) => w.id === fresh.id)) {
        workingIssues.push(fresh);
      }
    }
  }

  return {
    steps: workingSteps,
    postIssues: workingIssues,
    remediations,
  };
}

export async function planAndRunByDepartments(
  executor: TitanDepartmentExecutor,
  goal: string,
  options: TitanDepartmentPlanOptions = {}
): Promise<TitanDepartmentPlanResult> {
  const startedAt = Date.now();
  const s1StartIso = new Date(startedAt).toISOString();
  const cleanGoal = typeof goal === 'string' ? goal.trim() : '';
  if (!cleanGoal) {
    throw new Error('El objetivo "goal" es obligatorio para planificar por departamentos.');
  }

  // Etapa 1: Comprender
  const autoResolve = options.autoResolveIncompatibilities !== false;
  const initialAtmosphere = options.atmosphere ?? inferAtmosphereFromText(cleanGoal);
  const rawTasks = decomposeGoalIntoDepartmentTasks(cleanGoal, options);
  const s1EndMs = Date.now();
  const s1EndIso = new Date(s1EndMs).toISOString();

  // Etapa 2: Planificar
  const s2StartMs = s1EndMs;
  const s2StartIso = s1EndIso;
  const preCheck = detectPrePlanIncompatibilities(rawTasks, initialAtmosphere, autoResolve);
  const waves = buildExecutionWaves(preCheck.sanitizedTasks);
  const concurrency = Math.max(1, Math.min(3, options.concurrencyLimit ?? 2));
  let decisionContradictionsCount = 0;
  const planDecisionNotes: string[] = [];

  if (options.sessionId && executor.recordDecision) {
    const planDecision = executor.recordDecision(options.sessionId, {
      topic: 'plan-atmosfera-departamental',
      decision: `Atmósfera ${preCheck.anchorAtmosphere} con ${preCheck.sanitizedTasks.length} tarea(s) en ${waves.length} oleada(s)`,
      reason: `Descomposición del objetivo "${cleanGoal.slice(0, 90)}" (${autoResolve ? 'auto-resolución activa' : 'solo advertencia'}).`,
      stage: 'Planificar',
      source: 'titan-department-planner',
    });
    const contradictionAlert = planDecision?.newAlerts.find((a) => a.kind === 'contradiction');
    if (contradictionAlert) {
      decisionContradictionsCount += 1;
      planDecisionNotes.push(contradictionAlert.description);
    }
  }
  const s2EndMs = Date.now();
  const s2EndIso = new Date(s2EndMs).toISOString();

  // Etapa 3: Ejecutar
  const s3StartMs = s2EndMs;
  const s3StartIso = s2EndIso;
  const steps: TitanDepartmentStepResult[] = [];

  for (let waveIndex = 0; waveIndex < waves.length; waveIndex += 1) {
    const waveTasks = waves[waveIndex];
    for (let i = 0; i < waveTasks.length; i += concurrency) {
      const batch = waveTasks.slice(i, i + concurrency);
      const executions = await Promise.all(
        batch.map(async (task) => {
          const execution = await executor.runTitanFunction(task.functionId, {
            ...task.input,
            area: task.department,
            sessionId: task.input.sessionId ?? options.sessionId,
            forceFallback: options.forceFallback ?? task.input.forceFallback,
            allowRemoteOffload: options.allowRemoteOffload ?? task.input.allowRemoteOffload,
            timeoutMs: options.timeoutMs ?? task.input.timeoutMs,
          });
          return { task, execution };
        })
      );

      for (const { task, execution } of executions) {
        steps.push({
          taskId: task.id,
          department: task.department,
          functionId: task.functionId,
          title: task.title,
          wave: waveIndex + 1,
          dependsOn: task.dependsOn,
          origin:
            execution.trace.origin ??
            execution.trace.mediaOrigin ??
            (execution.trace.fallbackUsed ? 'local-fallback' : 'remote-adapter'),
          execution,
        });
      }
    }
  }
  const s3EndMs = Date.now();
  const s3EndIso = new Date(s3EndMs).toISOString();

  // Etapa 4: Verificar
  const s4StartMs = s3EndMs;
  const s4StartIso = s3EndIso;
  const taskPrompts = new Map<string, string>();
  for (const task of preCheck.sanitizedTasks) {
    const rawPrompt = (task.input as unknown as { prompt?: unknown })?.prompt;
    taskPrompts.set(
      task.id,
      typeof rawPrompt === 'string' && rawPrompt.trim() ? rawPrompt.trim() : cleanGoal
    );
  }

  const initialPostIssues = detectPostPlanIncompatibilities(
    steps,
    preCheck.anchorAtmosphere,
    cleanGoal,
    taskPrompts
  );
  const tasksById = new Map<string, TitanDepartmentTaskSpec>(
    preCheck.sanitizedTasks.map((t) => [t.id, t])
  );
  const remediationOutcome = await runPostVerificationRemediations({
    executor,
    steps,
    tasksById,
    postIssues: initialPostIssues,
    anchorAtmosphere: preCheck.anchorAtmosphere,
    cleanGoal,
    autoResolve,
    maxPasses: 1,
    sessionId: options.sessionId,
    forceFallback: options.forceFallback,
    allowRemoteOffload: options.allowRemoteOffload,
    timeoutMs: options.timeoutMs,
  });

  const finalSteps = remediationOutcome.steps;
  const postIssues = remediationOutcome.postIssues;
  const remediations = remediationOutcome.remediations;
  const incompatibilities = [...preCheck.issues, ...postIssues];
  const resolvedCount = incompatibilities.filter((item) => item.resolved).length;
  const unresolvedConflictsCount = incompatibilities.filter((item) => !item.resolved).length;
  const allStepsVerified = finalSteps.every((s) => s.execution.trace.verification.passed);
  const fallbackStepsCount = finalSteps.filter((s) => s.execution.trace.fallbackUsed).length;

  const preValidations: TitanVerificationCheckItem[] = [
    {
      id: 'dept-pre-decomposition',
      name: 'Descomposición y topología de dependencias',
      passed: preCheck.sanitizedTasks.length > 0 && waves.length > 0,
      detail: `${preCheck.sanitizedTasks.length} tarea(s) organizadas en ${waves.length} oleada(s) (concurrencia ${concurrency}).`,
    },
    {
      id: 'dept-pre-incompatibilities',
      name: 'Validación previa de tono, duplicados y fugas',
      passed: preCheck.issues.every((item) => item.resolved),
      detail:
        preCheck.issues.length === 0
          ? 'Sin conflictos previos detectados.'
          : `${preCheck.issues.length} hallazgo(s) previos (${preCheck.issues.filter((i) => i.resolved).length} resueltos).`,
    },
  ];

  const postChecks: TitanVerificationCheckItem[] = [
    {
      id: 'dept-post-outputs',
      name: 'Verificación técnica de salidas por departamento',
      passed: allStepsVerified,
      detail: `${finalSteps.filter((s) => s.execution.trace.verification.passed).length}/${finalSteps.length} paso(s) con verificación aprobada.`,
    },
    {
      id: 'dept-post-coherence',
      name: 'Coherencia cruzada posterior (BPM, foco visual y contratos)',
      passed: postIssues.every((item) => item.resolved),
      detail:
        remediations.length > 0
          ? `${remediations.length} corrección(es) ejecutada(s); ${postIssues.filter((i) => !i.resolved).length} observación(es) pendientes.`
          : postIssues.length === 0
            ? 'Coherencia entre departamentos confirmada.'
            : `${postIssues.length} observación(es) posterior(es) registradas.`,
    },
  ];
  const s4EndMs = Date.now();
  const s4EndIso = new Date(s4EndMs).toISOString();

  // Etapa 5: Entregar
  const s5StartMs = s4EndMs;
  const s5StartIso = s4EndIso;
  const departmentsUsed = Array.from(new Set(finalSteps.map((s) => s.department)));
  const combinedSummary = finalSteps
    .map((step) => `[${step.department} · ${step.functionId}] ${step.execution.output.summaryText}`)
    .join('\n');
  const coherencePassed = unresolvedConflictsCount === 0 && allStepsVerified;
  const deliverySummary = `Plan departamental completado en ${departmentsUsed.length} área(s) (${waves.length} oleada(s)), atmósfera ${preCheck.anchorAtmosphere}, coherencia ${coherencePassed ? 'aprobada' : 'con alertas'}.`;

  if (options.sessionId && executor.recordDecision) {
    const deliveryDecision = executor.recordDecision(options.sessionId, {
      topic: 'plan-entrega-departamental',
      decision: `${coherencePassed ? 'Entrega coherente' : 'Entrega con advertencias'} para áreas: ${departmentsUsed.join(', ')}`,
      reason: deliverySummary,
      stage: 'Entregar',
      source: 'titan-department-planner',
    });
    const contradictionAlert = deliveryDecision?.newAlerts.find((a) => a.kind === 'contradiction');
    if (contradictionAlert) {
      decisionContradictionsCount += 1;
      planDecisionNotes.push(contradictionAlert.description);
    }
  }
  const s5EndMs = Date.now();
  const s5EndIso = new Date(s5EndMs).toISOString();

  const cycleStages: TitanCycleStageRecord[] = [
    {
      stage: 'Comprender',
      order: 1,
      status: 'completed',
      startedAt: s1StartIso,
      completedAt: s1EndIso,
      latencyMs: Math.max(0, s1EndMs - startedAt),
      summary: `Objetivo comprendido con atmósfera base "${initialAtmosphere}" y ${rawTasks.length} tarea(s) detectadas.`,
      details: rawTasks.map((t) => `${t.department} -> ${t.functionId}`),
    },
    {
      stage: 'Planificar',
      order: 2,
      status: preCheck.issues.some((i) => !i.resolved) ? 'warning' : 'completed',
      startedAt: s2StartIso,
      completedAt: s2EndIso,
      latencyMs: Math.max(0, s2EndMs - s2StartMs),
      summary: `Plan organizado en ${waves.length} oleada(s); ${preCheck.issues.length} conflicto(s) previos revisados.`,
      details: [
        `Atmósfera ancla: ${preCheck.anchorAtmosphere}`,
        ...preCheck.issues.map((i) => `${i.kind}: ${i.resolved ? 'resuelto' : 'pendiente'}`),
        ...planDecisionNotes,
      ],
    },
    {
      stage: 'Ejecutar',
      order: 3,
      status: fallbackStepsCount > 0 ? 'warning' : 'completed',
      startedAt: s3StartIso,
      completedAt: s3EndIso,
      latencyMs: Math.max(0, s3EndMs - s3StartMs),
      summary: `${finalSteps.length} tarea(s) ejecutadas en ${waves.length} oleada(s) (${fallbackStepsCount} en respaldo local).`,
      details: finalSteps.map(
        (s) => `Oleada ${s.wave} · ${s.department} (${s.functionId}): ${s.origin ?? s.execution.status} (${s.execution.trace.latencyMs} ms)`
      ),
    },
    {
      stage: 'Verificar',
      order: 4,
      status: coherencePassed ? 'completed' : 'warning',
      startedAt: s4StartIso,
      completedAt: s4EndIso,
      latencyMs: Math.max(0, s4EndMs - s4StartMs),
      summary: coherencePassed
        ? remediations.length > 0
          ? `Verificación aprobada tras ${remediations.length} corrección(es) automática(s).`
          : 'Verificación previa y posterior aprobada sin conflictos pendientes.'
        : `Verificación completada con ${unresolvedConflictsCount} conflicto(s) sin resolver.`,
      details: [
        ...preValidations.map((c) => `Pre · ${c.name}: ${c.passed ? 'OK' : 'Alerta'}`),
        ...postChecks.map((c) => `Post · ${c.name}: ${c.passed ? 'OK' : 'Alerta'}`),
        ...remediations.map((r) => `Corrección [${r.functionId}]: ${r.actionTaken}`),
      ],
    },
    {
      stage: 'Entregar',
      order: 5,
      status: 'completed',
      startedAt: s5StartIso,
      completedAt: s5EndIso,
      latencyMs: Math.max(0, s5EndMs - s5StartMs),
      summary: deliverySummary,
      details: [`Departamentos entregados: ${departmentsUsed.join(', ')}`],
    },
  ];

  const verificationReport: TitanDetailedVerificationReport = {
    cycleCompleted: true,
    overallPassed: coherencePassed,
    preValidations,
    postChecks,
    incompatibilities: {
      detectedCount: incompatibilities.length,
      resolvedCount,
      unresolvedCount: unresolvedConflictsCount,
      items: incompatibilities,
    },
    remediationsCount: remediations.length,
    remediations,
    decisionContradictionsCount,
    deliverySummary,
    verifiedAt: s5EndIso,
  };

  return {
    planId: `plan-${Date.now().toString(36)}`,
    goal: cleanGoal,
    targetAtmosphere: preCheck.anchorAtmosphere,
    departmentsUsed,
    wavesCount: waves.length,
    steps: finalSteps,
    incompatibilities,
    unresolvedConflictsCount,
    coherencePassed,
    cycleStages,
    verificationReport,
    combinedSummary,
    usedFallback: finalSteps.some((s) => s.execution.trace.fallbackUsed),
    totalLatencyMs: Math.max(0, Date.now() - startedAt),
  };
}
