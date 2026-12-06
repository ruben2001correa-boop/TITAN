import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, RotateCcw, Send, Terminal, Trash2 } from 'lucide-react';
import { createOnePiceDialogueClient } from './client/onePiceConnector';
import { BridgeDiagnosticsPanel } from './components/BridgeDiagnosticsPanel';
import { MultiAgentTable } from './components/MultiAgentTable';
import { TitanFunctionsPanel } from './components/TitanFunctionsPanel';
import { DialogueRequest, DialogueResponse, DialogueTurn } from './core/dialogueTypes';
import { resolveSessionKey } from './core/memoryStore';
import { BOT_PRESETS, BotPreset } from './core/presets';

interface ChatMessageEntry {
  id: string;
  speaker: 'user' | 'bot';
  text: string;
  responseMeta?: DialogueResponse;
}

const TONE_OPTIONS = [
  { value: 'amigable', label: 'Amigable' },
  { value: 'alegre', label: 'Alegre' },
  { value: 'serio', label: 'Serio' },
  { value: 'misterioso', label: 'Misterioso' },
  { value: 'urgente', label: 'Urgente' },
  { value: 'sarcastico', label: 'Sarcástico' },
];

const QUICK_WORLD_QUESTIONS = [
  '¿Qué sabes del Siglo Vacío y los poneglifos?',
  '¿Cómo empezó el viaje del náufrago con Vega?',
  '¿Qué peligro representan la Marina y los Emperadores del Mar?',
];

export default function App() {
  const defaultPreset = BOT_PRESETS[0];
  const [workspaceView, setWorkspaceView] = useState<'one-pice' | 'titan'>('titan');
  const [onePiceUnlocked, setOnePiceUnlocked] = useState<boolean>(false);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(defaultPreset.id);
  const [isCatalogPreset, setIsCatalogPreset] = useState<boolean>(defaultPreset.isCatalog);
  const [sendMinimalCatalogPayload, setSendMinimalCatalogPayload] = useState<boolean>(true);
  const [botId, setBotId] = useState<string>(defaultPreset.botId);
  const [sessionId, setSessionId] = useState<string>(`one-pice:jugador-1:${defaultPreset.botId}`);
  const [useSessionMemory, setUseSessionMemory] = useState<boolean>(true);
  const [botName, setBotName] = useState<string>(defaultPreset.botName);
  const [role, setRole] = useState<string>(defaultPreset.role);
  const [tone, setTone] = useState<string>(defaultPreset.tone);
  const [mood, setMood] = useState<string>('neutral');
  const [affinity, setAffinity] = useState<string>('cordial');
  const [sceneState, setSceneState] = useState<string>('');
  const [source, setSource] = useState<string>('one-pice');
  const [executionMode, setExecutionMode] = useState<'auto' | 'fallback' | 'offline-client'>(
    'auto'
  );

  const [draftMessage, setDraftMessage] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessageEntry[]>([]);
  const [serverMemoryTurns, setServerMemoryTurns] = useState<DialogueTurn[]>([]);
  const [lastResponse, setLastResponse] = useState<DialogueResponse | null>(null);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [isLoadingMemory, setIsLoadingMemory] = useState<boolean>(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'curl' | 'json' | null>(null);

  const liveConnector = useMemo(
    () =>
      createOnePiceDialogueClient({
        baseUrl: '',
        timeoutMs: 3500,
        defaultSource: 'one-pice',
      }),
    []
  );

  const offlineTestConnector = useMemo(
    () =>
      createOnePiceDialogueClient({
        baseUrl: 'http://127.0.0.1:59999',
        timeoutMs: 300,
        defaultSource: 'one-pice',
      }),
    []
  );

  const activePreset = useMemo(
    () => BOT_PRESETS.find((preset) => preset.id === selectedPresetId) ?? defaultPreset,
    [selectedPresetId, defaultPreset]
  );

  const effectiveSessionKey = useMemo(() => {
    if (!useSessionMemory) return undefined;
    return resolveSessionKey({ sessionId, botId });
  }, [useSessionMemory, sessionId, botId]);

  const loadServerSessionMemory = useCallback(async (key?: string) => {
    if (!key) {
      setServerMemoryTurns([]);
      return;
    }

    setIsLoadingMemory(true);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(key)}`);
      if (!response.ok) {
        setServerMemoryTurns([]);
        return;
      }
      const data = (await response.json()) as { turns?: DialogueTurn[] };
      setServerMemoryTurns(Array.isArray(data.turns) ? data.turns : []);
    } catch {
      setServerMemoryTurns([]);
    } finally {
      setIsLoadingMemory(false);
    }
  }, []);

  useEffect(() => {
    void loadServerSessionMemory(effectiveSessionKey);
  }, [effectiveSessionKey, loadServerSessionMemory]);

  const manualHistory: DialogueTurn[] = useMemo(
    () =>
      messages.slice(-6).map((entry) => ({
        speaker: entry.speaker,
        text: entry.text,
      })),
    [messages]
  );

  const buildPayload = useCallback(
    (messageText: string, historySnapshot: DialogueTurn[]): DialogueRequest => {
      const cleanScene = sceneState.trim();
      const base: DialogueRequest = {
        message: messageText,
        botId: botId.trim() || undefined,
        source: source.trim() || 'one-pice',
        ...(mood !== 'neutral' ? { mood } : {}),
        ...(affinity !== 'cordial' ? { affinity: affinity as DialogueRequest['affinity'] } : {}),
        ...(cleanScene ? { sceneState: cleanScene } : {}),
        ...(executionMode === 'fallback' ? { forceFallback: true } : {}),
      };

      // Si es personaje del catálogo y está activo el modo mínimo, no hace falta enviar rol ni nombre
      if (!(isCatalogPreset && sendMinimalCatalogPayload)) {
        base.botName = botName.trim() || 'Viajero del Puerto';
        base.role = role.trim() || 'Personaje del mundo marítimo';
        base.tone = tone;
      }

      if (useSessionMemory) {
        base.sessionId = sessionId.trim() || undefined;
      } else {
        base.history = historySnapshot;
      }

      return base;
    },
    [
      sceneState,
      botId,
      source,
      mood,
      affinity,
      executionMode,
      isCatalogPreset,
      sendMinimalCatalogPayload,
      botName,
      role,
      tone,
      useSessionMemory,
      sessionId,
    ]
  );

  const previewPayload = useMemo(
    () =>
      buildPayload(
        draftMessage.trim() || activePreset.sampleMessages[0] || QUICK_WORLD_QUESTIONS[0],
        manualHistory
      ),
    [buildPayload, draftMessage, activePreset, manualHistory]
  );

  const curlCommand = useMemo(() => {
    const serialized = JSON.stringify(previewPayload, null, 2);
    return `curl -X POST http://localhost:3000/api/chat \\\n  -H "Content-Type: application/json" \\\n  -d '${serialized}'`;
  }, [previewPayload]);

  function handleSelectPreset(preset: BotPreset) {
    setSelectedPresetId(preset.id);
    setIsCatalogPreset(preset.isCatalog);
    setBotId(preset.botId);
    setSessionId(`one-pice:jugador-1:${preset.botId}`);
    setBotName(preset.botName);
    setRole(preset.role);
    setTone(preset.tone);
    setMessages([]);
    setLastResponse(null);
    setRequestError(null);
  }

  function handleResetView() {
    setMessages([]);
    setLastResponse(null);
    setRequestError(null);
    setDraftMessage('');
  }

  async function handleClearServerMemory() {
    if (!effectiveSessionKey) return;
    await liveConnector.clearSessionHistory(effectiveSessionKey);
    setServerMemoryTurns([]);
    setMessages([]);
    setLastResponse(null);
  }

  async function sendChatMessage(textToSend: string) {
    const cleanText = textToSend.trim();
    if (!cleanText || isSending) return;

    setRequestError(null);
    setIsSending(true);

    const userEntry: ChatMessageEntry = {
      id: `user-${Date.now()}`,
      speaker: 'user',
      text: cleanText,
    };

    const previousManualHistory = [...manualHistory];
    setMessages((prev) => [...prev, userEntry]);
    setDraftMessage('');

    const payload = buildPayload(cleanText, previousManualHistory);

    try {
      const activeClient =
        executionMode === 'offline-client' ? offlineTestConnector : liveConnector;
      const dialogueResponse = await activeClient.sendMessage(payload);
      setLastResponse(dialogueResponse);

      const botEntry: ChatMessageEntry = {
        id: `bot-${Date.now()}`,
        speaker: 'bot',
        text: dialogueResponse.reply,
        responseMeta: dialogueResponse,
      };
      setMessages((prev) => [...prev, botEntry]);

      if (effectiveSessionKey && executionMode !== 'offline-client') {
        await loadServerSessionMemory(effectiveSessionKey);
      }
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Error inesperado al procesar la charla';
      setRequestError(errorMessage);
    } finally {
      setIsSending(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendChatMessage(draftMessage);
  }

  async function handleCopy(text: string, key: 'curl' | 'json') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Silencioso si el portapapeles no está disponible
    }
  }

  if (workspaceView === 'titan' || !onePiceUnlocked) {
    return (
      <TitanFunctionsPanel
        defaultLocalOnly={executionMode === 'offline-client'}
        onePiceUnlocked={onePiceUnlocked}
        onUnlockOnePice={() => setOnePiceUnlocked(true)}
        onSwitchToOnePice={() => setWorkspaceView('one-pice')}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Barra superior: 3 zonas limpias */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
        <a
          href="#top"
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Núcleo de Charla IA
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a
            href="#simulador"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Simulador
          </a>
          <a
            href="#memoria"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Memoria de sesión
          </a>
          <a
            href="#contrato"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Contrato JSON
          </a>
          <a
            href="#consola"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Prueba en consola
          </a>
          <a
            href="#mesa-multi-agente"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Mesa Multi-Agente
          </a>
        </nav>

        <button
          type="button"
          onClick={handleResetView}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Limpiar pantalla</span>
        </button>
      </header>

      <main id="top" className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div
            role="tablist"
            aria-label="Selector de espacio de trabajo"
            className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={true}
              onClick={() => setWorkspaceView('one-pice')}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 bg-white text-slate-900 shadow-sm"
            >
              One Pice
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => setWorkspaceView('titan')}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 text-slate-600 hover:text-slate-900"
            >
              TITÁN
            </button>
          </div>
          <span className="text-xs text-slate-500">
            Vista One Pice · Núcleo conversacional, lore estricto y enlace HTTP-RPC
          </span>
        </div>

        <BridgeDiagnosticsPanel
          executionMode={executionMode}
          lastDialogueMeta={
            lastResponse
              ? {
                  fallbackUsed: lastResponse.metadata.fallbackUsed,
                  mode: lastResponse.metadata.provider,
                }
              : null
          }
        />
        <section className="mb-8 pb-6 border-b border-slate-200">
          <p className="text-xs font-medium text-slate-500 mb-2">
            Base interna de mundo y personajes · Memoria por sesión · Conector seguro
          </p>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 max-w-3xl text-balance">
            Motor de diálogo con historia del mundo y catálogo de personajes integrado
          </h1>
          <p className="mt-2 text-sm md:text-base text-slate-600 max-w-3xl leading-relaxed">
            El motor conoce internamente los mares, la Marina, el Gobierno Mundial, los Emperadores
            del Mar, los Reyes del Mar, el Siglo Vacío, los poneglifos y el inicio del náufrago
            junto a Vega. Basta enviar el{' '}
            <code className="font-mono text-xs bg-slate-200/70 px-1.5 py-0.5 rounded">botId</code>{' '}
            y el mensaje para conversar con coherencia.
          </p>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Columna izquierda: Catálogo de personajes y parámetros */}
          <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-5 space-y-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-1">
                01. Personajes del mundo
              </h2>
              <p className="text-xs text-slate-500 mb-3">
                11 roles integrados + soporte personalizado
              </p>
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {BOT_PRESETS.map((preset) => {
                  const isActive = preset.id === selectedPresetId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-slate-900 text-white font-medium'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="truncate">{preset.label}</span>
                      <span
                        className={`text-xs truncate max-w-[110px] ${
                          isActive ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {preset.isCatalog ? preset.botId : 'libre'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">02. Contexto y sesión</h2>

              {isCatalogPreset && (
                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Carga de perfil
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setSendMinimalCatalogPayload(true)}
                      className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        sendMinimalCatalogPayload
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Solo botId
                    </button>
                    <button
                      type="button"
                      onClick={() => setSendMinimalCatalogPayload(false)}
                      className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        !sendMinimalCatalogPayload
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Personalizar
                    </button>
                  </div>
                </div>
              )}

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Memoria de conversación
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setUseSessionMemory(true)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      useSessionMemory
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Por sesión
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseSessionMemory(false)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      !useSessionMemory
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Manual
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="botId"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    ID de bot (botId)
                  </label>
                  <input
                    id="botId"
                    type="text"
                    value={botId}
                    onChange={(e) => setBotId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="vega, robina, nerea..."
                  />
                </div>

                {useSessionMemory && (
                  <div>
                    <label
                      htmlFor="sessionId"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      ID de sesión (sessionId)
                    </label>
                    <input
                      id="sessionId"
                      type="text"
                      value={sessionId}
                      onChange={(e) => setSessionId(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="one-pice:jugador-1:vega"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="sceneState"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Estado de escena (opcional)
                  </label>
                  <input
                    id="sceneState"
                    type="text"
                    value={sceneState}
                    onChange={(e) => setSceneState(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="Ej. Puerto inicial, tormenta"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="botMood"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Ánimo (mood)
                    </label>
                    <select
                      id="botMood"
                      value={mood}
                      onChange={(e) => setMood(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="neutral">Neutral</option>
                      <option value="entusiasmado">Entusiasmado</option>
                      <option value="cauteloso">Cauteloso</option>
                      <option value="preocupado">Preocupado</option>
                      <option value="molesto">Molesto</option>
                      <option value="inspirado">Inspirado</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="botAffinity"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Relación
                    </label>
                    <select
                      id="botAffinity"
                      value={affinity}
                      onChange={(e) => setAffinity(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="desconfiado">Desconfiado</option>
                      <option value="desconocido">Desconocido</option>
                      <option value="cordial">Cordial</option>
                      <option value="aliado">Aliado</option>
                      <option value="cercano">Cercano</option>
                    </select>
                  </div>
                </div>
              </div>

              {(!isCatalogPreset || !sendMinimalCatalogPayload) && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label
                      htmlFor="botName"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Nombre visible
                    </label>
                    <input
                      id="botName"
                      type="text"
                      value={botName}
                      onChange={(e) => setBotName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="botRole"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      Rol o detalle adicional
                    </label>
                    <textarea
                      id="botRole"
                      rows={2}
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="botTone"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        Tono
                      </label>
                      <select
                        id="botTone"
                        value={tone}
                        onChange={(e) => setTone(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {TONE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="botSource"
                        className="block text-xs font-medium text-slate-700 mb-1.5"
                      >
                        Cliente
                      </label>
                      <input
                        id="botSource"
                        type="text"
                        value={source}
                        onChange={(e) => setSource(e.target.value)}
                        className="w-full px-2.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">
                  Modo de prueba
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setExecutionMode('auto')}
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      executionMode === 'auto'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={() => setExecutionMode('fallback')}
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      executionMode === 'fallback'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Local
                  </button>
                  <button
                    type="button"
                    onClick={() => setExecutionMode('offline-client')}
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      executionMode === 'offline-client'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sin red
                  </button>
                </div>
              </div>
            </div>
          </aside>

          {/* Columna central: Simulador de charla */}
          <section
            id="simulador"
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[640px]"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  {botName || botId || 'Personaje'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {activePreset.title} ·{' '}
                  {isCatalogPreset ? 'Perfil interno cargado' : 'Perfil personalizado'}
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                Memoria: {serverMemoryTurns.length}/8
              </span>
            </div>

            <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70 space-y-2">
              <p className="text-xs font-medium text-slate-500">
                Preguntas rápidas de personaje y trasfondo del mundo:
              </p>
              <div className="flex flex-wrap gap-2">
                {[...activePreset.sampleMessages, ...QUICK_WORLD_QUESTIONS].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={isSending}
                    onClick={() => void sendChatMessage(sample)}
                    className="text-xs px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 hover:border-slate-400 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50 text-left"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[440px]">
              {messages.length === 0 ? (
                <div className="py-12 text-center max-w-sm mx-auto">
                  <p className="text-sm font-medium text-slate-900">
                    Base de mundo lista para conversar
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
                    Pregunta sobre el Siglo Vacío, los poneglifos, la Marina, los Emperadores del
                    Mar, los Reyes del Mar o el inicio del náufrago con Vega sin enviar lore extra.
                  </p>
                </div>
              ) : (
                messages.map((entry) => {
                  const isUser = entry.speaker === 'user';
                  return (
                    <div
                      key={entry.id}
                      className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] px-4 py-3 rounded-xl text-sm leading-relaxed ${
                          isUser
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-900 border border-slate-200'
                        }`}
                      >
                        {entry.text}
                      </div>

                      {entry.responseMeta && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                          <span>
                            {entry.responseMeta.status === 'ok'
                              ? 'Modelo externo'
                              : 'Respaldo local'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>ID: {entry.responseMeta.metadata.characterId}</span>
                          <span aria-hidden="true">·</span>
                          <span>Ánimo: {entry.responseMeta.metadata.mood}</span>
                          <span aria-hidden="true">·</span>
                          <span>Relación: {entry.responseMeta.metadata.affinityBand}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Lore:{' '}
                            {entry.responseMeta.metadata.worldTopicsUsed.join(', ') || 'general'}
                          </span>
                          {entry.responseMeta.metadata.toolsUsed?.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Herramientas: {entry.responseMeta.metadata.toolsUsed.join(', ')}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {entry.responseMeta.metadata.latencyMs} ms
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {isSending && (
                <div className="flex items-start">
                  <div className="px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-500">
                    Procesando charla...
                  </div>
                </div>
              )}

              {requestError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  Error en la petición: {requestError}
                </div>
              )}
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="p-4 border-t border-slate-200 flex items-center gap-3"
            >
              <input
                type="text"
                value={draftMessage}
                onChange={(e) => setDraftMessage(e.target.value)}
                placeholder={`Habla con ${botName || botId || 'el personaje'}...`}
                className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={isSending || !draftMessage.trim()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>Enviar</span>
              </button>
            </form>
          </section>

          {/* Columna derecha: Memoria, Contrato JSON y Prueba en terminal */}
          <aside className="lg:col-span-4 space-y-6">
            <div id="memoria" className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900">
                    03. Memoria recordada en servidor
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono truncate">
                    {effectiveSessionKey || 'Desactivada (modo manual)'}
                  </p>
                </div>

                {effectiveSessionKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearServerMemory()}
                    disabled={serverMemoryTurns.length === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Limpiar sesión</span>
                  </button>
                )}
              </div>

              {isLoadingMemory ? (
                <p className="text-xs text-slate-500">Cargando turnos recordados...</p>
              ) : serverMemoryTurns.length === 0 ? (
                <p className="text-xs text-slate-500 leading-relaxed">
                  Sin turnos guardados todavía para esta sesión. Al conversar en modo{' '}
                  <strong>Por sesión</strong>, el servidor conserva los últimos 8 turnos de forma
                  interna.
                </p>
              ) : (
                <ul className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {serverMemoryTurns.map((turn, index) => (
                    <li
                      key={`${turn.speaker}-${index}`}
                      className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                    >
                      <span className="font-semibold text-slate-900">
                        {turn.speaker === 'user' ? 'Jugador' : botName || 'Bot'}:
                      </span>{' '}
                      <span>{turn.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div id="contrato" className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    04. Contrato HTTP / JSON
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    POST /api/chat (sin enviar lore desde el cliente)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(JSON.stringify(previewPayload, null, 2), 'json')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'json' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copiar JSON</span>
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">
                    Entrada mínima del cliente (Request)
                  </p>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed max-h-44">
                    {JSON.stringify(previewPayload, null, 2)}
                  </pre>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-600 mb-1.5">
                    Respuesta estructurada (Response)
                  </p>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed max-h-48">
                    {lastResponse
                      ? JSON.stringify(lastResponse, null, 2)
                      : 'Envía un mensaje en el simulador para ver la respuesta estructurada.'}
                  </pre>
                </div>
              </div>
            </div>

            <div id="consola" className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-slate-700" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Prueba rápida en terminal
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(curlCommand, 'curl')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'curl' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copiar curl</span>
                    </>
                  )}
                </button>
              </div>

              <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto mb-3">
                npm run test:console
              </pre>

              <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-40">
                {curlCommand}
              </pre>
            </div>
          </aside>
        </div>

        <MultiAgentTable
          liveConnector={liveConnector}
          offlineConnector={offlineTestConnector}
          executionMode={executionMode}
          sceneState={sceneState}
        />
      </main>
    </div>
  );
}
