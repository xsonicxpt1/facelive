import { useSyncExternalStore } from 'react';
import type { StreamStats } from '../types/streamer';

// Valores que mudam muitas vezes durante a live: os medidores de audio
// (a cada 200 ms) e o relogio e as estatisticas (a cada 1 s). Ficam fora do
// estado do React do App. So os componentes pequenos que os mostram voltam a
// desenhar, em vez de toda a janela (abas, botoes, campos, footer).
export interface LiveDisplaySnapshot {
  micPeak: number | null;
  gamePeak: number | null;
  micSilentWarn: boolean;
  gameSilentWarn: boolean;
  elapsedSeconds: number;
  stats: StreamStats | null;
}

export interface LiveDisplayStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => LiveDisplaySnapshot;
  // Atualiza so os campos recebidos. Avisa os inscritos apenas se algum
  // valor mudar, para nao desenhar com os mesmos numeros.
  set: (patch: Partial<LiveDisplaySnapshot>) => void;
}

export function createLiveDisplayStore(): LiveDisplayStore {
  let snapshot: LiveDisplaySnapshot = {
    micPeak: null,
    gamePeak: null,
    micSilentWarn: false,
    gameSilentWarn: false,
    elapsedSeconds: 0,
    stats: null,
  };
  const listeners = new Set<() => void>();

  const set = (patch: Partial<LiveDisplaySnapshot>) => {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof LiveDisplaySnapshot>) {
      if (!Object.is(snapshot[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    set,
  };
}

// Le um valor da loja e so volta a desenhar o componente que o pediu quando
// esse valor muda.
export function useLiveValue<T>(
  store: LiveDisplayStore,
  selector: (snapshot: LiveDisplaySnapshot) => T,
): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()));
}
