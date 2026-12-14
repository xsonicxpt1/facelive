import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import http2 from 'node:http2';
dotenv.config();

const execFileAsync = promisify(execFile);
const MODULE_DIR = process.env.ELECTRON === '1'
  ? path.resolve(
      (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ||
      process.cwd(),
    )
  : path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.ELECTRON === '1' ? '127.0.0.1' : '0.0.0.0';

// Certificado auto-assinado para o localhost, usado so na app Electron. O
// Chrome so aceita pedidos com corpo em streaming (ReadableStream) sobre
// HTTP/2; o servidor local passa por isso a HTTPS em 127.0.0.1.
const LOCALHOST_CERT = `-----BEGIN CERTIFICATE-----
MIIDJTCCAg2gAwIBAgIUdpcHiWsgkFHmpSjBOaCMucBFy5kwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTIxNDIzNTIyNVoXDTM2MTIx
MTIzNTIyNVowFDESMBAGA1UEAwwJMTI3LjAuMC4xMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAm9TfwblS59iGJXlGYPaShu3/gIW6U3Qu8V0ACtxyr0X+
eNn1KgfcL/O+Pn860eSeqgooIibUjrwt3jvre37/zIXFMJORkeTrtYDaII2ij/1Y
xD3uJxe8cOT503YBudzIVt0QmGBZvxjoKKkk3EB81YnpjX3Y1KqKWw0KUCpjy2UY
7csWZv24dLFWzghgyaiSkTQh3VUJC1S1zysrleaQmQRBJSs6fWYIQoMSIB2gd1hO
ua2h8u1XdY5yFalt0KciZA0ysnMRBaEdHnbiKnEi4RoZP3GHvaHOD26f+Vi1rgR5
MtHW54GNMGOsoSKa7SYUg7UKz5HdKKKTrdYCvUkWdQIDAQABo28wbTAdBgNVHQ4E
FgQUOgazjFeOWrXqejRWWLB7p2Ud1n4wHwYDVR0jBBgwFoAUOgazjFeOWrXqejRW
WLB7p2Ud1n4wDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzARhwR/AAABgglsb2Nh
bGhvc3QwDQYJKoZIhvcNAQELBQADggEBACoVxsjLUwra+vQNENbPe0Fz23JpLJQB
QC17AndVjAZEM0J/4xZoEz/O9vKI2gsVXx0TcBD+JuO9sCCquPVnKoHh7GzxwEVp
TMwSFjNGsGxxmuMKZYTD3KFkoLzz8lKIjmRkG2Pl7PBnFg6PWW/PikufsnMTpJOT
rolTote3RbZD4Q/YcCNwGs2BKpwF2WHnancNhk8Vxne84L3PhMDIw10k+26M4jtG
wbFh8HYi0w6P0hqv1nk/hIr1gNFCa/Nfc1wUplwfWdHczzWsAAraFD8XzbQV4oa+
b7w53jde1VDs1mKZOeopXSS3QE0RkyrQr4T8iLhKZ0/LPtfRP1e6Qww=
-----END CERTIFICATE-----`;
const LOCALHOST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCb1N/BuVLn2IYl
eUZg9pKG7f+AhbpTdC7xXQAK3HKvRf542fUqB9wv874+fzrR5J6qCigiJtSOvC3e
O+t7fv/MhcUwk5GR5Ou1gNogjaKP/VjEPe4nF7xw5PnTdgG53MhW3RCYYFm/GOgo
qSTcQHzViemNfdjUqopbDQpQKmPLZRjtyxZm/bh0sVbOCGDJqJKRNCHdVQkLVLXP
KyuV5pCZBEElKzp9ZghCgxIgHaB3WE65raHy7Vd1jnIVqW3QpyJkDTKycxEFoR0e
duIqcSLhGhk/cYe9oc4Pbp/5WLWuBHky0dbngY0wY6yhIprtJhSDtQrPkd0oopOt
1gK9SRZ1AgMBAAECgf9Msnlu38fuVKOxzf7VuoZj4r/egfMzH/v6z8s1jUrk+Y5F
7QC9ryCweUcpe3V32Q4+osEeDf6QQg5RUyyTm+5Ku4xSXE9Jf2KD8udpHkzkkc0e
yVxt4UDeT9SmP26aDBCOsD96v/FsHNYnLRj3TsYiU76f5VDTWxy9s61fx31Wnab7
dSzc5gK/rifM+PxgcQDd7MGQaI7ADNh0aBGckBrkBRPzenTFmB1jxwJHzmAi/MTV
7X++2Ijnaa0cbT1jeQhMC3OK0wYhtRMYkj1GzuRHY0n3EFdt3A/pACqSfEWiPNCH
QP4KdhBu2oxcEAA3pWVVNGMH+mKZTXTV+lwbxCkCgYEAzL6nhfZk3p9yI5lEWxxU
xo2NWuQ5pB+Xqr4RBpHSQz0OQXmeWg6R5wXewyn5y2zcMEC0s7O5RFeTlgRSHVVk
TFQhKSbfxcjGlT5hXBporMQTHDGRaFypMW39W7q0wI3yu5kuzVk3MgFWMD1Rtw95
/jVAmqNauYezLTh69XPL1osCgYEAwteM5R8tbNXf5w3m/t9AvSpmhv7eMc4PImwE
w3SS2KDJXTCD7B103jjMIiU+8ZoAX9kUsfVcI+EiUNg+OHnQM/16xU4QHJjUBDYj
EIfPOwQUDp9xyQs6qUnzJJrG0E/LwBuHkRV+99fauvDMGB9nyyy6Fkv7X2iuRatU
jySpZv8CgYEAsdCewyxjHCkTwrD4ebxYL/x9mEN/f/dkDAh31uHL31NmTxzllsby
ldY2Sf7pj29ip5F6nlrm+uCoL3BfNFSV/+hMyGWXkDk3piQAADJ7WBgNlL3D0AQx
eNlSYVj8ZAKjnaOCzxq9YfNhPBH1JuwNAeaTzfky8NBWn15fA07m59MCgYEAmjNz
e6XYEomVoUw8Y7wWhV94MyCkgzA8hBaPEo1A5pchplIOJiEN7A1xaRinHxitcS3h
lhHEMVUtDmSFobauU2cp8dsdHzTInuiliaCiHmfU49nGeMEdVPuEpZSlAhoU+94N
xYIIsWew4UBPlkvMnlywjZLmx5SWT+cPjhYKx8sCgYBtkYvtkuiLta1bn6Ba45/j
kOsH9OAVWCpdn2m/7sYHGQuylDhBSWfasFKBAlqKWaK+EDFWpWp1ga6nUxCZXHd+
jP8P4ViI+/BO9pRjZR3uZ/32CJtjMegD1aOTy6dwHXzCGT0It5z4oLdW1njdPJct
sN+nvrIgjqAzx/sUNlCp+A==
-----END PRIVATE KEY-----`;

const RESOLUTIONS: Record<
  string,
  { width: number; height: number; fps: number; bitrate: number; gop: number; font: number }
> = {
  '720p 30fps (2500 kbps)': { width: 1280, height: 720, fps: 30, bitrate: 2500, gop: 60, font: 34 },
  '720p 60fps (3500 kbps)': { width: 1280, height: 720, fps: 60, bitrate: 3500, gop: 120, font: 34 },
  '1080p 60fps (4500 kbps)': { width: 1920, height: 1080, fps: 60, bitrate: 4500, gop: 120, font: 46 },
};

const ENCODER_CODECS: Record<string, string> = {
  'NVIDIA NVENC (h264_nvenc)': 'h264_nvenc',
  'AMD AMF (h264_amf)': 'h264_amf',
  'CPU (libx264)': 'libx264',
};

const RTMPS_BASE = (
  process.env.FBLIVE_RTMPS_BASE || 'rtmps://live-api-s.facebook.com:443/rtmp'
).replace(/\/+$/, '');
const GRAPH_BASE = (process.env.GRAPH_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');
const LIVE_KEY_RE = /^[A-Za-z0-9._~-]{8,300}$/;
const GRAPH_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const encoderProbeCache = new Map<string, boolean>();
let activeLive: ChildProcessWithoutNullStreams | null = null;

// Ultimo pedido de envio de live. Serve para o painel explicar uma falha sem
// adivinhar: se o pedido chegou ao servidor e se o FFmpeg arrancou.
interface LastStreamAttempt {
  status: 'recebido' | 'recusado' | 'a-enviar' | 'fechado';
  receivedAt: number;
  ffmpegAt: number | null;
  endedAt: number | null;
  endCode: number | null;
  clientAborted: boolean;
  reason: string;
  keyLength: number;
}
let lastStream: LastStreamAttempt | null = null;

function startStreamAttempt(keyLength: number): LastStreamAttempt {
  lastStream = {
    status: 'recebido',
    receivedAt: Date.now(),
    ffmpegAt: null,
    endedAt: null,
    endCode: null,
    clientAborted: false,
    reason: '',
    keyLength,
  };
  return lastStream;
}

function recusarStream(diagnostico: LastStreamAttempt, error: string): void {
  diagnostico.status = 'recusado';
  diagnostico.reason = error;
}

function ffmpegBinary(): string {
  if (process.env.FFMPEG) {
    return process.env.FFMPEG;
  }
  if (process.env.ELECTRON === '1') {
    const bundled = path.join(MODULE_DIR, 'ffmpeg.exe');
    if (fs.existsSync(bundled)) {
      return bundled;
    }
  }
  return 'ffmpeg';
}

async function encoderAvailable(codec: string): Promise<boolean> {
  if (codec === 'libx264') {
    return true;
  }
  const cached = encoderProbeCache.get(codec);
  if (cached !== undefined) {
    return cached;
  }
  try {
    await execFileAsync(
      ffmpegBinary(),
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=640x360:r=30',
        '-frames:v',
        '1',
        '-c:v',
        codec,
        '-f',
        'null',
        '-',
      ],
      { timeout: 12000 },
    );
    encoderProbeCache.set(codec, true);
    return true;
  } catch {
    encoderProbeCache.set(codec, false);
    return false;
  }
}

// Ficheiro MP4 da live, na pasta de videos do utilizador. Os editores abrem
// MP4; o WebM do painel nao serve para editar.
function liveRecordFile(): string {
  const base =
    (process.env.FBLIVE_RECORD_DIR || '').trim() || path.join(os.homedir(), 'Videos');
  let dir = base;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // Sem permissao para a pasta dos videos: grava ao lado da app.
    dir = process.cwd();
  }
  const dois = (n: number) => String(n).padStart(2, '0');
  const agora = new Date();
  const nome = `FB Live ${agora.getFullYear()}-${dois(agora.getMonth() + 1)}-${dois(
    agora.getDate(),
  )} ${dois(agora.getHours())}-${dois(agora.getMinutes())}-${dois(agora.getSeconds())}.mp4`;
  return path.join(dir, nome);
}

function buildLiveArgs(
  key: string,
  profile: { fps: number; bitrate: number; gop: number },
  codec: string,
  recordFile?: string | null,
): string[] {
  const args = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-fflags',
    '+genpts',
    '-i',
    'pipe:0',
    '-max_muxing_queue_size',
    '1024',
  ];

  if (codec === 'h264_nvenc') {
    // Preset rapido e sem atraso: mais fluido em jogos.
    args.push('-c:v', 'h264_nvenc', '-preset', 'p2', '-tune', 'll');
  } else if (codec === 'h264_amf') {
    args.push('-c:v', 'h264_amf', '-quality', 'speed');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency');
  }

  args.push(
    '-b:v',
    `${profile.bitrate}k`,
    '-maxrate',
    `${profile.bitrate}k`,
    '-bufsize',
    `${profile.bitrate * 2}k`,
    '-pix_fmt',
    'yuv420p',
    '-g',
    String(profile.gop),
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ar',
    '48000',
    '-ac',
    '2',
  );

  if (!recordFile) {
    args.push(
      '-f',
      'flv',
      // Envia cada bloco logo que fica pronto, em vez de juntar em memoria.
      '-flush_packets',
      '1',
      '-flvflags',
      'no_duration_filesize',
      `${RTMPS_BASE}/${key}`,
    );
    return args;
  }

  // Uma so codificacao, dois destinos: o Facebook e o ficheiro MP4.
  // O tee manda os mesmos dados para os dois. Se o ficheiro falhar, a live
  // continua (onfail=ignore).
  const destinos = [
    `[f=flv:flush_packets=1:flvflags=no_duration_filesize]${RTMPS_BASE}/${key}`,
    `[f=mp4:movflags=+faststart:onfail=ignore]${recordFile}`,
  ];
  args.push('-map', '0:v', '-map', '0:a', '-f', 'tee', destinos.join('|'));

  return args;
}

const WEBCAM_POSITIONS: Record<string, [string, string]> = {
  'Canto Inferior Direito': ['W-w-40', 'H-h-40'],
  'Canto Inferior Esquerdo': ['40', 'H-h-40'],
  'Canto Superior Direito': ['W-w-40', '40'],
  'Canto Superior Esquerdo': ['40', '40'],
};

interface HealthInfo {
  ok: boolean;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  azmqSupported: boolean;
  runtime: string;
}

let cachedHealth: HealthInfo | null = null;

async function checkServerFfmpeg(): Promise<HealthInfo> {
  if (cachedHealth) {
    return cachedHealth;
  }
  let ffmpegAvailable = false;
  let ffmpegVersion: string | null = null;
  let azmqSupported = false;

  try {
    const { stdout } = await execFileAsync(ffmpegBinary(), ['-hide_banner', '-version'], {
      timeout: 5000,
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() || '';
    if (firstLine.toLowerCase().includes('ffmpeg version')) {
      ffmpegAvailable = true;
      ffmpegVersion = firstLine.slice(0, 120);
    }
  } catch {
    ffmpegAvailable = false;
  }

  if (ffmpegAvailable) {
    try {
      const { stdout } = await execFileAsync(
        ffmpegBinary(),
        ['-hide_banner', '-h', 'filter=azmq'],
        { timeout: 5000 },
      );
      azmqSupported = stdout.includes('azmq') && stdout.includes('bind_address');
    } catch {
      azmqSupported = false;
    }
  }

  cachedHealth = {
    ok: true,
    ffmpegAvailable,
    ffmpegVersion,
    azmqSupported,
    runtime: 'Node.js + WebRTC/Canvas',
  };
  return cachedHealth;
}

interface GraphErrorPayload {
  error?: {
    message?: string;
    code?: number;
  };
}

async function fetchGraph(
  version: string,
  graphPath: string,
  params: Record<string, string>,
  token: string,
  endpointKey: string,
  broken: Set<string>,
): Promise<{
  data: Record<string, unknown> | null;
  tokenError: boolean;
  lastError: string;
  brokenReason?: string;
  okRead: boolean;
}> {
  if (!token || broken.has(endpointKey)) {
    return { data: null, tokenError: false, lastError: '', okRead: false };
  }

  const cleanVersion = (version || 'v21.0').trim().replace(/^\/+|\/+$/g, '');
  const cleanPath = graphPath.replace(/^\/+/, '');
  const search = new URLSearchParams({ ...params, access_token: token });
  const url = `${GRAPH_BASE}/${cleanVersion}/${cleanPath}?${search.toString()}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (resp.status === 200) {
      const json = (await resp.json()) as Record<string, unknown>;
      return { data: json, tokenError: false, lastError: '', okRead: true };
    }

    let errObj: { message?: string; code?: number } = {};
    let rawText = '';
    try {
      const parsed = (await resp.json()) as GraphErrorPayload;
      errObj = parsed.error || {};
    } catch {
      rawText = await resp.text().catch(() => '');
    }

    const message = String(errObj.message || rawText.slice(0, 200) || `HTTP ${resp.status}`);
    const code = typeof errObj.code === 'number' ? errObj.code : 0;

    if (resp.status === 401 || [102, 190, 463, 467].includes(code)) {
      return {
        data: null,
        tokenError: true,
        lastError: 'Token inválido ou expirado.',
        okRead: false,
      };
    }

    if ([400, 403, 404].includes(resp.status)) {
      broken.add(endpointKey);
      return {
        data: null,
        tokenError: false,
        lastError: '',
        brokenReason: `[API] ${endpointKey} indisponível (${resp.status}): ${message}`,
        okRead: false,
      };
    }

    return {
      data: null,
      tokenError: false,
      lastError: `${endpointKey} HTTP ${resp.status}: ${message}`,
      okRead: false,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      data: null,
      tokenError: false,
      lastError: `Falha de rede (${endpointKey}): ${detail}`,
      okRead: false,
    };
  }
}

async function graphRequest(
  version: string,
  graphPath: string,
  params: Record<string, string>,
  token: string,
  method: 'GET' | 'POST',
): Promise<{
  data: Record<string, unknown> | null;
  tokenError: boolean;
  error: string;
  errorCode: number;
}> {
  const cleanVersion = (version || 'v27.0').trim().replace(/^\/+|\/+$/g, '');
  const cleanPath = graphPath.replace(/^\/+/, '');
  const search = new URLSearchParams({ ...params, access_token: token });
  const url = `${GRAPH_BASE}/${cleanVersion}/${cleanPath}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const resp = await fetch(method === 'GET' ? `${url}?${search.toString()}` : url, {
      method,
      headers:
        method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined,
      body: method === 'POST' ? search.toString() : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const text = await resp.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // A resposta nao era JSON.
    }

    const graphError = (json.error || null) as {
      message?: string;
      code?: number;
      error_user_title?: string;
      error_user_msg?: string;
    } | null;

    if (resp.ok && !graphError) {
      return { data: json, tokenError: false, error: '', errorCode: 0 };
    }

    const code = Number(graphError?.code || 0);
    const rawMessage = String(
      graphError?.error_user_msg || graphError?.message || text.slice(0, 300) || `HTTP ${resp.status}`,
    ).split(token).join('***');

    if (resp.status === 401 || [102, 190, 463, 467].includes(code)) {
      return { data: null, tokenError: true, error: 'Token invalido ou expirado.', errorCode: code };
    }

    const prefix = graphError?.error_user_title ? `${graphError.error_user_title}: ` : '';
    return { data: null, tokenError: false, error: `${prefix}${rawMessage}`, errorCode: code };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { data: null, tokenError: false, error: `Falha de rede: ${detail}`, errorCode: 0 };
  }
}

async function createAppServer(): Promise<void> {
  const app = express();

  app.get('/api/health', async (_req: Request, res: Response) => {
    const health = await checkServerFfmpeg();
    // O ultimo pedido de envio vai junto: o painel explica uma falha com dados.
    res.json({ ...health, lastStream });
  });

  // Upload speed test endpoint (measures real browser -> server upload throughput)
  app.post('/api/upload-test', (req: Request, res: Response) => {
    let bytes = 0;
    const started = Date.now();
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
    });
    req.on('end', () => {
      const elapsedMs = Math.max(1, Date.now() - started);
      res.json({ ok: true, bytes, elapsedMs });
    });
    req.on('error', () => {
      res.status(400).json({ ok: false, error: 'Erro ao ler upload de teste.' });
    });
  });

  // Envio real para o Facebook: o painel envia WebM por este pedido e o FFmpeg
  // publica em RTMPS. A resposta e NDJSON (starting, log, end) para o painel
  // mostrar o estado e os erros sem esperar pelo fim da live.
  app.post('/api/live/stream', async (req: Request, res: Response) => {
    // Regista a chegada do pedido antes de qualquer validacao. Assim o painel
    // sabe se a falha foi no browser ou no servidor.
    const diagnostico = startStreamAttempt(String(req.query.key || '').trim().length);

    const key = String(req.query.key || '').trim();
    if (!LIVE_KEY_RE.test(key)) {
      recusarStream(diagnostico, 'Stream Key invalida.');
      res.status(400).json({ ok: false, error: 'Stream Key invalida.' });
      return;
    }
    if (activeLive) {
      recusarStream(diagnostico, 'Ja existe uma transmissao ativa.');
      res.status(409).json({ ok: false, error: 'Ja existe uma transmissao ativa.' });
      return;
    }

    const health = await checkServerFfmpeg();
    if (!health.ffmpegAvailable) {
      recusarStream(diagnostico, 'FFmpeg nao encontrado.');
      res.status(503).json({
        ok: false,
        error: 'FFmpeg nao encontrado. O envio RTMPS precisa do FFmpeg.',
      });
      return;
    }

    const resolutionKey = String(req.query.resolution || '');
    const profile = RESOLUTIONS[resolutionKey] || RESOLUTIONS['720p 60fps (3500 kbps)'];
    const requested = ENCODER_CODECS[String(req.query.encoder || '')] || 'libx264';
    const codec = (await encoderAvailable(requested)) ? requested : 'libx264';

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders();

    const send = (payload: Record<string, unknown>) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`${JSON.stringify(payload)}\n`);
    };

    // A mesma codificacao vai para o Facebook e para o ficheiro MP4.
    const recordFile = liveRecordFile();

    send({
      type: 'starting',
      encoder: codec,
      fallback: codec !== requested,
      resolution: resolutionKey || '720p 60fps (3500 kbps)',
      // Endereco RTMPS usado. A Stream Key vai depois dele.
      server: RTMPS_BASE,
      // Onde fica o ficheiro da live. O painel mostra o caminho na consola.
      record: recordFile,
    });

    const ff = spawn(ffmpegBinary(), buildLiveArgs(key, profile, codec, recordFile), {
      windowsHide: true,
    });
    diagnostico.ffmpegAt = Date.now();
    diagnostico.status = 'a-enviar';
    activeLive = ff;
    ff.stdout.resume();
    ff.stdin.on('error', () => {
      // O FFmpeg pode fechar o stdin antes do pedido terminar.
    });

    let stderrBuf = '';
    let finished = false;

    const cleanLine = (line: string) => line.split(key).join('***').trim();
    const emitLine = (line: string) => {
      const text = cleanLine(line);
      if (!text) return;
      send({
        type: 'log',
        level: /error|failed|invalid|unable/i.test(text) ? 'error' : 'warning',
        message: text.slice(0, 300),
      });
    };

    const finish = (ok: boolean, detail?: string) => {
      if (finished) return;
      finished = true;
      diagnostico.status = 'fechado';
      diagnostico.endedAt = Date.now();
      if (!ok) {
        diagnostico.reason = detail || 'O FFmpeg terminou.';
      }
      if (activeLive === ff) {
        activeLive = null;
      }
      if (stderrBuf) {
        emitLine(stderrBuf);
        stderrBuf = '';
      }
      // Sem imagem nao ha video: nao deixa um MP4 vazio na pasta.
      if (!ok) {
        try {
          if (fs.existsSync(recordFile) && fs.statSync(recordFile).size < 1024) {
            fs.unlinkSync(recordFile);
          }
        } catch {
          // ignore
        }
      }
      // O codigo do FFmpeg vai no fim: o painel mostra-o no resumo da live.
      send(
        ok
          ? { type: 'end', ok: true, code: diagnostico.endCode }
          : {
              type: 'end',
              ok: false,
              error: detail || 'O FFmpeg terminou.',
              code: diagnostico.endCode,
            },
      );
      res.end();
    };

    ff.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString();
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() || '';
      lines.forEach(emitLine);
    });

    ff.on('error', (err) => {
      finish(false, `Nao foi possivel iniciar o FFmpeg: ${err.message}`);
    });

    ff.on('close', (code) => {
      diagnostico.endCode = code;
      if (code === 0) {
        finish(true);
      } else {
        finish(false, `O FFmpeg terminou com codigo ${code}.`);
      }
    });

    req.pipe(ff.stdin);

    // Se o painel perder a ligacao, fecha o FFmpeg depressa para a primeira
    // tentativa de reconexao (2 s) nao encontrar a live antiga ativa.
    req.on('aborted', () => {
      diagnostico.clientAborted = true;
      ff.stdin.end();
      setTimeout(() => {
        if (activeLive === ff) {
          ff.kill('SIGKILL');
        }
      }, 1500);
    });

    res.on('close', () => {
      if (!finished) {
        diagnostico.clientAborted = true;
        ff.stdin.end();
        setTimeout(() => {
          if (activeLive === ff) {
            ff.kill('SIGKILL');
          }
        }, 1500);
      }
    });
  });

  app.use(express.json({ limit: '1mb' }));

  // Valida a live antes de abrir o corpo em streaming. Assim os erros
  // (FFmpeg, chave, live ja ativa) chegam depressa e a reconexao pode tentar
  // outra vez sem ficar presa.
  app.post('/api/live/prepare', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { key?: string; resolution?: string; encoder?: string };
    const key = String(body.key || '').trim();
    if (!LIVE_KEY_RE.test(key)) {
      res.status(400).json({ ok: false, error: 'Stream Key invalida.' });
      return;
    }
    if (activeLive) {
      res.status(409).json({ ok: false, error: 'Ja existe uma transmissao ativa.' });
      return;
    }

    const health = await checkServerFfmpeg();
    if (!health.ffmpegAvailable) {
      res.status(503).json({
        ok: false,
        error: 'FFmpeg nao encontrado. O envio RTMPS precisa do FFmpeg.',
      });
      return;
    }

    const resolutionKey = String(body.resolution || '');
    const requested = ENCODER_CODECS[String(body.encoder || '')] || 'libx264';
    const codec = (await encoderAvailable(requested)) ? requested : 'libx264';
    res.json({
      ok: true,
      encoder: codec,
      fallback: codec !== requested,
      resolution: resolutionKey || '720p 60fps (3500 kbps)',
    });
  });

  // Server-side proxy for Facebook Graph API polling
  app.post('/api/graph/poll', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      accessToken?: string;
      liveVideoId?: string;
      pageId?: string;
      graphVersion?: string;
      brokenEndpoints?: string[];
      alerts?: {
        followers?: boolean;
        supporters?: boolean;
        stars?: boolean;
        engagement?: boolean;
      };
    };

    const accessToken = String(body.accessToken || '').trim();
    const liveVideoId = String(body.liveVideoId || '').trim();
    let pageId = String(body.pageId || '').trim();
    const graphVersion = String(body.graphVersion || 'v21.0').trim();
    const broken = new Set<string>(Array.isArray(body.brokenEndpoints) ? body.brokenEndpoints : []);
    const alerts = body.alerts || {};

    if (!accessToken || !liveVideoId) {
      res.status(400).json({
        ok: false,
        tokenError: false,
        lastError: 'Access Token ou Live Video ID em falta.',
      });
      return;
    }

    let tokenError = false;
    let lastError = '';
    let anyOkRead = false;
    let detectedPageId = pageId;
    let pageName = '';
    const logs: Array<{ message: string; level: 'info' | 'warning' | 'error' }> = [];

    const recordResult = (result: Awaited<ReturnType<typeof fetchGraph>>) => {
      if (result.okRead) anyOkRead = true;
      if (result.tokenError) tokenError = true;
      if (result.lastError) lastError = result.lastError;
      if (result.brokenReason) logs.push({ message: result.brokenReason, level: 'warning' });
    };

    // 1. Auto-detect Page ID if empty
    if (!pageId) {
      const fromRes = await fetchGraph(
        graphVersion,
        liveVideoId,
        { fields: 'from{id,name}' },
        accessToken,
        'video_from',
        broken,
      );
      recordResult(fromRes);
      const fromObj = (fromRes.data?.from as { id?: string; name?: string } | undefined) || undefined;
      if (fromObj?.id) {
        pageId = String(fromObj.id);
        detectedPageId = pageId;
        pageName = String(fromObj.name || pageId);
      }
    }

    // 2. Followers
    let followersCount: number | null = null;
    if (alerts.followers !== false && pageId && !tokenError) {
      const folRes = await fetchGraph(
        graphVersion,
        pageId,
        { fields: 'followers_count' },
        accessToken,
        'followers',
        broken,
      );
      recordResult(folRes);
      if (folRes.data && 'followers_count' in folRes.data) {
        followersCount = Number(folRes.data.followers_count || 0);
      }
    }

    // 3. Shares
    let sharesCount: number | null = null;
    if (alerts.engagement !== false && !tokenError) {
      const sharesRes = await fetchGraph(
        graphVersion,
        liveVideoId,
        { fields: 'shares' },
        accessToken,
        'shares',
        broken,
      );
      recordResult(sharesRes);
      const sharesObj = sharesRes.data?.shares as { count?: number } | undefined;
      if (sharesObj && typeof sharesObj.count === 'number') {
        sharesCount = sharesObj.count;
      } else if (sharesRes.data && 'shares' in sharesRes.data) {
        sharesCount = Number(sharesObj?.count || 0);
      }
    }

    // 4. Reactions
    let reactions: Array<{ id: string; name: string; type: string }> = [];
    if (alerts.engagement !== false && !tokenError) {
      const reactRes = await fetchGraph(
        graphVersion,
        `${liveVideoId}/reactions`,
        { fields: 'id,type,name', limit: '50' },
        accessToken,
        'reactions',
        broken,
      );
      recordResult(reactRes);
      const list = Array.isArray(reactRes.data?.data) ? reactRes.data.data : [];
      reactions = list.map((item: Record<string, unknown>) => ({
        id: String(item.id || ''),
        name: String(item.name || 'Alguém'),
        type: String(item.type || 'LIKE'),
      }));
    }

    // 5. Comments
    let comments: Array<{ id: string; author: string; message: string }> = [];
    if (!tokenError) {
      const commRes = await fetchGraph(
        graphVersion,
        `${liveVideoId}/comments`,
        { fields: 'id,from{name},message,created_time', limit: '50' },
        accessToken,
        'comments',
        broken,
      );
      recordResult(commRes);
      const list = Array.isArray(commRes.data?.data) ? commRes.data.data : [];
      comments = list.map((item: Record<string, unknown>) => {
        const from = (item.from as { name?: string } | undefined) || {};
        return {
          id: String(item.id || ''),
          author: String(from.name || 'Alguém'),
          message: String(item.message || '').trim(),
        };
      });
    }

    // 6. Stars
    let stars: Array<{ id: string; author: string; value: number }> = [];
    if (alerts.stars !== false && !tokenError) {
      const starsRes = await fetchGraph(
        graphVersion,
        `${liveVideoId}/stars`,
        { fields: 'id,from{name},value', limit: '25' },
        accessToken,
        'stars',
        broken,
      );
      recordResult(starsRes);
      const list = Array.isArray(starsRes.data?.data) ? starsRes.data.data : [];
      stars = list.map((item: Record<string, unknown>) => {
        const from = (item.from as { name?: string } | undefined) || {};
        return {
          id: String(item.id || ''),
          author: String(from.name || 'Alguém'),
          value: Number(item.value || 1),
        };
      });
    }

    // 7. Supporters
    let supporters: Array<{ id: string; name: string }> = [];
    if (alerts.supporters !== false && pageId && !tokenError) {
      const supRes = await fetchGraph(
        graphVersion,
        `${pageId}/subscribers`,
        { fields: 'id,name', limit: '25' },
        accessToken,
        'supporters',
        broken,
      );
      recordResult(supRes);
      const list = Array.isArray(supRes.data?.data) ? supRes.data.data : [];
      supporters = list.map((item: Record<string, unknown>) => ({
        id: String(item.id || ''),
        name: String(item.name || 'Alguém'),
      }));
    }

    res.json({
      ok: anyOkRead,
      tokenError,
      lastError,
      detectedPageId,
      pageName,
      brokenEndpoints: Array.from(broken),
      logs,
      followersCount,
      sharesCount,
      reactions,
      comments,
      stars,
      supporters,
    });
  });

  // Cria uma live no perfil ou na Pagina e devolve a Stream Key e o ID.
  app.post('/api/graph/live/create', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      accessToken?: string;
      pageId?: string;
      graphVersion?: string;
      title?: string;
    };
    const accessToken = String(body.accessToken || '').trim();
    const pageId = String(body.pageId || '').trim();
    const graphVersion = String(body.graphVersion || 'v27.0').trim();
    const title = String(body.title || '').trim().slice(0, 200) || 'FB Live Streamer';

    if (!accessToken) {
      res.status(400).json({ ok: false, error: 'Access Token em falta.' });
      return;
    }
    if (pageId && !GRAPH_ID_RE.test(pageId)) {
      res.status(400).json({ ok: false, error: 'Page ID invalido.' });
      return;
    }

    const target = pageId || 'me';
    const result = await graphRequest(
      graphVersion,
      `${target}/live_videos`,
      { status: 'LIVE_NOW', title },
      accessToken,
      'POST',
    );

    if (!result.data) {
      res.status(result.tokenError ? 401 : 502).json({
        ok: false,
        tokenError: result.tokenError,
        error: result.error,
        errorCode: result.errorCode,
      });
      return;
    }

    const liveVideoId = String(result.data.id || '');
    const streamUrl = String(result.data.secure_stream_url || result.data.stream_url || '');
    const keyMatch = streamUrl.match(/\/rtmp\/([^/?#]+)/);
    let streamKey = keyMatch ? keyMatch[1] : '';
    if (streamKey) {
      try {
        streamKey = decodeURIComponent(streamKey);
      } catch {
        // Usa a chave como veio.
      }
    }

    if (!liveVideoId || !streamKey) {
      res.status(502).json({
        ok: false,
        liveVideoId,
        error: 'A API criou a live, mas nao devolveu a Stream Key. Veja o Live Producer.',
      });
      return;
    }

    res.json({
      ok: true,
      liveVideoId,
      streamKey,
      streamUrl,
      permalinkUrl: String(result.data.permalink_url || ''),
      status: String(result.data.status || 'LIVE_NOW'),
      title,
    });
  });

  // Le o estado da live no Facebook.
  app.post('/api/graph/live/status', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      accessToken?: string;
      liveVideoId?: string;
      graphVersion?: string;
    };
    const accessToken = String(body.accessToken || '').trim();
    const liveVideoId = String(body.liveVideoId || '').trim();
    const graphVersion = String(body.graphVersion || 'v27.0').trim();

    if (!accessToken || !liveVideoId) {
      res.status(400).json({ ok: false, error: 'Access Token ou Live Video ID em falta.' });
      return;
    }
    if (!GRAPH_ID_RE.test(liveVideoId)) {
      res.status(400).json({ ok: false, error: 'Live Video ID invalido.' });
      return;
    }

    const result = await graphRequest(
      graphVersion,
      liveVideoId,
      { fields: 'status,title,permalink_url,creation_time' },
      accessToken,
      'GET',
    );

    if (!result.data) {
      res.status(result.tokenError ? 401 : 502).json({
        ok: false,
        tokenError: result.tokenError,
        error: result.error,
      });
      return;
    }

    const rawStatus = result.data.status;
    let status = '';
    if (typeof rawStatus === 'string') {
      status = rawStatus;
    } else if (rawStatus && typeof rawStatus === 'object' && 'value' in rawStatus) {
      status = String((rawStatus as { value?: unknown }).value || '');
    }

    res.json({
      ok: true,
      liveVideoId,
      status,
      title: String(result.data.title || ''),
      permalinkUrl: String(result.data.permalink_url || ''),
    });
  });

  // Encerra a live no Facebook.
  app.post('/api/graph/live/end', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      accessToken?: string;
      liveVideoId?: string;
      graphVersion?: string;
    };
    const accessToken = String(body.accessToken || '').trim();
    const liveVideoId = String(body.liveVideoId || '').trim();
    const graphVersion = String(body.graphVersion || 'v27.0').trim();

    if (!accessToken || !liveVideoId) {
      res.status(400).json({ ok: false, error: 'Access Token ou Live Video ID em falta.' });
      return;
    }
    if (!GRAPH_ID_RE.test(liveVideoId)) {
      res.status(400).json({ ok: false, error: 'Live Video ID invalido.' });
      return;
    }

    const result = await graphRequest(
      graphVersion,
      liveVideoId,
      { end_live_video: 'true' },
      accessToken,
      'POST',
    );

    if (!result.data) {
      res.status(result.tokenError ? 401 : 502).json({
        ok: false,
        tokenError: result.tokenError,
        error: result.error,
      });
      return;
    }

    res.json({
      ok: true,
      liveVideoId,
      status: String(result.data.status || 'LIVE_STOPPED'),
    });
  });

  // Builds the equivalent masked FFmpeg CLI command for diagnostics/reference
  app.post('/api/ffmpeg/command', (req: Request, res: Response) => {
    const cfg = (req.body || {}) as Record<string, unknown>;
    const resolutionKey = String(cfg.resolution || '720p 60fps (3500 kbps)');
    const profile = RESOLUTIONS[resolutionKey] || RESOLUTIONS['720p 60fps (3500 kbps)'];
    const encoderName = String(cfg.encoder || 'NVIDIA NVENC (h264_nvenc)');
    const codec = ENCODER_CODECS[encoderName] || 'libx264';
    const posKey = String(cfg.webcam_position || 'Canto Inferior Direito');
    const [posX, posY] = WEBCAM_POSITIONS[posKey] || WEBCAM_POSITIONS['Canto Inferior Direito'];
    const webcamEnabled = Boolean(cfg.webcam_enabled) && Boolean(cfg.webcam_device);
    const overlayEnabled = Boolean(cfg.overlay_enabled) && Boolean(cfg.overlay_name);
    const overlayName = String(cfg.overlay_name || 'overlay.png');
    const alertBottom = String(cfg.alert_position || '') === 'Fundo Centro';
    const mic = String(cfg.mic_device || '').trim();
    const desktop = String(cfg.desktop_device || '').trim();
    const outputMode = String(cfg.output_mode || 'live');
    const outputFile = String(cfg.output_file || 'teste_stream.mkv');

    const parts: string[] = [
      'ffmpeg',
      '-hide_banner',
      '-loglevel',
      'info',
      '-y',
      '-progress',
      'pipe:1',
    ];

    const filters: string[] = [
      `ddagrab=output_idx=0:framerate=${profile.fps}:draw_mouse=1,hwdownload,format=bgra,scale=${profile.width}:${profile.height}:force_original_aspect_ratio=decrease:flags=fast_bilinear,pad=${profile.width}:${profile.height}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p[vbase]`,
    ];

    let idx = 0;
    if (mic) {
      parts.push('-f', 'dshow', '-i', `"audio=${mic}"`);
      idx++;
    }
    if (desktop && desktop !== mic) {
      parts.push('-f', 'dshow', '-i', `"audio=${desktop}"`);
      idx++;
    }
    let currentVideo = '[vbase]';
    if (webcamEnabled) {
      const camW = Math.round(profile.width * (Number(cfg.webcam_scale) || 0.25));
      const camH = Math.round((camW * 9) / 16);
      parts.push('-f', 'dshow', '-i', `"video=${String(cfg.webcam_device)}"`);
      filters.push(`[${idx}:v]fps=${profile.fps},scale=${camW}:${camH}:flags=fast_bilinear,setsar=1[webcam]`);
      filters.push(`${currentVideo}[webcam]overlay=x=${posX}:y=${posY}:shortest=1:eof_action=repeat[vover]`);
      currentVideo = '[vover]';
      idx++;
    }
    if (overlayEnabled) {
      parts.push('-i', `"${overlayName}"`);
      filters.push(`[${idx}:v]scale=${profile.width}:${profile.height}:force_original_aspect_ratio=decrease[ovimg]`);
      filters.push(`${currentVideo}[ovimg]overlay=0:0[vscene]`);
      currentVideo = '[vscene]';
    }

    const yExpr = alertBottom ? 'h-text_h-48+700*not(text_h)' : '48-700*not(text_h)';
    filters.push(
      `${currentVideo}drawtext=textfile='alerta_atual.txt':reload=1:fontsize=${profile.font}:fontcolor=white:box=1:boxcolor=0x111111@0.62:x=(w-text_w)/2:y=${yExpr}[vout]`,
    );

    parts.push('-filter_complex', `"${filters.join(';')}"`, '-map', '[vout]');
    parts.push('-c:v', codec, '-b:v', `${profile.bitrate}k`, '-g', String(profile.gop), '-pix_fmt', 'yuv420p');
    parts.push('-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2');

    if (outputMode === 'file') {
      parts.push('-f', 'matroska', `"${outputFile}"`);
    } else {
      parts.push('-flvflags', 'no_duration_filesize', '-f', 'flv', 'rtmps://live-api-s.facebook.com:443/rtmp/***');
    }

    res.json({ command: parts.join(' ') });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(MODULE_DIR, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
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

  const usarHttps = process.env.ELECTRON === '1';
  let server: any;
  if (usarHttps) {
    server = http2.createSecureServer(
      {
        key: LOCALHOST_KEY,
        cert: LOCALHOST_CERT,
        allowHTTP1: true,
      },
      app as any,
    );
    server.listen(PORT, HOST, () => {
      console.log(`FB Live Streamer server listening on https://${HOST}:${PORT}`);
    });
  } else {
    server = app.listen(PORT, HOST, () => {
      console.log(`FB Live Streamer server listening on http://${HOST}:${PORT}`);
    });
  }
  // A live fica horas no mesmo pedido HTTP. Sem isto, o Node fecha o pedido aos 5 min.
  if (server && 'requestTimeout' in server) {
    server.requestTimeout = 0;
  }
  if (server && 'headersTimeout' in server) {
    server.headersTimeout = 60_000;
  }
}

export { createAppServer };

if (process.env.ELECTRON !== '1') {
  createAppServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
