import type { SecretPair } from '../types/desktop';
import type { StreamerConfig } from '../types/streamer';

// As chaves da live vivem no armazenamento seguro do Windows (DPAPI) quando
// a app corre na janela propria. No browser nao existe esse armazenamento e
// o programa fica com o armazenamento local, para o modo Web continuar a dar.

export type SecretStoreKind = 'secure' | 'local' | 'unavailable';

export function secretsOf(cfg: StreamerConfig): SecretPair {
  return { stream_key: cfg.stream_key, access_token: cfg.access_token };
}

export function hasSecrets(pair: SecretPair | null | undefined): boolean {
  if (!pair) return false;
  return pair.stream_key.trim() !== '' || pair.access_token.trim() !== '';
}

export async function secureStoreKind(): Promise<SecretStoreKind> {
  const api = window.secrets;
  if (!api) return 'unavailable';
  try {
    return (await api.isAvailable()) ? 'secure' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export async function loadSecrets(): Promise<SecretPair | null> {
  const api = window.secrets;
  if (!api) return null;
  try {
    const result = await api.load();
    if (!result?.ok) return null;
    return { stream_key: result.stream_key ?? '', access_token: result.access_token ?? '' };
  } catch {
    return null;
  }
}

export async function saveSecrets(pair: SecretPair): Promise<boolean> {
  const api = window.secrets;
  if (!api) return false;
  try {
    const result = await api.save(pair);
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}
