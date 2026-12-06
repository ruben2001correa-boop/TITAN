import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  createOnePiceBridgeClient,
  OnePiceBridgeError,
} from '../src/client/onePiceBridgeClient.ts';
import {
  createTitanHttpRpcBridge,
  mountTitanHttpRpcBridge,
} from '../src/server/titanHttpRpcBridge.ts';
import { createTitanBoardBridge } from '../src/titan/titanBoardBridge.ts';
import { createTitanCore } from '../src/titan/titanCore.ts';

/**
 * PRUEBA / DEMOSTRACIÓN END-TO-END DEL CLIENTE `onePiceBridgeClient` CONTRA TITÁN
 *
 * Verifica el flujo completo:
 *   discover -> healthCheck -> getCapabilities -> getStatus -> pushBatch -> pullBatch -> executeTask
 * Además valida cabeceras (`X-Titan-Client`, `X-Titan-Channel`, `Content-Type`),
 * caché/refresco en `discover(force?)` y manejo limpio de timeouts/servidor inaccesible.
 *
 * Ejecutar con:
 *   npm run test:client-bridge
 */

async function runOnePiceClientDemo() {
  console.log('=== PRUEBA CLIENTE HTTP-RPC ONE PICE <-> PUENTE TITÁN ===\n');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-pice-client-test-'));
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
    nodeId: 'titan-node-demo-lan',
    channel: 'lan',
    storageFilePath: syncFile,
  });

  let discoveryHits = 0;
  const capturedRpcHeaders: Array<{ client?: string; channel?: string; contentType?: string }> = [];

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/.well-known/titan-bridge', (_req, _res, next) => {
    discoveryHits += 1;
    next();
  });
  app.use('/api/titan/bridge/rpc', (req, _res, next) => {
    capturedRpcHeaders.push({
      client: req.header('x-titan-client'),
      channel: req.header('x-titan-channel'),
      contentType: req.header('content-type'),
    });
    next();
  });
  mountTitanHttpRpcBridge(app, bridge);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  let serverClosed = false;
  const closeServer = () =>
    new Promise<void>((resolve) => {
      if (serverClosed) {
        resolve();
        return;
      }
      serverClosed = true;
      server.close(() => resolve());
    });

  try {
    const client = createOnePiceBridgeClient({
      baseUrl,
      channel: 'auto',
      clientId: 'one-pice-navegador-1',
      timeoutMs: 2500,
      retries: 1,
    });

    const initialTelemetry = client.getTelemetry();
    assert.equal(initialTelemetry.state, 'idle');
    assert.equal(initialTelemetry.transportMode, 'local-fallback');
    assert.equal(initialTelemetry.requestsSent, 0);
    assert.equal(initialTelemetry.lastSuccessAt, null);
    assert.equal(initialTelemetry.lastLatencyMs, null);

    // 1. discover() y discover(true)
    const discovery = await client.discover();
    assert.equal(discovery.service, 'titan-bridge');
    assert.equal(discovery.vendor, 'TITAN');
    assert.equal(discovery.titan, true);
    assert.equal(discovery.nodeId, 'titan-node-demo-lan');
    assert.equal(discovery.rpcEndpoint, '/api/titan/bridge/rpc');
    assert.equal(discovery.channel, 'lan');
    assert.equal(discoveryHits, 1);

    // Segunda llamada usa caché sin repetir petición HTTP
    await client.discover(false);
    assert.equal(discoveryHits, 1);

    // Con force=true vuelve a consultar /.well-known/titan-bridge
    await client.discover(true);
    assert.equal(discoveryHits, 2);
    console.log(
      `1) discover() OK: nodeId=${discovery.nodeId}, channel=${client.getResolvedChannel()}, rpc=${discovery.rpcEndpoint}`
    );

    // 2. healthCheck() -> health.check
    const health = await client.healthCheck();
    assert.equal(health.ok, true);
    assert.equal(health.nodeId, 'titan-node-demo-lan');
    assert.equal(health.titanCore.functions.includes('one_pice'), true);
    assert.ok((health.transmission?.rpcRequestsTotal ?? 0) >= 1);
    console.log(`2) healthCheck() OK: status=${health.status}, uptimeMs=${health.uptimeMs}`);

    // 3. getCapabilities() -> runtime.capabilities
    const capabilities = await client.getCapabilities();
    assert.deepEqual(capabilities.functions, ['one_pice', 'crear_imagenes', 'crear_musica', 'canvas']);
    assert.equal(capabilities.capabilities.stateAndDialogueSync, true);
    assert.equal(capabilities.capabilities.departmentPlanner, true);
    console.log(
      `3) getCapabilities() OK: funciones=[${capabilities.functions.join(', ')}]`
    );

    // 4. pushBatch(records) -> sync.pushBatch
    const pushRes = await client.pushBatch([
      {
        id: 'op-env-1',
        resource: 'dialogue',
        version: 1,
        payload: {
          botId: 'robina',
          sessionId: 'one-pice:demo:robina',
          message: '¿Qué pista dejan las estelas?',
        },
      },
      {
        id: 'op-env-2',
        resource: 'world-state',
        version: 1,
        payload: {
          island: 'Bahía Serena',
          dangerLevel: 'bajo',
        },
      },
    ]);
    assert.deepEqual(pushRes.acknowledgedIds, ['op-env-1', 'op-env-2']);
    assert.equal(pushRes.pushedCount, 2);
    assert.equal(pushRes.insertedCount, 2);
    console.log(
      `4) pushBatch() OK: acknowledged=${pushRes.acknowledgedIds.join(', ')}, lastSeq=${pushRes.lastSeq}`
    );

    // 5. pullBatch(params) -> sync.pullBatch
    const pullRes = await client.pullBatch({ sinceSeq: 0, limit: 10 });
    assert.equal(pullRes.records.length, 2);
    assert.equal(pullRes.records[0].clientId, 'one-pice-navegador-1');
    assert.equal(pullRes.records[0].channel, 'lan');
    assert.equal(pullRes.nextCursor, 2);

    const pullFiltered = await client.pullBatch({ resource: 'world-state', sinceSeq: 1 });
    assert.equal(pullFiltered.records.length, 1);
    assert.equal(pullFiltered.records[0].id, 'op-env-2');
    console.log(
      `5) pullBatch() OK: registros=${pullRes.records.length}, nextCursor=${pullRes.nextCursor}`
    );

    // 6. executeTask(payload) -> tasks.execute (one_pice + crear_imagenes + crear_musica + canvas + workflow)
    const onePiceTask = await client.executeTask<{ output: { kind: string; summaryText: string } }>({
      functionId: 'one_pice',
      input: {
        prompt: 'Nerea, evalúa el viento en Bahía Serena.',
        forceFallback: true,
      },
    });
    assert.equal(onePiceTask.ok, true);
    assert.equal(onePiceTask.functionId, 'one_pice');
    assert.equal(onePiceTask.result.output.kind, 'one_pice');

    const imgTask = await client.executeTask<{
      output: { generatedImage: { mimeType: string } };
    }>({
      functionId: 'crear_imagenes',
      input: {
        prompt: 'Faro marino bajo estrellas',
        forceFallback: true,
      },
    });
    assert.equal(imgTask.ok, true);
    assert.equal(imgTask.result.output.generatedImage.mimeType, 'image/svg+xml');

    const wfTask = await client.executeTask<{ steps: unknown[]; verificationPassed: boolean }>({
      kind: 'workflow',
      goal: 'Melodía marinera calma y resumen en canvas',
      forceFallback: true,
    });
    assert.equal(wfTask.ok, true);
    assert.equal(wfTask.kind, 'workflow');
    assert.equal(wfTask.result.verificationPassed, true);

    // 7. getStatus() + probeDiagnostics() conectado + verificación de telemetría real
    const status = await client.getStatus();
    assert.ok(status.metrics.totalRuns >= 3);
    assert.equal(status.syncQueue.bridgeStoreRecordsCount, 2);
    assert.ok(capturedRpcHeaders.length >= 6);
    for (const hdr of capturedRpcHeaders) {
      assert.equal(hdr.client, 'one-pice-navegador-1');
      assert.equal(hdr.channel, 'lan');
      assert.ok(hdr.contentType?.includes('application/json'));
    }

    const connectedReport = await client.probeDiagnostics();
    assert.equal(connectedReport.connected, true);
    assert.ok(connectedReport.probeLatencyMs >= 0);
    assert.equal(connectedReport.telemetry.state, 'connected');
    assert.equal(connectedReport.telemetry.transportMode, 'http-rpc');
    assert.ok(connectedReport.telemetry.requestsSent >= 10);
    assert.ok(connectedReport.telemetry.responsesReceived >= 10);
    assert.equal(connectedReport.telemetry.failedRequests, 0);
    assert.ok(connectedReport.telemetry.bytesSent > 0);
    assert.ok(connectedReport.telemetry.bytesReceived > 0);
    assert.equal(connectedReport.telemetry.lastSeq, 2);
    assert.ok((connectedReport.telemetry.serverRpcRequestsTotal ?? 0) >= 8);
    assert.equal(connectedReport.telemetry.lastError, null);
    const syncTestOk = await client.runSyncTransmissionTest({
      label: 'Prueba suite automatizada',
      resource: 'diagnostics-probe',
    });
    assert.equal(syncTestOk.ok, true);
    assert.equal(syncTestOk.verifiedRoundTrip, true);
    assert.equal(syncTestOk.transportMode, 'http-rpc');
    assert.equal(syncTestOk.usedFallback, false);
    assert.equal(syncTestOk.pushSeq, 3);
    assert.equal(syncTestOk.bridgeStoreRecordsCount, 3);
    assert.equal(syncTestOk.pullMatchedRecord?.id, syncTestOk.recordId);
    assert.equal(syncTestOk.error, null);
    assert.equal(syncTestOk.telemetry.lastSeq, 3);
    assert.equal(syncTestOk.telemetry.bridgeStoreRecordsCount, 3);
    assert.equal(syncTestOk.telemetry.serverLastExternalClientId, 'one-pice-navegador-1');
    assert.equal(syncTestOk.telemetry.serverLastExternalChannel, 'lan');
    assert.ok(syncTestOk.telemetry.serverLastExternalRpcAt);
    const externalCountBeforeUi = syncTestOk.telemetry.serverExternalRpcRequestsTotal ?? 0;
    assert.ok(externalCountBeforeUi >= 8);

    // Sonda con clientId interno de UI no debe contarse como cliente externo ONE PICE
    const uiDiagClient = createOnePiceBridgeClient({
      baseUrl,
      channel: 'auto',
      clientId: 'one-pice-ui-diagnostics',
      timeoutMs: 2500,
      retries: 0,
    });
    const uiProbe = await uiDiagClient.probeDiagnostics();
    assert.equal(uiProbe.connected, true);
    assert.equal(uiProbe.telemetry.serverLastClientId, 'one-pice-ui-diagnostics');
    assert.equal(uiProbe.telemetry.serverLastExternalClientId, 'one-pice-navegador-1');
    assert.equal(uiProbe.telemetry.serverExternalRpcRequestsTotal, externalCountBeforeUi);

    const preservedSuccessAt = syncTestOk.telemetry.lastSuccessAt;
    console.log(
      `6) executeTask(), getStatus(), probeDiagnostics() y runSyncTransmissionTest() OK: runs=${status.metrics.totalRuns}, lastSeq=${syncTestOk.pushSeq}, store=${syncTestOk.bridgeStoreRecordsCount}, tx=${syncTestOk.telemetry.bytesSent}B`
    );

    // 8. Resiliencia sin romper ante timeout, descubrimiento inválido y servidor caído
    const slowClient = createOnePiceBridgeClient({
      baseUrl: 'http://titan-simulado.local',
      channel: 'lan',
      timeoutMs: 160,
      retries: 0,
      fetchFn: (async (_url, init) => {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 400);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(t);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
        return new Response('{}');
      }) as typeof fetch,
    });
    const slowPing = await slowClient.ping();
    assert.equal(slowPing.ok, false);
    assert.equal(slowClient.getLastError()?.kind, 'timeout');
    assert.equal(slowClient.getTelemetry().state, 'disconnected');
    assert.equal(slowClient.getTelemetry().transportMode, 'local-fallback');

    const badServiceClient = createOnePiceBridgeClient({
      baseUrl: 'http://otro-servicio.local',
      retries: 0,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ service: 'otro', titan: false, rpcEndpoint: '/rpc' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });
    await assert.rejects(
      () => badServiceClient.discover(),
      (err: unknown) => err instanceof OnePiceBridgeError && err.kind === 'discovery'
    );

    const offlineClient = createOnePiceBridgeClient({
      baseUrl: 'http://127.0.0.1:59997',
      timeoutMs: 200,
      retries: 0,
    });
    const offlineReport = await offlineClient.probeDiagnostics();
    assert.equal(offlineReport.connected, false);
    assert.equal(offlineReport.telemetry.state, 'disconnected');
    assert.equal(offlineReport.telemetry.transportMode, 'local-fallback');
    assert.equal(offlineReport.telemetry.lastSuccessAt, null);
    assert.ok(offlineReport.telemetry.failedRequests >= 1);
    assert.equal(offlineReport.telemetry.lastError?.kind, 'network');

    // 9. Caída real de conexión sobre el mismo cliente (CONECTADO -> DESCONECTADO)
    await closeServer();
    const droppedReport = await client.probeDiagnostics();
    assert.equal(droppedReport.connected, false);
    assert.equal(droppedReport.telemetry.state, 'disconnected');
    assert.equal(droppedReport.telemetry.transportMode, 'local-fallback');
    assert.equal(droppedReport.telemetry.lastSuccessAt, preservedSuccessAt);
    assert.ok(droppedReport.telemetry.failedRequests >= 1);
    assert.ok(droppedReport.telemetry.lastError?.message);

    const droppedSyncTest = await client.runSyncTransmissionTest({
      label: 'Prueba tras corte de servidor',
    });
    assert.equal(droppedSyncTest.ok, false);
    assert.equal(droppedSyncTest.verifiedRoundTrip, false);
    assert.equal(droppedSyncTest.transportMode, 'local-fallback');
    assert.equal(droppedSyncTest.usedFallback, true);
    assert.equal(droppedSyncTest.pullMatchedRecord, null);
    assert.ok(droppedSyncTest.error);
    assert.equal(droppedSyncTest.telemetry.state, 'disconnected');
    console.log(
      '7) Transición real CONECTADO -> DESCONECTADO (probeDiagnostics + runSyncTransmissionTest en respaldo local) OK'
    );

    // 10. Cliente con token Bearer contra puente protegido (TITAN_BRIDGE_TOKEN)
    const protectedToken = 'token-demo-titan-99';
    const protectedBridge = createTitanHttpRpcBridge({
      titanCore,
      nodeId: 'titan-node-protected-client',
      channel: 'lan',
      authToken: protectedToken,
      storageFilePath: path.join(tmpDir, 'protected-client-sync.json'),
    });
    let discoveryHadAuth = false;
    let rpcSawAuth = '';
    const pApp = express();
    pApp.use(express.json({ limit: '1mb' }));
    pApp.use('/.well-known/titan-bridge', (req, _res, next) => {
      if (req.header('authorization')) discoveryHadAuth = true;
      next();
    });
    pApp.use('/api/titan/bridge/rpc', (req, _res, next) => {
      rpcSawAuth = req.header('authorization') ?? '';
      next();
    });
    mountTitanHttpRpcBridge(pApp, protectedBridge);
    const pServer = http.createServer(pApp);
    await new Promise<void>((resolve) => pServer.listen(0, '127.0.0.1', () => resolve()));
    const pAddr = pServer.address();
    assert.ok(pAddr && typeof pAddr === 'object');
    const pBaseUrl = `http://127.0.0.1:${pAddr.port}`;

    try {
      const noTokenClient = createOnePiceBridgeClient({
        baseUrl: pBaseUrl,
        clientId: 'one-pice-no-token',
        retries: 0,
      });
      const openDisc = await noTokenClient.discover();
      assert.equal(openDisc.authRequired, true);
      await assert.rejects(
        () => noTokenClient.healthCheck(),
        (err: unknown) =>
          err instanceof OnePiceBridgeError &&
          err.kind === 'rpc' &&
          err.code === -32001 &&
          err.statusCode === 401
      );

      const wrongTokenClient = createOnePiceBridgeClient({
        baseUrl: pBaseUrl,
        clientId: 'one-pice-wrong-token',
        authToken: 'wrong-secret-xyz',
        retries: 0,
      });
      await assert.rejects(
        () => wrongTokenClient.healthCheck(),
        (err: unknown) => err instanceof OnePiceBridgeError && err.code === -32001
      );
      assert.equal(
        wrongTokenClient.getTelemetry().lastError?.message.includes('wrong-secret-xyz'),
        false
      );

      const validTokenClient = createOnePiceBridgeClient({
        baseUrl: pBaseUrl,
        clientId: 'one-pice-auth-ok',
        authToken: protectedToken,
        retries: 0,
      });
      const validDisc = await validTokenClient.discover(true);
      assert.equal(validDisc.authRequired, true);
      assert.equal(discoveryHadAuth, false);

      const authSync = await validTokenClient.runSyncTransmissionTest({
        label: 'Prueba protegida Bearer',
      });
      assert.equal(authSync.ok, true);
      assert.equal(authSync.verifiedRoundTrip, true);
      assert.equal(rpcSawAuth, `Bearer ${protectedToken}`);
      console.log('8) OnePiceBridgeClient con Bearer auth (descubrimiento abierto + RPC autenticado + cero fuga) OK\n');
    } finally {
      await new Promise<void>((resolve) => pServer.close(() => resolve()));
    }
  } finally {
    await closeServer();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runOnePiceClientDemo().catch((error) => {
  console.error('Error en la demostración del cliente ONE PICE:', error);
  process.exit(1);
});
