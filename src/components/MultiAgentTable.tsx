import React, { useMemo, useState } from 'react';
import { Play, Users } from 'lucide-react';
import {
  CrewRoundtableRequest,
  CrewRoundtableResponse,
  RoundtableParticipantInput,
} from '../core/dialogueTypes';
import { BOT_PRESETS } from '../core/presets';

interface RoundtableConnector {
  runRoundtable: (params: CrewRoundtableRequest) => Promise<CrewRoundtableResponse>;
}

interface MultiAgentTableProps {
  liveConnector: RoundtableConnector;
  offlineConnector: RoundtableConnector;
  executionMode: 'auto' | 'fallback' | 'offline-client';
  sceneState: string;
}

const QUICK_SCENARIOS = [
  '¡Patrullas de la Marina y tormenta al norte! ¿Qué hacemos?',
  'Encontramos una estela del Siglo Vacío junto al muelle, ¿cómo reaccionan?',
  '¿Qué necesitamos reforzar antes de cruzar aguas de los Emperadores del Mar?',
];

export const MultiAgentTable: React.FC<MultiAgentTableProps> = ({
  liveConnector,
  offlineConnector,
  executionMode,
  sceneState,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([
    'catalog-vega',
    'catalog-nerea',
    'catalog-morgana',
    'catalog-broko',
  ]);
  const [includeCustomAgent, setIncludeCustomAgent] = useState<boolean>(false);
  const [customAgentName, setCustomAgentName] = useState<string>('Capitana Sol');
  const [customAgentRole, setCustomAgentRole] = useState<string>(
    'Navegante independiente que busca rutas libres fuera del bloqueo naval'
  );
  const [sharedPrompt, setSharedPrompt] = useState<string>(QUICK_SCENARIOS[0]);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [roundtableResult, setRoundtableResult] = useState<CrewRoundtableResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const selectedPresets = useMemo(
    () => BOT_PRESETS.filter((preset) => preset.isCatalog && selectedIds.includes(preset.id)),
    [selectedIds]
  );

  const totalSelectedCount = selectedPresets.length + (includeCustomAgent ? 1 : 0);

  function togglePreset(presetId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(presetId)) {
        return prev.filter((id) => id !== presetId);
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), presetId];
      }
      return [...prev, presetId];
    });
  }

  async function executeRoundtable(messageOverride?: string) {
    const cleanQuestion = (messageOverride ?? sharedPrompt).trim();
    if (!cleanQuestion || totalSelectedCount === 0 || isRunning) return;

    if (messageOverride) {
      setSharedPrompt(messageOverride);
    }

    setErrorMessage(null);
    setIsRunning(true);

    const participants: RoundtableParticipantInput[] = selectedPresets.map((preset) => ({
      botId: preset.botId,
    }));

    if (includeCustomAgent && customAgentName.trim()) {
      participants.push({
        botId: customAgentName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-'),
        botName: customAgentName.trim(),
        role:
          customAgentRole.trim() ||
          'Viajera independiente del océano que sigue las pistas de los poneglifos.',
        tone: 'amigable',
      });
    }

    const activeClient =
      executionMode === 'offline-client' ? offlineConnector : liveConnector;

    try {
      const response = await activeClient.runRoundtable({
        participants,
        message: cleanQuestion,
        sceneState: sceneState.trim() || undefined,
        sessionPrefix: 'one-pice:mesa-ui',
        source: 'one-pice-mesa-ui',
        forceFallback: executionMode === 'fallback',
        concurrencyLimit: 4,
      });
      setRoundtableResult(response);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo completar la mesa multi-agente.'
      );
    } finally {
      setIsRunning(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executeRoundtable();
  }

  return (
    <section
      id="mesa-multi-agente"
      className="mt-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            05. Mesa Multi-Agente (Piso 6)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Selecciona de 2 a 6 personajes (incluyendo un agente personalizado) para obtener
            respuestas paralelas con su voz propia y trazabilidad por tarjeta.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 shrink-0">
          <span>
            Agentes activos:{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {totalSelectedCount}
            </strong>
          </span>
          {roundtableResult && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Lote total:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {roundtableResult.totalLatencyMs} ms
                </strong>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Selector múltiple de personajes + personaje personalizado */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {BOT_PRESETS.filter((preset) => preset.isCatalog).map((preset) => {
            const active = selectedIds.includes(preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => togglePreset(preset.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setIncludeCustomAgent((prev) => !prev)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              includeCustomAgent
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
            }`}
          >
            + Personaje personalizado
          </button>
        </div>

        {includeCustomAgent && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
            <div>
              <label
                htmlFor="customRoundtableName"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Nombre del agente personalizado
              </label>
              <input
                id="customRoundtableName"
                type="text"
                value={customAgentName}
                onChange={(e) => setCustomAgentName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Ej. Capitana Sol"
              />
            </div>
            <div className="md:col-span-2">
              <label
                htmlFor="customRoundtableRole"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Rol y estilo del agente personalizado
              </label>
              <input
                id="customRoundtableRole"
                type="text"
                value={customAgentRole}
                onChange={(e) => setCustomAgentRole(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="Ej. Vigía del estrecho que conoce rutas secretas"
              />
            </div>
          </div>
        )}
      </div>

      {/* Escenario común y pruebas paralelas rápidas */}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {QUICK_SCENARIOS.map((scenario) => (
            <button
              key={scenario}
              type="button"
              disabled={isRunning || totalSelectedCount === 0}
              onClick={() => void executeRoundtable(scenario)}
              className="text-xs px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 hover:border-slate-400 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50 text-left"
            >
              {scenario}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="text"
            value={sharedPrompt}
            onChange={(e) => setSharedPrompt(e.target.value)}
            placeholder="Escribe una situación o pregunta común para toda la mesa..."
            className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="submit"
            disabled={isRunning || !sharedPrompt.trim() || totalSelectedCount === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            <span>{isRunning ? 'Consultando...' : 'Ejecutar en paralelo'}</span>
          </button>
        </div>
      </form>

      {errorMessage && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMessage}
        </div>
      )}

      {/* Resultados paralelos por agente */}
      {isRunning ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: Math.max(2, totalSelectedCount) }).map((_, idx) => (
            <div
              key={idx}
              className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2 animate-pulse"
            >
              <div className="h-4 w-28 bg-slate-200 rounded" />
              <div className="h-3 w-full bg-slate-200 rounded" />
              <div className="h-3 w-4/5 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
      ) : !roundtableResult ? (
        <div className="py-8 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
          <Users className="w-5 h-5 text-slate-400 mx-auto mb-2" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-800">
            Elige 2 o más personajes y pulsa Ejecutar en paralelo
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Verás cómo cada agente responde al mismo tiempo con su estilo verbal, muletillas y
            latencia real.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {roundtableResult.responses.map((item) => {
            const meta = item.response.metadata;
            const isExternal = item.response.status === 'ok';
            return (
              <article
                key={`${item.index}-${item.botId}`}
                className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">
                      {meta.botName}
                    </h3>
                    <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                      Tono: {item.response.tone}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed">{item.response.reply}</p>
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className={isExternal ? 'text-emerald-700 font-medium' : 'text-slate-600'}>
                    {isExternal ? 'Modelo externo' : 'Respaldo local'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{meta.latencyMs} ms</span>
                  {meta.toolsUsed && meta.toolsUsed.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Herramientas: {meta.toolsUsed.join(', ')}</span>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
