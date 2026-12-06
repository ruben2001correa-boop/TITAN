import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  createTitanHttpRpcBridge,
  mountTitanHttpRpcBridge,
  TITAN_BRIDGE_METHODS,
} from '../src/server/titanHttpRpcBridge.ts';
import { createTitanBoardBridge } from '../src/titan/titanBoardBridge.ts';
import { createTitanCore } from '../src/titan/titanCore.ts';

/**
 * PRUEBA DEL PUENTE HTTP-RPC DE TITÁN PARA ONE PICE
 *
 * Verifica:
 *   1. Descubrimiento GET /.well-known/titan-bridge
 *   2. CORS y cabeceras X-Titan-Client / X-Titan-Channel
 *   3. JSON-RPC 2.0: health.check, runtime.capabilities, runtime.status,
 *      sync.pushBatch (idempotencia + control de versión), sync.pullBatch,
 *      tasks.execute (one_pice, crear_imagenes, crear_musica, canvas, workflow/plan)
 *   4. Códigos de error estándar JSON-RPC 2.0 (-32700, -32600, -32601, -32602)
 *
 * Ejecutar con:
 *   npm run test:bridge
 */

interface RpcEnvelope {
  jsonrpc: string;
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

async function callRpc(
  baseUrl: string,
  rpcPath: string,
  id: string | number,
  method: string,
  params?: Record<string, unknown>
): Promise<RpcEnvelope> {
  const res = await fetch(`${baseUrl}${rpcPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Titan-Client': 'one-pice-game-client-1',
      'X-Titan-Channel': 'lan',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      ...(params ? { params } : {}),
    }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as RpcEnvelope;
}

async function runBridgeSuite() {
  console.log('=== PRUEBA PUENTE HTTP-RPC TITÁN <-> ONE PICE ===\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'titan-bridge-test-'));
  const syncFile = path.join(tmpDir, 'sync-store.json');

  const titanCore = createTitanCore({
    onePiceOptions: {
      maxHistoryTurns: 6,
      enableDefaultTools: true,
    },
  });
  const boardBridge = createTitanBoardBridge(titanCore, {
    allowRemoteOffload: false,
  });
  titanCore.attachBoardBridge(boardBridge);

  const bridge = createTitanHttpRpcBridge({
    titanCore,
    fallbackBoardSnapshot: () => boardBridge.getSnapshot(),
    nodeId: 'titan-node-test-lan',
    channel: 'lan',
    storageFilePath: syncFile,
    mediaAdaptersStatus: {
      imageConfigured: false,
      musicConfigured: false,
    },
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', (req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.header(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Titan-Client, X-Titan-Channel, X-Requested-With'
    );
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
  mountTitanHttpRpcBridge(app, bridge);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. CORS Preflight + Descubrimiento GET /.well-known/titan-bridge
    const preflightRes = await fetch(`${baseUrl}/api/titan/bridge/rpc`, { method: 'OPTIONS' });
    assert.equal(preflightRes.status, 204);
    const allowHeaders = preflightRes.headers.get('access-control-allow-headers') ?? '';
    assert.equal(allowHeaders.includes('X-Titan-Client'), true);
    assert.equal(allowHeaders.includes('X-Titan-Channel'), true);

    const discoveryRes = await fetch(`${baseUrl}/.well-known/titan-bridge`);
    assert.equal(discoveryRes.status, 200);
    const discovery = (await discoveryRes.json()) as Record<string, unknown>;
    assert.equal(discovery.service, 'titan-bridge');
    assert.equal(discovery.titan, true);
    assert.equal(discovery.vendor, 'TITAN');
    assert.equal(discovery.nodeId, 'titan-node-test-lan');
    assert.equal(discovery.protocol, 'http-rpc');
    assert.equal(discovery.rpcEndpoint, '/api/titan/bridge/rpc');
    assert.equal(discovery.channel, 'lan');
    assert.deepEqual(discovery.methods, [...TITAN_BRIDGE_METHODS]);
    console.log('1) Descubrimiento /.well-known/titan-bridge y CORS verificados OK');

    const rpcPath = String(discovery.rpcEndpoint);

    // 2. health.check & runtime.capabilities
    const healthEnv = await callRpc(baseUrl, rpcPath, 1, 'health.check');
    const healthResult = healthEnv.result as Record<string, unknown>;
    assert.equal(healthResult.ok, true);
    assert.equal(healthResult.nodeId, 'titan-node-test-lan');
    assert.equal(typeof healthResult.uptimeMs, 'number');
    assert.ok((healthResult.titanCore as { functions: string[] }).functions.includes('one_pice'));

    const capEnv = await callRpc(baseUrl, rpcPath, 2, 'runtime.capabilities');
    const capResult = capEnv.result as {
      functions: string[];
      capabilities: Record<string, boolean>;
    };
    assert.deepEqual(capResult.functions, ['one_pice', 'crear_imagenes', 'crear_musica', 'canvas']);
    assert.equal(capResult.capabilities.departmentPlanner, true);
    assert.equal(capResult.capabilities.coordinatedWorkflows, true);
    assert.equal(capResult.capabilities.stateAndDialogueSync, true);
    console.log('2) health.check y runtime.capabilities verificados OK');

    // 3. sync.pushBatch (alta inicial + idempotencia + rechazo de sobrescritura obsoleta + actualización válida)
    const push1Env = await callRpc(baseUrl, rpcPath, 3, 'sync.pushBatch', {
      records: [
        {
          id: 'env-100',
          resource: 'dialogue',
          version: 1,
          payload: { sessionId: 'jugador-1:robina', message: 'Siglo Vacío', reply: 'Estelas antiguas.' },
        },
        {
          id: 'env-101',
          resource: 'world-state',
          version: 2,
          payload: { island: 'Puerto Coral', dangerLevel: 'medio' },
        },
      ],
    });
    const push1 = push1Env.result as {
      acknowledgedIds: string[];
      insertedCount: number;
      pushedCount: number;
      lastSeq: number;
      serverTimeMs: number;
    };
    assert.deepEqual(push1.acknowledgedIds, ['env-100', 'env-101']);
    assert.equal(push1.insertedCount, 2);
    assert.equal(push1.pushedCount, 2);
    assert.equal(push1.lastSeq, 2);
    assert.equal(typeof push1.serverTimeMs, 'number');

    // Reenvío idempotente + intento de sobrescritura obsoleta sobre env-101 (versión 1 < versión 2)
    const push2Env = await callRpc(baseUrl, rpcPath, 4, 'sync.pushBatch', {
      records: [
        {
          id: 'env-100',
          resource: 'dialogue',
          version: 1,
          payload: { sessionId: 'jugador-1:robina', message: 'Siglo Vacío', reply: 'Estelas antiguas.' },
        },
        {
          id: 'env-101',
          resource: 'world-state',
          version: 1,
          payload: { island: 'Dato viejo que NO debe sobrescribir' },
        },
      ],
    });
    const push2 = push2Env.result as {
      acknowledgedIds: string[];
      rejectedIds: string[];
      deduplicatedCount: number;
      conflicts: Array<{ id: string; reason: string }>;
    };
    assert.deepEqual(push2.acknowledgedIds, ['env-100']);
    assert.deepEqual(push2.rejectedIds, ['env-101']);
    assert.equal(push2.deduplicatedCount, 1);
    assert.equal(push2.conflicts.length, 1);

    // Actualización legítima con versión superior (version: 3 > 2)
    const push3Env = await callRpc(baseUrl, rpcPath, 5, 'sync.pushBatch', {
      records: [
        {
          id: 'env-101',
          resource: 'world-state',
          version: 3,
          payload: { island: 'Arrecife Negro', dangerLevel: 'alto' },
        },
      ],
    });
    const push3 = push3Env.result as {
      acknowledgedIds: string[];
      updatedCount: number;
      lastSeq: number;
    };
    assert.deepEqual(push3.acknowledgedIds, ['env-101']);
    assert.equal(push3.updatedCount, 1);
    assert.equal(push3.lastSeq, 3);

    // 4. sync.pullBatch (consulta paginada, filtro por resource y persistencia tras reinicio simulado)
    const pullAllEnv = await callRpc(baseUrl, rpcPath, 6, 'sync.pullBatch', {
      sinceSeq: 0,
      limit: 10,
    });
    const pullAll = pullAllEnv.result as {
      records: Array<{ seq: number; id: string; resource: string; version: number; payload: Record<string, unknown> }>;
      nextCursor: number;
      hasMore: boolean;
    };
    assert.equal(pullAll.records.length, 2);
    assert.equal(pullAll.records[1].id, 'env-101');
    assert.equal(pullAll.records[1].version, 3);
    assert.equal(pullAll.records[1].payload.island, 'Arrecife Negro');
    assert.equal(pullAll.nextCursor, 3);

    const pullFilteredEnv = await callRpc(baseUrl, rpcPath, 7, 'sync.pullBatch', {
      resource: 'world-state',
      sinceSeq: 1,
      limit: 5,
    });
    const pullFiltered = pullFilteredEnv.result as { records: Array<{ id: string }> };
    assert.deepEqual(
      pullFiltered.records.map((r) => r.id),
      ['env-101']
    );

    // Verificar persistencia segura en disco levantando una instancia nueva sobre el mismo archivo
    const reloadedBridge = createTitanHttpRpcBridge({
      titanCore,
      storageFilePath: syncFile,
    });
    const reloadedPull = (await reloadedBridge.handleJsonRpcPayload({
      jsonrpc: '2.0',
      id: 8,
      method: 'sync.pullBatch',
      params: { sinceSeq: 0 },
    })) as RpcEnvelope;
    assert.equal((reloadedPull.result as { records: unknown[] }).records.length, 2);
    console.log('3) sync.pushBatch (control de versión/idempotencia) y sync.pullBatch persistente OK');

    // 5. tasks.execute (one_pice, crear_imagenes, crear_musica, canvas y workflow)
    const taskOnePice = await callRpc(baseUrl, rpcPath, 9, 'tasks.execute', {
      functionId: 'one_pice',
      input: {
        prompt: 'Nerea, revisa si el canal norte tiene corriente peligrosa.',
        forceFallback: true,
      },
    });
    const taskOnePiceRes = taskOnePice.result as {
      ok: boolean;
      functionId: string;
      result: { output: { kind: string; summaryText: string } };
    };
    assert.equal(taskOnePiceRes.ok, true);
    assert.equal(taskOnePiceRes.functionId, 'one_pice');
    assert.equal(taskOnePiceRes.result.output.kind, 'one_pice');

    const taskImg = await callRpc(baseUrl, rpcPath, 10, 'tasks.execute', {
      functionId: 'crear_imagenes',
      input: { prompt: 'Un faro antiguo sobre arrecife nocturno', forceFallback: true },
    });
    assert.equal(
      ((taskImg.result as { result: { output: { generatedImage: { mimeType: string } } } }).result
        .output.generatedImage.mimeType),
      'image/svg+xml'
    );

    const taskMusic = await callRpc(baseUrl, rpcPath, 11, 'tasks.execute', {
      functionId: 'crear_musica',
      input: { prompt: 'Melodía marinera serena', forceFallback: true },
    });
    assert.equal(
      ((taskMusic.result as { result: { output: { generatedAudio: { mimeType: string } } } }).result
        .output.generatedAudio.mimeType),
      'audio/wav'
    );

    const taskCanvas = await callRpc(baseUrl, rpcPath, 12, 'tasks.execute', {
      functionId: 'canvas',
      input: { prompt: 'Bitácora de exploración LAN', mode: 'document', forceFallback: true },
    });
    assert.equal(
      ((taskCanvas.result as { result: { output: { kind: string } } }).result.output.kind),
      'canvas'
    );

    const taskWorkflow = await callRpc(baseUrl, rpcPath, 13, 'tasks.execute', {
      kind: 'workflow',
      goal: 'Faro costero con música calma y bitácora en canvas',
      forceFallback: true,
    });
    assert.equal((taskWorkflow.result as { ok: boolean; kind: string }).ok, true);
    assert.equal((taskWorkflow.result as { kind: string }).kind, 'workflow');

    // runtime.status debe reflejar las ejecuciones y el almacén de sincronización
    const statusEnv = await callRpc(baseUrl, rpcPath, 14, 'runtime.status');
    const statusRes = statusEnv.result as {
      metrics: { totalRuns: number };
      board: { activeProfile: string };
      syncQueue: { bridgeStoreRecordsCount: number; lastSeq: number };
    };
    assert.ok(statusRes.metrics.totalRuns >= 4);
    assert.equal(statusRes.board.activeProfile, 'tier1_integrated_local');
    assert.equal(statusRes.syncQueue.bridgeStoreRecordsCount, 2);
    assert.equal(statusRes.syncQueue.lastSeq, 3);
    console.log('4) tasks.execute y runtime.status verificados OK');

    // 6. Errores estándar JSON-RPC 2.0 (-32700, -32600, -32601, -32602)
    const parseErrRes = await fetch(`${baseUrl}${rpcPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(parseErrRes.status, 400);
    const parseErrBody = (await parseErrRes.json()) as RpcEnvelope;
    assert.equal(parseErrBody.error?.code, -32700);

    const invalidReqRes = await fetch(`${baseUrl}${rpcPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '1.0', id: 'bad-1', method: 'health.check' }),
    });
    const invalidReqBody = (await invalidReqRes.json()) as RpcEnvelope;
    assert.equal(invalidReqBody.error?.code, -32600);

    const notFoundEnv = await callRpc(baseUrl, rpcPath, 15, 'metodo.inexistente');
    assert.equal(notFoundEnv.error?.code, -32601);

    const invalidParamsEnv = await callRpc(baseUrl, rpcPath, 16, 'sync.pushBatch', {
      records: 'no-es-arreglo',
    });
    assert.equal(invalidParamsEnv.error?.code, -32602);
    console.log('5) Validación JSON-RPC 2.0 (-32700, -32600, -32601, -32602) verificada OK');

    // 7. Blindaje con TITAN_BRIDGE_TOKEN (Bearer auth en POST /api/titan/bridge/rpc, descubrimiento abierto)
    const secretToken = 'secreto-puente-titan-2026';
    const protectedSyncFile = path.join(tmpDir, 'protected-sync-store.json');
    const protectedBridge = createTitanHttpRpcBridge({
      titanCore,
      nodeId: 'titan-node-protected',
      channel: 'lan',
      authToken: secretToken,
      storageFilePath: protectedSyncFile,
    });
    const protectedApp = express();
    protectedApp.use(express.json({ limit: '1mb' }));
    mountTitanHttpRpcBridge(protectedApp, protectedBridge);
    const protectedServer = http.createServer(protectedApp);
    await new Promise<void>((resolve) => protectedServer.listen(0, '127.0.0.1', () => resolve()));
    const pAddr = protectedServer.address();
    assert.ok(pAddr && typeof pAddr === 'object');
    const protectedBaseUrl = `http://127.0.0.1:${pAddr.port}`;

    try {
      const preflightAuth = await fetch(`${protectedBaseUrl}/api/titan/bridge/rpc`, {
        method: 'OPTIONS',
      });
      assert.equal(preflightAuth.status, 204);
      const allowedHdrs = preflightAuth.headers.get('access-control-allow-headers') ?? '';
      assert.equal(allowedHdrs.includes('Authorization'), true);

      const openDiscoveryRes = await fetch(`${protectedBaseUrl}/.well-known/titan-bridge`);
      assert.equal(openDiscoveryRes.status, 200);
      const openDiscovery = (await openDiscoveryRes.json()) as {
        service: string;
        authRequired?: boolean;
      };
      assert.equal(openDiscovery.service, 'titan-bridge');
      assert.equal(openDiscovery.authRequired, true);

      const unauthRes = await fetch(`${protectedBaseUrl}/api/titan/bridge/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Titan-Client': 'atacante-sin-token',
          'X-Titan-Channel': 'lan',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'auth-1', method: 'health.check' }),
      });
      assert.equal(unauthRes.status, 401);
      const unauthBody = (await unauthRes.json()) as RpcEnvelope;
      assert.equal(unauthBody.id, 'auth-1');
      assert.equal(unauthBody.error?.code, -32001);
      assert.equal(unauthBody.error?.message.includes(secretToken), false);
      assert.equal(protectedBridge.getTransmissionSnapshot().lastExternalClientId, null);

      const wrongTokenRes = await fetch(`${protectedBaseUrl}/api/titan/bridge/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-incorrecto',
          'X-Titan-Client': 'cliente-erroneo',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'auth-2', method: 'health.check' }),
      });
      assert.equal(wrongTokenRes.status, 401);
      const wrongBody = (await wrongTokenRes.json()) as RpcEnvelope;
      assert.equal(wrongBody.error?.code, -32001);

      const validAuthRes = await fetch(`${protectedBaseUrl}/api/titan/bridge/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secretToken}`,
          'X-Titan-Client': 'one-pice-autorizado',
          'X-Titan-Channel': 'lan',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'auth-3', method: 'health.check' }),
      });
      assert.equal(validAuthRes.status, 200);
      const validBody = (await validAuthRes.json()) as RpcEnvelope;
      assert.equal((validBody.result as { ok: boolean }).ok, true);
      assert.equal(
        protectedBridge.getTransmissionSnapshot().lastExternalClientId,
        'one-pice-autorizado'
      );
      console.log('6) Blindaje Bearer token en POST /api/titan/bridge/rpc (401/-32001 sin fuga y descubrimiento abierto) OK\n');
    } finally {
      await new Promise<void>((resolve) => protectedServer.close(() => resolve()));
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runBridgeSuite().catch((error) => {
  console.error('Error en la prueba del puente HTTP-RPC:', error);
  process.exit(1);
});
