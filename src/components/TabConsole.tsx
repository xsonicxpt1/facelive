import { useEffect, useRef } from 'react';
import type { LogEntry } from '../types/streamer';

interface TabConsoleProps {
  logs: LogEntry[];
  onClearLogs: () => void;
}

export function TabConsole({ logs, onClearLogs }: TabConsoleProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [logs.length]);

  return (
    <div className="flex flex-col h-full gap-2.5">
      <div className="flex-1 min-h-[340px] bg-[#0c0c10] border border-white/5 rounded-xl p-3 font-mono text-xs overflow-y-auto space-y-0.5 select-text">
        {logs.map((entry) => {
          const color =
            entry.level === 'error'
              ? 'text-[#ff6b6b]'
              : entry.level === 'warning'
                ? 'text-[#ffc857]'
                : 'text-[#d5d5dd]';
          return (
            <div key={entry.id} className={`${color} whitespace-pre-wrap break-words leading-5`}>
              <span className="text-[#6f6f7d] mr-2">{entry.time}</span>
              <span>{entry.message}</span>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onClearLogs}
          className="px-4 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
        >
          Limpar consola
        </button>
        <span className="text-[11px] text-[#8a8a95]">
          Copie estas mensagens ao pedir ajuda (a Stream Key fica oculta).
        </span>
      </div>
    </div>
  );
}
