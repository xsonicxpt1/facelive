import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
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


const RESOLUTIONS: Record<
  string,
  { width: number; height: number; fps: number; bitrate: number; gop: number; font: number }
> = {
  '720p 30fps (2500 kbps)': { width: 1280, height: 720, fps: 30, bitrate: 2500, gop: 60, font: 34 },
  '720p 60fps (3500 kbps)': { width: 1280, height: 720, fps: 60, bitrate: 3500, gop: 120, font: 34 },
  '1080p 30fps (4000 kbps)': { width: 1920, height: 1080, fps: 30, bitrate: 4000, gop: 60, font: 46 },
  '1080p 60fps (4500 kbps)': { width: 1920, height: 1080, fps: 60, bitrate: 4500, gop: 120, font: 46 },
};

const ENCODER_CODECS: Record<string, string> = {
  'Automatico (NVENC, AMF, QSV, CPU)': 'auto',
  'NVIDIA NVENC (h264_nvenc)': 'h264_nvenc',
  'AMD AMF (h264_amf)': 'h264_amf',
  'Intel QuickSync (h264_qsv)': 'h264_qsv',
  'CPU (libx264)': 'libx264',
};

// Ordem da escolha automatica: hardware por esta ordem, CPU no fim.
const ENCODERS_HARDWARE = ['h264_nvenc', 'h264_amf', 'h264_qsv'];
const ORDEM_AUTO = [...ENCODERS_HARDWARE, 'libx264'];

// Codificador pedido pelo painel. Sem valor ou desconhecido: automatico.
function codecPedido(valor: unknown): string {
  return ENCODER_CODECS[String(valor || '')] || 'auto';
}

const RTMPS_BASE = (
  process.env.FBLIVE_RTMPS_BASE || 'rtmps://live-api-s.facebook.com:443/rtmp'
).replace(/\/+$/, '');
const GRAPH_BASE = (process.env.GRAPH_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');
const LIVE_KEY_RE = /^[A-Za-z0-9._~-]{8,300}$/;
const GRAPH_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const ENCODER_TEST_TIMEOUT_MS = 8000;
// Um teste recente serve para o arranque e para a reconexao. Passado este
// tempo, a proxima live volta a testar o caminho real do codificador.
const ENCODER_TEST_TTL_MS = 60_000;
const ENCODER_TEST_FAIL_TTL_MS = 5 * 60_000;
// Cache em disco dos testes de encoder: uma live seguinte, ou a app depois de
// fechar, aproveita o resultado e nao volta a correr o FFmpeg de teste. Um
// sucesso vale uma semana; uma falha vale um dia, para um driver novo ou
// outra maquina voltar a ser testada.
const ENCODER_DISK_TTL_OK_MS = 7 * 24 * 60 * 60_000;
const ENCODER_DISK_TTL_FAIL_MS = 24 * 60 * 60_000;

interface EncoderProfile {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  gop: number;
}

interface EncoderTestResult {
  ok: boolean;
  ms: number;
  error: string;
  at: number;
}

interface ResolvedEncoder {
  codec: string;
  requested: string;
  fallback: boolean;
  testMs: number;
  error: string;
}

// Resultado do teste real por codificador e perfil. Um codificador que falhe
// a meio de uma live fica marcado em encoderRuntimeFailures e as ligacoes
// seguintes usam CPU sem esperar por outro teste.
const encoderProbeCache = new Map<string, EncoderTestResult>();
const encoderRuntimeFailures = new Set<string>();

// Pasta de dados da app: o processo principal passa userData em
// FBLIVE_USER_DATA. Sem ela (modo web no Windows), usa a pasta de dados do
// Windows; noutros sistemas, uma pasta temporaria.
function pastaDeDados(): string {
  const doAmbiente = (process.env.FBLIVE_USER_DATA || '').trim();
  if (doAmbiente) return doAmbiente;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'FB Live Streamer');
  }
  return path.join(os.tmpdir(), 'fb-live-streamer');
}

function ficheiroCacheEncoders(): string {
  return path.join(pastaDeDados(), 'encoder-probes.json');
}

function validadeNoDisco(resultado: { ok: boolean }): number {
  return resultado.ok ? ENCODER_DISK_TTL_OK_MS : ENCODER_DISK_TTL_FAIL_MS;
}

const encoderDiskCache = new Map<string, EncoderTestResult>();

function carregarCacheEncodersDoDisco(): void {
  try {
    const bruto = fs.readFileSync(ficheiroCacheEncoders(), 'utf8');
    const dados = JSON.parse(bruto) as { probes?: Record<string, unknown> };
    const probes = dados && dados.probes && typeof dados.probes === 'object' ? dados.probes : {};
    const agora = Date.now();
    for (const [chave, valor] of Object.entries(probes)) {
      if (!valor || typeof valor !== 'object') continue;
      const v = valor as { ok?: unknown; ms?: unknown; error?: unknown; at?: unknown };
      const at = Number(v.at);
      const ok = Boolean(v.ok);
      if (!Number.isFinite(at) || at <= 0) continue;
      if (agora - at > validadeNoDisco({ ok })) continue;
      encoderDiskCache.set(chave, {
        ok,
        ms: Number.isFinite(Number(v.ms)) ? Number(v.ms) : 0,
        error: typeof v.error === 'string' ? v.error.slice(0, 220) : '',
        at,
      });
    }
  } catch {
    // Sem ficheiro, ou ficheiro estragado: cache vazio.
  }
}

function guardarCacheEncodersNoDisco(): void {
  try {
    fs.mkdirSync(pastaDeDados(), { recursive: true });
    const agora = Date.now();
    const probes: Record<string, EncoderTestResult> = {};
    for (const [chave, valor] of encoderDiskCache) {
      if (agora - valor.at <= validadeNoDisco(valor)) probes[chave] = valor;
    }
    const ficheiro = ficheiroCacheEncoders();
    const temporario = `${ficheiro}.tmp`;
    fs.writeFileSync(temporario, JSON.stringify({ version: 1, probes }, null, 2), 'utf8');
    fs.renameSync(temporario, ficheiro);
  } catch (err) {
    console.log(
      '[ENC] Nao foi possivel guardar o cache de testes:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

carregarCacheEncodersDoDisco();
// Descodificacao por hardware do H.264 que vem do painel (Windows). O teste
// fica em cache e, se o d3d11va falhar a meio de uma live, as ligacoes
// seguintes usam software.
const HW_DECODE = 'd3d11va';
let hwDecodeProbeCache: EncoderTestResult | null = null;
let hwDecodeRuntimeFailed = false;
// Remux direto (-c:v copy): o painel ja envia H.264 na resolucao e bitrate
// pedidos. O teste fica em cache e, se a copia falhar a meio, as ligacoes
// seguintes voltam a recodificar.
let remuxProbeCache: EncoderTestResult | null = null;
let copyRuntimeFailed = false;
let activeLive: ChildProcessWithoutNullStreams | null = null;
// Contador de quadros de video do WebM da live ativa (so no remux).
let contadorWebmVivo: WebmVideoFrameCounter | null = null;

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

// No Windows, o FFmpeg da live corre com prioridade Below Normal para nao
// roubar CPU ao jogo. Noutros sistemas, ou se falhar, fica com a prioridade
// normal e a consola do painel avisa.
function baixarPrioridadeFfmpeg(pid: number | undefined): { belowNormal: boolean; error: string } {
  if (process.platform !== 'win32' || !pid) {
    return { belowNormal: false, error: '' };
  }
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    return { belowNormal: true, error: '' };
  } catch (err) {
    return {
      belowNormal: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function buildVideoEncoderArgs(codec: string): string[] {
  if (codec === 'h264_nvenc') {
    // Preset rapido e sem atraso: mais fluido em jogos.
    return ['-c:v', 'h264_nvenc', '-preset', 'p2', '-tune', 'll'];
  }
  if (codec === 'h264_amf') {
    return ['-c:v', 'h264_amf', '-quality', 'speed'];
  }
  if (codec === 'h264_qsv') {
    // Preset rapido e sem lookahead: mais fluido em jogos.
    return ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-look_ahead', '0'];
  }
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency'];
}

function ehCodificadorHardware(codec: string): boolean {
  return ENCODERS_HARDWARE.includes(codec);
}

// Erros do proprio codificador de hardware. Falhas de rede ou da Stream Key
// nao entram aqui, para nao trocar de codificador sem necessidade.
function erroDeCodificadorHardware(codec: string, stderr: string): boolean {
  if (!ehCodificadorHardware(codec)) return false;
  if (codec === 'h264_nvenc') {
    return /(nvenc|cuda|nvcuda|openencodesession|no capable devices|encoder.*(error|failed)|(error|failed).*encoder)/i.test(
      stderr,
    );
  }
  if (codec === 'h264_qsv') {
    return /(h264_qsv|\bqsv\b|libmfx|onevpl|\bmfx\b|encoder.*(error|failed)|(error|failed).*encoder)/i.test(
      stderr,
    );
  }
  return /(h264_amf|amfrt|\bamf\b|d3d11|encoder.*(error|failed)|(error|failed).*encoder)/i.test(stderr);
}

function encoderErrorDetail(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err).slice(0, 220);
  const e = err as { stderr?: string | Buffer; message?: string; killed?: boolean };
  const stderr = typeof e.stderr === 'string' ? e.stderr : '';
  const linhas = stderr
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter(Boolean);
  const ultima = linhas[linhas.length - 1] || '';
  if (ultima) return ultima.slice(0, 220);
  if (e.killed) return 'tempo esgotado no teste do codificador';
  return String(e.message || 'falha no teste do codificador')
    .split(/\r?\n/)[0]
    .slice(0, 220);
}

// Testa o caminho real do FFmpeg antes da live: tamanho, fps, bitrate, som
// AAC e mux FLV iguais aos da transmissao, so com imagem de teste e sem RTMPS.
async function testEncoder(
  codec: string,
  profile: EncoderProfile,
  ignorarFalhaNoDisco = false,
): Promise<EncoderTestResult> {
  if (encoderRuntimeFailures.has(codec)) {
    return {
      ok: false,
      ms: 0,
      error: 'falhou durante uma transmissao anterior',
      at: Date.now(),
    };
  }
  const cacheKey = `${codec}:${profile.width}x${profile.height}@${profile.fps}:${profile.bitrate}`;
  const cached = encoderProbeCache.get(cacheKey);
  if (cached) {
    const validade = cached.ok ? ENCODER_TEST_TTL_MS : ENCODER_TEST_FAIL_TTL_MS;
    if (Date.now() - cached.at <= validade) {
      return cached;
    }
  }
  // Cache em disco: evita repetir o mesmo teste em cada live. Uma falha
  // guardada e ignorada no codificador pedido a mao, para o teste poder
  // voltar a ser feito depois de atualizar o driver.
  const doDisco = encoderDiskCache.get(cacheKey);
  if (
    doDisco &&
    Date.now() - doDisco.at <= validadeNoDisco(doDisco) &&
    !(ignorarFalhaNoDisco && !doDisco.ok)
  ) {
    return doDisco;
  }

  const startedAt = Date.now();
  const tempFile = path.join(
    os.tmpdir(),
    `fblive-encoder-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.flv`,
  );
  let result: EncoderTestResult;
  try {
    await execFileAsync(
      ffmpegBinary(),
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=${profile.width}x${profile.height}:rate=${profile.fps}`,
        '-f',
        'lavfi',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=48000',
        '-t',
        '1.2',
        ...buildVideoEncoderArgs(codec),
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
        '-f',
        'flv',
        tempFile,
      ],
      { timeout: ENCODER_TEST_TIMEOUT_MS, windowsHide: true },
    );
    result = { ok: true, ms: Date.now() - startedAt, error: '', at: Date.now() };
  } catch (err) {
    result = {
      ok: false,
      ms: Date.now() - startedAt,
      error: encoderErrorDetail(err),
      at: Date.now(),
    };
  } finally {
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // ignore
    }
  }
  encoderProbeCache.set(cacheKey, result);
  encoderDiskCache.set(cacheKey, result);
  guardarCacheEncodersNoDisco();
  return result;
}

// Escolhe o codificador pelo caminho real. Automatico: NVENC, AMF, QSV e,
// por fim, libx264. Com um codificador pedido a mao, esse vem primeiro; se
// falhar, tenta os outros de hardware e so depois o CPU. O teste fica em
// cache em memoria e em disco, por isso a escolha nao atrasa a reconexao nem
// as lives seguintes.
async function resolveEncoder(requested: string, profile: EncoderProfile): Promise<ResolvedEncoder> {
  const candidatos =
    requested === 'libx264'
      ? ['libx264']
      : requested !== 'auto' && ENCODERS_HARDWARE.includes(requested)
        ? [requested, ...ENCODERS_HARDWARE.filter((codec) => codec !== requested), 'libx264']
        : ORDEM_AUTO;
  const preferido = candidatos[0];
  const erros: string[] = [];
  let testMs = 0;
  for (const codec of candidatos) {
    // Com um codificador pedido a mao, uma falha guardada no disco nao conta:
    // o teste e feito outra vez (por exemplo depois de atualizar o driver).
    const resultado = await testEncoder(
      codec,
      profile,
      requested !== 'auto' && codec === requested,
    );
    testMs += resultado.ms;
    if (resultado.ok) {
      return {
        codec,
        requested: preferido,
        fallback: codec !== preferido,
        testMs,
        error: erros.join('; '),
      };
    }
    erros.push(`${codec === 'libx264' ? 'CPU (libx264)' : codec}: ${resultado.error}`);
  }
  return {
    codec: '',
    requested: preferido,
    fallback: false,
    testMs,
    error: erros.join('; '),
  };
}

// Erros do d3d11va. O FFmpeg tambem cai para software sozinho e escreve
// "Failed setup for format d3d11va" no stderr; aqui deteta-se isso para
// deixar de tentar o hardware nas ligacoes seguintes.
function erroDeDescodificacaoHardware(stderr: string): boolean {
  return /(failed setup for format d3d11va|no device available for decoder|hwaccel initialisation returned error|failed.*d3d11va|d3d11va.*(error|failed|not supported))/i.test(
    stderr,
  );
}

// Testa o caminho real: gera um H.264 pequeno com o libx264 e descodifica-o
// com d3d11va. Se o FFmpeg nao conseguir usar o hardware, sai com erro ou
// escreve "Failed setup for format d3d11va" e cai para software; o teste
// falha e a live fica com descodificacao por software.
async function testHwDecode(): Promise<EncoderTestResult> {
  if (
    hwDecodeProbeCache &&
    Date.now() - hwDecodeProbeCache.at <=
      (hwDecodeProbeCache.ok ? ENCODER_TEST_TTL_MS : ENCODER_TEST_FAIL_TTL_MS)
  ) {
    return hwDecodeProbeCache;
  }
  const startedAt = Date.now();
  const tempFile = path.join(
    os.tmpdir(),
    `fblive-hwdecode-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mkv`,
  );
  let result: EncoderTestResult;
  try {
    await execFileAsync(
      ffmpegBinary(),
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=30',
        '-t',
        '0.5',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'matroska',
        tempFile,
      ],
      { timeout: ENCODER_TEST_TIMEOUT_MS, windowsHide: true },
    );

    let stderr = '';
    try {
      const probe = await execFileAsync(
        ffmpegBinary(),
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-hwaccel',
          HW_DECODE,
          '-i',
          tempFile,
          '-f',
          'null',
          '-',
        ],
        { timeout: ENCODER_TEST_TIMEOUT_MS, windowsHide: true },
      );
      stderr = String(probe.stderr || '');
    } catch (err) {
      throw new Error(encoderErrorDetail(err));
    }
    if (erroDeDescodificacaoHardware(stderr)) {
      throw new Error('o FFmpeg caiu para software');
    }
    result = { ok: true, ms: Date.now() - startedAt, error: '', at: Date.now() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    result = {
      ok: false,
      ms: Date.now() - startedAt,
      error: msg.slice(0, 200) || 'falha no teste do d3d11va',
      at: Date.now(),
    };
  } finally {
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // ignore
    }
  }
  hwDecodeProbeCache = result;
  return result;
}

interface ResolvedDecode {
  hw: boolean;
  name: string;
  reason: string;
}

// So usa d3d11va quando o painel envia H.264 (VP8/VP9 nao tem d3d11va).
async function resolveDecode(panel: string): Promise<ResolvedDecode> {
  if (!/h264|avc1/i.test(panel)) {
    return { hw: false, name: 'software', reason: 'o painel nao usa H.264' };
  }
  if (hwDecodeRuntimeFailed) {
    return { hw: false, name: 'software', reason: 'd3d11va falhou numa ligacao anterior' };
  }
  if (process.platform !== 'win32') {
    return { hw: false, name: 'software', reason: 'd3d11va so existe no Windows' };
  }
  const probe = await testHwDecode();
  if (!probe.ok) {
    return {
      hw: false,
      name: 'software',
      reason: `d3d11va indisponivel: ${probe.error}`,
    };
  }
  return { hw: true, name: HW_DECODE, reason: '' };
}

// Erros que apontam para a copia direta do video (contentor, codec ou
// cabecalho). Falhas de rede ou da Stream Key nao entram aqui, para nao
// desligar o remux sem necessidade.
function erroDeCopia(stderr: string): boolean {
  return /(could not write header|incorrect codec parameters|not currently supported in container|not compatible with flv|dimensions not set|picture size 0x0|error initializing output stream|stream copy|copy.*(failed|error)|(failed|error).*copy|invalid argument)/i.test(
    stderr,
  );
}

// Testa o caminho real do remux: gera um H.264 pequeno num contentor Matroska
// (como o WebM do painel) e copia-o para FLV com audio AAC. Se o FFmpeg nao
// conseguir copiar o H.264 para FLV, o teste falha e a live recodifica.
async function testRemux(): Promise<EncoderTestResult> {
  if (
    remuxProbeCache &&
    Date.now() - remuxProbeCache.at <=
      (remuxProbeCache.ok ? ENCODER_TEST_TTL_MS : ENCODER_TEST_FAIL_TTL_MS)
  ) {
    return remuxProbeCache;
  }
  const startedAt = Date.now();
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tempIn = path.join(os.tmpdir(), `fblive-remux-in-${stamp}.mkv`);
  const tempOut = path.join(os.tmpdir(), `fblive-remux-out-${stamp}.flv`);
  let result: EncoderTestResult;
  try {
    await execFileAsync(
      ffmpegBinary(),
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000',
        '-t',
        '0.5',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'pcm_s16le',
        '-f',
        'matroska',
        tempIn,
      ],
      { timeout: ENCODER_TEST_TIMEOUT_MS, windowsHide: true },
    );

    let stderr = '';
    try {
      const probe = await execFileAsync(
        ffmpegBinary(),
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-i',
          tempIn,
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-ar',
          '48000',
          '-ac',
          '2',
          '-f',
          'flv',
          tempOut,
        ],
        { timeout: ENCODER_TEST_TIMEOUT_MS, windowsHide: true },
      );
      stderr = String(probe.stderr || '');
    } catch (err) {
      throw new Error(encoderErrorDetail(err));
    }
    if (stderr.trim()) {
      throw new Error(stderr.trim().split(/\r?\n/)[0].slice(0, 200));
    }
    if (!fs.existsSync(tempOut) || fs.statSync(tempOut).size === 0) {
      throw new Error('o FLV de teste saiu vazio');
    }
    result = { ok: true, ms: Date.now() - startedAt, error: '', at: Date.now() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    result = {
      ok: false,
      ms: Date.now() - startedAt,
      error: msg.slice(0, 200) || 'falha no teste do remux',
      at: Date.now(),
    };
  } finally {
    for (const f of [tempIn, tempOut]) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  }
  remuxProbeCache = result;
  return result;
}

interface ResolvedVideoMode {
  copy: boolean;
  reason: string;
}

// So copia o video quando o painel ja envia H.264 na resolucao e no bitrate
// pedidos, o teste do remux passou e uma copia anterior nao falhou.
async function resolveVideoMode(
  panel: string,
  panelW: string,
  panelH: string,
  panelKbps: string,
  profile: EncoderProfile,
): Promise<ResolvedVideoMode> {
  if (!/h264|avc1/i.test(panel)) {
    return { copy: false, reason: 'o painel nao usa H.264' };
  }
  const w = Number(panelW);
  const h = Number(panelH);
  const kbps = Number(panelKbps);
  if (!w || !h) {
    return { copy: false, reason: 'o painel nao informou a resolucao' };
  }
  if (w !== profile.width || h !== profile.height) {
    return {
      copy: false,
      reason: `resolucao do painel ${w}x${h} diferente de ${profile.width}x${profile.height}`,
    };
  }
  if (!kbps) {
    return { copy: false, reason: 'o painel nao informou o bitrate' };
  }
  if (kbps !== profile.bitrate) {
    return {
      copy: false,
      reason: `bitrate do painel ${kbps} kbps diferente de ${profile.bitrate} kbps`,
    };
  }
  if (copyRuntimeFailed) {
    return { copy: false, reason: 'a copia falhou numa ligacao anterior' };
  }
  const probe = await testRemux();
  if (!probe.ok) {
    return { copy: false, reason: `o teste do remux falhou: ${probe.error}` };
  }
  return { copy: true, reason: '' };
}

// Conta os quadros de video que chegam do painel no WebM (MediaRecorder).
// No remux (-c:v copy) o FFmpeg nao informa fps nem frames no -progress: os
// pacotes de video passam tal e qual para o FLV. Contar os SimpleBlock/Block
// da faixa de video da o numero real de imagens enviadas; a dividir pelo
// tempo de saida do FFmpeg da o fps real do envio, sem tocar no caminho de
// copia. O WebM e lido em streaming, aos bocados, sem guardar os quadros.
interface WebmVideoFrameCounter {
  push: (chunk: Uint8Array) => void;
  videoFrames: () => number;
}

// Elementos do WebM/Matroska que interessam a contagem. Os restantes sao
// saltados pelo tamanho.
const ID_SEGMENTO = 0x18538067;
const ID_EBML = 0x1a45dfa3;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_TRACK_TYPE = 0x83;
const ID_CLUSTER = 0x1f43b675;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_VOID = 0xec;
const ID_CRC32 = 0xbf;
// Elementos que so existem dentro do Segment: se aparecerem dentro de um
// Cluster de tamanho desconhecido, o Cluster acabou.
const IDS_DO_SEGMENTO = new Set([
  ID_CLUSTER,
  ID_TRACKS,
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  0x1c53bb6b, // Cues
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
]);

function createWebmVideoFrameCounter(): WebmVideoFrameCounter {
  let buf: Buffer = Buffer.alloc(0);
  let pos = 0;
  // Offset absoluto do buf[0] no fluxo.
  let base = 0;
  // Offset absoluto ate onde se esta a saltar conteudo (-1 quando nada).
  let pularAte = -1;
  let videoTrack = 0;
  let quadros = 0;
  let morto = false;
  const pilha: Array<{ tipo: 'segmento' | 'cluster' | 'grupo'; fim: number }> = [];

  // Le um ID EBML (1 a 4 bytes, com o bit marcador). null = incompleto ou
  // invalido; invalido marca o contador como morto.
  const lerId = (p: number): { len: number; id: number } | null => {
    if (p >= buf.length) return null;
    const b0 = buf[p];
    let len = 0;
    if (b0 & 0x80) len = 1;
    else if (b0 & 0x40) len = 2;
    else if (b0 & 0x20) len = 3;
    else if (b0 & 0x10) len = 4;
    else {
      morto = true;
      return null;
    }
    if (p + len > buf.length) return null;
    let id = 0;
    for (let i = 0; i < len; i += 1) id = id * 256 + buf[p + i];
    return { len, id };
  };

  // Le um tamanho EBML (VINT, 1 a 8 bytes). O valor desconhecido (todos os
  // bits a 1) da Infinity.
  const lerTamanho = (p: number): { len: number; valor: number; desconhecido: boolean } | null => {
    if (p >= buf.length) return null;
    const b0 = buf[p];
    let len = 0;
    for (let i = 0; i < 8; i += 1) {
      if (b0 & (0x80 >> i)) {
        len = i + 1;
        break;
      }
    }
    if (len === 0) {
      morto = true;
      return null;
    }
    if (p + len > buf.length) return null;
    const maxPrimeiro = 0xff >> len;
    let valor = b0 & maxPrimeiro;
    let todosUns = valor === maxPrimeiro;
    for (let i = 1; i < len; i += 1) {
      const b = buf[p + i];
      if (b !== 0xff) todosUns = false;
      valor = valor * 256 + b;
    }
    return { len, valor, desconhecido: todosUns };
  };

  const lerUint = (p: number, tamanho: number): number => {
    let v = 0;
    for (let i = 0; i < tamanho && i < 8; i += 1) v = v * 256 + buf[p + i];
    return v;
  };

  // Cabecalho de um elemento dentro do Tracks (tamanho sempre conhecido).
  const lerCabecalho = (
    p: number,
    fim: number,
  ): { id: number; tamanho: number; dados: number } | null => {
    if (p >= fim || p >= buf.length) return null;
    const b0 = buf[p];
    let lenId = 0;
    if (b0 & 0x80) lenId = 1;
    else if (b0 & 0x40) lenId = 2;
    else if (b0 & 0x20) lenId = 3;
    else if (b0 & 0x10) lenId = 4;
    else return null;
    if (p + lenId + 1 > fim || p + lenId + 1 > buf.length) return null;
    let id = 0;
    for (let i = 0; i < lenId; i += 1) id = id * 256 + buf[p + i];
    const s0 = buf[p + lenId];
    let lenTam = 0;
    for (let i = 0; i < 8; i += 1) {
      if (s0 & (0x80 >> i)) {
        lenTam = i + 1;
        break;
      }
    }
    if (lenTam === 0 || p + lenId + lenTam > fim || p + lenId + lenTam > buf.length) {
      return null;
    }
    const maxPrimeiro = 0xff >> lenTam;
    let tam = s0 & maxPrimeiro;
    let todosUns = tam === maxPrimeiro;
    for (let i = 1; i < lenTam; i += 1) {
      const b = buf[p + lenId + i];
      if (b !== 0xff) todosUns = false;
      tam = tam * 256 + b;
    }
    if (todosUns) return null;
    const dados = p + lenId + lenTam;
    if (dados + tam > fim) return null;
    return { id, tamanho: tam, dados };
  };

  // Tracks -> TrackEntry -> TrackNumber + TrackType. Guarda o numero da faixa
  // de video (TrackType 1).
  const lerFaixas = (inicio: number, tamanho: number): void => {
    const fim = inicio + tamanho;
    let p = inicio;
    while (p < fim) {
      const cab = lerCabecalho(p, fim);
      if (!cab) {
        morto = true;
        return;
      }
      const fimDados = cab.dados + cab.tamanho;
      if (cab.id === ID_TRACK_ENTRY) {
        let numero = 0;
        let tipo = 0;
        let q = cab.dados;
        while (q < fimDados) {
          const c = lerCabecalho(q, fimDados);
          if (!c) {
            morto = true;
            return;
          }
          if (c.id === ID_TRACK_NUMBER) numero = lerUint(c.dados, c.tamanho);
          else if (c.id === ID_TRACK_TYPE) tipo = lerUint(c.dados, c.tamanho);
          q = c.dados + c.tamanho;
        }
        if (tipo === 1 && numero > 0) videoTrack = numero;
      }
      p = fimDados;
    }
  };

  // SimpleBlock (0xA3) e Block (0xA1): comeca pelo numero da faixa (VINT).
  // 1 = contado, 0 = espera mais bytes, -1 = stream invalido.
  const contarBloco = (dataAbs: number, tamanho: number, desconhecido: boolean): number => {
    if (desconhecido) {
      morto = true;
      return -1;
    }
    const inicio = dataAbs - base;
    if (inicio < 0 || inicio >= buf.length) return 0;
    const b0 = buf[inicio];
    let len = 0;
    for (let i = 0; i < 8; i += 1) {
      if (b0 & (0x80 >> i)) {
        len = i + 1;
        break;
      }
    }
    if (len === 0 || tamanho < len + 3) {
      morto = true;
      return -1;
    }
    if (inicio + len > buf.length) return 0;
    let faixa = b0 & (0xff >> len);
    for (let i = 1; i < len; i += 1) faixa = faixa * 256 + buf[inicio + i];
    if (videoTrack > 0 && faixa === videoTrack) quadros += 1;
    return 1;
  };

  const processar = (): void => {
    while (!morto) {
      // Salta o conteudo de um elemento que nao interessa.
      if (pularAte >= 0) {
        const cur = base + pos;
        if (cur >= pularAte) {
          pularAte = -1;
        } else {
          const n = Math.min(buf.length - pos, pularAte - cur);
          pos += n;
          if (cur + n < pularAte) return;
          pularAte = -1;
        }
      }
      // Fecha contentores de tamanho conhecido que ja acabaram.
      while (pilha.length > 0 && pilha[pilha.length - 1].fim <= base + pos) {
        pilha.pop();
      }
      if (pos >= buf.length) return;
      const abs = base + pos;
      const idInfo = lerId(pos);
      if (!idInfo) return;
      const tamInfo = lerTamanho(pos + idInfo.len);
      if (!tamInfo) return;
      const cabLen = idInfo.len + tamInfo.len;
      const dataAbs = abs + cabLen;
      const fim = tamInfo.desconhecido ? Infinity : dataAbs + tamInfo.valor;
      const contexto = pilha.length > 0 ? pilha[pilha.length - 1].tipo : 'raiz';
      const id = idInfo.id;

      const saltar = (): void => {
        if (!Number.isFinite(fim)) {
          morto = true;
          return;
        }
        pos += cabLen;
        pularAte = fim;
      };

      if (contexto === 'raiz') {
        if (id === ID_SEGMENTO) {
          pos += cabLen;
          pilha.push({ tipo: 'segmento', fim });
        } else if (id === ID_EBML || id === ID_VOID || id === ID_CRC32) {
          saltar();
        } else {
          morto = true;
        }
      } else if (contexto === 'segmento') {
        if (id === ID_CLUSTER) {
          pos += cabLen;
          pilha.push({ tipo: 'cluster', fim });
        } else if (id === ID_TRACKS) {
          if (!Number.isFinite(fim) || tamInfo.valor > 4 * 1024 * 1024) {
            morto = true;
            return;
          }
          // Espera pelo Tracks completo antes de ler as faixas.
          if (dataAbs + tamInfo.valor > base + buf.length) return;
          lerFaixas(pos + cabLen, tamInfo.valor);
          pos += cabLen + tamInfo.valor;
        } else {
          saltar();
        }
      } else if (contexto === 'cluster') {
        if (IDS_DO_SEGMENTO.has(id)) {
          // Cluster de tamanho desconhecido acabou: o elemento e do Segment.
          pilha.pop();
          continue;
        }
        if (id === ID_SIMPLE_BLOCK) {
          const r = contarBloco(dataAbs, tamInfo.valor, tamInfo.desconhecido);
          if (r === 0) return;
          if (r < 0) return;
          saltar();
        } else if (id === ID_BLOCK_GROUP) {
          if (!Number.isFinite(fim)) {
            morto = true;
            return;
          }
          pos += cabLen;
          pilha.push({ tipo: 'grupo', fim });
        } else {
          saltar();
        }
      } else {
        // Dentro de um BlockGroup.
        if (id === ID_BLOCK) {
          const r = contarBloco(dataAbs, tamInfo.valor, tamInfo.desconhecido);
          if (r === 0) return;
          if (r < 0) return;
          saltar();
        } else {
          saltar();
        }
      }
      if (morto) return;
    }
  };

  const push = (chunk: Uint8Array): void => {
    if (morto || !chunk || chunk.length === 0) return;
    try {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      buf = buf.length > 0 ? Buffer.concat([buf, data]) : data;
      processar();
      if (pos > 0) {
        base += pos;
        buf = pos >= buf.length ? Buffer.alloc(0) : Buffer.from(buf.subarray(pos));
        pos = 0;
      }
    } catch {
      morto = true;
    }
  };

  return {
    push,
    videoFrames: () => (morto ? 0 : quadros),
  };
}

// Analise inicial da entrada WebM (pipe do painel). O FFmpeg usa 5 s e 5 MB
// por omissao; o cabecalho do WebM chega nos primeiros blocos e, com 0,5 s e
// 500 KB, o envio para o Facebook comeca mais cedo no arranque e na reconexao.
const ANALYZE_DURATION_US = 500_000;
const PROBE_SIZE_BYTES = 500_000;

function buildLiveArgs(
  key: string,
  profile: EncoderProfile,
  codec: string,
  hwDecode: boolean,
  copyVideo: boolean,
  escalarParaPerfil = false,
): string[] {
  const args = [
    '-hide_banner',
    '-loglevel',
    'warning',
    // Progresso em stdout: o painel usa o fps real e os frames repetidos no
    // resumo do fim. Sem -progress o FFmpeg so mostra isso na linha de estado.
    '-progress',
    'pipe:1',
    '-nostats',
    '-fflags',
    '+genpts',
    // Analise curta da entrada WebM: o cabecalho chega nos primeiros blocos.
    '-analyzeduration',
    String(ANALYZE_DURATION_US),
    '-probesize',
    String(PROBE_SIZE_BYTES),
    // Descodificacao do H.264 do painel na placa grafica (Windows). So entra
    // na recodificacao e quando o teste do d3d11va passou.
    ...(hwDecode && !copyVideo ? ['-hwaccel', HW_DECODE] : []),
    '-i',
    'pipe:0',
  ];

  if (copyVideo) {
    // Remux: o H.264 do painel segue tal e qual para o FLV. Nao ha
    // descodificacao nem codificacao de video; so o audio passa a AAC.
    args.push(
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'copy',
      '-max_muxing_queue_size',
      '1024',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-ac',
      '2',
    );
  } else {
    // Se a fonte entregar menos imagens por segundo do que o perfil (jogo a
    // 45 fps num perfil de 60, por exemplo), em CFR o FFmpeg repetia imagens
    // para encher a taxa e codificava-as outra vez. Em passthrough os
    // timestamps seguem como chegam: o envio sai com o fps real da fonte,
    // sem imagens repetidas. Os keyframes continuam a cada 2 s de tempo real
    // (o -g do codificador conta imagens e nao serve com taxas variaveis).
    args.push(
      '-fps_mode',
      'passthrough',
      '-force_key_frames',
      'expr:gte(t,n_forced*2)',
      '-max_muxing_queue_size',
      '1024',
    );

    // No caminho direto do painel a faixa do ecra pode vir com outro tamanho
    // (janela ou monitor diferente do perfil). A escala e o letterbox garantem
    // o tamanho do perfil na saida.
    if (escalarParaPerfil) {
      args.push(
        '-vf',
        `scale=${profile.width}:${profile.height}:force_original_aspect_ratio=decrease,pad=${profile.width}:${profile.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`,
      );
    }

    args.push(...buildVideoEncoderArgs(codec));

    args.push(
      '-b:v',
      `${profile.bitrate}k`,
      '-maxrate',
      `${profile.bitrate}k`,
      '-bufsize',
      `${profile.bitrate * 2}k`,
      // Com descodificacao por hardware os quadros chegam em NV12. Nao forcar
      // yuv420p evita uma conversao por quadro; o encoder escolhe um formato
      // que aceita e o H.264 sai sempre em 4:2:0.
      ...(hwDecode ? [] : ['-pix_fmt', 'yuv420p']),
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
  }

  // A live envia apenas ao Facebook. Nunca grava ficheiro local.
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
  app.post('/api/live/start', async (req: Request, res: Response) => {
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
    const requested = codecPedido(req.query.encoder);
    const escolhido = await resolveEncoder(requested, profile);
    const codec = escolhido.codec;
    if (!codec) {
      const erro = `O teste do FFmpeg falhou (${escolhido.error}). Verifique o FFmpeg ou escolha CPU (libx264).`;
      recusarStream(diagnostico, erro);
      res.status(503).json({ ok: false, error: erro });
      return;
    }
    // Video: copia direta (remux) se o painel ja envia H.264 na resolucao e
    // bitrate pedidos; senao recodifica. Se a copia falhar, volta a codificar.
    const video = await resolveVideoMode(
      String(req.query.panel || ''),
      String(req.query.panel_w || ''),
      String(req.query.panel_h || ''),
      String(req.query.panel_kbps || ''),
      profile,
    );
    const painelLargura = Number(req.query.panel_w) || 0;
    const painelAltura = Number(req.query.panel_h) || 0;
    // Fora do copy, se o painel entrega outro tamanho (caminho direto sem
    // canvas), o FFmpeg escala e mete barras ate ao tamanho do perfil.
    const escalarParaPerfil =
      !video.copy && (painelLargura !== profile.width || painelAltura !== profile.height);
    // H.264 do painel: d3d11va so quando nao ha escala, porque a escala usa
    // frames em memoria. Se a escala for precisa, descodifica em software.
    const decode = video.copy
      ? { hw: false, name: 'copia', reason: 'video copiado sem descodificar' }
      : escalarParaPerfil
        ? {
            hw: false,
            name: 'software',
            reason: 'o video precisa de escala para o tamanho do perfil',
          }
        : await resolveDecode(String(req.query.panel || ''));

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders();

    const send = (payload: Record<string, unknown>) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`${JSON.stringify(payload)}\n`);
    };

    // No remux o FFmpeg nao informa fps: os quadros de video do WebM sao
    // contados a parte, sem tocar no caminho de copia.
    const contadorWebm = video.copy ? createWebmVideoFrameCounter() : null;
    contadorWebmVivo = contadorWebm;

    // A live envia apenas ao Facebook. Nunca grava ficheiro local.
    const ff = spawn(
      ffmpegBinary(),
      buildLiveArgs(key, profile, codec, decode.hw, video.copy, escalarParaPerfil),
      { windowsHide: true },
    );
    diagnostico.ffmpegAt = Date.now();
    diagnostico.status = 'a-enviar';
    activeLive = ff;
    // No Windows o FFmpeg fica com prioridade Below Normal para nao roubar
    // CPU ao jogo. A prioridade e aplicada logo depois do spawn.
    const prioridade = baixarPrioridadeFfmpeg(ff.pid);

    send({
      type: 'starting',
      encoder: codec,
      requestedEncoder: escolhido.requested,
      fallback: escolhido.fallback,
      testMs: escolhido.testMs,
      resolution: resolutionKey || '720p 60fps (3500 kbps)',
      // Modo do video: copy (remux, sem recodificar) ou reencode.
      videoMode: video.copy ? 'copy' : 'reencode',
      videoCopy: video.copy,
      videoReason: video.reason,
      // Descodificacao usada no H.264 que vem do painel (so na recodificacao).
      decode: decode.name,
      decodeHw: decode.hw,
      decodeReason: decode.reason,
      // Escala para o tamanho do perfil quando o painel entrega outro tamanho.
      videoScale: escalarParaPerfil,
      // Prioridade do FFmpeg: 'below-normal' no Windows quando foi aplicada.
      ffmpegPriority: prioridade.belowNormal ? 'below-normal' : '',
      ffmpegPriorityError: prioridade.error,
      // Endereco RTMPS usado. A Stream Key vai depois dele.
      server: RTMPS_BASE,
    });

    // Progresso do FFmpeg (fps real, frames repetidos, tempo de saida). Os
    // valores sao cumulativos; guarda-se o ultimo valor valido de cada chave.
    let progressoBuf = '';
    let fpsEnvio: number | null = null;
    let framesRepetidos: number | null = null;
    let framesSaida: number | null = null;
    // Tempo de saida escrito pelo FFmpeg, em microssegundos. No remux da o
    // denominador do fps real (quadros de video / tempo de saida).
    let tempoSaidaUs: number | null = null;
    ff.stdout.on('data', (chunk: Buffer) => {
      progressoBuf += chunk.toString();
      const linhas = progressoBuf.split(/\r?\n/);
      progressoBuf = linhas.pop() || '';
      for (const linha of linhas) {
        const igual = linha.indexOf('=');
        if (igual < 0) continue;
        const chave = linha.slice(0, igual).trim();
        const valor = linha.slice(igual + 1).trim();
        if (valor === 'N/A' || valor === '') continue;
        const numero = Number(valor);
        if (!Number.isFinite(numero)) continue;
        if (chave === 'fps') fpsEnvio = numero;
        else if (chave === 'dup_frames') framesRepetidos = numero;
        else if (chave === 'frame') framesSaida = numero;
        else if (chave === 'out_time_us' || chave === 'out_time_ms') tempoSaidaUs = numero;
      }
    });

    ff.stdin.on('error', () => {
      // O FFmpeg pode fechar o stdin antes do pedido terminar.
    });

    let stderrBuf = '';
    let stderrTudo = '';
    let hardwareFailed = false;
    let decodeFailed = false;
    let copyFailed = false;
    // Guardado logo que aparece no stderr: o stderrTudo so guarda o fim.
    let decodeBroken = false;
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
      if (contadorWebmVivo === contadorWebm) {
        contadorWebmVivo = null;
      }
      // No remux o FFmpeg nao informa fps (copia sem codificador). O fps real
      // do envio e o numero de quadros de video do WebM que seguiram para o
      // FLV a dividir pelo tempo de saida escrito pelo FFmpeg.
      let fpsFinal = fpsEnvio;
      if (video.copy && contadorWebm) {
        const quadrosCopia = contadorWebm.videoFrames();
        const segundosSaida =
          tempoSaidaUs !== null && tempoSaidaUs > 0 ? tempoSaidaUs / 1_000_000 : 0;
        if (quadrosCopia > 0 && segundosSaida > 0.2) {
          fpsFinal = quadrosCopia / segundosSaida;
        }
      }
      if (stderrBuf) {
        emitLine(stderrBuf);
        stderrBuf = '';
      }
      // Se o FFmpeg caiu por erro do codificador de hardware, guarda a falha.
      // A proxima ligacao (reconexao ou novo Iniciar Live) usa CPU.
      if (!ok && erroDeCodificadorHardware(codec, stderrTudo)) {
        encoderRuntimeFailures.add(codec);
        hardwareFailed = true;
      }
      // Se o d3d11va falhou (no arranque ou a meio), as ligacoes seguintes
      // usam descodificacao por software.
      if (decode.hw && (decodeBroken || erroDeDescodificacaoHardware(stderrTudo))) {
        hwDecodeRuntimeFailed = true;
        decodeFailed = true;
      }
      // Se a copia direta falhou, as ligacoes seguintes recodificam (como
      // antes). A reconexao automatica ja pede outra ligacao.
      if (video.copy && !ok && erroDeCopia(stderrTudo)) {
        copyRuntimeFailed = true;
        copyFailed = true;
      }
      // O codigo do FFmpeg vai no fim: o painel mostra-o no resumo da live.
      // O fps real e os frames repetidos tambem vao, para confirmar fluidez.
      // No remux (-c:v copy) nao ha imagens repetidas nem frames do
      // codificador: os valores do progresso nao existem e vao null, para o
      // resumo nao mostrar uma contagem sem sentido.
      send({
        type: 'end',
        ok,
        ...(ok ? {} : { error: detail || 'O FFmpeg terminou.' }),
        code: diagnostico.endCode,
        fps: fpsFinal,
        dupFrames: video.copy ? null : framesRepetidos,
        outFrames: video.copy ? null : framesSaida,
        encoderFailed: hardwareFailed,
        decodeFailed,
        copyFailed,
      });
      res.end();
    };

    ff.stderr.on('data', (chunk: Buffer) => {
      const texto = chunk.toString();
      stderrTudo = (stderrTudo + texto).slice(-16000);
      stderrBuf += texto;
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() || '';
      for (const line of lines) {
        if (decode.hw && !decodeBroken && erroDeDescodificacaoHardware(line)) {
          decodeBroken = true;
        }
        emitLine(line);
      }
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

    // O corpo do pedido nao traz mais os blocos: eles chegam por /api/live/chunk.
    // Aqui so se mantem a resposta aberta para os logs (NDJSON).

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

  // Recebe os blocos do gravador em pedidos HTTP/1.1 separados. O corpo de cada
  // pedido e um bloco binario; o FFmpeg recebe-o pelo stdin da live ativa.
  app.post('/api/live/chunk', express.raw({ type: '*/*', limit: '5mb' }), (req: Request, res: Response) => {
    if (!activeLive || activeLive.stdin.destroyed) {
      res.status(409).json({ ok: false, error: 'Sem transmissao ativa.' });
      return;
    }
    const chunk = req.body;
    if (Buffer.isBuffer(chunk) && chunk.length > 0) {
      // Conta os quadros de video do WebM no remux (copia tal e qual).
      contadorWebmVivo?.push(chunk);
      try {
        activeLive.stdin.write(chunk);
      } catch {
        // O FFmpeg pode ter fechado o stdin entretanto.
      }
    }
    res.status(204).end();
  });

  // Paragem com ordem: o FFmpeg recebe EOF no stdin, acaba de codificar o que
  // falta e sai. O evento 'end' chega ao painel com o fps e as repeticoes.
  app.post('/api/live/stop', (_req: Request, res: Response) => {
    if (activeLive && !activeLive.stdin.destroyed) {
      try {
        activeLive.stdin.end();
      } catch {
        // ignore
      }
    }
    res.status(204).end();
  });

  app.use(express.json({ limit: '1mb' }));

  // Valida a live antes de abrir o corpo em streaming. Assim os erros
  // (FFmpeg, chave, live ja ativa) chegam depressa e a reconexao pode tentar
  // outra vez sem ficar presa.
  app.post('/api/live/prepare', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { key?: string; resolution?: string; encoder?: string };
    const requested = codecPedido(body.encoder);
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
    const profile = RESOLUTIONS[resolutionKey] || RESOLUTIONS['720p 60fps (3500 kbps)'];
    const escolhido = await resolveEncoder(requested, profile);
    if (!escolhido.codec) {
      res.status(503).json({
        ok: false,
        error: `O teste do FFmpeg falhou (${escolhido.error}). Verifique o FFmpeg ou escolha CPU (libx264).`,
      });
      return;
    }
    res.json({
      ok: true,
      tested: true,
      encoder: escolhido.codec,
      requestedEncoder: escolhido.requested,
      fallback: escolhido.fallback,
      testMs: escolhido.testMs,
      resolution: resolutionKey || '720p 60fps (3500 kbps)',
    });
  });

  // Testa o caminho real do FFmpeg sem Stream Key e sem abrir uma live.
  // O botao "Testar tudo" usa este pedido antes dos 10 s de gravacao.
  app.post('/api/live/check', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { resolution?: string; encoder?: string };
    const requested = codecPedido(body.encoder);
    const resolutionKey = String(body.resolution || '');
    const profile = RESOLUTIONS[resolutionKey] || RESOLUTIONS['720p 60fps (3500 kbps)'];
    const escolhido = await resolveEncoder(requested, profile);
    if (!escolhido.codec) {
      res.status(503).json({
        ok: false,
        error: `O teste do FFmpeg falhou (${escolhido.error}). Verifique o FFmpeg ou escolha CPU (libx264).`,
      });
      return;
    }
    res.json({
      ok: true,
      tested: true,
      encoder: escolhido.codec,
      requestedEncoder: escolhido.requested,
      fallback: escolhido.fallback,
      testMs: escolhido.testMs,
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
    const encoderName = String(cfg.encoder || '');
    const codecEscolhido = ENCODER_CODECS[encoderName] || 'auto';
    const codec = codecEscolhido === 'auto' ? 'h264_nvenc' : codecEscolhido;
    const posKey = String(cfg.webcam_position || 'Canto Inferior Direito');
    const [posX, posY] = WEBCAM_POSITIONS[posKey] || WEBCAM_POSITIONS['Canto Inferior Direito'];
    const webcamEnabled = Boolean(cfg.webcam_enabled) && Boolean(cfg.webcam_device);
    const overlayEnabled = Boolean(cfg.overlay_enabled) && Boolean(cfg.overlay_name);
    const overlayName = String(cfg.overlay_name || 'overlay.png');
    const alertBottom = String(cfg.alert_position || '') === 'Fundo Centro';
    const mic = String(cfg.mic_device || '').trim();
    const desktop = String(cfg.desktop_device || '').trim();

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

    // A live envia sempre ao Facebook. Nunca grava ficheiro local.
    parts.push('-flvflags', 'no_duration_filesize', '-f', 'flv', 'rtmps://live-api-s.facebook.com:443/rtmp/***');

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

  const server = app.listen(PORT, HOST, () => {
    console.log(`FB Live Streamer server listening on http://${HOST}:${PORT}`);
  });
  // A live fica horas no mesmo pedido HTTP. Sem isto, o Node fecha o pedido aos 5 min.
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
}

export { createAppServer, createWebmVideoFrameCounter };

if (process.env.ELECTRON !== '1') {
  createAppServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export function getActiveLivePid(): number | null {
  return activeLive ? (activeLive.pid ?? null) : null;
}
