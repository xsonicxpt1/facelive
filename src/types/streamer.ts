import type { OverlayPresetId } from '../utils/overlayPresets';

export const APP_NAME = 'FB Live Streamer';
export const APP_VERSION = '1.2.62';

export const MAX_GAIN = 1.5;
export const LEVEL_SOUND_PEAK = 0.03;
export const LEVEL_SILENCE_PEAK = 0.01;
export const LEVEL_SILENCE_SECONDS = 10.0;
export const LEVEL_SILENCE_GAME_SECONDS = 15.0;
export const LEVEL_DB_FLOOR = -60.0;

export const UPLOAD_TEST_BYTES = 3_000_000;
export const UPLOAD_TEST_TIMEOUT_MS = 15_000;
export const MIN_UPLOAD_3500 = 4.5;
export const MIN_UPLOAD_2500 = 3.2;
export const UPLOAD_LOW_RES = '720p 30fps (2500 kbps)';
export const SELFTEST_SECONDS = 10;
export const ALERT_DISPLAY_MS = 5000;

export interface ResolutionProfile {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  gop: number;
  font: number;
}

export const RESOLUTIONS: Record<string, ResolutionProfile> = {
  '720p 30fps (2500 kbps)': { width: 1280, height: 720, fps: 30, bitrate: 2500, gop: 60, font: 34 },
  '720p 60fps (3500 kbps)': { width: 1280, height: 720, fps: 60, bitrate: 3500, gop: 120, font: 34 },
  '1080p 30fps (4000 kbps)': { width: 1920, height: 1080, fps: 30, bitrate: 4000, gop: 60, font: 46 },
  '1080p 60fps (4500 kbps)': { width: 1920, height: 1080, fps: 60, bitrate: 4500, gop: 120, font: 46 },
};
export const DEFAULT_RESOLUTION = '720p 60fps (3500 kbps)';

export const ENCODERS: Record<string, string> = {
  'Automatico (NVENC, AMF, QSV, CPU)': 'auto',
  'NVIDIA NVENC (h264_nvenc)': 'nvenc',
  'AMD AMF (h264_amf)': 'amf',
  'Intel QuickSync (h264_qsv)': 'qsv',
  'CPU (libx264)': 'x264',
};
export const DEFAULT_ENCODER = 'Automatico (NVENC, AMF, QSV, CPU)';

export const WEBCAM_POSITIONS = [
  'Canto Inferior Direito',
  'Canto Inferior Esquerdo',
  'Canto Superior Direito',
  'Canto Superior Esquerdo',
] as const;
export type WebcamPosition = (typeof WEBCAM_POSITIONS)[number];
export const DEFAULT_POSITION: WebcamPosition = 'Canto Inferior Direito';

export const OVERLAY_POSITIONS = [
  'Ecrã Inteiro (Moldura)',
  'Canto Superior Esquerdo',
  'Canto Superior Direito',
  'Canto Inferior Esquerdo',
  'Canto Inferior Direito',
  'Centro',
] as const;
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number];
export const DEFAULT_OVERLAY_POSITION: OverlayPosition = 'Ecrã Inteiro (Moldura)';

export const ALERT_POSITIONS = ['Topo Centro', 'Fundo Centro'] as const;
export type AlertPosition = (typeof ALERT_POSITIONS)[number];

export const DEFAULT_ALERT_SOUND_LABEL = 'Som padrão do programa (alerta_padrao.wav)';
export const DEFAULT_ALERT_SOUND_URL = '/alerta_padrao.wav';

export interface StreamerConfig {
  stream_key: string;
  live_title: string;
  auto_create_live: boolean;
  auto_end_live: boolean;
  mic_device: string;
  desktop_device: string;
  mic_volume: number;
  game_volume: number;
  webcam_device: string;
  webcam_enabled: boolean;
  webcam_position: WebcamPosition;
  webcam_scale: number;
  webcam_mirror: boolean;
  webcam_rounded: boolean;
  overlay_enabled: boolean;
  overlay_name: string;
  overlay_data_url: string;
  overlay_position: OverlayPosition;
  overlay_scale: number;
  overlay_opacity: number;
  // Overlays da galeria: desenhados na cena pelo programa, sem ficheiros.
  overlay_presets: OverlayPresetId[];
  overlay_text: string;
  overlay_color: string;
  // Cena de espera: aparece antes de a captura arrancar, com contagem
  // decrescente. Desenhada na mesma cena, sem ficheiros.
  waiting_enabled: boolean;
  waiting_minutes: number;
  waiting_text: string;
  resolution: string;
  encoder: string;
  output_file: string;
  // Modo avancado: liga a API do Facebook (Access Token). Desligado por
  // omissao, porque a app funciona so com a Stream Key.
  api_advanced: boolean;
  access_token: string;
  live_video_id: string;
  page_id: string;
  graph_version: string;
  poll_interval: number;
  alert_followers: boolean;
  alert_supporters: boolean;
  alert_stars: boolean;
  alert_engagement: boolean;
  alert_sound: string;
  alert_sound_data_url: string;
  alert_sound_enabled: boolean;
  // Desenha o banner do alerta no video. Ligado por omissao: a cena usa o
  // canvas para o banner entrar na live e na gravacao. Desligado permite o
  // caminho direto sem canvas em cenas so de ecra (mais leve, sem banner).
  alert_banner_enabled: boolean;
  alert_position: AlertPosition;
  alert_color: string;
}

export const DEFAULT_CONFIG: StreamerConfig = {
  stream_key: '',
  live_title: 'Transmissão de jogos',
  auto_create_live: false,
  auto_end_live: true,
  mic_device: '',
  desktop_device: 'Áudio do ecrã / separador (WebRTC)',
  mic_volume: 1.0,
  game_volume: 1.0,
  webcam_device: '',
  webcam_enabled: false,
  webcam_position: DEFAULT_POSITION,
  webcam_scale: 0.25,
  webcam_mirror: false,
  webcam_rounded: true,
  overlay_enabled: false,
  overlay_name: '',
  overlay_data_url: '',
  overlay_position: DEFAULT_OVERLAY_POSITION,
  overlay_scale: 0.25,
  overlay_opacity: 1.0,
  overlay_presets: [],
  overlay_text: '',
  overlay_color: '#2f6fed',
  waiting_enabled: false,
  waiting_minutes: 5,
  waiting_text: 'A live começa em',
  resolution: DEFAULT_RESOLUTION,
  encoder: DEFAULT_ENCODER,
  output_file: 'teste_stream.webm',
  api_advanced: false,
  access_token: '',
  live_video_id: '',
  page_id: '',
  graph_version: 'v27.0',
  poll_interval: 3,
  alert_followers: true,
  alert_supporters: true,
  alert_stars: true,
  alert_engagement: true,
  alert_sound: DEFAULT_ALERT_SOUND_LABEL,
  alert_sound_data_url: '',
  alert_sound_enabled: true,
  alert_banner_enabled: true,
  alert_position: 'Topo Centro',
  alert_color: '#2f6fed',
};

export type LogLevel = 'info' | 'warning' | 'error';

export interface LogEntry {
  id: number;
  time: string;
  message: string;
  level: LogLevel;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

export type StreamRunState = 'stopped' | 'live' | 'recording' | 'reconnecting';

export interface StreamStats {
  fps: number;
  bitrateKbps: number;
  speed: number;
  droppedFrames: number;
}

export interface ApiMonitorStatus {
  running: boolean;
  lastOkAt: number | null;
  tokenError: boolean;
  lastError: string;
}

export type AppTab = 'stream' | 'preview' | 'alerts' | 'console';

export interface AudioLevelStats {
  present: boolean;
  samples: number;
  minPeak: number;
  maxPeak: number;
  avgPeak: number;
}

// Resultado do diagnostico de audio. Mostra a saida predefinida, a faixa de
// loopback e os niveis medidos, para apanhar cedo o jogo sem som.
export interface AudioDiagnostic {
  at: number;
  measuredSeconds: number;
  defaultOutput: string;
  micDeviceLabel: string;
  micActive: boolean;
  loopbackLabel: string;
  gameOrigin: 'loopback' | 'fonte' | 'nenhuma';
  screenActive: boolean;
  captureSource: string;
  mic: AudioLevelStats;
  game: AudioLevelStats;
}
