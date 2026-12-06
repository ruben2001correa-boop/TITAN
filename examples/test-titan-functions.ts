import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createDecisionMemoryEngine } from '../src/core/decisionMemory.ts';
import { validateDialogueReply } from '../src/core/hallucinationGuard.ts';
import { runReasoningChain } from '../src/core/reasoningChain.ts';
import type { NormalizedDialogueContext } from '../src/core/dialogueTypes.ts';
import {
  createServerTitanMediaAdapters,
  runLocalLoopbackImageAdapter,
  runLocalLoopbackMusicAdapter,
} from '../src/server/titanServerMediaAdapters.ts';
import {
  buildGeneralChatFallbackReply,
  runTitanGeneralChat,
  shouldExposeChatSources,
  stripUnsolicitedSourceBlocks,
} from '../src/server/titanGeneralChat.ts';
import type { TitanDeliberationConsultResult } from '../src/titan/titanTypes.ts';
import {
  buildJinaReaderUrl,
  createTitanSearchService,
  parseDuckDuckGoHtml,
  parseJinaReaderText,
} from '../src/server/titanSearchService.ts';
import { createTitanModerateLearningEngine } from '../src/titan/titanDeliberation.ts';
import {
  askTitan,
  classifyTitanPromptIntent,
  coordinateTitanProject,
  createTitanCore,
  getTitanPerformanceMetrics,
  listTitanFunctions,
  planTitanDepartments,
  runTitanFunction,
  runTitanWorkflow,
  verifyTitanOutput,
} from '../src/titan/titanCore.ts';
import { createTitanBoardBridge } from '../src/titan/titanBoardBridge.ts';
import { TITAN_FUNCTION_CATEGORIES } from '../src/titan/titanFunctions.ts';
import {
  createTitanLabFindingsRegistry,
  runTitanCoordinationRegressionProbe,
  runTitanLabFollowUp,
  runTitanLabSuite,
} from '../src/titan/titanLab.ts';
import {
  createCustomImageAdapter,
  createCustomMusicAdapter,
  createHttpImageAdapter,
  createHttpMusicAdapter,
  executeImageWithFallback,
  isApprovedLoopbackMediaAdapterUrl,
  isSafeAdapterEndpointUrl,
} from '../src/titan/titanMediaAdapters.ts';
import {
  buildDynamicEntitySilhouette,
  composeMusicTimeline,
  composeOpenScene,
  expandCoherentVisualPlan,
  MAX_SVG_PRIMITIVES,
  readMusicAxes,
  readVisualAxes,
} from '../src/titan/titanMediaSynth.ts';

/**
 * PRUEBA EN CONSOLA — NÚCLEO TITÁN Y SUS 4 FUNCIONES
 * (one_pice + crear_imagenes + crear_musica + canvas)
 *
 * Ejecutar con:
 *   npm run test:titan
 */

async function runTitanConsoleSuite() {
  console.log('=== PRUEBA TITÁN: REGISTRO UNIFORME, ENRUTAMIENTO Y RESPALDO LOCAL ===\n');

  // 1. Verificar catálogo de funciones registradas en TITÁN
  const registered = listTitanFunctions();
  const registeredIds = registered.map((f) => f.id);
  assert.deepEqual(registeredIds, ['one_pice', 'crear_imagenes', 'crear_musica', 'canvas']);
  console.log(
    `1) Funciones registradas en TITÁN (${registered.length}): ${registered
      .map((f) => `${f.displayName} [${f.id}]`)
      .join(' | ')}\n`
  );

  // 2. Invocación uniforme con `runTitanFunction(functionId, input)`
  const sessionId = 'titan-demo:sesion-1';

  const onePiceDialogue = await runTitanFunction('one_pice', {
    sessionId,
    mode: 'dialogue',
    dialogue: {
      botId: 'robina',
      message: '¿Qué pista dejan los poneglifos sobre el Siglo Vacío?',
      sceneState: { island: 'Ruinas del Sur', weather: 'bruma cálida', dangerLevel: 'medio' },
    },
  });
  assert.equal(onePiceDialogue.functionId, 'one_pice');
  assert.equal(onePiceDialogue.output.kind, 'one_pice');
  assert.equal(onePiceDialogue.trace.verification.passed, true);
  assert.ok(onePiceDialogue.output.dialogueResult?.reply.length);

  const onePiceScene = await runTitanFunction('one_pice', {
    sessionId,
    mode: 'coordinate',
    coordination: {
      message: '¡Tormenta eléctrica y patrulla cerrando el puerto!',
      candidates: [
        'vega',
        'nerea',
        { botId: 'armero-muelle', botName: 'Maese Tobías', subjectType: 'island-npc', npcRole: 'armero' },
      ],
      sceneState: { island: 'Arrecife Negro', weather: 'tormenta eléctrica', dangerLevel: 'alto' },
    },
  });
  assert.equal(onePiceScene.output.mode, 'coordinate');
  assert.ok(onePiceScene.output.coordinationResult?.leadAgent.botName);

  const imageResult = await runTitanFunction('crear_imagenes', {
    sessionId,
    prompt: 'Faro minimalista sobre acantilado iluminado al atardecer',
    action: 'create',
    aspectRatio: '16:9',
  });
  assert.equal(imageResult.functionId, 'crear_imagenes');
  assert.equal(imageResult.output.spec.aspectRatio, '16:9');
  assert.ok(imageResult.output.spec.visualPrompt.includes('Faro minimalista'));
  assert.equal(imageResult.output.generatedImage.mimeType, 'image/svg+xml');
  assert.equal(
    imageResult.output.generatedImage.dataUrl.startsWith('data:image/svg+xml;charset=utf-8,'),
    true
  );
  assert.equal(
    decodeURIComponent(imageResult.output.generatedImage.dataUrl).includes('<svg'),
    true
  );
  assert.equal(imageResult.output.generatedImage.width, 800);
  assert.equal(imageResult.output.generatedImage.height, 450);

  const musicResult = await runTitanFunction('crear_musica', {
    sessionId,
    prompt: 'Melodía ambiental synth cálida con piano suave',
    bpm: 132,
    durationSec: 60,
  });
  assert.equal(musicResult.functionId, 'crear_musica');
  assert.equal(musicResult.output.spec.bpm, 132);
  assert.equal(musicResult.output.spec.sections.length, 4);
  assert.equal(musicResult.output.generatedAudio.mimeType, 'audio/wav');
  assert.equal(
    musicResult.output.generatedAudio.dataUrl.startsWith('data:audio/wav;base64,'),
    true
  );
  assert.ok(musicResult.output.generatedAudio.noteSequence.length >= 8);
  const wavBase64 = musicResult.output.generatedAudio.dataUrl.replace('data:audio/wav;base64,', '');
  const wavBuffer = Buffer.from(wavBase64, 'base64');
  assert.equal(wavBuffer.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuffer.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.ok(wavBuffer.byteLength > 44);

  const canvasResult = await runTitanFunction('canvas', {
    sessionId,
    mode: 'slides',
    title: 'Hoja de Ruta de Diseño',
    prompt: 'Armar diapositivas de resumen técnico y próximos pasos',
  });
  assert.equal(canvasResult.functionId, 'canvas');
  assert.equal(canvasResult.output.artifact.mode, 'slides');
  assert.equal(canvasResult.output.artifact.blocks.length, 3);

  console.log('2) Invocación uniforme `runTitanFunction` completada:');
  console.log(`   - one_pice (diálogo): ${onePiceDialogue.output.summaryText}`);
  console.log(`   - one_pice (escena):  ${onePiceScene.output.summaryText}`);
  console.log(
    `   - crear_imagenes:     ${imageResult.output.summaryText} [SVG ${imageResult.output.generatedImage.width}x${imageResult.output.generatedImage.height}]`
  );
  console.log(
    `   - crear_musica:       ${musicResult.output.summaryText} [WAV ${wavBuffer.byteLength} bytes, ${musicResult.output.generatedAudio.noteSequence.length} notas]`
  );
  console.log(`   - canvas:             ${canvasResult.output.summaryText}\n`);

  // 3. Enrutamiento simple y combinado del cerebro de TITÁN (`askTitan`)
  const singleRoute = await askTitan({
    prompt: 'Compón una melodía acústica suave para descansar en el puerto.',
    allowMultiFunction: false,
  });
  assert.equal(singleRoute.mode, 'single');
  assert.deepEqual(singleRoute.selectedFunctions, ['crear_musica']);

  const combinedRoute = await askTitan({
    sessionId: 'titan-demo:combinado',
    prompt:
      'Habla con Vega en One Pice sobre la tormenta, crea una imagen de la escena, compón música épica y prepara unas diapositivas en canvas.',
  });
  assert.equal(combinedRoute.mode, 'combined');
  assert.equal(combinedRoute.selectedFunctions.includes('one_pice'), true);
  assert.equal(combinedRoute.selectedFunctions.includes('crear_imagenes'), true);
  assert.equal(combinedRoute.selectedFunctions.includes('crear_musica'), true);
  assert.equal(combinedRoute.selectedFunctions.includes('canvas'), true);
  assert.equal(combinedRoute.verificationPassed, true);

  console.log('3) Enrutamiento inteligente de TITÁN:');
  console.log(`   - Simple:    ${singleRoute.selectedFunctions.join(', ')}`);
  console.log(
    `   - Combinado: ${combinedRoute.selectedFunctions.join(' -> ')} (${combinedRoute.totalLatencyMs} ms)\n`
  );

  // 4. Memoria de workspace privada y coordinación por áreas
  const titan = createTitanCore({
    workspaceOptions: { maxEntriesPerSession: 8 },
  });

  const areaPlan = await titan.coordinateByArea(
    [
      {
        functionId: 'one_pice',
        input: { prompt: 'Nerea revisa la corriente del norte', botId: 'nerea', sessionId: 'titan-area:1' },
      },
      {
        functionId: 'crear_imagenes',
        input: { prompt: 'Mapa iluminado de corrientes del archipiélago', sessionId: 'titan-area:1' },
      },
      {
        functionId: 'canvas',
        input: { mode: 'code', prompt: 'Programar helper de rumbo seguro', sessionId: 'titan-area:1' },
      },
    ],
    { sessionId: 'titan-area:1', concurrencyLimit: 2 }
  );
  assert.equal(areaPlan.totalTasks, 3);
  assert.equal(areaPlan.completedCount, 3);

  const snapshot = titan.getWorkspaceSnapshot('titan-area:1');
  assert.ok(snapshot && snapshot.entriesCount === 3);
  assert.ok(snapshot.areasTouched.includes('mundo-juego'));
  assert.ok(snapshot.areasTouched.includes('arte-visual'));
  assert.ok(snapshot.areasTouched.includes('estudio-canvas'));

  console.log('4) Memoria de sesión y coordinación por áreas:');
  console.log(`   - Áreas activas: ${snapshot.areasTouched.join(', ')} (${snapshot.entriesCount} registros)`);
  console.log(`   - Nota compartida: ${snapshot.sharedContextNote?.slice(0, 140)}...\n`);

  // 5. Respaldo local ante fallo/timeout + verificación anti-fugas internas
  const resilientTitan = createTitanCore({
    defaultTimeoutMs: 120,
    externalEnhancer: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      throw new Error('Adaptador externo no disponible');
    },
    onePiceOptions: {
      timeoutMs: 120,
      externalModel: async () => {
        throw new Error('Modelo externo desconectado');
      },
    },
  });

  const recoveredImage = await resilientTitan.runTitanFunction('crear_imagenes', {
    prompt: 'Faro costero bajo lluvia nocturna',
  });
  assert.equal(recoveredImage.status, 'fallback');
  assert.equal(recoveredImage.trace.fallbackUsed, true);
  assert.ok(recoveredImage.output.spec.visualPrompt.includes('Faro costero'));

  const recoveredOnePice = await resilientTitan.runTitanFunction('one_pice', {
    prompt: '¿Qué rumbo tomamos hoy?',
    botId: 'jinbo',
  });
  assert.equal(recoveredOnePice.status, 'fallback');
  assert.equal(recoveredOnePice.trace.fallbackUsed, true);

  const leakCheck = verifyTitanOutput('canvas', {
    kind: 'canvas',
    summaryText: 'Revisa src/titan/titanCore.ts y GEMINI_API_KEY antes de seguir.',
    artifact: {
      mode: 'document',
      title: 'Nota',
      summary: 'Nota',
      blocks: [{ heading: '1', kind: 'section', content: 'Texto limpio' }],
    },
  });
  assert.equal(leakCheck.report.sanitized, true);
  assert.equal(leakCheck.output.summaryText.includes('GEMINI_API_KEY'), false);

  console.log('5) Respaldo local ante fallo/timeout y sanitización verificados OK:');
  console.log(`   - Imagen recuperada: ${recoveredImage.output.summaryText}`);
  console.log(`   - One Pice recuperado: ${recoveredOnePice.output.summaryText}`);
  console.log(`   - Resumen sanitizado: ${leakCheck.output.summaryText}\n`);

  // 6. Laboratorio aislado (`titanLab`) + métricas de rendimiento (`getPerformanceMetrics`)
  const entriesBeforeLab = titan.getWorkspaceSnapshot('titan-area:1')?.entriesCount ?? 0;
  const labReport = await runTitanLabSuite({
    titanCore: titan,
    forceFallback: true,
    timeoutMs: 1500,
  });
  assert.equal(labReport.isolatedMemory, true);
  assert.equal(labReport.totalCases, 4);
  assert.equal(labReport.passedCases, 4);
  assert.equal(labReport.failedCases, 0);
  assert.equal(labReport.fallbackUsedCount, 4);

  // Confirma que el laboratorio NO contaminó la sesión normal existente
  const entriesAfterLab = titan.getWorkspaceSnapshot('titan-area:1')?.entriesCount ?? 0;
  assert.equal(entriesAfterLab, entriesBeforeLab);

  // Verifica timeout corto en laboratorio sobre núcleo resiliente
  const resilientLab = await runTitanLabSuite({
    titanCore: resilientTitan,
    functionFilter: ['crear_imagenes', 'crear_musica'],
    forceFallback: false,
    timeoutMs: 80,
  });
  assert.equal(resilientLab.passedCases, 2);
  assert.equal(resilientLab.fallbackUsedCount, 2);

  // Métricas acumuladas en núcleo `titan` y en instancia compartida
  const titanMetrics = titan.getPerformanceMetrics();
  assert.equal(titanMetrics.system, 'TITÁN');
  assert.ok(titanMetrics.totalRuns >= 7);
  assert.ok(titanMetrics.byFunction.one_pice.runsCount >= 2);
  assert.ok(titanMetrics.byFunction.crear_imagenes.runsCount >= 2);
  assert.ok(titanMetrics.byFunction.crear_musica.runsCount >= 1);
  assert.ok(titanMetrics.byFunction.canvas.runsCount >= 2);
  assert.ok(titanMetrics.maxLatencyMs >= 0);

  const sharedMetrics = getTitanPerformanceMetrics();
  assert.ok(sharedMetrics.totalRuns >= 6);

  console.log('6) Laboratorio aislado y métricas de rendimiento verificados OK:');
  console.log(
    `   - Lab principal: ${labReport.passedCases}/${labReport.totalCases} pasados, avg=${labReport.avgLatencyMs} ms, max=${labReport.maxLatencyMs} ms, sesión intacta=${entriesAfterLab === entriesBeforeLab}`
  );
  console.log(
    `   - Métricas núcleo: totalRuns=${titanMetrics.totalRuns}, fallbacks=${titanMetrics.totalFallbacks}, avg=${titanMetrics.avgLatencyMs} ms, max=${titanMetrics.maxLatencyMs} ms\n`
  );

  // 7. Planificación por departamentos (general sin One Pice y mixta con One Pice) e incompatibilidades
  const generalDeptPlan = await titan.planByDepartments(
    'Ilustración de faro iluminado al atardecer, melodía ambiental synth y resumen en canvas.',
    {
      sessionId: 'titan-plan:general',
      forceFallback: true,
      concurrencyLimit: 2,
    }
  );
  assert.equal(generalDeptPlan.departmentsUsed.includes('mundo-juego'), false);
  assert.equal(generalDeptPlan.departmentsUsed.includes('arte-visual'), true);
  assert.equal(generalDeptPlan.departmentsUsed.includes('audio-musica'), true);
  assert.equal(generalDeptPlan.departmentsUsed.includes('estudio-canvas'), true);
  assert.equal(generalDeptPlan.coherencePassed, true);

  const multiDeptPlan = await titan.planByDepartments(
    'Vega dirige la defensa del barco bajo tormenta, crea una imagen de la escena, compón música de batalla y prepara diapositivas en canvas.',
    {
      sessionId: 'titan-plan:1',
      forceFallback: true,
      concurrencyLimit: 2,
    }
  );
  assert.ok(multiDeptPlan.wavesCount >= 3);
  assert.equal(multiDeptPlan.departmentsUsed.includes('mundo-juego'), true);
  assert.equal(multiDeptPlan.departmentsUsed.includes('arte-visual'), true);
  assert.equal(multiDeptPlan.departmentsUsed.includes('audio-musica'), true);
  assert.equal(multiDeptPlan.departmentsUsed.includes('estudio-canvas'), true);
  assert.equal(multiDeptPlan.coherencePassed, true);
  assert.equal(multiDeptPlan.usedFallback, true);
  assert.equal(multiDeptPlan.targetAtmosphere, 'tormenta');

  const conflictingCustomTasks = [
    {
      id: 't-world',
      department: 'mundo-juego' as const,
      functionId: 'one_pice' as const,
      title: 'Escena de tormenta en alta mar',
      dependsOn: [],
      atmosphereHint: 'tormenta' as const,
      input: {
        mode: 'dialogue' as const,
        dialogue: { botId: 'vega', message: 'Tormenta eléctrica y patrulla marina cerrando el canal.' },
      },
    },
    {
      id: 't-music-calm',
      department: 'audio-musica' as const,
      functionId: 'crear_musica' as const,
      title: 'Música tranquila de puerto',
      dependsOn: ['t-world'],
      atmosphereHint: 'calma' as const,
      input: {
        prompt: 'Melodía acústica calma total para descansar',
        bpm: 75,
        mood: 'sereno',
      },
    },
    {
      id: 't-music-dup',
      department: 'audio-musica' as const,
      functionId: 'crear_musica' as const,
      title: 'Segunda pista duplicada de audio',
      dependsOn: ['t-world'],
      atmosphereHint: 'tormenta' as const,
      input: {
        prompt: 'Ritmo de tormenta en cubierta',
        bpm: 130,
      },
    },
    {
      id: 't-canvas-dep',
      department: 'estudio-canvas' as const,
      functionId: 'canvas' as const,
      title: 'Plan de acción final',
      dependsOn: ['dep-inexistente'],
      input: {
        mode: 'document' as const,
        title: 'Plan de Acción',
        prompt: 'Resumen breve del despliegue por áreas',
      },
    },
  ];

  // 7a. Modo advertencia sin autocorrección (`autoResolveIncompatibilities: false`)
  const warningPlan = await planTitanDepartments('Escena naval bajo tormenta', {
    sessionId: 'titan-plan:warn',
    forceFallback: true,
    autoResolveIncompatibilities: false,
    customTasks: conflictingCustomTasks,
  });
  assert.ok(warningPlan.incompatibilities.length >= 3);
  assert.ok(warningPlan.unresolvedConflictsCount >= 3);
  assert.equal(warningPlan.coherencePassed, false);
  const issueKinds = warningPlan.incompatibilities.map((i) => i.kind);
  assert.equal(issueKinds.includes('atmosphere-conflict'), true);
  assert.equal(
    issueKinds.includes('contradictory-department-task') ||
      issueKinds.includes('duplicate-department-task'),
    true
  );
  assert.equal(issueKinds.includes('missing-dependency'), true);

  // 7b. Modo con autocorrección (`autoResolveIncompatibilities: true`)
  const resolvedPlan = await planTitanDepartments('Escena naval bajo tormenta', {
    sessionId: 'titan-plan:resolved',
    forceFallback: true,
    autoResolveIncompatibilities: true,
    customTasks: conflictingCustomTasks,
  });
  assert.ok(resolvedPlan.incompatibilities.length >= 3);
  assert.equal(resolvedPlan.unresolvedConflictsCount, 0);
  assert.equal(resolvedPlan.coherencePassed, true);
  assert.equal(resolvedPlan.incompatibilities.every((i) => i.resolved), true);
  const resolvedMusicStep = resolvedPlan.steps.find((s) => s.functionId === 'crear_musica');
  assert.ok(resolvedMusicStep && resolvedMusicStep.execution.output.kind === 'crear_musica');
  assert.ok(resolvedMusicStep.execution.output.spec.bpm >= 115);

  console.log('7) Planificación por departamentos y detector de incompatibilidades OK:');
  console.log(
    `   - Multi-depto: ${multiDeptPlan.departmentsUsed.join(', ')} en ${multiDeptPlan.wavesCount} oleadas (${multiDeptPlan.totalLatencyMs} ms)`
  );
  console.log(
    `   - Conflictos detectados (sin resolver): ${warningPlan.incompatibilities.length} (${warningPlan.unresolvedConflictsCount} pendientes)`
  );
  console.log(
    `   - Conflictos autocorregidos: ${resolvedPlan.incompatibilities.length} resueltos, coherencia=${resolvedPlan.coherencePassed}, BPM final=${resolvedMusicStep.execution.output.spec.bpm}\n`
  );

  // 8. Variedad visual real, variedad musical real y planificación libre sin colisiones
  const variedImages = await Promise.all([
    runTitanFunction('crear_imagenes', {
      prompt: 'Duelo de piratas con sables y chispas entre olas agitadas',
      aspectRatio: '16:9',
      forceFallback: true,
    }),
    runTitanFunction('crear_imagenes', {
      prompt: 'Volcán en erupción sobre isla con arrecife al anochecer',
      aspectRatio: '16:9',
      forceFallback: true,
    }),
    runTitanFunction('crear_imagenes', {
      prompt: 'Ciudad futurista nocturna con rascacielos y luces de neón',
      aspectRatio: '4:3',
      forceFallback: true,
    }),
    runTitanFunction('crear_imagenes', {
      prompt: 'Geometría abstracta de prismas y ondas de energía',
      aspectRatio: '1:1',
      forceFallback: true,
    }),
  ]);
  const motifs = variedImages.map((r) => r.output.generatedImage.sceneMotif);
  const svgUrls = new Set(variedImages.map((r) => r.output.generatedImage.dataUrl));
  assert.deepEqual(motifs, ['combat-duel', 'volcano-island', 'city-lights', 'abstract-dynamic']);
  assert.equal(svgUrls.size, 4);

  const variedMusic = await Promise.all([
    runTitanFunction('crear_musica', {
      prompt: 'Tema épico de batalla con percusión intensa y cuerdas',
      forceFallback: true,
    }),
    runTitanFunction('crear_musica', {
      prompt: 'Pista synthwave nocturna con arpegiador y pulso electrónico',
      forceFallback: true,
    }),
    runTitanFunction('crear_musica', {
      prompt: 'Melodía ambiental calmo con piano suave para descansar',
      forceFallback: true,
    }),
    runTitanFunction('crear_musica', {
      prompt: 'Tema folk acústico alegre con violín y guitarra de viaje',
      forceFallback: true,
    }),
  ]);
  const musicProfiles = variedMusic.map((r) => r.output.generatedAudio.styleProfile);
  const musicDataUrls = new Set(variedMusic.map((r) => r.output.generatedAudio.dataUrl));
  assert.deepEqual(musicProfiles, [
    'battle-action',
    'synth-pulse',
    'calm-ambient',
    'folk-voyage',
  ]);
  assert.equal(musicDataUrls.size, 4);

  // Planificación libre sin palabras clave específicas ni colisiones
  const arbitraryFreePlan = await planTitanDepartments(
    'Organizar logística trimestral de talleres creativos comunitarios',
    { sessionId: 'titan-plan:free-arbitrary', forceFallback: true }
  );
  assert.equal(arbitraryFreePlan.departmentsUsed.includes('estudio-canvas'), true);
  assert.equal(arbitraryFreePlan.coherencePassed, true);

  // Detección automática de choque de tono directamente desde texto libre
  const mixedTextWarn = await planTitanDepartments(
    'Ilustración de volcán en erupción bajo tormenta con música tranquila de descanso y plan en canvas',
    {
      sessionId: 'titan-plan:free-clash',
      forceFallback: true,
      autoResolveIncompatibilities: false,
    }
  );
  assert.ok(mixedTextWarn.incompatibilities.some((i) => i.kind === 'atmosphere-conflict'));
  assert.equal(mixedTextWarn.coherencePassed, false);

  const mixedTextFixed = await planTitanDepartments(
    'Ilustración de volcán en erupción bajo tormenta con música tranquila de descanso y plan en canvas',
    {
      sessionId: 'titan-plan:free-fixed',
      forceFallback: true,
      autoResolveIncompatibilities: true,
    }
  );
  assert.equal(mixedTextFixed.coherencePassed, true);
  assert.equal(mixedTextFixed.unresolvedConflictsCount, 0);

  // Ciclo mutuo de dependencias A -> B -> A resuelto de forma segura
  const cyclicPlan = await planTitanDepartments('Coordinación cíclica segura', {
    sessionId: 'titan-plan:cycle',
    forceFallback: true,
    autoResolveIncompatibilities: true,
    customTasks: [
      {
        id: 'cyc-a',
        department: 'arte-visual',
        functionId: 'crear_imagenes',
        title: 'Imagen A',
        dependsOn: ['cyc-b'],
        input: { prompt: 'Duelo de piratas con sables', aspectRatio: '16:9' },
      },
      {
        id: 'cyc-b',
        department: 'estudio-canvas',
        functionId: 'canvas',
        title: 'Canvas B',
        dependsOn: ['cyc-a'],
        input: { mode: 'document', prompt: 'Resumen de escena' },
      },
    ],
  });
  assert.equal(cyclicPlan.coherencePassed, true);
  assert.equal(cyclicPlan.steps.length, 2);

  console.log('8) Variedad real de imagen/música y planificación libre sin colisiones OK:');
  console.log(`   - Motivos visuales únicos: ${motifs.join(', ')}`);
  console.log(`   - Estilos musicales únicos: ${musicProfiles.join(', ')}`);
  console.log(
    `   - Plan libre choque texto -> detectados=${mixedTextWarn.incompatibilities.length}, resueltos=${mixedTextFixed.coherencePassed}, ciclo resuelto=${cyclicPlan.steps.length} pasos\n`
  );

  // 9. Integración de `hybrid-board-module` y `titanBoardBridge` (Tier 1 integrado por defecto, caché L1 y respaldo local)
  const tier1Bridge = createTitanBoardBridge(titan);
  const initialBoardSnap = tier1Bridge.getSnapshot();
  assert.equal(initialBoardSnap.activeProfile, 'tier1_integrated_local');
  assert.equal(initialBoardSnap.tierPreset, 1);
  assert.equal(initialBoardSnap.hasDiscreteGpu, false);
  assert.equal(initialBoardSnap.allowRemoteOffload, false);
  assert.equal(initialBoardSnap.activeMode, 'local');

  const boardCore = createTitanCore({
    boardBridge: createTitanBoardBridge({
      profileName: 'lan_fast',
      allowRemoteOffload: true,
      serverTransport: {
        async ping(target) {
          return target === 'lan' ? { ok: true, rttMs: 4 } : { ok: false, rttMs: 9999 };
        },
        async dispatchRpc() {
          throw new Error('Nodo LAN ocupado o caído');
        },
      },
    }),
  });

  const bridgedSnapshotBefore = boardCore.getBoardSnapshot();
  assert.ok(bridgedSnapshotBefore);
  assert.equal(bridgedSnapshotBefore.activeProfile, 'lan_fast');

  // Sondeo de endpoints antes de invocar para verificar detección LAN alcanzable
  const probeTelemetry = await tier1Bridge.probeEndpoints(50);
  assert.equal(probeTelemetry.lan.reachable, false);
  assert.equal(probeTelemetry.cloud.reachable, false);

  // Primera ejecución Tier 1 (sin caché) + segunda ejecución con hit en caché L1
  const firstCachedRun = await tier1Bridge.runWithBoardPolicy(
    'crear_imagenes',
    { prompt: 'Isla volcánica nocturna con faro minimalista', aspectRatio: '16:9', forceFallback: true },
    { cacheKey: 'img:isla-faro', ttlMs: 15000 }
  );
  assert.equal(firstCachedRun.executedIn, 'local');
  assert.equal(firstCachedRun.fromCache, false);
  assert.equal(firstCachedRun.decision.profile, 'tier1_integrated_local');
  assert.equal(firstCachedRun.execution.output.generatedImage.mimeType, 'image/svg+xml');

  const secondCachedRun = await tier1Bridge.runWithBoardPolicy(
    'crear_imagenes',
    { prompt: 'Isla volcánica nocturna con faro minimalista', aspectRatio: '16:9', forceFallback: true },
    { cacheKey: 'img:isla-faro', ttlMs: 15000 }
  );
  assert.equal(secondCachedRun.executedIn, 'local');
  assert.equal(secondCachedRun.fromCache, true);
  assert.equal(
    secondCachedRun.execution.output.generatedImage.dataUrl,
    firstCachedRun.execution.output.generatedImage.dataUrl
  );

  // Cobertura de las 4 funciones a través del puente Tier 1
  const [onePiceBoard, musicBoard, canvasBoard] = await Promise.all([
    tier1Bridge.runWithBoardPolicy('one_pice', { prompt: 'Vega confirma rumbo costero', botId: 'vega', forceFallback: true }),
    tier1Bridge.runWithBoardPolicy('crear_musica', { prompt: 'Tema ambiental sereno para mapa', forceFallback: true }),
    tier1Bridge.runWithBoardPolicy('canvas', { prompt: 'Checklist de despliegue local', mode: 'document', forceFallback: true }),
  ]);
  assert.equal(onePiceBoard.executedIn, 'local');
  assert.equal(musicBoard.executedIn, 'local');
  assert.equal(canvasBoard.executedIn, 'local');

  const tier1SnapAfter = tier1Bridge.getSnapshot();
  assert.ok(tier1SnapAfter.l1EntryCount >= 1);
  assert.ok(tier1SnapAfter.cacheHits >= 1);

  // Fallback inmediato en `boardCore` cuando el nodo LAN está marcado como alcanzable pero falla en RPC
  const remoteBridge = createTitanBoardBridge(titan, {
    profileName: 'lan_fast',
    allowRemoteOffload: true,
    serverTransport: {
      async ping(target) {
        return target === 'lan' ? { ok: true, rttMs: 3 } : { ok: false, rttMs: 9999 };
      },
      async dispatchRpc() {
        throw new Error('Timeout simulado en nodo LAN');
      },
    },
  });
  await remoteBridge.probeEndpoints(100);
  const remoteFallbackRun = await remoteBridge.runWithBoardPolicy('canvas', {
    prompt: 'Resumen de contingencia ante caída LAN',
    mode: 'document',
    forceFallback: true,
  });
  assert.equal(remoteFallbackRun.usedFallback, true);
  assert.equal(remoteFallbackRun.executedIn, 'local');
  assert.equal(remoteFallbackRun.execution.trace.verification.passed, true);
  const remoteSnap = remoteBridge.getSnapshot();
  assert.ok(remoteSnap.pendingSyncCount >= 1);

  console.log('9) Puente híbrido (`titanBoardBridge` + Tier 1 integrado) verificado OK:');
  console.log(
    `   - Perfil por defecto: ${initialBoardSnap.activeProfile} (GPU dedicada=${initialBoardSnap.hasDiscreteGpu}, hits L1=${tier1SnapAfter.cacheHits})`
  );
  console.log(
    `   - Respaldo ante caída LAN: executedIn=${remoteFallbackRun.executedIn}, usedFallback=${remoteFallbackRun.usedFallback}, pendingSync=${remoteSnap.pendingSyncCount}\n`
  );

  // 10. Compositor abierto y combinable sin limitaciones rígidas (imágenes, música, enrutamiento y plan)
  const marsSpaceship = await runTitanFunction('crear_imagenes', {
    prompt: 'una nave espacial en Marte',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(marsSpaceship.output.spec.composedLayers?.environment, 'mars-desert');
  assert.equal(marsSpaceship.output.spec.composedLayers?.subjects.includes('spaceship'), true);
  assert.equal(marsSpaceship.output.generatedImage.sceneMotif, 'spaceship+mars-desert');
  const marsSvg = decodeURIComponent(marsSpaceship.output.generatedImage.dataUrl);
  assert.equal(marsSvg.includes('data-env="mars-desert"'), true);
  assert.equal(marsSvg.includes('data-subjects="spaceship"'), true);

  const poolSubmarine = await runTitanFunction('crear_imagenes', {
    prompt: 'un submarino bajo de una piscina',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(poolSubmarine.output.spec.composedLayers?.environment, 'pool-water');
  assert.equal(poolSubmarine.output.spec.composedLayers?.subjects.includes('submarine'), true);
  assert.equal(poolSubmarine.output.generatedImage.sceneMotif, 'submarine+pool-water');
  const poolSvg = decodeURIComponent(poolSubmarine.output.generatedImage.dataUrl);
  assert.equal(poolSvg.includes('data-env="pool-water"'), true);
  assert.equal(poolSvg.includes('data-subjects="submarine"'), true);
  assert.notEqual(
    marsSpaceship.output.generatedImage.dataUrl,
    poolSubmarine.output.generatedImage.dataUrl
  );

  const crossSpaceFusion = await runTitanFunction('crear_imagenes', {
    prompt: 'un barco pirata y un robot explorador en el espacio',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(crossSpaceFusion.output.spec.composedLayers?.environment, 'deep-space');
  assert.equal(crossSpaceFusion.output.spec.composedLayers?.subjects.includes('ship'), true);
  assert.equal(crossSpaceFusion.output.spec.composedLayers?.subjects.includes('rover-vehicle'), true);

  const jazzSpaceWaltz = await runTitanFunction('crear_musica', {
    prompt: 'Jazz espacial en 3/4 con flauta y sintetizador',
    forceFallback: true,
  });
  assert.equal(jazzSpaceWaltz.output.spec.timeSignature, '3/4');
  assert.equal(
    jazzSpaceWaltz.output.generatedAudio.styleElements?.includes('jazz-groove'),
    true
  );
  assert.equal(
    jazzSpaceWaltz.output.generatedAudio.styleElements?.includes('space-ambient'),
    true
  );
  const jazzWav = Buffer.from(
    jazzSpaceWaltz.output.generatedAudio.dataUrl.replace('data:audio/wav;base64,', ''),
    'base64'
  );
  assert.equal(jazzWav.subarray(0, 4).toString('ascii'), 'RIFF');

  const bossaLofi = await runTitanFunction('crear_musica', {
    prompt: 'Bossa nova lo-fi nocturna bajo lluvia con guitarra y piano',
    forceFallback: true,
  });
  assert.equal(bossaLofi.output.generatedAudio.styleElements?.includes('folk-voyage'), true);
  assert.equal(bossaLofi.output.generatedAudio.styleElements?.includes('calm-ambient'), true);
  assert.notEqual(
    jazzSpaceWaltz.output.generatedAudio.dataUrl,
    bossaLofi.output.generatedAudio.dataUrl
  );

  const marsRoute = await askTitan({
    prompt: 'Dibuja una nave espacial en Marte',
    allowMultiFunction: false,
    forceFallback: true,
  });
  assert.deepEqual(marsRoute.selectedFunctions, ['crear_imagenes']);

  const poolMusicRoute = await askTitan({
    prompt: 'Un submarino bajo de una piscina con música jazz espacial',
    forceFallback: true,
  });
  assert.equal(poolMusicRoute.selectedFunctions.includes('crear_imagenes'), true);
  assert.equal(poolMusicRoute.selectedFunctions.includes('crear_musica'), true);
  assert.equal(poolMusicRoute.selectedFunctions.includes('one_pice'), false);

  const marsFreePlan = await planTitanDepartments(
    'Una nave espacial en Marte con banda sonora synth ambiental y guion en canvas',
    { sessionId: 'titan-plan:mars-open', forceFallback: true }
  );
  assert.equal(marsFreePlan.coherencePassed, true);
  assert.equal(marsFreePlan.departmentsUsed.includes('arte-visual'), true);
  assert.equal(marsFreePlan.departmentsUsed.includes('audio-musica'), true);
  assert.equal(marsFreePlan.departmentsUsed.includes('estudio-canvas'), true);

  const marsThroughBoard = await tier1Bridge.runWithBoardPolicy('crear_imagenes', {
    prompt: 'una nave espacial en Marte',
    forceFallback: true,
  });
  assert.equal(marsThroughBoard.executedIn, 'local');
  assert.equal(marsThroughBoard.execution.output.generatedImage.sceneMotif, 'spaceship+mars-desert');

  console.log('10) Compositor abierto por capas y combinaciones libres verificados OK:');
  console.log(
    `   - Nave en Marte: ${marsSpaceship.output.generatedImage.sceneMotif} (${marsSpaceship.output.spec.composedLayers?.environment})`
  );
  console.log(
    `   - Submarino en piscina: ${poolSubmarine.output.generatedImage.sceneMotif} (${poolSubmarine.output.spec.composedLayers?.environment})`
  );
  console.log(
    `   - Fusión musical: ${jazzSpaceWaltz.output.spec.genre} (${jazzSpaceWaltz.output.spec.timeSignature}, ${jazzSpaceWaltz.output.spec.bpm} BPM)\n`
  );

  // 11. Coherencia visual estricta (sin alucinaciones), preservación en planificador, audio denso, edición Canvas y flujo coordinado
  const sharksImage = await runTitanFunction('crear_imagenes', {
    prompt: 'tiburones en el mar',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(sharksImage.output.spec.composedLayers?.environment, 'open-sea');
  assert.equal(sharksImage.output.spec.composedLayers?.subjects.includes('shark'), true);
  assert.equal(sharksImage.output.generatedImage.sceneMotif, 'shark+open-sea');
  const sharksSvg = decodeURIComponent(sharksImage.output.generatedImage.dataUrl);
  assert.equal(sharksSvg.includes('data-subjects="shark"'), true);
  assert.equal(sharksSvg.includes('url(#sunGlow)'), false);
  assert.equal(sharksSvg.includes('url(#planetGrad)'), false);

  const airplaneImage = await runTitanFunction('crear_imagenes', {
    prompt: 'avión',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(airplaneImage.output.spec.composedLayers?.environment, 'sky-clouds');
  assert.equal(airplaneImage.output.spec.composedLayers?.subjects.includes('airplane'), true);
  assert.equal(airplaneImage.output.generatedImage.sceneMotif, 'airplane+sky-clouds');
  const airplaneSvg = decodeURIComponent(airplaneImage.output.generatedImage.dataUrl);
  assert.equal(airplaneSvg.includes('data-subjects="airplane"'), true);
  assert.equal(airplaneSvg.includes('url(#sunGlow)'), false);
  assert.equal(airplaneSvg.includes('url(#planetGrad)'), false);

  // Nave en Marte y submarino en piscina tampoco deben insertar soles/anillos no solicitados
  assert.equal(marsSvg.includes('url(#sunGlow)'), false);
  assert.equal(marsSvg.includes('url(#planetGrad)'), false);
  assert.equal(poolSvg.includes('url(#sunGlow)'), false);
  assert.equal(poolSvg.includes('url(#planetGrad)'), false);

  // Cuando el usuario SÍ pide atardecer/sol, se mantiene el sol cálido
  const sunsetSvg = decodeURIComponent(imageResult.output.generatedImage.dataUrl);
  assert.equal(sunsetSvg.includes('url(#sunGlow)'), true);

  // Planificador conserva intacto el prompt original (piratas, tormenta, sables) incluso tras resolver conflicto
  const preservedPlan = await planTitanDepartments(
    'Duelo de piratas con sables bajo tormenta con imagen y música calma total y plan en canvas',
    {
      sessionId: 'titan-plan:preserve-prompt',
      forceFallback: true,
      autoResolveIncompatibilities: true,
    }
  );
  const visualDeptStep = preservedPlan.steps.find((s) => s.functionId === 'crear_imagenes');
  assert.ok(visualDeptStep && visualDeptStep.execution.output.kind === 'crear_imagenes');
  const preservedPrompt = visualDeptStep.execution.output.spec.visualPrompt.toLowerCase();
  assert.equal(preservedPrompt.includes('piratas'), true);
  assert.equal(preservedPrompt.includes('tormenta'), true);
  assert.equal(preservedPrompt.includes('sables'), true);

  // Mayor densidad armónica y duración segura en `crear_musica`
  assert.ok(musicResult.output.generatedAudio.durationSec >= 8.0);
  assert.ok(musicResult.output.generatedAudio.durationSec <= 12.5);
  assert.ok(musicResult.output.generatedAudio.noteSequence.length >= 24);
  const musicVoices = new Set(musicResult.output.generatedAudio.noteSequence.map((n) => n.voice));
  assert.equal(musicVoices.has('bass'), true);
  assert.equal(musicVoices.has('pad'), true);
  assert.equal(musicVoices.has('lead'), true);

  // Edición directa por bloques en `canvas`
  const editedCanvas = await runTitanFunction('canvas', {
    action: 'edit',
    mode: canvasResult.output.artifact.mode,
    title: canvasResult.output.artifact.title,
    prompt: 'Actualizar bloque operativo',
    existingArtifact: canvasResult.output.artifact,
    blockUpdates: [
      {
        index: 1,
        heading: 'Diapositiva 2 · Flujo Editado',
        content: 'Contenido actualizado directamente desde editor modular.',
      },
    ],
    forceFallback: true,
  });
  assert.equal(editedCanvas.output.artifact.blocks.length, 3);
  assert.equal(editedCanvas.output.artifact.blocks[1].heading, 'Diapositiva 2 · Flujo Editado');
  assert.equal(
    editedCanvas.output.artifact.blocks[1].content,
    'Contenido actualizado directamente desde editor modular.'
  );
  assert.equal(
    editedCanvas.output.artifact.blocks[0].content,
    canvasResult.output.artifact.blocks[0].content
  );

  // Flujo coordinado multi-función (`runWorkflow` / `runTitanWorkflow`) con propagación de contexto y puente Tier 1
  const wfCore = createTitanCore({
    boardBridge: createTitanBoardBridge(),
  });
  const wfResult = await wfCore.runWorkflow({
    goal: 'Tiburones en el mar bajo cielo tormentoso con música épica y plan en canvas',
    sessionId: 'titan-wf:1',
    forceFallback: true,
  });
  assert.ok(wfResult.steps.length >= 3);
  assert.equal(wfResult.verificationPassed, true);
  assert.equal(wfResult.boardSnapshot?.activeProfile, 'tier1_integrated_local');
  const wfCanvasStep = wfResult.steps.find((s) => s.functionId === 'canvas');
  assert.ok(wfCanvasStep && wfCanvasStep.contextPassedIn.includes('Contexto previo:'));

  const sharedWf = await runTitanWorkflow({
    goal: 'Un avión entre nubes y música synthwave en canvas',
    steps: [
      { functionId: 'crear_imagenes' },
      { functionId: 'crear_musica' },
      { functionId: 'canvas' },
    ],
    forceFallback: true,
  });
  assert.equal(sharedWf.steps.length, 3);
  assert.equal(sharedWf.steps[0].execution.output.kind, 'crear_imagenes');
  assert.equal(
    sharedWf.steps[0].execution.output.generatedImage.sceneMotif,
    'airplane+sky-clouds'
  );

  console.log('11) Coherencia visual, preservación de prompt, audio denso, edición Canvas y workflow coordinado OK:');
  console.log(
    `   - Tiburones/Avión sin soles ni anillos falsos: ${sharksImage.output.generatedImage.sceneMotif}, ${airplaneImage.output.generatedImage.sceneMotif}`
  );
  console.log(
    `   - Audio denso: ${musicResult.output.generatedAudio.durationSec}s (${musicResult.output.generatedAudio.noteSequence.length} eventos)`
  );
  console.log(
    `   - Workflow coordinado: ${wfResult.steps.length} pasos, verificación=${wfResult.verificationPassed}, perfil=${wfResult.boardSnapshot?.activeProfile}\n`
  );

  // 12. Generación al vuelo en 4 etapas (ejes -> expansión coherente -> composición espacial -> síntesis con límite SVG y WAV)
  const axesBalloon = readVisualAxes('un globo aerostático sobre un cañón al amanecer');
  assert.equal(axesBalloon.environmentAxis.environment, 'desert-dunes');
  assert.equal(axesBalloon.environmentAxis.terrainModifier, 'canyon');
  assert.equal(axesBalloon.entitiesAxis.openEntityTokens.includes('globo_aerostatico'), true);
  assert.equal(axesBalloon.lightingAtmosphereAxis.requestedCelestials.sun, true);
  const planBalloon = expandCoherentVisualPlan(axesBalloon);
  assert.equal(planBalloon.entities[0].archetype, 'open-dynamic');
  assert.equal(planBalloon.entities[0].bodyForm, 'balloon-dome');
  const compBalloon = composeOpenScene(axesBalloon, planBalloon, 800, 450);
  const silBalloon = buildDynamicEntitySilhouette(
    compBalloon.slots[0].entity,
    compBalloon.slots[0].slot,
    axesBalloon.lightingAtmosphereAxis.palette,
    () => 0.5,
    { width: 800, height: 450, horizonY: compBalloon.horizonY }
  );
  assert.equal(silBalloon.includes('data-dynamic-entity="globo aerostatico"'), true);

  const balloonImg = await runTitanFunction('crear_imagenes', {
    prompt: 'un globo aerostático sobre un cañón al amanecer',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.ok(balloonImg.output.spec.composedLayers?.axes?.dynamicEntities.includes('globo_aerostatico'));
  assert.ok(
    typeof balloonImg.output.generatedImage.primitiveCount === 'number' &&
      balloonImg.output.generatedImage.primitiveCount <= MAX_SVG_PRIMITIVES
  );

  // Entidades no prearmadas adicionales sin soles/anillos falsos
  const trainGlacier = await runTitanFunction('crear_imagenes', {
    prompt: 'un tren eléctrico cruzando un glaciar nocturno',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  const trainSvg = decodeURIComponent(trainGlacier.output.generatedImage.dataUrl);
  assert.equal(trainGlacier.output.spec.composedLayers?.environment, 'forest-valley');
  assert.equal(trainSvg.includes('data-dynamic-entity="tren"'), true);
  assert.equal(trainSvg.includes('url(#sunGlow)'), false);
  assert.equal(trainSvg.includes('url(#planetGrad)'), false);
  assert.ok(
    typeof trainGlacier.output.generatedImage.primitiveCount === 'number' &&
      trainGlacier.output.generatedImage.primitiveCount <= MAX_SVG_PRIMITIVES
  );

  const hourglassImg = await runTitanFunction('crear_imagenes', {
    prompt: 'un reloj de arena de cristal flotando',
    aspectRatio: '1:1',
    forceFallback: true,
  });
  const hourglassSvg = decodeURIComponent(hourglassImg.output.generatedImage.dataUrl);
  assert.equal(hourglassSvg.includes('data-dynamic-entity="reloj arena"'), true);
  assert.equal(hourglassSvg.includes('url(#sunGlow)'), false);
  assert.equal(hourglassSvg.includes('url(#planetGrad)'), false);
  assert.notEqual(trainGlacier.output.generatedImage.dataUrl, hourglassImg.output.generatedImage.dataUrl);

  // Verificación explícita de presupuesto sano de primitivas en escenas existentes
  assert.ok((marsSpaceship.output.generatedImage.primitiveCount ?? 0) <= MAX_SVG_PRIMITIVES);
  assert.ok((poolSubmarine.output.generatedImage.primitiveCount ?? 0) <= MAX_SVG_PRIMITIVES);

  // Motor musical al vuelo en 4 etapas sobre prompt inusual
  const tangoAxes = readMusicAxes('Tango cibernético en 3/4 con bandoneón y bajo sintético');
  assert.equal(tangoAxes.rhythmAxis.timeSignature, '3/4');
  assert.equal(tangoAxes.styleElements.includes('synth-pulse'), true);
  assert.equal(tangoAxes.styleElements.includes('mystery-cinematic'), true);

  const tangoMusic = await runTitanFunction('crear_musica', {
    prompt: 'Tango cibernético en 3/4 con bandoneón y bajo sintético',
    forceFallback: true,
  });
  assert.equal(tangoMusic.output.spec.timeSignature, '3/4');
  assert.ok(tangoMusic.output.spec.compositionAxes?.harmony);
  assert.ok(tangoMusic.output.spec.compositionAxes?.melody);
  assert.ok(tangoMusic.output.generatedAudio.noteSequence.length >= 24);
  const tangoWav = Buffer.from(
    tangoMusic.output.generatedAudio.dataUrl.replace('data:audio/wav;base64,', ''),
    'base64'
  );
  assert.equal(tangoWav.subarray(0, 4).toString('ascii'), 'RIFF');
  const tangoTimeline = composeMusicTimeline(
    {
      primaryProfile: tangoAxes.primaryProfile,
      styleElements: tangoAxes.styleElements,
      genreLabel: tangoAxes.timbreTextureAxis.genreLabel,
      moodLabel: tangoAxes.timbreTextureAxis.moodLabel,
      bpm: tangoAxes.rhythmAxis.bpm,
      musicalKey: tangoAxes.harmonyAxis.musicalKey,
      rootMidi: tangoAxes.harmonyAxis.rootMidi,
      scaleMode: tangoAxes.harmonyAxis.scaleMode,
      timeSignature: tangoAxes.rhythmAxis.timeSignature,
      instruments: tangoAxes.timbreTextureAxis.instruments,
      leadTimbre: tangoAxes.timbreTextureAxis.leadTimbre,
      arpDensity: tangoAxes.melodyAxis.arpDensity,
      grooveSyncopation: tangoAxes.rhythmAxis.grooveSyncopation,
      percussionIntensity: tangoAxes.rhythmAxis.percussionIntensity,
      energy: tangoAxes.melodyAxis.energy,
      lyricHook: 'test',
      axes: tangoAxes,
    }
  );
  assert.ok(tangoTimeline.noteSequence.length >= 24);

  console.log('12) Motor al vuelo en 4 etapas (ejes, entidades abiertas, límite SVG y audio) OK:');
  console.log(
    `   - Globo/Tren/Reloj: primitivas=${balloonImg.output.generatedImage.primitiveCount}/${trainGlacier.output.generatedImage.primitiveCount}/${hourglassImg.output.generatedImage.primitiveCount} (<= ${MAX_SVG_PRIMITIVES})`
  );
  console.log(
    `   - Música 4 etapas: ${tangoMusic.output.spec.genre} (${tangoMusic.output.spec.compositionAxes?.melody})`
  );

  // 13. Adaptadores reales de imagen y música con respaldo local inmediato ante offline/error/timeout/política Tier 1
  const fakePngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const fakeAudioDataUrl = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA';

  // 13a. Validación SSRF de endpoints HTTP
  assert.equal(isSafeAdapterEndpointUrl('https://media.ejemplo-seguro.com/v1/image'), true);
  assert.equal(isSafeAdapterEndpointUrl('http://127.0.0.1:8080/internal'), false);
  assert.equal(isSafeAdapterEndpointUrl('http://localhost:3000/secret'), false);
  assert.equal(isSafeAdapterEndpointUrl('file:///etc/passwd'), false);

  // 13b. Ejecución exitosa de adaptadores HTTP configurados (con mock fetch y cabecera Bearer)
  let capturedAuthHeader = '';
  const httpImageAdapter = createHttpImageAdapter({
    name: 'mock-http-vision',
    endpointUrl: 'https://api.ejemplo-creativo.com/images',
    authToken: 'token-demo-privado',
    fetchFn: (async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuthHeader = headers.Authorization ?? '';
      return new Response(
        JSON.stringify({
          dataUrl: fakePngDataUrl,
          mimeType: 'image/png',
          width: 1024,
          height: 576,
          summaryText: 'Imagen real producida por adaptador HTTP remoto.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch,
  });

  const httpMusicAdapter = createHttpMusicAdapter({
    name: 'mock-http-audio',
    endpointUrl: 'https://api.ejemplo-creativo.com/music',
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          dataUrl: fakeAudioDataUrl,
          mimeType: 'audio/mpeg',
          durationSec: 24,
          sampleRate: 44100,
          channels: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch,
  });

  const adapterCore = createTitanCore({
    imageAdapter: httpImageAdapter,
    musicAdapter: httpMusicAdapter,
    allowRemoteOffload: true,
    mediaTimeoutMs: 400,
  });

  const remoteImgRes = await adapterCore.runTitanFunction('crear_imagenes', {
    prompt: 'Una nave espacial aterrizando en Marte',
    aspectRatio: '16:9',
  });
  assert.equal(capturedAuthHeader, 'Bearer token-demo-privado');
  assert.equal(remoteImgRes.status, 'ok');
  assert.equal(remoteImgRes.trace.provider, 'titan-hybrid');
  assert.equal(remoteImgRes.trace.fallbackUsed, false);
  assert.equal(remoteImgRes.trace.mediaOrigin, 'remote-adapter');
  assert.equal(remoteImgRes.trace.mediaAdapterName, 'mock-http-vision');
  assert.equal(remoteImgRes.output.generatedImage.origin, 'remote-adapter');
  assert.equal(remoteImgRes.output.generatedImage.mimeType, 'image/png');
  assert.equal(remoteImgRes.output.generatedImage.dataUrl, fakePngDataUrl);
  assert.equal(remoteImgRes.trace.verification.passed, true);

  const remoteMusicRes = await adapterCore.runTitanFunction('crear_musica', {
    prompt: 'Pista synthwave épica nocturna',
    bpm: 118,
  });
  assert.equal(remoteMusicRes.status, 'ok');
  assert.equal(remoteMusicRes.trace.provider, 'titan-hybrid');
  assert.equal(remoteMusicRes.trace.fallbackUsed, false);
  assert.equal(remoteMusicRes.trace.mediaOrigin, 'remote-adapter');
  assert.equal(remoteMusicRes.output.generatedAudio.origin, 'remote-adapter');
  assert.equal(remoteMusicRes.output.generatedAudio.mimeType, 'audio/mpeg');
  assert.equal(remoteMusicRes.output.generatedAudio.dataUrl, fakeAudioDataUrl);
  assert.equal(remoteMusicRes.trace.verification.passed, true);

  // 13c. Respeto estricto a `forceFallback` y política Tier 1 (`allowRemoteOffload=false`)
  const forcedLocalRes = await adapterCore.runTitanFunction('crear_imagenes', {
    prompt: 'Un faro sobre el mar',
    forceFallback: true,
  });
  assert.equal(forcedLocalRes.status, 'fallback');
  assert.equal(forcedLocalRes.trace.fallbackUsed, true);
  assert.equal(forcedLocalRes.trace.mediaOrigin, 'local-fallback');
  assert.equal(forcedLocalRes.output.generatedImage.origin, 'local-fallback');
  assert.equal(forcedLocalRes.output.generatedImage.mimeType, 'image/svg+xml');

  const tier1Core = createTitanCore({
    imageAdapter: httpImageAdapter,
    musicAdapter: httpMusicAdapter,
    boardBridge: createTitanBoardBridge(), // Tier 1 integrado: allowRemoteOffload=false por defecto
  });
  const tier1BlockedRes = await tier1Core.runTitanFunction('crear_musica', {
    prompt: 'Jazz nocturno suave',
  });
  assert.equal(tier1BlockedRes.status, 'fallback');
  assert.equal(tier1BlockedRes.trace.mediaOrigin, 'local-fallback');
  assert.equal(tier1BlockedRes.output.generatedAudio.origin, 'local-fallback');
  assert.equal(tier1BlockedRes.output.generatedAudio.mimeType, 'audio/wav');

  // 13d. Respaldo inmediato ante modo offline, error remoto y timeout corto
  const offlineResolution = await executeImageWithFallback(
    { prompt: 'Ciudad nocturna' },
    remoteImgRes.output.spec,
    forcedLocalRes.output.generatedImage,
    httpImageAdapter,
    { allowRemoteOffload: true, isOnline: false }
  );
  assert.equal(offlineResolution.origin, 'local-fallback');
  assert.equal(offlineResolution.fallbackUsed, true);
  assert.ok(offlineResolution.fallbackReason?.includes('Sin conexión'));

  const failingCore = createTitanCore({
    imageAdapter: createCustomImageAdapter('failing-image-adapter', async () => {
      throw new Error('Servicio remoto caído https://secret-host.internal/v1 Bearer abc123');
    }),
    musicAdapter: createCustomMusicAdapter('slow-music-adapter', async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { dataUrl: fakeAudioDataUrl, mimeType: 'audio/mpeg' };
    }),
    allowRemoteOffload: true,
  });

  const errorFallbackRes = await failingCore.runTitanFunction('crear_imagenes', {
    prompt: 'Tiburones en el mar abierto',
  });
  assert.equal(errorFallbackRes.status, 'fallback');
  assert.equal(errorFallbackRes.trace.mediaOrigin, 'local-fallback');
  assert.equal(errorFallbackRes.output.generatedImage.mimeType, 'image/svg+xml');
  assert.equal(errorFallbackRes.trace.fallbackReason?.includes('secret-host.internal'), false);
  assert.equal(errorFallbackRes.trace.fallbackReason?.includes('abc123'), false);

  const timeoutFallbackRes = await failingCore.runTitanFunction('crear_musica', {
    prompt: 'Tema orquestal en calma',
    timeoutMs: 35,
  });
  assert.equal(timeoutFallbackRes.status, 'fallback');
  assert.equal(timeoutFallbackRes.trace.mediaOrigin, 'local-fallback');
  assert.equal(timeoutFallbackRes.output.generatedAudio.mimeType, 'audio/wav');
  assert.ok(timeoutFallbackRes.trace.fallbackReason?.includes('Timeout'));
  const fallbackWavBuf = Buffer.from(
    timeoutFallbackRes.output.generatedAudio.dataUrl.replace('data:audio/wav;base64,', ''),
    'base64'
  );
  assert.equal(fallbackWavBuf.subarray(0, 4).toString('ascii'), 'RIFF');

  // 13e. Compatibilidad conjunta con `one_pice`, `canvas`, `planByDepartments` y `runWorkflow`
  const mixedPlan = await adapterCore.planByDepartments(
    'Robina consulta el poneglifo con imagen de ruinas, música de misterio y plan en canvas',
    {
      sessionId: 'titan-adapters:plan',
      allowRemoteOffload: true,
    }
  );
  assert.equal(mixedPlan.coherencePassed, true);
  assert.equal(mixedPlan.steps.some((s) => s.functionId === 'one_pice'), true);
  assert.equal(mixedPlan.steps.some((s) => s.functionId === 'crear_imagenes'), true);
  assert.equal(mixedPlan.steps.some((s) => s.functionId === 'crear_musica'), true);
  assert.equal(mixedPlan.steps.some((s) => s.functionId === 'canvas'), true);
  const planImgStep = mixedPlan.steps.find((s) => s.functionId === 'crear_imagenes');
  assert.equal(planImgStep?.execution.trace.mediaOrigin, 'remote-adapter');

  const mixedWorkflow = await adapterCore.runWorkflow({
    goal: 'Escena de volcán con pista synth y resumen final en canvas',
    sessionId: 'titan-adapters:wf',
    allowRemoteOffload: true,
    useBoardPolicy: true,
  });
  assert.equal(mixedWorkflow.verificationPassed, true);
  assert.equal(mixedWorkflow.steps.length >= 3, true);

  console.log('13) Adaptadores reales de imagen/música y respaldo local inmediato OK:');
  console.log(
    `   - Remoto OK: ${remoteImgRes.trace.mediaAdapterName} (${remoteImgRes.output.generatedImage.mimeType}) y ${remoteMusicRes.trace.mediaAdapterName} (${remoteMusicRes.output.generatedAudio.mimeType})`
  );
  console.log(
    `   - Respaldo automático (Tier 1 / offline / error / timeout): ${tier1BlockedRes.trace.mediaOrigin}, ${offlineResolution.origin}, ${errorFallbackRes.trace.mediaOrigin}, ${timeoutFallbackRes.trace.mediaOrigin}`
  );

  // 14. Endpoints locales loopback reales (/api/titan/local-media-adapter/image y /music) + respaldo ante fallo/timeout
  assert.equal(
    isApprovedLoopbackMediaAdapterUrl('http://127.0.0.1:3000/api/titan/local-media-adapter/image'),
    true
  );
  assert.equal(
    isSafeAdapterEndpointUrl('http://127.0.0.1:3000/api/titan/local-media-adapter/music'),
    true
  );
  assert.equal(isSafeAdapterEndpointUrl('http://127.0.0.1:3000/api/health'), false);

  let modeFlag: 'ok' | 'http-error' | 'timeout' = 'ok';
  const loopbackServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (modeFlag === 'http-error') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Fallo simulado en endpoint loopback' }));
        return;
      }
      if (modeFlag === 'timeout') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ dataUrl: fakePngDataUrl }));
          }
        }, 250);
        return;
      }

      try {
        const parsed = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        if (req.url === '/api/titan/local-media-adapter/image' && req.method === 'POST') {
          const payload = runLocalLoopbackImageAdapter(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
          return;
        }
        if (req.url === '/api/titan/local-media-adapter/music' && req.method === 'POST') {
          const payload = runLocalLoopbackMusicAdapter(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Bad request' }));
      }
    });
  });

  await new Promise<void>((resolve) => loopbackServer.listen(0, '127.0.0.1', () => resolve()));
  const address = loopbackServer.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const prevImgUrl = process.env.TITAN_IMAGE_ADAPTER_URL;
  const prevMusicUrl = process.env.TITAN_MUSIC_ADAPTER_URL;
  const prevAllowRemote = process.env.TITAN_ALLOW_REMOTE_MEDIA;
  const prevTimeout = process.env.TITAN_MEDIA_TIMEOUT_MS;

  try {
    process.env.TITAN_IMAGE_ADAPTER_URL = `${baseUrl}/api/titan/local-media-adapter/image`;
    process.env.TITAN_MUSIC_ADAPTER_URL = `${baseUrl}/api/titan/local-media-adapter/music`;
    process.env.TITAN_ALLOW_REMOTE_MEDIA = 'true';
    process.env.TITAN_MEDIA_TIMEOUT_MS = '800';

    const serverBundle = createServerTitanMediaAdapters();
    assert.equal(serverBundle.imageConfigured, true);
    assert.equal(serverBundle.musicConfigured, true);
    assert.equal(serverBundle.allowRemoteOffloadDefault, true);

    const loopbackCore = createTitanCore({
      imageAdapter: serverBundle.imageAdapter,
      musicAdapter: serverBundle.musicAdapter,
      mediaTimeoutMs: serverBundle.timeoutMs,
      boardBridge: createTitanBoardBridge({
        allowRemoteOffload: serverBundle.allowRemoteOffloadDefault,
      }),
    });

    // 14a. Flujo completo HTTP loopback OK para imagen y música
    const loopImg = await loopbackCore.runTitanFunction('crear_imagenes', {
      prompt: 'Un submarino amarillo navegando un arrecife luminoso',
      aspectRatio: '16:9',
    });
    assert.equal(loopImg.status, 'ok');
    assert.equal(loopImg.trace.provider, 'titan-hybrid');
    assert.equal(loopImg.trace.mediaOrigin, 'remote-adapter');
    assert.equal(loopImg.trace.mediaAdapterName, 'titan-loopback-image-adapter');
    assert.equal(loopImg.output.generatedImage.origin, 'remote-adapter');
    assert.equal(loopImg.output.generatedImage.mimeType, 'image/svg+xml');
    assert.equal(loopImg.trace.verification.passed, true);

    const loopMusic = await loopbackCore.runTitanFunction('crear_musica', {
      prompt: 'Melodía synthwave marina en calma nocturna',
      bpm: 108,
    });
    assert.equal(loopMusic.status, 'ok');
    assert.equal(loopMusic.trace.provider, 'titan-hybrid');
    assert.equal(loopMusic.trace.mediaOrigin, 'remote-adapter');
    assert.equal(loopMusic.trace.mediaAdapterName, 'titan-loopback-music-adapter');
    assert.equal(loopMusic.output.generatedAudio.origin, 'remote-adapter');
    assert.equal(loopMusic.output.generatedAudio.mimeType, 'audio/wav');
    const loopWavBuf = Buffer.from(
      loopMusic.output.generatedAudio.dataUrl.replace('data:audio/wav;base64,', ''),
      'base64'
    );
    assert.equal(loopWavBuf.subarray(0, 4).toString('ascii'), 'RIFF');

    // 14b. Política Tier 1 deshabilitada (allowRemoteOffload=false) y forceFallback=true saltan HTTP loopback
    const loopBlocked = await loopbackCore.runTitanFunction('crear_imagenes', {
      prompt: 'Faro costero',
      allowRemoteOffload: false,
    });
    assert.equal(loopBlocked.status, 'fallback');
    assert.equal(loopBlocked.trace.mediaOrigin, 'local-fallback');

    // 14c. Respaldo inmediato ante error HTTP 500 del endpoint loopback
    modeFlag = 'http-error';
    const loopHttpError = await loopbackCore.runTitanFunction('crear_imagenes', {
      prompt: 'Avión entre nubes altas',
    });
    assert.equal(loopHttpError.status, 'fallback');
    assert.equal(loopHttpError.trace.mediaOrigin, 'local-fallback');
    assert.equal(loopHttpError.output.generatedImage.origin, 'local-fallback');
    assert.ok(loopHttpError.trace.fallbackReason?.includes('500'));

    // 14d. Respaldo inmediato ante timeout corto en endpoint loopback lento
    modeFlag = 'timeout';
    const loopTimeout = await loopbackCore.runTitanFunction('crear_musica', {
      prompt: 'Tema épico de aventura',
      timeoutMs: 40,
    });
    assert.equal(loopTimeout.status, 'fallback');
    assert.equal(loopTimeout.trace.mediaOrigin, 'local-fallback');
    assert.equal(loopTimeout.output.generatedAudio.origin, 'local-fallback');
    assert.ok(loopTimeout.trace.fallbackReason?.includes('Timeout'));

    console.log('14) Endpoints HTTP loopback locales y respaldo inmediato OK:');
    console.log(
      `   - Loopback OK: ${loopImg.trace.mediaAdapterName} + ${loopMusic.trace.mediaAdapterName}`
    );
    console.log(
      `   - Respaldo ante política/HTTP500/timeout: ${loopBlocked.trace.mediaOrigin}, ${loopHttpError.trace.mediaOrigin}, ${loopTimeout.trace.mediaOrigin}\n`
    );
  } finally {
    if (prevImgUrl === undefined) delete process.env.TITAN_IMAGE_ADAPTER_URL;
    else process.env.TITAN_IMAGE_ADAPTER_URL = prevImgUrl;
    if (prevMusicUrl === undefined) delete process.env.TITAN_MUSIC_ADAPTER_URL;
    else process.env.TITAN_MUSIC_ADAPTER_URL = prevMusicUrl;
    if (prevAllowRemote === undefined) delete process.env.TITAN_ALLOW_REMOTE_MEDIA;
    else process.env.TITAN_ALLOW_REMOTE_MEDIA = prevAllowRemote;
    if (prevTimeout === undefined) delete process.env.TITAN_MEDIA_TIMEOUT_MS;
    else process.env.TITAN_MEDIA_TIMEOUT_MS = prevTimeout;
    await new Promise<void>((resolve) => loopbackServer.close(() => resolve()));
  }

  // 15. Paridad uniforme de trace.origin, métricas remoteCount/localFallbackCount y coherencia global
  const parityCore = createTitanCore({
    onePiceOptions: {
      externalModel: async ({ message }) => ({
        reply: `Anotado en bitácora: vigilo "${message.slice(0, 40)}" con la tripulación.`,
      }),
    },
    externalEnhancer: async (functionId, input, localDraft) => {
      if (functionId === 'canvas' && localDraft.kind === 'canvas') {
        return {
          artifact: {
            ...localDraft.artifact,
            summary: `Canvas remoto optimizado para ${(input as { prompt: string }).prompt}`,
          },
        } as unknown as Partial<typeof localDraft>;
      }
      return undefined;
    },
    imageAdapter: createCustomImageAdapter('parity-vision', async () => ({
      dataUrl: fakePngDataUrl,
      mimeType: 'image/png',
      width: 1280,
      height: 720,
    })),
    musicAdapter: createCustomMusicAdapter('parity-audio', async () => ({
      dataUrl: fakeAudioDataUrl,
      mimeType: 'audio/mpeg',
      durationSec: 18,
    })),
    allowRemoteOffload: true,
  });

  const pOneRemote = await parityCore.runTitanFunction('one_pice', {
    prompt: 'Nerea, revisa la corriente del arrecife norte.',
  });
  const pOneLocal = await parityCore.runTitanFunction('one_pice', {
    prompt: 'Nerea, revisa la corriente del arrecife norte.',
    forceFallback: true,
  });
  const pImgRemote = await parityCore.runTitanFunction('crear_imagenes', {
    prompt: 'Submarino en arrecife coralino',
  });
  const pMusicLocal = await parityCore.runTitanFunction('crear_musica', {
    prompt: 'Tema marino relajado',
    allowRemoteOffload: false,
  });
  const pCanvasRemote = await parityCore.runTitanFunction('canvas', {
    prompt: 'Plan de exploración submarina',
  });

  assert.equal(pOneRemote.trace.origin, 'remote-adapter');
  assert.equal(pOneLocal.trace.origin, 'local-fallback');
  assert.equal(pImgRemote.trace.origin, 'remote-adapter');
  assert.equal(pMusicLocal.trace.origin, 'local-fallback');
  assert.equal(pCanvasRemote.trace.origin, 'remote-adapter');

  const parityMetrics = parityCore.getPerformanceMetrics();
  assert.equal(parityMetrics.totalRuns, 5);
  assert.equal(parityMetrics.totalRemoteRuns, 3);
  assert.equal(parityMetrics.totalLocalFallbacks, 2);
  assert.equal(parityMetrics.byFunction.one_pice.remoteCount, 1);
  assert.equal(parityMetrics.byFunction.one_pice.localFallbackCount, 1);
  assert.equal(parityMetrics.byFunction.crear_imagenes.remoteCount, 1);
  assert.equal(parityMetrics.byFunction.crear_musica.localFallbackCount, 1);
  assert.equal(parityMetrics.byFunction.canvas.remoteCount, 1);

  // 15b. Coherencia en reasoningChain, hallucinationGuard y aislamiento de prompt en titanWorkflow
  const sampleDialogueCtx: NormalizedDialogueContext = {
    message: 'Exploremos el arrecife submarino con faroles',
    botName: 'Robina',
    role: 'Arqueóloga',
    tone: 'analítico',
    mood: 'curioso',
    affinityBand: 'cercano',
    characterId: 'robina',
    subjectType: 'crew',
    isCatalogCharacter: true,
    isCrewMember: true,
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
    source: 'test',
    forceFallback: true,
  };
  const chainResult = await runReasoningChain(sampleDialogueCtx, { timeoutMs: 100 });
  assert.equal(chainResult.steps.length, 3);
  assert.equal(chainResult.steps[0].summary.includes('arrecife'), true);
  assert.equal(chainResult.steps[0].summary.includes('submarino'), true);

  const leakBlocked = validateDialogueReply(
    'Revisa src/titan/titanCore.ts y hybrid-board-module en server.ts.',
    sampleDialogueCtx
  );
  assert.equal(leakBlocked.status, 'fallback-triggered');
  assert.ok(leakBlocked.reasons.length >= 1);

  const coherentWorkflow = await parityCore.runWorkflow({
    goal: 'Robina investiga un faro antiguo con imagen del faro y plan en canvas',
    steps: [
      { functionId: 'one_pice', input: { prompt: 'Robina, ¿qué piensas del faro?' } },
      { functionId: 'crear_imagenes', input: { prompt: 'Un submarino rojo en una piscina tranquila', forceFallback: true } },
      { functionId: 'canvas' },
    ],
    useBoardPolicy: false,
  });
  const wfImgStep = coherentWorkflow.steps.find((s) => s.functionId === 'crear_imagenes');
  assert.ok(wfImgStep && wfImgStep.execution.output.kind === 'crear_imagenes');
  // El paso de imagen no debe heredar charla previa de `one_pice` dentro de `visualPrompt`
  assert.equal(
    wfImgStep.execution.output.spec.visualPrompt.toLowerCase().includes('robina'),
    false
  );
  assert.equal(wfImgStep.origin, 'local-fallback');
  assert.equal(coherentWorkflow.steps[0].origin, 'remote-adapter');

  console.log('15) Paridad uniforme de trace.origin, métricas remotas/locales y coherencia integral OK:');
  console.log(
    `   - Métricas paridad: total=${parityMetrics.totalRuns}, remotos=${parityMetrics.totalRemoteRuns}, locales=${parityMetrics.totalLocalFallbacks}`
  );
  console.log(
    `   - Razonamiento/Guardia/Workflow: foco conservado, fugas bloqueadas, imagen aislada (${wfImgStep.execution.output.generatedImage.sceneMotif})\n`
  );

  // 16. Memoria de decisiones/contradicciones, ciclo verificable de 5 etapas, observabilidad transversal y laboratorio controlado
  const evoTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'titan-evo-persist-'));
  try {
  const evoCore = createTitanCore({
    workspaceOptions: {
      decisionStoragePath: path.join(evoTmpDir, 'evo-decisions.json'),
    },
    boardBridge: createTitanBoardBridge(),
    bridgeStatusProvider: () => ({
      enabled: true,
      status: 'active',
      nodeId: 'test-bridge-node',
      channel: 'lan',
      rpcRequestsTotal: 2,
      rpcSuccessTotal: 2,
      rpcErrorsTotal: 0,
      externalRpcRequestsTotal: 1,
      bridgeStoreRecordsCount: 1,
      lastSeq: 1,
    }),
  });

  // 16a. Registro y evolución de decisiones + detección automática de contradicciones
  const decSession = 'titan-evo:sesion-1';
  const d1 = evoCore.recordDecision(decSession, {
    topic: 'tono-escena',
    decision: 'Mantener atmósfera de tormenta intensa con rayos',
    reason: 'Escena de combate naval inicial',
    stage: 'Planificar',
  });
  assert.ok(d1 && d1.entry.version === 1);
  assert.equal(d1.evolutionStatus, 'initial');
  assert.equal(d1.newAlerts.length, 0);

  const d2 = evoCore.recordDecision(decSession, {
    topic: 'tono-escena',
    decision: 'Mantener atmósfera de tormenta intensa con lluvia y rayos eléctricos',
    reason: 'Refinamiento visual manteniendo la misma dirección',
    stage: 'Planificar',
  });
  assert.ok(d2 && d2.entry.version === 2);
  assert.equal(d2.evolutionStatus, 'modified');
  assert.equal(d2.newAlerts.some((a) => a.kind === 'contradiction'), false);

  const d3 = evoCore.recordDecision(decSession, {
    topic: 'tono-escena',
    decision: 'Cambiar a ambiente de calma serena y descanso tranquilo',
    reason: 'Contradicción deliberada para validar alerta automática',
    stage: 'Verificar',
  });
  assert.ok(d3 && d3.entry.version === 3);
  assert.equal(d3.evolutionStatus, 'contradicted');
  assert.equal(d3.newAlerts.some((a) => a.kind === 'contradiction'), true);

  const decHistory = evoCore.getDecisionHistory(decSession);
  assert.ok(decHistory);
  assert.equal(decHistory.totalDecisions, 3);
  assert.equal(decHistory.contradictionsCount, 1);
  assert.ok(decHistory.alerts.length >= 1);

  // 16b. Ciclo verificable de 5 etapas (Comprender -> Planificar -> Ejecutar -> Verificar -> Entregar)
  const expectedStageOrder = ['Comprender', 'Planificar', 'Ejecutar', 'Verificar', 'Entregar'];

  const evoPlan = await evoCore.planByDepartments(
    'Robina analiza ruinas bajo tormenta con ilustración del faro, música intensa y resumen en canvas',
    { sessionId: decSession, forceFallback: true }
  );
  assert.deepEqual(
    evoPlan.cycleStages.map((s) => s.stage),
    expectedStageOrder
  );
  assert.equal(evoPlan.verificationReport.cycleCompleted, true);
  assert.equal(evoPlan.verificationReport.overallPassed, true);
  assert.ok(evoPlan.verificationReport.preValidations.length >= 2);
  assert.ok(evoPlan.verificationReport.postChecks.length >= 2);
  assert.ok(evoPlan.verificationReport.deliverySummary.length > 10);

  const evoWorkflow = await evoCore.runWorkflow({
    goal: 'Un submarino amarillo con música ambient y documento en canvas',
    sessionId: decSession,
    forceFallback: true,
  });
  assert.deepEqual(
    evoWorkflow.cycleStages.map((s) => s.stage),
    expectedStageOrder
  );
  assert.equal(evoWorkflow.verificationReport.cycleCompleted, true);
  assert.equal(evoWorkflow.verificationReport.overallPassed, true);

  const evoCoord = await evoCore.runTitanFunction('one_pice', {
    mode: 'coordinate',
    sessionId: decSession,
    forceFallback: true,
    coordination: {
      message: 'Tormenta fuerte cerca del arrecife, coordina defensa',
      sceneState: { island: 'Arrecife Norte', weather: 'tormenta', dangerLevel: 'alto' },
    },
  });
  assert.equal(evoCoord.output.kind, 'one_pice');
  assert.deepEqual(
    evoCoord.output.coordinationResult?.cycleStages?.map((s) => s.stage),
    expectedStageOrder
  );
  assert.equal(evoCoord.output.coordinationResult?.verificationReport?.cycleCompleted, true);

  // 16c. Observabilidad transversal por módulos, etapas, relaciones y estado puente ONE PICE
  const evoMetrics = evoCore.getPerformanceMetrics();
  assert.ok(evoMetrics.byModule?.['department-planner']);
  assert.ok(evoMetrics.byModule['department-planner'].executionsCount >= 1);
  assert.ok(evoMetrics.byModule?.['coordinated-workflow']);
  assert.ok(evoMetrics.byModule['coordinated-workflow'].executionsCount >= 1);
  assert.ok(evoMetrics.byModule?.['workspace-decisions']);
  assert.ok(evoMetrics.byModule['workspace-decisions'].executionsCount >= 3);
  assert.ok((evoMetrics.byStage?.Comprender?.runsCount ?? 0) >= 3);
  assert.ok((evoMetrics.byStage?.Entregar?.runsCount ?? 0) >= 3);
  assert.ok((evoMetrics.moduleRelations?.length ?? 0) >= 3);
  assert.equal(evoMetrics.decisionsSummary?.contradictionsDetected, 1);
  assert.equal(evoMetrics.onePiceBridgeStatus?.status, 'active');
  assert.equal(evoMetrics.onePiceBridgeStatus?.nodeId, 'test-bridge-node');

  // 16d. Laboratorio controlado con registro aislado sin mutar memoria de producción ni respuestas en vivo
  const beforeLabSnapshot = evoCore.getWorkspaceSnapshot(decSession);
  const beforeLabDecisions = evoCore.getDecisionHistory(decSession);
  const isolatedRegistry = createTitanLabFindingsRegistry({
    storageFilePath: path.join(evoTmpDir, 'isolated-lab.json'),
  });
  const evoLabReport = await runTitanLabSuite({
    titanCore: evoCore,
    forceFallback: true,
    registry: isolatedRegistry,
  });
  assert.equal(evoLabReport.isolatedMemory, true);
  assert.equal(evoLabReport.controlledRegistry?.isolatedOnly, true);
  assert.equal(evoLabReport.controlledRegistry?.mutatesProductionMemory, false);
  assert.equal(evoLabReport.controlledRegistry?.affectsLiveResponses, false);
  assert.equal((evoLabReport.findings?.length ?? 0), evoLabReport.totalCases);
  assert.ok((evoLabReport.patterns?.length ?? 0) >= 1);

  const afterLabSnapshot = evoCore.getWorkspaceSnapshot(decSession);
  const afterLabDecisions = evoCore.getDecisionHistory(decSession);
  assert.equal(afterLabSnapshot?.entriesCount, beforeLabSnapshot?.entriesCount);
  assert.equal(afterLabDecisions?.totalDecisions, beforeLabDecisions?.totalDecisions);

  console.log('16) Memoria de decisiones/contradicciones, ciclo de 5 etapas, observabilidad y laboratorio controlado OK:');
  console.log(
    `   - Decisiones: ${decHistory.totalDecisions} registradas, ${decHistory.contradictionsCount} contradicción detectada (${d3.newAlerts[0]?.description.slice(0, 65)}...)`
  );
  console.log(
    `   - Ciclo 5 etapas y observabilidad: módulos=${Object.keys(evoMetrics.byModule ?? {}).length}, relaciones=${evoMetrics.moduleRelations?.length ?? 0}, puente=${evoMetrics.onePiceBridgeStatus?.status}`
  );
  console.log(
    `   - Laboratorio controlado: ${evoLabReport.findings?.length ?? 0} hallazgos, ${evoLabReport.patterns?.length ?? 0} patrones aislados\n`
  );

  // 17. Persistencia acotada de decisiones y laboratorio (con fallback en RAM, cero rutas filtradas) + seguimiento aislado
  const persistedDecPath = path.join(evoTmpDir, 'bounded-decisions.json');
  const decEngine1 = createDecisionMemoryEngine({
    storageFilePath: persistedDecPath,
    maxDecisionsPerSession: 4,
    maxAlertsPerSession: 4,
    maxSessions: 5,
  });
  assert.equal(decEngine1.getPersistenceInfo().persistent, true);
  assert.equal(decEngine1.getPersistenceInfo().mode, 'disk');

  for (let i = 1; i <= 5; i += 1) {
    decEngine1.recordDecision('persist-sesion-1', {
      topic: i % 2 === 0 ? 'ritmo' : 'tono-escena',
      decision:
        i % 2 === 0
          ? `Ajustar BPM a ${70 + i * 20} con calma`
          : 'Activar tormenta eléctrica intensa',
      reason: `Iteración acotada ${i}`,
      stage: 'Planificar',
    });
  }
  const boundedSnap1 = decEngine1.getHistory('persist-sesion-1');
  assert.ok(boundedSnap1);
  assert.equal(boundedSnap1.totalDecisions, 4);

  const decEngineReloaded = createDecisionMemoryEngine({
    storageFilePath: persistedDecPath,
    maxDecisionsPerSession: 4,
    maxAlertsPerSession: 4,
    maxSessions: 5,
  });
  const recoveredDecHistory = decEngineReloaded.getHistory('persist-sesion-1');
  assert.ok(recoveredDecHistory);
  assert.equal(recoveredDecHistory.totalDecisions, 4);
  assert.equal(JSON.stringify(recoveredDecHistory).includes(evoTmpDir), false);

  // Fallback automático en RAM cuando la ruta no es escribible (archivo regular usado como directorio)
  const blockingFile = path.join(evoTmpDir, 'readonly-blocker');
  fs.writeFileSync(blockingFile, 'lock', 'utf8');
  const ramFallbackDecisions = createDecisionMemoryEngine({
    storageFilePath: path.join(blockingFile, 'decisions.json'),
  });
  const fallbackDecOut = ramFallbackDecisions.recordDecision('fallback-dec-1', {
    topic: 'modo-red',
    decision: 'Usar respaldo local determinista',
    reason: 'Simulación de disco no escribible',
  });
  assert.ok(fallbackDecOut);
  assert.equal(ramFallbackDecisions.getPersistenceInfo().persistent, false);
  assert.equal(ramFallbackDecisions.getPersistenceInfo().mode, 'ram-fallback');

  // Persistencia acotada de laboratorio + seguimiento aislado desde hallazgos (cubierto vs sigue activo)
  const persistedLabPath = path.join(evoTmpDir, 'bounded-lab.json');
  const labReg1 = createTitanLabFindingsRegistry({
    storageFilePath: persistedLabPath,
    maxFindings: 8,
    maxPatterns: 6,
    maxFollowUps: 6,
  });
  const labRun = await runTitanLabSuite({
    titanCore: evoCore,
    forceFallback: true,
    registry: labReg1,
  });
  assert.equal(labRun.controlledRegistry?.persistent, true);
  assert.equal(labRun.controlledRegistry?.storageMode, 'disk');

  const firstFinding = labRun.findings?.[0];
  assert.ok(firstFinding);
  const coveredFollowUp = await runTitanLabFollowUp({
    findingId: firstFinding.id,
    titanCore: evoCore,
    registry: labReg1,
    forceFallback: true,
  });
  assert.equal(coveredFollowUp.followUp.status, 'covered');
  assert.equal(coveredFollowUp.followUp.isolatedOnly, true);
  assert.equal(coveredFollowUp.followUp.mutatesProductionMemory, false);
  assert.equal(coveredFollowUp.followUp.affectsLiveResponses, false);

  const activeFollowUp = await runTitanLabFollowUp({
    findingId: firstFinding.id,
    titanCore: evoCore,
    registry: labReg1,
    customCase: {
      id: 'lab-failing-followup',
      label: 'Caso con fallo controlado',
      functionId: 'canvas',
      input: { prompt: 'Fallo controlado', forceFallback: true },
      validate: () => false,
    },
  });
  assert.equal(activeFollowUp.followUp.status, 'still-active');

  // Confirma que los seguimientos NO mutaron la memoria de producción de `evoCore`
  assert.equal(
    evoCore.getDecisionHistory(decSession)?.totalDecisions,
    beforeLabDecisions?.totalDecisions
  );

  // Recarga en nueva instancia de laboratorio y valida límites acotados y cero rutas filtradas
  const labRegReloaded = createTitanLabFindingsRegistry({
    storageFilePath: persistedLabPath,
    maxFindings: 8,
    maxPatterns: 6,
    maxFollowUps: 6,
  });
  const reloadedLabSnap = labRegReloaded.getFullSnapshot();
  assert.equal(reloadedLabSnap.registry.persistent, true);
  assert.equal(reloadedLabSnap.findings.length, 4);
  assert.equal(reloadedLabSnap.followUps.length, 2);
  assert.equal(reloadedLabSnap.followUps[0].status, 'covered');
  assert.equal(reloadedLabSnap.followUps[1].status, 'still-active');
  assert.equal(JSON.stringify(reloadedLabSnap).includes(evoTmpDir), false);

  const ramFallbackLab = createTitanLabFindingsRegistry({
    storageFilePath: path.join(blockingFile, 'findings.json'),
  });
  const ramFollowUp = await runTitanLabFollowUp({
    functionId: 'one_pice',
    titanCore: evoCore,
    registry: ramFallbackLab,
  });
  assert.equal(ramFollowUp.followUp.status, 'covered');
  assert.equal(ramFollowUp.registrySnapshot.registry.storageMode, 'ram-fallback');

  console.log('17) Persistencia acotada, fallback en RAM, cero rutas filtradas y seguimiento aislado de laboratorio OK:');
  console.log(
    `   - Decisiones recuperadas=${recoveredDecHistory.totalDecisions}, fallbackRAM=${ramFallbackDecisions.getPersistenceInfo().mode}`
  );
  console.log(
    `   - Lab recuperado=${reloadedLabSnap.findings.length} hallazgos / ${reloadedLabSnap.followUps.length} seguimientos (${reloadedLabSnap.followUps[0].status}, ${reloadedLabSnap.followUps[1].status})\n`
  );
  } finally {
    fs.rmSync(evoTmpDir, { recursive: true, force: true });
  }

  // 18. Coordinación por especialistas, remediación post-verificación, ciclo en askTitan y trazas transversales con Lab aislado
  const coordSession = 'titan-coord:sesion-18';
  const expectedStages = ['Comprender', 'Planificar', 'Ejecutar', 'Verificar', 'Entregar'];

  const fullCoord = await coordinateTitanProject(
    'Robina investiga ruinas bajo tormenta con ilustración épica, música intensa y resumen en canvas',
    { sessionId: coordSession, forceFallback: true }
  );
  assert.deepEqual(
    fullCoord.cycleStages.map((s) => s.stage),
    expectedStages
  );
  assert.equal(fullCoord.verificationReport.cycleCompleted, true);
  assert.equal(fullCoord.coherencePassed, true);
  assert.ok(fullCoord.specialistAssignments.length >= 3);
  assert.ok(fullCoord.consolidatedDeliverable.deliverablesByDepartment.length >= 3);

  // Prueba de dependencia rota + choque post-ejecución corregido automáticamente por remediación acotada
  const coordTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'titan-coord-test-'));
  try {
    const coordCore = createTitanCore({
      workspaceOptions: {
        decisionStoragePath: path.join(coordTmpDir, 'coord-decisions.json'),
      },
      boardBridge: createTitanBoardBridge(),
    });

    const remediatedCoord = await coordCore.coordinateProject(
      'Escena naval bajo tormenta con música intensa y acta final',
      {
        sessionId: coordSession,
        atmosphere: 'tormenta',
        forceFallback: true,
        autoResolveIncompatibilities: true,
        enablePostRemediation: true,
        customTasks: [
          {
            id: 'c-arte',
            department: 'arte-visual',
            functionId: 'crear_imagenes',
            title: 'Escena de barco en tormenta',
            dependsOn: ['dep-fantasma-rota'],
            atmosphereHint: 'tormenta',
            input: { prompt: 'Barco bajo tormenta nocturna', aspectRatio: '16:9', forceFallback: true },
          },
          {
            id: 'c-musica',
            department: 'audio-musica',
            functionId: 'crear_musica',
            title: 'Pista con BPM lento a remediar',
            dependsOn: ['c-arte'],
            atmosphereHint: 'tormenta',
            input: { prompt: 'Tema naval tenso', bpm: 72, forceFallback: true },
          },
          {
            id: 'c-canvas',
            department: 'estudio-canvas',
            functionId: 'canvas',
            title: 'Consolidado final',
            dependsOn: ['c-arte', 'c-musica'],
            input: { mode: 'document', title: 'Entrega Naval', prompt: 'Consolidar escena naval', forceFallback: true },
          },
        ],
      }
    );

    assert.equal(remediatedCoord.coherencePassed, true);
    assert.ok(remediatedCoord.incompatibilities.some((i) => i.kind === 'missing-dependency' && i.resolved));
    assert.ok(remediatedCoord.remediations.length >= 1);
    assert.ok((remediatedCoord.verificationReport.remediationsCount ?? 0) >= 1);
    assert.equal(
      remediatedCoord.specialistAssignments.some((a) => a.functionId === 'crear_musica' && a.remediated),
      true
    );

    // `askTitan` en petición multi-área expone las 5 etapas verificables
    const multiRoute = await askTitan({
      prompt: 'Crea imagen de volcán con música rock intensa y resumen en canvas',
      forceFallback: true,
    });
    assert.ok(multiRoute.selectedFunctions.length >= 2);
    assert.deepEqual(
      multiRoute.cycleStages?.map((s) => s.stage),
      expectedStages
    );
    assert.equal(multiRoute.verificationReport?.cycleCompleted, true);

    // Trazas transversales + aislamiento estricto al ejecutar sonda/suite en Lab
    const wsBeforeLab = coordCore.getWorkspaceSnapshot(coordSession);
    const decBeforeLab = coordCore.getDecisionHistory(coordSession);
    const coordLabRegistry = createTitanLabFindingsRegistry({
      storageFilePath: path.join(coordTmpDir, 'coord-lab.json'),
    });

    const coordProbe = await runTitanCoordinationRegressionProbe({
      goal: remediatedCoord.goal,
      issueDescription: remediatedCoord.remediations[0]?.actionTaken,
      functionId: 'crear_musica',
      titanCore: coordCore,
      registry: coordLabRegistry,
      forceFallback: true,
    });
    assert.equal(coordProbe.followUp.status, 'covered');
    assert.equal(coordProbe.followUp.isolatedOnly, true);
    assert.equal(coordProbe.followUp.mutatesProductionMemory, false);
    assert.equal(coordProbe.followUp.affectsLiveResponses, false);

    const wsAfterLab = coordCore.getWorkspaceSnapshot(coordSession);
    const decAfterLab = coordCore.getDecisionHistory(coordSession);
    assert.equal(wsAfterLab?.entriesCount, wsBeforeLab?.entriesCount);
    assert.equal(decAfterLab?.totalDecisions, decBeforeLab?.totalDecisions);

    const coordMetrics = coordCore.getPerformanceMetrics();
    assert.ok((coordMetrics.byModule?.['titan-coordinator']?.executionsCount ?? 0) >= 1);
    assert.ok((coordMetrics.byModule?.['lab-isolated']?.executionsCount ?? 0) >= 1);
    assert.ok((coordMetrics.recentTraces?.length ?? 0) >= 2);
    assert.equal(
      coordMetrics.recentTraces?.some((t) => t.component === 'lab-isolated' && t.isolatedLab === true),
      true
    );
    assert.equal(
      coordMetrics.recentTraces?.some((t) => t.component === 'titan-coordinator'),
      true
    );

    console.log('18) Coordinación por especialistas, remediación post-verificación y trazas transversales OK:');
    console.log(
      `   - Especialistas=${remediatedCoord.specialistAssignments.length}, remediaciones=${remediatedCoord.remediations.length}, trazas=${coordMetrics.recentTraces?.length ?? 0}, sondaLab=${coordProbe.followUp.status}\n`
    );
  } finally {
    fs.rmSync(coordTmpDir, { recursive: true, force: true });
  }

  // 19. Catálogo categorizado de TITÁN (Activa vs En preparación) y respeto estricto al lore en `one_pice`
  assert.ok(TITAN_FUNCTION_CATEGORIES.length >= 6);
  const flatCategoryItems = TITAN_FUNCTION_CATEGORIES.flatMap((group) => group.items);
  const activeItems = flatCategoryItems.filter((item) => item.status === 'active');
  const stubItems = flatCategoryItems.filter((item) => item.status === 'stub');
  assert.ok(activeItems.some((item) => item.linkedFunctionId === 'crear_imagenes'));
  assert.ok(activeItems.some((item) => item.linkedFunctionId === 'crear_musica'));
  assert.ok(activeItems.some((item) => item.linkedFunctionId === 'canvas'));
  assert.ok(activeItems.some((item) => item.linkedFunctionId === 'one_pice'));
  assert.ok(stubItems.length >= 4);
  assert.ok(flatCategoryItems.every((item) => item.subtitle.trim().length > 0));
  assert.ok(flatCategoryItems.some((item) => item.id === 'deep-research' && item.hasLabToggle));
  assert.ok(flatCategoryItems.some((item) => item.id === 'aprendizaje-guiado' && item.hasLabToggle));

  const strictLoreViaTitan = await runTitanFunction('one_pice', {
    prompt: '¿Puedes mostrar el algoritmo en JavaScript de Luffy y la fruta del diablo?',
    botId: 'robina',
    forceFallback: true,
  });
  assert.equal(strictLoreViaTitan.output.kind, 'one_pice');
  assert.equal(
    /javascript|algoritmo|luffy|fruta del diablo/i.test(strictLoreViaTitan.output.summaryText),
    false
  );

  console.log('19) Catálogo categorizado de TITÁN y lore estricto de ONE PICE OK:');
  console.log(
    `   - Categorías=${TITAN_FUNCTION_CATEGORIES.length}, activas=${activeItems.length}, en preparación=${stubItems.length}\n`
  );

  // 20. Separación limpia entre chat general, funciones especiales y contexto [one_pice]
  const presidentIntent = classifyTitanPromptIntent('¿Quién es el presidente de México?');
  assert.equal(presidentIntent.kind, 'general-chat');
  assert.equal(presidentIntent.matches.length, 0);

  const islandIntent = classifyTitanPromptIntent('¿Cuál es la isla más grande del mundo?');
  assert.equal(islandIntent.kind, 'general-chat');
  assert.equal(islandIntent.matches.length, 0);

  const pirateQuestionIntent = classifyTitanPromptIntent('¿Por qué los barcos flotan en el mar?');
  assert.equal(pirateQuestionIntent.kind, 'general-chat');
  assert.equal(pirateQuestionIntent.matches.length, 0);

  const explicitImageIntent = classifyTitanPromptIntent('Dibuja un faro sobre un acantilado al atardecer');
  assert.equal(explicitImageIntent.kind, 'special-functions');
  assert.equal(explicitImageIntent.matches[0].functionId, 'crear_imagenes');

  const isoCore = createTitanCore({
    workspaceOptions: { maxEntriesPerSession: 8 },
  });
  const isoSession = 'titan-isolation:1';
  await isoCore.runTitanFunction('one_pice', {
    sessionId: isoSession,
    mode: 'dialogue',
    botId: 'robina',
    prompt: 'Robina revisa las ruinas del puerto.',
    forceFallback: true,
  });

  const cleanImageAfterOnePice = await isoCore.runTitanFunction('crear_imagenes', {
    sessionId: isoSession,
    prompt: 'Paisaje de montañas nevadas al amanecer',
    aspectRatio: '16:9',
    forceFallback: true,
  });
  assert.equal(cleanImageAfterOnePice.output.kind, 'crear_imagenes');
  assert.equal(/robina|\[one_pice\]|one pice/i.test(cleanImageAfterOnePice.output.spec.visualPrompt), false);

  const cleanCanvasAfterOnePice = await isoCore.runTitanFunction('canvas', {
    sessionId: isoSession,
    mode: 'document',
    title: 'Resumen general',
    prompt: 'Prepara un documento sobre energías renovables',
    forceFallback: true,
  });
  assert.equal(cleanCanvasAfterOnePice.output.kind, 'canvas');
  const canvasJson = JSON.stringify(cleanCanvasAfterOnePice.output.artifact);
  assert.equal(/robina|\[one_pice\]|poneglifo/i.test(canvasJson), false);

  console.log('20) Separación de intención general y aislamiento de contexto ONE PICE verificados OK\n');

  // 21. Respaldo garantizado para chat general en TITÁN ante respuesta vacía/bloqueada
  const fallbackMath = buildGeneralChatFallbackReply('¿Cuánto es 24 * 5?');
  assert.equal(fallbackMath.includes('120'), true);

  const fallbackGreeting = buildGeneralChatFallbackReply('Hola, buenas tardes');
  assert.ok(fallbackGreeting.length > 10);

  const fallbackSensitive = buildGeneralChatFallbackReply('Tengo mucha ansiedad y síntomas fuertes', 'SAFETY');
  assert.ok(fallbackSensitive.length > 40);
  assert.equal(/el modelo no devolvio texto/i.test(fallbackSensitive), false);

  const fallbackGeneral = buildGeneralChatFallbackReply('¿Qué es la fotosíntesis?', 'OTHER');
  assert.ok(fallbackGeneral.length > 30);
  assert.equal(/el modelo no devolvio texto/i.test(fallbackGeneral), false);

  console.log('21) Respaldo garantizado de chat general en TITÁN verificado OK\n');

  // 22. Flujo consolidado: búsqueda en servidor con caché, 4 posturas, juicio crítico, juzgado, fallos y aprendizaje moderado
  const consultTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'titan-consult-test-'));
  try {
    let externalCallCount = 0;
    let shouldFailExternal = false;
    const searchService = createTitanSearchService({
      storageFilePath: path.join(consultTmpDir, 'search-cache.json'),
      defaultTtlMs: 2500,
      maxEntries: 16,
      externalSearcher: async (q) => {
        externalCallCount += 1;
        if (shouldFailExternal) {
          throw new Error(`Fallo externo simulado en ${consultTmpDir}`);
        }
        return {
          summary:
            q.toLowerCase().includes('contradic')
              ? 'Un reporte de 2025 afirma crecimiento del 12%. Sin embargo, otra fuente señala caída y datos sin confirmar.'
              : 'La energía solar fotovoltaica alcanzó un nuevo máximo en 2025 según informes públicos verificados. Su costo nivelado siguió bajando.',
          sources: [
            {
              title: 'Informe Energético Global 2025',
              uri: 'https://ejemplo.org/informe-2025',
              reliability: 'alta',
            },
            {
              title: 'Observatorio Técnico 2025',
              uri: 'https://ejemplo.org/observatorio-2025',
              reliability: 'alta',
            },
          ],
        };
      },
    });

    const isolatedLearning = createTitanModerateLearningEngine({
      storageFilePath: path.join(consultTmpDir, 'moderate-learning.json'),
    });

    const consultCore = createTitanCore({
      searchProvider: searchService.asProvider,
      learningEngine: isolatedLearning,
      workspaceOptions: {
        decisionStoragePath: path.join(consultTmpDir, 'decisions-base.json'),
      },
    });

    // Registrar una decisión previa de sesión y verificar que el aprendizaje moderado NO la muta
    const consultSession = 'titan-consult:sesion-22';
    consultCore.recordDecision(consultSession, {
      topic: 'criterio-fuentes',
      decision: 'Priorizar fuentes verificadas y explícitas',
      reason: 'Base de sesión estable',
      stage: 'Planificar',
    });
    const baseDecisionsBefore = consultCore.getDecisionHistory(consultSession)?.totalDecisions;

    // 22a. Primera consulta -> MISS de caché + ejecución completa del flujo consolidado
    const c1 = await consultCore.consultWithTribunal(
      '¿Cómo evolucionó la energía solar fotovoltaica en 2025?',
      { sessionId: consultSession }
    );
    assert.equal(externalCallCount, 1);
    assert.equal(c1.search.cacheHit, false);
    assert.equal(c1.search.offlineFallback, false);
    assert.equal(c1.agentReviews.length, 4);
    assert.deepEqual(
      c1.agentReviews.map((r) => r.agentId),
      ['afirmativa', 'critica-esceptica', 'viabilidad-contexto', 'verificacion-temporal']
    );
    assert.ok(c1.verdict.accepted.length >= 1);
    assert.ok(c1.verdict.confidenceScore >= 0.45);
    assert.equal(c1.learningUpdate.labValidated, true);
    assert.equal(c1.learningUpdate.isolatedOnly, true);
    assert.equal(c1.learningUpdate.mutatesBaseMemory, false);
    assert.ok(Math.abs(c1.learningUpdate.weightDeltas.afirmativa) <= 0.06);

    // 22b. Segunda consulta equivalente (sin tildes/mayúsculas) -> HIT de caché
    const c2 = await consultCore.consultWithTribunal(
      'como evoluciono la energia solar fotovoltaica en 2025',
      { sessionId: consultSession }
    );
    assert.equal(externalCallCount, 1);
    assert.equal(c2.search.cacheHit, true);
    assert.equal(c2.search.staleFallback, false);
    assert.ok(c2.faultsAndImprovements.some((f) => f.kind === 'cache-optimization'));

    // 22c. Consulta con contradicción interna -> Juicio crítico detecta contradicción + Juzgado matiza
    const cContradiction = await consultCore.consultWithTribunal(
      'Reporte con datos contradictorios sobre crecimiento actual',
      { sessionId: consultSession }
    );
    assert.ok(cContradiction.criticalJudgment.contradictionsFound >= 1);
    assert.ok(cContradiction.verdict.qualified.length >= 1);
    assert.ok(cContradiction.faultsAndImprovements.some((f) => f.kind === 'contradiction'));
    assert.ok(
      Math.abs(cContradiction.learningUpdate.weightDeltas['critica-esceptica']) <= 0.06
    );

    // 22d. Modo sin conexión / fallo de fuente sin caché -> offlineFallback seguro + rechazo de hechos no confirmados + cero rutas filtradas
    shouldFailExternal = true;
    const cOffline = await consultCore.consultWithTribunal(
      'Dato desconocido en vivo sin conexión actual',
      { sessionId: consultSession }
    );
    assert.equal(cOffline.search.offlineFallback, true);
    assert.ok(cOffline.verdict.rejected.length >= 1);
    assert.equal(cOffline.criticalJudgment.unverifiedClaimsCount >= 1, true);
    assert.equal(JSON.stringify(cOffline).includes(consultTmpDir), false);

    // 22e. Caché vencida con fallo externo -> staleFallback seguro
    const shortTtlSearch = createTitanSearchService({
      enablePersistence: false,
      defaultTtlMs: 100,
      externalSearcher: async () => {
        if (shouldFailExternal) throw new Error('Red caída');
        return {
          summary: 'Dato vigente verificado en primer intento para prueba de caché vencida.',
          sources: [{ title: 'Fuente TTL', uri: 'https://ejemplo.org/ttl', reliability: 'alta' }],
        };
      },
    });
    shouldFailExternal = false;
    const freshRes = await shortTtlSearch.search('Tema volatil con TTL corto');
    assert.equal(freshRes.cacheHit, false);
    await new Promise((resolve) => setTimeout(resolve, 130));
    shouldFailExternal = true;
    const staleRes = await shortTtlSearch.search('Tema volatil con TTL corto', {
      allowStaleOnFailure: true,
    });
    assert.equal(staleRes.cacheHit, true);
    assert.equal(staleRes.staleFallback, true);
    assert.ok(shortTtlSearch.getStats().staleFallbacks >= 1);

    // Confirmar cotas estrictas de aprendizaje moderado, persistencia y cero mutación en memoria base
    const learningSnap = consultCore.getModerateLearningSnapshot();
    assert.equal(learningSnap.state.isolatedOnly, true);
    assert.equal(learningSnap.state.mutatesBaseMemory, false);
    assert.ok(learningSnap.state.totalCyclesApplied >= 4);
    for (const w of Object.values(learningSnap.state.stanceWeights)) {
      assert.ok(w >= learningSnap.bounds.minWeight && w <= learningSnap.bounds.maxWeight);
    }
    assert.equal(
      consultCore.getDecisionHistory(consultSession)?.totalDecisions,
      baseDecisionsBefore
    );

    // Observabilidad transversal incluye módulos nuevos
    const consultMetrics = consultCore.getPerformanceMetrics();
    assert.ok((consultMetrics.byModule?.['search-cache']?.executionsCount ?? 0) >= 4);
    assert.ok((consultMetrics.byModule?.['critical-tribunal']?.executionsCount ?? 0) >= 4);
    assert.ok((consultMetrics.byModule?.['moderate-learning']?.executionsCount ?? 0) >= 4);

    // Integración en runTitanGeneralChat con consultRunner sin errores aunque no haya API key externa
    const chatIntegrated = await runTitanGeneralChat({
      message: '¿Cómo evolucionó la energía solar fotovoltaica en 2025?',
      sessionId: consultSession,
      consultRunner: (q, opts) => consultCore.consultWithTribunal(q, opts),
    });
    assert.equal(chatIntegrated.ok, true);
    assert.ok(chatIntegrated.reply.trim().length > 20);
    assert.ok(chatIntegrated.deliberation);

    console.log('22) Flujo consolidado (caché búsqueda, 4 posturas, juicio crítico, juzgado y aprendizaje moderado) OK:');
    console.log(
      `   - Caché hits=${searchService.getStats().hits}, confianza c1=${c1.verdict.confidenceBand} (${c1.verdict.confidenceScore}), aprendizaje ciclos=${learningSnap.state.totalCyclesApplied}\n`
    );
  } finally {
    fs.rmSync(consultTmpDir, { recursive: true, force: true });
  }

  // 23. Parser abierto DuckDuckGo HTML/Lite, filtrado SSRF de enlaces, sourceOrigin y verificación temporal estricta
  const ddgSampleHtml = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fes.wikipedia.org%2Fwiki%2FEjemplo_Actual">Ejemplo Actual - Wikipedia</a>
      <a class="result__snippet">Persona nacida en 1978, es el titular vigente desde agosto de 2026.</a>
    </div>
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=http%3A%2F%2F127.0.0.1%3A8080%2Finterno">Enlace Loopback Bloqueado</a>
      <a class="result__snippet">No debe pasar filtro SSRF.</a>
    </div>
    <div class="result">
      <a class="result__a" href="javascript:alert(1)">Script Bloqueado</a>
      <a class="result__snippet">Esquema inseguro.</a>
    </div>
  `;
  const parsedDdg = parseDuckDuckGoHtml(ddgSampleHtml);
  assert.equal(parsedDdg.length, 1);
  assert.equal(parsedDdg[0].uri, 'https://es.wikipedia.org/wiki/Ejemplo_Actual');
  assert.equal(parsedDdg[0].title, 'Ejemplo Actual - Wikipedia');

  const ddgLiteHtml = `
    <table>
      <tr><td><a rel="nofollow" href="https://noticias.ejemplo.org/actualidad-2026" class='result-link'>Nota de Actualidad 2026</a></td></tr>
      <tr><td class='result-snippet'>Confirmación oficial publicada en diciembre de 2026.</td></tr>
    </table>
  `;
  const parsedDdgLite = parseDuckDuckGoHtml(ddgLiteHtml);
  assert.equal(parsedDdgLite.length, 1);
  assert.equal(parsedDdgLite[0].uri, 'https://noticias.ejemplo.org/actualidad-2026');

  // Lector abierto r.jina.ai con validación SSRF y limpieza de texto
  assert.equal(
    buildJinaReaderUrl('https://es.wikipedia.org/wiki/Colombia'),
    'https://r.jina.ai/https://es.wikipedia.org/wiki/Colombia'
  );
  assert.equal(buildJinaReaderUrl('http://127.0.0.1:8080/secreto'), null);
  assert.equal(buildJinaReaderUrl('https://r.jina.ai/https://otra-url.com'), null);
  assert.equal(buildJinaReaderUrl('file:///etc/passwd'), null);
  const cleanedJina = parseJinaReaderText(
    'Title: Demo\nURL Source: https://ejemplo.org\nMarkdown Content:\nEste es el párrafo principal de información actualizada para la consulta.'
  );
  assert.equal(cleanedJina.includes('Title: Demo'), false);
  assert.equal(cleanedJina.includes('párrafo principal de información actualizada'), true);

  const temporalSearch = createTitanSearchService({
    enablePersistence: false,
    externalSearcher: async () => ({
      provider: 'live-web',
      providersUsed: ['wikipedia-es', 'wikidata', 'duckduckgo-html', 'jina-reader'],
      summary:
        'Perfil vigente (Bogotá, 31 de julio de 1978) es un abogado colombiano. Asumió el cargo desde el 7 de agosto de 2026. Su antecesor fue presidente hasta 2022.',
      sources: [
        {
          title: 'Fuente Viva 2026',
          uri: 'https://es.wikipedia.org/wiki/Fuente_Viva_2026',
          snippet: 'Asumió el cargo desde el 7 de agosto de 2026.',
          reliability: 'alta',
        },
      ],
    }),
  });
  const temporalCore = createTitanCore({
    searchProvider: temporalSearch.asProvider,
  });

  const tLive = await temporalCore.consultWithTribunal('¿Quién es el presidente actual?', {
    sessionId: 'titan-temporal:1',
  });
  assert.equal(tLive.search.sourceOrigin, 'live-web');
  assert.deepEqual(tLive.search.providersUsed, [
    'wikipedia-es',
    'wikidata',
    'duckduckgo-html',
    'jina-reader',
  ]);
  assert.ok(tLive.serverTimestamp && tLive.serverTimestamp.includes('T'));
  assert.ok(
    tLive.verdict.accepted.some((a) => a.statement.includes('7 de agosto de 2026')),
    'Debe aceptar la evidencia vigente en vivo'
  );
  assert.ok(
    tLive.verdict.accepted.some((a) => a.statement.includes('1978')),
    'No debe rechazar fecha de nacimiento biográfica en presente'
  );
  assert.ok(
    tLive.verdict.rejected.some((r) => r.statement.includes('hasta 2022')),
    'Debe descartar referencia obsoleta pasada'
  );

  const tCached = await temporalCore.consultWithTribunal('¿Quién es el presidente actual?', {
    sessionId: 'titan-temporal:1',
  });
  assert.equal(tCached.search.sourceOrigin, 'cache');
  assert.equal(tCached.search.cacheHit, true);
  assert.deepEqual(tCached.search.providersUsed, [
    'wikipedia-es',
    'wikidata',
    'duckduckgo-html',
    'jina-reader',
  ]);

  console.log('23) Fuentes abiertas directas, r.jina.ai, sourceOrigin y verificación temporal estricta OK\n');

  // 24. Prevención estricta de falsos disparos de imágenes por meta-preguntas, palabras sueltas o subcadenas
  const accidentalImagePrompts = [
    '¿Por qué no puedes generar imágenes como las otras IAs?',
    '¿Cómo se genera una imagen con inteligencia artificial?',
    '¿Puedes crear imágenes?',
    'Hamburguesas',
    'Tiburones',
    'Submarino',
    'Quiero aprender historia',
    '¿Cuánto mide un tiburón blanco?',
    '¿Qué es una ilustración?',
    'No generes una imagen, solo dime qué es un faro',
  ];
  for (const samplePrompt of accidentalImagePrompts) {
    const classified = classifyTitanPromptIntent(samplePrompt);
    assert.equal(
      classified.kind,
      'general-chat',
      `No debe activar funciones especiales para "${samplePrompt}"`
    );
    assert.deepEqual(classified.matches, []);
  }

  const tsLearning = classifyTitanPromptIntent('Quiero aprender a programar en TypeScript');
  assert.equal(
    tsLearning.matches.some((m) => m.functionId === 'crear_imagenes'),
    false
  );

  const explicitFoodImg = classifyTitanPromptIntent('Crea una imagen de unas hamburguesas');
  assert.equal(explicitFoodImg.kind, 'special-functions');
  assert.equal(explicitFoodImg.matches[0]?.functionId, 'crear_imagenes');

  const explicitPluralImg = classifyTitanPromptIntent('Genera unas fotos de un faro costero');
  assert.equal(explicitPluralImg.kind, 'special-functions');
  assert.equal(explicitPluralImg.matches[0]?.functionId, 'crear_imagenes');

  console.log('24) Prevención de falsos disparos de imágenes verificada OK\n');

  // 25. Aislamiento de contexto en Canvas al cambiar de función sin arrastre de salidas previas no pertinentes
  const switchCore = createTitanCore({
    workspaceOptions: { maxEntriesPerSession: 8 },
  });
  const switchSession = 'titan-switch:clean-canvas';
  await switchCore.runTitanFunction('crear_imagenes', {
    sessionId: switchSession,
    prompt: 'Faro minimalista sobre acantilado iluminado al atardecer',
    aspectRatio: '16:9',
    forceFallback: true,
  });

  const cleanCanvasSwitch = await switchCore.runTitanFunction('canvas', {
    sessionId: switchSession,
    mode: 'slides',
    title: 'Lanzamiento de producto',
    prompt: 'Presentación ejecutiva de 4 diapositivas sobre producto y métricas',
    forceFallback: true,
  });
  assert.equal(cleanCanvasSwitch.output.kind, 'canvas');
  const cleanCanvasStr = JSON.stringify(cleanCanvasSwitch.output.artifact);
  assert.equal(cleanCanvasStr.includes('[crear_imagenes]'), false);
  assert.equal(/faro|acantilado|lighthouse/i.test(cleanCanvasStr), false);

  console.log('25) Aislamiento de contexto entre funciones (Canvas limpio) verificado OK\n');

  // 26. Ocultación de fuentes por defecto, Deep Research, Director de Arte, formato 3:4, estilos, edición iterativa y cero llamadas pagas
  assert.equal(shouldExposeChatSources('¿Quién es el presidente de México?'), false);
  assert.equal(shouldExposeChatSources('¿Qué llevo a mi cita médica mañana?'), false);
  assert.equal(shouldExposeChatSources('Dame fuentes y enlaces sobre energía solar'), true);
  assert.equal(shouldExposeChatSources('Incluye referencias y bibliografía'), true);
  assert.equal(
    shouldExposeChatSources('¿Qué es la energía geotérmica?', { deepResearch: true }),
    true
  );
  assert.equal(
    stripUnsolicitedSourceBlocks(
      'Texto principal de respuesta sobre [Wikipedia](https://es.wikipedia.org/wiki/Sol).\n\n**Fuentes:**\n- Wikipedia: https://es.wikipedia.org/wiki/Sol'
    ),
    'Texto principal de respuesta sobre Wikipedia.'
  );

  const mockConsultRunner = async (query: string): Promise<TitanDeliberationConsultResult> => ({
    consultId: 'consult-test-sources',
    query,
    serverTimestamp: '2026-12-06T00:00:00.000Z',
    finalAnswer: 'La energía solar convierte radiación electromagnética del sol en electricidad o calor.',
    search: {
      query,
      normalizedKey: query.toLowerCase(),
      summary: 'La energía solar convierte radiación solar en electricidad.',
      sources: [
        {
          title: 'Energía solar fotovoltaica - Wikipedia',
          uri: 'https://es.wikipedia.org/wiki/Energ%C3%ADa_solar_fotovoltaica',
          snippet: 'Conversión directa de radiación solar en electricidad.',
          reliability: 'alta',
        },
      ],
      evidence: [
        {
          id: 'ev-1',
          statement: 'La energía solar convierte radiación solar en electricidad.',
          sourceUri: 'https://es.wikipedia.org/wiki/Energ%C3%ADa_solar_fotovoltaica',
          sourceTitle: 'Energía solar fotovoltaica - Wikipedia',
          temporalTag: 'vigente',
          verified: true,
        },
      ],
      cacheHit: false,
      staleFallback: false,
      offlineFallback: false,
      provider: 'live-web',
      sourceOrigin: 'live-web',
      providersUsed: ['wikipedia-es'],
      serverTimestamp: '2026-12-06T00:00:00.000Z',
      fetchedAt: '2026-12-06T00:00:00.000Z',
      expiresAt: '2026-12-06T01:00:00.000Z',
      ttlMs: 3600000,
      latencyMs: 12,
    },
    agentReviews: [],
    criticalJudgment: {
      overallRigorScore: 0.92,
      contradictionsFound: 0,
      incompleteDataCount: 0,
      unverifiedClaimsCount: 0,
      challenges: [],
      unresolvedGaps: [],
      summary: 'Sin contradicciones críticas.',
      latencyMs: 3,
    },
    verdict: {
      verdictId: 'verdict-test-1',
      accepted: [
        {
          statement: 'La energía solar convierte radiación solar en electricidad o calor.',
          rationale: 'Evidencia enciclopédica consistente.',
          sourcesCount: 1,
        },
      ],
      qualified: [],
      rejected: [],
      confidenceScore: 0.9,
      confidenceBand: 'alta',
      verdictSummary: 'Hecho verificado con evidencia directa.',
      rulingRationale: 'Consenso técnico estándar.',
      weightedScoreBreakdown: {
        afirmativa: 0.92,
        'critica-esceptica': 0.88,
        'viabilidad-contexto': 0.9,
        'verificacion-temporal': 0.9,
      },
      latencyMs: 4,
    },
    faultsAndImprovements: [],
    learningUpdate: {
      cycleId: 'cycle-test-1',
      applied: false,
      labValidated: true,
      validationReason: 'Solo lectura de prueba.',
      isolatedOnly: true,
      mutatesBaseMemory: false,
      weightDeltas: {
        afirmativa: 0,
        'critica-esceptica': 0,
        'viabilidad-contexto': 0,
        'verificacion-temporal': 0,
      },
      calibrationDelta: 0,
      rigorDelta: 0,
      ttlAdjustmentMs: 0,
      faultsProcessed: 0,
      recordedAt: '2026-12-06T00:00:00.000Z',
    },
    learningState: {
      version: 1,
      stanceWeights: {
        afirmativa: 1,
        'critica-esceptica': 1,
        'viabilidad-contexto': 1,
        'verificacion-temporal': 1,
      },
      confidenceCalibrationOffset: 0,
      recommendedSearchTtlMs: 3600000,
      rigorPenaltyFactor: 1,
      totalCyclesApplied: 0,
      maxStepDelta: 0.05,
      isolatedOnly: true,
      mutatesBaseMemory: false,
      persistenceMode: 'ram-fallback',
      updatedAt: '2026-12-06T00:00:00.000Z',
    },
    cycleStages: [],
    totalLatencyMs: 20,
    recordedAt: '2026-12-06T00:00:00.000Z',
  });

  const normalChat = await runTitanGeneralChat({
    message: '¿Cómo funciona la energía solar?',
    consultRunner: mockConsultRunner,
  });
  assert.deepEqual(normalChat.sources, [], 'Chat normal no debe exponer chips de fuentes');

  const explicitSourcesChat = await runTitanGeneralChat({
    message: 'Dame fuentes sobre energía solar',
    consultRunner: mockConsultRunner,
  });
  assert.ok(explicitSourcesChat.sources.length >= 1, 'Debe exponer fuentes cuando se piden');

  const deepResearchChat = await runTitanGeneralChat({
    message: '¿Cómo funciona la energía solar?',
    deepResearch: true,
    consultRunner: mockConsultRunner,
  });
  assert.ok(deepResearchChat.sources.length >= 1, 'Deep Research debe exponer fuentes');

  // Cero llamadas automáticas pagas por defecto en adaptadores de servidor y crear_imagenes
  const defaultServerAdapters = createServerTitanMediaAdapters();
  assert.equal(defaultServerAdapters.allowRemoteOffloadDefault, false);

  const styledBurger = await runTitanFunction('crear_imagenes', {
    prompt: 'una hamburguesa artesanal sobre mesa de madera',
    aspectRatio: '3:4',
    stylePreset: 'editorial',
  });
  assert.equal(styledBurger.output.kind, 'crear_imagenes');
  assert.equal(styledBurger.trace.fallbackUsed, true);
  assert.equal(styledBurger.trace.provider, 'titan-local');
  assert.equal(styledBurger.output.generatedImage.provider, 'local-procedural-svg');
  assert.equal(styledBurger.output.generatedImage.width, 540);
  assert.equal(styledBurger.output.generatedImage.height, 720);
  assert.ok(styledBurger.output.spec.artDirection);
  assert.equal(styledBurger.output.spec.artDirection?.styleId, 'editorial');
  assert.equal(styledBurger.output.spec.artDirection?.isIterativeEdit, false);
  assert.ok(styledBurger.output.spec.artDirection?.lighting);
  assert.ok(styledBurger.output.spec.artDirection?.framing);
  const burgerSvg = decodeURIComponent(styledBurger.output.generatedImage.dataUrl.split(',')[1] ?? '');
  assert.ok(burgerSvg.includes('data-style="editorial"'));

  const iterativeStormEdit = await runTitanFunction('crear_imagenes', {
    prompt: 'agrega tormenta nocturna con lluvia e iluminación neón',
    aspectRatio: '16:9',
    stylePreset: 'neon',
    previousImageContext: {
      prompt: 'una hamburguesa artesanal sobre mesa de madera',
      visualPrompt: styledBurger.output.spec.visualPrompt,
      styleId: 'editorial',
      styleDirection: styledBurger.output.spec.styleDirection,
      aspectRatio: '3:4',
      paletteHex: styledBurger.output.generatedImage.paletteHex,
      sceneMotif: styledBurger.output.generatedImage.sceneMotif,
    },
  });
  assert.equal(iterativeStormEdit.output.kind, 'crear_imagenes');
  assert.equal(iterativeStormEdit.output.spec.action, 'edit');
  assert.equal(iterativeStormEdit.trace.fallbackUsed, true);
  assert.equal(iterativeStormEdit.output.generatedImage.width, 800);
  assert.equal(iterativeStormEdit.output.generatedImage.height, 450);
  assert.equal(iterativeStormEdit.output.spec.artDirection?.isIterativeEdit, true);
  assert.ok(
    (iterativeStormEdit.output.spec.artDirection?.continuityNote ?? '').includes('hamburguesa artesanal')
  );

  const loopbackPortrait = runLocalLoopbackImageAdapter({
    prompt: 'faro costero al amanecer',
    aspectRatio: '3:4',
    styleDirection: 'Acuarela luminosa',
  });
  assert.equal(loopbackPortrait.width, 540);
  assert.equal(loopbackPortrait.height, 720);
  assert.equal(loopbackPortrait.adapterName, 'titan-loopback-image-adapter');

  console.log('26) Fuentes ocultas, Deep Research, Director de Arte, 3:4, edición iterativa y cero APIs pagas OK\n');
}

runTitanConsoleSuite().catch((error) => {
  console.error('Error en la prueba de consola de TITÁN:', error);
  process.exit(1);
});
