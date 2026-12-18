import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import { APP_VERSION, type AppTab, type StreamRunState } from '../types/streamer';
import { formatDuration, formatStreamStats } from '../utils/streamHelpers';
import { useLiveValue, type LiveDisplayStore } from '../hooks/liveDisplay';

interface HeaderBarProps {
  runState: StreamRunState;
  liveDisplay: LiveDisplayStore;
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  checkingUpdates: boolean;
  onCheckUpdates: () => void;
  updateVersion: string;
  updateState: 'idle' | 'available' | 'downloading' | 'downloaded' | 'installing';
  onUpdateNow: () => void;
}

const RELEASE_URL = 'https://github.com/xsonicxpt1/facelive/releases/tag/portable';

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'stream', label: 'Transmissão' },
  { id: 'preview', label: 'Pré-visualização' },
  { id: 'alerts', label: 'Alertas & API' },
  { id: 'console', label: 'Consola/Logs' },
];

// Estatisticas (fps, kbps, velocidade): le da loja e so redesenha quando
// os valores mudam (1 vez por segundo).
function HeaderStats({ liveDisplay }: { liveDisplay: LiveDisplayStore }) {
  const stats = useLiveValue(liveDisplay, (s) => s.stats);
  const { text, overloaded } = formatStreamStats(stats);
  return (
    <span className={`text-xs font-medium ${overloaded ? 'text-[#ffb02e]' : 'text-[#8a8a95]'}`}>
      {text || 'a medir...'}
    </span>
  );
}

// Relogio da live: componente proprio para o tique de 1 s nao voltar a
// desenhar o cabecalho nem o resto da janela.
function HeaderClock({
  liveDisplay,
  running,
}: {
  liveDisplay: LiveDisplayStore;
  running: boolean;
}) {
  const elapsedSeconds = useLiveValue(liveDisplay, (s) => s.elapsedSeconds);
  return (
    <span className="text-sm font-mono text-[#8a8a95] tabular-nums">
      {running ? formatDuration(elapsedSeconds) : '00:00:00'}
    </span>
  );
}

export function HeaderBar({
  runState,
  liveDisplay,
  activeTab,
  onSelectTab,
  checkingUpdates,
  onCheckUpdates,
  updateVersion,
  updateState,
  onUpdateNow,
}: HeaderBarProps) {
  const isRunning = runState !== 'stopped';
  const updateLabel =
    updateState === 'available'
      ? `Atualizar para v${updateVersion}`
      : updateState === 'downloading'
        ? 'A descarregar...'
        : updateState === 'downloaded'
          ? `Instalar v${updateVersion}`
          : updateState === 'installing'
            ? 'A instalar...'
            : '';
  const updateDisabled =
    isRunning || updateState === 'downloading' || updateState === 'installing';

  let badgeText = '● PARADO';
  let badgeColor = 'text-[#ff5a5a]';
  if (runState === 'live') {
    badgeText = '● EM DIRETO';
    badgeColor = 'text-[#38d17a]';
  } else if (runState === 'recording') {
    badgeText = '● A GRAVAR';
    badgeColor = 'text-[#38d17a]';
  } else if (runState === 'reconnecting') {
    badgeText = '● A RECONECTAR';
    badgeColor = 'text-[#ffb02e]';
  }

  return (
    <header className="px-4 pt-3.5 pb-1">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[22px] font-bold tracking-tight text-white flex items-center gap-2">
            <span aria-hidden="true">🎮</span>
            <span>FB LIVE STREAMER</span>
          </h1>
          <span className="text-[11px] font-mono text-[#8a8a95] bg-[#21212a] border border-white/5 rounded px-1.5 py-0.5">
            v{APP_VERSION}
          </span>
        </div>

        <div className="flex items-center gap-4 text-sm">
          <button
            type="button"
            onClick={onCheckUpdates}
            disabled={checkingUpdates}
            title="Verificar agora se ha versao nova"
            className="text-xs font-semibold text-[#b5b5c0] hover:text-white bg-[#21212a] hover:bg-[#2a2a35] border border-white/5 rounded-md px-2.5 py-1.5 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
            {checkingUpdates ? 'A verificar...' : 'Verificar atualizacoes'}
          </button>
          {updateState !== 'idle' && (
            <button
              type="button"
              onClick={onUpdateNow}
              disabled={updateDisabled}
              title={
                isRunning
                  ? 'Pare a live ou gravacao para atualizar'
                  : 'Descarrega a versao nova e instala sozinha'
              }
              className="text-xs font-semibold text-white bg-[#1f9d55] hover:bg-[#25b463] border border-white/10 rounded-md px-2.5 py-1.5 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              {updateLabel}
            </button>
          )}
          <a
            href={RELEASE_URL}
            target="_blank"
            rel="noreferrer"
            title="Abrir a release portable no GitHub"
            className="text-xs font-semibold text-[#b5b5c0] hover:text-white bg-[#21212a] hover:bg-[#2a2a35] border border-white/5 rounded-md px-2.5 py-1.5 flex items-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Ver release
          </a>
          {isRunning && <HeaderStats liveDisplay={liveDisplay} />}
          <HeaderClock liveDisplay={liveDisplay} running={isRunning} />
          <span className={`text-sm font-bold ${badgeColor}`}>{badgeText}</span>
        </div>
      </div>

      {/* Segmented Tab Switcher matching CTkTabview */}
      <div className="flex justify-center">
        <nav
          aria-label="Separadores principais"
          className="inline-flex bg-[#21212a] p-1 rounded-lg border border-white/5 gap-1 flex-wrap justify-center"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`px-4 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2f6fed] hover:bg-[#3a7bf0] text-white shadow-sm'
                    : 'text-[#b5b5c0] hover:text-white hover:bg-[#2a2a35]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
