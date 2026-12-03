import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  Modality,
  Type,
  type Content,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Schema,
} from '@google/genai';
import { ASSISTANT_TOOL_DECLARATIONS } from './webapp/engine/assistantTools';

const PORT = Number(process.env.PORT ?? 3000);
const TEXT_MODEL = 'gemini-4-hydrogen';
const LIVE_MODEL = 'gemini-3.8-live';

function mapSchemaType(t: string): Type {
  switch (t) {
    case 'OBJECT':
      return Type.OBJECT;
    case 'NUMBER':
      return Type.NUMBER;
    case 'INTEGER':
      return Type.INTEGER;
    case 'BOOLEAN':
      return Type.BOOLEAN;
    default:
      return Type.STRING;
  }
}

const FUNCTION_DECLARATIONS: FunctionDeclaration[] = ASSISTANT_TOOL_DECLARATIONS.map((decl) => {
  const properties: Record<string, Schema> = {};
  for (const [k, prop] of Object.entries(decl.parameters.properties)) {
    properties[k] = {
      type: mapSchemaType(prop.type),
      description: prop.description,
      ...(prop.enum ? { enum: prop.enum } : {}),
    };
  }
  return {
    name: decl.name,
    description: decl.description,
    parameters: {
      type: Type.OBJECT,
      properties,
      ...(decl.parameters.required ? { required: decl.parameters.required } : {}),
    },
  };
});

try {
  // Node 22+ built-in optional .env loader (no-op if .env does not exist)
  process.loadEnvFile?.();
} catch {
  // ignore missing .env file
}

function getApiKey(): string | null {
  const key = (process.env.GEMINI_API_KEY || process.env.API_KEY)?.trim();
  return key || null;
}

function createAiClient(): GoogleGenAI | null {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildSystemInstruction(systemSnapshot: unknown, isVoice: boolean): string {
  const snapshotJson = systemSnapshot ? JSON.stringify(systemSnapshot) : '{}';
  const styleRule = isVoice
    ? 'Ești în modul VOCE LIVE: răspunde natural, cald, foarte concis (1–3 propoziții scurte, fără liste markdown sau tabele, fără simboluri de cod). Pronunță valorile clar (ex: „22 virgulă 5 grade”).'
    : 'Răspunde concis, structurat și tehnic-precis în limba română. Când explici o problemă, folosește date concrete din telemetrie.';

  return [
    'Ești asistentul tehnic integrat al sistemului Smart Home Heating (încălzire autonomă în pardoseală multi-zonă pe ESP32-Relay X4 + senzori Xiaomi BLE + centrală Immergas Victrix Tera 24 pe 433.92 MHz OOK + Open-Meteo).',
    styleRule,
    'Reguli importante:',
    '- Folosește tool-urile disponibile pentru a citi statusul live, a rula diagnostice TPI/CLI sau a executa modificările cerute de utilizator (temperatură țintă, Mod Plecat, opțiuni program, parametri §6, navigare pagini, teste simulator).',
    '- Respectă strict siguranța termică: interlock deschidere vane (FR-2), post-circulare overrun (FR-3), anti-short-cycling arzător (FR-4), protecție anti-îngheț (FR-16.1), fallback senzor DTC-101 (FR-51). Nu recomanda ocolirea acestor protecții.',
    '- Când faci debug pe TPI: algoritmul actual FR-47 este P + I_eff + D + Meteo_trend pe ciclu de 60 min (BAND_C=1.5°C, deficit rule cu histerezis intrare >=0.40°C / ieșire <=0.15°C, D cu frânare negativă activă doar la err < 0.15°C, I limitat 0..25% anti-windup și atenuat la 0% peste target + 0.15°C, MIN_ON_MS=10 min = 16.7%).',
    '- Confirmă scurt fiecare modificare făcută prin tool și raportează clar eventualele erori de validare.',
    `Stare curentă snapshot (la începutul turei): ${snapshotJson}`,
  ].join('\n');
}

function extractApiError(err: unknown): { status: number; message: string } {
  if (err && typeof err === 'object') {
    const anyErr = err as { status?: number; code?: number; message?: string };
    const status =
      typeof anyErr.status === 'number' && anyErr.status >= 400 && anyErr.status < 600
        ? anyErr.status
        : typeof anyErr.code === 'number' && anyErr.code >= 400 && anyErr.code < 600
          ? anyErr.code
          : 500;
    return { status, message: anyErr.message || 'Eroare la apelul Gemini API.' };
  }
  return { status: 500, message: String(err) };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/assistant/health', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(getApiKey()),
      voiceSupported: true,
      backend: 'node',
      textModel: TEXT_MODEL,
      liveModel: LIVE_MODEL,
    });
  });

  app.post('/api/assistant/chat', async (req, res) => {
    const ai = createAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Cheia GEMINI_API_KEY nu este configurată pe server.',
      });
      return;
    }

    const body = req.body as { contents?: Content[]; systemSnapshot?: unknown };
    if (!Array.isArray(body?.contents) || body.contents.length === 0) {
      res.status(400).json({ error: 'Câmpul contents trebuie să fie o listă nevidă de mesaje.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: TEXT_MODEL,
        contents: body.contents,
        config: {
          systemInstruction: buildSystemInstruction(body.systemSnapshot, false),
          tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
        },
      });

      const modelContent = response.candidates?.[0]?.content ?? null;
      const functionCalls = (response.functionCalls ?? []).map((fc) => ({
        id: fc.id,
        name: fc.name ?? '',
        args: (fc.args ?? {}) as Record<string, unknown>,
      }));

      res.json({
        text: response.text ?? '',
        functionCalls,
        modelContent,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      console.error('[assistant/chat]', status, message);
      res.status(status).json({ error: message });
    }
  });

  // Optional proxy to live ESP32 if ESP32_BASE_URL is configured; otherwise return 404 JSON
  // so Vite SPA fallback does not return HTML 200 to esp32Api.ts polling.
  const esp32BaseUrl = process.env.ESP32_BASE_URL?.trim().replace(/\/+$/, '');
  app.use('/api', async (req, res) => {
    if (!esp32BaseUrl) {
      res.status(404).json({ error: 'ESP32 API indisponibil în modul simulator local.' });
      return;
    }
    try {
      const targetUrl = `${esp32BaseUrl}${req.originalUrl}`;
      const init: RequestInit = {
        method: req.method,
        headers: {
          'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
        },
      };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      }
      const upstream = await fetch(targetUrl, init);
      const text = await upstream.text();
      res.status(upstream.status);
      const ct = upstream.headers.get('content-type');
      if (ct) res.setHeader('Content-Type', ct);
      res.send(text);
    } catch (err) {
      res.status(502).json({
        error: `Proxy ESP32 eșuat: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (reqUrl.pathname !== '/api/assistant/live') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosing = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const closeLiveSession = () => {
      if (isClosing) return;
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        sendJson({ type: 'error', message: 'Mesaj WebSocket JSON invalid.' });
        return;
      }

      if (msg.type === 'setup') {
        if (liveSession) {
          sendJson({ type: 'ready' });
          return;
        }
        const ai = createAiClient();
        if (!ai) {
          sendJson({ type: 'error', message: 'Cheia GEMINI_API_KEY nu este configurată pe server.' });
          return;
        }
        try {
          liveSession = await ai.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Zephyr' },
                },
              },
              systemInstruction: buildSystemInstruction(msg.systemSnapshot, true),
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
            },
            callbacks: {
              onopen: () => {
                sendJson({ type: 'ready' });
              },
              onmessage: (message: LiveServerMessage) => {
                const sc = message.serverContent;
                if (sc?.interrupted) {
                  sendJson({ type: 'interrupted' });
                }
                if (sc?.inputTranscription?.text) {
                  sendJson({ type: 'input_transcript', text: sc.inputTranscription.text });
                }
                if (sc?.outputTranscription?.text) {
                  sendJson({ type: 'output_transcript', text: sc.outputTranscription.text });
                }
                const parts = sc?.modelTurn?.parts ?? [];
                for (const part of parts) {
                  const inline = part.inlineData;
                  if (inline?.data && inline.mimeType?.startsWith('audio/pcm')) {
                    sendJson({ type: 'audio', data: inline.data });
                  }
                }
                if (sc?.turnComplete) {
                  sendJson({ type: 'turn_complete' });
                }
                const fcs = message.toolCall?.functionCalls;
                if (fcs && fcs.length > 0) {
                  sendJson({
                    type: 'tool_call',
                    functionCalls: fcs.map((fc) => ({
                      id: fc.id ?? `${Date.now()}`,
                      name: fc.name ?? '',
                      args: (fc.args ?? {}) as Record<string, unknown>,
                    })),
                  });
                }
              },
              onerror: (e: ErrorEvent) => {
                sendJson({ type: 'error', message: e.message || 'Eroare sesiune Gemini Live.' });
              },
              onclose: (e: CloseEvent) => {
                liveSession = null;
                sendJson({ type: 'closed', reason: e.reason || 'Sesiune închisă.' });
              },
            },
          });
        } catch (err) {
          const { message } = extractApiError(err);
          console.error('[assistant/live] connect failed:', message);
          sendJson({ type: 'error', message });
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch (err) {
          console.error('[assistant/live] audio send error:', err);
        }
        return;
      }

      if (msg.type === 'tool_response' && Array.isArray(msg.functionResponses)) {
        try {
          liveSession.sendToolResponse({
            functionResponses: msg.functionResponses as Array<{
              id?: string;
              name: string;
              response: Record<string, unknown>;
            }>,
          });
        } catch (err) {
          console.error('[assistant/live] tool_response error:', err);
        }
        return;
      }

      if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        } catch (err) {
          console.error('[assistant/live] text send error:', err);
        }
      }
    });

    ws.on('close', closeLiveSession);
    ws.on('error', closeLiveSession);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[smart-heating] Server running on http://0.0.0.0:${PORT} (${isProd ? 'prod' : 'dev'})`);
  });
}

void startServer();
