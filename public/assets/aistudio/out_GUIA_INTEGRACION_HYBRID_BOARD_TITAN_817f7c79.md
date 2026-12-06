# Guía y Especificación Técnica de Integración: `hybrid-board-module` + **TITÁN**

> **Objetivo para Google AI Studio / Desarrollador:** Integrar el módulo `src/hybrid-board-module/` (de `untitled-2-dic-2026-10-19-34-p-m.zip`) dentro de la arquitectura modular de **TITÁN** (`n-cleo-de-charla-ia-piso-1-3-dic-2026-6-45-18-a-m.zip`), manteniendo `one_pice` únicamente como una función más al mismo nivel que `crear_imagenes`, `crear_musica` y `canvas`.

---

## 1. Reglas y Restricciones Arquitectónicas (Obligatorias)

1. **Modularidad estricta y archivos protegidos:**
   - **NO** infles ni sobrecargues `src/App.tsx`.
   - **NO** modifiques `src/game/renderer.ts` ni `src/components/SlideDrawer.tsx`.
   - **NO** elimines ningún control existente en la interfaz.
2. **Rendimiento en equipos modestos y móviles:**
   - Por defecto, `hybrid.profile.json` define un perfil de gama alta (`AMD Ryzen 7 8700G`, `32 GB RAM`, `144 Hz`).
   - Al conectar `hybrid-board-module` con **TITÁN**, usa por defecto `createTier1IntegratedRuntime()` (perfil `tier1_integrated_local` con `hasDiscreteGpu: false`, presupuesto de tiempo de cuadro conservador y prioridad local) salvo que se especifique explícitamente un perfil superior (`lan_fast`, `cloud_internet` o `tier3_discrete_local`).
   - Asegura *timeouts* cortos y respaldo local determinista inmediato ante caídas de red, falta de servidor LAN/Cloud o degradación térmica/energética.
3. **Privacidad y seguridad:**
   - Usa nombres originales.
   - Mantén **CERO** venta o exposición pública de documentos, claves o archivos internos del sistema.
4. **Nivelación de funciones en TITÁN:**
   - Conserva el registro uniforme `runTitanFunction(functionId, input)` con las 4 capacidades al mismo nivel: `one_pice`, `crear_imagenes`, `crear_musica` y `canvas`.

---

## 2. Mapa de Archivos a Incorporar y Crear

### A. Carpeta importada sin alterar su estructura interna
Copiar `src/hybrid-board-module/` completo dentro de `src/hybrid-board-module/`:
- `src/hybrid-board-module/index.ts` (`createHybridBoardRuntime`, `createTier1IntegratedRuntime`, `HYBRID_DEFAULT_CONFIG`)
- `src/hybrid-board-module/config/hybrid.profile.json`
- `src/hybrid-board-module/core/boardTypes.ts`
- `src/hybrid-board-module/core/routePolicy.ts` (`HybridRoutePolicy`)
- `src/hybrid-board-module/core/cacheAndFallback.ts` (`HybridCacheAndFallback`)
- `src/hybrid-board-module/core/syncState.ts` (`HybridSyncState`)
- `src/hybrid-board-module/adapters/titanServerAdapter.ts` (`TitanServerAdapter`, `createTitanServerAdapter`)
- `src/hybrid-board-module/adapters/onePiceGameAdapter.ts`
- `src/hybrid-board-module/adapters/persistenceAdapters.ts`
- `src/hybrid-board-module/simulation/virtualHardwareSim.ts`

> **Nota de compatibilidad TypeScript (`tsconfig.json`):** Verifica que `tsconfig.json` tenga `"resolveJsonModule": true` para importar `hybrid.profile.json` limpiamente.

### B. Nuevo puente modular en TITÁN
- **Crear `src/titan/titanBoardBridge.ts`:** Puente ligero que adapta `TitanCore` + `TitanFunctions` al contrato de `TitanServerAdapter` (`TitanCorePort`, `TitanFunctionsPort`, `ServerTransportPort`) usando `createTier1IntegratedRuntime()` por defecto.

### C. Archivos existentes de TITÁN a actualizar mínimamente
- `src/titan/titanTypes.ts`: Añadir tipos opcionales de telemetría/política híbrida (`TitanBoardPolicySummary`, opciones opcionales `boardBridge?: TitanBoardBridge` en `TitanCoreOptions`).
- `src/titan/titanCore.ts`: Permitir conectar opcionalmente `TitanBoardBridge` para ejecutar tareas con decisión de ruta (`local` / `lan` / `cloud`), caché L1 y respaldo local inmediato, además de exponer `getBoardSnapshot()`.
- `server.ts`: Exponer endpoint ligero `GET /api/titan/board` con el estado actual de la política híbrida (`activeMode`, `activeProfile`, `circuitState`, `l1EntryCount`, `pendingSyncCount`).
- `examples/test-titan-functions.ts`: Añadir pruebas de integración del puente híbrido (`createTitanBoardBridge`, decisión de ruta en perfil integrado Tier 1, caché y respaldo local ante fallo de red).

---

## 3. Especificación Exacta de Implementación (`src/titan/titanBoardBridge.ts`)

Implementa `src/titan/titanBoardBridge.ts` siguiendo estos contratos reales de `src/hybrid-board-module/`:

```typescript
import {
  createHybridBoardRuntime,
  createTier1IntegratedRuntime,
  createTitanServerAdapter,
  type BoardSnapshot,
  type BoardTier,
  type ExecutionMode,
  type LocalHostRuntimeState,
  type NodeEndpointsTelemetry,
  type ProfileName,
  type RouteDecision,
  type ServerTransportPort,
  type TitanCorePort,
  type TitanFunctionsPort,
  type TitanInvocationOptions,
} from '../hybrid-board-module/index.ts';
import type {
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
} from './titanTypes.ts';

export interface TitanBoardBridgeOptions {
  profileName?: ProfileName;
  tierPreset?: BoardTier;
  allowRemoteOffload?: boolean;
  serverTransport?: ServerTransportPort;
  getHostRuntimeState?: () => LocalHostRuntimeState;
}

export interface TitanBoardExecutionEnvelope<K extends TitanFunctionId> {
  execution: TitanExecutionResult<K>;
  decision: RouteDecision;
  executedIn: ExecutionMode;
  fromCache: boolean;
  usedFallback: boolean;
}
```

### Detalles clave que debe cumplir `createTitanBoardBridge`:
1. **Runtime por defecto apto para equipos sin GPU dedicada y móviles:**
   - Si no se especifica `profileName` ni `tierPreset`, inicializar con `createTier1IntegratedRuntime()` (`tierPreset: 1`, `hasDiscreteGpu: false`).
   - Configurar `routePolicy.setAllowRemoteOffload(options.allowRemoteOffload ?? false)` cuando no haya transporte remoto configurado, evitando esperas innecesarias en local/móvil.
2. **Puertos desacoplados hacia TITÁN:**
   - `titanCore`: Implementa `getEngineStatus()` (consultando métricas ligeras de `titanCore`) y `executeLocalTask(fnName, payload)` delegando en `titanCore.runTitanFunction(...)`.
   - `titanFunctions`: Implementa `invokeFunction(fnName, payload)` delegando directamente en `titanCore.runTitanFunction(fnName as TitanFunctionId, payload as never)`.
   - `serverTransport`: Si no se pasa un transporte externo (`lan` / `cloud`), proveer un transporte local seguro que responda `ping` con `{ ok: false, rttMs: 9999 }` y rechace `dispatchRpc` de inmediato para activar el camino `local` sin latencia.
3. **Estado de host seguro (`getHostRuntimeState`):**
   - Proveer un estado por defecto conservador (`cpuTempC: 54`, `nvmeTempC: 42`, `cpuLoadPct: 28`, `memoryUsedPct: 45`, `frameTimeMs: 6.2`, `upsState: 'online_stable'`) cuando el entorno (navegador/Node) no exponga sensores físicos.
4. **Métodos públicos del puente:**
   - `runWithBoardPolicy<K extends TitanFunctionId>(functionId: K, input: TitanFunctionInputMap[K], invokeOpts?: TitanInvocationOptions): Promise<TitanBoardExecutionEnvelope<K>>`
   - `probeEndpoints(bandwidthEstimateMbps?): Promise<NodeEndpointsTelemetry>`
   - `getSnapshot(): BoardSnapshot`
   - `getRuntime()`: devuelve acceso controlado al `routePolicy`, `cacheAndFallback` y `syncState`.

---

## 4. Prompt Listo para Pegar en Google AI Studio

Copia y pega este bloque en Google AI Studio junto con el archivo `untitled-2-dic-2026-10-19-34-p-m.zip` y el proyecto actual de **TITÁN**:

```text
Actúa como un arquitecto de sistemas de IA y desarrollador senior TypeScript. Integra la carpeta `src/hybrid-board-module/` (del paquete `untitled-2-dic-2026-10-19-34-p-m.zip`) dentro de **TITÁN** siguiendo exactamente la especificación de `GUIA_INTEGRACION_HYBRID_BOARD_TITAN.md`.

Reglas obligatorias:
- Mantén `one_pice` únicamente como una función más al mismo nivel que `crear_imagenes`, `crear_musica` y `canvas` dentro de TITÁN.
- NO infles `src/App.tsx`, NO toques `src/game/renderer.ts` ni `src/components/SlideDrawer.tsx`, y NO quites controles existentes de la interfaz.
- Usa `createTier1IntegratedRuntime()` (`tier1_integrated_local`, `hasDiscreteGpu: false`) como perfil por defecto para proteger el rendimiento en equipos sin GPU dedicada y dispositivos móviles, con respaldo local determinista inmediato.
- Usa nombres originales y mantén CERO venta o exposición pública de documentos o archivos internos.

Tareas a ejecutar:
1. Incorpora `src/hybrid-board-module/` asegurando compatibilidad con `tsconfig.json` (`resolveJsonModule: true`).
2. Crea `src/titan/titanBoardBridge.ts` conectando `createHybridBoardRuntime` y `TitanServerAdapter` con `titanCore` y las 4 funciones de TITÁN (`one_pice`, `crear_imagenes`, `crear_musica`, `canvas`).
3. Conecta el puente de forma opcional y limpia en `src/titan/titanTypes.ts`, `src/titan/titanCore.ts` y `server.ts` (`GET /api/titan/board`).
4. Amplía `examples/test-titan-functions.ts` con pruebas de integración verificando:
   - Inicialización por defecto en perfil Tier 1 integrado (`hasDiscreteGpu: false`).
   - Ejecución de funciones de TITÁN a través de `runWithBoardPolicy` con caché y respaldo local inmediato ante endpoints no disponibles.
   - Telemetría y snapshot de placa (`getBoardSnapshot()`).

Al finalizar, verifica que `npm run lint` y `npm run test:titan` pasen sin errores y resume qué archivos se crearon o modificaron.
```

---

## 5. Checklist de Verificación Post-Implementación

- [ ] `npm run lint` (`tsc --noEmit`) finaliza con `0` errores.
- [ ] `npm run test:titan` ejecuta todas las pruebas de TITÁN y las nuevas pruebas de `titanBoardBridge` sin fallos.
- [ ] `src/App.tsx`, `src/game/renderer.ts` y `src/components/SlideDrawer.tsx` permanecen limpios y sin controles eliminados.
- [ ] En ausencia de red/LAN/Cloud, cualquier invocación de `one_pice`, `crear_imagenes`, `crear_musica` o `canvas` responde en modo `local` en pocos milisegundos sin bloquear el hilo principal.
