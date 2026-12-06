import {
  buildExecutionWaves,
  decomposeGoalIntoDepartmentTasks,
  detectPostPlanIncompatibilities,
  detectPrePlanIncompatibilities,
  inferAtmosphereFromText,
  runPostVerificationRemediations,
  type TitanDepartmentExecutor,
} from './titanDepartmentPlanner.ts';
import type {
  TitanArea,
  TitanAtmosphere,
  TitanCycleStageRecord,
  TitanDepartmentStepResult,
  TitanDepartmentTaskSpec,
  TitanDetailedVerificationReport,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanIncompatibilityIssue,
  TitanProjectCoordinationOptions,
  TitanProjectCoordinationResult,
  TitanRemediationActionRecord,
  TitanSpecialistAssignment,
  TitanSpecialistProfile,
  TitanVerificationCheckItem,
} from './titanTypes.ts';

/**
 * CAPA DE INTELIGENCIA DE COORDINACIÓN POR ESPECIALISTAS Y CICLO VERIFICABLE
 * (src/titan/titanCoordinator.ts)
 *
 * - Asigna cada tarea al especialista/departamento adecuado (`mundo-juego`, `arte-visual`,
 *   `audio-musica`, `estudio-canvas`, `general`).
 * - Impone el ciclo verificable de 5 etapas: Comprender -> Planificar -> Ejecutar -> Verificar -> Entregar.
 * - Detecta incompatibilidades/dependencias rotas y ejecuta correcciones acotadas antes de entregar.
 */

export const TITAN_DEPARTMENT_SPECIALISTS: Record<TitanArea, TitanSpecialistProfile> = {
  'mundo-juego': {
    specialistId: 'spec-mundo-one-pice',
    specialistName: 'Especialista de Mundo y Táctica One Pice',
    department: 'mundo-juego',
    primaryFunction: 'one_pice',
    roleSummary: 'Evalúa narrativa, lore de mares/poneglifos, escena y coordinación táctica.',
    backedByModules: ['core-one-pice', 'workspace-decisions'],
  },
  'arte-visual': {
    specialistId: 'spec-arte-visual',
    specialistName: 'Director Visual y Composición por Capas',
    department: 'arte-visual',
    primaryFunction: 'crear_imagenes',
    roleSummary: 'Compone escenas limpias por capas y preserva sujetos del objetivo sin contaminación.',
    backedByModules: ['media-imagenes', 'hybrid-board'],
  },
  'audio-musica': {
    specialistId: 'spec-audio-musica',
    specialistName: 'Compositor Sonoro y Síntesis PCM',
    department: 'audio-musica',
    primaryFunction: 'crear_musica',
    roleSummary: 'Diseña pistas con BPM, escala y textura armónica coherentes con la atmósfera.',
    backedByModules: ['media-musica', 'hybrid-board'],
  },
  'estudio-canvas': {
    specialistId: 'spec-estudio-canvas',
    specialistName: 'Arquitecto de Canvas y Documentación',
    department: 'estudio-canvas',
    primaryFunction: 'canvas',
    roleSummary: 'Consolida planes, código y diapositivas editables desde resultados previos.',
    backedByModules: ['studio-canvas', 'workspace-decisions'],
  },
  general: {
    specialistId: 'spec-auditor-general',
    specialistName: 'Auditor de Coherencia y Calidad',
    department: 'general',
    primaryFunction: 'canvas',
    roleSummary: 'Verifica dependencias, checklist operativo y consistencia de entrega.',
    backedByModules: ['department-planner', 'workspace-decisions'],
  },
};

export function getSpecialistForDepartment(department: TitanArea): TitanSpecialistProfile {
  return TITAN_DEPARTMENT_SPECIALISTS[department] ?? TITAN_DEPARTMENT_SPECIALISTS.general;
}

export interface CoordinatorExecutor extends TitanDepartmentExecutor {
  recordTrace?: (event: {
    component: string;
    action: string;
    status: 'ok' | 'fallback' | 'error';
    latencyMs: number;
    relatedComponents: string[];
    detail?: string;
    error?: string;
  }) => void;
}

export { runPostVerificationRemediations };

function classifyComplexity(
  tasks: TitanDepartmentTaskSpec[],
  hasCustomDeps: boolean
): 'simple' | 'multi-area' | 'complex-project' {
  const uniqueDepts = new Set(tasks.map((t) => t.department)).size;
  if (tasks.length >= 3 || uniqueDepts >= 3 || hasCustomDeps) {
    return 'complex-project';
  }
  if (tasks.length === 2 || uniqueDepts === 2) {
    return 'multi-area';
  }
  return 'simple';
}

function enrichTaskWithUpstreamContext(
  task: TitanDepartmentTaskSpec,
  completedByTaskId: Map<string, TitanDepartmentStepResult>,
  cleanGoal: string
): TitanFunctionInputMap[typeof task.functionId] {
  const depSummaries = task.dependsOn
    .map((depId) => completedByTaskId.get(depId))
    .filter((dep): dep is TitanDepartmentStepResult => Boolean(dep))
    .map((dep) => {
      const specialist = getSpecialistForDepartment(dep.department);
      return `[${specialist.department}] ${dep.execution.output.summaryText}`;
    })
    .slice(0, 3)
    .join(' | ')
    .slice(0, 320);

  if (!depSummaries) {
    return task.input;
  }

  const nextInput = { ...(task.input as unknown as Record<string, unknown>) };
  if (task.functionId === 'canvas') {
    const basePrompt = typeof nextInput.prompt === 'string' && nextInput.prompt.trim()
      ? nextInput.prompt.trim()
      : cleanGoal;
    nextInput.prompt = `${basePrompt}\nAportes de especialistas: ${depSummaries}`;
  } else if (task.functionId === 'one_pice') {
    const basePrompt = typeof nextInput.prompt === 'string' && nextInput.prompt.trim()
      ? nextInput.prompt.trim()
      : cleanGoal;
    if (!basePrompt.includes('Contexto previo:')) {
      nextInput.prompt = `${basePrompt}. Contexto previo: ${depSummaries}`;
    }
  } else if (task.functionId === 'crear_imagenes') {
    // Aislamiento visual: no contaminar `prompt`, solo anotar en `referenceNotes`
    const prevNotes = typeof nextInput.referenceNotes === 'string' ? nextInput.referenceNotes.trim() : '';
    if (!prevNotes) {
      nextInput.referenceNotes = `Alineado con proyecto: ${cleanGoal.slice(0, 120)}`;
    }
  }

  return nextInput as TitanFunctionInputMap[typeof task.functionId];
}

/**
 * Orquesta un proyecto o petición compleja mediante especialistas por departamento,
 * cumpliendo explícitamente el ciclo Comprender -> Planificar -> Ejecutar -> Verificar -> Entregar.
 */
export async function coordinateComplexProject(
  executor: CoordinatorExecutor,
  goal: string,
  options: TitanProjectCoordinationOptions = {}
): Promise<TitanProjectCoordinationResult> {
  const startedAt = Date.now();
  const s1StartIso = new Date(startedAt).toISOString();
  const cleanGoal = typeof goal === 'string' ? goal.trim() : '';
  if (!cleanGoal) {
    throw new Error('El objetivo "goal" es obligatorio para coordinar especialistas en TITÁN.');
  }

  // 1. Comprender
  const autoResolve = options.autoResolveIncompatibilities !== false;
  const enableRemediation = options.enablePostRemediation !== false && autoResolve;
  const initialAtmosphere = options.atmosphere ?? inferAtmosphereFromText(cleanGoal);
  const rawTasks = decomposeGoalIntoDepartmentTasks(cleanGoal, {
    sessionId: options.sessionId,
    atmosphere: options.atmosphere,
    autoResolveIncompatibilities: autoResolve,
    concurrencyLimit: options.concurrencyLimit,
    forceFallback: options.forceFallback,
    allowRemoteOffload: options.allowRemoteOffload,
    timeoutMs: options.timeoutMs,
    customTasks: options.customTasks,
  });
  const hasCustomDeps = rawTasks.some((t) => t.dependsOn.length > 0);
  const complexity = classifyComplexity(rawTasks, hasCustomDeps);
  const s1EndMs = Date.now();
  const s1EndIso = new Date(s1EndMs).toISOString();

  // 2. Planificar
  const s2StartMs = s1EndMs;
  const s2StartIso = s1EndIso;
  const preCheck = detectPrePlanIncompatibilities(rawTasks, initialAtmosphere, autoResolve);
  const waves = buildExecutionWaves(preCheck.sanitizedTasks);
  const concurrency = Math.max(1, Math.min(3, options.concurrencyLimit ?? 2));
  const tasksById = new Map<string, TitanDepartmentTaskSpec>(
    preCheck.sanitizedTasks.map((t) => [t.id, t])
  );

  let decisionContradictionsCount = 0;
  const planDecisionNotes: string[] = [];
  if (options.sessionId && executor.recordDecision) {
    const planDec = executor.recordDecision(options.sessionId, {
      topic: 'coordinacion-especialistas',
      decision: `Proyecto ${complexity} · atmósfera ${preCheck.anchorAtmosphere} · ${preCheck.sanitizedTasks.length} especialistas en ${waves.length} oleada(s)`,
      reason: `Asignación: ${preCheck.sanitizedTasks.map((t) => `${getSpecialistForDepartment(t.department).specialistName} (${t.functionId})`).join(' | ').slice(0, 180)}`,
      stage: 'Planificar',
      source: 'titan-coordinator',
    });
    const alert = planDec?.newAlerts.find((a) => a.kind === 'contradiction');
    if (alert) {
      decisionContradictionsCount += 1;
      planDecisionNotes.push(alert.description);
    }
  }
  const s2EndMs = Date.now();
  const s2EndIso = new Date(s2EndMs).toISOString();

  // 3. Ejecutar
  const s3StartMs = s2EndMs;
  const s3StartIso = s2EndIso;
  const steps: TitanDepartmentStepResult[] = [];
  const completedByTaskId = new Map<string, TitanDepartmentStepResult>();

  for (let waveIndex = 0; waveIndex < waves.length; waveIndex += 1) {
    const waveTasks = waves[waveIndex];
    for (let i = 0; i < waveTasks.length; i += concurrency) {
      const batch = waveTasks.slice(i, i + concurrency);
      const executions = await Promise.all(
        batch.map(async (task) => {
          const enrichedInput = enrichTaskWithUpstreamContext(task, completedByTaskId, cleanGoal);
          const execution = await executor.runTitanFunction(task.functionId, {
            ...enrichedInput,
            area: task.department,
            sessionId: enrichedInput.sessionId ?? options.sessionId,
            forceFallback: options.forceFallback ?? enrichedInput.forceFallback,
            allowRemoteOffload: options.allowRemoteOffload ?? enrichedInput.allowRemoteOffload,
            timeoutMs: options.timeoutMs ?? enrichedInput.timeoutMs,
          });
          return { task, execution };
        })
      );

      for (const { task, execution } of executions) {
        const stepEntry: TitanDepartmentStepResult = {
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
        };
        steps.push(stepEntry);
        completedByTaskId.set(task.id, stepEntry);
      }
    }
  }
  const s3EndMs = Date.now();
  const s3EndIso = new Date(s3EndMs).toISOString();

  // 4. Verificar (+ pruebas y correcciones automáticas antes de entregar)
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

  const remediationOutcome = await runPostVerificationRemediations({
    executor,
    steps,
    tasksById,
    postIssues: initialPostIssues,
    anchorAtmosphere: preCheck.anchorAtmosphere,
    cleanGoal,
    autoResolve: enableRemediation,
    maxPasses: options.maxRemediationPasses ?? 1,
    sessionId: options.sessionId,
    forceFallback: options.forceFallback,
    allowRemoteOffload: options.allowRemoteOffload,
    timeoutMs: options.timeoutMs,
  });

  const finalSteps = remediationOutcome.steps;
  const finalPostIssues = remediationOutcome.postIssues;
  const remediations = remediationOutcome.remediations;
  const incompatibilities = [...preCheck.issues, ...finalPostIssues];
  const resolvedCount = incompatibilities.filter((item) => item.resolved).length;
  const unresolvedConflictsCount = incompatibilities.filter((item) => !item.resolved).length;
  const allStepsVerified = finalSteps.every((s) => s.execution.trace.verification.passed);
  const fallbackStepsCount = finalSteps.filter((s) => s.execution.trace.fallbackUsed).length;

  const preValidations: TitanVerificationCheckItem[] = [
    {
      id: 'coord-pre-specialists',
      name: 'Descomposición y asignación de especialistas',
      passed: preCheck.sanitizedTasks.length > 0 && waves.length > 0,
      detail: `${preCheck.sanitizedTasks.length} especialista(s) en ${waves.length} oleada(s) (complejidad: ${complexity}).`,
    },
    {
      id: 'coord-pre-deps-conflicts',
      name: 'Validación previa de dependencias, ciclos y tono',
      passed: preCheck.issues.every((i) => i.resolved),
      detail:
        preCheck.issues.length === 0
          ? 'Grafo de dependencias e intenciones consistente.'
          : `${preCheck.issues.length} conflicto(s) previos (${preCheck.issues.filter((i) => i.resolved).length} resuelto(s)).`,
    },
  ];

  const postChecks: TitanVerificationCheckItem[] = [
    {
      id: 'coord-post-outputs',
      name: 'Validación técnica de cada entregable departamental',
      passed: allStepsVerified,
      detail: `${finalSteps.filter((s) => s.execution.trace.verification.passed).length}/${finalSteps.length} entregables verificados.`,
    },
    {
      id: 'coord-post-remediation',
      name: 'Pruebas cruzadas y correcciones previas a la entrega',
      passed: finalPostIssues.every((i) => i.resolved),
      detail:
        remediations.length > 0
          ? `Se ejecutaron ${remediations.length} corrección(es) automática(s); ${finalPostIssues.filter((i) => !i.resolved).length} pendientes.`
          : finalPostIssues.length === 0
            ? 'Coherencia cruzada aprobada en la primera verificación.'
            : `${finalPostIssues.length} incompatibilidad(es) posterior(es) pendientes.`,
    },
  ];
  const s4EndMs = Date.now();
  const s4EndIso = new Date(s4EndMs).toISOString();

  // 5. Entregar
  const s5StartMs = s4EndMs;
  const s5StartIso = s4EndIso;
  const departmentsUsed = Array.from(new Set(finalSteps.map((s) => s.department)));
  const coherencePassed = unresolvedConflictsCount === 0 && allStepsVerified;
  const remediatedTaskIds = new Set(remediations.map((r) => r.targetTaskId));

  const specialistAssignments: TitanSpecialistAssignment[] = finalSteps.map((step) => {
    const specialist = getSpecialistForDepartment(step.department);
    return {
      taskId: step.taskId,
      department: step.department,
      specialistId: specialist.specialistId,
      specialistName: specialist.specialistName,
      functionId: step.functionId,
      title: step.title,
      wave: step.wave,
      dependsOn: step.dependsOn,
      roleReason: specialist.roleSummary,
      status: step.execution.status,
      remediated: remediatedTaskIds.has(step.taskId),
      latencyMs: step.execution.trace.latencyMs,
    };
  });

  const deliverablesByDepartment = finalSteps.map((step) => {
    const specialist = getSpecialistForDepartment(step.department);
    return {
      department: step.department,
      specialistName: specialist.specialistName,
      functionId: step.functionId,
      summary: step.execution.output.summaryText,
      verified: step.execution.trace.verification.passed,
    };
  });

  const combinedSummary = deliverablesByDepartment
    .map((d) => `[${d.department} · ${d.specialistName} (${d.functionId})] ${d.summary}`)
    .join('\n');

  const deliverySummary = `Coordinación ${complexity} completada por ${departmentsUsed.length} departamento(s) en ${waves.length} oleada(s); ${remediations.length} corrección(es) aplicada(s); coherencia ${coherencePassed ? 'aprobada' : 'con observaciones'}.`;

  if (options.sessionId && executor.recordDecision) {
    const deliveryDec = executor.recordDecision(options.sessionId, {
      topic: 'coordinacion-entrega-consolidada',
      decision: `${coherencePassed ? 'Entrega verificada' : 'Entrega con observaciones'} · ${departmentsUsed.join(', ')}`,
      reason: deliverySummary,
      stage: 'Entregar',
      source: 'titan-coordinator',
    });
    const alert = deliveryDec?.newAlerts.find((a) => a.kind === 'contradiction');
    if (alert) {
      decisionContradictionsCount += 1;
      planDecisionNotes.push(alert.description);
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
      summary: `Proyecto ${complexity} comprendido; atmósfera "${initialAtmosphere}", ${rawTasks.length} especialista(s) requeridos.`,
      details: rawTasks.map(
        (t) => `${getSpecialistForDepartment(t.department).specialistName} -> ${t.functionId}`
      ),
    },
    {
      stage: 'Planificar',
      order: 2,
      status: preCheck.issues.some((i) => !i.resolved) ? 'warning' : 'completed',
      startedAt: s2StartIso,
      completedAt: s2EndIso,
      latencyMs: Math.max(0, s2EndMs - s2StartMs),
      summary: `Plan topológico en ${waves.length} oleada(s) (concurrencia ${concurrency}); ${preCheck.issues.length} validación(es) previas.`,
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
      summary: `${finalSteps.length} tarea(s) ejecutadas por especialistas (${fallbackStepsCount} en respaldo local).`,
      details: finalSteps.map(
        (s) =>
          `Oleada ${s.wave} · ${s.department} (${s.functionId}): ${s.origin ?? s.execution.status} (${s.execution.trace.latencyMs} ms)`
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
          ? `Verificación aprobada tras ejecutar ${remediations.length} corrección(es) automática(s).`
          : 'Verificación integral aprobada sin incompatibilidades pendientes.'
        : `Verificación completada con ${unresolvedConflictsCount} incompatibilidad(es) sin resolver.`,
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
      details: [`Departamentos consolidados: ${departmentsUsed.join(', ')}`],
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

  executor.recordTrace?.({
    component: 'titan-coordinator',
    action: `coordinateComplexProject(${complexity})`,
    status: !coherencePassed ? 'error' : finalSteps.some((s) => s.execution.trace.fallbackUsed) ? 'fallback' : 'ok',
    latencyMs: Math.max(0, Date.now() - startedAt),
    relatedComponents: departmentsUsed.map((dept) => {
      if (dept === 'mundo-juego') return 'core-one-pice';
      if (dept === 'arte-visual') return 'media-imagenes';
      if (dept === 'audio-musica') return 'media-musica';
      if (dept === 'estudio-canvas') return 'studio-canvas';
      return 'department-planner';
    }),
    detail: deliverySummary,
  });

  return {
    coordinationId: `coord-${Date.now().toString(36)}`,
    goal: cleanGoal,
    complexity,
    targetAtmosphere: preCheck.anchorAtmosphere,
    specialistAssignments,
    departmentsUsed,
    wavesCount: waves.length,
    steps: finalSteps,
    incompatibilities,
    remediations,
    unresolvedConflictsCount,
    coherencePassed,
    cycleStages,
    verificationReport,
    consolidatedDeliverable: {
      headline: `Entrega consolidada (${departmentsUsed.length} departamentos · ${complexity})`,
      deliverablesByDepartment,
      combinedSummary,
    },
    usedFallback: finalSteps.some((s) => s.execution.trace.fallbackUsed),
    totalLatencyMs: Math.max(0, Date.now() - startedAt),
  };
}

/**
 * Ejecuta validación posterior y corrección acotada para rutas directas/combinadas (`routeAndRun`)
 * garantizando que las peticiones complejas también sigan las 5 etapas verificables antes de entregar.
 */
export async function verifyRouteOutputsWithCycle(params: {
  executor: TitanDepartmentExecutor;
  prompt: string;
  selectedFunctions: Array<{ functionId: TitanFunctionId; reason: string }>;
  executions: Array<{ functionId: TitanFunctionId; reason: string; execution: TitanExecutionResult }>;
  s1LatencyMs: number;
  s2LatencyMs: number;
  s3LatencyMs: number;
  startedAt: number;
  sessionId?: string;
  forceFallback?: boolean;
}): Promise<{
  executions: Array<{ functionId: TitanFunctionId; reason: string; execution: TitanExecutionResult }>;
  cycleStages: TitanCycleStageRecord[];
  verificationReport: TitanDetailedVerificationReport;
  remediations: TitanRemediationActionRecord[];
}> {
  const s4StartMs = Date.now();
  const s4StartIso = new Date(s4StartMs).toISOString();
  const anchorAtmosphere = inferAtmosphereFromText(params.prompt);
  const functionToDept: Record<TitanFunctionId, TitanArea> = {
    one_pice: 'mundo-juego',
    crear_imagenes: 'arte-visual',
    crear_musica: 'audio-musica',
    canvas: 'estudio-canvas',
  };

  const stepWrappers: TitanDepartmentStepResult[] = params.executions.map((item, idx) => ({
    taskId: `route-step-${idx + 1}-${item.functionId}`,
    department: functionToDept[item.functionId],
    functionId: item.functionId,
    title: item.reason,
    wave: 1,
    dependsOn: [],
    origin: item.execution.trace.origin,
    execution: item.execution,
  }));

  const tasksById = new Map<string, TitanDepartmentTaskSpec>(
    stepWrappers.map((w) => [
      w.taskId,
      {
        id: w.taskId,
        department: w.department,
        functionId: w.functionId,
        title: w.title,
        dependsOn: [],
        input: {
          prompt: params.prompt,
          sessionId: params.sessionId,
          forceFallback: params.forceFallback,
          source: 'titan-router-remediation',
        } as TitanFunctionInputMap[typeof w.functionId],
      },
    ])
  );

  const postIssues = detectPostPlanIncompatibilities(
    stepWrappers,
    anchorAtmosphere,
    params.prompt
  );

  const remediated = await runPostVerificationRemediations({
    executor: params.executor,
    steps: stepWrappers,
    tasksById,
    postIssues,
    anchorAtmosphere,
    cleanGoal: params.prompt,
    autoResolve: true,
    maxPasses: 1,
    sessionId: params.sessionId,
    forceFallback: params.forceFallback,
  });

  const updatedExecutions = params.executions.map((orig, idx) => ({
    ...orig,
    execution: remediated.steps[idx]?.execution ?? orig.execution,
  }));

  const unresolvedCount = remediated.postIssues.filter((i) => !i.resolved).length;
  const allVerified = updatedExecutions.every((e) => e.execution.trace.verification.passed);
  const overallPassed = unresolvedCount === 0 && allVerified;
  const s4EndMs = Date.now();
  const s4EndIso = new Date(s4EndMs).toISOString();

  const deliverySummary = `Ruta TITÁN (${updatedExecutions.map((e) => e.functionId).join(' + ')}): ${updatedExecutions.length} módulo(s) verificados, ${remediated.remediations.length} corrección(es).`;
  const s5Iso = new Date().toISOString();
  const baseIso = new Date(params.startedAt).toISOString();

  const cycleStages: TitanCycleStageRecord[] = [
    {
      stage: 'Comprender',
      order: 1,
      status: 'completed',
      startedAt: baseIso,
      completedAt: baseIso,
      latencyMs: params.s1LatencyMs,
      summary: `Intención analizada hacia ${params.selectedFunctions.length} función(es) de TITÁN.`,
      details: params.selectedFunctions.map((s) => `${s.functionId}: ${s.reason}`),
    },
    {
      stage: 'Planificar',
      order: 2,
      status: 'completed',
      startedAt: baseIso,
      completedAt: baseIso,
      latencyMs: params.s2LatencyMs,
      summary: `Secuencia de enrutamiento definida (${updatedExecutions.length > 1 ? 'combinada' : 'directa'}).`,
      details: [`Atmósfera detectada: ${anchorAtmosphere}`],
    },
    {
      stage: 'Ejecutar',
      order: 3,
      status: updatedExecutions.some((e) => e.execution.trace.fallbackUsed) ? 'warning' : 'completed',
      startedAt: baseIso,
      completedAt: s4StartIso,
      latencyMs: params.s3LatencyMs,
      summary: `${updatedExecutions.length} ejecución(es) completadas.`,
      details: updatedExecutions.map(
        (e) => `${e.functionId}: ${e.execution.status} (${e.execution.trace.latencyMs} ms)`
      ),
    },
    {
      stage: 'Verificar',
      order: 4,
      status: overallPassed ? 'completed' : 'warning',
      startedAt: s4StartIso,
      completedAt: s4EndIso,
      latencyMs: Math.max(0, s4EndMs - s4StartMs),
      summary: overallPassed
        ? 'Validación de contrato y coherencia cruzada aprobada.'
        : `${unresolvedCount} observación(es) pendientes tras verificación.`,
      details: remediated.remediations.map((r) => `Corrección [${r.functionId}]: ${r.actionTaken}`),
    },
    {
      stage: 'Entregar',
      order: 5,
      status: 'completed',
      startedAt: s4EndIso,
      completedAt: s5Iso,
      latencyMs: 0,
      summary: deliverySummary,
      details: [`Latencia total: ${Math.max(0, Date.now() - params.startedAt)} ms`],
    },
  ];

  const verificationReport: TitanDetailedVerificationReport = {
    cycleCompleted: true,
    overallPassed,
    preValidations: [
      {
        id: 'route-pre-selection',
        name: 'Selección de módulos según intención',
        passed: params.selectedFunctions.length > 0,
        detail: params.selectedFunctions.map((s) => s.functionId).join(', '),
      },
    ],
    postChecks: [
      {
        id: 'route-post-verification',
        name: 'Verificación de salidas y anti-fugas',
        passed: allVerified,
        detail: `${updatedExecutions.filter((e) => e.execution.trace.verification.passed).length}/${updatedExecutions.length} verificados.`,
      },
      {
        id: 'route-post-coherence',
        name: 'Coherencia cruzada y corrección previa a entrega',
        passed: unresolvedCount === 0,
        detail:
          remediated.remediations.length > 0
            ? `${remediated.remediations.length} corrección(es) aplicadas.`
            : 'Sin conflictos detectados.',
      },
    ],
    incompatibilities: {
      detectedCount: remediated.postIssues.length,
      resolvedCount: remediated.postIssues.filter((i) => i.resolved).length,
      unresolvedCount,
      items: remediated.postIssues,
    },
    remediationsCount: remediated.remediations.length,
    remediations: remediated.remediations,
    decisionContradictionsCount: 0,
    deliverySummary,
    verifiedAt: s5Iso,
  };

  return {
    executions: updatedExecutions,
    cycleStages,
    verificationReport,
    remediations: remediated.remediations,
  };
}
