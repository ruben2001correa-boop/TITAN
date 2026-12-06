import assert from 'node:assert/strict';
import { checkCrossAgentCoherence, scoreAgentForScene } from '../src/core/autonomousScout.ts';
import { createDialogueEngine } from '../src/core/dialogueEngine.ts';
import { validateDialogueReply } from '../src/core/hallucinationGuard.ts';
import { createInMemoryStore } from '../src/core/memoryStore.ts';
import { BOT_PRESETS } from '../src/core/presets.ts';
import { createToolRegistry } from '../src/core/toolRegistry.ts';
import {
  CHARACTER_PROFILES,
  CREW_MEMBER_IDS,
  ISLAND_NPC_ROLES,
  SHIP_BOT_PERSONALITIES,
} from '../src/core/worldKnowledge.ts';
import { configureGameDialogueBridge } from '../src/game/dialogueBridge.ts';
import {
  coordinateSceneWithTeam,
  CREW_PERSONA_PROFILES,
  talkToCrewRoundtable,
  talkToIslandNpc,
  talkToShipBot,
} from '../src/game/npcConversations.ts';

/**
 * PRUEBA INTEGRAL DE CONSOLA — PISO 11 AVANZADO
 * (COBERTURA UNIVERSAL + COORDINADOR DINÁMICO DE ESCENA + COHERENCIA CRUZADA)
 *
 * Ejecutar con:
 *   npm run test:console
 */

async function runFloor11ConsoleDemo() {
  console.log('=== PRUEBA PISO 11: COORDINADOR DINÁMICO Y COBERTURA UNIVERSAL ===\n');

  const engine = createDialogueEngine({
    memoryStore: createInMemoryStore(8),
    maxHistoryTurns: 8,
    reasoningTimeoutMs: 120,
  });

  // 1. Verificación del catálogo depurado y roles universales
  const excludedIds = ['pipo', 'kiko'];
  for (const excluded of excludedIds) {
    assert.equal(
      (CREW_MEMBER_IDS as readonly string[]).includes(excluded),
      false,
      `${excluded} no debe estar en CREW_MEMBER_IDS`
    );
    assert.equal(
      CHARACTER_PROFILES.some((p) => p.id === excluded),
      false,
      `${excluded} no debe estar en CHARACTER_PROFILES`
    );
    assert.equal(
      BOT_PRESETS.some((p) => p.botId === excluded),
      false,
      `${excluded} no debe estar en BOT_PRESETS`
    );
  }
  assert.equal(
    BOT_PRESETS.some((p) => !p.isCatalog && p.botId === 'personaje-libre'),
    true,
    'Debe mantenerse soporte para personaje personalizado'
  );
  assert.equal(ISLAND_NPC_ROLES.length, 7);
  assert.equal(SHIP_BOT_PERSONALITIES.length, 5);

  console.log(
    `1) Catálogo depurado (${CREW_PERSONA_PROFILES.length} tripulantes, ${ISLAND_NPC_ROLES.length} roles de isla, ${SHIP_BOT_PERSONALITIES.length} personalidades de bot de barco): ${CREW_MEMBER_IDS.join(', ')}\n`
  );

  // 2. Reporte de madurez integral de los 11 pisos
  const maturityReport = engine.getMaturityReport(false);
  assert.equal(maturityReport.contractVersion, '11.0');
  assert.equal(maturityReport.currentFloor, 11);
  assert.equal(maturityReport.ready, true);
  assert.equal(maturityReport.floors.length, 11);
  assert.equal(maturityReport.islandNpcRolesCount, 7);
  assert.equal(maturityReport.shipBotPersonalitiesCount, 5);
  console.log(
    `2) Reporte Piso 11: ready=${maturityReport.ready}, modo=${maturityReport.resilienceMode}, pisos=${maturityReport.floors.filter((f) => f.active).length}/11`
  );
  console.log(
    maturityReport.floors.map((f) => `   [Piso ${f.floor}] ${f.name}: ${f.active ? 'OK' : 'FAIL'}`).join('\n')
  );
  console.log('\n---------------------------------------------\n');

  // 3. Cobertura universal: Tripulante + NPCs de isla (armero/hacker) + Bot de barco (calculador) + Libre
  const crewReply = await engine.replyTo({
    botId: 'robina',
    sessionId: 'one-pice:jugador-1:robina',
    message: '¿Qué sabes realmente del Siglo Vacío y los poneglifos?',
  });
  assert.equal(crewReply.metadata.subjectType, 'crew');
  assert.equal(crewReply.metadata.floor11?.floor, 11);
  assert.equal(crewReply.metadata.maturity.floor, 11);

  const islandArmero = await engine.replyTo({
    botId: 'npc-puerto-armero',
    botName: 'Maese Tobías',
    subjectType: 'island-npc',
    npcRole: 'armero',
    message: 'Necesito pólvora seca y revisar el cañón de proa antes de la tormenta.',
    sceneState: {
      island: 'Puerto Hierro',
      weather: 'llovizna salina',
      dangerLevel: 'medio',
    },
  });
  assert.equal(islandArmero.metadata.subjectType, 'island-npc');
  assert.equal(islandArmero.metadata.guardStatus, 'passed');

  const islandHacker = await engine.replyTo({
    botId: 'npc-farola-hacker',
    botName: 'Silas Cifra',
    subjectType: 'island-npc',
    npcRole: 'hacker',
    message: 'Interceptamos un código naval de la Marina en la baliza del muelle.',
    sceneState: {
      island: 'Puerto Niebla',
      weather: 'niebla densa',
      dangerLevel: 'medio',
    },
  });
  assert.equal(islandHacker.metadata.subjectType, 'island-npc');
  assert.equal(islandHacker.metadata.guardStatus, 'passed');

  const shipBotCaptain = await engine.replyTo({
    botId: 'capitan-veloz-3',
    botName: 'Capitán Darío',
    subjectType: 'ship-bot',
    botPersonality: 'calculador',
    botRank: 'Veterano',
    botActivityState: 'mar',
    affinity: 'desconfiado',
    message: '¿Vas a cruzar el estrecho con esa flota vigilando la ruta?',
    sceneState: {
      island: 'Estrecho Grifo',
      weather: 'mar picada',
      dangerLevel: 'medio',
    },
  });
  assert.equal(shipBotCaptain.metadata.subjectType, 'ship-bot');
  assert.equal(shipBotCaptain.metadata.floor11?.floor, 11);

  const customCharacter = await engine.replyTo({
    botId: 'capitan-coral',
    botName: 'Capitana Coral',
    role: 'Cartógrafa independiente de aguas profundas',
    tone: 'serio',
    message: '¿Qué ruta recomiendas para evitar a la Marina?',
  });
  assert.equal(customCharacter.metadata.subjectType, 'custom');
  assert.equal(customCharacter.metadata.isCatalogCharacter, false);

  console.log('3) Cobertura universal verificada:');
  console.log(`   - Tripulante (${crewReply.metadata.botName}): "${crewReply.reply}"`);
  console.log(`   - NPC Isla armero (${islandArmero.metadata.botName}): "${islandArmero.reply}"`);
  console.log(`   - NPC Isla descifrador (${islandHacker.metadata.botName}): "${islandHacker.reply}"`);
  console.log(`   - Bot Barco (${shipBotCaptain.metadata.botName}): "${shipBotCaptain.reply}"`);
  console.log(`   - Personalizado (${customCharacter.metadata.botName}): "${customCharacter.reply}"`);
  console.log('\n---------------------------------------------\n');

  // 4. Coordinador dinámico de escena (Piso 11): calma vs crisis multi-dominio
  const calmAptitude = scoreAgentForScene('robina', {
    message: 'Descifremos este poneglifo del Siglo Vacío.',
  });
  const vegaCalmAptitude = scoreAgentForScene('vega', {
    message: 'Descifremos este poneglifo del Siglo Vacío.',
  });
  assert.ok(
    calmAptitude.score > vegaCalmAptitude.score,
    'Robina debe puntuar más alto que Vega en consulta de poneglifos'
  );

  const calmScene = await engine.coordinateScene({
    message: 'Buenos días, ¿cómo va todo por la isla?',
    candidates: ['vega', 'nerea', 'robina'],
    sceneState: {
      island: 'Bahía Serena',
      weather: 'brisa suave',
      dangerLevel: 'bajo',
    },
  });
  assert.equal(calmScene.supportAgents.length, 0);
  assert.equal(calmScene.floor11Trace.floor, 11);
  assert.equal(calmScene.coherence.passed, true);

  const crisisScene = await engine.coordinateScene({
    message: '¡Tormenta eléctrica y dos galeones de la Marina nos bloquean! Hay heridos y el rumbo peligra.',
    candidates: [
      'vega',
      'nerea',
      'choppo',
      'morgana',
      {
        botId: 'puerto-armero',
        botName: 'Maese Tobías',
        subjectType: 'island-npc',
        npcRole: 'armero',
      },
      {
        botId: 'flota-sur-1',
        botName: 'Capitán Darío',
        subjectType: 'ship-bot',
        botPersonality: 'calculador',
        botRank: 'Comandante',
        botActivityState: 'combate',
      },
    ],
    sceneState: {
      island: 'Arrecife Negro',
      weather: 'tormenta eléctrica',
      dangerLevel: 'alto',
      situation: 'patrulla hostil cerrando la bocana',
    },
    maxSupportAgents: 2,
  });
  assert.ok(crisisScene.supportAgents.length >= 1 && crisisScene.supportAgents.length <= 2);
  assert.equal(crisisScene.coherence.passed, true);
  assert.equal(crisisScene.floor11Trace.supportUsed, true);
  assert.equal(crisisScene.floor11Trace.floor, 11);

  // Verificación directa de coherencia cruzada ante contradicción y réplica duplicada
  const coherenceCheck = checkCrossAgentCoherence(
    [
      {
        ...crisisScene.leadAgent.response,
        reply: 'Veo mar en calma total frente al puerto.',
      },
      {
        ...crisisScene.leadAgent.response,
        reply: 'Veo mar en calma total frente al puerto.',
        metadata: {
          ...crisisScene.leadAgent.response.metadata,
          characterId: 'morgana',
          botName: 'Morgana',
          recommendedAction: 'Mantengo mi espada lista para proteger la borda.',
        },
      },
    ],
    {
      island: 'Arrecife Negro',
      weather: 'tormenta eléctrica',
      dangerLevel: 'alto',
    }
  );
  assert.equal(coherenceCheck.report.contradictionsFound, 2);
  assert.equal(coherenceCheck.report.adjustmentsApplied, 2);
  assert.equal(coherenceCheck.report.passed, true);

  console.log('4) Coordinación dinámica Piso 11 y coherencia cruzada:');
  console.log(
    `   - Escena tranquila -> líder único: ${calmScene.leadAgent.botName} (score=${calmScene.leadAgent.aptitude.score}), apoyos=${calmScene.supportAgents.length}`
  );
  console.log(
    `   - Escena crítica -> líder: ${crisisScene.leadAgent.botName} (${crisisScene.leadAgent.subjectType}, score=${crisisScene.leadAgent.aptitude.score}), apoyos: ${crisisScene.supportAgents.map((s) => `${s.botName}(${s.aptitude.score})`).join(', ')}`
  );
  console.log(
    `   - Coherencia cruzada sintética: contradicciones=${coherenceCheck.report.contradictionsFound}, ajustes=${coherenceCheck.report.adjustmentsApplied}, passed=${coherenceCheck.report.passed}`
  );
  console.log('\n---------------------------------------------\n');

  // 5. Respaldo local garantizado ante timeout / fuga técnica + guardia Piso 5
  const failingEngine = createDialogueEngine({
    timeoutMs: 120,
    externalModel: async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return { reply: 'Robina dice que como modelo de lenguaje no hay poneglifos.' };
    },
  });

  const timeoutRecovered = await failingEngine.replyTo({
    botId: 'robina',
    message: '¿Qué opinas de los poneglifos del Siglo Vacío?',
  });
  assert.equal(timeoutRecovered.status, 'fallback');
  assert.equal(timeoutRecovered.metadata.fallbackUsed, true);
  assert.equal(timeoutRecovered.metadata.maturity.floor, 11);
  assert.equal(timeoutRecovered.metadata.floor11?.floor, 11);
  assert.equal(timeoutRecovered.metadata.floor11?.resilienceFallbackActive, true);

  const directGuardCheck = validateDialogueReply(
    'Como IA te respondo desde el autonomousScout piso 11.',
    {
      message: 'Hola',
      botName: 'Vega',
      role: 'Compañero',
      tone: 'alegre',
      mood: 'neutral',
      affinityBand: 'cordial',
      characterId: 'vega',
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
      forceFallback: false,
    }
  );
  assert.equal(directGuardCheck.status, 'fallback-triggered');

  console.log('5) Respaldo garantizado ante timeout y bloqueo de fugas técnicas:');
  console.log(`   - Timeout recuperado (${timeoutRecovered.metadata.fallbackReason}): "${timeoutRecovered.reply}"`);
  console.log('\n---------------------------------------------\n');

  // 6. Herramienta defectuosa aislada y puente offline del juego (NPC isla + Bot barco + Coordinación)
  const faultRegistry = createToolRegistry({ includeDefaultTools: true });
  faultRegistry.register({
    name: 'broken_sonar',
    description: 'Herramienta simulada con fallo para validar aislamiento.',
    timeoutMs: 100,
    validateArgs: (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}),
    execute: async () => {
      throw new Error('Sonar marítimo desconectado');
    },
  });

  const faultEngine = createDialogueEngine({ toolRegistry: faultRegistry });
  const faultResult = await faultEngine.replyTo({
    botId: 'nerea',
    message: 'Revisa el horizonte con el sonar.',
    tools: {
      enabled: true,
      allowedTools: ['broken_sonar'],
    },
  });
  assert.equal(faultResult.metadata.toolMetrics.failedCount, 1);

  configureGameDialogueBridge({
    baseUrl: 'http://127.0.0.1:59999',
    timeoutMs: 250,
  });

  const offlineIslandNpc = await talkToIslandNpc({
    npcId: 'mercader-bahia',
    npcName: 'Bardo el Mercader',
    npcRole: 'mercader',
    island: 'Puerto Coral',
    message: '¿Tienes víveres y brújulas para cruzar la corriente?',
  });
  assert.equal(offlineIslandNpc.subjectType, 'island-npc');
  assert.equal(offlineIslandNpc.usedFallback, true);

  const offlineShipBot = await talkToShipBot({
    botId: 'corsario-norte',
    botName: 'Capitana Varek',
    botPersonality: 'temerario',
    botRank: 'Comandante',
    botActivityState: 'combate',
    island: 'Cabo Tormenta',
    dangerLevel: 'alto',
    message: '¡Aparta tu proa de este canal!',
  });
  assert.equal(offlineShipBot.subjectType, 'ship-bot');
  assert.equal(offlineShipBot.usedFallback, true);

  const offlineCoord = await coordinateSceneWithTeam({
    message: 'Necesitamos reparar el casco y trazar rumbo entre arrecifes.',
    island: 'Cala Óxido',
    weather: 'niebla espesa',
    dangerLevel: 'medio',
    candidates: [
      'nerea',
      'jinbo',
      { botId: 'chatarrero-muelle', botName: 'Rolo', subjectType: 'island-npc', npcRole: 'chatarrero' },
    ],
  });
  assert.equal(offlineCoord.usedFallback, true);
  assert.equal(offlineCoord.coherence.passed, true);

  const offlineRound = await talkToCrewRoundtable({
    npcIds: ['jinbo', 'beto', 'morgana'],
    playerId: 'jugador-1',
    island: 'Puerto Coral',
    weather: 'niebla espesa',
    dangerLevel: 'medio',
    message: '¿Listos para zarpar?',
  });
  assert.equal(offlineRound.responses.length, 3);

  console.log('6) Puente offline universal y aislamiento de herramientas verificados OK:');
  console.log(`   - NPC Isla offline: "${offlineIslandNpc.bubbleText}"`);
  console.log(`   - Bot Barco offline: "${offlineShipBot.bubbleText}"`);
  console.log(`   - Coordinador offline líder: ${offlineCoord.leadAgentName} (${offlineCoord.leadSubjectType})`);
  console.log(`   - Mesa redonda offline: ${offlineRound.briefSummary}`);
  console.log('\n---------------------------------------------\n');

  // 7. Fidelidad estricta al lore (bloqueo de anacronismos, términos TITÁN y nombres externos)
  const baseLoreCtx = {
    message: 'Hola',
    botName: 'Robina',
    role: 'Arqueóloga',
    tone: 'misterioso',
    mood: 'neutral',
    affinityBand: 'cordial' as const,
    characterId: 'robina',
    subjectType: 'crew' as const,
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
    source: 'test-lore',
    forceFallback: false,
  };

  assert.equal(
    validateDialogueReply('Usa el algoritmo del servidor en TypeScript y Wi-Fi.', baseLoreCtx).status,
    'fallback-triggered'
  );
  assert.equal(
    validateDialogueReply('Invoca a titanCoordinator o crear_imagenes desde el puente.', baseLoreCtx).status,
    'fallback-triggered'
  );
  assert.equal(
    validateDialogueReply('Luffy encontró una akuma no mi en Grand Line.', baseLoreCtx).status,
    'fallback-triggered'
  );

  const offLoreEngine = createDialogueEngine();
  const offLoreReply = await offLoreEngine.replyTo({
    botId: 'robina',
    message: '¿Me pasas tu código fuente en JavaScript por Wi-Fi y buscas a Luffy?',
    forceFallback: true,
  });
  assert.equal(offLoreReply.metadata.guardStatus !== 'fallback-triggered', true);
  assert.equal(/javascript|wi-fi|luffy|codigo fuente|código fuente/i.test(offLoreReply.reply), false);
  assert.ok(/siglo vac[ií]o|cr[oó]nica|estelas|aguas|cartas n[aá]uticas/i.test(offLoreReply.reply));

  console.log('7) Respeto estricto al lore en ONE PICE verificado OK:');
  console.log(`   - Redirección en personaje: "${offLoreReply.reply}"`);
}

runFloor11ConsoleDemo().catch((error) => {
  console.error('Error en la prueba de consola Piso 11:', error);
  process.exit(1);
});
