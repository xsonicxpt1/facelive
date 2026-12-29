import {
  APP_VERSION,
  DEFAULT_ALERT_SOUND_LABEL,
  DEFAULT_CONFIG,
  DEFAULT_ENCODER,
  DEFAULT_OVERLAY_POSITION,
  DEFAULT_POSITION,
  DEFAULT_RESOLUTION,
  ENCODERS,
  LEVEL_DB_FLOOR,
  LEVEL_SILENCE_PEAK,
  LEVEL_SOUND_PEAK,
  MAX_GAIN,
  MIN_UPLOAD_2500,
  MIN_UPLOAD_3500,
  OVERLAY_POSITIONS,
  RESOLUTIONS,
  UPLOAD_LOW_RES,
  UPLOAD_TEST_BYTES,
  UPLOAD_TEST_TIMEOUT_MS,
  WEBCAM_POSITIONS,
  ALERT_POSITIONS,
  type AlertPosition,
  type AudioDiagnostic,
  type AudioLevelStats,
  type OverlayPosition,
  type StreamStats,
  type StreamerConfig,
  type WebcamPosition,
} from '../types/streamer';
import { isOverlayPresetId } from './overlayPresets';

const STORAGE_KEY = 'fblive_streamer_config_v1';

export function clampGain(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1.0;
  return Math.max(0.0, Math.min(MAX_GAIN, Math.round(num * 100) / 100));
}

function clampRange(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num * 100) / 100));
}

export function loadConfig(): StreamerConfig {
  const base: StreamerConfig = { ...DEFAULT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<StreamerConfig>;
    if (!parsed || typeof parsed !== 'object') return base;

    for (const key of Object.keys(DEFAULT_CONFIG) as Array<keyof StreamerConfig>) {
      if (key in parsed && parsed[key] !== undefined) {
        (base as unknown as Record<string, unknown>)[key] = parsed[key];
      }
    }
    if (!(base.resolution in RESOLUTIONS)) {
      base.resolution = DEFAULT_RESOLUTION;
    }
    if (!(base.encoder in ENCODERS)) {
      base.encoder = DEFAULT_ENCODER;
    }
    if (!WEBCAM_POSITIONS.includes(base.webcam_position as WebcamPosition)) {
      base.webcam_position = DEFAULT_POSITION;
    }
    if (!OVERLAY_POSITIONS.includes(base.overlay_position as OverlayPosition)) {
      base.overlay_position = DEFAULT_OVERLAY_POSITION;
    }
    if (!ALERT_POSITIONS.includes(base.alert_position as AlertPosition)) {
      base.alert_position = 'Topo Centro';
    }
    base.mic_volume = clampGain(base.mic_volume);
    base.game_volume = clampGain(base.game_volume);
    base.webcam_scale = clampRange(base.webcam_scale, 0.12, 0.45, 0.25);
    base.overlay_scale = clampRange(base.overlay_scale, 0.08, 1.0, 0.25);
    base.overlay_opacity = clampRange(base.overlay_opacity, 0.1, 1.0, 1.0);
    base.overlay_presets = Array.isArray(base.overlay_presets)
      ? base.overlay_presets.filter(isOverlayPresetId)
      : [];
    base.overlay_text = typeof base.overlay_text === 'string' ? base.overlay_text.slice(0, 80) : '';
    base.overlay_color = /^#[0-9a-fA-F]{6}$/.test(String(base.overlay_color))
      ? base.overlay_color
      : '#2f6fed';
    base.waiting_enabled = Boolean(base.waiting_enabled);
    base.waiting_minutes = clampRange(base.waiting_minutes, 1, 120, 5);
    base.waiting_text =
      typeof base.waiting_text === 'string' && base.waiting_text.trim()
        ? base.waiting_text.slice(0, 40)
        : DEFAULT_CONFIG.waiting_text;
    base.api_advanced = Boolean(base.api_advanced);
    // Ligado por omissao; so fica desligado se a configuracao guardada o disser.
    base.alert_banner_enabled = base.alert_banner_enabled !== false;
    if (!base.alert_sound) {
      base.alert_sound = DEFAULT_ALERT_SOUND_LABEL;
    }
    // v21.0 e antigas ja nao sao a versao atual da Graph API.
    if (!base.graph_version || /^v2[0-4]\.0$/.test(base.graph_version)) {
      base.graph_version = 'v27.0';
    }
    if (!base.live_title) {
      base.live_title = 'Transmissão de jogos';
    }
  } catch {
    return base;
  }
  return base;
}

// Por omissao a Stream Key e o Access Token nao vao para o armazenamento
// local: ficam no armazenamento seguro do Windows (utils/secureStore.ts).
export function saveConfig(cfg: StreamerConfig, includeSecrets = false): boolean {
  const data: StreamerConfig = includeSecrets
    ? cfg
    : { ...cfg, stream_key: '', access_token: '' };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatAge(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total} s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins} min ${String(secs).padStart(2, '0')} s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs} h ${String(remMins).padStart(2, '0')} min`;
}

export function audioLevelDb(peak: number | null): number | null {
  if (peak === null) return null;
  if (peak <= 0) return LEVEL_DB_FLOOR;
  return Math.max(LEVEL_DB_FLOOR, 20 * Math.log10(peak));
}

export function audioLevelPercent(peak: number | null): number {
  const db = audioLevelDb(peak);
  if (db === null) return 0;
  return Math.max(0, Math.min(1, (db - LEVEL_DB_FLOOR) / -LEVEL_DB_FLOOR));
}

export function formatLevelText(peak: number | null): string {
  const db = audioLevelDb(peak);
  return db === null ? 'sem leitura' : `${db.toFixed(0)} dB`;
}

export function describeUpload(mbps: number | null, expired: boolean): { ok: boolean; text: string } {
  const mb = Math.floor(UPLOAD_TEST_BYTES / 1_000_000);
  const timeoutSec = Math.floor(UPLOAD_TEST_TIMEOUT_MS / 1000);
  if (expired) {
    return {
      ok: false,
      text: `Ligação muito lenta: ${mb} MB não saíram em ${timeoutSec} s. Não aguenta os 3500 kbps. Use '${UPLOAD_LOW_RES}'.`,
    };
  }
  if (mbps === null) {
    return {
      ok: false,
      text: 'Não foi possível medir o upload. Verifique a internet e tente outra vez.',
    };
  }
  if (mbps >= MIN_UPLOAD_3500) {
    return {
      ok: true,
      text: `Upload: ${mbps.toFixed(1)} Mbps. A ligação aguenta os 3500 kbps.`,
    };
  }
  if (mbps >= MIN_UPLOAD_2500) {
    return {
      ok: false,
      text: `Upload: ${mbps.toFixed(1)} Mbps. Não aguenta os 3500 kbps. Use '${UPLOAD_LOW_RES}'.`,
    };
  }
  return {
    ok: false,
    text: `Upload: ${mbps.toFixed(1)} Mbps. Ligação fraca: use '${UPLOAD_LOW_RES}' e aproxime-se do router.`,
  };
}

export function extractStars(message: string): number {
  const lowered = message.toLowerCase();
  const match = lowered.match(/(\d+)\s*(estrela|estrelas|star|stars)/);
  if (match) {
    return parseInt(match[1], 10);
  }
  let emojiCount = 0;
  for (const ch of message) {
    if (ch === '⭐' || ch === '🌟') {
      emojiCount += 1;
    }
  }
  return emojiCount;
}

export function formatStreamStats(stats: StreamStats | null): { text: string; overloaded: boolean } {
  if (!stats) return { text: '', overloaded: false };
  const parts: string[] = [];
  if (stats.fps > 0) parts.push(`${Math.round(stats.fps)} fps`);
  if (stats.bitrateKbps > 0) parts.push(`${Math.round(stats.bitrateKbps)} kbps`);
  if (stats.speed > 0) parts.push(`${stats.speed.toFixed(2)}x`);
  if (stats.droppedFrames > 0) parts.push(`${stats.droppedFrames} frames descartados`);
  const overloaded = (stats.speed > 0 && stats.speed < 0.95) || stats.droppedFrames > 0;
  return { text: parts.join('  ·  '), overloaded };
}

export class SilenceWatcher {
  private readonly thresholdSeconds: number;
  private startedSilenceAt: number | null = null;
  private heardSound = false;
  private warned = false;
  public isSilent = false;

  constructor(thresholdSeconds: number) {
    this.thresholdSeconds = thresholdSeconds;
  }

  public reset(): void {
    this.startedSilenceAt = null;
    this.heardSound = false;
    this.warned = false;
    this.isSilent = false;
  }

  public update(value: number | null, nowSec: number): boolean {
    if (value === null) {
      this.startedSilenceAt = null;
      this.isSilent = false;
      return false;
    }
    if (value >= LEVEL_SOUND_PEAK) {
      this.startedSilenceAt = null;
      this.heardSound = true;
      this.warned = false;
      this.isSilent = false;
      return false;
    }
    if (value > LEVEL_SILENCE_PEAK) {
      return false;
    }
    if (!this.heardSound) {
      return false;
    }
    if (this.startedSilenceAt === null) {
      this.startedSilenceAt = nowSec;
      this.isSilent = false;
      return false;
    }
    if (nowSec - this.startedSilenceAt >= this.thresholdSeconds) {
      this.isSilent = true;
      if (!this.warned) {
        this.warned = true;
        return true;
      }
    }
    return false;
  }
}

function dbText(peak: number): string {
  return `${(audioLevelDb(peak) ?? LEVEL_DB_FLOOR).toFixed(0)} dB`;
}

function levelLine(label: string, stats: AudioLevelStats): string {
  if (!stats.present) {
    return `${label}: sem leitura`;
  }
  return `${label}: min ${dbText(stats.minPeak)}, medio ${dbText(stats.avgPeak)}, max ${dbText(
    stats.maxPeak,
  )} (${stats.samples} leituras)`;
}

// Lista de avisos do diagnostico de audio. Vazia quer dizer que esta tudo bem.
export function audioDiagnosticWarnings(diag: AudioDiagnostic): string[] {
  const warnings: string[] = [];

  if (!diag.micActive) {
    warnings.push('Microfone sem captura ativa.');
  }
  if (!diag.loopbackLabel) {
    warnings.push('Sem faixa de loopback: o Windows nao entregou o audio do sistema.');
  }
  if (diag.gameOrigin === 'nenhuma' && diag.screenActive) {
    warnings.push('A captura esta ativa mas nao ha audio do jogo no mixer.');
  }
  if (diag.game.present && diag.game.maxPeak < LEVEL_SILENCE_PEAK) {
    warnings.push(
      `O audio do jogo ficou abaixo de ${dbText(LEVEL_SILENCE_PEAK)} em toda a medicao.`,
    );
  }
  if (!diag.screenActive) {
    warnings.push('Sem captura de ecra ativa: ligue a fonte e repita a medicao.');
  }

  return warnings;
}

// Texto do diagnostico de audio. Tambem serve para o ficheiro exportado.
export function formatAudioDiagnostic(diag: AudioDiagnostic): string {
  const warnings = audioDiagnosticWarnings(diag);

  const lines = [
    'FB Live Streamer - Diagnostico de audio',
    `Versao: ${APP_VERSION}`,
    `Data: ${new Date(diag.at).toLocaleString('pt-PT')}`,
    `Duracao da medicao: ${diag.measuredSeconds} s`,
    '',
    'DISPOSITIVOS',
    `Saida predefinida do Windows: ${diag.defaultOutput || 'nao visivel para a app'}`,
    `Microfone: ${diag.micDeviceLabel} (${diag.micActive ? 'a captar' : 'sem captura'})`,
    `Faixa de loopback: ${diag.loopbackLabel || 'sem faixa'}`,
    `Origem do audio do jogo: ${diag.gameOrigin}`,
    `Fonte na cena: ${diag.screenActive ? diag.captureSource || 'ecra / janela' : 'sem captura'}`,
    '',
    'NIVEIS (ja com o volume do mixer)',
    levelLine('Microfone', diag.mic),
    levelLine('Jogo / sistema', diag.game),
    '',
    warnings.length > 0 ? 'AVISOS' : 'AVISOS: nenhum',
    ...warnings.map((w) => `- ${w}`),
    '',
    `Resultado: ${warnings.length > 0 ? 'ATENCAO' : 'OK'}`,
  ];
  return lines.join('\n');
}

export function nowTimeLabel(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}
