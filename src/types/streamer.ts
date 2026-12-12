export const APP_NAME = 'FB Live Streamer';
export const APP_VERSION = '1.0.0';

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
  '1080p 60fps (4500 kbps)': { width: 1920, height: 1080, fps: 60, bitrate: 4500, gop: 120, font: 46 },
};
export const DEFAULT_RESOLUTION = '720p 60fps (3500 kbps)';

export const ENCODERS: Record<string, string> = {
  'NVIDIA NVENC (h264_nvenc)': 'nvenc',
  'AMD AMF (h264_amf)': 'amf',
  'CPU (libx264)': 'x264',
};
export const DEFAULT_ENCODER = 'NVIDIA NVENC (h264_nvenc)';

export const WEBCAM_POSITIONS = [
  'Canto Inferior Direito',
  'Canto Inferior Esquerdo',
  'Canto Superior Direito',
  'Canto Superior Esquerdo',
] as const;
export type WebcamPosition = (typeof WEBCAM_POSITIONS)[number];
export const DEFAULT_POSITION: WebcamPosition = 'Canto Inferior Direito';

export interface StreamerConfig {
  stream_key: string;
  mic_device: string;
  desktop_device: string;
  mic_volume: number;
  game_volume: number;
  webcam_device: string;
  webcam_enabled: boolean;
  webcam_position: WebcamPosition;
  resolution: string;
  encoder: string;
  output_mode: 'live' | 'file';
  output_file: string;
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
  alert_sound_enabled: boolean;
}

export const DEFAULT_CONFIG: StreamerConfig = {
  stream_key: '',
  mic_device: '',
  desktop_device: 'Áudio do ecrã / separador (WebRTC)',
  mic_volume: 1.0,
  game_volume: 1.0,
  webcam_device: '',
  webcam_enabled: false,
  webcam_position: DEFAULT_POSITION,
  resolution: DEFAULT_RESOLUTION,
  encoder: DEFAULT_ENCODER,
  output_mode: 'live',
  output_file: 'teste_stream.webm',
  access_token: '',
  live_video_id: '',
  page_id: '',
  graph_version: 'v21.0',
  poll_interval: 3,
  alert_followers: true,
  alert_supporters: true,
  alert_stars: true,
  alert_engagement: true,
  alert_sound: '',
  alert_sound_enabled: true,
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
