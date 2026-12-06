import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createDialogueEngine } from './src/core/dialogueEngine.ts';
import type {
  BatchDialogueOptions,
  CrewRoundtableRequest,
  DialogueRequest,
  SceneCoordinationRequest,
  SubjectType,
  ToolOptionsInput,
} from './src/core/dialogueTypes.ts';
import { sanitizeSessionKey } from './src/core/memoryStore.ts';
import {
  CHARACTER_PROFILES,
  CREW_MEMBER_IDS,
  ISLAND_NPC_ROLES,
  SHIP_BOT_PERSONALITIES,
} from './src/core/worldKnowledge.ts';
import { createGeminiAdapter, hasExternalModelConfigured } from './src/server/geminiAdapter.ts';
import { createLocalMemoryStore } from './src/server/localMemoryStore.ts';
import {
  createServerTitanMediaAdapters,
  runLocalLoopbackImageAdapter,
  runLocalLoopbackMusicAdapter,
} from './src/server/titanServerMediaAdapters.ts';
import {
  createTitanHttpRpcBridge,
  mountTitanHttpRpcBridge,
} from './src/server/titanHttpRpcBridge.ts';
import {
  runTitanGeneralChat,
  type TitanGeneralChatTurn,
} from './src/server/titanGeneralChat.ts';
import { createTitanSearchService } from './src/server/titanSearchService.ts';
import { createTitanBoardBridge } from './src/titan/titanBoardBridge.ts';
import { createTitanCore } from './src/titan/titanCore.ts';
import {
  clearTitanLabRegistry,
  getTitanLabRegistrySnapshot,
  runTitanCoordinationRegressionProbe,
  runTitanLabFollowUp,
  runTitanLabSuite,
} from './src/titan/titanLab.ts';
import type {
  TitanConsultOptions,
  TitanDecisionInput,
  TitanDepartmentPlanOptions,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanProjectCoordinationOptions,
  TitanRouteRequest,
  TitanWorkflowOptions,
} from './src/titan/titanTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.header(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Titan-Client, X-Titan-Channel, X-Requested-With'
    );
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const memoryStore = createLocalMemoryStore(8);
  const dialogueEngine = createDialogueEngine({
    externalModel: createGeminiAdapter(),
    memoryStore,
    enableDefaultTools: true,
    maxHistoryTurns: 8,
    timeoutMs: 6500,
  });
  const serverMediaAdapters = createServerTitanMediaAdapters();
  const titanSearchService = createTitanSearchService();
  const titanCore = createTitanCore({
    onePiceEngine: dialogueEngine,
    imageAdapter: serverMediaAdapters.imageAdapter,
    musicAdapter: serverMediaAdapters.musicAdapter,
    mediaTimeoutMs: serverMediaAdapters.timeoutMs,
    searchProvider: titanSearchService.asProvider,
  });
  const titanBoardBridge = createTitanBoardBridge(titanCore, {
    allowRemoteOffload: serverMediaAdapters.allowRemoteOffloadDefault,
  });
  titanCore.attachBoardBridge(titanBoardBridge);
  const titanBridge = createTitanHttpRpcBridge({
    titanCore,
    fallbackBoardSnapshot: () => titanBoardBridge.getSnapshot(),
    mediaAdaptersStatus: {
      imageConfigured: serverMediaAdapters.imageConfigured,
      musicConfigured: serverMediaAdapters.musicConfigured,
    },
  });
  titanCore.setBridgeStatusProvider(() => {
    const tx = titanBridge.getTransmissionSnapshot();
    const sync = titanBridge.getSyncStoreSummary();
    return {
      enabled: true,
      status: 'active',
      nodeId: titanBridge.nodeId,
      channel: titanBridge.channel,
      discoveryEndpoint: '/.well-known/titan-bridge',
      rpcEndpoint: titanBridge.rpcEndpoint,
      rpcRequestsTotal: tx.rpcRequestsTotal,
      rpcSuccessTotal: tx.rpcSuccessTotal,
      rpcErrorsTotal: tx.rpcErrorsTotal,
      externalRpcRequestsTotal: tx.externalRpcRequestsTotal,
      lastExternalClientId: tx.lastExternalClientId,
      lastExternalRpcAt: tx.lastExternalRpcAt,
      bridgeStoreRecordsCount: sync.totalRecords,
      lastSeq: sync.lastSeq,
      detail:
        tx.externalRpcRequestsTotal > 0
          ? `Puente HTTP-RPC activo (${tx.externalRpcRequestsTotal} llamadas externas de ${tx.lastExternalClientId ?? 'cliente ONE PICE'}).`
          : 'Puente HTTP-RPC operativo y listo para recibir llamadas de ONE PICE.',
    };
  });

  function sanitizeToolsOption(rawTools: unknown): ToolOptionsInput | undefined {
    if (!rawTools || typeof rawTools !== 'object') return undefined;
    const t = rawTools as Partial<ToolOptionsInput>;
    return {
      enabled: typeof t.enabled === 'boolean' ? t.enabled : undefined,
      allowedTools: Array.isArray(t.allowedTools)
        ? t.allowedTools.filter((item): item is string => typeof item === 'string').slice(0, 6)
        : undefined,
      note: typeof t.note === 'string' ? t.note : undefined,
    };
  }

  function parseChatRequest(raw: unknown): DialogueRequest {
    const body = (raw ?? {}) as Partial<DialogueRequest>;

    if (typeof body.message !== 'string' || body.message.trim().length === 0) {
      throw new Error('El campo "message" es obligatorio y debe ser un texto no vacío.');
    }

    const validSceneState =
      typeof body.sceneState === 'string' ||
      (body.sceneState !== null && typeof body.sceneState === 'object')
        ? body.sceneState
        : undefined;

    const validAffinity =
      typeof body.affinity === 'number' || typeof body.affinity === 'string'
        ? body.affinity
        : undefined;

    const validSubjectType: SubjectType | undefined =
      body.subjectType === 'crew' ||
      body.subjectType === 'island-npc' ||
      body.subjectType === 'ship-bot' ||
      body.subjectType === 'custom'
        ? body.subjectType
        : undefined;

    return {
      message: body.message,
      botId: typeof body.botId === 'string' ? body.botId : undefined,
      botName: typeof body.botName === 'string' ? body.botName : undefined,
      role: typeof body.role === 'string' ? body.role : undefined,
      tone: typeof body.tone === 'string' ? body.tone : undefined,
      mood: typeof body.mood === 'string' ? body.mood : undefined,
      affinity: validAffinity,
      subjectType: validSubjectType,
      npcRole: typeof body.npcRole === 'string' ? body.npcRole : undefined,
      botPersonality: typeof body.botPersonality === 'string' ? body.botPersonality : undefined,
      botRank: typeof body.botRank === 'string' ? body.botRank : undefined,
      botActivityState:
        typeof body.botActivityState === 'string' ? body.botActivityState : undefined,
      sceneState: validSceneState,
      history: Array.isArray(body.history) ? body.history : undefined,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      maxHistoryTurns:
        typeof body.maxHistoryTurns === 'number' ? body.maxHistoryTurns : undefined,
      source: typeof body.source === 'string' ? body.source : 'http-client',
      forceFallback: Boolean(body.forceFallback),
      tools: sanitizeToolsOption(body.tools),
    };
  }

  app.get('/api/health', (_req, res) => {
    const availableTools = dialogueEngine.getAvailableTools();
    const externalConfigured = hasExternalModelConfigured();
    const maturity = dialogueEngine.getMaturityReport(externalConfigured);

    res.json({
      ok: maturity.ready,
      floor: 11,
      contractVersion: '11.0',
      memoryEnabled: true,
      worldKnowledgeEnabled: true,
      dynamicStateEnabled: true,
      contextManagerEnabled: true,
      hallucinationGuardEnabled: true,
      multiAgentEnabled: true,
      toolsEnabled: availableTools.length > 0,
      reasoningChainEnabled: true,
      adaptiveLearningEnabled: true,
      systemMaturityEnabled: true,
      autonomousScoutEnabled: true,
      universalSubjectsSupported: ['crew', 'island-npc', 'ship-bot', 'custom'],
      islandNpcRoles: ISLAND_NPC_ROLES,
      shipBotPersonalities: SHIP_BOT_PERSONALITIES,
      availableTools: availableTools.map((t) => t.name),
      crewMembersCount: CREW_MEMBER_IDS.length,
      crewMembers: CREW_MEMBER_IDS,
      catalogCharactersCount: CHARACTER_PROFILES.length,
      externalModelConfigured: externalConfigured,
      mediaAdaptersConfigured: {
        image: serverMediaAdapters.imageConfigured,
        music: serverMediaAdapters.musicConfigured,
      },
      titanEnabled: true,
      departmentPlannerEnabled: true,
      titanFunctions: titanCore.listFunctions().map((fn) => fn.id),
      titanBridge: {
        enabled: true,
        discovery: '/.well-known/titan-bridge',
        rpcEndpoint: titanBridge.rpcEndpoint,
        nodeId: titanBridge.nodeId,
        channel: titanBridge.channel,
        authRequired: titanBridge.authRequired,
        transmission: titanBridge.getTransmissionSnapshot(),
        syncQueue: titanBridge.getSyncStoreSummary(),
      },
      maturity,
    });
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const sanitized = parseChatRequest(req.body);
      const result = await dialogueEngine.replyTo(sanitized);
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error interno procesando la charla';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/chat/batch', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        requests?: unknown[];
        options?: BatchDialogueOptions;
      };

      if (!Array.isArray(body.requests) || body.requests.length === 0) {
        res.status(400).json({
          error: 'El campo "requests" debe ser un arreglo no vacío (máximo 8 tareas).',
        });
        return;
      }

      const sanitizedRequests = body.requests.slice(0, 8).map(parseChatRequest);
      const summary = await dialogueEngine.askMany(sanitizedRequests, body.options);
      res.json(summary);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error en lote multi-agente';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/chat/roundtable', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<CrewRoundtableRequest>;

      if (!Array.isArray(body.participants) || body.participants.length === 0) {
        res.status(400).json({
          error: 'El campo "participants" debe incluir al menos un personaje.',
        });
        return;
      }

      if (typeof body.message !== 'string' || body.message.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "message" es obligatorio y no puede estar vacío.',
        });
        return;
      }

      const validSceneState =
        typeof body.sceneState === 'string' ||
        (body.sceneState !== null && typeof body.sceneState === 'object')
          ? body.sceneState
          : undefined;

      const summary = await dialogueEngine.roundtable({
        participants: body.participants.slice(0, 8),
        message: body.message,
        sceneState: validSceneState,
        sessionPrefix: typeof body.sessionPrefix === 'string' ? body.sessionPrefix : undefined,
        source: typeof body.source === 'string' ? body.source : 'http-roundtable',
        forceFallback: Boolean(body.forceFallback),
        tools: sanitizeToolsOption(body.tools),
        concurrencyLimit:
          typeof body.concurrencyLimit === 'number' ? body.concurrencyLimit : undefined,
        taskTimeoutMs: typeof body.taskTimeoutMs === 'number' ? body.taskTimeoutMs : undefined,
      });

      res.json(summary);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error en mesa redonda';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/chat/coordinate', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<SceneCoordinationRequest>;
      if (typeof body.message !== 'string' || body.message.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "message" es obligatorio y no puede estar vacío.',
        });
        return;
      }

      const validSceneState =
        typeof body.sceneState === 'string' ||
        (body.sceneState !== null && typeof body.sceneState === 'object')
          ? body.sceneState
          : undefined;

      const coordinated = await dialogueEngine.coordinateScene({
        message: body.message,
        sceneState: validSceneState,
        candidates: Array.isArray(body.candidates) ? body.candidates.slice(0, 8) : undefined,
        sessionPrefix: typeof body.sessionPrefix === 'string' ? body.sessionPrefix : undefined,
        source: typeof body.source === 'string' ? body.source : 'http-coordinate',
        forceFallback: Boolean(body.forceFallback),
        allowSupport: typeof body.allowSupport === 'boolean' ? body.allowSupport : undefined,
        maxSupportAgents:
          typeof body.maxSupportAgents === 'number' ? body.maxSupportAgents : undefined,
        taskTimeoutMs: typeof body.taskTimeoutMs === 'number' ? body.taskTimeoutMs : undefined,
        tools: sanitizeToolsOption(body.tools),
      });

      res.json(coordinated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error en coordinación dinámica de escena';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/sessions', async (_req, res) => {
    const sessions = await dialogueEngine.listActiveSessions();
    res.json({ sessions });
  });

  app.get('/api/sessions/:sessionKey', async (req, res) => {
    const cleanKey = sanitizeSessionKey(req.params.sessionKey ?? '');
    if (!cleanKey) {
      res.status(400).json({ error: 'El identificador de sesión no es válido.' });
      return;
    }

    const turns = await dialogueEngine.getSessionHistory(cleanKey);
    const adaptiveLearning = await dialogueEngine.getSessionAdaptiveSummary(cleanKey);
    res.json({
      sessionKey: cleanKey,
      turns,
      count: turns.length,
      ...(adaptiveLearning ? { adaptiveLearning } : {}),
    });
  });

  app.delete('/api/sessions/:sessionKey', async (req, res) => {
    const cleanKey = sanitizeSessionKey(req.params.sessionKey ?? '');
    if (!cleanKey) {
      res.status(400).json({ error: 'El identificador de sesión no es válido.' });
      return;
    }

    const cleared = await dialogueEngine.clearSessionHistory(cleanKey);
    res.json({
      sessionKey: cleanKey,
      cleared,
    });
  });

  // === RUTAS DEL NÚCLEO TITÁN (one_pice + crear_imagenes + crear_musica + canvas) ===
  app.get('/api/titan/functions', (_req, res) => {
    const boardSnap = titanCore.getBoardSnapshot() ?? titanBoardBridge.getSnapshot();
    res.json({
      system: 'TITÁN',
      functions: titanCore.listFunctions(),
      mediaAdapters: {
        imageConfigured: serverMediaAdapters.imageConfigured,
        musicConfigured: serverMediaAdapters.musicConfigured,
        activeProfile: boardSnap.activeProfile,
        allowRemoteOffload: boardSnap.allowRemoteOffload,
      },
    });
  });

  app.post('/api/titan/run', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        functionId?: TitanFunctionId;
        input?: TitanFunctionInputMap[TitanFunctionId];
      };
      const fnId = body.functionId;
      if (
        fnId !== 'one_pice' &&
        fnId !== 'crear_imagenes' &&
        fnId !== 'crear_musica' &&
        fnId !== 'canvas'
      ) {
        res.status(400).json({
          error:
            'El campo "functionId" debe ser uno de: one_pice, crear_imagenes, crear_musica, canvas.',
        });
        return;
      }

      const rawInput = (body.input ?? {}) as TitanFunctionInputMap[typeof fnId];
      const result = await titanCore.runTitanFunction(fnId, rawInput);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error ejecutando función en TITÁN';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/chat', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        message?: unknown;
        history?: TitanGeneralChatTurn[];
        userName?: unknown;
        sessionId?: unknown;
        includeSources?: unknown;
        deepResearch?: unknown;
      };
      if (typeof body.message !== 'string' || body.message.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "message" es obligatorio para conversar con TITÁN.',
        });
        return;
      }

      const result = await runTitanGeneralChat({
        message: body.message,
        history: Array.isArray(body.history) ? body.history : undefined,
        userName: typeof body.userName === 'string' ? body.userName : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        includeSources:
          typeof body.includeSources === 'boolean' ? body.includeSources : undefined,
        deepResearch: typeof body.deepResearch === 'boolean' ? body.deepResearch : undefined,
        consultRunner: (q, opts) => titanCore.consultWithTribunal(q, opts),
      });
      res.json(result);
    } catch (error) {
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      const message =
        error instanceof Error ? error.message : 'Error procesando la conversación en TITÁN.';
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/titan/consult', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { query?: unknown } & TitanConsultOptions;
      if (typeof body.query !== 'string' || body.query.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "query" es obligatorio para ejecutar el flujo consolidado de consulta.',
        });
        return;
      }

      const result = await titanCore.consultWithTribunal(body.query, {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        forceOffline: Boolean(body.forceOffline),
        bypassCache: Boolean(body.bypassCache),
        ttlMs: typeof body.ttlMs === 'number' ? body.ttlMs : undefined,
        allowStaleOnFailure:
          typeof body.allowStaleOnFailure === 'boolean' ? body.allowStaleOnFailure : true,
        applyModerateLearning:
          typeof body.applyModerateLearning === 'boolean' ? body.applyModerateLearning : true,
        userContextNote:
          typeof body.userContextNote === 'string' ? body.userContextNote : undefined,
      });

      res.json({
        ok: true,
        ...result,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error ejecutando la consulta deliberativa de TITÁN.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/titan/search-cache', (_req, res) => {
    res.json({
      ok: true,
      stats: titanSearchService.getStats(),
      entries: titanSearchService.listEntries(),
    });
  });

  app.delete('/api/titan/search-cache', (_req, res) => {
    titanSearchService.clearCache();
    res.json({
      ok: true,
      cleared: true,
      stats: titanSearchService.getStats(),
    });
  });

  app.get('/api/titan/learning', (_req, res) => {
    res.json({
      ok: true,
      ...titanCore.getModerateLearningSnapshot(),
    });
  });

  app.post('/api/titan/route', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<TitanRouteRequest>;
      if (typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "prompt" es obligatorio para enrutar en TITÁN.',
        });
        return;
      }
      const result = await titanCore.routeAndRun(body as TitanRouteRequest);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error enrutando petición en TITÁN';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/titan/workspace/:sessionId', (req, res) => {
    const snapshot = titanCore.getWorkspaceSnapshot(req.params.sessionId);
    res.json(
      snapshot ?? {
        sessionId: req.params.sessionId,
        entriesCount: 0,
        areasTouched: [],
        recentEntries: [],
        decisionsCount: 0,
        contradictionsCount: 0,
        recentDecisions: [],
        decisionAlerts: [],
      }
    );
  });

  app.delete('/api/titan/workspace/:sessionId', (req, res) => {
    const cleared = titanCore.clearWorkspaceSession(req.params.sessionId);
    res.json({
      sessionId: req.params.sessionId,
      cleared,
    });
  });

  app.get('/api/titan/decisions/:sessionId', (req, res) => {
    const history = titanCore.getDecisionHistory(req.params.sessionId);
    res.json(
      history ?? {
        sessionId: req.params.sessionId,
        totalDecisions: 0,
        modificationsCount: 0,
        contradictionsCount: 0,
        decisions: [],
        alerts: [],
      }
    );
  });

  app.post('/api/titan/decisions', (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<TitanDecisionInput> & { sessionId?: string };
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
      const decision = typeof body.decision === 'string' ? body.decision.trim() : '';
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

      if (!sessionId || !topic || !decision) {
        res.status(400).json({
          error: 'Los campos "sessionId", "topic" y "decision" son obligatorios.',
        });
        return;
      }

      const validStages = ['Comprender', 'Planificar', 'Ejecutar', 'Verificar', 'Entregar'] as const;
      const stage = validStages.includes(body.stage as (typeof validStages)[number])
        ? body.stage
        : undefined;

      const outcome = titanCore.recordDecision(sessionId, {
        topic,
        decision,
        reason: reason || 'Decisión registrada desde API de TITÁN.',
        stage,
        source: typeof body.source === 'string' ? body.source : 'api-decisions',
        functionId: typeof body.functionId === 'string' ? body.functionId : undefined,
      });

      if (!outcome) {
        res.status(400).json({ error: 'Identificador de sesión inválido para registrar decisiones.' });
        return;
      }

      res.json({
        ok: true,
        ...outcome,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error registrando decisión en TITÁN';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/titan/metrics', (_req, res) => {
    res.json(titanCore.getPerformanceMetrics());
  });

  app.get('/api/titan/board', (_req, res) => {
    const snapshot = titanCore.getBoardSnapshot() ?? titanBoardBridge.getSnapshot();
    res.json(snapshot);
  });

  app.get('/api/titan/lab/findings', (_req, res) => {
    res.json(getTitanLabRegistrySnapshot());
  });

  app.delete('/api/titan/lab/findings', (_req, res) => {
    clearTitanLabRegistry();
    res.json({
      ok: true,
      cleared: true,
      ...getTitanLabRegistrySnapshot(),
    });
  });

  app.post('/api/titan/lab', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        functionFilter?: TitanFunctionId[];
        forceFallback?: boolean;
        timeoutMs?: number;
        recordFindings?: boolean;
      };
      const validIds: TitanFunctionId[] = [
        'one_pice',
        'crear_imagenes',
        'crear_musica',
        'canvas',
      ];
      const functionFilter = Array.isArray(body.functionFilter)
        ? body.functionFilter.filter((id): id is TitanFunctionId => validIds.includes(id))
        : undefined;

      const report = await runTitanLabSuite({
        titanCore,
        functionFilter,
        forceFallback: typeof body.forceFallback === 'boolean' ? body.forceFallback : true,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 2000,
        recordFindings:
          typeof body.recordFindings === 'boolean' ? body.recordFindings : true,
      });
      res.json(report);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error ejecutando el laboratorio de TITÁN';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/lab/follow-up', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        findingId?: string;
        caseId?: string;
        functionId?: TitanFunctionId;
        probeGoal?: string;
        issueDescription?: string;
        forceFallback?: boolean;
        timeoutMs?: number;
      };
      const validIds: TitanFunctionId[] = [
        'one_pice',
        'crear_imagenes',
        'crear_musica',
        'canvas',
      ];
      const functionId =
        typeof body.functionId === 'string' && validIds.includes(body.functionId)
          ? body.functionId
          : undefined;

      const outcome =
        typeof body.probeGoal === 'string' && body.probeGoal.trim().length > 0
          ? await runTitanCoordinationRegressionProbe({
              goal: body.probeGoal.trim(),
              issueDescription:
                typeof body.issueDescription === 'string' ? body.issueDescription.trim() : undefined,
              functionId,
              titanCore,
              forceFallback: typeof body.forceFallback === 'boolean' ? body.forceFallback : true,
              timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 2000,
            })
          : await runTitanLabFollowUp({
              findingId: typeof body.findingId === 'string' ? body.findingId.trim() : undefined,
              caseId: typeof body.caseId === 'string' ? body.caseId.trim() : undefined,
              functionId,
              titanCore,
              forceFallback: typeof body.forceFallback === 'boolean' ? body.forceFallback : true,
              timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 2000,
            });

      res.json({
        ok: true,
        followUp: outcome.followUp,
        ...outcome.registrySnapshot,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error verificando seguimiento en laboratorio';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/plan', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { goal?: string } & TitanDepartmentPlanOptions;
      if (typeof body.goal !== 'string' || body.goal.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "goal" es obligatorio para planificar por departamentos.',
        });
        return;
      }

      const planResult = await titanCore.planByDepartments(body.goal, {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        atmosphere: body.atmosphere,
        autoResolveIncompatibilities:
          typeof body.autoResolveIncompatibilities === 'boolean'
            ? body.autoResolveIncompatibilities
            : undefined,
        concurrencyLimit:
          typeof body.concurrencyLimit === 'number' ? body.concurrencyLimit : undefined,
        forceFallback: Boolean(body.forceFallback),
        allowRemoteOffload:
          typeof body.allowRemoteOffload === 'boolean' ? body.allowRemoteOffload : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        customTasks: Array.isArray(body.customTasks) ? body.customTasks : undefined,
      });

      res.json(planResult);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error en planificación por departamentos';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/workflow', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<TitanWorkflowOptions>;
      if (typeof body.goal !== 'string' || body.goal.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "goal" es obligatorio para ejecutar un flujo coordinado.',
        });
        return;
      }

      const workflowResult = await titanCore.runWorkflow({
        goal: body.goal,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        steps: Array.isArray(body.steps) ? body.steps : undefined,
        forceFallback: Boolean(body.forceFallback),
        allowRemoteOffload:
          typeof body.allowRemoteOffload === 'boolean' ? body.allowRemoteOffload : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        useBoardPolicy:
          typeof body.useBoardPolicy === 'boolean' ? body.useBoardPolicy : true,
      });

      res.json(workflowResult);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error ejecutando flujo coordinado de TITÁN';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/coordinate', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { goal?: string } & TitanProjectCoordinationOptions;
      if (typeof body.goal !== 'string' || body.goal.trim().length === 0) {
        res.status(400).json({
          error: 'El campo "goal" es obligatorio para coordinar especialistas en TITÁN.',
        });
        return;
      }

      const coordinated = await titanCore.coordinateProject(body.goal, {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        atmosphere: body.atmosphere,
        autoResolveIncompatibilities:
          typeof body.autoResolveIncompatibilities === 'boolean'
            ? body.autoResolveIncompatibilities
            : undefined,
        enablePostRemediation:
          typeof body.enablePostRemediation === 'boolean'
            ? body.enablePostRemediation
            : undefined,
        maxRemediationPasses:
          typeof body.maxRemediationPasses === 'number' ? body.maxRemediationPasses : undefined,
        concurrencyLimit:
          typeof body.concurrencyLimit === 'number' ? body.concurrencyLimit : undefined,
        forceFallback: Boolean(body.forceFallback),
        allowRemoteOffload:
          typeof body.allowRemoteOffload === 'boolean' ? body.allowRemoteOffload : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
        customTasks: Array.isArray(body.customTasks) ? body.customTasks : undefined,
      });

      res.json(coordinated);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error en coordinación de especialistas TITÁN';
      res.status(400).json({ error: message });
    }
  });

  // Endpoints internos loopback para probar y usar adaptadores HTTP reales sin servicios externos
  app.post('/api/titan/local-media-adapter/image', (req, res) => {
    try {
      const result = runLocalLoopbackImageAdapter(req.body);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Solicitud inválida para adaptador local de imagen.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/titan/local-media-adapter/music', (req, res) => {
    try {
      const result = runLocalLoopbackMusicAdapter(req.body);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Solicitud inválida para adaptador local de música.';
      res.status(400).json({ error: message });
    }
  });

  // Puerto/puente HTTP-RPC de TITÁN compatible con ONE PICE (`/.well-known/titan-bridge` + `POST /api/titan/bridge/rpc`)
  mountTitanHttpRpcBridge(app, titanBridge);

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*path}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Piso 11] Coordinador dinámico de escena y cobertura universal activo en http://localhost:${PORT}`
    );
  });
}

startServer().catch((err) => {
  console.error('Error fatal al iniciar el servidor:', err);
  process.exit(1);
});
