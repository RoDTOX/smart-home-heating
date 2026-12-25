import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Trash2,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import {
  ASSISTANT_TOOL_DECLARATIONS,
  buildSystemSnapshot,
  executeAssistantTool,
  type AssistantToolContext,
} from '../engine/assistantTools';
import { apiPost, authHeaders } from '../engine/esp32Api';

interface AssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  toolContext: AssistantToolContext;
  onVoiceActiveChange?: (active: boolean) => void;
}

type DrawerTab = 'chat' | 'voice';

interface ToolExecutionRecord {
  id: string;
  name: string;
  summary: string;
  ok: boolean;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools?: ToolExecutionRecord[];
  trace?: string[];
  meta?: string;
  time: string;
}

interface VoiceFeedItem {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  ok?: boolean;
  time: string;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<Record<string, unknown>>;
}

const GEMINI_KEY_STORAGE = 'shh-gemini-api-key';
const GEMINI_MODEL_STORAGE = 'shh-gemini-model';
const CHAT_HISTORY_STORAGE = 'shh-assistant-chat-v1';
const MAX_STORED_CHAT_MESSAGES = 40;
const DEFAULT_GEMINI_MODEL = 'auto';

const GEMINI_MODEL_OPTIONS = [
  { id: 'auto', label: 'Auto (Recomandat)' },
  { id: 'gemini-3.5-flash-lite', label: 'Rapid' },
  { id: 'gemini-3.8-flash', label: 'Echilibrat' },
  { id: 'gemini-3.1-flash-lite', label: 'Rapid (alternativ)' },
  { id: 'gemini-4-argon', label: 'Avansat' },
  { id: 'gemini-4-hydrogen', label: 'Experimental' },
];

const TOOL_ACTION_LABELS: Record<string, string> = {
  clear_zone_boost: 'Revenire la program',
  get_system_status: 'Verificare stare',
  get_tpi_diagnostics: 'Analiză încălzire',
  navigate_view: 'Deschidere ecran',
  resume_window_pause: 'Reluare încălzire',
  run_console_command: 'Comandă sistem',
  set_away_mode: 'Mod Plecat',
  set_schedule_flag: 'Actualizare program',
  set_zone_target: 'Ajustare temperatură',
  simulate_fault: 'Simulare test',
  update_system_param: 'Actualizare setare',
};

function getModelProfileLabel(modelId: string): string {
  return GEMINI_MODEL_OPTIONS.find((m) => m.id === modelId)?.label ?? 'Asistent';
}

const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'];

function isComplexPrompt(prompt: string): boolean {
  const clean = prompt.trim();
  if (clean.length >= 160) return true;
  return /\b(analiz\w*|compar\w*|diagnostic\w*|diagnoz\w*|explic\w*|de ce|optimiz\w*|calibr\w*|algoritm\w*|tpi|overshoot|histerezis|consum|factur\w*|istoric\w*|recomand\w*|anomali\w*)\b/i.test(
    clean,
  );
}

function loadBrowserApiKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE)?.trim() ?? '';
  } catch {
    return '';
  }
}

function loadBrowserModel(): string {
  try {
    return localStorage.getItem(GEMINI_MODEL_STORAGE)?.trim() || DEFAULT_GEMINI_MODEL;
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

function loadStoredChatMessages(): ChatMessageItem[] {
  try {
    const raw = localStorage.getItem(CHAT_HISTORY_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is ChatMessageItem =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          typeof m.time === 'string',
      )
      .slice(-MAX_STORED_CHAT_MESSAGES);
  } catch {
    return [];
  }
}

function saveStoredChatMessages(items: ChatMessageItem[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(CHAT_HISTORY_STORAGE);
      return;
    }
    const compact = items.slice(-MAX_STORED_CHAT_MESSAGES).map(({ trace: _t, ...rest }) => rest);
    localStorage.setItem(CHAT_HISTORY_STORAGE, JSON.stringify(compact));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function buildGeminiHistoryFromMessages(items: ChatMessageItem[]): GeminiContent[] {
  return items
    .slice(-16)
    .filter((m) => m.text.trim().length > 0)
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }],
    }));
}

function formatGeminiError(
  status: number,
  _model: string,
  apiMsg?: string,
  triedFallback?: boolean,
): string {
  const detail = apiMsg ? ` (${apiMsg})` : '';
  const fbNote = triedFallback ? ' Am încercat automat și profilurile de rezervă.' : '';
  switch (status) {
    case 0:
      return 'Eroare de rețea: Nu s-a putut contacta serviciul asistentului. Verifică internetul sau un eventual blocator de reclame.';
    case 400:
      return `Cerere invalidă sau cheie de acces incorectă (HTTP 400):${detail || ' Verifică cheia de acces sau reformulează mesajul.'}`;
    case 401:
    case 403:
      return `Cheie de acces invalidă sau fără permisiuni (HTTP ${status}): Verifică cheia din setările asistentului.${detail}`;
    case 404:
      return `Profil indisponibil (HTTP 404): Profilul selectat nu este activ pe acest cont.${detail}`;
    case 429:
      return `Limită de cereri depășită (HTTP 429): Cota disponibilă sau limita pe minut a fost atinsă.${fbNote} Încearcă peste aproximativ 1 minut sau alege alt profil.${detail}`;
    case 503:
      return `Serviciu temporar supraîncărcat (HTTP 503): Vârf temporar de trafic.${fbNote} Reîncearcă în câteva secunde.${detail}`;
    case 500:
    case 502:
    case 504:
      return `Eroare temporară server (HTTP ${status}): Serviciul asistentului a întâmpinat o eroare internă temporară.${fbNote}${detail}`;
    default:
      return `Eroare HTTP ${status}:${detail || ' Eroare neașteptată de la serviciul asistentului.'}`;
  }
}

function buildDirectSystemPrompt(snapshot: unknown): string {
  return (
    'Ești asistentul integrat chiar ÎN aplicația web SmartHeat (utilizatorul este DEJA în aplicație — nu îi spune niciodată "deschide browserul" sau "introdu IP-ul").\n' +
    'REGULI STRICTE DE RĂSPUNS:\n' +
    '1. Fără introduceri ("Iată starea...") și fără formule de încheiere. Începe direct cu răspunsul.\n' +
    '2. Fii ultra-concis: max 6–8 linii pentru status general, 1–2 linii pentru comenzi (ex: "Gata, camera selectată este setată la **22.5°C**.").\n' +
    '3. Formatare curată: folosește DOAR linii scurte cu `- ` și `**bold**` pe cifre/stări/butoane. INTERZIS: `###`, `---`, `*italic*`, tabele Markdown sau liste cu `* `.\n' +
    '4. Răspunde în limba română simplă, pe înțelesul oricui, fără acronime sau coduri tehnice (nu folosi FR-x, DTC-xxx, TPI, PID, BLE, RSSI, RAM, NVS, CLI, OTA, interlock, overrun, fallback) decât dacă utilizatorul cere explicit diagnoză tehnică.\n' +
    '5. Snapshot-ul live complet al casei este mai jos: răspunde DIRECT din el fără să apelezi get_system_status. Apelează tool-uri doar pentru diagnoză detaliată, comenzi tehnice, navigare sau modificări.\n' +
    'HARTA EXACTĂ A APLICAȚIEI (folosește exact aceste denumiri când îndrumi utilizatorul):\n' +
    '- **Panou**: Meteo, Centrală (stare și putere cerută), Consum gaz (`Citire index`), carduri camere (click pentru țintă ±0.1°C și grafic 24h), Grafic camere, Stare sistem (alerte + `Curăță`).\n' +
    '- **Program**: regim Constant / 5+2 / 7 zile, **Mod Plecat** (temperatură + dată întoarcere + pre-încălzire), Pre-încălzire, Protecție fereastră deschisă.\n' +
    '- **Setări** (parolă locală, implicit `smarthome`; reset fizic: ține apăsat butonul **BOOT** de pe controler timp de 10s):\n' +
    '  - **Camere & Casă** (sau **Zone & Parametri** în modul tehnic): adăugare/ștergere camere, tip încălzire (Pardoseală/Calorifere), parametri de siguranță, iar jos cardul **Securitate & Backup Configurație** (`Parola curentă` -> `Parolă nouă` min. 8 caractere -> `Confirmă` -> `Schimbă parola`, `Export/Import JSON`, `Deconectare`).\n' +
    '  - **Senzori Wireless** (sau **Senzori BLE & Relee** în modul tehnic): scanare senzori (suportă nativ **Shelly BLU H&T** și **Xiaomi LYWSD03MMC / MJWSD06MMC** cu firmware PVVX), istoric baterie 36 luni, test relee.\n' +
    '  - Secțiuni avansate (vizibile doar în modul tehnic): **Algoritmi & Calibrare** (calibrare debit gaz, `Zi factură`, `Histerezis`, `Preț gaz`, `Debit nominal`) și **Sistem & CLI** (comenzi live `STATUS`, `DIAG`, `BLE`, `EVENTS` + `Traffic API`).\n' +
    '- **Cheie asistent**: iconița Cheie din dreapta-sus a acestui asistent (se salvează în memoria controlerului, cu opțiune de ștergere).\n' +
    'GHID RAPID REZOLVARE ALERTE (referință internă; explică simplu dacă nu se cere diagnoză):\n' +
    '- **DTC-101** (senzor pierdut): verifică bateria senzorului și distanța; camera continuă încălzirea în regim de rezervă (FR-51).\n' +
    '- **DTC-401** (Wi-Fi slab): RSSI < -82 dBm, verifică semnalul routerului lângă controler.\n' +
    '- **DTC-402** (RAM scăzut): scădere temporară < 60 KB, se rezolvă singur peste 75 KB.\n' +
    '- **DTC-403** (parolă implicită): mergi la **Setări** -> **Camere & Casă** -> jos la **Securitate & Backup Configurație** -> introdu parola curentă (`smarthome`), parola nouă (min. 8 caractere) și apasă **Schimbă parola**.\n' +
    'REFERINȚĂ INTERNĂ (folosește codurile doar la cerere explicită de diagnoză): FR-2 interlock, FR-3 overrun, FR-4 anti-short-cycling, FR-16.1 anti-îngheț, FR-51 fallback senzor. TPI FR-47: P + I_eff + D + Meteo_trend pe 60 min (BAND=1.5°C, deficit >=0.40°C/<=0.15°C, MIN_ON=10m).\n' +
    `Snapshot curent: ${JSON.stringify(snapshot ?? {})}`
  );
}

const QUICK_PROMPTS = [
  'Care este starea casei și a centralei acum?',
  'De ce se încălzește mai greu una dintre camere?',
  'Cum arată consumul de gaz din ultimele zile?',
  'Verifică dacă există avertizări sau probleme la sistem',
];

function nowHm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function float32ToBase64Pcm16(input: Float32Array): string {
  const buf = new ArrayBuffer(input.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function renderInlineFormatting(line: string): React.ReactNode[] {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={idx} className="font-bold">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return (
        <em key={idx} className="italic" style={{ color: 'var(--muted)' }}>
          {tok.slice(1, -1)}
        </em>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={idx}
          className="font-mono-tabular rounded px-1 py-0.5 text-[11px]"
          style={{ background: 'var(--elev)' }}
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

function FormattedReply({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed">
      {lines.map((raw, i) => {
        const trimmed = raw.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) {
          return <hr key={i} className="my-1.5 border-0 border-t" style={{ borderColor: 'var(--border)' }} />;
        }
        const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
        if (headingMatch) {
          return (
            <div key={i} className="pt-1 text-xs font-bold tracking-wide uppercase" style={{ color: 'var(--heat)' }}>
              {renderInlineFormatting(headingMatch[1])}
            </div>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--heat)' }} />
              <span>{renderInlineFormatting(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineFormatting(raw)}</p>;
      })}
    </div>
  );
}

export const AssistantDrawer: React.FC<AssistantDrawerProps> = ({
  open,
  onClose,
  toolContext,
  onVoiceActiveChange,
}) => {
  const [tab, setTab] = useState<DrawerTab>('chat');
  const [assistantHealth, setAssistantHealth] = useState<{
    configured: boolean;
    voiceSupported: boolean;
    backend?: string;
    textModel?: string;
    directBrowserMode?: boolean;
  } | null>(null);
  const [browserApiKey, setBrowserApiKey] = useState<string>(() => loadBrowserApiKey());
  const [apiKeyDraft, setApiKeyDraft] = useState<string>(() => loadBrowserApiKey());
  const [keyBusy, setKeyBusy] = useState<boolean>(false);
  const [keyStatusMsg, setKeyStatusMsg] = useState<string | null>(null);
  const [espKeyStored, setEspKeyStored] = useState<boolean>(false);
  const [selectedModel, setSelectedModel] = useState<string>(() => loadBrowserModel());
  const [keyPanelOpen, setKeyPanelOpen] = useState<boolean>(false);

  // Text Chat state (persisted in localStorage per device)
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => loadStoredChatMessages());
  const [inputText, setInputText] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatus, setChatStatus] = useState<string | null>(null);
  const [chatTrace, setChatTrace] = useState<string[]>([]);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [chatError, setChatError] = useState<string | null>(null);
  const historyRef = useRef<GeminiContent[]>(buildGeminiHistoryFromMessages(messages));
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const busyStartMsRef = useRef<number>(0);
  const abortCtrlRef = useRef<AbortController | null>(null);

  useEffect(() => {
    saveStoredChatMessages(messages);
  }, [messages]);

  useEffect(() => {
    if (!chatBusy) {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - busyStartMsRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [chatBusy]);

  // Voice Live state
  const [voiceState, setVoiceState] = useState<'idle' | 'connecting' | 'listening' | 'speaking'>('idle');
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceFeed, setVoiceFeed] = useState<VoiceFeedItem[]>([]);
  const [micLevel, setMicLevel] = useState(0);
  const voiceScrollRef = useRef<HTMLDivElement>(null);

  // Always-fresh refs for callbacks & audio threads
  const toolCtxRef = useRef(toolContext);
  toolCtxRef.current = toolContext;
  const voiceMutedRef = useRef(voiceMuted);
  voiceMutedRef.current = voiceMuted;
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const activeInputTurnIdRef = useRef<string | null>(null);
  const activeOutputTurnIdRef = useRef<string | null>(null);
  const lastLevelUpdateRef = useRef<number>(0);

  // Scroll chat and voice transcripts smoothly to bottom
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, chatBusy]);

  useEffect(() => {
    if (voiceScrollRef.current) {
      voiceScrollRef.current.scrollTop = voiceScrollRef.current.scrollHeight;
    }
  }, [voiceFeed]);

  // Escape key closes drawer
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // Detect backend capabilities (Node full voice+chat vs ESP32 direct HTTP chat-only)
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch('api/assistant/health', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data !== 'object') return;
        const isEsp = data.backend === 'esp32';
        setAssistantHealth({
          configured: Boolean(data.configured),
          voiceSupported: data.voiceSupported !== false,
          backend: typeof data.backend === 'string' ? data.backend : undefined,
          textModel: typeof data.textModel === 'string' ? data.textModel : undefined,
          directBrowserMode: Boolean(data.directBrowserMode),
        });
        if (isEsp) {
          fetch('api/assistant/key', { credentials: 'same-origin', headers: authHeaders() })
            .then((kr) => (kr.ok ? kr.json() : null))
            .then((kd) => {
              if (cancelled || !kd || typeof kd !== 'object') return;
              const espKey = typeof kd.key === 'string' ? kd.key.trim() : '';
              setEspKeyStored(Boolean(kd.configured && espKey));
              if (espKey) {
                setBrowserApiKey(espKey);
                setApiKeyDraft(espKey);
                try {
                  localStorage.setItem(GEMINI_KEY_STORAGE, espKey);
                } catch {
                  // ignore
                }
              }
            })
            .catch(() => {
              // ignore key fetch error
            });
        }
      })
      .catch(() => {
        // Ignore transient health probe errors
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;
  }, []);

  const stopVoiceSession = useCallback(() => {
    stopPlaybackQueue();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    activeInputTurnIdRef.current = null;
    activeOutputTurnIdRef.current = null;
    setMicLevel(0);
    setVoiceState('idle');
    onVoiceActiveChange?.(false);
  }, [onVoiceActiveChange, stopPlaybackQueue]);

  // Cleanup voice session on unmount
  useEffect(() => {
    return () => {
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  const schedulePcmPlayback = useCallback((base64Data: string) => {
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const samples = base64Pcm16ToFloat32(base64Data);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(source);
    setVoiceState('speaking');

    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0 && wsRef.current?.readyState === WebSocket.OPEN) {
        setVoiceState('listening');
      }
    };
  }, []);

  const appendVoiceTranscript = useCallback((role: 'user' | 'assistant', chunk: string) => {
    const idRef = role === 'user' ? activeInputTurnIdRef : activeOutputTurnIdRef;
    const otherRef = role === 'user' ? activeOutputTurnIdRef : activeInputTurnIdRef;
    otherRef.current = null;

    if (!idRef.current) {
      const newId = `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      idRef.current = newId;
      setVoiceFeed((prev) => [
        ...prev,
        { id: newId, role, text: chunk, time: nowHm() },
      ]);
      return;
    }

    const targetId = idRef.current;
    setVoiceFeed((prev) =>
      prev.map((item) => (item.id === targetId ? { ...item, text: item.text + chunk } : item)),
    );
  }, []);

  const startVoiceSession = useCallback(async () => {
    setVoiceError(null);
    setVoiceState('connecting');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Browserul nu suportă accesul la microfon în acest context.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputCtx;
      outputAudioCtxRef.current = outputCtx;
      nextStartTimeRef.current = 0;

      const wsUrl = new URL('api/assistant/live', window.location.href);
      wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(wsUrl.toString());
      wsRef.current = ws;

      ws.onopen = () => {
        const ctx = toolCtxRef.current;
        const snapshot = buildSystemSnapshot(ctx.getState(), ctx.liveMode, ctx.liveFw);
        ws.send(JSON.stringify({ type: 'setup', systemSnapshot: snapshot }));
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          setVoiceState('listening');
          onVoiceActiveChange?.(true);

          // Start streaming 16kHz PCM mic chunks
          const sourceNode = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          processor.onaudioprocess = (ev) => {
            const activeWs = wsRef.current;
            if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
            if (voiceMutedRef.current) {
              setMicLevel(0);
              return;
            }
            const channel = ev.inputBuffer.getChannelData(0);
            let sum = 0;
            for (let i = 0; i < channel.length; i++) sum += channel[i] * channel[i];
            const rms = Math.sqrt(sum / channel.length);
            const nowMs = performance.now();
            if (nowMs - lastLevelUpdateRef.current > 80) {
              lastLevelUpdateRef.current = nowMs;
              setMicLevel(Math.min(1, rms * 6));
            }
            const pcmBase64 = float32ToBase64Pcm16(channel);
            activeWs.send(JSON.stringify({ type: 'audio', data: pcmBase64 }));
          };

          sourceNode.connect(processor);
          processor.connect(inputCtx.destination);
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          schedulePcmPlayback(msg.data);
          return;
        }

        if (msg.type === 'interrupted') {
          stopPlaybackQueue();
          activeOutputTurnIdRef.current = null;
          setVoiceState('listening');
          return;
        }

        if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
          appendVoiceTranscript('user', msg.text);
          return;
        }

        if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
          appendVoiceTranscript('assistant', msg.text);
          return;
        }

        if (msg.type === 'turn_complete') {
          activeInputTurnIdRef.current = null;
          activeOutputTurnIdRef.current = null;
          return;
        }

        if (msg.type === 'tool_call' && Array.isArray(msg.functionCalls)) {
          const calls = msg.functionCalls as Array<{
            id: string;
            name: string;
            args?: Record<string, unknown>;
          }>;
          const functionResponses: Array<{
            id: string;
            name: string;
            response: Record<string, unknown>;
          }> = [];

          for (const call of calls) {
            const result = await executeAssistantTool(call.name, call.args, toolCtxRef.current);
            setVoiceFeed((prev) => [
              ...prev,
              {
                id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role: 'tool',
                text: `${call.name}: ${result.summary}`,
                ok: result.ok,
                time: nowHm(),
              },
            ]);
            functionResponses.push({
              id: call.id,
              name: call.name,
              response: result.ok
                ? { ok: true, summary: result.summary, data: result.data ?? {} }
                : { ok: false, error: result.error ?? result.summary },
            });
          }

          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'tool_response', functionResponses }));
          }
          return;
        }

        if (msg.type === 'error') {
          setVoiceError(String(msg.message ?? 'Eroare la conexiunea vocală Live.'));
          stopVoiceSession();
          return;
        }

        if (msg.type === 'closed') {
          stopVoiceSession();
        }
      };

      ws.onerror = () => {
        setVoiceError('Conexiunea WebSocket către serviciul vocal a eșuat.');
        stopVoiceSession();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopVoiceSession();
        }
      };
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Nu am putut porni microfonul sau sesiunea vocală.',
      );
      stopVoiceSession();
    }
  }, [appendVoiceTranscript, onVoiceActiveChange, schedulePcmPlayback, stopPlaybackQueue, stopVoiceSession]);

  const sendChatMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || chatBusy) return;

      setChatError(null);
      setInputText('');
      setChatBusy(true);
      busyStartMsRef.current = Date.now();
      setElapsedSec(0);
      setChatTrace([]);
      const turnTrace: string[] = [];
      const pushTrace = (msg: string) => {
        const dt = ((Date.now() - busyStartMsRef.current) / 1000).toFixed(1);
        turnTrace.push(`[${dt}s] ${msg}`);
        setChatTrace([...turnTrace]);
        setChatStatus(msg);
      };
      const turnCtrl = new AbortController();
      abortCtrlRef.current = turnCtrl;

      const userMsg: ChatMessageItem = {
        id: `u-${Date.now()}`,
        role: 'user',
        text,
        time: nowHm(),
      };
      setMessages((prev) => [...prev, userMsg]);

      const useDirectBrowser = Boolean(
        assistantHealth?.directBrowserMode ||
          assistantHealth?.backend === 'esp32' ||
          (!assistantHealth?.configured && browserApiKey.trim().length > 0),
      );
      const maxHistoryItems = useDirectBrowser ? 16 : 24;
      const workingHistory: GeminiContent[] = [
        ...historyRef.current.slice(-(maxHistoryItems - 1)),
        { role: 'user', parts: [{ text }] },
      ];
      const executedTools: ToolExecutionRecord[] = [];
      let usedModel = useDirectBrowser ? selectedModel : assistantHealth?.textModel || DEFAULT_GEMINI_MODEL;

      try {
        let finalReply = '';
        for (let round = 0; round < 5; round++) {
          if (turnCtrl.signal.aborted) {
            throw new Error('Cerere oprită de utilizator.');
          }
          const ctx = toolCtxRef.current;
          const snapshot = buildSystemSnapshot(ctx.getState(), ctx.liveMode, ctx.liveFw);
          let payload: {
            text?: string;
            functionCalls?: Array<{ id?: string; name: string; args?: Record<string, unknown> }>;
            modelContent?: GeminiContent | null;
          };

          if (useDirectBrowser) {
            const apiKey = browserApiKey.trim();
            if (!apiKey) {
              setKeyPanelOpen(true);
              throw new Error('Introdu cheia de acces pentru a folosi chat-ul direct din browser.');
            }
            const primaryModel =
              selectedModel === 'auto'
                ? isComplexPrompt(text)
                  ? 'gemini-3.8-flash'
                  : 'gemini-3.5-flash-lite'
                : selectedModel;
            const candidates = [primaryModel, ...FALLBACK_MODELS].filter(
              (m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx,
            );
            let raw: {
              candidates?: Array<{ content?: GeminiContent }>;
              error?: { message?: string };
            } = {};
            let succeeded = false;

            for (let i = 0; i < candidates.length; i++) {
              if (turnCtrl.signal.aborted) {
                throw new Error('Cerere oprită de utilizator.');
              }
              const candidate = candidates[i];
              usedModel = candidate;
              const profileLabel = getModelProfileLabel(candidate);
              pushTrace(`Trimit cererea (${profileLabel}, pas ${round + 1})…`);

              const reqCtrl = new AbortController();
              const onTurnAbort = () => reqCtrl.abort('user');
              turnCtrl.signal.addEventListener('abort', onTurnAbort, { once: true });
              const timerId = window.setTimeout(() => reqCtrl.abort('timeout'), 25000);

              let resp: Response;
              try {
                resp = await fetch(
                  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`,
                  {
                    method: 'POST',
                    signal: reqCtrl.signal,
                    headers: {
                      'Content-Type': 'application/json',
                      'x-goog-api-key': apiKey,
                    },
                    body: JSON.stringify({
                      systemInstruction: { parts: [{ text: buildDirectSystemPrompt(snapshot) }] },
                      contents: workingHistory,
                      tools: [{ functionDeclarations: ASSISTANT_TOOL_DECLARATIONS }],
                      generationConfig: {
                        thinkingConfig: {
                          thinkingLevel: 'LOW',
                        },
                      },
                    }),
                  },
                );
              } catch {
                window.clearTimeout(timerId);
                turnCtrl.signal.removeEventListener('abort', onTurnAbort);
                if (turnCtrl.signal.aborted) {
                  throw new Error('Cerere oprită de utilizator.');
                }
                const timedOut = reqCtrl.signal.aborted;
                const reasonLabel = timedOut ? 'timeout după 25s' : 'eroare rețea';
                if (i + 1 < candidates.length) {
                  pushTrace(`${profileLabel}: ${reasonLabel} — încerc profilul de rezervă…`);
                  continue;
                }
                throw new Error(
                  timedOut
                    ? `Timeout după 25s: Serviciul asistentului nu a răspuns la timp.${candidates.length > 1 ? ' Am încercat și profilele de rezervă.' : ''}`
                    : formatGeminiError(0, candidate),
                );
              }
              window.clearTimeout(timerId);
              turnCtrl.signal.removeEventListener('abort', onTurnAbort);

              raw = (await resp.json().catch(() => ({}))) as {
                candidates?: Array<{ content?: GeminiContent }>;
                error?: { message?: string };
              };
              if (resp.ok) {
                pushTrace(`Răspuns primit (${profileLabel}).`);
                succeeded = true;
                break;
              }
              if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
                setKeyPanelOpen(true);
                throw new Error(formatGeminiError(resp.status, candidate, raw.error?.message, false));
              }
              const retryable = [404, 429, 500, 502, 503, 504].includes(resp.status);
              if (retryable && i + 1 < candidates.length) {
                pushTrace(`${profileLabel} HTTP ${resp.status} — încerc profilul de rezervă…`);
                continue;
              }
              throw new Error(
                formatGeminiError(resp.status, candidate, raw.error?.message, candidates.length > 1),
              );
            }

            if (!succeeded) {
              throw new Error(formatGeminiError(503, selectedModel, undefined, candidates.length > 1));
            }
            const modelContent = raw.candidates?.[0]?.content ?? null;
            const parts = Array.isArray(modelContent?.parts) ? modelContent.parts : [];
            let replyText = '';
            const functionCalls: Array<{ id?: string; name: string; args?: Record<string, unknown> }> = [];
            for (const part of parts) {
              if (typeof part.text === 'string' && !part.thought) {
                replyText += part.text;
              }
              if (part.functionCall && typeof part.functionCall === 'object') {
                const fc = part.functionCall as { id?: string; name?: string; args?: Record<string, unknown> };
                functionCalls.push({
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name ?? '',
                  args: fc.args ?? {},
                });
              }
            }
            payload = { text: replyText, functionCalls, modelContent };
          } else {
            pushTrace(`Trimit cererea (pas ${round + 1})…`);
            const reqCtrl = new AbortController();
            const onTurnAbort = () => reqCtrl.abort('user');
            turnCtrl.signal.addEventListener('abort', onTurnAbort, { once: true });
            const timerId = window.setTimeout(() => reqCtrl.abort('timeout'), 30000);
            let resp: Response;
            try {
              resp = await fetch('api/assistant/chat', {
                method: 'POST',
                credentials: 'same-origin',
                signal: reqCtrl.signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: workingHistory,
                  systemSnapshot: snapshot,
                  tools: ASSISTANT_TOOL_DECLARATIONS,
                }),
              });
            } finally {
              window.clearTimeout(timerId);
              turnCtrl.signal.removeEventListener('abort', onTurnAbort);
            }

            const json = (await resp.json().catch(() => ({}))) as {
              text?: string;
              functionCalls?: Array<{ id?: string; name: string; args?: Record<string, unknown> }>;
              modelContent?: GeminiContent | null;
              error?: string;
            };

            if (!resp.ok) {
              throw new Error(formatGeminiError(resp.status, usedModel, json.error, false));
            }
            pushTrace(`Răspuns primit (HTTP ${resp.status}).`);
            payload = json;
          }

          if (payload.modelContent) {
            workingHistory.push(payload.modelContent);
          }

          const calls = payload.functionCalls ?? [];
          if (calls.length === 0) {
            finalReply = (payload.text ?? '').trim();
            break;
          }

          const responseParts: Array<Record<string, unknown>> = [];
          for (const fc of calls) {
            const actionLabel = TOOL_ACTION_LABELS[fc.name] ?? 'Acțiune sistem';
            pushTrace(`${actionLabel}…`);
            const result = await executeAssistantTool(fc.name, fc.args, toolCtxRef.current);
            pushTrace(`${actionLabel}: ${result.ok ? 'OK' : 'EROARE'} (${result.summary})`);
            executedTools.push({
              id: `${fc.name}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              name: fc.name,
              summary: result.summary,
              ok: result.ok,
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: result.ok
                  ? { ok: true, summary: result.summary, data: result.data ?? {} }
                  : { ok: false, error: result.error ?? result.summary },
              },
            });
          }

          workingHistory.push({
            role: 'user',
            parts: responseParts,
          });
        }

        const totalSec = (Date.now() - busyStartMsRef.current) / 1000;
        historyRef.current = workingHistory.slice(-maxHistoryItems);
        const assistantMsg: ChatMessageItem = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text:
            finalReply ||
            (executedTools.length > 0
              ? 'Am executat acțiunile solicitate.'
              : 'Nu am primit un răspuns textual.'),
          tools: executedTools.length > 0 ? executedTools : undefined,
          trace: turnTrace.length > 0 ? [...turnTrace] : undefined,
          meta: `${totalSec.toFixed(1)}s`,
          time: nowHm(),
        };
        setMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        if (turnCtrl.signal.aborted && err instanceof Error && err.message === 'Cerere oprită de utilizator.') {
          setChatError('Cerere oprită.');
        } else {
          setChatError(err instanceof Error ? err.message : 'Eroare neașteptată la trimiterea mesajului.');
        }
      } finally {
        abortCtrlRef.current = null;
        setChatBusy(false);
        setChatStatus(null);
      }
    },
    [
      assistantHealth?.backend,
      assistantHealth?.configured,
      assistantHealth?.directBrowserMode,
      assistantHealth?.textModel,
      browserApiKey,
      chatBusy,
      selectedModel,
    ],
  );

  const handleClearChat = () => {
    historyRef.current = [];
    setMessages([]);
    setChatError(null);
    saveStoredChatMessages([]);
  };

  if (!open) return null;

  const isVoiceRunning = voiceState !== 'idle';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55"
      role="dialog"
      aria-modal="true"
      aria-label="Asistent SmartHeat"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="flex h-full w-full max-w-[440px] flex-col border-l shadow-2xl"
        style={{
          background: 'var(--bg)',
          borderColor: 'var(--border)',
          color: 'var(--fg)',
        }}
      >
        {/* Top bar */}
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-3"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <Activity className="h-4 w-4 shrink-0" strokeWidth={1.75} style={{ color: 'var(--tint)' }} aria-hidden="true" />
              <span>Asistent SmartHeat</span>
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
              Control rapid · Explicare consum · Verificare sistem
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {tab === 'chat' && (
              <button
                type="button"
                onClick={() => {
                  setApiKeyDraft(browserApiKey);
                  setKeyPanelOpen((v) => !v);
                }}
                aria-label="Cheie de acces asistent"
                title={browserApiKey ? 'Cheie de acces salvată (click pentru modificare)' : 'Setează cheia de acces'}
                className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:opacity-80"
                style={{
                  background: 'var(--elev)',
                  borderColor: keyPanelOpen || (assistantHealth?.directBrowserMode && !browserApiKey) ? 'var(--heat)' : 'var(--border)',
                  color: browserApiKey ? 'var(--ok)' : 'var(--warn)',
                }}
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {tab === 'chat' && messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearChat}
                aria-label="Șterge conversația"
                title="Șterge conversația"
                className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:opacity-80"
                style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Închide asistentul"
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:opacity-80"
              style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode selector: Chat Text / Voce Live */}
        <div className="border-b px-4 py-2.5" style={{ borderColor: 'var(--border)' }}>
          <div
            role="tablist"
            aria-label="Mod asistent"
            className="grid grid-cols-2 gap-1 rounded-[12px] p-1"
            style={{ background: 'var(--elev)' }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              onClick={() => setTab('chat')}
              className="sh-spring-tap inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[8px] px-3 text-xs font-semibold"
              style={
                tab === 'chat'
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Chat Text</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'voice'}
              onClick={() => setTab('voice')}
              className="sh-spring-tap inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[8px] px-3 text-xs font-semibold"
              style={
                tab === 'voice'
                  ? { background: 'var(--tint)', color: 'var(--tint-fg)' }
                  : { color: 'var(--muted)' }
              }
            >
              <Mic className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Voce Live</span>
              {isVoiceRunning && (
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: tab === 'voice' ? 'var(--tint-fg)' : 'var(--ok)' }}
                  aria-label="Sesiune vocală activă"
                />
              )}
            </button>
          </div>
        </div>

        {/* CHAT TEXT TAB */}
        {tab === 'chat' && (
          <>
            {(keyPanelOpen ||
              ((assistantHealth?.directBrowserMode || assistantHealth?.backend === 'esp32') &&
                !browserApiKey.trim())) && (
              <div
                className="border-b px-4 py-3 text-xs"
                style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">
                    Cheie de acces ({espKeyStored ? 'salvată în controler' : 'salvată local'})
                  </span>
                  {browserApiKey.trim() && (
                    <button
                      type="button"
                      onClick={() => setKeyPanelOpen(false)}
                      className="text-[11px] font-semibold hover:opacity-80"
                      style={{ color: 'var(--muted)' }}
                    >
                      Ascunde
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                  Se salvează în memoria controlerului — rezistă la actualizări și se încarcă automat pe orice telefon sau tabletă.
                </p>
                <div className="mt-2 flex items-center gap-1.5">
                  <input
                    type="password"
                    aria-label="Cheie de acces asistent"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder="Cheie API..."
                    className="font-code min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  />
                  <button
                    type="button"
                    disabled={keyBusy}
                    onClick={async () => {
                      const trimmed = apiKeyDraft.trim();
                      setKeyBusy(true);
                      setKeyStatusMsg(null);
                      try {
                        if (assistantHealth?.backend === 'esp32') {
                          await apiPost('api/assistant/key', { key: trimmed });
                          setEspKeyStored(trimmed.length > 0);
                        }
                        try {
                          if (trimmed) localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
                          else localStorage.removeItem(GEMINI_KEY_STORAGE);
                        } catch {
                          // ignore
                        }
                        setBrowserApiKey(trimmed);
                        setChatError(null);
                        setKeyStatusMsg(trimmed ? 'Salvată în controler.' : 'Cheia a fost ștearsă.');
                        if (trimmed) setKeyPanelOpen(false);
                      } catch (err) {
                        setKeyStatusMsg(err instanceof Error ? err.message : 'Eroare la salvare în controler.');
                      } finally {
                        setKeyBusy(false);
                      }
                    }}
                    className="rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                    style={{ background: 'var(--heat)', color: 'var(--heat-fg)' }}
                  >
                    {keyBusy ? '...' : 'Salvează'}
                  </button>
                  {(browserApiKey.trim() || espKeyStored) && (
                    <button
                      type="button"
                      disabled={keyBusy}
                      onClick={async () => {
                        setKeyBusy(true);
                        setKeyStatusMsg(null);
                        try {
                          if (assistantHealth?.backend === 'esp32') {
                            await apiPost('api/assistant/key', { key: '' });
                            setEspKeyStored(false);
                          }
                          try {
                            localStorage.removeItem(GEMINI_KEY_STORAGE);
                          } catch {
                            // ignore
                          }
                          setBrowserApiKey('');
                          setApiKeyDraft('');
                          setKeyStatusMsg('Cheia a fost ștearsă.');
                        } catch (err) {
                          setKeyStatusMsg(err instanceof Error ? err.message : 'Eroare la ștergere.');
                        } finally {
                          setKeyBusy(false);
                        }
                      }}
                      className="rounded-lg border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                      style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--danger)' }}
                    >
                      Șterge
                    </button>
                  )}
                </div>
                {keyStatusMsg && (
                  <p className="mt-1.5 text-[11px] font-semibold" style={{ color: 'var(--ok)' }}>
                    {keyStatusMsg}
                  </p>
                )}
                <div className="mt-2.5 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <label htmlFor="sh-gemini-model" className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                    Profil răspuns (cu rezervă automată):
                  </label>
                  <select
                    id="sh-gemini-model"
                    aria-label="Profil răspuns asistent"
                    value={selectedModel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedModel(val);
                      try {
                        localStorage.setItem(GEMINI_MODEL_STORAGE, val);
                      } catch {
                        // ignore
                      }
                    }}
                    className="w-full rounded-lg border px-2 py-1.5 text-[11px] font-semibold outline-none sm:w-auto sm:py-1"
                    style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--fg)' }}
                  >
                    {GEMINI_MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id} style={{ background: 'var(--surface)', color: 'var(--fg)' }}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div ref={chatScrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {messages.length === 0 && (
                <div className="space-y-3">
                  <div
                    className="rounded-2xl border p-3.5 text-xs leading-relaxed"
                    style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted)' }}
                  >
                    Întreabă despre temperaturi, consum, funcționarea încălzirii sau cere direct modificări
                    (temperatură pe camere, Mod Plecat, opțiuni program).
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--muted)' }}>
                      Exemple rapide
                    </div>
                    {QUICK_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendChatMessage(prompt)}
                        className="block w-full rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors hover:opacity-90"
                        style={{
                          background: 'var(--elev)',
                          borderColor: 'var(--border)',
                          color: 'var(--fg)',
                        }}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {msg.tools && msg.tools.length > 0 && (
                    <div className="mb-1.5 w-full space-y-1">
                      {msg.tools.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-start gap-2 rounded-xl border px-2.5 py-1.5 text-[11px]"
                          style={{
                            background: 'var(--elev)',
                            borderColor: 'var(--border)',
                            color: 'var(--fg)',
                          }}
                        >
                          {t.ok ? (
                            <CheckCircle2
                              className="mt-0.5 h-3.5 w-3.5 shrink-0"
                              style={{ color: 'var(--ok)' }}
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertCircle
                              className="mt-0.5 h-3.5 w-3.5 shrink-0"
                              style={{ color: 'var(--danger)' }}
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0">
                            <span className="font-semibold">{TOOL_ACTION_LABELS[t.name] ?? 'Acțiune sistem'}</span>
                            <span style={{ color: 'var(--muted)' }}> · {t.summary}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div
                    className="max-w-[92%] rounded-2xl border px-3.5 py-2.5"
                    style={
                      msg.role === 'user'
                        ? {
                            background: 'var(--elev)',
                            borderColor: 'var(--border)',
                            color: 'var(--fg)',
                          }
                        : {
                            background: 'var(--surface)',
                            borderColor: 'var(--border)',
                            color: 'var(--fg)',
                          }
                    }
                  >
                    {msg.role === 'user' ? (
                      <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                    ) : (
                      <FormattedReply text={msg.text} />
                    )}
                  </div>
                  <span className="font-mono-tabular mt-1 px-1 text-[10px]" style={{ color: 'var(--muted)' }}>
                    {msg.role === 'user' ? 'Tu' : 'Asistent'} · {msg.time}
                    {msg.meta ? ` · ${msg.meta}` : ''}
                  </span>
                </div>
              ))}

              {chatBusy && (
                <div
                  className="w-full space-y-2 rounded-xl border px-3 py-2.5 text-xs"
                  style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--heat)' }} aria-hidden="true" />
                      <span className="truncate font-semibold" style={{ color: 'var(--fg)' }}>
                        {chatStatus ?? 'Se procesează…'}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono-tabular text-[11px]">{elapsedSec}s</span>
                      <button
                        type="button"
                        onClick={() => abortCtrlRef.current?.abort('user')}
                        className="rounded-md border px-2 py-0.5 text-[11px] font-semibold hover:opacity-80"
                        style={{ background: 'var(--elev)', borderColor: 'var(--border)', color: 'var(--danger)' }}
                      >
                        Oprește
                      </button>
                    </div>
                  </div>
                  {chatTrace.length > 0 && (
                    <div
                      className="font-mono-tabular space-y-0.5 border-t pt-1.5 text-[10px] leading-snug"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      {chatTrace.slice(-5).map((line, i) => (
                        <div key={i} className="truncate">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {chatError && (
                <div
                  role="alert"
                  className="space-y-1.5 rounded-xl border px-3 py-2.5 text-xs"
                  style={{
                    background: 'rgba(255, 90, 95, 0.12)',
                    borderColor: 'var(--danger)',
                    color: 'var(--fg)',
                  }}
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} aria-hidden="true" />
                    <span>{chatError}</span>
                  </div>
                  {chatTrace.length > 0 && (
                    <div
                      className="font-mono-tabular space-y-0.5 border-t pt-1.5 text-[10px]"
                      style={{ borderColor: 'rgba(255, 90, 95, 0.35)', color: 'var(--muted)' }}
                    >
                      {chatTrace.slice(-5).map((line, i) => (
                        <div key={i}>{line}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Chat composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatMessage(inputText);
              }}
              className="border-t p-3"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-end gap-2">
                <textarea
                  rows={1}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void sendChatMessage(inputText);
                    }
                  }}
                  placeholder="Întreabă sau comandă (ex: setează Z1 la 22.5°C)…"
                  aria-label="Mesaj pentru asistent"
                  disabled={chatBusy}
                  className="max-h-28 min-h-[40px] flex-1 resize-none rounded-xl border px-3 py-2 text-xs leading-relaxed outline-none disabled:opacity-50"
                  style={{
                    background: 'var(--elev)',
                    borderColor: 'var(--border)',
                    color: 'var(--fg)',
                  }}
                />
                <button
                  type="submit"
                  disabled={chatBusy || !inputText.trim()}
                  aria-label="Trimite mesajul"
                  className="sh-spring-tap flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] font-semibold disabled:opacity-40"
                  style={{ background: 'var(--tint)', color: 'var(--tint-fg)' }}
                >
                  <Send className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </form>
          </>
        )}

        {/* VOICE LIVE TAB */}
        {tab === 'voice' && (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Voice control stage */}
            <div
              className="flex flex-col items-center gap-3 border-b px-5 py-5 text-center"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="relative flex h-20 w-20 items-center justify-center">
                {isVoiceRunning && (
                  <span
                    className="absolute inset-0 rounded-full border-2 animate-sh-radar"
                    style={{
                      borderColor: voiceState === 'speaking' ? 'var(--heat)' : 'var(--ok)',
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => (isVoiceRunning ? stopVoiceSession() : void startVoiceSession())}
                  disabled={voiceState === 'connecting' || assistantHealth?.voiceSupported === false}
                  aria-label={isVoiceRunning ? 'Oprește conversația vocală' : 'Pornește conversația vocală'}
                  className="sh-spring-tap relative z-10 flex h-16 w-16 items-center justify-center rounded-full border disabled:opacity-45"
                  style={
                    isVoiceRunning
                      ? { background: 'var(--danger)', borderColor: 'transparent', color: '#ffffff' }
                      : { background: 'var(--tint)', borderColor: 'transparent', color: 'var(--tint-fg)' }
                  }
                >
                  {voiceState === 'connecting' ? (
                    <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                  ) : isVoiceRunning ? (
                    <PhoneOff className="h-6 w-6" aria-hidden="true" />
                  ) : (
                    <Mic className="h-6 w-6" aria-hidden="true" />
                  )}
                </button>
              </div>

              <div>
                <div className="text-xs font-bold">
                  {assistantHealth?.voiceSupported === false && 'Voce Live necesită server HTTPS'}
                  {assistantHealth?.voiceSupported !== false && voiceState === 'idle' && 'Apasă pentru conversație vocală live'}
                  {assistantHealth?.voiceSupported !== false && voiceState === 'connecting' && 'Se conectează microfonul și sesiunea vocală…'}
                  {assistantHealth?.voiceSupported !== false && voiceState === 'listening' && (voiceMuted ? 'Microfon pe mut' : 'Ascult — vorbește natural')}
                  {assistantHealth?.voiceSupported !== false && voiceState === 'speaking' && 'Asistentul răspunde vocal…'}
                </div>
                <p className="mt-0.5 text-[11px]" style={{ color: 'var(--muted)' }}>
                  {assistantHealth?.voiceSupported === false
                    ? 'Pe rețeaua locală (HTTP), browserul blochează microfonul. Folosește tab-ul Chat Text (cu dictare din tastatura telefonului).'
                    : 'Poți întreba de stare, explicații consum sau cere modificări direct prin voce.'}
                </p>
              </div>

              {/* Audio level & Mute control */}
              {isVoiceRunning && (
                <div className="flex items-center gap-3">
                  <div className="flex h-6 items-end gap-1" aria-hidden="true">
                    {[0.2, 0.4, 0.65, 0.85, 0.5].map((mult, idx) => {
                      const activeLevel = voiceState === 'speaking' ? 0.75 : micLevel;
                      const heightPx = Math.max(4, Math.round(4 + activeLevel * mult * 18));
                      return (
                        <span
                          key={idx}
                          className="w-1 rounded-full transition-all duration-75"
                          style={{
                            height: `${heightPx}px`,
                            background: voiceState === 'speaking' ? 'var(--heat)' : 'var(--ok)',
                          }}
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setVoiceMuted((m) => !m)}
                    aria-pressed={voiceMuted}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold"
                    style={{
                      background: 'var(--elev)',
                      borderColor: 'var(--border)',
                      color: voiceMuted ? 'var(--danger)' : 'var(--fg)',
                    }}
                  >
                    {voiceMuted ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Mut</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Microfon activ</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {voiceError && (
                <div
                  role="alert"
                  className="flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left text-xs"
                  style={{
                    background: 'rgba(255, 90, 95, 0.12)',
                    borderColor: 'var(--danger)',
                    color: 'var(--fg)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} aria-hidden="true" />
                  <span>{voiceError}</span>
                </div>
              )}
            </div>

            {/* Live transcript & tool log */}
            <div ref={voiceScrollRef} className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
              {voiceFeed.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: 'var(--muted)' }}>
                  Transcrierea conversației și acțiunile executate pe sistem vor apărea aici în timp real.
                </div>
              ) : (
                voiceFeed.map((item) => {
                  if (item.role === 'tool') {
                    return (
                      <div
                        key={item.id}
                        className="flex items-start gap-2 rounded-xl border px-2.5 py-1.5 text-[11px]"
                        style={{ background: 'var(--elev)', borderColor: 'var(--border)' }}
                      >
                        <Wrench
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          style={{ color: item.ok ? 'var(--ok)' : 'var(--danger)' }}
                          aria-hidden="true"
                        />
                        <span className="font-mono-tabular">{item.text}</span>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={item.id}
                      className={`flex flex-col ${item.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className="max-w-[90%] rounded-2xl border px-3 py-2 text-xs leading-relaxed"
                        style={{
                          background: item.role === 'user' ? 'var(--elev)' : 'var(--surface)',
                          borderColor: 'var(--border)',
                        }}
                      >
                        {item.text}
                      </div>
                      <span className="font-mono-tabular mt-0.5 px-1 text-[10px]" style={{ color: 'var(--muted)' }}>
                        {item.role === 'user' ? 'Voce tu' : 'Voce asistent'} · {item.time}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
