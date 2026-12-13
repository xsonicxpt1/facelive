import { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, Check, Monitor, RefreshCw, Search, Volume2, X } from 'lucide-react';
import type { DesktopSource } from '../types/desktop';

interface SourcePickerProps {
  open: boolean;
  loading: boolean;
  error: string;
  sources: DesktopSource[];
  defaultWithAudio: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  onConfirm: (sourceId: string, withAudio: boolean) => void;
}

type PickerTab = 'windows' | 'screens';

export function SourcePicker({
  open,
  loading,
  error,
  sources,
  defaultWithAudio,
  onRefresh,
  onCancel,
  onConfirm,
}: SourcePickerProps) {
  const [tab, setTab] = useState<PickerTab>('windows');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [withAudio, setWithAudio] = useState(defaultWithAudio);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const windows = sources.filter((s) => s.kind === 'window');
  const screens = sources.filter((s) => s.kind === 'screen');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedId(null);
    setWithAudio(defaultWithAudio);
    setTab('windows');
    const timer = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open, defaultWithAudio]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'windows' && windows.length === 0 && screens.length > 0) {
      setTab('screens');
    } else if (tab === 'screens' && screens.length === 0 && windows.length > 0) {
      setTab('windows');
    }
  }, [open, tab, windows.length, screens.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const kind = tab === 'windows' ? 'window' : 'screen';
    return sources.filter(
      (source) =>
        source.kind === kind && (!term || source.name.toLowerCase().includes(term)),
    );
  }, [sources, tab, query]);

  if (!open) return null;

  const selected = sources.find((source) => source.id === selectedId) || null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-picker-title"
        className="w-full max-w-4xl max-h-[88vh] bg-[#17171d] border border-white/10 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-white/5">
          <div>
            <h2 id="source-picker-title" className="text-lg font-bold text-white">
              Escolher fonte de captura
            </h2>
            <p className="text-xs text-[#9a9aa5] mt-0.5">
              Escolha a janela do jogo ou o ecrã inteiro. O áudio do sistema é opcional.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar"
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-md text-[#9a9aa5] hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-b border-white/5">
          <button
            type="button"
            onClick={() => setTab('windows')}
            className={`h-9 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'windows'
                ? 'bg-[#2f6fed] text-white'
                : 'bg-[#25252e] text-[#c9c9d2] hover:bg-[#2d2d38]'
            }`}
          >
            <AppWindow className="w-4 h-4" />
            Programas / Jogos ({windows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('screens')}
            className={`h-9 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'screens'
                ? 'bg-[#2f6fed] text-white'
                : 'bg-[#25252e] text-[#c9c9d2] hover:bg-[#2d2d38]'
            }`}
          >
            <Monitor className="w-4 h-4" />
            Ecrãs ({screens.length})
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="h-9 px-3 rounded-md bg-[#25252e] hover:bg-[#2d2d38] disabled:opacity-50 text-[#c9c9d2] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ml-auto"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        <div className="px-5 py-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#8a8a95] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Procurar janela ou jogo..."
              className="w-full bg-[#25252e] border border-white/10 rounded-md pl-9 pr-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
            />
          </div>
        </div>

        <div className="flex-1 min-h-[180px] overflow-y-auto px-5 pb-4">
          {loading && sources.length === 0 ? (
            <div className="h-40 flex flex-col items-center justify-center gap-2 text-[#9a9aa5]">
              <RefreshCw className="w-6 h-6 animate-spin" />
              <span className="text-xs">A procurar janelas e ecrãs...</span>
            </div>
          ) : error && sources.length === 0 ? (
            <div className="h-40 flex flex-col items-center justify-center gap-3 text-center px-4">
              <p className="text-sm text-[#ffb02e] font-semibold">{error}</p>
              <button
                type="button"
                onClick={onRefresh}
                className="px-4 py-2 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                Tentar outra vez
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="h-40 flex flex-col items-center justify-center gap-2 text-center px-4">
              <p className="text-sm text-[#c9c9d2]">
                {query ? 'Nenhuma fonte com esse nome.' : 'Nenhuma fonte nesta lista.'}
              </p>
              <p className="text-xs text-[#8a8a95] max-w-md">
                Abra o jogo e clique em Atualizar. Se o jogo estiver em ecrã inteiro, use o
                separador Ecrãs. Para ver janelas minimizadas, restaure-as primeiro.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visible.map((source) => {
                const active = source.id === selectedId;
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => setSelectedId(source.id)}
                    onDoubleClick={() => onConfirm(source.id, withAudio)}
                    className={`text-left rounded-xl overflow-hidden border cursor-pointer transition-colors ${
                      active
                        ? 'border-[#2f6fed] bg-[#2f6fed]/10'
                        : 'border-white/10 bg-[#1d1d25] hover:border-white/25'
                    }`}
                  >
                    <div className="aspect-video bg-[#0d0d12] flex items-center justify-center overflow-hidden">
                      {source.thumbnail ? (
                        <img
                          src={source.thumbnail}
                          alt=""
                          className="w-full h-full object-cover"
                          draggable={false}
                        />
                      ) : source.kind === 'screen' ? (
                        <Monitor className="w-8 h-8 text-[#4a4a58]" />
                      ) : (
                        <AppWindow className="w-8 h-8 text-[#4a4a58]" />
                      )}
                    </div>
                    <div className="p-2.5 flex items-center gap-2">
                      {source.appIcon ? (
                        <img
                          src={source.appIcon}
                          alt=""
                          className="w-5 h-5 rounded shrink-0"
                          draggable={false}
                        />
                      ) : source.kind === 'screen' ? (
                        <Monitor className="w-4 h-4 text-[#9a9aa5] shrink-0" />
                      ) : (
                        <AppWindow className="w-4 h-4 text-[#9a9aa5] shrink-0" />
                      )}
                      <span className="text-xs text-white truncate" title={source.name}>
                        {source.name}
                      </span>
                      {active && <Check className="w-4 h-4 text-[#2f6fed] shrink-0 ml-auto" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-white/5 px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-white cursor-pointer select-none">
            <input
              type="checkbox"
              checked={withAudio}
              onChange={(event) => setWithAudio(event.target.checked)}
              className="w-4 h-4 accent-[#2f6fed] cursor-pointer"
            />
            <Volume2 className="w-4 h-4 text-[#9a9aa5]" />
            <span>Incluir áudio do sistema (jogo)</span>
          </label>
          <span className="text-[11px] text-[#8a8a95]">
            No Windows, isto capta o som do computador. O microfone é misturado à parte.
          </span>
          <div className="sm:ml-auto flex items-center gap-2">
            <span className="hidden md:block text-[11px] text-[#9a9aa5] truncate max-w-[220px]">
              {selected ? selected.name : 'Nenhuma fonte selecionada'}
            </span>
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-4 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!selectedId}
              onClick={() => selectedId && onConfirm(selectedId, withAudio)}
              className="h-9 px-4 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Partilhar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
