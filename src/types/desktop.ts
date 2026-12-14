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
  kind: 'available' | 'downloaded';
  version: string;
}

export interface UpdatesApi {
  check: () => Promise<UpdateCheckResult>;
  tokenStatus: () => Promise<UpdateTokenStatus>;
  setToken: (token: string) => Promise<UpdateTokenSaveResult>;
  setActive: (ativa: boolean) => Promise<boolean>;
  onEvent: (callback: (event: UpdateEvent) => void) => () => void;
}

declare global {
  interface Window {
    desktop?: DesktopApi;
    secrets?: SecretStoreApi;
    updates?: UpdatesApi;
  }
}
