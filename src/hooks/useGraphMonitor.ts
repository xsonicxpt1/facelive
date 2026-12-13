import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiMonitorStatus, LogLevel, StreamerConfig } from '../types/streamer';
import { extractStars } from '../utils/streamHelpers';

interface PollResponse {
  ok: boolean;
  tokenError?: boolean;
  lastError?: string;
  detectedPageId?: string;
  pageName?: string;
  brokenEndpoints?: string[];
  logs?: Array<{ message: string; level: LogLevel }>;
  followersCount?: number | null;
  sharesCount?: number | null;
  reactions?: Array<{ id: string; name: string; type: string }>;
  comments?: Array<{ id: string; author: string; message: string }>;
  stars?: Array<{ id: string; author: string; value: number }>;
  supporters?: Array<{ id: string; name: string }>;
}

interface UseGraphMonitorOptions {
  getConfig: () => StreamerConfig;
  onAlert: (kind: 'followers' | 'supporters' | 'stars' | 'shares' | 'reactions', message: string) => void;
  onLog: (message: string, level?: LogLevel) => void;
}

export function useGraphMonitor({ getConfig, onAlert, onLog }: UseGraphMonitorOptions) {
  const [status, setStatus] = useState<ApiMonitorStatus>({
    running: false,
    lastOkAt: null,
    tokenError: false,
    lastError: '',
  });

  const runningRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const primeRef = useRef(true);
  const seenCommentsRef = useRef<Set<string>>(new Set());
  const seenReactionsRef = useRef<Set<string>>(new Set());
  const seenStarsRef = useRef<Set<string>>(new Set());
  const seenSupportersRef = useRef<Set<string>>(new Set());
  const brokenEndpointsRef = useRef<string[]>([]);
  const lastFollowersRef = useRef<number | null>(null);
  const lastSharesRef = useRef<number | null>(null);
  const detectedPageIdRef = useRef<string>('');
  const tokenWarnedRef = useRef(false);

  const runPoll = useCallback(async () => {
    if (!runningRef.current) return;
    const cfg = getConfig();
    const token = cfg.access_token.trim();
    const videoId = cfg.live_video_id.trim();
    if (!token || !videoId) return;

    const isPrime = primeRef.current;

    try {
      const resp = await fetch('/api/graph/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessToken: token,
          liveVideoId: videoId,
          pageId: cfg.page_id.trim() || detectedPageIdRef.current,
          graphVersion: cfg.graph_version || 'v21.0',
          brokenEndpoints: brokenEndpointsRef.current,
          alerts: {
            followers: cfg.alert_followers,
            supporters: cfg.alert_supporters,
            stars: cfg.alert_stars,
            engagement: cfg.alert_engagement,
          },
        }),
      });

      const data = (await resp.json()) as PollResponse;

      if (Array.isArray(data.logs)) {
        for (const item of data.logs) {
          onLog(item.message, item.level);
        }
      }
      if (Array.isArray(data.brokenEndpoints)) {
        brokenEndpointsRef.current = data.brokenEndpoints;
      }

      if (data.detectedPageId && !detectedPageIdRef.current) {
        detectedPageIdRef.current = data.detectedPageId;
        onLog(`[API] Página detetada: ${data.pageName || data.detectedPageId}`, 'info');
      }

      if (data.tokenError) {
        if (!tokenWarnedRef.current) {
          tokenWarnedRef.current = true;
          onLog('[API] Token inválido ou expirado. Gere um novo token.', 'error');
        }
        setStatus((prev) => ({
          ...prev,
          tokenError: true,
          lastError: data.lastError || 'Token inválido ou expirado.',
        }));
        return;
      }

      tokenWarnedRef.current = false;

      if (data.ok) {
        setStatus((prev) => ({
          ...prev,
          lastOkAt: Date.now(),
          tokenError: false,
          lastError: '',
        }));
      } else if (data.lastError) {
        setStatus((prev) => ({
          ...prev,
          lastError: data.lastError || prev.lastError,
        }));
      }

      // Followers
      if (cfg.alert_followers && typeof data.followersCount === 'number') {
        const prev = lastFollowersRef.current;
        lastFollowersRef.current = data.followersCount;
        if (!isPrime && prev !== null && data.followersCount > prev) {
          const diff = data.followersCount - prev;
          onAlert('followers', diff === 1 ? 'Novo seguidor!' : `${diff} novos seguidores!`);
        }
      }

      // Shares
      if (cfg.alert_engagement && typeof data.sharesCount === 'number') {
        const prev = lastSharesRef.current;
        lastSharesRef.current = data.sharesCount;
        if (!isPrime && prev !== null && data.sharesCount > prev) {
          onAlert('shares', `Partilhas: ${data.sharesCount} (novas: ${data.sharesCount - prev})`);
        }
      }

      // Reactions
      if (cfg.alert_engagement && Array.isArray(data.reactions)) {
        for (const item of data.reactions) {
          if (!item.id || seenReactionsRef.current.has(item.id)) continue;
          seenReactionsRef.current.add(item.id);
          if (!isPrime) {
            onAlert('reactions', `${item.name || 'Alguém'} reagiu (${item.type || 'LIKE'})`);
          }
        }
      }

      // Comments + Stars in comments fallback
      if (Array.isArray(data.comments)) {
        for (const item of data.comments) {
          if (!item.id || seenCommentsRef.current.has(item.id)) continue;
          seenCommentsRef.current.add(item.id);
          if (isPrime || !item.message) continue;
          if (cfg.alert_stars) {
            const stars = extractStars(item.message);
            if (stars > 0) {
              onAlert('stars', `${item.author || 'Alguém'} enviou ${stars} Estrelas!`);
              continue;
            }
          }
          onLog(`[API] Comentário de ${item.author || 'Alguém'}: ${item.message}`, 'info');
        }
      }

      // Dedicated Stars endpoint
      if (cfg.alert_stars && Array.isArray(data.stars)) {
        for (const item of data.stars) {
          if (!item.id || seenStarsRef.current.has(item.id)) continue;
          seenStarsRef.current.add(item.id);
          if (!isPrime) {
            onAlert('stars', `${item.author || 'Alguém'} enviou ${item.value || 1} Estrelas!`);
          }
        }
      }

      // Supporters endpoint
      if (cfg.alert_supporters && Array.isArray(data.supporters)) {
        for (const item of data.supporters) {
          if (!item.id || seenSupportersRef.current.has(item.id)) continue;
          seenSupportersRef.current.add(item.id);
          if (!isPrime) {
            onAlert('supporters', `${item.name || 'Alguém'} tornou-se apoiante!`);
          }
        }
      }

      primeRef.current = false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[API] Erro ao consultar eventos: ${msg}`, 'warning');
    }
  }, [getConfig, onAlert, onLog]);

  const stop = useCallback(() => {
    const wasRunning = runningRef.current || timerRef.current !== null;
    runningRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setStatus((prev) => (prev.running ? { ...prev, running: false } : prev));
    if (wasRunning) {
      onLog('[API] Monitorização de eventos parada.', 'info');
    }
  }, [onLog]);

  const start = useCallback(() => {
    const cfg = getConfig();
    if (!cfg.access_token.trim()) {
      onLog('[API] Access Token vazio: alertas da API desativados.', 'warning');
      return false;
    }
    if (!cfg.live_video_id.trim()) {
      onLog('[API] Live Video ID vazio: alertas da API desativados.', 'warning');
      return false;
    }
    if (runningRef.current) return true;

    runningRef.current = true;
    primeRef.current = true;
    brokenEndpointsRef.current = [];
    detectedPageIdRef.current = cfg.page_id.trim();
    tokenWarnedRef.current = false;

    setStatus({
      running: true,
      lastOkAt: null,
      tokenError: false,
      lastError: '',
    });

    const intervalMs = Math.max(2000, (cfg.poll_interval || 3) * 1000);
    onLog(`[API] Monitorização de eventos iniciada (${Math.round(intervalMs / 1000)}s).`, 'info');
    void runPoll();
    timerRef.current = window.setInterval(() => {
      void runPoll();
    }, intervalMs);
    return true;
  }, [getConfig, onLog, runPoll]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  return { status, start, stop };
}
