import type { BoardSnapshot, ExecutionMode, TitanInvocationOptions } from '../hybrid-board-module/core/boardTypes.ts';
import {
  detectPostPlanIncompatibilities,
  inferAtmosphereFromText,
  runPostVerificationRemediations,
} from './titanDepartmentPlanner.ts';
import type {
  TitanArea,
  TitanCycleStageRecord,
  TitanDecisionInput,
  TitanDepartmentStepResult,
  TitanDepartmentTaskSpec,
  TitanDetailedVerificationReport,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanIncompatibilityIssue,
  TitanRecordDecisionOutcome,
  TitanVerificationCheckItem,
  TitanWorkflowOptions,
  TitanWorkflowResult,
  TitanWorkflowStepResult,
  TitanWorkflowStepSpec,
} from './titanTypes.ts';

/**
 * FLUJO COORDINADO MULTI-FUNCIÓN DE TITÁN (src/titan/titanWorkflow.ts)
 *
 * Encadena funciones de TITÁN (`one_pice`, `crear_imagenes`, `crear_musica`, `canvas`)
 * pasando contexto útil entre pasos sin contaminar prompts visuales con ruido externo,
 * aprovechando la política híbrida de placa Tier 1 y respaldo local inmediato.
 * Expone explícitamente el ciclo verificable: Comprender -> Planificar -> Ejecutar -> Verificar -> Entregar.
 */

export interface TitanWorkflowExecutor {
  runTitanFunction<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K]
  ): Promise<TitanExecutionResult<K>>;
  runWithBoardPolicy?<K extends TitanFunctionId>(
    functionId: K,
    input: TitanFunctionInputMap[K],
    invokeOpts?: TitanInvocationOptions
  ): Promise<{
    execution: TitanExecutionResult<K>;
    executedIn: ExecutionMode;
    fromCache: boolean;
    usedFallback: boolean;
  }>;
  getBoardSnapshot?: () => BoardSnapshot | undefined;
  recordDecision?: (
    sessionId: string | undefined,
    input: TitanDecisionInput
  ) => TitanRecordDecisionOutcome | undefined;
}

const DEFAULT_LABELS: Record<TitanFunctionId, string> = {
  one_pice: 'Contexto narrativo One Pice',
  crear_imagenes: 'Generación visual por capas',
  crear_musica: 'Composición y audio WAV',
  canvas: 'Consolidación editable en Canvas',
};

const FUNCTION_TO_AREA: Record<TitanFunctionId, TitanArea> = {
  one_pice: 'mundo-juego',
  crear_imagenes: 'arte-visual',
  crear_musica: 'audio-musica',
  canvas: 'estudio-canvas',
};

const WORKFLOW_INTERNAL_LEAK_RE =
  /\b(?:src\/[a-zA-Z0-9_./-]+|examples\/[a-zA-Z0-9_./-]+|server\.ts|titanCore|titanWorkspace|titanDepartmentPlanner|titanMediaAdapters|titanServerMediaAdapters|titanBoardBridge|hybrid-board-module|GEMINI_API_KEY|process\.env|\.env)\b/gi;

function normalizePlain(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function inferDefaultWorkflowSteps(goal: string): TitanWorkflowStepSpec[] {
  const norm = normalizePlain(goal);
  const steps: TitanWorkflowStepSpec[] = [];

  if (
    /\b(one pice|vega|robina|nerea|morgana|beto|choppo|broko|jinbo|tripulacion|poneglifo|siglo vacio|isla)\b/.test(
      norm
    )
  ) {
    steps.push({ functionId: 'one_pice', label: DEFAULT_LABELS.one_pice });
  }

  const wantsImage =
    /\b(imagen|ilustracion|visual|escena|dibujo|dibuja|faro|nave|submarino|marte|piscina|volcan|ciudad|tiburon|tiburones|avion|barco|duelo|paisaje)\b/.test(
      norm
    );
  const wantsMusic =
    /\b(musica|audio|pista|cancion|melodia|ritmo|bpm|jazz|synth|synthwave|piano|bossa|lofi|ambient|soundtrack|banda sonora)\b/.test(
      norm
    );

  if (wantsImage || !wantsMusic) {
    steps.push({ functionId: 'crear_imagenes', label: DEFAULT_LABELS.crear_imagenes });
  }
  if (wantsMusic || !wantsImage) {
    steps.push({ functionId: 'crear_musica', label: DEFAULT_LABELS.crear_musica });
  }

  steps.push({ functionId: 'canvas', label: DEFAULT_LABELS.canvas });
  return steps;
}

function buildStepInput<K extends TitanFunctionId>(
  functionId: K,
  goal: string,
  priorSummaries: string[],
  stepSpec: TitanWorkflowStepSpec<K>,
  options: TitanWorkflowOptions
): { input: TitanFunctionInputMap[K]; contextPassedIn: string } {
  const cleanPrior = priorSummaries.slice(-3).join(' | ').slice(0, 320);
  const contextPassedIn = cleanPrior
    ? `Objetivo: ${goal.slice(0, 140)} · Contexto previo: ${cleanPrior}`
    : `Objetivo inicial: ${goal.slice(0, 200)}`;

  const baseCommon = {
    sessionId: stepSpec.input?.sessionId ?? options.sessionId,
    forceFallback: stepSpec.input?.forceFallback ?? options.forceFallback,
    allowRemoteOffload: stepSpec.input?.allowRemoteOffload ?? options.allowRemoteOffload,
    timeoutMs: stepSpec.input?.timeoutMs ?? options.timeoutMs,
    source: stepSpec.input?.source ?? 'titan-workflow',
  };

  if (functionId === 'one_pice') {
    const custom = (stepSpec.input ?? {}) as Partial<TitanFunctionInputMap['one_pice']>;
    const input: TitanFunctionInputMap['one_pice'] = {
      ...baseCommon,
      ...custom,
      mode: custom.mode ?? 'dialogue',
      prompt: custom.prompt ?? (cleanPrior ? `${goal}. Contexto: ${cleanPrior}` : goal),
    };
    return { input: input as TitanFunctionInputMap[K], contextPassedIn };
  }

  if (functionId === 'crear_imagenes') {
    const custom = (stepSpec.input ?? {}) as Partial<TitanFunctionInputMap['crear_imagenes']>;
    const refNotes = typeof custom.referenceNotes === 'string' ? custom.referenceNotes.trim() : '';
    const input: TitanFunctionInputMap['crear_imagenes'] = {
      ...baseCommon,
      ...custom,
      prompt: custom.prompt ?? goal,
      aspectRatio: custom.aspectRatio ?? '16:9',
      ...(refNotes ? { referenceNotes: refNotes } : {}),
    };
    return { input: input as TitanFunctionInputMap[K], contextPassedIn };
  }

  if (functionId === 'crear_musica') {
    const custom = (stepSpec.input ?? {}) as Partial<TitanFunctionInputMap['crear_musica']>;
    const input: TitanFunctionInputMap['crear_musica'] = {
      ...baseCommon,
      ...custom,
      prompt: custom.prompt ?? goal,
    };
    return { input: input as TitanFunctionInputMap[K], contextPassedIn };
  }

  // `canvas`: consolida objetivo y resúmenes de los pasos previos en bloques editables
  const custom = (stepSpec.input ?? {}) as Partial<TitanFunctionInputMap['canvas']>;
  const consolidatedPrompt = cleanPrior
    ? `${custom.prompt ?? goal}\nResultados integrados: ${cleanPrior}`
    : custom.prompt ?? goal;

  const input: TitanFunctionInputMap['canvas'] = {
    ...baseCommon,
    ...custom,
    mode: custom.mode ?? 'document',
    title: custom.title ?? goal.slice(0, 56),
    prompt: consolidatedPrompt,
  };
  return { input: input as TitanFunctionInputMap[K], contextPassedIn };
}

export async function runCoordinatedWorkflow(
  executor: TitanWorkflowExecutor,
  options: TitanWorkflowOptions
): Promise<TitanWorkflowResult> {
  const startedAt = Date.now();
  const s1StartIso = new Date(startedAt).toISOString();
  const rawGoal = typeof options.goal === 'string' ? options.goal.trim() : '';
  if (!rawGoal) {
    throw new Error('El campo "goal" es obligatorio para ejecutar un flujo coordinado de TITÁN.');
  }

  // Etapa 1: Comprender
  const incompatibilities: TitanIncompatibilityIssue[] = [];
  let cleanGoal = rawGoal;
  if (WORKFLOW_INTERNAL_LEAK_RE.test(cleanGoal)) {
    WORKFLOW_INTERNAL_LEAK_RE.lastIndex = 0;
    cleanGoal = cleanGoal.replace(WORKFLOW_INTERNAL_LEAK_RE, '[recurso interno]');
    incompatibilities.push({
      id: 'wf-inc-goal-leak',
      phase: 'pre',
      severity: 'warning',
      kind: 'internal-leak',
      departments: ['general'],
      description: 'El objetivo del flujo contenía referencias internas no publicables.',
      resolved: true,
      resolutionApplied: 'Se sanitizó el objetivo antes de construir los pasos.',
    });
  }

  const validIds: TitanFunctionId[] = ['one_pice', 'crear_imagenes', 'crear_musica', 'canvas'];
  const rawSteps =
    Array.isArray(options.steps) && options.steps.length > 0
      ? options.steps.filter((s) => s && validIds.includes(s.functionId)).slice(0, 6)
      : inferDefaultWorkflowSteps(cleanGoal);
  const stepsToRun =
    rawSteps.length > 0 ? rawSteps : inferDefaultWorkflowSteps(cleanGoal);
  const s1EndMs = Date.now();
  const s1EndIso = new Date(s1EndMs).toISOString();

  // Etapa 2: Planificar
  const s2StartMs = s1EndMs;
  const s2StartIso = s1EndIso;
  const useBoardPolicy = options.useBoardPolicy !== false && Boolean(executor.runWithBoardPolicy);
  const seenFunctions = new Set<TitanFunctionId>();
  for (const step of stepsToRun) {
    if (seenFunctions.has(step.functionId)) {
      incompatibilities.push({
        id: `wf-inc-dup-${step.functionId}`,
        phase: 'pre',
        severity: 'info',
        kind: 'duplicate-department-task',
        departments: [FUNCTION_TO_AREA[step.functionId]],
        description: `La función ${step.functionId} aparece más de una vez en el flujo.`,
        resolved: true,
        resolutionApplied: 'Se conservó en orden secuencial propagando contexto acumulado.',
      });
    }
    seenFunctions.add(step.functionId);
  }

  let decisionContradictionsCount = 0;
  const decisionNotes: string[] = [];
  if (options.sessionId && executor.recordDecision) {
    const planDecision = executor.recordDecision(options.sessionId, {
      topic: 'flujo-estrategia-ejecucion',
      decision: `${useBoardPolicy ? 'Política híbrida Tier 1' : 'Ejecución directa'} · secuencia: ${stepsToRun.map((s) => s.functionId).join(' -> ')}`,
      reason: `Flujo coordinado para "${cleanGoal.slice(0, 90)}".`,
      stage: 'Planificar',
      source: 'titan-workflow',
    });
    const contradictionAlert = planDecision?.newAlerts.find((a) => a.kind === 'contradiction');
    if (contradictionAlert) {
      decisionContradictionsCount += 1;
      decisionNotes.push(contradictionAlert.description);
    }
  }
  const s2EndMs = Date.now();
  const s2EndIso = new Date(s2EndMs).toISOString();

  // Etapa 3: Ejecutar
  const s3StartMs = s2EndMs;
  const s3StartIso = s2EndIso;
  const priorSummaries: string[] = [];
  const executedSteps: TitanWorkflowStepResult[] = [];

  for (let idx = 0; idx < stepsToRun.length; idx += 1) {
    const spec = stepsToRun[idx];
    const stepId =
      typeof spec.id === 'string' && spec.id.trim()
        ? spec.id.trim()
        : `wf-step-${idx + 1}-${spec.functionId}`;
    const label =
      typeof spec.label === 'string' && spec.label.trim()
        ? spec.label.trim()
        : DEFAULT_LABELS[spec.functionId];

    const { input, contextPassedIn } = buildStepInput(
      spec.functionId,
      cleanGoal,
      priorSummaries,
      spec,
      options
    );

    if (useBoardPolicy && executor.runWithBoardPolicy) {
      const invokeOpts: TitanInvocationOptions | undefined = spec.cacheKey
        ? { cacheKey: spec.cacheKey }
        : undefined;
      const bridged = await executor.runWithBoardPolicy(spec.functionId, input, invokeOpts);
      const origin =
        bridged.execution.trace.origin ??
        bridged.execution.trace.mediaOrigin ??
        (bridged.usedFallback || bridged.execution.trace.fallbackUsed
          ? 'local-fallback'
          : 'remote-adapter');
      executedSteps.push({
        stepId,
        order: idx + 1,
        functionId: spec.functionId,
        label,
        contextPassedIn,
        execution: bridged.execution,
        origin,
        executedIn: bridged.executedIn,
        fromCache: bridged.fromCache,
        usedFallback: bridged.usedFallback,
      });
      priorSummaries.push(`[${spec.functionId}] ${bridged.execution.output.summaryText}`);
    } else {
      const execution = await executor.runTitanFunction(spec.functionId, input);
      const origin =
        execution.trace.origin ??
        execution.trace.mediaOrigin ??
        (execution.trace.fallbackUsed ? 'local-fallback' : 'remote-adapter');
      executedSteps.push({
        stepId,
        order: idx + 1,
        functionId: spec.functionId,
        label,
        contextPassedIn,
        execution,
        origin,
        executedIn: 'local',
        fromCache: false,
        usedFallback: execution.trace.fallbackUsed,
      });
      priorSummaries.push(`[${spec.functionId}] ${execution.output.summaryText}`);
    }
  }
  const s3EndMs = Date.now();
  const s3EndIso = new Date(s3EndMs).toISOString();

  // Etapa 4: Verificar (+ detección cruzada y correcciones acotadas)
  const s4StartMs = s3EndMs;
  const s4StartIso = s3EndIso;
  const anchorAtmosphere = inferAtmosphereFromText(cleanGoal);
  const deptStepsForCheck: TitanDepartmentStepResult[] = executedSteps.map((s) => ({
    taskId: s.stepId,
    department: FUNCTION_TO_AREA[s.functionId],
    functionId: s.functionId,
    title: s.label,
    wave: 1,
    dependsOn: [],
    origin: s.origin,
    execution: s.execution,
  }));
  const tasksById = new Map<string, TitanDepartmentTaskSpec>(
    deptStepsForCheck.map((wrapper, idx) => {
      const customPrompt =
        typeof stepsToRun[idx]?.input?.prompt === 'string'
          ? stepsToRun[idx].input!.prompt!
          : cleanGoal;
      return [
        wrapper.taskId,
        {
          id: wrapper.taskId,
          department: wrapper.department,
          functionId: wrapper.functionId,
          title: wrapper.title,
          dependsOn: [],
          input: {
            ...(stepsToRun[idx]?.input ?? {}),
            prompt: customPrompt,
            sessionId: options.sessionId,
            forceFallback: stepsToRun[idx]?.input?.forceFallback ?? options.forceFallback,
          } as TitanFunctionInputMap[typeof wrapper.functionId],
        },
      ];
    })
  );
  const taskPrompts = new Map<string, string>(
    Array.from(tasksById.entries()).map(([id, spec]) => [
      id,
      typeof (spec.input as { prompt?: unknown }).prompt === 'string'
        ? String((spec.input as { prompt?: string }).prompt)
        : cleanGoal,
    ])
  );
  const initialPostIssues = detectPostPlanIncompatibilities(
    deptStepsForCheck,
    anchorAtmosphere,
    cleanGoal,
    taskPrompts
  );
  const remediationOutcome = await runPostVerificationRemediations({
    executor,
    steps: deptStepsForCheck,
    tasksById,
    postIssues: initialPostIssues,
    anchorAtmosphere,
    cleanGoal,
    autoResolve: true,
    maxPasses: 1,
    sessionId: options.sessionId,
    forceFallback: options.forceFallback,
    allowRemoteOffload: options.allowRemoteOffload,
    timeoutMs: options.timeoutMs,
  });

  const finalExecutedSteps: TitanWorkflowStepResult[] = executedSteps.map((orig, idx) => {
    const remediatedStep = remediationOutcome.steps[idx];
    if (!remediatedStep || remediatedStep.execution === orig.execution) {
      return orig;
    }
    return {
      ...orig,
      execution: remediatedStep.execution,
      origin: remediatedStep.origin ?? orig.origin,
      usedFallback: remediatedStep.execution.trace.fallbackUsed,
    };
  });

  for (const postIssue of remediationOutcome.postIssues) {
    incompatibilities.push(postIssue);
  }
  const remediations = remediationOutcome.remediations;

  const verificationPassed = finalExecutedSteps.every((s) => s.execution.trace.verification.passed);
  const contextPropagationOk =
    finalExecutedSteps.length <= 1 ||
    finalExecutedSteps.slice(1).every((s) => s.contextPassedIn.includes('Contexto previo:'));

  const preValidations: TitanVerificationCheckItem[] = [
    {
      id: 'wf-pre-steps',
      name: 'Selección válida de funciones del flujo',
      passed: stepsToRun.length > 0 && stepsToRun.length <= 6,
      detail: `${stepsToRun.length} paso(s) planificados: ${stepsToRun.map((s) => s.functionId).join(', ')}.`,
    },
    {
      id: 'wf-pre-sanitization',
      name: 'Higiene anti-fugas del objetivo',
      passed: incompatibilities.filter((i) => i.phase === 'pre' && !i.resolved).length === 0,
      detail:
        incompatibilities.some((i) => i.kind === 'internal-leak')
          ? 'Referencia interna detectada y limpiada preventivamente.'
          : 'Entrada libre de rutas o secretos internos.',
    },
  ];

  const postChecks: TitanVerificationCheckItem[] = [
    {
      id: 'wf-post-verification',
      name: 'Trazas verificadas en cada paso',
      passed: verificationPassed,
      detail: `${finalExecutedSteps.filter((s) => s.execution.trace.verification.passed).length}/${finalExecutedSteps.length} paso(s) verificados.`,
    },
    {
      id: 'wf-post-context',
      name: 'Propagación de contexto acumulado entre pasos',
      passed: contextPropagationOk,
      detail:
        finalExecutedSteps.length > 1
          ? contextPropagationOk
            ? 'Contexto previo propagado correctamente hacia los pasos finales.'
            : 'No todos los pasos posteriores recibieron contexto previo.'
          : 'Flujo de un único paso (sin propagación requerida).',
    },
  ];
  const s4EndMs = Date.now();
  const s4EndIso = new Date(s4EndMs).toISOString();

  // Etapa 5: Entregar
  const s5StartMs = s4EndMs;
  const s5StartIso = s4EndIso;
  const finalSummary = finalExecutedSteps
    .map((s) => `${s.order}. [${s.functionId}] ${s.execution.output.summaryText}`)
    .join('\n');
  const unresolvedCount = incompatibilities.filter((i) => !i.resolved).length;
  const resolvedCount = incompatibilities.filter((i) => i.resolved).length;
  const usedFallback = finalExecutedSteps.some((s) => s.usedFallback || s.execution.trace.fallbackUsed);
  const deliverySummary = `Flujo coordinado completado: ${finalExecutedSteps.length} paso(s) (${finalExecutedSteps.map((s) => s.functionId).join(' -> ')}), verificación ${verificationPassed ? 'aprobada' : 'con observaciones'}.`;

  if (options.sessionId && executor.recordDecision) {
    const deliveryDecision = executor.recordDecision(options.sessionId, {
      topic: 'flujo-entrega-final',
      decision: `${verificationPassed ? 'Flujo aprobado' : 'Flujo con alertas'} (${finalExecutedSteps.length} pasos)`,
      reason: deliverySummary,
      stage: 'Entregar',
      source: 'titan-workflow',
    });
    const contradictionAlert = deliveryDecision?.newAlerts.find((a) => a.kind === 'contradiction');
    if (contradictionAlert) {
      decisionContradictionsCount += 1;
      decisionNotes.push(contradictionAlert.description);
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
      summary: `Objetivo comprendido y mapeado a ${stepsToRun.length} función(es) de TITÁN.`,
      details: stepsToRun.map((s, idx) => `${idx + 1}. ${s.functionId} (${s.label ?? DEFAULT_LABELS[s.functionId]})`),
    },
    {
      stage: 'Planificar',
      order: 2,
      status: 'completed',
      startedAt: s2StartIso,
      completedAt: s2EndIso,
      latencyMs: Math.max(0, s2EndMs - s2StartMs),
      summary: `Estrategia definida (${useBoardPolicy ? 'con política híbrida Tier 1' : 'ejecución directa'}).`,
      details: [`Secuencia: ${stepsToRun.map((s) => s.functionId).join(' -> ')}`, ...decisionNotes],
    },
    {
      stage: 'Ejecutar',
      order: 3,
      status: usedFallback ? 'warning' : 'completed',
      startedAt: s3StartIso,
      completedAt: s3EndIso,
      latencyMs: Math.max(0, s3EndMs - s3StartMs),
      summary: `${finalExecutedSteps.length} paso(s) ejecutados secuencialmente con aislamiento visual.`,
      details: finalExecutedSteps.map(
        (s) => `${s.order}. ${s.functionId}: ${s.origin ?? 'local'} (${s.execution.trace.latencyMs} ms)`
      ),
    },
    {
      stage: 'Verificar',
      order: 4,
      status: verificationPassed && unresolvedCount === 0 ? 'completed' : 'warning',
      startedAt: s4StartIso,
      completedAt: s4EndIso,
      latencyMs: Math.max(0, s4EndMs - s4StartMs),
      summary:
        verificationPassed && unresolvedCount === 0
          ? remediations.length > 0
            ? `Verificación aprobada tras ${remediations.length} corrección(es) automática(s).`
            : 'Todas las salidas y propagación de contexto pasaron la verificación.'
          : 'Se detectaron observaciones durante la verificación posterior.',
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
      details: [`Latencia total: ${Math.max(0, s5EndMs - startedAt)} ms`],
    },
  ];

  const verificationReport: TitanDetailedVerificationReport = {
    cycleCompleted: true,
    overallPassed: verificationPassed && contextPropagationOk && unresolvedCount === 0,
    preValidations,
    postChecks,
    incompatibilities: {
      detectedCount: incompatibilities.length,
      resolvedCount,
      unresolvedCount,
      items: incompatibilities,
    },
    remediationsCount: remediations.length,
    remediations,
    decisionContradictionsCount,
    deliverySummary,
    verifiedAt: s5EndIso,
  };

  return {
    workflowId: `wf-${Date.now().toString(36)}`,
    goal: cleanGoal,
    sessionId: options.sessionId,
    steps: finalExecutedSteps,
    incompatibilities,
    remediations,
    cycleStages,
    verificationReport,
    finalSummary,
    verificationPassed,
    usedFallback,
    boardSnapshot: executor.getBoardSnapshot?.(),
    totalLatencyMs: Math.max(0, Date.now() - startedAt),
  };
}
