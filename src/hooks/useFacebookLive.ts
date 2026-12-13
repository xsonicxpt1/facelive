import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogLevel, StreamerConfig } from '../types/streamer';

interface UseFacebookLiveOptions {
  getConfig: () => StreamerConfig;
  applyConfig: (patch: Partial<StreamerConfig>) => void;
  onLog: (message: string, level?: LogLevel) => void;
  onFooter: (text: string) => void;
}

export type FacebookBusy = 'create' | 'end' | 'status' | null;

const ACTIVE_STATUSES = new Set([
  'LIVE',
  'LIVE_NOW',
  'UNPUBLISHED',
  'SCHEDULED_PUBLISH',
  'SCHEDULED_UNPUBLISH',
]);

function facebookStatusLabel(status: string): string {
  switch (status) {
    case 'LIVE':
    case 'LIVE_NOW':
      return 'Em direto';
    case 'LIVE_STOPPED':
      return 'Terminada';
    case 'PROCESSING':
      return 'A processar';
    case 'VOD':
      return 'Gravação';
    case 'UNPUBLISHED':
      return 'Criada';
    case 'SCHEDULED_PUBLISH':
    case 'SCHEDULED_UNPUBLISH':
      return 'Agendada';
    case 'ERROR':
      return 'Erro';
    default:
      return status || 'Sem estado';
  }
}

class GraphApiError extends Error {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = 'GraphApiError';
    this.code = code;
  }
}

const LIVE_API_REVIEW_HELP = [
  'O Facebook recusou criar a live (erro #10).',
  'A app Meta ainda não tem live-video-api aprovada para esta conta.',
  '',
  'Duas saídas:',
  '1. Adiciona a conta que gerou o token como Admin, Developer ou Tester da app Meta em developers.facebook.com/apps. Aceita o convite e gera um token novo.',
  '2. Cria a live manualmente no Live Producer e cola a Stream Key no campo Stream Key do Facebook.',
].join('\n');

function isLiveApiReviewError(err: unknown, message: string): boolean {
  const code = err instanceof GraphApiError ? err.code : 0;
  return code === 10 || /#10|live-video-api/i.test(message);
}

async function postGraph(
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    // A resposta nao era JSON.
  }
  if (!resp.ok || data.ok !== true) {
    throw new GraphApiError(
      String(data.error || `O servidor recusou o pedido (HTTP ${resp.status}).`),
      Number(data.errorCode || 0),
    );
  }
  return data;
}

export function useFacebookLive({
  getConfig,
  applyConfig,
  onLog,
  onFooter,
}: UseFacebookLiveOptions) {
  const [status, setStatus] = useState('');
  const [permalinkUrl, setPermalinkUrl] = useState('');
  const [busy, setBusy] = useState<FacebookBusy>(null);
  const [error, setError] = useState('');
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  const actionBusyRef = useRef(false);
  const statusBusyRef = useRef(false);
  const lastStatusRef = useRef('');
  const lastStatusErrorRef = useRef('');

  const createLive = useCallback(async (): Promise<boolean> => {
    const cfg = getConfig();
    const token = cfg.access_token.trim();
    if (!token) {
      const msg = 'Access Token vazio. Preencha em Alertas & API.';
      setError(msg);
      onLog(`[FACEBOOK] ${msg}`, 'error');
      onFooter(`⚠ ${msg}`);
      return false;
    }
    if (actionBusyRef.current) return false;

    actionBusyRef.current = true;
    setBusy('create');
    setError('');
    try {
      const data = await postGraph('/api/graph/live/create', {
        accessToken: token,
        pageId: cfg.page_id.trim(),
        graphVersion: cfg.graph_version || 'v27.0',
        title: cfg.live_title.trim() || 'FB Live Streamer',
      });

      const liveVideoId = String(data.liveVideoId || '');
      const streamKey = String(data.streamKey || '');
      if (!liveVideoId || !streamKey) {
        throw new Error('A API nao devolveu a Stream Key ou o Live Video ID.');
      }

      applyConfig({ live_video_id: liveVideoId, stream_key: streamKey });
      const nextStatus = String(data.status || 'LIVE_NOW');
      setStatus(nextStatus);
      lastStatusRef.current = nextStatus;
      setPermalinkUrl(String(data.permalinkUrl || ''));
      setLastCheckedAt(Date.now());
      setError('');
      onLog(`[FACEBOOK] Live criada (ID ${liveVideoId}). Stream Key preenchida.`, 'info');
      onFooter('Live criada no Facebook. Stream Key e Live Video ID preenchidos.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reviewError = isLiveApiReviewError(err, msg);
      const uiMessage = reviewError ? LIVE_API_REVIEW_HELP : msg;
      setError(uiMessage);
      onLog(`[FACEBOOK] Nao foi possivel criar a live: ${uiMessage}`, 'error');
      onFooter(
        reviewError
          ? '⚠ Erro #10: veja as duas saídas no cartão Live no Facebook.'
          : `⚠ ${msg}`,
      );
      return false;
    } finally {
      actionBusyRef.current = false;
      setBusy(null);
    }
  }, [applyConfig, getConfig, onFooter, onLog]);

  const refreshStatus = useCallback(
    async (manual = false): Promise<string | null> => {
      const cfg = getConfig();
      const token = cfg.access_token.trim();
      const liveVideoId = cfg.live_video_id.trim();
      if (!token || !liveVideoId) return null;
      if (statusBusyRef.current) return null;

      statusBusyRef.current = true;
      if (manual) setBusy('status');
      try {
        const data = await postGraph('/api/graph/live/status', {
          accessToken: token,
          liveVideoId,
          graphVersion: cfg.graph_version || 'v27.0',
        });
        const nextStatus = String(data.status || '');
        setStatus(nextStatus);
        if (nextStatus && nextStatus !== lastStatusRef.current) {
          lastStatusRef.current = nextStatus;
          onLog(`[FACEBOOK] Estado no Facebook: ${facebookStatusLabel(nextStatus)}.`, 'info');
        }
        if (data.permalinkUrl) {
          setPermalinkUrl(String(data.permalinkUrl));
        }
        setLastCheckedAt(Date.now());
        setError('');
        lastStatusErrorRef.current = '';
        return nextStatus;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        if (msg !== lastStatusErrorRef.current) {
          lastStatusErrorRef.current = msg;
          onLog(`[FACEBOOK] Estado indisponivel: ${msg}`, 'warning');
        }
        return null;
      } finally {
        statusBusyRef.current = false;
        if (manual) setBusy(null);
      }
    },
    [getConfig, onLog],
  );

  const endLive = useCallback(
    async (silent = false): Promise<boolean> => {
      const cfg = getConfig();
      const token = cfg.access_token.trim();
      const liveVideoId = cfg.live_video_id.trim();
      if (!token || !liveVideoId) {
        if (!silent) {
          onLog('[FACEBOOK] Sem token ou Live Video ID para encerrar.', 'warning');
          onFooter('⚠ Sem token ou Live Video ID para encerrar.');
        }
        return false;
      }
      if (actionBusyRef.current) return false;

      actionBusyRef.current = true;
      setBusy('end');
      setError('');
      try {
        const data = await postGraph('/api/graph/live/end', {
          accessToken: token,
          liveVideoId,
          graphVersion: cfg.graph_version || 'v27.0',
        });
        const nextStatus = String(data.status || 'LIVE_STOPPED');
        setStatus(nextStatus);
        lastStatusRef.current = nextStatus;
        setLastCheckedAt(Date.now());
        onLog('[FACEBOOK] Live encerrada no Facebook.', 'info');
        if (!silent) onFooter('Live encerrada no Facebook.');
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        onLog(`[FACEBOOK] Nao foi possivel encerrar a live: ${msg}`, 'error');
        if (!silent) onFooter(`⚠ ${msg}`);
        return false;
      } finally {
        actionBusyRef.current = false;
        setBusy(null);
      }
    },
    [getConfig, onFooter, onLog],
  );

  // Cria a live quando o utilizador inicia a transmissao. Reutiliza uma live
  // que ainda esteja ativa para nao criar lives duplicadas.
  const ensureLive = useCallback(async (): Promise<boolean> => {
    const cfg = getConfig();
    const token = cfg.access_token.trim();
    if (!token) {
      if (cfg.stream_key.trim()) {
        onLog('[FACEBOOK] Sem token: uso a Stream Key manual.', 'warning');
        return true;
      }
      const msg = 'Access Token vazio. Preencha em Alertas & API.';
      onLog(`[FACEBOOK] ${msg}`, 'error');
      onFooter(`⚠ ${msg}`);
      return false;
    }

    if (cfg.live_video_id.trim() && cfg.stream_key.trim()) {
      const current = await refreshStatus();
      if (current === null) {
        onLog(
          '[FACEBOOK] Nao consegui confirmar o estado da live. Vou usar a chave atual.',
          'warning',
        );
        return true;
      }
      if (ACTIVE_STATUSES.has(current)) {
        onLog('[FACEBOOK] Live ativa reutilizada. A Stream Key atual continua valida.', 'info');
        return true;
      }
      onLog(`[FACEBOOK] A live anterior esta ${facebookStatusLabel(current)}. Vou criar outra.`, 'info');
    }

    return createLive();
  }, [createLive, getConfig, onFooter, onLog, refreshStatus]);

  useEffect(() => {
    void refreshStatus();
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  return {
    status,
    statusLabel: facebookStatusLabel(status),
    permalinkUrl,
    busy,
    error,
    lastCheckedAt,
    createLive,
    ensureLive,
    endLive,
    refreshStatus,
  };
}
