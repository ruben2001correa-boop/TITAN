import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { createTitanCore } from '../titan/titanCore';
import type {
  TitanCycleStageName,
  TitanCycleStageRecord,
  TitanDecisionHistorySnapshot,
  TitanDetailedVerificationReport,
  TitanFunctionId,
  TitanLabFollowUpResult,
  TitanLabReport,
  TitanPerformanceMetricsReport,
} from '../titan/titanTypes';

const ORDERED_STAGES: TitanCycleStageName[] = [
  'Comprender',
  'Planificar',
  'Ejecutar',
  'Verificar',
  'Entregar',
];

const FUNCTION_DISPLAY_ES: Record<TitanFunctionId, string> = {
  one_pice: 'One Pice',
  crear_imagenes: 'Crea imágenes',
  crear_musica: 'Crear música',
  canvas: 'Canvas',
};

function formatEvolutionStatusEs(status: string): string {
  switch (status) {
    case 'initial':
      return 'Guardada';
    case 'modified':
      return 'Actualizada';
    case 'contradicted':
      return 'Contradicción';
    default:
      return status;
  }
}

function formatSeverityEs(severity: string): string {
  switch (severity) {
    case 'high':
      return 'Alta';
    case 'medium':
      return 'Media';
    case 'low':
      return 'Baja';
    default:
      return severity;
  }
}

function formatPatternTitleEs(patternKey: string, functionId?: TitanFunctionId): string {
  if (functionId && FUNCTION_DISPLAY_ES[functionId]) {
    const suffix = patternKey.includes(':') ? patternKey.split(':').slice(1).join(' · ') : '';
    return suffix
      ? `${FUNCTION_DISPLAY_ES[functionId]} · ${suffix.replace(/[-_]/g, ' ')}`
      : FUNCTION_DISPLAY_ES[functionId];
  }
  return patternKey.replace(/[:_-]+/g, ' ');
}

export const TitanVerifiableCycleCard: React.FC<{
  title: string;
  cycleStages?: TitanCycleStageRecord[];
  verificationReport?: TitanDetailedVerificationReport;
}> = ({ title, cycleStages, verificationReport }) => {
  if ((!cycleStages || cycleStages.length === 0) && !verificationReport) {
    return null;
  }

  return (
    <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
          <ShieldCheck className="w-4 h-4 text-blue-600" aria-hidden="true" />
          <span>{title} · Resumen de proceso</span>
        </div>
        {verificationReport && (
          <span
            className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full border ${
              verificationReport.overallPassed
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {verificationReport.overallPassed ? 'Verificado' : 'Con observaciones'}
          </span>
        )}
      </div>

      {cycleStages && cycleStages.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {cycleStages.map((stage) => {
            const statusStyle =
              stage.status === 'completed'
                ? 'border-slate-200 bg-slate-50/70'
                : stage.status === 'warning'
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-red-200 bg-red-50/60';
            return (
              <div
                key={`${stage.order}-${stage.stage}`}
                className={`border rounded-lg p-2.5 space-y-1 ${statusStyle}`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="font-semibold text-slate-900">
                    {stage.order}. {stage.stage}
                  </span>
                </div>
                <p className="text-[11px] text-slate-700 leading-snug">{stage.summary}</p>
              </div>
            );
          })}
        </div>
      )}

      {verificationReport && (
        <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="font-medium text-slate-800">Revisiones previas</div>
              <ul className="space-y-1">
                {verificationReport.preValidations.map((chk) => (
                  <li key={chk.id} className="flex items-start gap-1.5 text-[11px] text-slate-700">
                    {chk.passed ? (
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      <strong className="font-medium text-slate-900">{chk.name}:</strong>{' '}
                      {chk.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1">
              <div className="font-medium text-slate-800">Comprobación final</div>
              <ul className="space-y-1">
                {verificationReport.postChecks.map((chk) => (
                  <li key={chk.id} className="flex items-start gap-1.5 text-[11px] text-slate-700">
                    {chk.passed ? (
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      <strong className="font-medium text-slate-900">{chk.name}:</strong>{' '}
                      {chk.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
            <span>{verificationReport.deliverySummary}</span>
            <span>
              Ajustes resueltos: {verificationReport.incompatibilities.resolvedCount} de{' '}
              {verificationReport.incompatibilities.detectedCount}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export const TitanTransversalObservabilitySection: React.FC<{
  metrics: TitanPerformanceMetricsReport;
  onePiceUnlocked?: boolean;
}> = ({ metrics, onePiceUnlocked = false }) => {
  const stageRows = metrics.byStage
    ? ORDERED_STAGES.map((stage) => metrics.byStage![stage]).filter(Boolean)
    : [];
  const bridge = metrics.onePiceBridgeStatus;

  return (
    <div className="space-y-4 pt-3 border-t border-slate-200">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">Memoria de sesión</span>
            <span className="text-[11px] font-medium text-slate-600">
              {metrics.decisionsSummary?.totalDecisions ?? 0} registros
            </span>
          </div>
          <p className="text-[11px] text-slate-600">
            {metrics.decisionsSummary && metrics.decisionsSummary.contradictionsDetected > 0
              ? `Se detectaron ${metrics.decisionsSummary.contradictionsDetected} aviso(s) de cambio.`
              : 'Sin contradicciones registradas en la sesión actual.'}
          </p>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">Acceso a One Pice</span>
            <span
              className={`px-2 py-0.5 text-[11px] font-medium rounded-full border ${
                onePiceUnlocked
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {onePiceUnlocked ? 'Desbloqueado' : 'Protegido con clave'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600">
            {onePiceUnlocked
              ? bridge?.enabled && bridge.status === 'active'
                ? 'Modo separado activo cuando eliges cambiar de vista.'
                : 'Disponible desde el menú lateral o el menú +.'
              : 'Permanece aislado y requiere la clave de acceso para abrirse.'}
          </p>
        </div>
      </div>

      {stageRows.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-700">Flujo de respuesta de TITÁN</div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {stageRows.map((st, idx) => (
              <div
                key={st.stage}
                className="p-2.5 rounded-xl border border-slate-200 bg-white space-y-0.5"
              >
                <div className="text-xs font-semibold text-slate-900">
                  {idx + 1}. {st.stage}
                </div>
                <div className="text-[11px] text-slate-500">
                  {st.runsCount > 0
                    ? `${st.runsCount} ${st.runsCount === 1 ? 'vez usada' : 'veces usada'}`
                    : 'Lista'}
                </div>
                {st.warningOrFailCount > 0 && (
                  <div className="text-[11px] text-amber-700">
                    {st.warningOrFailCount} observación(es)
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const TitanLabControlledRegistryView: React.FC<{
  labReport: TitanLabReport;
  onClearFindings?: () => void;
  isClearing?: boolean;
  onVerifyFollowUp?: (target: {
    findingId?: string;
    caseId?: string;
    functionId?: TitanFunctionId;
  }) => void;
  runningFollowUpTarget?: string | null;
  lastFollowUp?: TitanLabFollowUpResult | null;
}> = ({
  labReport,
  onClearFindings,
  isClearing = false,
  onVerifyFollowUp,
  runningFollowUpTarget = null,
  lastFollowUp = null,
}) => {
  const findings = labReport.findings ?? [];
  const patterns = labReport.patterns ?? [];
  const followUps = labReport.followUps ?? [];
  const reg = labReport.controlledRegistry;

  if (findings.length === 0 && patterns.length === 0 && followUps.length === 0 && !reg) {
    return null;
  }

  return (
    <div className="mt-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="font-semibold text-slate-900">Registro del entorno aislado</div>
          <div className="text-[11px] text-slate-600">
            Todas las comprobaciones se ejecutan aparte sin modificar tu conversación.
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {reg && (
            <span className="text-[11px] text-slate-600">
              Pruebas realizadas: {reg.totalRunsRecorded} · Observaciones: {reg.findingsCount}
            </span>
          )}
          {onClearFindings && (
            <button
              type="button"
              disabled={isClearing}
              onClick={onClearFindings}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              <span>Limpiar historial</span>
            </button>
          )}
        </div>
      </div>

      {lastFollowUp && (
        <div
          data-testid="titan-lab-followup-banner"
          className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
            lastFollowUp.status === 'covered'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold">
              Resultado: {lastFollowUp.status === 'covered' ? 'Verificado sin fallos' : 'Requiere revisión'}
            </div>
            <div className="text-[11px]">{lastFollowUp.summary}</div>
          </div>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/80 border border-current/20">
            Prueba aislada
          </span>
        </div>
      )}

      {findings.length > 0 && (
        <ul className="divide-y divide-slate-200/70 bg-white border border-slate-200 rounded-lg px-3">
          {findings.map((finding) => {
            const latestForFinding = [...followUps]
              .reverse()
              .find(
                (fu) =>
                  fu.targetFindingId === finding.id ||
                  (fu.caseId === finding.caseId && fu.functionId === finding.functionId)
              );
            const isRunningThis = runningFollowUpTarget === finding.id;
            return (
              <li
                key={finding.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">{finding.title}</span>
                    {latestForFinding && (
                      <span
                        className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                          latestForFinding.status === 'covered'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {latestForFinding.status === 'covered' ? 'Resuelto' : 'Pendiente'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">{finding.detail}</div>
                </div>
                {onVerifyFollowUp && (
                  <button
                    type="button"
                    disabled={Boolean(runningFollowUpTarget)}
                    onClick={() =>
                      onVerifyFollowUp({
                        findingId: finding.id,
                        caseId: finding.caseId,
                        functionId: finding.functionId,
                      })
                    }
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isRunningThis ? 'Comprobando...' : 'Comprobar'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {patterns.length > 0 && (
        <div className="space-y-1.5">
          <div className="font-medium text-slate-800">Notas recurrentes</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {patterns.slice(0, 4).map((pat) => {
              const isRunningPattern = runningFollowUpTarget === pat.patternKey;
              return (
                <div
                  key={pat.patternKey}
                  className="p-2.5 bg-white border border-slate-200 rounded-lg space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-900">
                    <span className="font-medium">
                      {formatPatternTitleEs(pat.patternKey, pat.functionId)}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {pat.occurrences} {pat.occurrences === 1 ? 'vez' : 'veces'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700">{pat.summary}</div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="text-[11px] text-slate-500">{pat.recommendation}</div>
                    {onVerifyFollowUp && (
                      <button
                        type="button"
                        disabled={Boolean(runningFollowUpTarget)}
                        onClick={() =>
                          onVerifyFollowUp({
                            findingId: pat.patternKey,
                            functionId: pat.functionId,
                          })
                        }
                        className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {isRunningPattern ? 'Probando...' : 'Comprobar'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export const TitanDecisionMemorySection: React.FC<{
  apiBaseUrl: string;
  localOnly: boolean;
  sessionId: string;
  onSessionIdChange: (sessionId: string) => void;
  localCore: ReturnType<typeof createTitanCore>;
  onAfterMutation?: () => void;
}> = ({ apiBaseUrl, localOnly, sessionId, localCore, onAfterMutation }) => {
  const [topic, setTopic] = useState<string>('Estilo de respuesta');
  const [decision, setDecision] = useState<string>('Explicaciones claras y directas en español');
  const [reason, setReason] = useState<string>('');
  const [history, setHistory] = useState<TitanDecisionHistorySnapshot | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const loadHistory = useCallback(async () => {
    const cleanSession = sessionId.trim() || 'titan-panel:sesion-1';
    if (localOnly) {
      setHistory(localCore.getDecisionHistory(cleanSession) ?? null);
      return;
    }
    try {
      const resp = await fetch(
        `${apiBaseUrl}/api/titan/decisions/${encodeURIComponent(cleanSession)}`
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as TitanDecisionHistorySnapshot;
      setHistory(data);
    } catch {
      setHistory(localCore.getDecisionHistory(cleanSession) ?? null);
    }
  }, [apiBaseUrl, localCore, localOnly, sessionId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const recordOne = async (payload: {
    topic: string;
    decision: string;
    reason: string;
    stage: TitanCycleStageName;
  }) => {
    const cleanSession = sessionId.trim() || 'titan-panel:sesion-1';
    if (!localOnly) {
      const resp = await fetch(`${apiBaseUrl}/api/titan/decisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: cleanSession,
          ...payload,
          source: 'titan-panel-decisions',
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return (await resp.json()) as {
        entry: { evolutionStatus: string; version: number };
        evolutionStatus: string;
        newAlerts: Array<{ kind: string; description: string }>;
      };
    }
    return localCore.recordDecision(cleanSession, {
      ...payload,
      source: 'titan-panel-decisions-local',
    });
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting || !topic.trim() || !decision.trim()) return;
    setIsSubmitting(true);
    setStatusBanner(null);

    try {
      const outcome = await recordOne({
        topic: topic.trim(),
        decision: decision.trim(),
        reason: reason.trim() || 'Preferencia guardada por el usuario.',
        stage: 'Planificar',
      });
      const contradiction = outcome?.newAlerts.find((a) => a.kind === 'contradiction');
      const shift = outcome?.newAlerts[0];
      if (contradiction) {
        setStatusBanner(`Aviso de contradicción: ${contradiction.description}`);
      } else if (shift) {
        setStatusBanner(`Preferencia actualizada: ${shift.description}`);
      } else {
        setStatusBanner('Preferencia guardada en la memoria de esta sesión.');
      }
      setReason('');
      await loadHistory();
      onAfterMutation?.();
    } catch {
      const localOut = localCore.recordDecision(sessionId, {
        topic: topic.trim(),
        decision: decision.trim(),
        reason: reason.trim() || 'Preferencia guardada localmente.',
        stage: 'Planificar',
      });
      if (localOut && localOut.newAlerts.length > 0) {
        setStatusBanner(localOut.newAlerts[0].description);
      } else {
        setStatusBanner('Preferencia guardada localmente.');
      }
      await loadHistory();
      onAfterMutation?.();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <History className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <span>Memoria de preferencias y criterios</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Guarda indicaciones para mantener coherencia durante tu conversación y detectar si un
            criterio nuevo contradice uno anterior.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadHistory()}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          Actualizar
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-4">
          <label
            htmlFor="titan-dec-topic"
            className="block text-[11px] font-medium text-slate-700 mb-1"
          >
            Tema o preferencia
          </label>
          <input
            id="titan-dec-topic"
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Ej. Estilo de respuesta"
            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-5">
          <label
            htmlFor="titan-dec-value"
            className="block text-[11px] font-medium text-slate-700 mb-1"
          >
            Indicación que debe recordar
          </label>
          <input
            id="titan-dec-value"
            type="text"
            value={decision}
            onChange={(e) => setDecision(e.target.value)}
            placeholder="Ej. Responder sin tecnicismos"
            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
          />
        </div>
        <div className="md:col-span-3">
          <label
            htmlFor="titan-dec-reason"
            className="block text-[11px] font-medium text-slate-700 mb-1"
          >
            Nota (opcional)
          </label>
          <input
            id="titan-dec-reason"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Motivo breve"
            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="md:col-span-12 flex justify-end">
          <button
            type="submit"
            disabled={isSubmitting || !topic.trim() || !decision.trim()}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'Guardando...' : 'Guardar en memoria'}
          </button>
        </div>
      </form>

      {statusBanner && (
        <div
          className={`p-2.5 rounded-lg border text-xs ${
            statusBanner.toLowerCase().includes('contradicción') ||
            statusBanner.toLowerCase().includes('aviso')
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}
        >
          {statusBanner}
        </div>
      )}

      {history && (history.decisions.length > 0 || history.alerts.length > 0) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/40 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-900">
              <span>Criterios guardados ({history.totalDecisions})</span>
              <span className="text-slate-500 font-normal">
                Cambios: {history.modificationsCount} · Avisos: {history.contradictionsCount}
              </span>
            </div>
            <ul className="divide-y divide-slate-200/70 max-h-52 overflow-y-auto">
              {[...history.decisions]
                .reverse()
                .slice(0, 8)
                .map((rec) => (
                  <li key={rec.id} className="py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">{rec.topic}</span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                          rec.evolutionStatus === 'contradicted'
                            ? 'bg-red-50 text-red-800 border-red-200'
                            : rec.evolutionStatus === 'modified'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {formatEvolutionStatusEs(rec.evolutionStatus)}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-800">{rec.decision}</div>
                    {rec.reason && <div className="text-[11px] text-slate-500">{rec.reason}</div>}
                  </li>
                ))}
            </ul>
          </div>

          <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/40 space-y-2">
            <div className="text-[11px] font-semibold text-slate-900">
              Avisos de cambio o contradicción ({history.alerts.length})
            </div>
            {history.alerts.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No hay cambios conflictivos registrados en esta sesión.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200/70 max-h-52 overflow-y-auto">
                {[...history.alerts]
                  .reverse()
                  .slice(0, 6)
                  .map((al) => (
                    <li key={al.id} className="py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">
                          {al.kind === 'contradiction' ? 'Contradicción' : 'Cambio'} · {al.topic}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Importancia {formatSeverityEs(al.severity)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-700">{al.description}</div>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          Todavía no has guardado criterios en esta sesión. Usa el formulario superior para añadir
          uno.
        </p>
      )}
    </div>
  );
};
