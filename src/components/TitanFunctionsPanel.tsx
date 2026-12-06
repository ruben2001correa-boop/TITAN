import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  Beaker,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Download,
  FlaskConical,
  FolderOpen,
  GraduationCap,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Menu,
  Mic,
  Microscope,
  Music,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import {
  TITAN_IMAGE_STYLE_PRESETS,
  isIterativeImageEditPrompt,
} from '../titan/titanArtDirector';
import { classifyTitanPromptIntent, createTitanCore } from '../titan/titanCore';
import {
  TITAN_FUNCTION_CATALOG,
  TITAN_FUNCTION_CATEGORIES,
  type TitanCategorizedFunctionItem,
} from '../titan/titanFunctions';
import {
  clearTitanLabRegistry,
  getTitanLabRegistrySnapshot,
  runTitanLabFollowUp,
  runTitanLabSuite,
  type TitanLabRegistryFullSnapshot,
} from '../titan/titanLab';
import {
  TitanCanvasArtifact,
  TitanExecutionResult,
  TitanFunctionId,
  TitanFunctionInputMap,
  TitanGeneratedAudioAsset,
  TitanGeneratedImageAsset,
  TitanImageAspectRatio,
  TitanImageOutput,
  TitanLabFollowUpResult,
  TitanLabReport,
  TitanPerformanceMetricsReport,
  TitanPreviousImageContext,
  TitanProjectCoordinationResult,
  TitanRouteResult,
} from '../titan/titanTypes';
import {
  TitanDecisionMemorySection,
  TitanLabControlledRegistryView,
  TitanTransversalObservabilitySection,
  TitanVerifiableCycleCard,
} from './TitanEvolutionPanels';

export interface TitanFunctionsPanelProps {
  /** Ruta base opcional (por defecto relativa al servidor actual). */
  apiBaseUrl?: string;
  /** Permite forzar ejecución 100% local sin red si el padre así lo prefiere. */
  defaultLocalOnly?: boolean;
  /** Indica si el acceso exclusivo a One Pice ya fue desbloqueado en esta sesión. */
  onePiceUnlocked?: boolean;
  /** Notifica al contenedor padre que la clave exclusiva de One Pice fue validada. */
  onUnlockOnePice?: () => void;
  /** Callback para regresar al espacio de trabajo One Pice. */
  onSwitchToOnePice?: () => void;
}

type ActiveSelection =
  | { kind: 'auto' }
  | { kind: 'category-item'; item: TitanCategorizedFunctionItem };

type TitanRoutingMode = 'auto' | 'local' | 'coordinated';

type TechTabId = 'metricas' | 'laboratorio' | 'decisiones';

interface AttachedQuickItem {
  id: string;
  source: 'Fotos' | 'Cámara' | 'Archivos';
  name: string;
  sizeLabel: string;
  previewText?: string;
}

interface TitanConversationTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  modeLabel?: string;
  attachmentLabel?: string;
  sources?: Array<{ title: string; uri: string }>;
  executions?: TitanExecutionResult[];
  routeResult?: TitanRouteResult;
  coordinationResult?: TitanProjectCoordinationResult;
  latencyMs?: number;
}

const ONE_PICE_SESSION_ID = 'titan-panel:one-pice';
const ONE_PICE_ACCESS_KEY = '7821';

function shouldRequestSourcesLocally(rawPrompt: string): boolean {
  const norm = rawPrompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return /\b(fuente|fuentes|enlace|enlaces|link|links|referencia|referencias|bibliografia|cita bibliografica|citas bibliograficas|citar fuentes|url|urls|de donde sacaste|de donde sale|basado en que|con fuentes|con enlaces|mostrar fuentes|muestra las fuentes|dame fuentes|dame enlaces|pasame el link|pasame los links|sitios web|paginas web|deep research)\b/.test(
    norm
  );
}

function buildPreviousImageContextFromOutput(
  out: TitanImageOutput,
  originalPrompt?: string
): TitanPreviousImageContext {
  return {
    prompt: originalPrompt || out.spec.artDirection?.subject || out.spec.visualPrompt,
    visualPrompt: out.spec.visualPrompt,
    styleId: out.spec.artDirection?.styleId,
    styleDirection: out.spec.styleDirection,
    aspectRatio: out.spec.aspectRatio,
    paletteHex: out.generatedImage.paletteHex,
    sceneMotif: out.generatedImage.sceneMotif,
    environment: out.generatedImage.composedElements?.environment,
    subjects: out.generatedImage.composedElements?.subjects,
  };
}

function extractLatestImageContextFromTurns(
  turns: TitanConversationTurn[]
): TitanPreviousImageContext | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn.role !== 'assistant' || !turn.executions) continue;
    for (let j = turn.executions.length - 1; j >= 0; j -= 1) {
      const exec = turn.executions[j];
      if (exec.output.kind === 'crear_imagenes' && exec.output.generatedImage) {
        let userPrompt = '';
        for (let k = i - 1; k >= 0; k -= 1) {
          if (turns[k].role === 'user') {
            userPrompt = turns[k].text;
            break;
          }
        }
        return buildPreviousImageContextFromOutput(exec.output, userPrompt || undefined);
      }
    }
  }
  return undefined;
}

async function downloadGeneratedImageClean(
  asset: TitanGeneratedImageAsset,
  seedLabel: number
): Promise<void> {
  const triggerBlobOrUrlDownload = (href: string, filename: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (asset.mimeType !== 'image/svg+xml') {
    const ext = asset.mimeType === 'image/jpeg' ? 'jpg' : asset.mimeType === 'image/webp' ? 'webp' : 'png';
    triggerBlobOrUrlDownload(asset.dataUrl, `titan-imagen-${seedLabel}.${ext}`);
    return;
  }

  try {
    const svgText = decodeURIComponent(
      asset.dataUrl.replace(/^data:image\/svg\+xml;charset=utf-8,/, '')
    );
    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo renderizar el SVG'));
      img.src = svgUrl;
    });

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, asset.width * scale);
    canvas.height = Math.max(1, asset.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(svgUrl);
      triggerBlobOrUrlDownload(asset.dataUrl, `titan-imagen-${seedLabel}.svg`);
      return;
    }

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(svgUrl);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
    if (!pngBlob) {
      triggerBlobOrUrlDownload(asset.dataUrl, `titan-imagen-${seedLabel}.svg`);
      return;
    }

    const pngUrl = URL.createObjectURL(pngBlob);
    triggerBlobOrUrlDownload(pngUrl, `titan-imagen-${seedLabel}.png`);
    window.setTimeout(() => URL.revokeObjectURL(pngUrl), 2500);
  } catch {
    triggerBlobOrUrlDownload(asset.dataUrl, `titan-imagen-${seedLabel}.svg`);
  }
}

function buildLocalGeneralChatReply(rawPrompt: string): string {
  const clean = rawPrompt.trim();
  const norm = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|que tal|hey|saludos)\b/.test(norm)) {
    return '¡Hola! Soy TITÁN. Pregúntame lo que necesites o abre el menú + si quieres crear imágenes, música o abrir Canvas.';
  }
  if (/^(gracias|muchas gracias|te lo agradezco)\b/.test(norm)) {
    return '¡De nada! Cuando necesites otra consulta o tarea, aquí estoy.';
  }

  if (/\b(que dia es|fecha de hoy|que fecha|dia de hoy|que hora es)\b/.test(norm)) {
    const now = new Date();
    const formattedDate = now.toLocaleDateString('es-ES', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    return `Hoy es ${formattedDate}. Si quieres consultar algo más o planificar tareas, dime cómo te ayudo.`;
  }

  const mathMatch = norm.match(
    /(?:cuanto es\s*)?(-?\d+(?:\.\d+)?)\s*([+\-*/x])\s*(-?\d+(?:\.\d+)?)/
  );
  if (mathMatch) {
    const a = Number(mathMatch[1]);
    const op = mathMatch[2];
    const b = Number(mathMatch[3]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const result =
        op === '+'
          ? a + b
          : op === '-'
            ? a - b
            : op === '*' || op === 'x'
              ? a * b
              : b !== 0
                ? a / b
                : null;
      if (result !== null) {
        return `El resultado es ${Number.isInteger(result) ? result : Number(result.toFixed(4))}.`;
      }
    }
  }

  return 'Estás en modo Local sin conexión al modelo general. Cambia al modo Automático arriba para responder preguntas abiertas con TITÁN, o elige una herramienta local (Imágenes, Música o Canvas) en el botón +.';
}

function buildFunctionInput(
  functionId: TitanFunctionId,
  prompt: string,
  opts: {
    forceFallback: boolean;
    ephemeral?: boolean;
    onePiceBotId: string;
    aspectRatio: TitanImageAspectRatio;
    imageStylePreset?: string;
    previousImageContext?: TitanPreviousImageContext;
    forceImageEdit?: boolean;
    musicBpm: number;
    canvasMode: 'slides' | 'document' | 'code';
    sessionId?: string;
  }
): TitanFunctionInputMap[TitanFunctionId] {
  const cleanPrompt = prompt.trim();
  switch (functionId) {
    case 'one_pice':
      return {
        mode: 'dialogue',
        prompt: cleanPrompt,
        botId: opts.onePiceBotId,
        sessionId: opts.sessionId,
        ephemeral: opts.ephemeral,
        forceFallback: opts.forceFallback,
        source: 'titan-panel',
      };
    case 'crear_imagenes':
      return {
        prompt: cleanPrompt,
        action: opts.forceImageEdit ? 'edit' : 'create',
        aspectRatio: opts.aspectRatio,
        stylePreset: opts.imageStylePreset,
        previousImageContext: opts.previousImageContext,
        allowRemoteOffload: false,
        sessionId: opts.sessionId,
        ephemeral: opts.ephemeral,
        forceFallback: opts.forceFallback,
        source: 'titan-panel',
      };
    case 'crear_musica':
      return {
        prompt: cleanPrompt,
        bpm: opts.musicBpm,
        durationSec: 60,
        sessionId: opts.sessionId,
        ephemeral: opts.ephemeral,
        forceFallback: opts.forceFallback,
        source: 'titan-panel',
      };
    case 'canvas':
      return {
        prompt: cleanPrompt,
        mode: opts.canvasMode,
        title: cleanPrompt.slice(0, 48),
        sessionId: opts.sessionId,
        ephemeral: opts.ephemeral,
        forceFallback: opts.forceFallback,
        source: 'titan-panel',
      };
  }
}

type WorkingModeKind =
  | 'general'
  | 'coordinate'
  | 'crear_imagenes'
  | 'crear_musica'
  | 'canvas'
  | 'one_pice'
  | 'lab';

const WORKING_STEPS_ES: Record<WorkingModeKind, string[]> = {
  general: [
    'Analizando consulta',
    'Consultando fuentes y contrastando posturas',
    'Verificando resultado',
    'Redactando respuesta',
  ],
  coordinate: [
    'Analizando objetivo y departamentos',
    'Coordinando especialistas',
    'Verificando coherencia de salida',
    'Preparando entrega',
  ],
  crear_imagenes: [
    'Analizando escena visual',
    'Componiendo imagen',
    'Verificando formato y calidad',
    'Preparando entrega',
  ],
  crear_musica: [
    'Analizando estilo y ritmo',
    'Sintetizando pista musical',
    'Verificando audio',
    'Preparando entrega',
  ],
  canvas: [
    'Analizando estructura',
    'Redactando bloques en Canvas',
    'Verificando formato',
    'Preparando entrega',
  ],
  one_pice: [
    'Leyendo escena y contexto',
    'Consultando bitácora del mundo',
    'Verificando fidelidad al lore',
    'Preparando entrega',
  ],
  lab: [
    'Analizando consulta en entorno aislado',
    'Ejecutando verificación sin mutar producción',
    'Validando resultado',
    'Preparando entrega',
  ],
};

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function getAudioExtension(mimeType: string): string {
  if (mimeType === 'audio/mpeg') return 'mp3';
  if (mimeType === 'audio/ogg') return 'ogg';
  if (mimeType === 'audio/webm') return 'webm';
  return 'wav';
}

function formatBytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = Math.round(bytes / 1024);
  return kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function findCategorizedItem(itemId: string): TitanCategorizedFunctionItem | undefined {
  for (const group of TITAN_FUNCTION_CATEGORIES) {
    const found = group.items.find((item) => item.id === itemId);
    if (found) return found;
  }
  return undefined;
}

function renderCategoryItemIcon(itemId: string): React.ReactNode {
  const cls = 'w-5 h-5';
  switch (itemId) {
    case 'crear_imagenes':
      return <ImagePlus className={cls} aria-hidden="true" />;
    case 'storyboard-visual':
      return <Layers className={cls} aria-hidden="true" />;
    case 'crear_musica':
      return <Music className={cls} aria-hidden="true" />;
    case 'diseno-sonoro':
      return <AudioLines className={cls} aria-hidden="true" />;
    case 'canvas':
      return <Code2 className={cls} aria-hidden="true" />;
    case 'deep-research':
      return <Microscope className={cls} aria-hidden="true" />;
    case 'analisis-decisiones':
      return <Compass className={cls} aria-hidden="true" />;
    case 'aprendizaje-guiado':
      return <GraduationCap className={cls} aria-hidden="true" />;
    case 'coordinacion-proyectos':
      return <Sparkles className={cls} aria-hidden="true" />;
    case 'laboratorio-aislado':
      return <FlaskConical className={cls} aria-hidden="true" />;
    case 'one_pice':
      return <Anchor className={cls} aria-hidden="true" />;
    default:
      return <Sparkles className={cls} aria-hidden="true" />;
  }
}

export const TitanFunctionsPanel: React.FC<TitanFunctionsPanelProps> = ({
  apiBaseUrl = '',
  defaultLocalOnly = false,
  onePiceUnlocked: controlledOnePiceUnlocked,
  onUnlockOnePice,
  onSwitchToOnePice,
}) => {
  const localCore = useMemo(() => createTitanCore(), []);

  // Estado principal limpio de inicio (referencia)
  const [userName, setUserName] = useState<string>('Ruben');
  const [routingMode, setRoutingMode] = useState<TitanRoutingMode>(
    defaultLocalOnly ? 'local' : 'auto'
  );
  const [selection, setSelection] = useState<ActiveSelection>({ kind: 'auto' });
  const [prompt, setPrompt] = useState<string>('');
  const [conversation, setConversation] = useState<TitanConversationTurn[]>([]);
  const [attachedFile, setAttachedFile] = useState<AttachedQuickItem | null>(null);

  // Control de acceso exclusivo a One Pice (clave 7821)
  const [internalOnePiceUnlocked, setInternalOnePiceUnlocked] = useState<boolean>(false);
  const isOnePiceUnlocked = controlledOnePiceUnlocked ?? internalOnePiceUnlocked;
  const [onePiceGateModalOpen, setOnePiceGateModalOpen] = useState<boolean>(false);
  const [onePiceGateTarget, setOnePiceGateTarget] = useState<'function' | 'view'>('function');
  const [onePiceGateKeyInput, setOnePiceGateKeyInput] = useState<string>('');
  const [onePiceGateError, setOnePiceGateError] = useState<string | null>(null);
  const onePiceKeyInputRef = useRef<HTMLInputElement | null>(null);
  const pendingOnePiceItemRef = useRef<TitanCategorizedFunctionItem | null>(null);

  // Menús y hojas interactivas
  const [isPlusSheetOpen, setIsPlusSheetOpen] = useState<boolean>(false);
  const [isPlusSheetClosing, setIsPlusSheetClosing] = useState<boolean>(false);
  const [sheetDragY, setSheetDragY] = useState<number>(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState<boolean>(false);
  const [isSideMenuOpen, setIsSideMenuOpen] = useState<boolean>(false);
  const [isModeDropdownOpen, setIsModeDropdownOpen] = useState<boolean>(false);
  const [labToggles, setLabToggles] = useState<Record<string, boolean>>({
    'deep-research': false,
    'aprendizaje-guiado': false,
    'coordinacion-proyectos': false,
    'laboratorio-aislado': false,
  });

  // Parámetros contextuales discretos cuando se selecciona función
  const [onePiceBotId, setOnePiceBotId] = useState<string>('robina');
  const [aspectRatio, setAspectRatio] = useState<TitanImageAspectRatio>('16:9');
  const [imageStylePreset, setImageStylePreset] = useState<string>('auto');
  const [editingImageContext, setEditingImageContext] =
    useState<TitanPreviousImageContext | null>(null);
  const [musicBpm, setMusicBpm] = useState<number>(112);
  const [canvasMode, setCanvasMode] = useState<'slides' | 'document' | 'code'>('slides');

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [workingMode, setWorkingMode] = useState<WorkingModeKind>('general');
  const [workingStepIdx, setWorkingStepIdx] = useState<number>(0);
  const [isWorkingExpanded, setIsWorkingExpanded] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expandedTurnDetails, setExpandedTurnDetails] = useState<Record<string, boolean>>({});

  // Edición en vivo de bloques Canvas por turno
  const [canvasDraftsByKey, setCanvasDraftsByKey] = useState<
    Record<string, Array<{ heading: string; content: string }>>
  >({});
  const [savingCanvasKey, setSavingCanvasKey] = useState<string | null>(null);
  const [savedCanvasBanners, setSavedCanvasBanners] = useState<Record<string, string>>({});

  // Panel técnico secundario (oculto en inicio, accesible desde menú o Labs)
  const [showTechDrawer, setShowTechDrawer] = useState<boolean>(false);
  const [activeTechTab, setActiveTechTab] = useState<TechTabId>('metricas');

  const [isRunningLab, setIsRunningLab] = useState<boolean>(false);
  const [metricsReport, setMetricsReport] = useState<TitanPerformanceMetricsReport>(() =>
    localCore.getPerformanceMetrics()
  );
  const [labReport, setLabReport] = useState<TitanLabReport | null>(null);
  const [decisionSessionId, setDecisionSessionId] = useState<string>('titan-panel:sesion-1');
  const [isClearingLabFindings, setIsClearingLabFindings] = useState<boolean>(false);
  const [runningFollowUpTarget, setRunningFollowUpTarget] = useState<string | null>(null);
  const [lastFollowUp, setLastFollowUp] = useState<TitanLabFollowUpResult | null>(null);

  const promptInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sheetScrollRef = useRef<HTMLDivElement | null>(null);
  const closeSheetTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    startTime: number;
    lastY: number;
  }>({ active: false, startY: 0, startTime: 0, lastY: 0 });

  // Audio playback
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const webAudioCtxRef = useRef<AudioContext | null>(null);
  const webAudioTimerRef = useRef<number | null>(null);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const [audioCurrentSec, setAudioCurrentSec] = useState<number>(0);
  const [audioTotalSec, setAudioTotalSec] = useState<number>(0);

  const localOnly = routingMode === 'local';

  const openPlusSheet = useCallback(() => {
    if (closeSheetTimerRef.current !== null) {
      window.clearTimeout(closeSheetTimerRef.current);
      closeSheetTimerRef.current = null;
    }
    setIsPlusSheetClosing(false);
    setSheetDragY(0);
    setIsDraggingSheet(false);
    setIsPlusSheetOpen(true);
  }, []);

  const closePlusSheet = useCallback(() => {
    if (closeSheetTimerRef.current !== null) {
      window.clearTimeout(closeSheetTimerRef.current);
      closeSheetTimerRef.current = null;
    }
    dragStateRef.current.active = false;
    setIsDraggingSheet(false);
    setIsPlusSheetClosing(true);
    setSheetDragY(0);
    closeSheetTimerRef.current = window.setTimeout(() => {
      setIsPlusSheetOpen(false);
      setIsPlusSheetClosing(false);
      closeSheetTimerRef.current = null;
    }, 190);
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.onended = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current = null;
    }
    if (webAudioTimerRef.current !== null) {
      window.clearInterval(webAudioTimerRef.current);
      webAudioTimerRef.current = null;
    }
    if (webAudioCtxRef.current) {
      void webAudioCtxRef.current.close().catch(() => {});
      webAudioCtxRef.current = null;
    }
    setPlayingAudioKey(null);
    setAudioCurrentSec(0);
  }, []);

  const unlockOnePiceSession = useCallback(() => {
    setInternalOnePiceUnlocked(true);
    onUnlockOnePice?.();
  }, [onUnlockOnePice]);

  useEffect(() => {
    if (!isRunning) {
      setWorkingStepIdx(0);
      setIsWorkingExpanded(true);
      return;
    }
    setWorkingStepIdx(0);
    setIsWorkingExpanded(true);
    window.requestAnimationFrame(() => {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    const maxIdx = WORKING_STEPS_ES[workingMode].length - 1;
    const timer = window.setInterval(() => {
      setWorkingStepIdx((prev) => (prev < maxIdx ? prev + 1 : prev));
    }, 750);
    return () => window.clearInterval(timer);
  }, [isRunning, workingMode]);

  useEffect(() => {
    return () => {
      stopAudio();
      if (closeSheetTimerRef.current !== null) {
        window.clearTimeout(closeSheetTimerRef.current);
        closeSheetTimerRef.current = null;
      }
    };
  }, [stopAudio]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (onePiceGateModalOpen) {
          setOnePiceGateModalOpen(false);
          setOnePiceGateError(null);
        }
        if (isPlusSheetOpen) {
          closePlusSheet();
        }
        setIsSideMenuOpen(false);
        setIsModeDropdownOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closePlusSheet, isPlusSheetOpen, onePiceGateModalOpen]);

  const playGeneratedAudio = useCallback(
    (key: string, asset: TitanGeneratedAudioAsset) => {
      stopAudio();
      setErrorMessage(null);
      setPlayingAudioKey(key);
      setAudioTotalSec(asset.durationSec);
      setAudioCurrentSec(0);

      const audio = new Audio(asset.dataUrl);
      audioRef.current = audio;

      audio.ontimeupdate = () => {
        setAudioCurrentSec(audio.currentTime || 0);
      };
      audio.onended = () => {
        stopAudio();
      };

      void audio.play().catch(() => {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AudioCtx) {
            throw new Error('El navegador no soporta reproducción de audio.');
          }
          const ctx = new AudioCtx();
          webAudioCtxRef.current = ctx;
          const baseTime = ctx.currentTime + 0.03;

          for (const ev of asset.noteSequence) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type =
              ev.voice === 'bass'
                ? 'triangle'
                : ev.voice === 'pad'
                  ? 'sine'
                  : ev.voice === 'percussion'
                    ? 'sine'
                    : 'triangle';
            osc.frequency.setValueAtTime(ev.frequencyHz, baseTime + ev.timeSec);
            gain.gain.setValueAtTime(0.001, baseTime + ev.timeSec);
            gain.gain.linearRampToValueAtTime(ev.velocity * 0.28, baseTime + ev.timeSec + 0.02);
            gain.gain.exponentialRampToValueAtTime(
              0.001,
              baseTime + ev.timeSec + Math.max(0.06, ev.durationSec)
            );
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(baseTime + ev.timeSec);
            osc.stop(baseTime + ev.timeSec + Math.max(0.08, ev.durationSec));
          }

          const startedMs = Date.now();
          webAudioTimerRef.current = window.setInterval(() => {
            const elapsed = (Date.now() - startedMs) / 1000;
            if (elapsed >= asset.durationSec) {
              stopAudio();
            } else {
              setAudioCurrentSec(elapsed);
            }
          }, 150);
        } catch (err) {
          stopAudio();
          setErrorMessage(
            err instanceof Error ? err.message : 'No se pudo reproducir el audio generado.'
          );
        }
      });
    },
    [stopAudio]
  );

  const refreshMetrics = useCallback(async () => {
    if (localOnly) {
      setMetricsReport(localCore.getPerformanceMetrics());
      return;
    }

    try {
      const response = await fetch(`${apiBaseUrl}/api/titan/metrics`);
      if (!response.ok) throw new Error('Sin métricas HTTP');
      const data = (await response.json()) as TitanPerformanceMetricsReport;
      setMetricsReport(data);
    } catch {
      setMetricsReport(localCore.getPerformanceMetrics());
    }
  }, [apiBaseUrl, localCore, localOnly]);

  const loadPersistedLabRegistry = useCallback(async () => {
    const applySnapshot = (snap: TitanLabRegistryFullSnapshot) => {
      if (
        snap.findings.length === 0 &&
        snap.patterns.length === 0 &&
        snap.followUps.length === 0 &&
        snap.registry.totalRunsRecorded === 0
      ) {
        return;
      }
      setLabReport((prev) => ({
        system: 'TITÁN',
        isolatedMemory: true,
        runId: prev?.runId,
        totalCases: prev?.totalCases ?? snap.findings.length,
        passedCases: prev?.passedCases ?? snap.findings.length,
        failedCases: prev?.failedCases ?? 0,
        fallbackUsedCount: prev?.fallbackUsedCount ?? 0,
        totalLatencyMs: prev?.totalLatencyMs ?? 0,
        avgLatencyMs: prev?.avgLatencyMs ?? 0,
        maxLatencyMs: prev?.maxLatencyMs ?? 0,
        results: prev?.results ?? [],
        findings: snap.findings,
        patterns: snap.patterns,
        followUps: snap.followUps,
        controlledRegistry: snap.registry,
        ranAt: prev?.ranAt ?? snap.registry.lastUpdatedAt ?? new Date().toISOString(),
      }));
      if (snap.followUps.length > 0) {
        setLastFollowUp(snap.followUps[snap.followUps.length - 1]);
      }
    };

    if (localOnly) {
      applySnapshot(getTitanLabRegistrySnapshot());
      return;
    }

    try {
      const response = await fetch(`${apiBaseUrl}/api/titan/lab/findings`);
      if (!response.ok) return;
      const snap = (await response.json()) as TitanLabRegistryFullSnapshot;
      if (snap && snap.registry) {
        applySnapshot(snap);
      }
    } catch {
      applySnapshot(getTitanLabRegistrySnapshot());
    }
  }, [apiBaseUrl, localOnly]);

  useEffect(() => {
    void refreshMetrics();
    void loadPersistedLabRegistry();
  }, [loadPersistedLabRegistry, refreshMetrics]);

  const registerCanvasDraftsFromExecutions = useCallback(
    (turnId: string, executions: TitanExecutionResult[]) => {
      const nextDrafts: Record<string, Array<{ heading: string; content: string }>> = {};
      executions.forEach((exec, idx) => {
        if (exec.output.kind === 'canvas' && exec.output.artifact) {
          const key = `${turnId}-exec-${idx}`;
          nextDrafts[key] = exec.output.artifact.blocks.map((b) => ({
            heading: b.heading,
            content: b.content,
          }));
        }
      });
      if (Object.keys(nextDrafts).length > 0) {
        setCanvasDraftsByKey((prev) => ({ ...prev, ...nextDrafts }));
      }
    },
    []
  );

  const selectedItem = selection.kind === 'category-item' ? selection.item : null;
  const activeLinkedFunction: TitanFunctionId | null =
    selectedItem?.actionType === 'function' ? (selectedItem.linkedFunctionId ?? null) : null;
  const isDeepResearchActive = Boolean(labToggles['deep-research']);
  const isStubSelected =
    selectedItem?.status === 'stub' && selectedItem.id !== 'deep-research';

  function requestOnePiceAccess(
    target: 'function' | 'view',
    itemForFunction?: TitanCategorizedFunctionItem
  ) {
    if (isOnePiceUnlocked) {
      if (target === 'view') {
        setIsSideMenuOpen(false);
        onSwitchToOnePice?.();
        return;
      }
      const targetItem = itemForFunction ?? findCategorizedItem('one_pice');
      if (targetItem) {
        setSelection({ kind: 'category-item', item: targetItem });
        window.requestAnimationFrame(() => {
          promptInputRef.current?.focus();
        });
      }
      return;
    }

    pendingOnePiceItemRef.current = itemForFunction ?? findCategorizedItem('one_pice') ?? null;
    closePlusSheet();
    setIsSideMenuOpen(false);
    setOnePiceGateTarget(target);
    setOnePiceGateKeyInput('');
    setOnePiceGateError(null);
    setOnePiceGateModalOpen(true);
    window.requestAnimationFrame(() => {
      onePiceKeyInputRef.current?.focus();
    });
  }

  function handleSubmitOnePiceKey(e: React.FormEvent) {
    e.preventDefault();
    if (onePiceGateKeyInput.trim() !== ONE_PICE_ACCESS_KEY) {
      setOnePiceGateError('Clave incorrecta. Acceso exclusivo a One Pice denegado.');
      window.requestAnimationFrame(() => {
        onePiceKeyInputRef.current?.focus();
        onePiceKeyInputRef.current?.select();
      });
      return;
    }

    unlockOnePiceSession();
    setOnePiceGateModalOpen(false);
    setOnePiceGateKeyInput('');
    setOnePiceGateError(null);

    if (onePiceGateTarget === 'view') {
      onSwitchToOnePice?.();
      return;
    }

    const targetItem = pendingOnePiceItemRef.current ?? findCategorizedItem('one_pice');
    if (targetItem) {
      setSelection({ kind: 'category-item', item: targetItem });
      window.requestAnimationFrame(() => {
        promptInputRef.current?.focus();
      });
    }
  }

  const isIsolatedLabActive = Boolean(labToggles['laboratorio-aislado']);

  function handleSelectCategoryItem(item: TitanCategorizedFunctionItem) {
    stopAudio();
    setErrorMessage(null);
    closePlusSheet();

    if (item.id === 'one_pice' || item.linkedFunctionId === 'one_pice') {
      requestOnePiceAccess('function', item);
      return;
    }

    if (item.id === 'deep-research') {
      setLabToggles((prev) => ({ ...prev, 'deep-research': true }));
      setSelection({ kind: 'auto' });
      window.requestAnimationFrame(() => {
        promptInputRef.current?.focus();
      });
      return;
    }

    if (item.actionType === 'coordinate') {
      setLabToggles((prev) => ({ ...prev, [item.id]: true }));
      setRoutingMode('coordinated');
    } else {
      setRoutingMode((prev) =>
        prev === 'coordinated' ? (defaultLocalOnly ? 'local' : 'auto') : prev
      );
      setLabToggles((prev) => ({
        ...prev,
        ...(prev['coordinacion-proyectos'] ? { 'coordinacion-proyectos': false } : {}),
        ...(item.actionType === 'lab' ? { [item.id]: true } : {}),
      }));
    }

    setSelection({ kind: 'category-item', item });
    if (item.status !== 'stub') {
      window.requestAnimationFrame(() => {
        promptInputRef.current?.focus();
      });
    }
  }

  function handleToggleLabSwitch(item: TitanCategorizedFunctionItem, e: React.MouseEvent) {
    e.stopPropagation();
    const nextVal = !labToggles[item.id];
    setLabToggles((prev) => ({ ...prev, [item.id]: nextVal }));

    if (item.id === 'coordinacion-proyectos') {
      if (nextVal) {
        setRoutingMode('coordinated');
        setSelection({ kind: 'category-item', item });
      } else {
        setRoutingMode(defaultLocalOnly ? 'local' : 'auto');
        if (selection.kind === 'category-item' && selection.item.id === item.id) {
          setSelection({ kind: 'auto' });
        }
      }
    } else if (item.id === 'laboratorio-aislado' || item.id === 'deep-research') {
      if (!nextVal && selection.kind === 'category-item' && selection.item.id === item.id) {
        setSelection({ kind: 'auto' });
      }
    } else if (nextVal) {
      setSelection({ kind: 'category-item', item });
    } else if (selection.kind === 'category-item' && selection.item.id === item.id) {
      setSelection({ kind: 'auto' });
    }
  }

  function handleStartEditImage(out: TitanImageOutput) {
    const imageItem = findCategorizedItem('crear_imagenes');
    const prevCtx = buildPreviousImageContextFromOutput(out);
    setEditingImageContext(prevCtx);
    setAspectRatio(out.spec.aspectRatio);
    if (out.spec.artDirection?.styleId) {
      setImageStylePreset(out.spec.artDirection.styleId);
    }
    if (imageItem) {
      setSelection({ kind: 'category-item', item: imageItem });
    }
    window.requestAnimationFrame(() => {
      promptInputRef.current?.focus();
    });
  }

  function closeTechDrawerAndClearSelection() {
    setShowTechDrawer(false);
  }

  function handleSelectAutoMode() {
    const prevActionType =
      selection.kind === 'category-item' ? selection.item.actionType : null;
    stopAudio();
    setErrorMessage(null);
    pendingOnePiceItemRef.current = null;
    setEditingImageContext(null);
    setImageStylePreset('auto');
    setSelection({ kind: 'auto' });
    setRoutingMode((prev) =>
      prev === 'coordinated' ? (defaultLocalOnly ? 'local' : 'auto') : prev
    );
    setLabToggles({
      'deep-research': false,
      'aprendizaje-guiado': false,
      'coordinacion-proyectos': false,
      'laboratorio-aislado': false,
    });
    if (prevActionType === 'decisions' || prevActionType === 'lab') {
      setShowTechDrawer(false);
    }
    setIsModeDropdownOpen(false);
    if (isPlusSheetOpen) {
      closePlusSheet();
    }
    window.requestAnimationFrame(() => {
      promptInputRef.current?.focus();
    });
  }

  function handleNewConversation() {
    stopAudio();
    pendingOnePiceItemRef.current = null;
    setConversation([]);
    setPrompt('');
    setAttachedFile(null);
    setEditingImageContext(null);
    setImageStylePreset('auto');
    setSelection({ kind: 'auto' });
    setRoutingMode(defaultLocalOnly ? 'local' : 'auto');
    setLabToggles({
      'deep-research': false,
      'aprendizaje-guiado': false,
      'coordinacion-proyectos': false,
      'laboratorio-aislado': false,
    });
    setShowTechDrawer(false);
    setErrorMessage(null);
    setExpandedTurnDetails({});
    setSavedCanvasBanners({});
    setIsModeDropdownOpen(false);
    setIsSideMenuOpen(false);
    closePlusSheet();
    window.requestAnimationFrame(() => {
      promptInputRef.current?.focus();
    });
  }

  function handleQuickFileSelected(
    source: 'Fotos' | 'Cámara' | 'Archivos',
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const itemBase: AttachedQuickItem = {
      id: `att-${Date.now()}`,
      source,
      name: file.name,
      sizeLabel: formatBytesLabel(file.size),
    };

    if (source === 'Archivos' && file.size <= 32 * 1024 && /\.(txt|md|json|ts|tsx|js|csv)$/i.test(file.name)) {
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result.slice(0, 800) : '';
        setAttachedFile({ ...itemBase, previewText: text });
      };
      reader.readAsText(file);
    } else {
      setAttachedFile(itemBase);
    }

    closePlusSheet();
    window.requestAnimationFrame(() => {
      promptInputRef.current?.focus();
    });
  }

  function beginSheetDrag(clientY: number) {
    dragStateRef.current = {
      active: true,
      startY: clientY,
      startTime: performance.now(),
      lastY: clientY,
    };
    setIsDraggingSheet(true);
  }

  function moveSheetDrag(clientY: number) {
    if (!dragStateRef.current.active) return;
    const delta = Math.max(0, clientY - dragStateRef.current.startY);
    dragStateRef.current.lastY = clientY;
    setSheetDragY(delta);
  }

  function endSheetDrag(clientY?: number) {
    if (!dragStateRef.current.active) return;
    const finalY = typeof clientY === 'number' ? clientY : dragStateRef.current.lastY;
    const delta = Math.max(0, finalY - dragStateRef.current.startY);
    const elapsedMs = Math.max(16, performance.now() - dragStateRef.current.startTime);
    const velocity = delta / elapsedMs;

    dragStateRef.current.active = false;
    setIsDraggingSheet(false);

    if (delta >= 72 || (delta >= 32 && velocity >= 0.35)) {
      closePlusSheet();
    } else {
      setSheetDragY(0);
    }
  }

  async function sendPromptToTitan(rawPrompt: string) {
    const basePrompt = rawPrompt.trim();
    if (!basePrompt || isRunning || isStubSelected) return;

    if (activeLinkedFunction === 'one_pice' && !isOnePiceUnlocked) {
      requestOnePiceAccess('function');
      return;
    }

    const currentAttachment = attachedFile;
    const enrichedPrompt = currentAttachment
      ? `${basePrompt}\n[Adjunto ${currentAttachment.source}: ${currentAttachment.name}${
          currentAttachment.previewText ? ` — ${currentAttachment.previewText.slice(0, 240)}` : ''
        }]`
      : basePrompt;

    const useCoordinator =
      selectedItem?.actionType === 'coordinate' ||
      (selection.kind === 'auto' && routingMode === 'coordinated');
    const nextWorkingMode: WorkingModeKind = activeLinkedFunction
      ? activeLinkedFunction
      : useCoordinator
        ? 'coordinate'
        : isIsolatedLabActive || selectedItem?.actionType === 'lab'
          ? 'lab'
          : 'general';
    setWorkingMode(nextWorkingMode);
    setWorkingStepIdx(0);

    stopAudio();
    setErrorMessage(null);
    setIsRunning(true);
    setPrompt('');
    setAttachedFile(null);

    const userTurnId = `user-${Date.now()}`;
    const assistantTurnId = `titan-${Date.now() + 1}`;
    const baseModeLabel =
      selection.kind === 'auto'
        ? routingMode === 'coordinated'
          ? 'Coordinado 5 etapas'
          : routingMode === 'local'
            ? 'Modo local'
            : 'TITÁN'
        : selection.item.label;
    const modeLabel =
      isIsolatedLabActive && baseModeLabel !== 'Laboratorio aislado'
        ? `${baseModeLabel} · Lab aislado`
        : baseModeLabel;

    setConversation((prev) => [
      ...prev,
      {
        id: userTurnId,
        role: 'user',
        text: basePrompt,
        attachmentLabel: currentAttachment
          ? `${currentAttachment.source}: ${currentAttachment.name}`
          : undefined,
      },
    ]);

    try {
      const effectiveSessionId = isIsolatedLabActive ? undefined : decisionSessionId;
      const latestImageFromHistory = extractLatestImageContextFromTurns(conversation);
      const activeImageContext =
        editingImageContext ??
        (isIterativeImageEditPrompt(basePrompt, undefined, Boolean(latestImageFromHistory))
          ? latestImageFromHistory
          : undefined);
      const forceImageEdit = Boolean(editingImageContext);

      if (activeLinkedFunction) {
        const targetSessionId =
          activeLinkedFunction === 'one_pice'
            ? isIsolatedLabActive
              ? undefined
              : ONE_PICE_SESSION_ID
            : effectiveSessionId;
        const input = buildFunctionInput(activeLinkedFunction, enrichedPrompt, {
          forceFallback: localOnly,
          ephemeral: isIsolatedLabActive,
          onePiceBotId,
          aspectRatio,
          imageStylePreset,
          previousImageContext:
            activeLinkedFunction === 'crear_imagenes' ? activeImageContext : undefined,
          forceImageEdit: activeLinkedFunction === 'crear_imagenes' && forceImageEdit,
          musicBpm,
          canvasMode,
          sessionId: targetSessionId,
        });
        if (activeLinkedFunction === 'crear_imagenes' && editingImageContext) {
          setEditingImageContext(null);
        }

        let result: TitanExecutionResult;
        if (!localOnly) {
          try {
            const response = await fetch(`${apiBaseUrl}/api/titan/run`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ functionId: activeLinkedFunction, input }),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            result = (await response.json()) as TitanExecutionResult;
            await refreshMetrics();
          } catch {
            result = await localCore.runTitanFunction(activeLinkedFunction, {
              ...input,
              forceFallback: true,
            } as never);
            setMetricsReport(localCore.getPerformanceMetrics());
          }
        } else {
          result = await localCore.runTitanFunction(activeLinkedFunction, input as never);
          setMetricsReport(localCore.getPerformanceMetrics());
        }

        const replyText =
          result.output.kind === 'one_pice' && result.output.dialogueResult
            ? `${result.output.dialogueResult.metadata.botName}: ${result.output.dialogueResult.reply}`
            : result.output.summaryText;

        registerCanvasDraftsFromExecutions(assistantTurnId, [result]);
        setConversation((prev) => [
          ...prev,
          {
            id: assistantTurnId,
            role: 'assistant',
            text: replyText,
            modeLabel,
            executions: [result],
            latencyMs: result.trace.latencyMs,
          },
        ]);
      } else if (useCoordinator) {
        let coord: TitanProjectCoordinationResult;
        if (!localOnly) {
          try {
            const response = await fetch(`${apiBaseUrl}/api/titan/coordinate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                goal: enrichedPrompt,
                sessionId: effectiveSessionId,
                autoResolveIncompatibilities: true,
                enablePostRemediation: true,
                forceFallback: false,
              }),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            coord = (await response.json()) as TitanProjectCoordinationResult;
            await refreshMetrics();
          } catch {
            coord = await localCore.coordinateProject(enrichedPrompt, {
              sessionId: effectiveSessionId,
              autoResolveIncompatibilities: true,
              enablePostRemediation: true,
              forceFallback: true,
            });
            setMetricsReport(localCore.getPerformanceMetrics());
          }
        } else {
          coord = await localCore.coordinateProject(enrichedPrompt, {
            sessionId: effectiveSessionId,
            autoResolveIncompatibilities: true,
            enablePostRemediation: true,
            forceFallback: true,
          });
          setMetricsReport(localCore.getPerformanceMetrics());
        }

        const coordExecutions = coord.steps.map((s) => s.execution);
        registerCanvasDraftsFromExecutions(assistantTurnId, coordExecutions);
        setConversation((prev) => [
          ...prev,
          {
            id: assistantTurnId,
            role: 'assistant',
            text: coord.consolidatedDeliverable.combinedSummary,
            modeLabel,
            executions: coordExecutions,
            coordinationResult: coord,
            latencyMs: coord.totalLatencyMs,
          },
        ]);
      } else {
        const intent = classifyTitanPromptIntent(basePrompt);
        const allowedSpecialMatches = isOnePiceUnlocked
          ? intent.matches
          : intent.matches.filter((m) => m.functionId !== 'one_pice');
        const effectiveIntentKind =
          intent.kind === 'special-functions' && allowedSpecialMatches.length > 0
            ? 'special-functions'
            : 'general-chat';

        if (effectiveIntentKind === 'general-chat') {
          if (!localOnly) {
            const generalHistory: Array<{ role: 'user' | 'assistant'; text: string }> = [];
            for (let i = 0; i < conversation.length; i += 1) {
              const turn = conversation[i];
              const isOnePiceAssistant =
                turn.role === 'assistant' &&
                (turn.executions?.some((e) => e.functionId === 'one_pice') ||
                  turn.modeLabel === 'One Pice');
              if (isOnePiceAssistant) {
                if (
                  generalHistory.length > 0 &&
                  generalHistory[generalHistory.length - 1].role === 'user'
                ) {
                  generalHistory.pop();
                }
                continue;
              }
              generalHistory.push({ role: turn.role, text: turn.text });
            }

            const allowTurnSources =
              isDeepResearchActive || shouldRequestSourcesLocally(basePrompt);

            const response = await fetch(`${apiBaseUrl}/api/titan/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                message: enrichedPrompt,
                history: generalHistory.slice(-8),
                userName,
                includeSources: allowTurnSources,
                deepResearch: isDeepResearchActive,
              }),
            });

            const payload = (await response.json().catch(() => ({}))) as {
              error?: string;
              reply?: string;
              sources?: Array<{ title: string; uri: string }>;
              latencyMs?: number;
            };

            if (!response.ok || !payload.reply) {
              throw new Error(
                payload.error ||
                  `No se pudo obtener respuesta de TITÁN (HTTP ${response.status}).`
              );
            }

            setConversation((prev) => [
              ...prev,
              {
                id: assistantTurnId,
                role: 'assistant',
                text: payload.reply!,
                modeLabel: isDeepResearchActive
                  ? 'TITÁN · Deep Research'
                  : isIsolatedLabActive
                    ? 'TITÁN · Lab aislado'
                    : 'TITÁN',
                sources:
                  allowTurnSources && Array.isArray(payload.sources) && payload.sources.length > 0
                    ? payload.sources
                    : undefined,
                latencyMs: typeof payload.latencyMs === 'number' ? payload.latencyMs : undefined,
              },
            ]);
          } else {
            setConversation((prev) => [
              ...prev,
              {
                id: assistantTurnId,
                role: 'assistant',
                text: buildLocalGeneralChatReply(basePrompt),
                modeLabel: isIsolatedLabActive ? 'Modo local · Lab aislado' : 'Modo local',
              },
            ]);
          }
        } else {
          const preferredFunctionForRoute =
            !isOnePiceUnlocked && allowedSpecialMatches.length > 0
              ? allowedSpecialMatches[0].functionId
              : undefined;
          const imageHintsPayload = {
            aspectRatio,
            stylePreset: imageStylePreset,
            previousImageContext: activeImageContext,
            allowRemoteOffload: false,
            ...(forceImageEdit ? { action: 'edit' as const } : {}),
          };
          let routeRes: TitanRouteResult;
          if (!localOnly) {
            try {
              const response = await fetch(`${apiBaseUrl}/api/titan/route`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  prompt: enrichedPrompt,
                  sessionId: effectiveSessionId,
                  preferredFunction: preferredFunctionForRoute,
                  allowMultiFunction: isOnePiceUnlocked,
                  forceFallback: false,
                  imageHints: imageHintsPayload,
                  musicHints: { bpm: musicBpm },
                  canvasHints: { mode: canvasMode },
                  onePiceHints: { botId: onePiceBotId },
                }),
              });
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              routeRes = (await response.json()) as TitanRouteResult;
              await refreshMetrics();
            } catch {
              routeRes = await localCore.routeAndRun({
                prompt: enrichedPrompt,
                sessionId: effectiveSessionId,
                preferredFunction: preferredFunctionForRoute,
                allowMultiFunction: isOnePiceUnlocked,
                forceFallback: true,
                imageHints: imageHintsPayload,
                musicHints: { bpm: musicBpm },
                canvasHints: { mode: canvasMode },
                onePiceHints: { botId: onePiceBotId },
              });
              setMetricsReport(localCore.getPerformanceMetrics());
            }
          } else {
            routeRes = await localCore.routeAndRun({
              prompt: enrichedPrompt,
              sessionId: effectiveSessionId,
              preferredFunction: preferredFunctionForRoute,
              allowMultiFunction: isOnePiceUnlocked,
              forceFallback: true,
              imageHints: imageHintsPayload,
              musicHints: { bpm: musicBpm },
              canvasHints: { mode: canvasMode },
              onePiceHints: { botId: onePiceBotId },
            });
            setMetricsReport(localCore.getPerformanceMetrics());
          }

          const executions = routeRes.steps.map((s) => s.result);
          registerCanvasDraftsFromExecutions(assistantTurnId, executions);

          const friendlyText =
            executions.length === 1 &&
            executions[0].output.kind === 'one_pice' &&
            executions[0].output.dialogueResult
              ? `${executions[0].output.dialogueResult.metadata.botName}: ${executions[0].output.dialogueResult.reply}`
              : executions.length === 1
                ? executions[0].output.summaryText
                : routeRes.steps.map((step) => step.result.output.summaryText).join(' ');

          setConversation((prev) => [
            ...prev,
            {
              id: assistantTurnId,
              role: 'assistant',
              text: friendlyText,
              modeLabel:
                routeRes.mode === 'combined'
                  ? `Combinado (${routeRes.selectedFunctions.length} áreas)`
                  : modeLabel,
              executions,
              routeResult: routeRes,
              latencyMs: routeRes.totalLatencyMs,
            },
          ]);
        }
      }

      window.requestAnimationFrame(() => {
        threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo procesar la petición en este momento.'
      );
    } finally {
      setIsRunning(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendPromptToTitan(prompt);
  }

  async function handleSaveCanvasEdits(
    draftKey: string,
    existingArtifact: TitanCanvasArtifact
  ) {
    const draftBlocks = canvasDraftsByKey[draftKey];
    if (savingCanvasKey || !draftBlocks || draftBlocks.length === 0) return;

    setErrorMessage(null);
    setSavingCanvasKey(draftKey);

    const editInput: TitanFunctionInputMap['canvas'] = {
      action: 'edit',
      mode: existingArtifact.mode,
      title: existingArtifact.title,
      prompt: `Edición directa de ${existingArtifact.title}`,
      existingArtifact,
      blockUpdates: draftBlocks.map((draft, index) => ({
        index,
        heading: draft.heading,
        content: draft.content,
      })),
      forceFallback: localOnly,
      source: 'titan-panel-canvas-edit',
    };

    try {
      if (!localOnly) {
        const response = await fetch(`${apiBaseUrl}/api/titan/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ functionId: 'canvas', input: editInput }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await refreshMetrics();
      } else {
        await localCore.runTitanFunction('canvas', editInput);
        setMetricsReport(localCore.getPerformanceMetrics());
      }
      setSavedCanvasBanners((prev) => ({
        ...prev,
        [draftKey]: 'Cambios aplicados al documento Canvas.',
      }));
    } catch {
      await localCore.runTitanFunction('canvas', { ...editInput, forceFallback: true });
      setMetricsReport(localCore.getPerformanceMetrics());
      setSavedCanvasBanners((prev) => ({
        ...prev,
        [draftKey]: 'Cambios guardados en respaldo local.',
      }));
    } finally {
      setSavingCanvasKey(null);
    }
  }

  async function handleRunLabSuite() {
    if (isRunningLab) return;
    setErrorMessage(null);
    setIsRunningLab(true);

    try {
      if (!localOnly) {
        const response = await fetch(`${apiBaseUrl}/api/titan/lab`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ forceFallback: true, timeoutMs: 2000, recordFindings: true }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const report = (await response.json()) as TitanLabReport;
        setLabReport(report);
        await refreshMetrics();
      } else {
        const report = await runTitanLabSuite({ titanCore: localCore, forceFallback: true });
        setLabReport(report);
        setMetricsReport(localCore.getPerformanceMetrics());
      }
    } catch {
      const report = await runTitanLabSuite({ titanCore: localCore, forceFallback: true });
      setLabReport(report);
      setMetricsReport(localCore.getPerformanceMetrics());
    } finally {
      setIsRunningLab(false);
    }
  }

  async function handleClearLabFindings() {
    if (isClearingLabFindings) return;
    setIsClearingLabFindings(true);
    try {
      if (!localOnly) {
        await fetch(`${apiBaseUrl}/api/titan/lab/findings`, { method: 'DELETE' });
      }
      clearTitanLabRegistry();
      setLastFollowUp(null);
      setLabReport((prev) =>
        prev
          ? {
              ...prev,
              findings: [],
              patterns: [],
              followUps: [],
              controlledRegistry: prev.controlledRegistry
                ? {
                    ...prev.controlledRegistry,
                    totalRunsRecorded: 0,
                    findingsCount: 0,
                    patternsCount: 0,
                    followUpsCount: 0,
                  }
                : undefined,
            }
          : null
      );
    } finally {
      setIsClearingLabFindings(false);
    }
  }

  async function handleVerifyLabFollowUp(target: {
    findingId?: string;
    caseId?: string;
    functionId?: TitanFunctionId;
  }) {
    if (runningFollowUpTarget) return;
    const targetKey = target.findingId ?? target.caseId ?? target.functionId ?? 'follow-up';
    setRunningFollowUpTarget(targetKey);

    try {
      if (!localOnly) {
        const response = await fetch(`${apiBaseUrl}/api/titan/lab/follow-up`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            findingId: target.findingId,
            caseId: target.caseId,
            functionId: target.functionId,
            forceFallback: true,
          }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as TitanLabRegistryFullSnapshot & {
          followUp: TitanLabFollowUpResult;
        };
        setLastFollowUp(data.followUp);
        setLabReport((prev) =>
          prev
            ? {
                ...prev,
                findings: data.findings,
                patterns: data.patterns,
                followUps: data.followUps,
                controlledRegistry: data.registry,
              }
            : null
        );
        return;
      }

      const localOutcome = await runTitanLabFollowUp({
        findingId: target.findingId,
        caseId: target.caseId,
        functionId: target.functionId,
        titanCore: localCore,
        forceFallback: true,
      });
      setLastFollowUp(localOutcome.followUp);
      setLabReport((prev) =>
        prev
          ? {
              ...prev,
              findings: localOutcome.registrySnapshot.findings,
              patterns: localOutcome.registrySnapshot.patterns,
              followUps: localOutcome.registrySnapshot.followUps,
              controlledRegistry: localOutcome.registrySnapshot.registry,
            }
          : null
      );
    } catch {
      const fallbackOutcome = await runTitanLabFollowUp({
        findingId: target.findingId,
        caseId: target.caseId,
        functionId: target.functionId,
        titanCore: localCore,
        forceFallback: true,
      });
      setLastFollowUp(fallbackOutcome.followUp);
      setLabReport((prev) =>
        prev
          ? {
              ...prev,
              findings: fallbackOutcome.registrySnapshot.findings,
              patterns: fallbackOutcome.registrySnapshot.patterns,
              followUps: fallbackOutcome.registrySnapshot.followUps,
              controlledRegistry: fallbackOutcome.registrySnapshot.registry,
            }
          : null
      );
    } finally {
      setRunningFollowUpTarget(null);
    }
  }

  const metricRows = TITAN_FUNCTION_CATALOG.map((meta) => ({
    meta,
    stats: metricsReport.byFunction[meta.id],
  }));

  const currentModeLabel =
    routingMode === 'local'
      ? 'Local'
      : routingMode === 'coordinated'
        ? 'Coordinado'
        : 'Automático';

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#f8faff] via-[#f2f7fe] to-[#d9eaff] text-slate-900 relative overflow-x-hidden">
      {/* Inputs ocultos para accesos rápidos Fotos / Cámara / Archivos */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleQuickFileSelected('Fotos', e)}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => handleQuickFileSelected('Cámara', e)}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.json,.ts,.tsx,.js,.csv,.pdf,image/*"
        className="hidden"
        onChange={(e) => handleQuickFileSelected('Archivos', e)}
      />

      {/* Barra superior minimalista de 3 zonas */}
      <header className="sticky top-0 z-20 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setIsSideMenuOpen(true)}
          aria-label="Abrir menú"
          className="w-10 h-10 rounded-full flex items-center justify-center text-slate-700 hover:bg-white/80 transition-colors cursor-pointer shrink-0"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>

        {/* Selector de modo/modelo al centro */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setIsModeDropdownOpen((prev) => !prev)}
            aria-expanded={isModeDropdownOpen}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/85 hover:bg-white border border-slate-200/80 shadow-xs text-sm font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>TITÁN</span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="text-slate-600 font-normal">{currentModeLabel}</span>
            <ChevronDown className="w-4 h-4 text-slate-500 ml-0.5" aria-hidden="true" />
          </button>

          {isModeDropdownOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setIsModeDropdownOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute left-1/2 -translate-x-1/2 mt-2 w-64 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-1.5 z-30 space-y-1">
                {(
                  [
                    {
                      id: 'auto' as const,
                      title: 'TITÁN · Automático',
                      desc: 'Enruta de forma natural entre funciones',
                    },
                    {
                      id: 'coordinated' as const,
                      title: 'TITÁN · Coordinado',
                      desc: 'Descompone en 5 etapas verificables',
                    },
                    {
                      id: 'local' as const,
                      title: 'TITÁN · Local',
                      desc: 'Ejecución determinista sin red externa',
                    },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setRoutingMode(option.id);
                      setIsModeDropdownOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      routingMode === option.id
                        ? 'bg-blue-50/90 text-slate-900'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">{option.title}</div>
                      <div className="text-[11px] text-slate-500">{option.desc}</div>
                    </div>
                    {routingMode === option.id && (
                      <Check className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleNewConversation}
          aria-label="Nueva conversación"
          title="Nueva conversación"
          className="w-10 h-10 rounded-full flex items-center justify-center text-slate-700 hover:bg-white/80 transition-colors cursor-pointer shrink-0"
        >
          <SquarePen className="w-5 h-5" aria-hidden="true" />
        </button>
      </header>

      {/* Área principal centrada */}
      <main className="flex-1 flex flex-col w-full max-w-3xl mx-auto px-4 sm:px-6 pb-2">
        {conversation.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center pb-14">
            {/* Ícono superior estilizado */}
            <div className="mb-4" aria-hidden="true">
              <svg
                width="38"
                height="38"
                viewBox="0 0 38 38"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <linearGradient id="titanSparkGrad" x1="4" y1="4" x2="34" y2="34" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#3b82f6" />
                    <stop offset="55%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#38bdf8" />
                  </linearGradient>
                </defs>
                <path
                  d="M19 2C19.8 11.4 26.6 18.2 36 19C26.6 19.8 19.8 26.6 19 36C18.2 26.6 11.4 19.8 2 19C11.4 18.2 18.2 11.4 19 2Z"
                  fill="url(#titanSparkGrad)"
                />
              </svg>
            </div>

            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-800">
              El escenario es tuyo, {userName.trim() || 'Ruben'}
            </h1>

            {/* Estado limpio y visible cuando el usuario elige una función o modo en preparación desde + */}
            {selectedItem && (
              <div className="mt-6 max-w-md w-full bg-white/85 backdrop-blur-sm border border-slate-200/90 rounded-2xl p-4 text-left shadow-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-900">
                    <span className="text-blue-600">{renderCategoryItemIcon(selectedItem.id)}</span>
                    <span className="text-sm font-semibold">{selectedItem.label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAutoMode}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Restablecer
                  </button>
                </div>

                {isStubSelected ? (
                  <>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      <span className="font-medium text-amber-700">En preparación:</span>{' '}
                      {selectedItem.plannedScope || selectedItem.summary}
                    </p>
                    {selectedItem.fallbackSuggestionId && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = findCategorizedItem(selectedItem.fallbackSuggestionId!);
                          if (target) handleSelectCategoryItem(target);
                        }}
                        className="mt-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        Usar {findCategorizedItem(selectedItem.fallbackSuggestionId)?.label ?? 'alternativa activa'}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-xs text-slate-600">{selectedItem.summary}</p>
                    {selectedItem.starterPrompts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selectedItem.starterPrompts.slice(0, 2).map((sample) => (
                          <button
                            key={sample}
                            type="button"
                            onClick={() => void sendPromptToTitan(sample)}
                            className="text-left text-[11px] px-2.5 py-1 bg-slate-100 hover:bg-slate-200/80 text-slate-700 rounded-lg transition-colors cursor-pointer"
                          >
                            {sample}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 py-4 space-y-5 overflow-y-auto">
            {conversation.map((turn) => {
              if (turn.role === 'user') {
                return (
                  <div key={turn.id} className="flex flex-col items-end gap-1">
                    {turn.attachmentLabel && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 bg-white/80 border border-slate-200 px-2.5 py-0.5 rounded-full">
                        <Paperclip className="w-3 h-3" aria-hidden="true" />
                        <span>{turn.attachmentLabel}</span>
                      </span>
                    )}
                    <div className="max-w-[85%] px-4 py-2.5 rounded-2xl bg-white/95 border border-slate-200/90 shadow-xs text-slate-900 text-sm leading-relaxed">
                      {turn.text}
                    </div>
                  </div>
                );
              }

              const executions = turn.executions ?? [];
              const isDetailsOpen = Boolean(expandedTurnDetails[turn.id]);

              return (
                <div key={turn.id} className="flex flex-col items-start">
                  <div className="w-full rounded-2xl bg-white/95 border border-slate-200/90 shadow-xs p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        TITÁN{turn.modeLabel && turn.modeLabel !== 'TITÁN' ? ` · ${turn.modeLabel}` : ''}
                      </span>
                      {typeof turn.latencyMs === 'number' && (
                        <span className="font-mono tabular-nums">{turn.latencyMs} ms</span>
                      )}
                    </div>

                    <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                      {turn.text}
                    </p>

                    {turn.sources && turn.sources.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {turn.sources.map((src) => (
                          <a
                            key={src.uri}
                            href={src.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50/90 hover:bg-blue-100 rounded-lg border border-blue-100 transition-colors max-w-full truncate"
                          >
                            {src.title}
                          </a>
                        ))}
                      </div>
                    )}

                    {executions.map((exec, execIndex) => {
                      const out = exec.output;
                      const audioKey = `${turn.id}-audio-${execIndex}`;
                      const canvasKey = `${turn.id}-exec-${execIndex}`;

                      if (out.kind === 'crear_imagenes' && out.generatedImage) {
                        const artDir = out.spec.artDirection;
                        return (
                          <div
                            key={`${turn.id}-img-${execIndex}`}
                            className="space-y-2.5 pt-3 border-t border-slate-200/80"
                          >
                            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900 flex items-center justify-center max-h-[360px]">
                              <img
                                src={out.generatedImage.dataUrl}
                                alt={out.spec.visualPrompt}
                                referrerPolicy="no-referrer"
                                className="max-h-[360px] w-auto max-w-full object-contain"
                              />
                            </div>
                            {artDir && (
                              <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="font-semibold text-slate-800">
                                    Dirección de arte:
                                  </span>
                                  <span>{artDir.styleLabel}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{artDir.framing}</span>
                                </div>
                                <div>{artDir.lighting}</div>
                                {artDir.continuityNote && (
                                  <div className="text-blue-700">{artDir.continuityNote}</div>
                                )}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono tabular-nums">
                                  {out.generatedImage.width}x{out.generatedImage.height} px
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{out.spec.aspectRatio}</span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className="inline-flex items-center gap-1"
                                  aria-label="Paleta cromática"
                                >
                                  {out.generatedImage.paletteHex.map((hex) => (
                                    <span
                                      key={hex}
                                      title={hex}
                                      className="inline-block w-3 h-3 rounded-sm border border-slate-300"
                                      style={{ backgroundColor: hex }}
                                    />
                                  ))}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditImage(out)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Editar imagen</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void downloadGeneratedImageClean(
                                      out.generatedImage,
                                      out.generatedImage.seed
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Descargar PNG</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (out.kind === 'crear_musica' && out.generatedAudio) {
                        return (
                          <div
                            key={`${turn.id}-mus-${execIndex}`}
                            className="space-y-2.5 pt-3 border-t border-slate-200/80"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => playGeneratedAudio(audioKey, out.generatedAudio)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {playingAudioKey === audioKey ? 'Reiniciar pista' : 'Reproducir'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={stopAudio}
                                  disabled={playingAudioKey !== audioKey}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Detener</span>
                                </button>
                              </div>
                              <div className="flex items-center gap-2.5 text-xs text-slate-600">
                                <span className="font-mono tabular-nums">
                                  {playingAudioKey === audioKey
                                    ? `${formatSeconds(audioCurrentSec)} / ${formatSeconds(audioTotalSec)}`
                                    : `0:00 / ${formatSeconds(out.generatedAudio.durationSec)}`}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {out.spec.bpm} BPM · {out.spec.musicalKey}
                                </span>
                                <a
                                  href={out.generatedAudio.dataUrl}
                                  download={`titan-pista-${out.generatedAudio.seed}.${getAudioExtension(out.generatedAudio.mimeType)}`}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Descargar</span>
                                </a>
                              </div>
                            </div>

                            <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-blue-600 origin-left transition-transform duration-150"
                                style={{
                                  transform: `scaleX(${
                                    playingAudioKey === audioKey && audioTotalSec > 0
                                      ? Math.min(1, audioCurrentSec / audioTotalSec)
                                      : 0
                                  })`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      }

                      if (out.kind === 'canvas' && out.artifact) {
                        const draftBlocks =
                          canvasDraftsByKey[canvasKey] ??
                          out.artifact.blocks.map((b) => ({
                            heading: b.heading,
                            content: b.content,
                          }));
                        const savedBanner = savedCanvasBanners[canvasKey];

                        return (
                          <div
                            key={canvasKey}
                            className="space-y-3 pt-3 border-t border-slate-200/80"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-slate-700">
                                Documento Canvas ({out.artifact.mode}) · {out.artifact.title}
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={savingCanvasKey === canvasKey || draftBlocks.length === 0}
                                  onClick={() => void handleSaveCanvasEdits(canvasKey, out.artifact)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {savingCanvasKey === canvasKey
                                      ? 'Guardando...'
                                      : 'Guardar cambios'}
                                  </span>
                                </button>
                                <a
                                  href={`data:text/markdown;charset=utf-8,${encodeURIComponent(
                                    [
                                      `# ${out.artifact.title}`,
                                      '',
                                      ...draftBlocks.flatMap((b) => [
                                        `## ${b.heading}`,
                                        '',
                                        b.content,
                                        '',
                                      ]),
                                    ].join('\n')
                                  )}`}
                                  download={`titan-canvas-${out.artifact.mode}.md`}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Descargar .md</span>
                                </a>
                              </div>
                            </div>

                            {savedBanner && (
                              <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{savedBanner}</span>
                              </div>
                            )}

                            <div className="space-y-2">
                              {out.artifact.blocks.map((block, bIdx) => {
                                const draft = draftBlocks[bIdx] ?? {
                                  heading: block.heading,
                                  content: block.content,
                                };
                                return (
                                  <div
                                    key={`${canvasKey}-b-${bIdx}`}
                                    className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5"
                                  >
                                    <input
                                      type="text"
                                      aria-label={`Título del bloque ${bIdx + 1}`}
                                      value={draft.heading}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setCanvasDraftsByKey((prev) => ({
                                          ...prev,
                                          [canvasKey]: draftBlocks.map((item, idx) =>
                                            idx === bIdx ? { ...item, heading: val } : item
                                          ),
                                        }));
                                      }}
                                      className="w-full px-2.5 py-1 text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                    <textarea
                                      rows={out.artifact.mode === 'code' ? 5 : 3}
                                      aria-label={`Contenido del bloque ${bIdx + 1}`}
                                      value={draft.content}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setCanvasDraftsByKey((prev) => ({
                                          ...prev,
                                          [canvasKey]: draftBlocks.map((item, idx) =>
                                            idx === bIdx ? { ...item, content: val } : item
                                          ),
                                        }));
                                      }}
                                      className={`w-full px-2.5 py-1 text-xs text-slate-700 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 resize-y ${
                                        block.kind === 'code'
                                          ? 'font-mono'
                                          : 'font-sans leading-relaxed'
                                      }`}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      return null;
                    })}

                    {(turn.coordinationResult || turn.routeResult?.cycleStages) && (
                      <div className="pt-2 border-t border-slate-200/70">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTurnDetails((prev) => ({
                              ...prev,
                              [turn.id]: !prev[turn.id],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {isDetailsOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Ver etapas y verificación de la entrega</span>
                        </button>

                        {isDetailsOpen && turn.coordinationResult && (
                          <div className="mt-3">
                            <TitanVerifiableCycleCard
                              title="Coordinación de especialistas"
                              cycleStages={turn.coordinationResult.cycleStages}
                              verificationReport={turn.coordinationResult.verificationReport}
                            />
                          </div>
                        )}

                        {isDetailsOpen &&
                          !turn.coordinationResult &&
                          turn.routeResult?.cycleStages &&
                          turn.routeResult.verificationReport && (
                            <div className="mt-3">
                              <TitanVerifiableCycleCard
                                title="Ciclo de respuesta TITÁN"
                                cycleStages={turn.routeResult.cycleStages}
                                verificationReport={turn.routeResult.verificationReport}
                              />
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isRunning && (
              <div
                className="flex items-start"
                role="status"
                aria-live="polite"
                data-testid="titan-working-progress"
              >
                <div className="w-full max-w-md px-4 py-3.5 rounded-2xl bg-white/95 border border-slate-200/90 shadow-xs space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setIsWorkingExpanded((prev) => !prev)}
                    aria-expanded={isWorkingExpanded}
                    className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Loader2
                        className="w-4 h-4 text-blue-600 animate-spin shrink-0"
                        aria-hidden="true"
                      />
                      <span>Trabajando...</span>
                    </span>
                    {isWorkingExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                  {isWorkingExpanded && (
                    <ul className="space-y-1.5 pl-0.5">
                      {WORKING_STEPS_ES[workingMode].map((stepLabel, idx) => {
                        const isDone = idx < workingStepIdx;
                        const isActive = idx === workingStepIdx;
                        return (
                          <li
                            key={stepLabel}
                            className={`flex items-center gap-2 text-xs transition-colors ${
                              isDone
                                ? 'text-emerald-700'
                                : isActive
                                  ? 'text-slate-900 font-medium'
                                  : 'text-slate-400'
                            }`}
                          >
                            {isDone ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                            ) : isActive ? (
                              <span
                                className="w-2 h-2 mx-0.5 rounded-full bg-blue-600 animate-pulse shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <span
                                className="w-1.5 h-1.5 mx-1 rounded-full bg-slate-300 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span>{stepLabel}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}

            <div ref={threadEndRef} />
          </div>
        )}

        {errorMessage && (
          <div className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMessage}
          </div>
        )}
      </main>

      {/* Barra inferior flotante en píldora/cápsula */}
      <footer className="sticky bottom-0 z-20 pb-5 pt-1 px-4 sm:px-6 w-full max-w-3xl mx-auto">
        {(selectedItem ||
          routingMode === 'coordinated' ||
          isIsolatedLabActive ||
          isDeepResearchActive ||
          editingImageContext ||
          attachedFile) && (
          <div className="mb-2 flex flex-wrap items-center gap-2 px-2">
            {(selectedItem || routingMode === 'coordinated') && (
              <div className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200 text-xs text-slate-700 shadow-xs">
                <span className="font-medium">
                  {selectedItem ? selectedItem.label : 'Coordinado 5 etapas'}
                </span>
                {activeLinkedFunction === 'crear_imagenes' && (
                  <>
                    <select
                      aria-label="Formato de imagen"
                      value={aspectRatio}
                      onChange={(e) =>
                        setAspectRatio(e.target.value as TitanImageAspectRatio)
                      }
                      className="ml-1 bg-transparent text-slate-600 focus:outline-none cursor-pointer"
                    >
                      <option value="1:1">1:1</option>
                      <option value="16:9">16:9</option>
                      <option value="9:16">9:16</option>
                      <option value="4:3">4:3</option>
                      <option value="3:4">3:4</option>
                    </select>
                    <select
                      aria-label="Estilo rápido"
                      value={imageStylePreset}
                      onChange={(e) => setImageStylePreset(e.target.value)}
                      className="ml-1 bg-transparent text-slate-600 focus:outline-none cursor-pointer"
                    >
                      {TITAN_IMAGE_STYLE_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.shortLabel}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {activeLinkedFunction === 'crear_musica' && (
                  <label className="ml-1 inline-flex items-center gap-1 text-slate-600">
                    <input
                      aria-label="Ritmo BPM"
                      type="number"
                      min={60}
                      max={190}
                      value={musicBpm}
                      onChange={(e) => setMusicBpm(Number(e.target.value) || 112)}
                      className="w-12 bg-transparent font-mono text-right focus:outline-none"
                    />
                    <span>BPM</span>
                  </label>
                )}
                {activeLinkedFunction === 'canvas' && (
                  <select
                    aria-label="Formato Canvas"
                    value={canvasMode}
                    onChange={(e) =>
                      setCanvasMode(e.target.value as 'slides' | 'document' | 'code')
                    }
                    className="ml-1 bg-transparent text-slate-600 focus:outline-none cursor-pointer"
                  >
                    <option value="slides">Diapositivas</option>
                    <option value="document">Documento</option>
                    <option value="code">Código</option>
                  </select>
                )}
                {activeLinkedFunction === 'one_pice' && (
                  <select
                    aria-label="Personaje One Pice"
                    value={onePiceBotId}
                    onChange={(e) => setOnePiceBotId(e.target.value)}
                    className="ml-1 bg-transparent text-slate-600 focus:outline-none cursor-pointer"
                  >
                    <option value="robina">Robina</option>
                    <option value="vega">Vega</option>
                    <option value="nerea">Nerea</option>
                    <option value="morgana">Morgana</option>
                    <option value="jinbo">Jinbo</option>
                  </select>
                )}
                <button
                  type="button"
                  data-testid="clear-active-function-btn"
                  onClick={handleSelectAutoMode}
                  aria-label="Quitar modo activo"
                  title="Volver al chat normal de TITÁN"
                  className="ml-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {editingImageContext && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50/90 border border-blue-200 text-xs text-blue-800 shadow-xs">
                <Pencil className="w-3 h-3 text-blue-600" aria-hidden="true" />
                <span className="font-medium">Editando imagen anterior</span>
                <button
                  type="button"
                  onClick={() => setEditingImageContext(null)}
                  aria-label="Cancelar edición de imagen anterior"
                  className="ml-0.5 text-blue-500 hover:text-blue-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {isDeepResearchActive && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200 text-xs text-slate-700 shadow-xs">
                <Microscope className="w-3 h-3 text-blue-600" aria-hidden="true" />
                <span className="font-medium">Deep Research (con fuentes)</span>
                <button
                  type="button"
                  onClick={() =>
                    setLabToggles((prev) => ({ ...prev, 'deep-research': false }))
                  }
                  aria-label="Desactivar Deep Research"
                  className="ml-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {isIsolatedLabActive && selectedItem?.id !== 'laboratorio-aislado' && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200 text-xs text-slate-700 shadow-xs">
                <FlaskConical className="w-3 h-3 text-blue-600" aria-hidden="true" />
                <span className="font-medium">Laboratorio aislado</span>
                <button
                  type="button"
                  onClick={() =>
                    setLabToggles((prev) => ({ ...prev, 'laboratorio-aislado': false }))
                  }
                  aria-label="Desactivar laboratorio aislado"
                  title="Desactivar laboratorio aislado"
                  className="ml-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {attachedFile && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200 text-xs text-slate-700 shadow-xs">
                <Paperclip className="w-3 h-3 text-slate-500" aria-hidden="true" />
                <span className="truncate max-w-[180px]">
                  {attachedFile.source}: {attachedFile.name}
                </span>
                <span className="text-slate-400">{attachedFile.sizeLabel}</span>
                <button
                  type="button"
                  onClick={() => setAttachedFile(null)}
                  aria-label="Quitar archivo adjunto"
                  className="ml-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        <form
          onSubmit={handleFormSubmit}
          className="bg-white rounded-full shadow-[0_8px_30px_rgba(15,23,42,0.08)] border border-slate-200/90 px-2.5 py-2 flex items-center gap-1.5"
        >
          <button
            type="button"
            onClick={() => (isPlusSheetOpen ? closePlusSheet() : openPlusSheet())}
            aria-label="Abrir funciones de TITÁN"
            aria-expanded={isPlusSheetOpen}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-5 h-5" aria-hidden="true" />
          </button>

          <input
            ref={promptInputRef}
            id="titan-fn-prompt"
            type="text"
            value={prompt}
            disabled={isStubSelected}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              editingImageContext
                ? '¿Qué quieres cambiar o agregar en esta imagen?'
                : isStubSelected && selectedItem
                  ? `${selectedItem.label} en preparación...`
                  : selectedItem
                    ? `Escribe para ${selectedItem.label}...`
                    : 'Pregúntale a TITÁN...'
            }
            className="flex-1 min-w-0 bg-transparent px-1.5 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:text-slate-400"
          />

          <button
            type="button"
            disabled
            aria-disabled="true"
            aria-label="Micrófono desactivado"
            title="Micrófono desactivado"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 bg-slate-100/70 opacity-50 cursor-not-allowed shrink-0"
          >
            <Mic className="w-5 h-5" aria-hidden="true" />
          </button>

          {prompt.trim().length > 0 && !isStubSelected ? (
            <button
              type="submit"
              disabled={isRunning}
              aria-label="Enviar mensaje"
              className="w-10 h-10 rounded-full flex items-center justify-center bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              <ArrowUp className="w-5 h-5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled
              aria-disabled="true"
              aria-label="Modo Live desactivado"
              title="Modo Live desactivado"
              className="w-10 h-10 rounded-full flex items-center justify-center bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed shrink-0"
            >
              <AudioLines className="w-5 h-5" aria-hidden="true" />
            </button>
          )}
        </form>
      </footer>

      {/* Hoja inferior redondeada al pulsar + */}
      {isPlusSheetOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-label="Menú de funciones categorizadas de TITÁN"
        >
          <div
            className={`fixed inset-0 bg-slate-900/25 backdrop-blur-[1px] transition-opacity duration-200 ${
              isPlusSheetClosing ? 'opacity-0' : 'opacity-100'
            }`}
            onClick={closePlusSheet}
            aria-hidden="true"
          />

          <div
            ref={sheetScrollRef}
            onTouchStart={(e) => {
              const scrollEl = sheetScrollRef.current;
              if (!scrollEl || scrollEl.scrollTop > 0) return;
              const touch = e.touches[0];
              if (touch) beginSheetDrag(touch.clientY);
            }}
            onTouchMove={(e) => {
              if (!dragStateRef.current.active) return;
              const touch = e.touches[0];
              if (!touch) return;
              const delta = touch.clientY - dragStateRef.current.startY;
              if (delta > 0) {
                moveSheetDrag(touch.clientY);
              } else {
                dragStateRef.current.active = false;
                setIsDraggingSheet(false);
                setSheetDragY(0);
              }
            }}
            onTouchEnd={(e) => {
              const touch = e.changedTouches[0];
              endSheetDrag(touch?.clientY);
            }}
            onTouchCancel={() => endSheetDrag()}
            style={{
              transform: isPlusSheetClosing
                ? 'translateY(100%)'
                : `translateY(${sheetDragY}px)`,
            }}
            className={`relative z-10 w-full max-w-xl bg-white rounded-t-3xl shadow-2xl border border-slate-200/90 px-5 pt-2 pb-7 max-h-[84vh] overflow-y-auto overscroll-contain ${
              isDraggingSheet ? '' : 'transition-transform duration-200 ease-out'
            }`}
          >
            {/* Cabecera fija deslizable con tirador y botón explícito de cierre */}
            <div
              onPointerDown={(e) => {
                if (e.pointerType === 'touch') return;
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Ignorar si no soporta pointer capture
                }
                beginSheetDrag(e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                moveSheetDrag(e.clientY);
              }}
              onPointerUp={(e) => {
                if (e.pointerType === 'touch') return;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignorar si no estaba capturado
                }
                endSheetDrag(e.clientY);
              }}
              onPointerCancel={(e) => {
                if (e.pointerType === 'touch') return;
                endSheetDrag();
              }}
              className="sticky -top-2 z-20 -mx-5 px-5 pt-2.5 pb-3 mb-3 bg-white/95 backdrop-blur-sm border-b border-slate-100/80 touch-none select-none cursor-grab active:cursor-grabbing"
            >
              <div className="w-10 h-1.5 rounded-full bg-slate-300 mx-auto mb-2.5" aria-hidden="true" />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wide uppercase text-slate-400">
                  Funciones de TITÁN
                </span>
                <button
                  type="button"
                  onClick={closePlusSheet}
                  onPointerDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  aria-label="Cerrar menú de funciones"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Fila superior: 3 tarjetas redondeadas lado a lado */}
            <div className="grid grid-cols-3 gap-3 mb-6">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="rounded-2xl bg-slate-100/90 hover:bg-slate-200/80 py-3.5 px-3 flex flex-col items-center justify-center gap-1.5 text-slate-800 transition-colors cursor-pointer"
              >
                <ImageIcon className="w-5 h-5 text-slate-700" aria-hidden="true" />
                <span className="text-xs font-medium">Fotos</span>
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="rounded-2xl bg-slate-100/90 hover:bg-slate-200/80 py-3.5 px-3 flex flex-col items-center justify-center gap-1.5 text-slate-800 transition-colors cursor-pointer"
              >
                <Camera className="w-5 h-5 text-slate-700" aria-hidden="true" />
                <span className="text-xs font-medium">Cámara</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-2xl bg-slate-100/90 hover:bg-slate-200/80 py-3.5 px-3 flex flex-col items-center justify-center gap-1.5 text-slate-800 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-5 h-5 text-slate-700" aria-hidden="true" />
                <span className="text-xs font-medium">Archivos</span>
              </button>
            </div>

            {/* Lista de funciones categorizadas */}
            <div className="space-y-4">
              {TITAN_FUNCTION_CATEGORIES.map((category) => (
                <div key={category.id} className="space-y-1">
                  <div className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {category.title}
                  </div>
                  <div className="space-y-0.5">
                    {category.items.map((item) => {
                      const isSelected =
                        selection.kind === 'category-item' && selection.item.id === item.id;
                      const isSwitchOn = Boolean(labToggles[item.id]);

                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-3 px-2.5 py-2.5 rounded-2xl transition-colors ${
                            isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectCategoryItem(item)}
                            className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer"
                          >
                            <span
                              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                isSelected
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {renderCategoryItemIcon(item.id)}
                            </span>

                            <div className="min-w-0 flex-1 pr-1">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                <span className="text-sm font-medium text-slate-900 leading-snug break-words">
                                  {item.label}
                                </span>
                                {item.status === 'stub' && (
                                  <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                                    · En preparación
                                  </span>
                                )}
                                {item.id === 'one_pice' && !isOnePiceUnlocked && (
                                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 whitespace-nowrap shrink-0">
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Clave requerida</span>
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 leading-snug mt-0.5 break-words">
                                {item.subtitle}
                              </p>
                            </div>
                          </button>

                          {item.hasLabToggle ? (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isSwitchOn}
                              aria-label={`Activar o desactivar ${item.label}`}
                              onClick={(e) => handleToggleLabSwitch(item, e)}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ml-1 ${
                                isSwitchOn ? 'bg-blue-600' : 'bg-slate-200'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                                  isSwitchOn ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          ) : (
                            isSelected && (
                              <Check
                                className="w-4 h-4 text-blue-600 shrink-0 mr-1"
                                aria-hidden="true"
                              />
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Menú lateral izquierdo (Menú ≡) */}
      {isSideMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menú principal de TITÁN"
        >
          <div
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-[1px]"
            onClick={() => setIsSideMenuOpen(false)}
            aria-hidden="true"
          />

          <aside className="relative z-10 w-80 max-w-[85vw] bg-white h-full border-r border-slate-200 shadow-2xl p-5 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold text-slate-900">TITÁN</span>
                <button
                  type="button"
                  onClick={() => setIsSideMenuOpen(false)}
                  aria-label="Cerrar menú"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={handleNewConversation}
                  className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 text-sm font-medium text-slate-800 flex items-center gap-2.5 cursor-pointer"
                >
                  <SquarePen className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span className="leading-snug">Nueva conversación</span>
                </button>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-1.5">
                <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Herramientas y puente
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowTechDrawer(true);
                    setIsSideMenuOpen(false);
                  }}
                  className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 text-sm font-medium text-slate-800 flex items-center gap-2.5 cursor-pointer"
                >
                  <SlidersHorizontal className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span className="leading-snug">Panel técnico y laboratorio</span>
                </button>

                {onSwitchToOnePice && (
                  <button
                    type="button"
                    onClick={() => requestOnePiceAccess('view')}
                    className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 text-sm font-medium text-slate-800 flex items-center gap-2.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <span className="leading-snug flex-1">
                      {isOnePiceUnlocked ? 'Cambiar a One Pice' : 'Entrar a One Pice'}
                    </span>
                    {!isOnePiceUnlocked && (
                      <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-2">
                <label
                  htmlFor="titan-greeting-name"
                  className="block text-xs font-medium text-slate-600"
                >
                  Nombre en saludo de inicio
                </label>
                <input
                  id="titan-greeting-name"
                  type="text"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Ruben"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500">
              Modo actual: <span className="font-medium text-slate-700">{currentModeLabel}</span>
            </div>
          </aside>
        </div>
      )}

      {/* Modal limpio de Panel técnico y laboratorio */}
      {showTechDrawer && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Panel técnico y laboratorio de TITÁN"
        >
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={closeTechDrawerAndClearSelection}
            aria-hidden="true"
          />

          <section className="relative z-10 w-full max-w-4xl max-h-[86vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Panel técnico y laboratorio
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Estado general de TITÁN, pruebas en entorno aislado y memoria de preferencias.
                </p>
              </div>
              <button
                type="button"
                onClick={closeTechDrawerAndClearSelection}
                aria-label="Cerrar panel técnico"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'metricas', label: 'Estado del sistema' },
                    { id: 'laboratorio', label: 'Laboratorio aislado' },
                    { id: 'decisiones', label: 'Memoria' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTechTab(tab.id)}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      activeTechTab === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setRoutingMode((prev) => (prev === 'local' ? 'auto' : 'local'))
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    localOnly
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {localOnly ? 'Modo local activo' : 'Modo automático'}
                </button>

                <button
                  type="button"
                  onClick={() => void refreshMetrics()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Actualizar</span>
                </button>
              </div>
            </div>

            {activeTechTab === 'metricas' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Activity className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                      <span>
                        {localOnly
                          ? 'TITÁN operando en modo local seguro'
                          : 'TITÁN operativo y listo'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {metricsReport.totalRuns === 0
                        ? 'Aún no se han usado herramientas especiales en esta sesión.'
                        : `${metricsReport.totalRuns} ${metricsReport.totalRuns === 1 ? 'acción ejecutada' : 'acciones ejecutadas'} en herramientas especiales.`}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-white text-emerald-800 border border-emerald-200">
                    {localOnly ? 'Solo local' : 'Automático'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {metricRows.map(({ meta, stats }) => {
                    const isLockedModule = meta.id === 'one_pice' && !isOnePiceUnlocked;
                    return (
                      <div
                        key={meta.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {meta.displayName}
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              isLockedModule ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {isLockedModule ? 'Con clave' : 'Lista'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {isLockedModule
                            ? 'Requiere clave de acceso para entrar.'
                            : stats.runsCount === 0
                              ? 'Disponible cuando la solicites.'
                              : `Usada ${stats.runsCount} ${stats.runsCount === 1 ? 'vez' : 'veces'} en esta sesión.`}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <TitanTransversalObservabilitySection
                  metrics={metricsReport}
                  onePiceUnlocked={isOnePiceUnlocked}
                />
              </div>
            )}

            {activeTechTab === 'laboratorio' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Laboratorio aislado de TITÁN
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Ejecuta pruebas rápidas de funcionamiento sin tocar ni mezclar tu chat actual.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunLabSuite()}
                    disabled={isRunningLab}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Beaker className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isRunningLab ? 'Comprobando...' : 'Ejecutar comprobación'}</span>
                  </button>
                </div>

                {labReport ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-slate-900">
                        Resultado de la última comprobación
                      </span>
                      <span className="text-slate-700">
                        {labReport.passedCases} de {labReport.totalCases} pruebas correctas ·
                        Memoria principal intacta
                      </span>
                    </div>

                    {labReport.results.length > 0 && (
                      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-3.5 text-xs">
                        {labReport.results.map((item) => (
                          <li key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                            <span className="text-slate-800 truncate">{item.label}</span>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
                                item.passed
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {item.passed ? 'Correcto' : 'Con observaciones'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <TitanLabControlledRegistryView
                      labReport={labReport}
                      onClearFindings={() => void handleClearLabFindings()}
                      isClearing={isClearingLabFindings}
                      onVerifyFollowUp={(target) => void handleVerifyLabFollowUp(target)}
                      runningFollowUpTarget={runningFollowUpTarget}
                      lastFollowUp={lastFollowUp}
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-600">
                    Pulsa <strong>Ejecutar comprobación</strong> para verificar imágenes, audio,
                    documentos y coherencia en un entorno separado.
                  </div>
                )}
              </div>
            )}

            {activeTechTab === 'decisiones' && (
              <TitanDecisionMemorySection
                apiBaseUrl={apiBaseUrl}
                localOnly={localOnly}
                sessionId={decisionSessionId}
                onSessionIdChange={setDecisionSessionId}
                localCore={localCore}
                onAfterMutation={() => void refreshMetrics()}
              />
            )}
          </section>
        </div>
      )}

      {/* Modal limpio de acceso exclusivo a One Pice (clave 7821) */}
      {onePiceGateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Acceso exclusivo a One Pice"
        >
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[2px]"
            onClick={() => {
              setOnePiceGateModalOpen(false);
              setOnePiceGateError(null);
            }}
            aria-hidden="true"
          />

          <form
            onSubmit={handleSubmitOnePiceKey}
            className="relative z-10 w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Acceso exclusivo · One Pice
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ingresa la clave de desarrollador para entrar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOnePiceGateModalOpen(false);
                  setOnePiceGateError(null);
                }}
                aria-label="Cerrar modal de acceso"
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="one-pice-access-key"
                className="block text-xs font-medium text-slate-700"
              >
                Clave de acceso
              </label>
              <input
                ref={onePiceKeyInputRef}
                id="one-pice-access-key"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={onePiceGateKeyInput}
                onChange={(e) => {
                  setOnePiceGateKeyInput(e.target.value);
                  if (onePiceGateError) setOnePiceGateError(null);
                }}
                placeholder="Ingresa la clave"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
              />
              {onePiceGateError && (
                <p className="text-xs text-red-600 font-medium" role="alert">
                  {onePiceGateError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOnePiceGateModalOpen(false);
                  setOnePiceGateError(null);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                Desbloquear
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
