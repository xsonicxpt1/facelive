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

declare global {
  interface Window {
    desktop?: DesktopApi;
  }
}
