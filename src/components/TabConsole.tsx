import { useEffect, useRef, useState } from 'react';
import { APP_VERSION, type LogEntry, type LogLevel } from '../types/streamer';

interface TabConsoleProps {
  logs: LogEntry[];
  onClearLogs: () => void;
  onLog?: (message: string, level?: LogLevel) => void;
}

export function TabConsole({ logs, onClearLogs, onLog }: TabConsoleProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Token do GitHub para ler a release privada. Opcional com o repositorio publico.
  const [token, setToken] = useState('');
  const [dicaToken, setDicaToken] = useState('');
  const [temToken, setTemToken] = useState(false);
  // Pasta do ficheiro de log, quando a app esta instalada.
  const [pastaLog, setPastaLog] = useState('');
  // Aviso depois de copiar a consola (desaparece ao fim de uns segundos).
  const [copiado, setCopiado] = useState('');
  const copiadoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiadoTimerRef.current !== null) window.clearTimeout(copiadoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const api = window.updates;
    if (!api?.tokenStatus) return;
    void api
      .tokenStatus()
      .then((r) => {
        setTemToken(Boolean(r?.hasToken));
        setDicaToken(r?.hint || '');
      })
      .catch(() => {});
  }, []);

  const guardarToken = async () => {
    const api = window.updates;
    if (!api?.setToken) {
      onLog?.('[UPDATE] So funciona na app instalada.', 'warning');
      return;
    }
    if (!token.trim()) {
      onLog?.('[UPDATE] Cole o token do GitHub antes de guardar.', 'warning');
      return;
    }
    const r = await api.setToken(token.trim());
    if (r?.ok) {
      setTemToken(true);
      setDicaToken(`${token.trim().slice(0, 4)}...${token.trim().slice(-2)}`);
      setToken('');
      onLog?.('[UPDATE] Token do GitHub guardado. Clique em Verificar atualizacoes.', 'info');
    } else {
      onLog?.(`[UPDATE] Nao foi possivel guardar o token: ${r?.error || 'falha'}`, 'error');
    }
  };

  const removerToken = async () => {
    const api = window.updates;
    if (!api?.setToken) return;
    const r = await api.setToken('');
    if (r?.ok) {
      setTemToken(false);
      setDicaToken('');
      onLog?.('[UPDATE] Token do GitHub removido.', 'info');
    } else {
      onLog?.(`[UPDATE] Nao foi possivel remover o token: ${r?.error || 'falha'}`, 'error');
    }
  };

  useEffect(() => {
    const api = window.logs;
    if (!api?.folder) return;
    void api
      .folder()
      .then((r) => setPastaLog(r?.folder || ''))
      .catch(() => {});
  }, []);

  // Abre a pasta do log no Explorador do Windows.
  const abrirPastaDoLog = async () => {
    const api = window.logs;
    if (!api?.openFolder) {
      onLog?.('[LOG] So funciona na app instalada.', 'warning');
      return;
    }
    try {
      const r = await api.openFolder();
      if (r?.ok) {
        onLog?.(`[LOG] Pasta do log aberta: ${r.path || ''}`, 'info');
      } else {
        onLog?.(`[LOG] Nao foi possivel abrir a pasta do log: ${r?.error || 'falha'}`, 'error');
      }
    } catch (err) {
      onLog?.(
        `[LOG] Nao foi possivel abrir a pasta do log: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  };

  // Texto da consola inteira: cabecalho com a versao e uma linha por mensagem.
  const textoDaConsola = () => {
    const agora = new Date();
    const quando = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(
      agora.getDate(),
    ).padStart(2, '0')} ${String(agora.getHours()).padStart(2, '0')}:${String(
      agora.getMinutes(),
    ).padStart(2, '0')}:${String(agora.getSeconds()).padStart(2, '0')}`;
    const cabecalho = `FB Live Streamer ${APP_VERSION} - consola copiada em ${quando}`;
    const linhas = logs.map((entry) => `${entry.time} [${entry.level.toUpperCase()}] ${entry.message}`);
    return [cabecalho, ...linhas].join('\n');
  };

  // Botao "Copiar consola": copia todas as linhas para a area de transferencia.
  const copiarConsola = async () => {
    if (logs.length === 0) {
      onLog?.('[LOG] A consola esta vazia. Nada para copiar.', 'warning');
      return;
    }
    const texto = textoDaConsola();
    let ok = false;
    let erro = '';
    const api = window.logs;
    if (api?.copy) {
      try {
        const r = await api.copy(texto);
        ok = Boolean(r?.ok);
        erro = r?.error || '';
      } catch (err) {
        erro = err instanceof Error ? err.message : String(err);
      }
    }
    if (!ok && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(texto);
        ok = true;
      } catch (err) {
        erro = erro || (err instanceof Error ? err.message : String(err));
      }
    }
    if (!ok) {
      onLog?.(`[LOG] Nao foi possivel copiar a consola: ${erro || 'falha'}`, 'error');
      return;
    }
    setCopiado(`Copiado: ${logs.length} linhas`);
    if (copiadoTimerRef.current !== null) window.clearTimeout(copiadoTimerRef.current);
    copiadoTimerRef.current = window.setTimeout(() => setCopiado(''), 4000);
    onLog?.(`[LOG] Consola copiada para a area de transferencia: ${logs.length} linhas.`, 'info');
  };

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

      {
        <div className="bg-[#17171d] border border-white/5 rounded-xl p-3">
          <div className="text-xs font-semibold text-white">Atualizacoes do GitHub</div>
          <p className="text-[11px] text-[#8a8a95] mt-1">
            Com o repositorio publico, a app verifica as atualizacoes sem token. Se o repositorio
            for privado, cole um token que so leia os releases. O token fica guardado no
            armazenamento seguro do Windows.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={temToken ? `Guardado (${dicaToken})` : 'github_pat_...'}
              autoComplete="off"
              className="flex-1 min-w-[220px] bg-[#0c0c10] border border-white/10 rounded-md px-2 py-1.5 text-xs text-white font-mono placeholder:text-[#6f6f7d] focus:outline-none focus:border-[#2f6fed]"
            />
            <button
              type="button"
              onClick={() => void guardarToken()}
              className="px-3 py-1.5 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Guardar token
            </button>
            <button
              type="button"
              onClick={() => void removerToken()}
              disabled={!temToken}
              className="px-3 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors disabled:opacity-50"
            >
              Remover
            </button>
            <span className="text-[11px] text-[#8a8a95]">
              {temToken ? `Guardado (${dicaToken})` : 'Sem token guardado'}
            </span>
          </div>
        </div>
      }

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onClearLogs}
          className="px-4 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
        >
          Limpar consola
        </button>
        <button
          type="button"
          onClick={() => void copiarConsola()}
          className="px-4 py-1.5 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
        >
          Copiar consola
        </button>
        <button
          type="button"
          onClick={() => void abrirPastaDoLog()}
          className="px-4 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
        >
          Abrir pasta do log
        </button>
        {copiado ? (
          <span className="text-[11px] text-[#38d17a] font-semibold">{copiado}</span>
        ) : (
          <span className="text-[11px] text-[#8a8a95]">
            Copiar consola copia todas as mensagens (a Stream Key fica oculta).
          </span>
        )}
      </div>

      <div className="text-[11px] text-[#6f6f7d] break-all">
        {pastaLog
          ? `Tudo o que aparece na consola fica tambem no ficheiro de log: ${pastaLog}`
          : 'O ficheiro de log so existe na app instalada.'}
      </div>
    </div>
  );
}
