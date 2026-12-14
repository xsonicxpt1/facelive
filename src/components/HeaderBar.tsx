import { ExternalLink, RefreshCw } from 'lucide-react';
import { APP_VERSION, type AppTab, type StreamRunState, type StreamStats } from '../types/streamer';
import { formatDuration, formatStreamStats } from '../utils/streamHelpers';

interface HeaderBarProps {
  runState: StreamRunState;
  elapsedSeconds: number;
  stats: StreamStats | null;
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  checkingUpdates: boolean;
  onCheckUpdates: () => void;
}

const RELEASE_URL = 'https://github.com/xsonicxpt1/facelive/releases/tag/portable';

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'stream', label: 'Transmissão' },
  { id: 'preview', label: 'Pré-visualização' },
  { id: 'alerts', label: 'Alertas & API' },
  { id: 'console', label: 'Consola/Logs' },
];

export function HeaderBar({
  runState,
  elapsedSeconds,
  stats,
  activeTab,
  onSelectTab,
  checkingUpdates,
  onCheckUpdates,
}: HeaderBarProps) {
  const isRunning = runState !== 'stopped';
  const { text: statsText, overloaded } = isRunning
    ? formatStreamStats(stats)
    : { text: '', overloaded: false };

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
          {isRunning && (
            <span
              className={`text-xs font-medium ${overloaded ? 'text-[#ffb02e]' : 'text-[#8a8a95]'}`}
            >
              {statsText || 'a medir...'}
            </span>
          )}
          <span className="text-sm font-mono text-[#8a8a95] tabular-nums">
            {isRunning ? formatDuration(elapsedSeconds) : '00:00:00'}
          </span>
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
