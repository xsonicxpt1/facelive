import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_ALERT_SOUND_URL,
  DEFAULT_RESOLUTION,
  LEVEL_SILENCE_GAME_SECONDS,
  LEVEL_SILENCE_SECONDS,
  MAX_GAIN,
  RESOLUTIONS,
  SELFTEST_SECONDS,
  type AudioDiagnostic,
  type AudioLevelStats,
  type LogLevel,
  type MediaDeviceOption,
  type ResolutionProfile,
  type StreamRunState,
  type StreamerConfig,
} from '../types/streamer';
import type { CpuMedias, DesktopSource } from '../types/desktop';
import { createOrderedBlobWriter } from '../utils/orderedBlobWriter';
import { drawOverlayPresets } from '../utils/overlayPresets';
import {
  classificarCodecPainel,
  lerDiagnosticoGpu,
  testarH264Hardware,
  type CodecPainelDiagnostico,
  type GpuResumo,
  type H264Diagnostico,
} from '../utils/gpuDiagnostics';
import { SilenceWatcher, clampGain } from '../utils/streamHelpers';
import { createLiveDisplayStore, type LiveDisplayStore } from './liveDisplay';

interface SourceChoice {
  id: string;
  name: string;
  audio: boolean;
}

interface UseStreamEngineOptions {
  getConfig: () => StreamerConfig;
  getAlertText: () => string;
  onLog: (message: string, level?: LogLevel) => void;
  onFooter: (text: string) => void;
  onEnvProblems: (problems: string[]) => void;
  onSessionStopped?: (wasLive: boolean) => void;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// Som enviado do painel para o servidor: 160 kbps Opus, estereo.
// Medicao de CPU por parte da app: so existe no Electron.
function iniciarMedicaoCpu() {
  try {
    window.metrics?.start?.();
  } catch {
    // ignore
  }
}

async function pararMedicaoCpu(): Promise<CpuMedias | null> {
  try {
    return (await window.metrics?.stop?.()) ?? null;
  } catch {
    return null;
  }
}

const AUDIO_BITRATE = 160_000;

// Aviso de qualidade: bitrate e fps abaixo destes valores durante 20 s
// seguidos. Os dois juntos evitam o falso aviso de uma cena parada, que gasta
// pouco bitrate mas desenha todos os frames.
const QUALITY_MIN_SECONDS = 20;
const QUALITY_KBPS_RATIO = 0.6;
const QUALITY_FPS_RATIO = 0.9;

// Resolucao mais leve para sugerir quando a qualidade cai.
function sugerirResolucao(actual: string): string {
  if (actual === '1080p 60fps (4500 kbps)') {
    return 'Baixe a resolucao para 720p 60fps (3500 kbps) na aba Transmissao.';
  }
  if (actual === '720p 60fps (3500 kbps)') {
    return 'Baixe a resolucao para 720p 30fps (2500 kbps) na aba Transmissao.';
  }
  return 'Feche outros programas e confirme a ligacao. 720p 30fps (2500 kbps) e a opcao mais leve.';
}

interface LiveSenderCallbacks {
  onLog: (message: string, level?: LogLevel) => void;
  onStarted: (encoder: string) => void;
  onEnded: (error: string | null) => void;
}

// Dados finais de uma ligacao ao FFmpeg. Ficam guardados por ligacao para o
// resumo somar todas, incluindo as que terminaram em reconexao.
interface LiveConnectionStats {
  sendFps: number | null;
  dupFrames: number | null;
  outFrames: number | null;
  sendSeconds: number;
  exitCode: number | null;
  // Video desta ligacao: copiado sem recodificar (-c:v copy) ou recodificado.
  videoCopy: boolean;
  // Codificador usado pelo FFmpeg quando recodifica (ex.: h264_nvenc).
  encoder: string;
}

interface LiveSummaryTotals {
  total: number;
  envioFps: number | null;
  repetidas: number | null;
  totalFrames: number | null;
  falhas: number;
  codigoFinal: number | null;
  semRecodificar: number;
  recodificadas: number;
  codificador: string;
}

function somarLigacoes(ligacoes: LiveConnectionStats[]): LiveSummaryTotals {
  let total = 0;
  let envioPeso = 0;
  let envioSoma = 0;
  let repetidasSoma = 0;
  let temRepetidas = false;
  let framesSoma = 0;
  let temFrames = false;
  let falhas = 0;
  let codigoFinal: number | null = null;
  let semRecodificar = 0;
  let recodificadas = 0;
  let codificador = '';

  for (const ligacao of ligacoes) {
    total += 1;
    if (ligacao.videoCopy) {
      semRecodificar += 1;
    } else {
      recodificadas += 1;
      if (ligacao.encoder) codificador = ligacao.encoder;
    }
    if (ligacao.sendFps !== null && ligacao.sendSeconds > 0) {
      envioSoma += ligacao.sendFps * ligacao.sendSeconds;
      envioPeso += ligacao.sendSeconds;
    }
    if (ligacao.dupFrames !== null) {
      repetidasSoma += ligacao.dupFrames;
      temRepetidas = true;
    }
    if (ligacao.outFrames !== null) {
      framesSoma += ligacao.outFrames;
      temFrames = true;
    }
    if (ligacao.exitCode !== null && ligacao.exitCode !== 0) {
      falhas += 1;
    }
    codigoFinal = ligacao.exitCode;
  }

  return {
    total,
    envioFps: envioPeso > 0 ? envioSoma / envioPeso : null,
    repetidas: temRepetidas ? repetidasSoma : null,
    totalFrames: temFrames ? framesSoma : null,
    falhas,
    codigoFinal: total > 0 ? codigoFinal : null,
    semRecodificar,
    recodificadas,
    codificador,
  };
}

interface LiveSender {
  push: (blob: Blob) => void;
  stop: () => Promise<void>;
  // Codigo de saida do FFmpeg, para o resumo do fim.
  exitCode?: () => number | null;
  // fps real, imagens repetidas e tempo de envio desta ligacao.
  stats?: () => LiveConnectionStats;
}

// Cena de espera: fundo, titulo e contagem decrescente. Aparece enquanto nao ha
// imagem do ecra, para a live nao abrir num ecra preto.
function desenharEspera(
  ctx: CanvasRenderingContext2D,
  profile: ResolutionProfile,
  cfg: StreamerConfig,
  alvoMs: number,
): void {
  const grad = ctx.createLinearGradient(0, 0, profile.width, profile.height);
  grad.addColorStop(0, '#11131a');
  grad.addColorStop(1, '#1d2230');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, profile.width, profile.height);

  const restanteMs = alvoMs > 0 ? Math.max(0, alvoMs - Date.now()) : 0;
  const totalSeg = Math.ceil(restanteMs / 1000);
  const minutos = Math.floor(totalSeg / 60);
  const segundos = totalSeg % 60;
  const contagem =
    alvoMs <= 0
      ? 'a seguir'
      : minutos > 0
        ? `${minutos} min ${String(segundos).padStart(2, '0')} s`
        : `${segundos} s`;
  const titulo = (cfg.waiting_text || '').trim() || 'A live começa em';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(profile.width * 0.045)}px system-ui, sans-serif`;
  ctx.fillText(titulo, profile.width / 2, profile.height / 2 - profile.height * 0.09);
  ctx.fillStyle = cfg.overlay_color || '#2f6fed';
  ctx.font = `bold ${Math.round(profile.width * 0.11)}px system-ui, sans-serif`;
  ctx.fillText(contagem, profile.width / 2, profile.height / 2 + profile.height * 0.07);
  ctx.fillStyle = '#8a8a95';
  ctx.font = `${Math.round(profile.width * 0.018)}px system-ui, sans-serif`;
  ctx.fillText(
    'A imagem do ecra entra quando a captura comecar.',
    profile.width / 2,
    profile.height * 0.88,
  );
}

// Tempo maximo sem redesenhar quando a cena tem contagem da espera ou
// relogio do overlay (mudam com o tempo). Nas outras cenas paradas nao ha
// redesenho forcado: o canvas so e composto quando a cena fica suja.
const REDRAW_SEGURANCA_MS = 250;

// Cena parada no caminho canvas: o MediaRecorder so recebe uma imagem nova
// quando o canvas e desenhado. Em vez de pedir a mesma imagem em todos os
// ticks, pede-se uma a cada 500 ms para o envio continuar vivo e com
// timestamps. Quando a cena fica suja volta o ritmo do perfil.
const QUADRO_PARADO_MS = 500;

// Espelho da pre-visualizacao: no maximo uma copia a cada 80 ms (cerca de
// 12 fps), dentro da faixa de 10 a 15 fps. Entre copias o canvas do painel
// fica com a ultima imagem, sem custo.
const MIRROR_INTERVAL_MS = 80;

// Relogio de quadros num Web Worker. O worker agenda cada tick com um relogio
// absoluto (sem deriva) e so agenda o seguinte depois de o painel confirmar
// que tratou o anterior. Uma pausa do painel nao junta varios ticks em
// rajada, e o ritmo nao depende dos temporizadores da janela (no Windows
// ficam presos aos 15,6 ms).
const RELOGIO_WORKER_SRC = [
  'var ativo = false;',
  'var frameMs = 1000 / 60;',
  'var nextAt = 0;',
  'var timer = 0;',
  'function agendar() {',
  '  if (!ativo) return;',
  '  var espera = nextAt - performance.now();',
  '  if (espera < 0) espera = 0;',
  '  timer = setTimeout(disparar, espera);',
  '}',
  'function disparar() {',
  '  if (!ativo) return;',
  '  postMessage("tick");',
  '}',
  'self.onmessage = function (ev) {',
  '  var d = ev.data || {};',
  '  if (d.type === "start") {',
  '    ativo = true;',
  '    frameMs = 1000 / Math.max(5, Number(d.fps) || 30);',
  '    nextAt = performance.now();',
  '    agendar();',
  '  } else if (d.type === "ack") {',
  '    if (!ativo) return;',
  '    nextAt += frameMs;',
  '    var agora = performance.now();',
  '    if (nextAt < agora) nextAt = agora + frameMs;',
  '    agendar();',
  '  } else if (d.type === "stop") {',
  '    ativo = false;',
  '    clearTimeout(timer);',
  '  }',
  '};',
].join('\n');

function criarRelogioWorker(): Worker | null {
  try {
    if (typeof Worker !== 'function' || typeof Blob !== 'function') return null;
    const blob = new Blob([RELOGIO_WORKER_SRC], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    // Quando o worker ja arrancou, o script esta carregado e o URL pode sair.
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    return worker;
  } catch {
    return null;
  }
}

type VideoComContador = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

// Conta as imagens novas que um video recebe. requestVideoFrameCallback
// dispara uma vez por imagem nova entregue ao compositor, mesmo com o video
// fora do DOM (os videos da cena nao estao na pagina). Chama aoNovo em cada
// imagem nova (para marcar a cena suja) e devolve a funcao que para a contagem.
function seguirImagensNovas(
  video: HTMLVideoElement,
  seq: React.MutableRefObject<number>,
  aoNovo?: () => void,
): () => void {
  const v = video as VideoComContador;
  if (typeof v.requestVideoFrameCallback !== 'function') {
    return () => {};
  }
  let handle = 0;
  let ativo = true;
  const passo = () => {
    if (!ativo) return;
    seq.current += 1;
    if (aoNovo) aoNovo();
    try {
      handle = v.requestVideoFrameCallback!(passo);
    } catch {
      ativo = false;
    }
  };
  try {
    handle = v.requestVideoFrameCallback!(passo);
  } catch {
    ativo = false;
  }
  return () => {
    ativo = false;
    try {
      v.cancelVideoFrameCallback?.(handle);
    } catch {
      // ignore
    }
  };
}

// Descreve o que a captura entrega mesmo: '1920x1080 a 30 fps'. O tamanho vem
// do video (frames reais); o fps vem das definicoes da faixa.
function descreverCaptura(
  settings: MediaTrackSettings | undefined,
  videoWidth: number | undefined,
  videoHeight: number | undefined,
): string {
  const w = videoWidth && videoWidth > 0 ? videoWidth : Number(settings?.width) || 0;
  const h = videoHeight && videoHeight > 0 ? videoHeight : Number(settings?.height) || 0;
  const fps = Number(settings?.frameRate) || 0;
  const tamanho = w > 0 && h > 0 ? `${w}x${h}` : 'resolucao desconhecida';
  const taxa = fps > 0 ? `${Math.round(fps)} fps` : 'fps desconhecido';
  return `${tamanho} a ${taxa}`;
}

// Limites de captura do perfil: max corta uma fonte maior (4K ou 144 Hz) e
// ideal pede o tamanho certo. Usado no getDisplayMedia e no applyConstraints.
function limitesDeCaptura(profile: ResolutionProfile): MediaTrackConstraints {
  return {
    frameRate: { max: profile.fps, ideal: profile.fps },
    width: { max: profile.width, ideal: profile.width },
    height: { max: profile.height, ideal: profile.height },
  };
}

// Aplica os limites do perfil a faixa de video do ecra. Se o browser recusar,
// avisa e a composicao continua a encolher o quadro.
async function aplicarLimitesCaptura(
  stream: MediaStream | null,
  profile: ResolutionProfile,
  onLog: (message: string, level?: LogLevel) => void,
): Promise<boolean> {
  const track = stream?.getVideoTracks()[0];
  if (!track?.applyConstraints) return false;
  try {
    await track.applyConstraints(limitesDeCaptura(profile));
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog(`[CAPTURA] Nao foi possivel limitar a captura ao perfil: ${msg}`, 'warning');
    return false;
  }
}

// Nome do codificador para a consola: o CPU fica com o nome completo.
function nomeDoCodificador(codec: string): string {
  if (!codec) return 'desconhecido';
  return codec === 'libx264' ? 'CPU (libx264)' : codec;
}

// Duracao legivel no resumo: '5 min 12 s' ou '1 h 3 min 9 s'.
function formatarDuracao(segundos: number): string {
  const h = Math.floor(segundos / 3600);
  const m = Math.floor((segundos % 3600) / 60);
  const s = segundos % 60;
  if (h > 0) return `${h} h ${m} min ${s} s`;
  if (m > 0) return `${m} min ${s} s`;
  return `${s} s`;
}

interface LiveSenderHandle extends LiveSender {
  // Resolve quando o servidor confirma que o FFmpeg arrancou.
  started: Promise<void>;
}

// Envia o WebM do MediaRecorder para o servidor local, que o publica em RTMPS
// com o FFmpeg. A resposta do servidor e NDJSON: starting, log e end.
// Corre em segundo plano: quem chama recebe logo o controle, arranca o
// gravador e espera por `started`. Assim o corpo do pedido parte com dados em
// vez de ficar vazio a espera do gravador.
interface PanelVideoInfo {
  h264: boolean;
  width: number;
  height: number;
  bitrate: number;
}

function openLiveSender(
  cfg: StreamerConfig,
  callbacks: LiveSenderCallbacks,
  panel: PanelVideoInfo,
): LiveSenderHandle {
  let closed = false;
  let stopping = false;
  let started = false;
  let startedFlag = false;
  let cancelled = false;

  // Fecha quando o servidor abre. Ate la, a fila espera: todos os blocos
  // passam por ela pela ordem do MediaRecorder, incluindo os primeiros.
  let resolveStartGate: () => void = () => {};
  const startGate = new Promise<void>((resolve) => {
    resolveStartGate = resolve;
  });

  // Codigo de saida do FFmpeg, para o resumo do fim.
  let endCode: number | null = null;
  // Progresso do FFmpeg: fps real, frames repetidos e frames de saida.
  let envioFps: number | null = null;
  let framesRepetidos: number | null = null;
  let framesSaida: number | null = null;
  // Tempo de vida desta ligacao, para pesar o fps no resumo conjunto.
  let sendStartedAt: number | null = null;
  let sendEndedAt: number | null = null;
  // Modo do video escolhido pelo servidor: copia direta ou recodificacao.
  let videoCopy = false;
  let videoEncoder = cfg.encoder;

  let resolveStarted: () => void = () => {};
  let rejectStarted: (err: Error) => void = () => {};
  const startedPromise = new Promise<void>((resolve, reject) => {
    resolveStarted = resolve;
    rejectStarted = reject;
  });
  // Sem ninguem a esperar, uma falha nao pode aparecer como erro solto.
  startedPromise.catch(() => {});

  let resolveEnded: () => void = () => {};
  const endedPromise = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });

  let abort = new AbortController();
  const query = new URLSearchParams({
    key: cfg.stream_key.trim(),
    resolution: cfg.resolution,
    encoder: cfg.encoder,
    // Diz ao servidor se o painel envia H.264 e em que resolucao e bitrate.
    // So entao o FFmpeg copia o video sem recodificar (remux).
    panel: panel.h264 ? 'h264' : 'outro',
    panel_w: String(panel.width),
    panel_h: String(panel.height),
    panel_kbps: String(panel.bitrate),
  });
  const startUrl = `/api/live/start?${query.toString()}`;

  // A conversao Blob -> ArrayBuffer e assincrona. A fila envia os blocos ao
  // servidor por pedidos separados, preservando a ordem.
  const sendChunk = async (chunk: Uint8Array) => {
    if (closed) return;
    try {
      await fetch('/api/live/chunk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: chunk as BodyInit,
      });
    } catch {
      // O pedido pode falhar se a live ja tiver fechado.
    }
  };

  const writer = createOrderedBlobWriter(async (chunk) => {
    await startGate;
    if (closed || cancelled) return;
    await sendChunk(chunk);
  });

  const push = (blob: Blob) => {
    if (closed || stopping) return;
    writer.push(blob);
  };

  // Fecha o envio e espera pelo fim do FFmpeg. Funciona mesmo antes de o
  // pedido abrir.
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (!startedFlag) {
      // O servidor nunca abriu: nao ha para onde enviar. Liberta a fila.
      cancelled = true;
      resolveStartGate();
    }
    // Deixa sair todos os blocos que ja foram entregues, pela ordem certa.
    await writer.wait();
    closed = true;
    if (!started) {
      // Quem espera por `started` nao pode ficar preso depois de um Parar.
      resolveEnded();
      rejectStarted(new Error('Envio cancelado antes de arrancar.'));
    }
    // Pede ao servidor para fechar o stdin do FFmpeg: ele acaba de codificar,
    // sai e o evento 'end' chega com o fps, as repeticoes e o codigo.
    // Sem isto, o cliente esperava 15 s e cortava o pedido sem resumo.
    try {
      await fetch('/api/live/stop', { method: 'POST' });
    } catch {
      // Se falhar, o corte do pedido abaixo fecha o FFmpeg.
    }
    await Promise.race([
      endedPromise,
      new Promise<void>((resolve) => window.setTimeout(resolve, 15000)),
    ]);
    if (sendEndedAt === null) sendEndedAt = Date.now();
    abort.abort();
    await openLoop.catch(() => {});
  };

  // Falha antes do arranque: fecha o envio e avisa quem espera por `started`.
  const fail = (message: string) => {
    closed = true;
    cancelled = true;
    resolveStartGate();
    abort.abort();
    resolveEnded();
    rejectStarted(new Error(message));
  };

  const openLoop = (async () => {
    // Valida primeiro, sem corpo em streaming. Se o servidor recusar, o erro
    // chega depressa e nao deixa a reconexao presa.
    let prepare: Response;
    try {
      prepare = await fetch('/api/live/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: cfg.stream_key.trim(),
          resolution: cfg.resolution,
          encoder: cfg.encoder,
        }),
      });
    } catch {
      fail('Nao foi possivel ligar ao servidor local para o envio RTMPS.');
      return;
    }
    if (!prepare.ok) {
      const detail = (await prepare.json().catch(() => null)) as { error?: string } | null;
      fail(detail?.error || `O servidor recusou o envio (HTTP ${prepare.status}).`);
      return;
    }
    const prepareData = (await prepare.json().catch(() => null)) as {
      ok?: boolean;
      tested?: boolean;
      encoder?: string;
      requestedEncoder?: string;
      fallback?: boolean;
      testMs?: number;
    } | null;
    if (prepareData?.fallback) {
      callbacks.onLog(
        `[LIVE] Teste do FFmpeg antes da live: ${prepareData.requestedEncoder || 'hardware'} falhou; usar ${nomeDoCodificador(prepareData.encoder || '')}.`,
        'warning',
      );
    } else if (prepareData?.tested && prepareData.encoder) {
      callbacks.onLog(
        `[LIVE] Teste do FFmpeg antes da live: ${prepareData.encoder} OK${
          typeof prepareData.testMs === 'number' ? ` em ${prepareData.testMs} ms` : ''
        }.`,
        'info',
      );
    }

    // Um pedido so. O servidor cria o FFmpeg e mantem a resposta aberta para
    // os logs (NDJSON). Os blocos do gravador vao por pedidos separados.
    let response: Response | null = null;
    let motivo = '';
    const bodyAbort = new AbortController();
    // Hora do pedido. Comparada com a hora do servidor para explicar a falha.
    const pedidoEm = Date.now();
    const bodyTimer = window.setTimeout(() => bodyAbort.abort(), 25000);

    try {
      response = await fetch(startUrl, {
        method: 'POST',
        signal: bodyAbort.signal,
      });
      window.clearTimeout(bodyTimer);
      abort = bodyAbort;
    } catch (err) {
      window.clearTimeout(bodyTimer);
      motivo = bodyAbort.signal.aborted
        ? 'o servidor local nao respondeu em 25 s'
        : err instanceof Error
          ? `${err.name}: ${err.message}`
          : String(err);
      callbacks.onLog(
        `[LIVE] Envio recusado antes de comecar: ${motivo} (${Date.now() - pedidoEm} ms)`,
        'error',
      );
    }

    if (!response) {
      // Mostra o estado real do servidor local. Se responde ao /api/health, a
      // app esta viva e o problema esta na ligacao de envio, nao no programa.
      let saude = 'nao responde';
      let ultimoPedido: {
        status: string;
        receivedAt: number;
        ffmpegAt: number | null;
        endedAt: number | null;
        endCode: number | null;
        clientAborted: boolean;
        reason: string;
      } | null = null;
      try {
        const health = await fetch('/api/health', {
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        });
        const dados = (await health.json().catch(() => null)) as {
          ffmpegAvailable?: boolean;
          lastStream?: {
            status: string;
            receivedAt: number;
            ffmpegAt: number | null;
            endedAt: number | null;
            endCode: number | null;
            clientAborted: boolean;
            reason: string;
          } | null;
        } | null;
        ultimoPedido = dados?.lastStream ?? null;
        saude = !health.ok
          ? `responde com HTTP ${health.status}`
          : dados && dados.ffmpegAvailable === false
            ? 'responde, mas sem FFmpeg'
            : 'responde';
      } catch {
        saude = 'nao responde';
      }
      callbacks.onLog(
        `[LIVE] Servidor local ${saude} em /api/health.`,
        saude.startsWith('responde') ? 'info' : 'error',
      );

      // Diz onde a falha aconteceu: no painel, na chegada ao servidor ou no
      // arranque do FFmpeg. E o que faltava no caso do "Failed to fetch".
      const nosso = ultimoPedido && ultimoPedido.receivedAt >= pedidoEm - 2000 ? ultimoPedido : null;
      if (!nosso) {
        callbacks.onLog(
          '[LIVE] Diagnostico: o servidor nao recebeu o pedido de envio. A falha ficou entre o painel e o servidor.',
          'warning',
        );
      } else if (nosso.ffmpegAt) {
        callbacks.onLog(
          `[LIVE] Diagnostico: o pedido chegou ao servidor as ${new Date(
            nosso.receivedAt,
          ).toLocaleTimeString()} e o FFmpeg arrancou ${nosso.ffmpegAt - nosso.receivedAt} ms depois.`,
          'info',
        );
      } else {
        callbacks.onLog(
          `[LIVE] Diagnostico: o pedido chegou ao servidor as ${new Date(
            nosso.receivedAt,
          ).toLocaleTimeString()}, mas o FFmpeg nao arrancou (${nosso.status}${
            nosso.reason ? `: ${nosso.reason}` : ''
          }).`,
          'warning',
        );
      }

      if (motivo === 'o servidor local nao respondeu em 25 s') {
        fail(
          'O servidor local nao abriu o envio em 25 s. O FFmpeg pode estar bloqueado pelo antivirus ou ocupado.',
        );
        return;
      }
      fail(
        saude === 'nao responde'
          ? 'Nao foi possivel falar com o servidor local. Feche e abra a app e tente outra vez.'
          : `O servidor local responde, mas recusou a ligacao de envio (${motivo}). Feche e abra a app e tente outra vez.`,
      );
      return;
    }

    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: string } | null;
      fail(detail?.error || `O servidor recusou o envio (HTTP ${response.status}).`);
      return;
    }
    if (!response.body) {
      fail('O servidor nao devolveu resposta para o envio.');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let endError: string | null = null;
    const startTimer = window.setTimeout(() => {
      if (!started) {
        fail('O FFmpeg demorou demasiado a arrancar. Veja a consola.');
      }
    }, 20000);

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut = buffer.indexOf('\n');
        while (cut >= 0) {
          const line = buffer.slice(0, cut).trim();
          buffer = buffer.slice(cut + 1);
          cut = buffer.indexOf('\n');
          if (!line) continue;
          let event: {
            type?: string;
            ok?: boolean;
            encoder?: string;
            fallback?: boolean;
            server?: string;
            code?: number;
            level?: string;
            message?: string;
            error?: string;
            fps?: number | string | null;
            dupFrames?: number | string | null;
            outFrames?: number | string | null;
            encoderFailed?: boolean;
            videoCopy?: boolean;
            videoReason?: string;
            copyFailed?: boolean;
            decode?: string;
            decodeReason?: string;
            decodeFailed?: boolean;
            ffmpegPriority?: string;
            ffmpegPriorityError?: string;
          };
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (event.type === 'starting') {
            window.clearTimeout(startTimer);
            if (sendStartedAt === null) sendStartedAt = Date.now();
            const encoder = event.encoder || cfg.encoder;
            videoCopy = Boolean(event.videoCopy);
            videoEncoder = encoder;
            callbacks.onLog(`[LIVE] Servidor: ${event.server || 'Facebook (RTMPS)'}.`, 'info');
            if (event.videoCopy) {
              callbacks.onLog(
                '[LIVE] Servidor pronto. A enviar para o Facebook sem recodificar o video (copia H.264).',
                'info',
              );
              callbacks.onLog(
                '[LIVE] Video: remux direto (copia H.264, sem recodificar).',
                'info',
              );
            } else {
              callbacks.onLog(`[LIVE] Servidor pronto. A enviar para o Facebook com ${encoder}.`, 'info');
              callbacks.onLog(
                `[LIVE] Video: recodificar${
                  event.videoReason ? ` (${event.videoReason})` : ''
                }.`,
                'info',
              );
              if (event.decode === 'd3d11va') {
                callbacks.onLog('[LIVE] Descodificacao do video: d3d11va (hardware).', 'info');
              } else {
                callbacks.onLog(
                  `[LIVE] Descodificacao do video: software${
                    event.decodeReason ? ` (${event.decodeReason})` : ''
                  }.`,
                  'info',
                );
              }
            }
            if (event.ffmpegPriority === 'below-normal') {
              callbacks.onLog(
                '[LIVE] FFmpeg com prioridade Below Normal no Windows (nao rouba CPU ao jogo).',
                'info',
              );
            } else if (event.ffmpegPriorityError) {
              callbacks.onLog(
                `[LIVE] Nao foi possivel baixar a prioridade do FFmpeg: ${event.ffmpegPriorityError}`,
                'warning',
              );
            }
            if (event.fallback) {
              callbacks.onLog(
                `[LIVE] O codificador escolhido falhou. Usei ${nomeDoCodificador(encoder)}.`,
                'warning',
              );
            }
            // Se o servidor demorou, fica registado. Abaixo de 2 s nao vale.
            const demora = Date.now() - pedidoEm;
            if (demora > 2000) {
              callbacks.onLog(`[LIVE] O servidor demorou ${demora} ms a abrir o envio.`, 'warning');
            }
            callbacks.onStarted(event.videoCopy ? 'H.264 (copia direta)' : encoder);
            started = true;
            startedFlag = true;
            // A fila sequencial arranca agora, com os primeiros blocos.
            resolveStartGate();
            resolveStarted();
          } else if (event.type === 'log' && event.message) {
            callbacks.onLog(
              `[FFMPEG] ${event.message}`,
              event.level === 'error' ? 'error' : 'warning',
            );
          } else if (event.type === 'end') {
            sendEndedAt = Date.now();
            if (event.encoderFailed) {
              callbacks.onLog(
                '[LIVE] O codificador de hardware falhou. As proximas ligacoes escolhem outro codificador.',
                'warning',
              );
            }
            if (event.decodeFailed) {
              callbacks.onLog(
                '[LIVE] A descodificacao por hardware (d3d11va) falhou. As proximas ligacoes usam software.',
                'warning',
              );
            }
            if (event.copyFailed) {
              callbacks.onLog(
                '[LIVE] A copia direta do H.264 falhou. As proximas ligacoes recodificam.',
                'warning',
              );
            }
            if (typeof event.code === 'number') {
              endCode = event.code;
            }
            const lerNumero = (valor: number | string | null | undefined): number | null => {
              if (valor === null || valor === undefined || valor === '') return null;
              const numero = Number(valor);
              return Number.isFinite(numero) ? numero : null;
            };
            envioFps = lerNumero(event.fps) ?? envioFps;
            framesRepetidos = lerNumero(event.dupFrames) ?? framesRepetidos;
            framesSaida = lerNumero(event.outFrames) ?? framesSaida;
            if (!event.ok) {
              endError = event.error || 'O FFmpeg terminou a transmissao.';
            }
            if (!started) {
              window.clearTimeout(startTimer);
              fail(endError || 'O FFmpeg nao arrancou.');
            }
            return;
          }
        }
      }
    } catch (err) {
      endError = err instanceof Error ? err.message : String(err);
      if (!started) {
        window.clearTimeout(startTimer);
        fail(endError);
      }
    } finally {
      window.clearTimeout(startTimer);
      if (sendEndedAt === null) sendEndedAt = Date.now();
      resolveEnded();
      if (started && !stopping) {
        callbacks.onEnded(endError);
      }
    }
  })();

  void openLoop;

  return {
    push,
    stop,
    started: startedPromise,
    exitCode: () => endCode,
    stats: () => ({
      sendFps: envioFps,
      dupFrames: framesRepetidos,
      outFrames: framesSaida,
      sendSeconds:
        sendStartedAt !== null && sendEndedAt !== null
          ? Math.max(0, (sendEndedAt - sendStartedAt) / 1000)
          : 0,
      exitCode: endCode,
      videoCopy,
      encoder: videoEncoder,
    }),
  };
}

// Leitura do nivel de um analisador do mixer (0 a 1). Devolve null quando
// nao ha faixa ligada, para o painel mostrar 'sem leitura'.
function peakOf(analyser: AnalyserNode | null, active: boolean): number | null {
  if (!analyser || !active) return null;
  const buf = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(buf);
  let maxDev = 0;
  for (let i = 0; i < buf.length; i++) {
    const dev = Math.abs((buf[i] - 128) / 128);
    if (dev > maxDev) maxDev = dev;
  }
  return Math.min(1, maxDev);
}

export function useStreamEngine({
  getConfig,
  getAlertText,
  onLog,
  onFooter,
  onEnvProblems,
  onSessionStopped,
}: UseStreamEngineOptions) {
  const [audioDevices, setAudioDevices] = useState<MediaDeviceOption[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceOption[]>([]);
  const [runState, setRunState] = useState<StreamRunState>('stopped');
  const [busy, setBusy] = useState(false);
  const [selftestRunning, setSelftestRunning] = useState(false);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewStatus, setPreviewStatus] = useState<
    'Parada.' | 'A preparar a captura...' | 'A receber imagens...'
  >('Parada.');
  const [screenActive, setScreenActive] = useState(false);
  const [screenSourceName, setScreenSourceName] = useState('');
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [sourcePickerLoading, setSourcePickerLoading] = useState(false);
  const [sourcePickerError, setSourcePickerError] = useState('');
  const [sourcePickerWithAudio, setSourcePickerWithAudio] = useState(true);
  const [desktopSources, setDesktopSources] = useState<DesktopSource[]>([]);
  const [micMuted, setMicMuted] = useState(false);
  const [webcamPhotoUrl, setWebcamPhotoUrl] = useState<string | null>(null);
  const [encoderInUse, setEncoderInUse] = useState<string>('');
  const [azmqServerOk, setAzmqServerOk] = useState<boolean | null>(null);
  const [ffmpegServerOk, setFfmpegServerOk] = useState<boolean>(false);

  // Medidores (200 ms) e relogio/estatisticas (1 s) fora do estado do React:
  // so os componentes pequenos que os mostram voltam a desenhar.
  const liveDisplayRef = useRef<LiveDisplayStore | null>(null);
  if (!liveDisplayRef.current) {
    liveDisplayRef.current = createLiveDisplayStore();
  }
  const liveDisplay = liveDisplayRef.current;

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const overlayImageRef = useRef<HTMLImageElement | null>(null);
  const overlayLoadedUrlRef = useRef<string>('');

  const screenStreamRef = useRef<MediaStream | null>(null);
  const sourcePickerResolveRef = useRef<((choice: SourceChoice | null) => void) | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const webcamDeviceActiveRef = useRef<string>('');
  const micStreamRef = useRef<MediaStream | null>(null);
  const systemAudioStreamRef = useRef<MediaStream | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const micGainNodeRef = useRef<GainNode | null>(null);
  const gameGainNodeRef = useRef<GainNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const gameAnalyserRef = useRef<AnalyserNode | null>(null);
  const mixedDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const gameSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const liveSenderRef = useRef<LiveSender | null>(null);
  const stopSessionRef = useRef<(() => Promise<void>) | null>(null);
  const stoppingRef = useRef(false);
  const combinedStreamRef = useRef<MediaStream | null>(null);
  const recorderMimeRef = useRef('');
  // Diagnostico de GPU e do codificador do painel da ultima live. Vai para o
  // resumo no fim.
  const gpuResumoRef = useRef<GpuResumo | null>(null);
  const h264ResumoRef = useRef<H264Diagnostico | null>(null);
  const codecPainelRef = useRef<CodecPainelDiagnostico | null>(null);
  const liveGenerationRef = useRef(0);
  const reconnectingRef = useRef(false);
  // A live ainda esta a arrancar (antes de o estado passar a 'live').
  const liveStartingRef = useRef(false);
  // Erro de queda que chegou durante o arranque, para tratar depois.
  const pendingDropRef = useRef<{ error: string | null } | null>(null);
  const reconnectAbortRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectCancelRef = useRef<(() => void) | null>(null);
  const handleLiveDropRef = useRef<(error: string | null) => void>(() => {});
  const recordedChunksRef = useRef<Blob[]>([]);
  const compositorTimerRef = useRef<number | null>(null);
  // Relogio do compositor em Web Worker (quando o Worker existe).
  const relogioWorkerRef = useRef<Worker | null>(null);
  // Faixa do canvas.captureStream(0): cada composicao pede uma imagem.
  const captureTrackRef = useRef<CanvasCaptureMediaStreamTrack | null>(null);
  // Caminho direto: a faixa do ecra segue para o MediaRecorder sem canvas.
  const caminhoDiretoRef = useRef(false);
  // Ultima contagem de imagens da fonte no inicio da janela de stats. No
  // caminho direto, os quadros enviados sao as imagens novas da fonte.
  const ultimoSeqEcraRef = useRef(0);
  // Se ja avisou que um banner de alerta nao aparece no caminho direto.
  const alertaDiretoAvisadoRef = useRef(false);
  // Tamanho real do video que o painel entrega (faixa direta ou canvas).
  const painelDimensoesRef = useRef({ width: 0, height: 0 });
  const startedAtRef = useRef<number>(0);
  // Quadros entregues ao codificador do painel no caminho canvas: um por
  // desenho e um a cada QUADRO_PARADO_MS em cena parada. Da o fps de captura
  // e as quedas. Na gravacao de teste (captureStream a fps fixo) conta um por
  // tick. No caminho direto nao e usado.
  const framesEnviadosRef = useRef<number>(0);
  // Quadros em que a cena foi composta outra vez. Com a cena parada fica
  // muito abaixo dos enviados.
  const framesDesenhadosRef = useRef<number>(0);
  // Contadores de imagens novas da fonte e da webcam (sobem quando chega
  // imagem nova). No caminho direto dao os quadros enviados; no canvas
  // marcam a cena suja para a compor outra vez.
  const screenFrameSeqRef = useRef(0);
  const webcamFrameSeqRef = useRef(0);
  // Marca de cena suja: fica verdadeira quando a cena muda (imagem nova da
  // fonte ou da webcam, configuracao, alerta ou overlay). O canvas so e
  // composto quando a marca esta verdadeira, ou na contagem e no relogio.
  const cenaSujaRef = useRef(true);
  // Ultima configuracao e ultimo alerta vistos pelo compositor, para marcar a
  // cena suja sem construir uma assinatura em cada tick.
  const ultimaConfigRef = useRef<StreamerConfig | null>(null);
  const ultimoAlertaRef = useRef<string | null>(null);
  // Momento do ultimo redesenho (limite de 250 ms com contagem ou relogio).
  const lastSceneDrawAtRef = useRef(0);
  // Caminho canvas: momento do ultimo quadro pedido ao MediaRecorder
  // (desenho ou imagem repetida de cena parada).
  const ultimoQuadroPedidoAtRef = useRef(0);
  // Ticks da janela de stats em que a cena estava parada no canvas (envio
  // reduzido de proposito). Servem para nao contar quedas nem avaliar a
  // qualidade nesses periodos.
  const ticksParadosRef = useRef(0);
  // Aviso unico no log por arranque do compositor quando a cena para.
  const avisoCenaParadaRef = useRef(false);
  const pararContadoresRef = useRef<Array<() => void>>([]);
  const statsWindowStartRef = useRef<number>(0);
  // Cache das linhas do banner de alerta, para nao medir texto em cada frame.
  const alertLinesCacheRef = useRef<{ text: string; font: number; maxW: number; lines: string[] } | null>(
    null,
  );
  const recordedBytesWindowRef = useRef<number>(0);
  // Somas da sessao para o resumo do fim: frames, bytes, quedas e segundos.
  const sessionSumRef = useRef({ enviados: 0, desenhados: 0, bytes: 0, lost: 0, seconds: 0 });
  // Todas as ligacoes que arrancaram nesta live, para somar no resumo.
  const liveConnectionsRef = useRef<LiveSender[]>([]);
  // Fim da contagem da cena de espera. 0 quando nao ha contagem a correr.
  const waitingUntilRef = useRef<number>(0);
  // Segundos seguidos com a qualidade em baixo, e se ja avisou.
  const lowQualitySecondsRef = useRef(0);
  const lowQualityWarnedRef = useRef(false);

  const watchMicRef = useRef(new SilenceWatcher(LEVEL_SILENCE_SECONDS));
  const watchGameRef = useRef(new SilenceWatcher(LEVEL_SILENCE_GAME_SECONDS));
  const micMutedRef = useRef(false);
  const gameOriginRef = useRef<'loopback' | 'fonte' | 'nenhuma'>('nenhuma');
  const runStateRef = useRef<StreamRunState>('stopped');
  const previewActiveRef = useRef(false);
  // Momento da ultima copia da cena para o canvas da pre-visualizacao.
  const lastMirrorAtRef = useRef(0);
  const alertSoundFileRef = useRef<File | null>(null);
  const alertSoundFileUrlRef = useRef<string>('');
  const defaultAlertBufferRef = useRef<AudioBuffer | null>(null);

  useEffect(() => {
    micMutedRef.current = micMuted;
    runStateRef.current = runState;
    previewActiveRef.current = previewActive;
  }, [micMuted, runState, previewActive]);

  const ensureOverlayImageLoaded = useCallback((dataUrl: string) => {
    if (!dataUrl) {
      if (overlayImageRef.current || overlayLoadedUrlRef.current) {
        overlayImageRef.current = null;
        overlayLoadedUrlRef.current = '';
        cenaSujaRef.current = true;
      }
      return;
    }
    // Ja carregada, a carregar ou com erro: nao repete o pedido no mesmo URL.
    // Um URL novo (ou vazio) volta a tentar.
    if (overlayLoadedUrlRef.current === dataUrl) {
      return;
    }
    overlayLoadedUrlRef.current = dataUrl;
    const img = new Image();
    img.onload = () => {
      overlayImageRef.current = img;
      cenaSujaRef.current = true;
    };
    img.onerror = () => {
      overlayImageRef.current = null;
      cenaSujaRef.current = true;
    };
    img.src = dataUrl;
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      // 48 kHz: e a taxa do Windows e do Opus. Evita reamostrar o som duas vezes.
      const ctx = new Ctx({ sampleRate: 48000 });
      const micGain = ctx.createGain();
      const gameGain = ctx.createGain();
      const micAnalyser = ctx.createAnalyser();
      const gameAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 256;
      gameAnalyser.fftSize = 256;
      const dest = ctx.createMediaStreamDestination();

      micGain.connect(micAnalyser);
      micAnalyser.connect(dest);

      gameGain.connect(gameAnalyser);
      gameAnalyser.connect(dest);

      audioCtxRef.current = ctx;
      micGainNodeRef.current = micGain;
      gameGainNodeRef.current = gameGain;
      micAnalyserRef.current = micAnalyser;
      gameAnalyserRef.current = gameAnalyser;
      mixedDestRef.current = dest;
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const connectMicStream = useCallback(
    async (deviceId: string) => {
      if (micSourceRef.current) {
        try {
          micSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        micSourceRef.current = null;
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }

      if (!deviceId || !navigator.mediaDevices?.getUserMedia) {
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId === 'default' ? true : { deviceId: { exact: deviceId } },
          video: false,
        });
        micStreamRef.current = stream;
        const ctx = ensureAudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const cfg = getConfig();
        const gainVal = micMutedRef.current ? 0 : clampGain(cfg.mic_volume);
        if (micGainNodeRef.current) {
          micGainNodeRef.current.gain.value = gainVal;
          source.connect(micGainNodeRef.current);
        }
        micSourceRef.current = source;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !micMutedRef.current;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[MIC] Não foi possível abrir o microfone: ${msg}`, 'warning');
      }
    },
    [ensureAudioContext, getConfig, onLog],
  );

  const connectGameAudioFromStream = useCallback(
    (stream: MediaStream | null) => {
      if (gameSourceRef.current) {
        try {
          gameSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        gameSourceRef.current = null;
      }
      if (!stream || stream.getAudioTracks().length === 0) {
        return;
      }
      const ctx = ensureAudioContext();
      const audioOnly = new MediaStream(stream.getAudioTracks());
      const source = ctx.createMediaStreamSource(audioOnly);
      if (gameGainNodeRef.current) {
        gameGainNodeRef.current.gain.value = clampGain(getConfig().game_volume);
        source.connect(gameGainNodeRef.current);
      }
      gameSourceRef.current = source;
    },
    [ensureAudioContext, getConfig],
  );

  const stopSystemAudioStream = useCallback(() => {
    if (systemAudioStreamRef.current) {
      systemAudioStreamRef.current.getTracks().forEach((t) => t.stop());
      systemAudioStreamRef.current = null;
    }
  }, []);

  // So se usa quando a primeira captura vem sem audio. Pede-se o loopback do
  // ecra em separado e usa-se so a faixa de audio; o video fica vivo mas nao
  // entra na cena.
  const captureSystemAudioStream = useCallback(async (): Promise<MediaStream | null> => {
    if (!window.desktop?.requestSystemAudio || !navigator.mediaDevices?.getDisplayMedia) {
      return null;
    }
    stopSystemAudioStream();
    try {
      const ok = await window.desktop.requestSystemAudio();
      if (!ok) return null;
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 1 },
        audio: true,
      });
      const tracks = stream.getAudioTracks();
      if (tracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        onLog(
          '[CAPTURA] O Windows nao entregou audio do sistema. Verifique a saida de som e o modo exclusivo.',
          'warning',
        );
        return null;
      }
      systemAudioStreamRef.current = stream;
      onLog(
        `[CAPTURA] Audio do sistema ligado em separado (${tracks[0].label || 'loopback'}).`,
        'info',
      );
      return stream;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[CAPTURA] Nao foi possivel capturar o audio do sistema: ${msg}`, 'warning');
      return null;
    }
  }, [onLog, stopSystemAudioStream]);

  const refreshDevices = useCallback(async () => {
    onFooter('A procurar dispositivos...');
    if (!navigator.mediaDevices?.enumerateDevices) {
      onLog('[DISPOSITIVOS] API navigator.mediaDevices indisponível neste navegador.', 'warning');
      onFooter('Sem suporte de dispositivos no navegador.');
      return;
    }

    try {
      let list = await navigator.mediaDevices.enumerateDevices();
      const hasLabels = list.some((d) => Boolean(d.label));
      if (!hasLabels && navigator.mediaDevices.getUserMedia) {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          probe.getTracks().forEach((t) => t.stop());
          list = await navigator.mediaDevices.enumerateDevices();
        } catch {
          try {
            const probeAudio = await navigator.mediaDevices.getUserMedia({ audio: true });
            probeAudio.getTracks().forEach((t) => t.stop());
            list = await navigator.mediaDevices.enumerateDevices();
          } catch {
            // Permission declined or no hardware attached
          }
        }
      }

      const audios: MediaDeviceOption[] = [];
      const videos: MediaDeviceOption[] = [];
      let audioIdx = 1;
      let videoIdx = 1;

      for (const dev of list) {
        if (dev.kind === 'audioinput') {
          audios.push({
            deviceId: dev.deviceId,
            label: dev.label || `Microfone ${audioIdx++}`,
          });
        } else if (dev.kind === 'videoinput') {
          videos.push({
            deviceId: dev.deviceId,
            label: dev.label || `Webcam ${videoIdx++}`,
          });
        }
      }

      setAudioDevices(audios);
      setVideoDevices(videos);

      if (audios.length === 0 && videos.length === 0) {
        onLog('[DISPOSITIVOS] Nenhum dispositivo encontrado no navegador.', 'warning');
        onFooter('Sem dispositivos: verifique as permissões do navegador.');
      } else {
        onLog(
          `[DISPOSITIVOS] ${audios.length} entradas de áudio, ${videos.length} câmaras encontradas.`,
          'info',
        );
        onFooter('Dispositivos atualizados.');
      }

      const selectedMic = getConfig().mic_device || audios[0]?.deviceId || '';
      if (selectedMic && audios.some((a) => a.deviceId === selectedMic)) {
        await connectMicStream(selectedMic);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[DISPOSITIVOS] Erro ao listar dispositivos: ${msg}`, 'warning');
      onFooter('Erro ao procurar dispositivos.');
    }
  }, [connectMicStream, getConfig, onFooter, onLog]);

  const checkEnvironment = useCallback(async () => {
    const problems: string[] = [];
    if (typeof MediaRecorder === 'undefined') {
      problems.push('MediaRecorder');
      onLog('[AMBIENTE] MediaRecorder indisponível neste navegador.', 'warning');
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      problems.push('getDisplayMedia');
      onLog('[AMBIENTE] Captura de ecrã (getDisplayMedia) indisponível neste navegador.', 'warning');
    }

    try {
      const resp = await fetch('/api/health');
      const health = (await resp.json()) as {
        ffmpegAvailable: boolean;
        ffmpegVersion: string | null;
        azmqSupported: boolean;
      };
      setFfmpegServerOk(health.ffmpegAvailable);
      setAzmqServerOk(health.azmqSupported);

      if (health.ffmpegAvailable) {
        onLog(`[AMBIENTE] Servidor Node.js pronto. FFmpeg detetado: ${health.ffmpegVersion || 'ffmpeg'}`, 'info');
      } else {
        onLog(
          '[AMBIENTE] FFmpeg nao encontrado. Gravar e alertas funcionam; o envio RTMPS nao.',
          'warning',
        );
      }
    } catch {
      onLog('[AMBIENTE] Servidor backend indisponível para verificação.', 'warning');
    }

    // Diagnostico de GPU e H.264 por hardware: fica no log da sessao.
    const perfil = RESOLUTIONS[getConfig().resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
    const [gpu, h264] = await Promise.all([lerDiagnosticoGpu(), testarH264Hardware(perfil)]);
    onLog(
      `[GPU] ${gpu.resumo.texto}.${gpu.resumo.aviso ? ` AVISO: ${gpu.resumo.aviso}` : ''}`,
      gpu.resumo.aviso ? 'warning' : 'info',
    );
    onLog(
      `[GPU] ${h264.texto}.${h264.aviso ? ` AVISO: ${h264.aviso}` : ''}`,
      h264.aviso ? 'warning' : 'info',
    );

    onEnvProblems(problems);
  }, [getConfig, onEnvProblems, onLog]);

  const getHiddenVideo = (
    ref: React.MutableRefObject<HTMLVideoElement | null>,
    imagensRef: React.MutableRefObject<number>,
  ) => {
    if (!ref.current) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      ref.current = v;
      pararContadoresRef.current.push(
        seguirImagensNovas(v, imagensRef, () => {
          cenaSujaRef.current = true;
        }),
      );
    }
    return ref.current;
  };

  const getCompositorCanvas = (width: number, height: number) => {
    if (!compositorCanvasRef.current) {
      compositorCanvasRef.current = document.createElement('canvas');
    }
    if (compositorCanvasRef.current.width !== width || compositorCanvasRef.current.height !== height) {
      compositorCanvasRef.current.width = width;
      compositorCanvasRef.current.height = height;
    }
    return compositorCanvasRef.current;
  };

  // Entrega ao MediaRecorder o quadro que esta no canvas e conta-o. Cada
  // redesenho chama isto; em cena parada o tick chama-o so a cada
  // QUADRO_PARADO_MS. Na gravacao de teste (sem faixa de captura explicita) o
  // tick chama-o em todos os ticks, so para contar.
  const enviarQuadroAtual = useCallback(() => {
    framesEnviadosRef.current += 1;
    // Captura explicita: uma imagem por cada composicao. Assim o
    // MediaRecorder recebe exatamente os quadros que foram desenhados.
    const track = captureTrackRef.current;
    if (track) {
      try {
        track.requestFrame();
      } catch {
        // A faixa pode ja ter fechado.
      }
    }
  }, []);

  const drawCompositorFrame = useCallback(() => {
    const cfg = getConfig();
    const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
    const canvas = getCompositorCanvas(profile.width, profile.height);
    // Canvas opaco: a imagem vai para video, sem canal alfa. Gasta menos e
    // evita o aviso de alpha do VP8.
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    ensureOverlayImageLoaded(cfg.overlay_data_url);

    // 1. Background / Screen Capture
    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, profile.width, profile.height);

    const screenVid = screenVideoRef.current;
    if (screenVid && screenVid.readyState >= 2 && screenVid.videoWidth > 0) {
      const scale = Math.min(profile.width / screenVid.videoWidth, profile.height / screenVid.videoHeight);
      const drawW = screenVid.videoWidth * scale;
      const drawH = screenVid.videoHeight * scale;
      const dx = (profile.width - drawW) / 2;
      const dy = (profile.height - drawH) / 2;
      ctx.drawImage(screenVid, dx, dy, drawW, drawH);
    } else if (cfg.waiting_enabled) {
      // Sem captura e com a espera ligada: contagem decrescente na cena.
      desenharEspera(ctx, profile, cfg, waitingUntilRef.current);
    } else {
      const grad = ctx.createLinearGradient(0, 0, profile.width, profile.height);
      grad.addColorStop(0, '#14141c');
      grad.addColorStop(1, '#1b1d29');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, profile.width, profile.height);
      ctx.fillStyle = '#8a8a95';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Cena sem captura de ecrã — clique em "Escolher Ecrã / Jogo"',
        profile.width / 2,
        profile.height / 2,
      );
    }

    // 2. Webcam Overlay
    const webcamVid = webcamVideoRef.current;
    if (cfg.webcam_enabled && webcamVid && webcamVid.readyState >= 2 && webcamVid.videoWidth > 0) {
      const camRatio = webcamVid.videoHeight / webcamVid.videoWidth || 9 / 16;
      const camW = Math.round(profile.width * (cfg.webcam_scale || 0.25));
      const camH = Math.round(camW * camRatio);
      const margin = Math.round(profile.width * 0.03);
      let camX = profile.width - camW - margin;
      let camY = profile.height - camH - margin;

      switch (cfg.webcam_position) {
        case 'Canto Inferior Esquerdo':
          camX = margin;
          camY = profile.height - camH - margin;
          break;
        case 'Canto Superior Direito':
          camX = profile.width - camW - margin;
          camY = margin;
          break;
        case 'Canto Superior Esquerdo':
          camX = margin;
          camY = margin;
          break;
        default:
          break;
      }

      ctx.save();
      if (cfg.webcam_rounded) {
        drawRoundedRectPath(ctx, camX, camY, camW, camH, 16);
        ctx.clip();
      }
      if (cfg.webcam_mirror) {
        ctx.translate(camX + camW, camY);
        ctx.scale(-1, 1);
        ctx.drawImage(webcamVid, 0, 0, camW, camH);
      } else {
        ctx.drawImage(webcamVid, camX, camY, camW, camH);
      }
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 3;
      if (cfg.webcam_rounded) {
        drawRoundedRectPath(ctx, camX, camY, camW, camH, 16);
        ctx.stroke();
      } else {
        ctx.strokeRect(camX, camY, camW, camH);
      }
      ctx.restore();
    }

    // 3. Custom Scene Overlay Image (PNG / Frame / Logo)
    const overlayImg = overlayImageRef.current;
    if (cfg.overlay_enabled && overlayImg && overlayImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = Math.max(0.1, Math.min(1.0, cfg.overlay_opacity ?? 1.0));
      if (cfg.overlay_position === 'Ecrã Inteiro (Moldura)') {
        ctx.drawImage(overlayImg, 0, 0, profile.width, profile.height);
      } else {
        const aspect = overlayImg.naturalHeight / overlayImg.naturalWidth || 1;
        const ovW = Math.round(profile.width * (cfg.overlay_scale || 0.25));
        const ovH = Math.round(ovW * aspect);
        const margin = Math.round(profile.width * 0.025);
        let ovX = margin;
        let ovY = margin;

        switch (cfg.overlay_position) {
          case 'Canto Superior Direito':
            ovX = profile.width - ovW - margin;
            ovY = margin;
            break;
          case 'Canto Inferior Esquerdo':
            ovX = margin;
            ovY = profile.height - ovH - margin;
            break;
          case 'Canto Inferior Direito':
            ovX = profile.width - ovW - margin;
            ovY = profile.height - ovH - margin;
            break;
          case 'Centro':
            ovX = Math.round((profile.width - ovW) / 2);
            ovY = Math.round((profile.height - ovH) / 2);
            break;
          default:
            break;
        }
        ctx.drawImage(overlayImg, ovX, ovY, ovW, ovH);
      }
      ctx.restore();
    }

    // 3b. Overlays da galeria (molduras, barras, relogio, cartoes).
    // Ficam por baixo do banner de alerta.
    const presets = Array.isArray(cfg.overlay_presets) ? cfg.overlay_presets : [];
    if (presets.length > 0) {
      drawOverlayPresets(ctx, presets, {
        width: profile.width,
        height: profile.height,
        text: cfg.overlay_text || '',
        color: cfg.overlay_color || '#2f6fed',
      });
    }

    // 4. Alert Banner (wrapped cleanly inside canvas)
    const alertText = cfg.alert_banner_enabled !== false ? getAlertText().trim() : '';
    if (alertText) {
      ctx.save();
      ctx.font = `bold ${profile.font}px Arial, system-ui, sans-serif`;
      const maxTextWidth = profile.width - 140;
      const cache = alertLinesCacheRef.current;
      let lines: string[];
      if (cache && cache.text === alertText && cache.font === profile.font && cache.maxW === maxTextWidth) {
        lines = cache.lines;
      } else {
        const words = alertText.split(' ');
        lines = [];
        let current = '';
        for (const word of words) {
          const test = current ? `${current} ${word}` : word;
          if (ctx.measureText(test).width <= maxTextWidth || !current) {
            current = test;
          } else {
            lines.push(current);
            current = word;
          }
        }
        if (current) lines.push(current);
        alertLinesCacheRef.current = { text: alertText, font: profile.font, maxW: maxTextWidth, lines };
      }
      const visibleLines = lines.slice(0, 2);

      const maxLineW = Math.max(...visibleLines.map((l) => ctx.measureText(l).width));
      const padX = 24;
      const padY = 14;
      const lineHeight = Math.round(profile.font * 1.25);
      const boxW = Math.min(profile.width - 80, maxLineW + padX * 2);
      const boxH = visibleLines.length * lineHeight + padY * 2;
      const boxX = (profile.width - boxW) / 2;
      const boxY = cfg.alert_position === 'Fundo Centro' ? profile.height - boxH - 48 : 48;

      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 12);
      ctx.fillStyle = 'rgba(17, 17, 22, 0.82)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = cfg.alert_color || '#2f6fed';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      visibleLines.forEach((line, idx) => {
        const ty = boxY + padY + lineHeight * (idx + 0.5);
        ctx.fillText(line, profile.width / 2, ty);
      });
      ctx.restore();
    }

    // 5. Espelho para o canvas da pre-visualizacao, so quando vale a pena:
    // pre-visualizacao aberta, janela visivel (nao minimizada) e canvas do
    // painel a vista (separador ativo). Copia no maximo a cada 80 ms (cerca
    // de 12 fps) e para um canvas pequeno (480x270 no painel), para gastar
    // menos CPU do que copiar a cena inteira em todos os quadros.
    if (previewActiveRef.current && previewCanvasRef.current) {
      const agoraEspelho = performance.now();
      if (agoraEspelho - lastMirrorAtRef.current >= MIRROR_INTERVAL_MS) {
        const pCanvas = previewCanvasRef.current;
        const janelaVisivel =
          !document.hidden && document.visibilityState === 'visible';
        const canvasAVista =
          pCanvas.getClientRects().length > 0 &&
          pCanvas.offsetWidth > 0 &&
          pCanvas.offsetHeight > 0;
        if (janelaVisivel && canvasAVista) {
          const pCtx = pCanvas.getContext('2d');
          if (pCtx) {
            pCtx.drawImage(canvas, 0, 0, pCanvas.width, pCanvas.height);
            lastMirrorAtRef.current = agoraEspelho;
          }
        }
      }
    }

    framesDesenhadosRef.current += 1;
    enviarQuadroAtual();
  }, [enviarQuadroAtual, ensureOverlayImageLoaded, getAlertText, getConfig]);

  const stopCompositorLoop = useCallback(() => {
    if (compositorTimerRef.current !== null) {
      window.clearTimeout(compositorTimerRef.current);
      compositorTimerRef.current = null;
    }
    if (relogioWorkerRef.current) {
      try {
        relogioWorkerRef.current.terminate();
      } catch {
        // ignore
      }
      relogioWorkerRef.current = null;
    }
    // Sem cena a correr nao ha contagem.
    waitingUntilRef.current = 0;
    // O proximo arranque desenha logo o primeiro quadro.
    cenaSujaRef.current = true;
    ultimaConfigRef.current = null;
    ultimoAlertaRef.current = null;
    lastSceneDrawAtRef.current = 0;
    ultimoQuadroPedidoAtRef.current = 0;
    ticksParadosRef.current = 0;
  }, []);

  const startCompositorLoop = useCallback(
    (fps: number) => {
      stopCompositorLoop();
      ultimoQuadroPedidoAtRef.current = performance.now();
      ticksParadosRef.current = 0;
      avisoCenaParadaRef.current = false;
      // A contagem da cena de espera comeca com a cena.
      const cfg = getConfig();
      waitingUntilRef.current = cfg.waiting_enabled
        ? Date.now() + Math.max(1, Math.round(cfg.waiting_minutes)) * 60_000
        : 0;
      // Relogio absoluto: cada quadro soma 1000/fps ms. A media fica nos fps
      // pedidos (60), sem o desvio de um intervalo fixo de 16 ms (62.5 fps).
      // Se um quadro atrasar mais do que um periodo, reancora para nao
      // disparar uma rajada de imagens seguidas.
      const frameMs = 1000 / Math.max(5, fps);
      const tick = () => {
        const agora = performance.now();
        const cfg = getConfig();
        const alerta = getAlertText().trim();
        // Marca de cena suja: imagens novas da fonte e da webcam marcam-na no
        // requestVideoFrameCallback; configuracao e alerta marcam-se aqui.
        if (cfg !== ultimaConfigRef.current || alerta !== ultimoAlertaRef.current) {
          ultimaConfigRef.current = cfg;
          ultimoAlertaRef.current = alerta;
          cenaSujaRef.current = true;
        }
        // A contagem da cena de espera e o relogio do overlay mudam com o
        // tempo: nesses casos ha um redesenho de seguranca a cada 250 ms. Sem
        // contagem nem relogio, a cena parada nao e redesenhada.
        const screenVid = screenVideoRef.current;
        const semEcra = !(
          screenVid &&
          screenVid.readyState >= 2 &&
          screenVid.videoWidth > 0
        );
        const presets = Array.isArray(cfg.overlay_presets) ? cfg.overlay_presets : [];
        const temTempo =
          (cfg.waiting_enabled && semEcra) || presets.includes('relogio');
        const redesenhar =
          cenaSujaRef.current ||
          (temTempo && agora - lastSceneDrawAtRef.current >= REDRAW_SEGURANCA_MS);
        if (redesenhar) {
          cenaSujaRef.current = false;
          drawCompositorFrame();
          lastSceneDrawAtRef.current = agora;
          ultimoQuadroPedidoAtRef.current = agora;
        } else if (captureTrackRef.current) {
          // Cena parada no canvas: nao pedir a mesma imagem em todos os
          // ticks. Um quadro a cada QUADRO_PARADO_MS mantem o envio vivo;
          // o ritmo do perfil volta logo que a cena fica suja.
          ticksParadosRef.current += 1;
          if (!avisoCenaParadaRef.current) {
            avisoCenaParadaRef.current = true;
            onLog(
              `[CENA] Cena parada no canvas: 1 imagem a cada ${QUADRO_PARADO_MS} ms ao MediaRecorder ate a cena mudar.`,
              'info',
            );
          }
          if (agora - ultimoQuadroPedidoAtRef.current >= QUADRO_PARADO_MS) {
            ultimoQuadroPedidoAtRef.current = agora;
            enviarQuadroAtual();
          }
        } else {
          // Gravacao de teste (captureStream a fps fixo): a faixa entrega as
          // imagens sozinha; o tick so conta os quadros.
          enviarQuadroAtual();
        }
      };

      // Plano B: temporizador da janela com relogio absoluto.
      let nextAt = performance.now();
      const agendarJanela = () => {
        nextAt += frameMs;
        const now = performance.now();
        if (nextAt < now) nextAt = now + frameMs;
        compositorTimerRef.current = window.setTimeout(() => {
          if (compositorTimerRef.current === null) return;
          tick();
          agendarJanela();
        }, Math.max(0, nextAt - performance.now()));
      };

      // Plano A: relogio num Web Worker. O worker agenda o tick e so agenda o
      // seguinte depois da confirmacao (ack) do painel.
      const worker = criarRelogioWorker();
      if (worker) {
        relogioWorkerRef.current = worker;
        worker.onmessage = () => {
          if (relogioWorkerRef.current !== worker) return;
          tick();
          try {
            worker.postMessage({ type: 'ack' });
          } catch {
            // ignore
          }
        };
        worker.onerror = () => {
          // Sem worker, o temporizador da janela assume o ritmo.
          if (relogioWorkerRef.current !== worker) return;
          try {
            worker.terminate();
          } catch {
            // ignore
          }
          relogioWorkerRef.current = null;
          nextAt = performance.now();
          agendarJanela();
        };
        worker.postMessage({ type: 'start', fps });
        onLog(`[CENA] Relogio de quadros: Web Worker (${Math.round(fps)} fps).`, 'info');
        return;
      }

      onLog(`[CENA] Relogio de quadros: temporizador da janela (${Math.round(fps)} fps).`, 'info');
      tick();
      agendarJanela();
    },
    [drawCompositorFrame, enviarQuadroAtual, getAlertText, getConfig, onLog, stopCompositorLoop],
  );

  const stopWebcamStream = useCallback(() => {
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }
    webcamDeviceActiveRef.current = '';
  }, []);

  const captureWebcamSnapshot = useCallback(
    async (deviceId: string): Promise<boolean> => {
      try {
        if (
          webcamStreamRef.current &&
          webcamDeviceActiveRef.current === deviceId &&
          webcamStreamRef.current.getVideoTracks().some((t) => t.readyState === 'live')
        ) {
          return true;
        }
        stopWebcamStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            // A webcam entra pequena na cena: 640x360 chega e evita captar
            // e descodificar 720p/1080p em cada quadro.
            width: { ideal: 640 },
            height: { ideal: 360 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        const video = getHiddenVideo(webcamVideoRef, webcamFrameSeqRef);
        video.srcObject = stream;
        webcamStreamRef.current = stream;
        webcamDeviceActiveRef.current = deviceId;
        await video.play();
        await new Promise((r) => setTimeout(r, 200));
        const camTrack = stream.getVideoTracks()[0];
        onLog(
          `[WEBCAM] Captura real: ${descreverCaptura(
            camTrack?.getSettings(),
            video.videoWidth,
            video.videoHeight,
          )} (pedido 640x360 a 30 fps).`,
          'info',
        );

        const snapCanvas = document.createElement('canvas');
        snapCanvas.width = 320;
        snapCanvas.height = 180;
        const sCtx = snapCanvas.getContext('2d');
        if (sCtx && video.videoWidth > 0) {
          sCtx.drawImage(video, 0, 0, 320, 180);
          setWebcamPhotoUrl(snapCanvas.toDataURL('image/png'));
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[WEBCAM] Não foi possível abrir a webcam: ${msg}`, 'warning');
        onFooter('⚠ Não foi possível abrir a webcam. Veja a consola.');
        return false;
      }
    },
    [onFooter, onLog, stopWebcamStream],
  );

  // Dynamically sync webcam whenever checkbox or camera device changes while active
  const syncWebcamState = useCallback(
    async (enabled: boolean, deviceId: string) => {
      const activeSession = previewActiveRef.current || runStateRef.current !== 'stopped';
      if (!activeSession) return;
      if (enabled) {
        await captureWebcamSnapshot(deviceId);
      } else {
        stopWebcamStream();
      }
    },
    [captureWebcamSnapshot, stopWebcamStream],
  );

  const refreshDesktopSources = useCallback(async () => {
    if (!window.desktop?.listSources) return;
    setSourcePickerLoading(true);
    setSourcePickerError('');
    try {
      const list = await window.desktop.listSources();
      setDesktopSources(list);
      if (list.length === 0) {
        setSourcePickerError('Nenhuma janela ou ecrã encontrado. Abra o jogo e clique em Atualizar.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSourcePickerError(`Não foi possível listar as fontes: ${msg}`);
    } finally {
      setSourcePickerLoading(false);
    }
  }, []);

  // Abre a lista de janelas e ecrãs e espera pela escolha. A promessa fica
  // guardada para o botão Partilhar ou Cancelar a resolver.
  const openSourcePicker = useCallback(
    (withAudio: boolean): Promise<SourceChoice | null> => {
      if (!window.desktop?.listSources || !window.desktop.selectSource) {
        return Promise.resolve(null);
      }
      setSourcePickerWithAudio(withAudio);
      setSourcePickerOpen(true);
      setDesktopSources([]);
      setSourcePickerError('');
      const choice = new Promise<SourceChoice | null>((resolve) => {
        sourcePickerResolveRef.current = resolve;
      });
      void refreshDesktopSources();
      return choice;
    },
    [refreshDesktopSources],
  );

  const cancelSourcePicker = useCallback(() => {
    const resolve = sourcePickerResolveRef.current;
    sourcePickerResolveRef.current = null;
    setSourcePickerOpen(false);
    setSourcePickerLoading(false);
    resolve?.(null);
  }, []);

  const confirmSourcePicker = useCallback(
    async (id: string, withAudio: boolean) => {
      const resolve = sourcePickerResolveRef.current;
      sourcePickerResolveRef.current = null;
      setSourcePickerOpen(false);
      if (!resolve) return;
      const selected = desktopSources.find((source) => source.id === id);
      try {
        const ok = await window.desktop?.selectSource(id, withAudio);
        if (!ok) {
          resolve(null);
          return;
        }
        resolve({ id, name: selected?.name || 'Ecrã / Janela', audio: withAudio });
      } catch {
        resolve(null);
      }
    },
    [desktopSources],
  );

  const selectScreenSource = useCallback(
    async (withAudio = true): Promise<boolean> => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        onLog('[CAPTURA] Partilha de ecrã não suportada neste navegador.', 'warning');
        return false;
      }

      // No Electron, o painel mostra a lista de janelas e ecrãs. No navegador,
      // usa-se o seletor nativo.
      let chosenName = '';
      let audio = withAudio;
      const pickerAvailable = Boolean(window.desktop?.listSources && window.desktop.selectSource);
      if (pickerAvailable) {
        const choice = await openSourcePicker(withAudio);
        if (!choice) {
          onLog('[CAPTURA] Seleção de ecrã cancelada.', 'warning');
          onFooter('Seleção de ecrã cancelada.');
          return false;
        }
        chosenName = choice.name;
        audio = choice.audio;
      }

      try {
        const profile = RESOLUTIONS[getConfig().resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
        // Limita a captura ao perfil logo na origem: max corta uma fonte maior
        // (4K ou 144 Hz) e ideal pede o tamanho certo. Evita capturar e
        // descodificar acima do que a live precisa, o que pesa no CPU.
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: limitesDeCaptura(profile),
          audio,
        });
        // Reforca o limite na faixa de video, caso o seletor ignore o pedido.
        await aplicarLimitesCaptura(displayStream, profile, onLog);

        stopSystemAudioStream();
        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        screenStreamRef.current = displayStream;
        setScreenActive(true);
        const sVid = getHiddenVideo(screenVideoRef, screenFrameSeqRef);
        sVid.srcObject = displayStream;
        // Algumas janelas minimizadas demoram a entregar o primeiro frame.
        // Nao bloqueia a captura se o video nao arrancar.
        await Promise.race([
          sVid.play().catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
        ]);

        let gameAudioStream: MediaStream | null = null;
        let gameOrigin: 'loopback' | 'fonte' | 'nenhuma' = 'nenhuma';
        if (audio) {
          const ownAudio = displayStream.getAudioTracks();
          if (ownAudio.length > 0) {
            // A primeira captura ja traz o audio do sistema (loopback no
            // Windows). Usa-se esta faixa e nao se pede outra captura.
            onLog(`[CAPTURA] A fonte entregou ${ownAudio.length} faixa(s) de audio.`, 'info');
            gameAudioStream = new MediaStream(ownAudio);
            if (window.desktop) {
              gameOrigin = 'loopback';
              onLog(
                `[CAPTURA] Audio do sistema ligado na mesma captura (${
                  ownAudio[0].label || 'loopback'
                }).`,
                'info',
              );
            } else {
              gameOrigin = 'fonte';
              onLog('[CAPTURA] Usei o audio da propria fonte.', 'info');
            }
          } else {
            // So quando a primeira captura vem sem audio se pede uma segunda
            // captura, so para o loopback do ecra.
            onLog(
              '[CAPTURA] A fonte nao entregou audio. A capturar o audio do sistema a parte...',
              'warning',
            );
            gameAudioStream = await captureSystemAudioStream();
            if (gameAudioStream) {
              gameOrigin = 'loopback';
            }
          }
        }
        gameOriginRef.current = gameOrigin;
        connectGameAudioFromStream(gameAudioStream);

        const trackLabel = displayStream.getVideoTracks()[0]?.label || '';
        setScreenSourceName(chosenName || trackLabel || 'Ecrã / Janela');
        const trackEcra = displayStream.getVideoTracks()[0];
        const videoEcra = screenVideoRef.current;
        onLog(
          `[CAPTURA] Ecra real: ${descreverCaptura(
            trackEcra?.getSettings(),
            videoEcra?.videoWidth,
            videoEcra?.videoHeight,
          )} (pedido ${profile.width}x${profile.height} a ${profile.fps} fps).`,
          'info',
        );

        displayStream.getVideoTracks()[0]?.addEventListener('ended', () => {
          // Ignora o fim de uma partilha antiga depois de trocar de fonte.
          if (screenStreamRef.current !== displayStream) return;
          setScreenActive(false);
          setScreenSourceName('');
          if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
          screenStreamRef.current = null;
          stopSystemAudioStream();
          gameOriginRef.current = 'nenhuma';
          connectGameAudioFromStream(null);
          onLog('[CAPTURA] Partilha de ecrã terminada.', 'info');
        });
        onLog(
          chosenName
            ? `[CAPTURA] Fonte ligada na cena: ${chosenName}`
            : '[CAPTURA] Fonte de ecrã / jogo ligada na cena.',
          'info',
        );
        onFooter(chosenName ? `A capturar: ${chosenName}` : 'Ecrã / jogo capturado na cena.');
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[CAPTURA] Não foi possível capturar a fonte: ${msg}`, 'warning');
        onFooter('Não foi possível capturar a fonte.');
        return false;
      }
    },
    [
      captureSystemAudioStream,
      connectGameAudioFromStream,
      getConfig,
      onFooter,
      onLog,
      openSourcePicker,
      stopSystemAudioStream,
    ],
  );

  const releaseCaptureStreams = useCallback(() => {
    stopSystemAudioStream();
    const captureTrack = captureTrackRef.current;
    captureTrackRef.current = null;
    if (captureTrack) {
      try {
        captureTrack.stop();
      } catch {
        // ignore
      }
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setScreenActive(false);
    setScreenSourceName('');
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    stopWebcamStream();
    gameOriginRef.current = 'nenhuma';
    connectGameAudioFromStream(null);
  }, [connectGameAudioFromStream, stopSystemAudioStream, stopWebcamStream]);

  const stopPreview = useCallback(
    (notifyFooter = false) => {
      stopCompositorLoop();
      if (runStateRef.current === 'stopped') {
        releaseCaptureStreams();
      }
      setPreviewActive(false);
      setPreviewStatus('Parada.');
      if (notifyFooter) {
        onFooter('Pré-visualização fechada.');
      }
    },
    [onFooter, releaseCaptureStreams, stopCompositorLoop],
  );

  const startPreview = useCallback(async () => {
    if (previewActiveRef.current) {
      stopPreview(true);
      return;
    }
    if (runStateRef.current !== 'stopped' || selftestRunning || busy) {
      onFooter('Pare a live ou o teste antes de abrir a pré-visualização.');
      return;
    }

    const cfg = getConfig();
    setPreviewStatus('A preparar a captura...');
    onFooter('A abrir a pré-visualização...');

          try {
      if (!screenStreamRef.current) {
        const sourceOk = await selectScreenSource(true);
        if (!sourceOk || !screenStreamRef.current) {
          setPreviewStatus('Parada.');
          onFooter('Seleção de ecrã cancelada.');
          return;
        }
      }
      if (cfg.webcam_enabled) {
        await captureWebcamSnapshot(cfg.webcam_device);
      }

      setPreviewActive(true);
      setPreviewStatus('A receber imagens...');
      startCompositorLoop(15);
      onLog(
        '[PREVIEW] Pré-visualização aberta com áudio do sistema. Use Iniciar transmissão para enviar.',
        'info',
      );
      onFooter('Pré-visualização ativa.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPreviewStatus('Parada.');
      onLog(`[PREVIEW] Falhou: ${msg}`, 'warning');
      onFooter('⚠ Não foi possível abrir a pré-visualização.');
    }
  }, [busy, captureWebcamSnapshot, getConfig, onFooter, onLog, selectScreenSource, selftestRunning, startCompositorLoop, stopPreview]);

  // Espera cancelavel entre tentativas de reconexao.
  const waitForReconnect = useCallback((ms: number): Promise<boolean> => {
    return new Promise((resolve) => {
      if (reconnectAbortRef.current) {
        resolve(false);
        return;
      }
      const timer = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        reconnectCancelRef.current = null;
        resolve(!reconnectAbortRef.current);
      }, ms);
      reconnectTimerRef.current = timer;
      reconnectCancelRef.current = () => {
        window.clearTimeout(timer);
        reconnectTimerRef.current = null;
        reconnectCancelRef.current = null;
        resolve(false);
      };
    });
  }, []);

  // Cria um novo gravador no mesmo stream combinado. A imagem e o audio
  // continuam a correr; so o envio para o servidor recomeca.
  const startRecorder = useCallback(
    (stream: MediaStream, sender: LiveSender | null, profile: ResolutionProfile): MediaRecorder => {
      const mimeType = recorderMimeRef.current;
      // Opus com mais margem do que o predefinido do navegador. Assim a
      // passagem para AAC no servidor perde menos qualidade.
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: profile.bitrate * 1000,
        audioBitsPerSecond: AUDIO_BITRATE,
      });
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        recordedBytesWindowRef.current += ev.data.size;
        if (sender) {
          sender.push(ev.data);
        } else {
          recordedChunksRef.current.push(ev.data);
        }
      };
      // Blocos de 250 ms: o FFmpeg recebe o video mais repartido, sem rajadas.
      recorder.start(250);
      return recorder;
    },
    [],
  );

  // Para o gravador atual e limpa a referencia.
  const stopCurrentRecorder = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  // A ligacao caiu: mantem a cena e o audio, para o gravador antigo e tenta
  // reconectar 3 vezes, com esperas de 2, 5 e 10 segundos.
  const handleLiveDrop = useCallback(
    async (error: string | null) => {
      if (stoppingRef.current || reconnectingRef.current) return;
      if (runStateRef.current !== 'live') {
        // Falha logo no arranque inicial: a live ainda nao esta como 'live'.
        // Guarda o erro para a reconexao comecar assim que o arranque acabar.
        if (liveStartingRef.current) {
          pendingDropRef.current = { error };
        }
        return;
      }
      reconnectingRef.current = true;
      reconnectAbortRef.current = false;

      const oldRecorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (oldRecorder && oldRecorder.state !== 'inactive') {
        try {
          oldRecorder.stop();
        } catch {
          // ignore
        }
      }
      const oldSender = liveSenderRef.current;
      liveSenderRef.current = null;
      if (oldSender) {
        void oldSender.stop();
      }
      // Invalida os callbacks do envio antigo.
      liveGenerationRef.current += 1;

      runStateRef.current = 'reconnecting';
      setRunState('reconnecting');
      onLog(error ? `[LIVE] ${error}` : '[LIVE] Ligacao perdida.', 'warning');
      onFooter('A reconectar com o Facebook...');

      const delays = [2000, 5000, 10000];
      let captureLost = false;
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (reconnectAbortRef.current || stoppingRef.current) {
          reconnectingRef.current = false;
          return;
        }
        const seconds = delays[attempt] / 1000;
        onLog(`[LIVE] Tentativa ${attempt + 1} de 3 em ${seconds} s.`, 'warning');
        onFooter(`A reconectar em ${seconds} s (tentativa ${attempt + 1} de 3)...`);
        const waitOk = await waitForReconnect(delays[attempt]);
        if (!waitOk || reconnectAbortRef.current || stoppingRef.current) {
          reconnectingRef.current = false;
          return;
        }

        const combined = combinedStreamRef.current;
        if (!combined || combined.getVideoTracks().every((track) => track.readyState === 'ended')) {
          captureLost = true;
          onLog('[LIVE] A captura de ecra terminou. Nao e possivel reconectar.', 'error');
          onFooter('⚠ A captura terminou. A transmissao vai parar.');
          break;
        }

        const cfg = getConfig();
        const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
        const generation = ++liveGenerationRef.current;
        let attemptSender: LiveSender | null = null;
        let attemptActive = true;
        let attemptEndError: string | null = null;
        let resolveAttemptEnded: () => void = () => {};
        const attemptEnded = new Promise<void>((resolve) => {
          resolveAttemptEnded = resolve;
        });
        onFooter(`A reconectar (tentativa ${attempt + 1} de 3)...`);

        try {
          const handle = openLiveSender(
            cfg,
            {
              onLog,
              onStarted: (encoder) => setEncoderInUse(encoder),
              onEnded: (err) => {
                if (generation !== liveGenerationRef.current) return;
                if (stoppingRef.current) return;
                if (attemptActive) {
                  attemptEndError = err;
                  resolveAttemptEnded();
                  return;
                }
                handleLiveDropRef.current(err);
              },
            },
            {
              h264: /h264|avc1/i.test(recorderMimeRef.current),
              width: painelDimensoesRef.current.width || profile.width,
              height: painelDimensoesRef.current.height || profile.height,
              bitrate: profile.bitrate,
            },
          );
          attemptSender = handle;
          liveSenderRef.current = handle;
          // O gravador recomeca antes de o servidor responder.
          startRecorder(combined, handle, profile);
          await handle.started;
          liveConnectionsRef.current.push(handle);
          if (reconnectAbortRef.current || stoppingRef.current) {
            void handle.stop();
            reconnectingRef.current = false;
            return;
          }

          // A ligacao tem de aguentar 3 s para contar como reconectada.
          onFooter(`Ligacao aberta. A confirmar (tentativa ${attempt + 1} de 3)...`);
          const stable = await Promise.race([
            new Promise<boolean>((resolve) => {
              window.setTimeout(() => resolve(true), 3000);
            }),
            attemptEnded.then(() => false),
          ]);

          if (!stable || attemptEndError) {
            attemptActive = false;
            const msg = attemptEndError || 'A ligacao caiu logo apos abrir.';
            stopCurrentRecorder();
            liveSenderRef.current = null;
            void attemptSender.stop();
            onLog(`[LIVE] Tentativa ${attempt + 1} falhou: ${msg}`, 'warning');
            onFooter(`A tentativa ${attempt + 1} falhou. A tentar outra vez...`);
            continue;
          }

          if (reconnectAbortRef.current || stoppingRef.current) {
            attemptActive = false;
            stopCurrentRecorder();
            liveSenderRef.current = null;
            void attemptSender.stop();
            reconnectingRef.current = false;
            return;
          }

          reconnectingRef.current = false;
          runStateRef.current = 'live';
          setRunState('live');
          attemptActive = false;
          if (attemptEndError) {
            // Caiu no instante entre a confirmacao e o estado EM DIRETO.
            handleLiveDropRef.current(attemptEndError);
            return;
          }
          onLog('[LIVE] Reconectado. A transmissao continua.', 'info');
          onFooter('Em direto no Facebook.');
          return;
        } catch (err) {
          attemptActive = false;
          if (stoppingRef.current || reconnectAbortRef.current) {
            reconnectingRef.current = false;
            return;
          }
          if (attemptSender) {
            // A ligacao pode ter aberto e falhado logo depois.
            stopCurrentRecorder();
            liveSenderRef.current = null;
            void attemptSender.stop();
          }
          const msg = err instanceof Error ? err.message : String(err);
          onLog(`[LIVE] Tentativa ${attempt + 1} falhou: ${msg}`, 'warning');
          onFooter(`A tentativa ${attempt + 1} falhou. A tentar outra vez...`);
        }
      }

      reconnectingRef.current = false;
      if (reconnectAbortRef.current || stoppingRef.current) return;
      if (!captureLost) {
        onLog('[LIVE] As 3 tentativas falharam. A transmissao terminou.', 'error');
        onFooter('⚠ A transmissao terminou depois de 3 tentativas.');
      }
      await stopSessionRef.current?.();
    },
    [getConfig, onFooter, onLog, startRecorder, stopCurrentRecorder, waitForReconnect],
  );

  useEffect(() => {
    handleLiveDropRef.current = (error) => {
      void handleLiveDrop(error);
    };
  }, [handleLiveDrop]);

  const startRecordingOrLive = useCallback(
    async (fileMode: boolean): Promise<boolean> => {
      if (busy || runStateRef.current !== 'stopped' || selftestRunning) return false;
      const cfg = getConfig();

      if (fileMode && !cfg.output_file.trim()) {
        onFooter('⚠ Escolha o ficheiro onde gravar.');
        onLog('[REC] Ficheiro de gravação em falta.', 'error');
        return false;
      }
      if (!fileMode && !cfg.stream_key.trim()) {
        onFooter('⚠ Preencha a Stream Key do Facebook.');
        onLog('[LIVE] Stream Key em falta. Preencha na aba Transmissão.', 'error');
        return false;
      }

      const keptScreen = screenStreamRef.current;
      const screenLive = Boolean(
        keptScreen && keptScreen.getVideoTracks().some((track) => track.readyState === 'live'),
      );
      if (previewActiveRef.current) {
        stopCompositorLoop();
        setPreviewActive(false);
        setPreviewStatus('Parada.');
      }

      setBusy(true);
      onFooter(
        cfg.webcam_enabled
          ? 'A verificar a webcam antes de iniciar...'
          : fileMode
            ? 'A preparar a gravação...'
            : 'A iniciar a transmissão...',
      );

      try {
        if (cfg.webcam_enabled) {
          const okCam = await captureWebcamSnapshot(cfg.webcam_device);
          if (!okCam) {
            setBusy(false);
            return false;
          }
        }

        if (cfg.mic_device) {
          await connectMicStream(cfg.mic_device);
        }

        let sourceOk = true;
        if (!screenLive) {
          sourceOk = await selectScreenSource(true);
        } else if (keptScreen && keptScreen.getAudioTracks().length === 0) {
          // A pré-visualização capta o ecrã sem áudio. Pede outra partilha
          // para incluir o áudio do jogo.
          sourceOk = await selectScreenSource(true);
        } else if (keptScreen && !gameSourceRef.current) {
          connectGameAudioFromStream(keptScreen);
        }
        if (!sourceOk || !screenStreamRef.current) {
          setBusy(false);
          onFooter('⚠ Escolha uma fonte de ecrã para iniciar.');
          return false;
        }

        const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
        // Se a captura veio da pre-visualizacao, volta a aplicar os limites do
        // perfil que vai para o ar.
        if (screenLive && screenStreamRef.current === keptScreen) {
          await aplicarLimitesCaptura(screenStreamRef.current, profile, onLog);
        }

        // Cena so de ecra: sem webcam, overlays, banner nem cena de espera.
        // Nesse caso a faixa capturada vai direta para o MediaRecorder, com o
        // audio do mixer, sem canvas nem relogio de quadros. Com qualquer
        // camada na cena, fica o canvas. Com "Mostrar alertas no video"
        // ligado (predefinicao), o canvas fica sempre, para o banner entrar
        // na live; o caminho direto fica so para quem desliga os alertas no
        // video.
        const alertasNoVideo = cfg.alert_banner_enabled !== false;
        const capturaVideo = screenVideoRef.current;
        const origemEcra = screenStreamRef.current;
        const trackEcra = origemEcra?.getVideoTracks()[0];
        const larguraEcra =
          capturaVideo?.videoWidth || Number(trackEcra?.getSettings().width) || 0;
        const alturaEcra =
          capturaVideo?.videoHeight || Number(trackEcra?.getSettings().height) || 0;
        const capturaPronta = Boolean(
          capturaVideo &&
            capturaVideo.readyState >= 2 &&
            larguraEcra > 0 &&
            alturaEcra > 0 &&
            trackEcra &&
            trackEcra.readyState === 'live',
        );
        const motivosCanvas: string[] = [];
        if (cfg.webcam_enabled) motivosCanvas.push('webcam');
        if (cfg.overlay_enabled && cfg.overlay_data_url) motivosCanvas.push('overlay');
        if (Array.isArray(cfg.overlay_presets) && cfg.overlay_presets.length > 0) {
          motivosCanvas.push('overlays da galeria');
        }
        if (alertasNoVideo) motivosCanvas.push('alertas no video');
        if (cfg.waiting_enabled) motivosCanvas.push('cena de espera');
        if (!capturaPronta) {
          motivosCanvas.push('captura sem imagem');
        } else if (larguraEcra > profile.width || alturaEcra > profile.height) {
          motivosCanvas.push(`captura ${larguraEcra}x${alturaEcra} maior do que o perfil`);
        }
        const usarCaminhoDireto = motivosCanvas.length === 0 && Boolean(trackEcra);
        caminhoDiretoRef.current = usarCaminhoDireto;
        painelDimensoesRef.current = { width: profile.width, height: profile.height };

        let combined: MediaStream;
        if (usarCaminhoDireto && trackEcra) {
          stopCompositorLoop();
          if (captureTrackRef.current) {
            try {
              captureTrackRef.current.stop();
            } catch {
              // ignore
            }
            captureTrackRef.current = null;
          }
          const tracks = [trackEcra];
          let audioMisturado = false;
          if (mixedDestRef.current) {
            const faixasAudio = mixedDestRef.current.stream.getAudioTracks();
            audioMisturado = faixasAudio.length > 0;
            tracks.push(...faixasAudio);
          }
          combined = new MediaStream(tracks);
          painelDimensoesRef.current = { width: larguraEcra, height: alturaEcra };
          onLog(
            `[CENA] Caminho direto: faixa do ecra no MediaRecorder, sem canvas (${larguraEcra}x${alturaEcra}${
              audioMisturado ? ', audio do mixer' : ', sem audio'
            }).`,
            'info',
          );
        } else {
          const canvas = getCompositorCanvas(profile.width, profile.height);
          // Captura explicita (taxa 0): o requestFrame em cada composicao
          // entrega uma imagem por quadro desenhado, sem saltos proprios.
          const videoStream = canvas.captureStream(0);
          const captureTrack = videoStream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
          if (captureTrackRef.current && captureTrackRef.current !== captureTrack) {
            try {
              captureTrackRef.current.stop();
            } catch {
              // ignore
            }
          }
          captureTrackRef.current = captureTrack || null;
          const tracks = [...videoStream.getVideoTracks()];
          if (mixedDestRef.current) {
            tracks.push(...mixedDestRef.current.stream.getAudioTracks());
          }
          combined = new MediaStream(tracks);
          startCompositorLoop(profile.fps);
          onLog(
            `[CENA] Caminho do painel: canvas (${profile.width}x${profile.height}${
              motivosCanvas.length > 0 ? `; ${motivosCanvas.join(', ')}` : ''
            }).`,
            'info',
          );
        }

        // Na live, H.264 primeiro: no Windows o Chromium usa o encoder de
        // hardware (NVENC/AMF/QuickSync), que gasta muito menos CPU do que o
        // VP8, que e sempre software. Se nao houver H.264, cai para VP8.
        // Na gravacao fica VP8: o ficheiro transferido continua a ser WebM.
        const mimeCandidates = fileMode
          ? [
              'video/webm;codecs=vp8,opus',
              'video/webm;codecs=vp9,opus',
              'video/webm',
              'video/mp4',
            ]
          : [
              'video/webm;codecs=h264,opus',
              'video/webm;codecs=h264',
              'video/webm;codecs=vp8,opus',
              'video/webm;codecs=vp9,opus',
              'video/webm',
              'video/mp4',
            ];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        recordedChunksRef.current = [];
        recordedBytesWindowRef.current = 0;
        sessionSumRef.current = { enviados: 0, desenhados: 0, bytes: 0, lost: 0, seconds: 0 };
        liveConnectionsRef.current = [];
        lowQualitySecondsRef.current = 0;
        lowQualityWarnedRef.current = false;
        combinedStreamRef.current = combined;
        recorderMimeRef.current = mimeType;
        // Diagnostico do painel: aceleracao grafica, H.264 por hardware e o
        // codec real que o MediaRecorder vai usar. Fica guardado para o resumo.
        const [gpuDiag, h264Diag] = await Promise.all([
          lerDiagnosticoGpu(),
          testarH264Hardware(profile),
        ]);
        const codecDiag = classificarCodecPainel(mimeType, h264Diag.suportado);
        gpuResumoRef.current = gpuDiag.resumo;
        h264ResumoRef.current = h264Diag;
        codecPainelRef.current = codecDiag;
        onLog(
          `[GPU] ${gpuDiag.resumo.texto}.${
            gpuDiag.resumo.aviso ? ` AVISO: ${gpuDiag.resumo.aviso}` : ''
          }`,
          gpuDiag.resumo.aviso ? 'warning' : 'info',
        );
        onLog(
          `[GPU] ${h264Diag.texto}.${h264Diag.aviso ? ` AVISO: ${h264Diag.aviso}` : ''}`,
          h264Diag.aviso ? 'warning' : 'info',
        );
        onLog(
          `[LIVE] Codec do painel: ${codecDiag.texto}.${
            codecDiag.aviso ? ` AVISO: ${codecDiag.aviso}` : ''
          }`,
          codecDiag.software ? 'warning' : 'info',
        );

        if (!fileMode) {
          iniciarMedicaoCpu();
          liveStartingRef.current = true;
          pendingDropRef.current = null;
          const generation = ++liveGenerationRef.current;
          const handle = openLiveSender(
            cfg,
            {
              onLog,
              onStarted: (encoder) => setEncoderInUse(encoder),
              onEnded: (error) => {
                if (generation !== liveGenerationRef.current) return;
                if (stoppingRef.current) return;
                handleLiveDropRef.current(error);
              },
            },
            {
              h264: /h264|avc1/i.test(mimeType),
              width: painelDimensoesRef.current.width || profile.width,
              height: painelDimensoesRef.current.height || profile.height,
              bitrate: profile.bitrate,
            },
          );
          liveSenderRef.current = handle;
          // O gravador arranca antes de o servidor responder. Os blocos entram
          // na fila do envio e o pedido parte logo com o inicio do ficheiro.
          startRecorder(combined, handle, profile);
          try {
            await handle.started;
            liveConnectionsRef.current.push(handle);
          } catch (err) {
            liveStartingRef.current = false;
            pendingDropRef.current = null;
            await pararMedicaoCpu();
            if (stoppingRef.current) return false;
            const msg = err instanceof Error ? err.message : String(err);
            liveSenderRef.current = null;
            combinedStreamRef.current = null;
            stopCurrentRecorder();
            onLog(`[LIVE] ${msg}`, 'error');
            onFooter(`⚠ ${msg}`);
            stopCompositorLoop();
            releaseCaptureStreams();
            setBusy(false);
            return false;
          }
        } else {
          startRecorder(combined, null, profile);
        }

        startedAtRef.current = Date.now();
        framesEnviadosRef.current = 0;
        framesDesenhadosRef.current = 0;
        ticksParadosRef.current = 0;
        ultimoSeqEcraRef.current = screenFrameSeqRef.current;
        alertaDiretoAvisadoRef.current = false;
        statsWindowStartRef.current = Date.now();
        liveDisplay.set({ elapsedSeconds: 0 });
        if (fileMode) {
          setEncoderInUse('WebM/VP9 (Navegador)');
        }
        watchMicRef.current.reset();
        watchGameRef.current.reset();
        liveDisplay.set({ micSilentWarn: false, gameSilentWarn: false });

        if (fileMode) {
          setRunState('recording');
          onLog(`[REC] A gravar para: ${cfg.output_file}`, 'info');
          onLog("[REC] Use 'Parar' para descarregar o ficheiro.", 'info');
          onFooter('A gravar para ficheiro.');
        } else {
          runStateRef.current = 'live';
          setRunState('live');
          onLog(
            '[LIVE] Transmissao ativa: o FFmpeg esta a enviar o video para o Facebook em RTMPS.',
            'info',
          );
          onFooter('Em direto no Facebook.');
        }

        setBusy(false);
        // Se a ligacao caiu durante o arranque, a reconexao comeca agora.
        liveStartingRef.current = false;
        const pendingDrop = pendingDropRef.current;
        pendingDropRef.current = null;
        if (pendingDrop) {
          handleLiveDropRef.current(pendingDrop.error);
        }
        return true;
      } catch (err) {
        liveStartingRef.current = false;
        pendingDropRef.current = null;
        await pararMedicaoCpu();
        const msg = err instanceof Error ? err.message : String(err);
        const failedSender = liveSenderRef.current;
        liveSenderRef.current = null;
        mediaRecorderRef.current = null;
        if (failedSender) {
          void failedSender.stop();
        }
        onLog(`[LIVE] Erro ao iniciar: ${msg}`, 'error');
        onFooter('Falha ao iniciar. Veja a consola.');
        stopCompositorLoop();
        releaseCaptureStreams();
        setBusy(false);
        return false;
      }
    },
    [
      busy,
      captureWebcamSnapshot,
      connectGameAudioFromStream,
      connectMicStream,
      getAlertText,
      getConfig,
      onFooter,
      onLog,
      releaseCaptureStreams,
      selectScreenSource,
      selftestRunning,
      startCompositorLoop,
      startRecorder,
      stopCompositorLoop,
      stopCurrentRecorder,
    ],
  );

  const stopRecordingOrLive = useCallback(async () => {
    if (stoppingRef.current || runStateRef.current === 'stopped') return;
    const cpuMedias = await pararMedicaoCpu();
    stoppingRef.current = true;

    // Cancela esperas e tentativas de reconexao pendentes.
    reconnectAbortRef.current = true;
    reconnectCancelRef.current?.();
    reconnectCancelRef.current = null;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectingRef.current = false;
    liveGenerationRef.current += 1;

    const wasRecording = runStateRef.current === 'recording';
    const cfg = getConfig();
    setBusy(true);
    onFooter(wasRecording ? 'A fechar a gravação...' : 'A encerrar a transmissão...');
    onLog(wasRecording ? '[REC] A fechar o ficheiro...' : '[LIVE] A encerrar a sessão...', 'info');

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    const sender = liveSenderRef.current;
    liveSenderRef.current = null;
    if (sender) {
      // Deixa o ultimo bloco do MediaRecorder chegar ao pedido.
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      await sender.stop();
    }
    // Soma os dados de todas as ligacoes desta live, incluindo reconexoes.
    // A ligacao atual entra na lista mesmo que tenha sido parada agora.
    const ligacoes = [...liveConnectionsRef.current];
    if (sender && !ligacoes.includes(sender)) ligacoes.push(sender);
    const statsLigacoes: LiveConnectionStats[] = [];
    for (const ligacao of ligacoes) {
      if (!ligacao.stats) continue;
      const dados = ligacao.stats();
      if (
        dados.sendSeconds > 0 ||
        dados.exitCode !== null ||
        dados.outFrames !== null
      ) {
        statsLigacoes.push(dados);
      }
    }
    const totais = somarLigacoes(statsLigacoes);

    // O que a fonte e a webcam entregavam mesmo no fim da live. Vai para o
    // resumo, para comparar com o que foi pedido no perfil.
    const infoEcra =
      screenVideoRef.current && screenVideoRef.current.videoWidth > 0
        ? descreverCaptura(
            screenStreamRef.current?.getVideoTracks()[0]?.getSettings(),
            screenVideoRef.current.videoWidth,
            screenVideoRef.current.videoHeight,
          )
        : '';
    const infoWebcam =
      cfg.webcam_enabled && webcamVideoRef.current && webcamVideoRef.current.videoWidth > 0
        ? descreverCaptura(
            webcamStreamRef.current?.getVideoTracks()[0]?.getSettings(),
            webcamVideoRef.current.videoWidth,
            webcamVideoRef.current.videoHeight,
          )
        : '';

    stopCompositorLoop();
    releaseCaptureStreams();
    combinedStreamRef.current = null;

    if (wasRecording && recordedChunksRef.current.length > 0) {
      const blob = new Blob(recordedChunksRef.current, { type: recorder?.mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const baseName =
        (cfg.output_file.trim() || 'teste_stream.webm').split(/[\\/]/).pop() || 'teste_stream.webm';
      const downloadName = /\.(webm|mp4|mkv)$/i.test(baseName)
        ? baseName.replace(/\.mkv$/i, '.webm')
        : `${baseName}.webm`;
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      const sizeMb = (blob.size / 1_048_576).toFixed(2);
      onLog(`[REC] Gravação terminada (${sizeMb} MB): ${downloadName}`, 'info');
      onFooter(`Gravação guardada: ${downloadName}`);
    } else {
      onLog(wasRecording ? '[REC] Gravação terminada.' : '[LIVE] Transmissão parada.', 'info');
      onFooter('Parado.');
    }

    if (!wasRecording) {
      // Resumo do fim: o que a live entregou de facto.
      const inicio = startedAtRef.current || Date.now();
      const segundos = Math.max(0, Math.round((Date.now() - inicio) / 1000));
      const soma = sessionSumRef.current;
      const fpsMedio = soma.seconds > 0 ? soma.enviados / soma.seconds : 0;
      const kbpsMedio = soma.seconds > 0 ? (soma.bytes * 8) / 1000 / soma.seconds : 0;
      const fpsDoEnvio = totais.envioFps;
      const repetidas = totais.repetidas;
      const totalFrames = totais.totalFrames;
      const percentualRepetidas =
        repetidas !== null && totalFrames !== null && totalFrames > 0
          ? (repetidas / totalFrames) * 100
          : null;
      // Diagnostico de GPU e do codificador do painel desta live.
      const gpuResumo = gpuResumoRef.current;
      const h264Resumo = h264ResumoRef.current;
      const codecPainel =
        codecPainelRef.current ||
        classificarCodecPainel(recorderMimeRef.current || '', h264Resumo?.suportado ?? null);
      const h264Rotulo =
        h264Resumo === null
          ? ''
          : h264Resumo.suportado === true
            ? 'sim'
            : h264Resumo.suportado === false
              ? 'nao'
              : 'indeterminado';
      const avisosPainel: string[] = [];
      if (codecPainel.software) {
        avisosPainel.push(`codificador do painel em software (${codecPainel.nome})`);
      }
      if (gpuResumo?.aceleracao === 'software') {
        avisosPainel.push('aceleracao grafica em software');
      } else if (gpuResumo?.aceleracao === 'parcial') {
        avisosPainel.push('aceleracao grafica parcial');
      }
      if (h264Resumo?.suportado === false && !codecPainel.software) {
        avisosPainel.push('H.264 sem hardware');
      }
      const partes = [
        formatarDuracao(segundos),
        `captura ${fpsMedio.toFixed(1)} fps`,
        ...(infoEcra ? [`fonte ${infoEcra}`] : []),
        ...(infoWebcam ? [`webcam ${infoWebcam}`] : []),
        fpsDoEnvio === null ? 'envio sem dados de fps' : `envio ${fpsDoEnvio.toFixed(1)} fps`,
        `${Math.round(kbpsMedio)} kbps`,
        `${soma.lost} quedas de imagem`,
        `quadros desenhados ${soma.desenhados}`,
        `quadros enviados ${soma.enviados}`,
        `codec do painel ${codecPainel.texto}`,
        `caminho do painel ${caminhoDiretoRef.current ? 'direto (sem canvas)' : 'canvas'}`,
        ...(gpuResumo ? [`aceleracao grafica ${gpuResumo.aceleracao}`] : []),
        ...(h264Resumo ? [`H.264 por hardware ${h264Rotulo}`] : []),
        ...(avisosPainel.length > 0
          ? [`AVISO: ${avisosPainel.join('; ')} - veja a consola`]
          : []),
        `ligacoes sem recodificar ${totais.semRecodificar}`,
        `ligacoes recodificadas ${totais.recodificadas}${
          totais.recodificadas > 0 && totais.codificador ? ` (${totais.codificador})` : ''
        }`,
        ...(cpuMedias?.painel != null ? [`CPU painel ${cpuMedias.painel.toFixed(1)}%`] : []),
        ...(cpuMedias?.gpu != null ? [`CPU GPU ${cpuMedias.gpu.toFixed(1)}%`] : []),
        ...(cpuMedias?.ffmpeg != null ? [`CPU FFmpeg ${cpuMedias.ffmpeg.toFixed(1)}%`] : []),
        // Imagens repetidas so existem quando o FFmpeg recodifica. No remux
        // (-c:v copy) os quadros seguem tal e qual: a linha sai do resumo.
        ...(totais.recodificadas > 0
          ? [
              repetidas === null
                ? 'FFmpeg sem contagem de imagens repetidas'
                : percentualRepetidas === null
                  ? `FFmpeg repetiu ${repetidas} imagens`
                  : percentualRepetidas > 1
                    ? `FFmpeg repetiu ${repetidas} imagens (${percentualRepetidas.toFixed(1)}%) - AVISO: acima de 1%, imagem pode ficar aos saltos`
                    : `FFmpeg repetiu ${repetidas} imagens (${percentualRepetidas.toFixed(1)}%)`,
            ]
          : []),
      ];
      if (totais.total > 1) {
        const reconexoes = totais.total - 1;
        const detalhes = [`${reconexoes} ${reconexoes === 1 ? 'reconexao' : 'reconexoes'}`];
        if (totais.falhas > 0) {
          detalhes.push(`${totais.falhas} ${totais.falhas === 1 ? 'falha' : 'falhas'}`);
        }
        partes.push(`ligacoes ${totais.total} (${detalhes.join(', ')})`);
      }
      const codigoFinal =
        totais.total > 0
          ? totais.codigoFinal
          : sender?.exitCode
            ? sender.exitCode()
            : null;
      const codigo = codigoFinal === null ? 'sem codigo' : `codigo ${codigoFinal}`;
      onLog(
        `[LIVE] Resumo: ${partes.join(', ')}. FFmpeg: ${codigo}`,
        'info',
      );
      onFooter(
        `Resumo: ${partes.join(' | ')} | FFmpeg: ${codigo}`,
      );
    }

    liveConnectionsRef.current = [];
    recordedChunksRef.current = [];
    setRunState('stopped');
    liveDisplay.set({ elapsedSeconds: 0, stats: null });
    setEncoderInUse('');
    liveDisplay.set({ micSilentWarn: false, gameSilentWarn: false });
    watchMicRef.current.reset();
    watchGameRef.current.reset();
    setBusy(false);
    stoppingRef.current = false;
    onSessionStopped?.(!wasRecording);
  }, [
    getConfig,
    onFooter,
    onLog,
    onSessionStopped,
    releaseCaptureStreams,
    stopCompositorLoop,
  ]);

  useEffect(() => {
    stopSessionRef.current = stopRecordingOrLive;
  }, [stopRecordingOrLive]);

  const toggleMicMute = useCallback(() => {
    const next = !micMutedRef.current;
    micMutedRef.current = next;
    setMicMuted(next);
    watchMicRef.current.reset();
    liveDisplay.set({ micSilentWarn: false });

    if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
    if (micGainNodeRef.current) {
      const cfg = getConfig();
      micGainNodeRef.current.gain.value = next ? 0 : clampGain(cfg.mic_volume);
    }

    onLog(`[MIC] Microfone ${next ? 'MUTADO (áudio enviado cortado)' : 'ATIVO'}.`, 'info');
  }, [getConfig, onLog]);

  const setMixerVolume = useCallback((channel: 'mic' | 'jogo', val: number) => {
    const clamped = Math.max(0, Math.min(MAX_GAIN, val));
    if (channel === 'mic' && micGainNodeRef.current) {
      micGainNodeRef.current.gain.value = micMutedRef.current ? 0 : clamped;
    } else if (channel === 'jogo' && gameGainNodeRef.current) {
      gameGainNodeRef.current.gain.value = clamped;
    }
  }, []);

  const runSelfTest = useCallback(async () => {
    if (selftestRunning || runStateRef.current !== 'stopped' || busy) return;
    if (previewActiveRef.current) stopPreview(false);

    setSelftestRunning(true);
    onFooter('Teste em curso: FFmpeg, codificador e 10 s de gravação...');
    onLog(`[TESTE] A testar o FFmpeg e a gravar ${SELFTEST_SECONDS} s.`, 'info');

    try {
      const cfg = getConfig();
      const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
      // Testa o caminho real do FFmpeg antes dos 10 s de gravacao. Sem isto,
      // o botao dizia "Tudo pronto" mesmo com o codificador sem arrancar.
      const checkResp = await fetch('/api/live/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution: cfg.resolution, encoder: cfg.encoder }),
      });
      const checkData = (await checkResp.json().catch(() => null)) as {
        ok?: boolean;
        encoder?: string;
        fallback?: boolean;
        testMs?: number;
        error?: string;
      } | null;
      if (!checkResp.ok || !checkData?.ok || !checkData.encoder) {
        throw new Error(
          checkData?.error || `o teste do FFmpeg falhou (HTTP ${checkResp.status}).`,
        );
      }
      const encoderUsado = checkData.encoder;
      if (checkData.fallback) {
        onLog(
          `[TESTE] O codificador escolhido falhou no teste real. A usar ${nomeDoCodificador(checkData.encoder || '')}.`,
          'warning',
        );
      } else {
        onLog(
          `[TESTE] FFmpeg OK: ${checkData.encoder}${
            typeof checkData.testMs === 'number' ? ` em ${checkData.testMs} ms` : ''
          } (${cfg.resolution}).`,
          'info',
        );
      }
      startCompositorLoop(profile.fps);
      const canvas = getCompositorCanvas(profile.width, profile.height);
      const stream = canvas.captureStream(profile.fps);
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { videoBitsPerSecond: profile.bitrate * 1000 });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.start(500);

      await new Promise((r) => setTimeout(r, SELFTEST_SECONDS * 1000));

      await new Promise<void>((resolve) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
      stopCompositorLoop();

      const totalBytes = chunks.reduce((acc, b) => acc + b.size, 0);
      if (totalBytes <= 0) {
        const msg = 'A gravação de 10 s não produziu dados.';
        onLog(`[TESTE] Falhou: ${msg}`, 'error');
        onFooter(`⚠ ${msg}`);
      } else {
        const mb = (totalBytes / 1_048_576).toFixed(1);
        const msg = `Tudo pronto: ambiente, '${encoderUsado}' e 10 s de gravação (${mb} MB).`;
        onLog(`[TESTE] ${msg}`, 'info');
        onFooter(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[TESTE] Falhou: ${msg}`, 'error');
      onFooter(`⚠ Erro no teste: ${msg}`);
    } finally {
      stopCompositorLoop();
      setSelftestRunning(false);
    }
  }, [busy, getConfig, onFooter, onLog, selftestRunning, startCompositorLoop, stopCompositorLoop, stopPreview]);

  const setAlertSoundFile = useCallback((file: File | null) => {
    alertSoundFileRef.current = file;
    if (alertSoundFileUrlRef.current) {
      URL.revokeObjectURL(alertSoundFileUrlRef.current);
      alertSoundFileUrlRef.current = '';
    }
    if (file) {
      alertSoundFileUrlRef.current = URL.createObjectURL(file);
    }
  }, []);

  const playAlertSound = useCallback(
    async (enabled: boolean) => {
      if (!enabled) return;
      const ctx = ensureAudioContext();

      const playBuffer = (decoded: AudioBuffer) => {
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        if (mixedDestRef.current) src.connect(mixedDestRef.current);
        src.start();
      };

      if (alertSoundFileRef.current) {
        try {
          const buf = await alertSoundFileRef.current.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf.slice(0));
          playBuffer(decoded);
          return;
        } catch {
          if (alertSoundFileUrlRef.current) {
            const audio = new Audio(alertSoundFileUrlRef.current);
            void audio.play().catch(() => {});
            return;
          }
        }
      }

      const savedDataUrl = getConfig().alert_sound_data_url;
      if (savedDataUrl) {
        try {
          const res = await fetch(savedDataUrl);
          const buf = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf.slice(0));
          playBuffer(decoded);
          return;
        } catch {
          const audio = new Audio(savedDataUrl);
          void audio.play().catch(() => {});
          return;
        }
      }

      // Built-in default alert sound (/alerta_padrao.wav)
      try {
        if (!defaultAlertBufferRef.current) {
          const res = await fetch(DEFAULT_ALERT_SOUND_URL);
          if (res.ok) {
            const buf = await res.arrayBuffer();
            defaultAlertBufferRef.current = await ctx.decodeAudioData(buf.slice(0));
          }
        }
        if (defaultAlertBufferRef.current) {
          playBuffer(defaultAlertBufferRef.current);
          return;
        }
      } catch {
        // fallback below
      }

      try {
        const audio = new Audio(DEFAULT_ALERT_SOUND_URL);
        void audio.play().catch(() => {});
      } catch {
        // ignore if blocked
      }
    },
    [ensureAudioContext, getConfig],
  );

  // Audio peak & silence polling (every 200ms)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const cfg = getConfig();
      const hasMic = Boolean(
        micStreamRef.current &&
          micStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live'),
      );
      const hasGame = Boolean(gameSourceRef.current);

      let pMic = peakOf(micAnalyserRef.current, hasMic);
      let pGame = peakOf(gameAnalyserRef.current, hasGame);

      if (pMic !== null) pMic = Math.min(1, pMic * clampGain(cfg.mic_volume));
      if (pGame !== null) pGame = Math.min(1, pGame * clampGain(cfg.game_volume));

      liveDisplay.set({
        micPeak: micMutedRef.current ? 0 : pMic,
        gamePeak: pGame,
      });

      const isLive = runStateRef.current === 'live';
      const nowSec = Date.now() / 1000;

      if (micMutedRef.current || !isLive || cfg.mic_volume <= 0.001) {
        watchMicRef.current.reset();
        liveDisplay.set({ micSilentWarn: false });
      } else if (watchMicRef.current.update(pMic, nowSec)) {
        liveDisplay.set({ micSilentWarn: true });
        onLog('[AUDIO] Microfone em silêncio durante a live. Verifique o mute e o cabo.', 'warning');
        onFooter('⚠ Microfone em silêncio durante a live. Verifique o mute e o cabo.');
      } else {
        liveDisplay.set({ micSilentWarn: watchMicRef.current.isSilent });
      }

      if (!isLive || cfg.game_volume <= 0.001) {
        watchGameRef.current.reset();
        liveDisplay.set({ gameSilentWarn: false });
      } else if (watchGameRef.current.update(pGame, nowSec)) {
        liveDisplay.set({ gameSilentWarn: true });
        onLog(
          '[AUDIO] Áudio do jogo em silêncio durante a live. Verifique o dispositivo e o volume.',
          'warning',
        );
        onFooter('⚠ Áudio do jogo em silêncio durante a live. Verifique o dispositivo e o volume.');
      } else {
        liveDisplay.set({ gameSilentWarn: watchGameRef.current.isSilent });
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [getConfig, liveDisplay, onFooter, onLog]);

  // Live timer and stream stats ticker (every 1s)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (runStateRef.current === 'stopped') return;
      const now = Date.now();
      liveDisplay.set({ elapsedSeconds: (now - startedAtRef.current) / 1000 });

      const dtSec = Math.max(0.5, (now - statsWindowStartRef.current) / 1000);
      const cfg = getConfig();
      const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
      // Caminho direto: sem canvas, os quadros enviados sao as imagens novas
      // que a fonte do ecra entregou nesta janela.
      const enviadosJanela = caminhoDiretoRef.current
        ? Math.max(0, screenFrameSeqRef.current - ultimoSeqEcraRef.current)
        : framesEnviadosRef.current;
      if (caminhoDiretoRef.current) {
        ultimoSeqEcraRef.current = screenFrameSeqRef.current;
        // So avisa se os alertas no video foram ligados depois de a live
        // arrancar em caminho direto; com a opcao desligada o banner fica
        // fora do video de proposito.
        const bannerAtivo =
          cfg.alert_banner_enabled !== false && getAlertText().trim() !== '';
        if (bannerAtivo && !alertaDiretoAvisadoRef.current) {
          alertaDiretoAvisadoRef.current = true;
          onLog(
            '[CENA] Banner de alerta durante o caminho direto: nao aparece na live (sem canvas). Pare a live e ligue "Mostrar alertas no video" antes de iniciar.',
            'warning',
          );
        } else if (!bannerAtivo) {
          alertaDiretoAvisadoRef.current = false;
        }
      }
      // Caminho canvas: houve ticks de cena parada nesta janela. Nesse modo
      // o envio e reduzido de proposito (1 imagem a cada 500 ms), por isso o
      // fps baixo e as quedas nao sao falha.
      const ticksParados = ticksParadosRef.current;
      const envioReduzido = captureTrackRef.current !== null && ticksParados > 0;
      const actualFps = enviadosJanela / dtSec;
      const actualKbps = (recordedBytesWindowRef.current * 8) / 1000 / dtSec;
      const fpsMostrado = envioReduzido ? profile.fps : actualFps;
      const speed = envioReduzido
        ? 1.0
        : profile.fps > 0
          ? Math.min(1.0, actualFps / profile.fps)
          : 1.0;

      // Qualidade em baixo: bitrate e fps muito abaixo do pedido, durante 20 s.
      const kbpsBaixo = actualKbps < profile.bitrate * QUALITY_KBPS_RATIO;
      const fpsBaixo = actualFps < profile.fps * QUALITY_FPS_RATIO;
      if (envioReduzido) {
        // Em cena parada o bitrate e o fps caem por opcao: nao avalia.
        lowQualitySecondsRef.current = 0;
      } else if (runStateRef.current === 'live' && kbpsBaixo && fpsBaixo) {
        lowQualitySecondsRef.current += dtSec;
      } else {
        lowQualitySecondsRef.current = 0;
        // Recuperou: pode avisar outra vez se voltar a cair.
        lowQualityWarnedRef.current = false;
      }
      if (lowQualitySecondsRef.current >= QUALITY_MIN_SECONDS && !lowQualityWarnedRef.current) {
        lowQualityWarnedRef.current = true;
        const sugestao = sugerirResolucao(cfg.resolution);
        onLog(
          `[LIVE] Qualidade em baixo: ${Math.round(actualKbps)} kbps e ${actualFps.toFixed(
            1,
          )} fps (pedido ${profile.bitrate} kbps e ${profile.fps} fps) durante ${QUALITY_MIN_SECONDS} s. ${sugestao}`,
          'warning',
        );
        onFooter(`⚠ Qualidade em baixo. ${sugestao}`);
      }

      // Soma para o resumo do fim da live.
      const soma = sessionSumRef.current;
      const esperadoJanela = Math.round(profile.fps * dtSec);
      const perdidosNaJanela = envioReduzido
        ? Math.max(0, esperadoJanela - (enviadosJanela + ticksParados))
        : Math.max(0, esperadoJanela - enviadosJanela);
      soma.enviados += enviadosJanela;
      soma.desenhados += framesDesenhadosRef.current;
      soma.bytes += recordedBytesWindowRef.current;
      soma.lost += perdidosNaJanela;
      soma.seconds += dtSec;

      liveDisplay.set({
        stats: {
          fps: fpsMostrado,
          bitrateKbps: actualKbps > 0 ? actualKbps : profile.bitrate,
          speed,
          droppedFrames: 0,
        },
      });

      framesEnviadosRef.current = 0;
      framesDesenhadosRef.current = 0;
      ticksParadosRef.current = 0;
      recordedBytesWindowRef.current = 0;
      statsWindowStartRef.current = now;
    }, 1000);

    return () => window.clearInterval(timer);
  }, [getAlertText, getConfig, liveDisplay, onFooter, onLog]);

  useEffect(() => {
    return () => {
      reconnectAbortRef.current = true;
      reconnectCancelRef.current?.();
      reconnectCancelRef.current = null;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      combinedStreamRef.current = null;
      const sender = liveSenderRef.current;
      liveSenderRef.current = null;
      if (sender) {
        void sender.stop();
      }
      stopCompositorLoop();
      releaseCaptureStreams();
      pararContadoresRef.current.forEach((parar) => parar());
      pararContadoresRef.current = [];
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      if (alertSoundFileUrlRef.current) {
        URL.revokeObjectURL(alertSoundFileUrlRef.current);
      }
    };
  }, [releaseCaptureStreams, stopCompositorLoop]);

  // Mede os niveis durante alguns segundos e junta os dados que explicam o
  // caso em que o jogo fica sem som. O resultado vai para o painel e pode ser
  // exportado para um ficheiro de texto.
  const runAudioDiagnostic = useCallback(
    async (seconds = 6): Promise<AudioDiagnostic> => {
      const totalSeconds = Math.max(3, Math.min(15, Math.round(seconds)));
      const totalMs = totalSeconds * 1000;
      const cfg = getConfig();

      let devices: MediaDeviceInfo[] = [];
      try {
        if (navigator.mediaDevices?.enumerateDevices) {
          devices = await navigator.mediaDevices.enumerateDevices();
        }
      } catch {
        devices = [];
      }

      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      const defaultOutput =
        outputs.find((d) => d.deviceId === 'default')?.label || outputs[0]?.label || '';
      const micDeviceLabel =
        audioDevices.find((d) => d.deviceId === cfg.mic_device)?.label ||
        devices.find((d) => d.deviceId === cfg.mic_device)?.label ||
        'predefinido do Windows';

      const micLive = Boolean(
        micStreamRef.current &&
          micStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live'),
      );
      // Com a captura unica, a faixa de loopback pode estar no proprio stream
      // do ecra. A segunda captura so existe quando a primeira nao trouxe audio.
      const loopbackTrack =
        systemAudioStreamRef.current?.getAudioTracks()[0] ??
        (gameOriginRef.current === 'loopback'
          ? screenStreamRef.current?.getAudioTracks()[0]
          : null) ??
        null;
      const loopbackLabel = loopbackTrack ? loopbackTrack.label || 'faixa de loopback' : '';
      const screenLive = Boolean(
        screenStreamRef.current &&
          screenStreamRef.current.getVideoTracks().some((t) => t.readyState === 'live'),
      );

      const micSamples: number[] = [];
      const gameSamples: number[] = [];
      const started = Date.now();

      while (Date.now() - started < totalMs) {
        const pMic = peakOf(micAnalyserRef.current, micLive);
        const pGame = peakOf(gameAnalyserRef.current, Boolean(gameSourceRef.current));
        if (pMic !== null) micSamples.push(pMic);
        if (pGame !== null) gameSamples.push(pGame);
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }

      const toStats = (samples: number[]): AudioLevelStats => {
        if (samples.length === 0) {
          return { present: false, samples: 0, minPeak: 0, maxPeak: 0, avgPeak: 0 };
        }
        let sum = 0;
        let min = samples[0];
        let max = samples[0];
        for (const value of samples) {
          sum += value;
          if (value < min) min = value;
          if (value > max) max = value;
        }
        return {
          present: true,
          samples: samples.length,
          minPeak: min,
          maxPeak: max,
          avgPeak: sum / samples.length,
        };
      };

      return {
        at: Date.now(),
        measuredSeconds: totalSeconds,
        defaultOutput,
        micDeviceLabel,
        micActive: micLive,
        loopbackLabel,
        gameOrigin: gameOriginRef.current,
        screenActive: screenLive,
        captureSource: screenStreamRef.current?.getVideoTracks()[0]?.label || '',
        mic: toStats(micSamples),
        game: toStats(gameSamples),
      };
    },
    [audioDevices, getConfig],
  );

  return {
    audioDevices,
    videoDevices,
    runState,
    busy,
    selftestRunning,
    previewActive,
    previewStatus,
    previewCanvasRef,
    screenActive,
    screenSourceName,
    sourcePickerOpen,
    sourcePickerLoading,
    sourcePickerError,
    sourcePickerWithAudio,
    desktopSources,
    refreshDesktopSources,
    confirmSourcePicker,
    cancelSourcePicker,
    micMuted,
    liveDisplay,
    runAudioDiagnostic,
    webcamPhotoUrl,
    encoderInUse,
    azmqServerOk,
    ffmpegServerOk,
    refreshDevices,
    checkEnvironment,
    connectMicStream,
    syncWebcamState,
    selectScreenSource,
    startPreview,
    stopPreview,
    startRecordingOrLive,
    stopRecordingOrLive,
    toggleMicMute,
    setMixerVolume,
    runSelfTest,
    setAlertSoundFile,
    playAlertSound,
  };
}
