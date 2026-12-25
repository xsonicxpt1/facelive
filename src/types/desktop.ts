export interface DesktopSource {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnail: string;
  appIcon: string | null;
}

export interface DesktopApi {
  listSources: () => Promise<DesktopSource[]>;
  selectSource: (id: string, withAudio: boolean) => Promise<boolean>;
  requestSystemAudio: () => Promise<boolean>;
}

export interface SecretPair {
  stream_key: string;
  access_token: string;
}

export interface SecretStoreApi {
  isAvailable: () => Promise<boolean>;
  load: () => Promise<{ ok: boolean } & SecretPair>;
  save: (payload: SecretPair) => Promise<{ ok: boolean }>;
}

// Resultado do botao "Verificar atualizacoes" do cabecalho.
export interface UpdateCheckResult {
  status: 'available' | 'current' | 'error';
  version?: string;
  message?: string;
}

export interface UpdateTokenStatus {
  ok: boolean;
  hasToken: boolean;
  hint: string;
}

export interface UpdateTokenSaveResult {
  ok: boolean;
  hasToken?: boolean;
  error?: string;
}

export interface UpdateEvent {
  kind: 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  version: string;
  message?: string;
}

export interface UpdateNowResult {
  ok: boolean;
  status?: 'downloading' | 'installing';
  version?: string;
  error?: string;
}

export interface UpdatesApi {
  check: () => Promise<UpdateCheckResult>;
  updateNow: () => Promise<UpdateNowResult>;
  tokenStatus: () => Promise<UpdateTokenStatus>;
  setToken: (token: string) => Promise<UpdateTokenSaveResult>;
  setActive: (ativa: boolean) => Promise<boolean>;
  onEvent: (callback: (event: UpdateEvent) => void) => () => void;
}

// Log em ficheiro: a consola do painel e escrita na pasta de logs do Windows.
export interface LogFileInfo {
  folder: string;
  file: string;
}

export interface OpenLogFolderResult {
  ok: boolean;
  path?: string;
  error?: string;
}

export interface CopyLogResult {
  ok: boolean;
  error?: string;
}

export interface LogsApi {
  append: (entry: { time: string; message: string; level: 'info' | 'warning' | 'error' }) => Promise<boolean>;
  openFolder: () => Promise<OpenLogFolderResult>;
  folder: () => Promise<LogFileInfo>;
  copy: (text: string) => Promise<CopyLogResult>;
}

export interface CpuMedias {
  painel: number | null;
  gpu: number | null;
  ffmpeg: number | null;
}

export interface MetricsApi {
  start: () => Promise<boolean>;
  stop: () => Promise<CpuMedias | null>;
}

export interface GpuDeviceInfo {
  vendorId: number | null;
  deviceId: number | null;
  vendorString: string;
  deviceString: string;
  driverVersion: string;
  active: boolean;
}

export interface GpuInfo {
  featureStatus: Record<string, string>;
  devices: GpuDeviceInfo[];
}

export interface GpuApi {
  info: () => Promise<GpuInfo>;
}

declare global {
  interface Window {
    metrics?: MetricsApi;
    gpu?: GpuApi;
    desktop?: DesktopApi;
    secrets?: SecretStoreApi;
    updates?: UpdatesApi;
    logs?: LogsApi;
  }
}
