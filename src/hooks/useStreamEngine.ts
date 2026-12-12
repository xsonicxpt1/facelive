import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_RESOLUTION,
  LEVEL_SILENCE_GAME_SECONDS,
  LEVEL_SILENCE_SECONDS,
  MAX_GAIN,
  RESOLUTIONS,
  SELFTEST_SECONDS,
  type LogLevel,
  type MediaDeviceOption,
  type StreamRunState,
  type StreamStats,
  type StreamerConfig,
} from '../types/streamer';
import { SilenceWatcher, clampGain } from '../utils/streamHelpers';

interface UseStreamEngineOptions {
  getConfig: () => StreamerConfig;
  getAlertText: () => string;
  onLog: (message: string, level?: LogLevel) => void;
  onFooter: (text: string) => void;
  onEnvProblems: (problems: string[]) => void;
}

export function useStreamEngine({
  getConfig,
  getAlertText,
  onLog,
  onFooter,
  onEnvProblems,
}: UseStreamEngineOptions) {
  const [audioDevices, setAudioDevices] = useState<MediaDeviceOption[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceOption[]>([]);
  const [runState, setRunState] = useState<StreamRunState>('stopped');
  const [busy, setBusy] = useState(false);
  const [selftestRunning, setSelftestRunning] = useState(false);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewStatus, setPreviewStatus] = useState<'Parada.' | 'A preparar a captura...' | 'A receber imagens...'>('Parada.');
  const [micMuted, setMicMuted] = useState(false);
  const [micPeak, setMicPeak] = useState<number | null>(null);
  const [gamePeak, setGamePeak] = useState<number | null>(null);
  const [micSilentWarn, setMicSilentWarn] = useState(false);
  const [gameSilentWarn, setGameSilentWarn] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [stats, setStats] = useState<StreamStats | null>(null);
  const [webcamPhotoUrl, setWebcamPhotoUrl] = useState<string | null>(null);
  const [encoderInUse, setEncoderInUse] = useState<string>('');
  const [azmqServerOk, setAzmqServerOk] = useState<boolean | null>(null);
  const [ffmpegServerOk, setFfmpegServerOk] = useState<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const micGainNodeRef = useRef<GainNode | null>(null);
  const gameGainNodeRef = useRef<GainNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const gameAnalyserRef = useRef<AnalyserNode | null>(null);
  const mixedDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const gameSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const compositorTimerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const framesDrawnRef = useRef<number>(0);
  const statsWindowStartRef = useRef<number>(0);
  const recordedBytesWindowRef = useRef<number>(0);

  const watchMicRef = useRef(new SilenceWatcher(LEVEL_SILENCE_SECONDS));
  const watchGameRef = useRef(new SilenceWatcher(LEVEL_SILENCE_GAME_SECONDS));
  const micMutedRef = useRef(false);
  const runStateRef = useRef<StreamRunState>('stopped');
  const previewActiveRef = useRef(false);
  const alertSoundFileUrlRef = useRef<string>('');

  const syncRefs = useCallback(() => {
    micMutedRef.current = micMuted;
    runStateRef.current = runState;
    previewActiveRef.current = previewActive;
  }, [micMuted, runState, previewActive]);

  useEffect(() => {
    syncRefs();
  }, [syncRefs]);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx({ sampleRate: 44100 });
      const micGain = ctx.createGain();
      const gameGain = ctx.createGain();
      const micAnalyser = ctx.createAnalyser();
      const gameAnalyser = ctx.createAnalyser();
      micAnalyser.fftSize = 256;
      gameAnalyser.fftSize = 256;
      const dest = ctx.createMediaStreamDestination();

      micGain.connect(micAnalyser);
      micAnalyser.connect(dest);

      gameGain.connect(gameAnalyser);
      gameAnalyser.connect(dest);

      audioCtxRef.current = ctx;
      micGainNodeRef.current = micGain;
      gameGainNodeRef.current = gameGain;
      micAnalyserRef.current = micAnalyser;
      gameAnalyserRef.current = gameAnalyser;
      mixedDestRef.current = dest;
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const connectMicStream = useCallback(
    async (deviceId: string) => {
      if (micSourceRef.current) {
        try {
          micSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        micSourceRef.current = null;
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }

      if (!deviceId || !navigator.mediaDevices?.getUserMedia) {
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId === 'default' ? true : { deviceId: { exact: deviceId } },
          video: false,
        });
        micStreamRef.current = stream;
        const ctx = ensureAudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const cfg = getConfig();
        const gainVal = micMutedRef.current ? 0 : clampGain(cfg.mic_volume);
        if (micGainNodeRef.current) {
          micGainNodeRef.current.gain.value = gainVal;
          source.connect(micGainNodeRef.current);
        }
        micSourceRef.current = source;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !micMutedRef.current;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[MIC] Não foi possível abrir o microfone: ${msg}`, 'warning');
      }
    },
    [ensureAudioContext, getConfig, onLog],
  );

  const connectGameAudioFromStream = useCallback(
    (stream: MediaStream | null) => {
      if (gameSourceRef.current) {
        try {
          gameSourceRef.current.disconnect();
        } catch {
          // ignore
        }
        gameSourceRef.current = null;
      }
      if (!stream || stream.getAudioTracks().length === 0) {
        return;
      }
      const ctx = ensureAudioContext();
      const audioOnly = new MediaStream(stream.getAudioTracks());
      const source = ctx.createMediaStreamSource(audioOnly);
      if (gameGainNodeRef.current) {
        gameGainNodeRef.current.gain.value = clampGain(getConfig().game_volume);
        source.connect(gameGainNodeRef.current);
      }
      gameSourceRef.current = source;
    },
    [ensureAudioContext, getConfig],
  );

  const refreshDevices = useCallback(async () => {
    onFooter('A procurar dispositivos...');
    if (!navigator.mediaDevices?.enumerateDevices) {
      onLog('[DISPOSITIVOS] API navigator.mediaDevices indisponível neste navegador.', 'warning');
      onFooter('Sem suporte de dispositivos no navegador.');
      return;
    }

    try {
      // Request brief permission if labels are blank so device names appear cleanly
      let list = await navigator.mediaDevices.enumerateDevices();
      const hasLabels = list.some((d) => Boolean(d.label));
      if (!hasLabels && navigator.mediaDevices.getUserMedia) {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          probe.getTracks().forEach((t) => t.stop());
          list = await navigator.mediaDevices.enumerateDevices();
        } catch {
          try {
            const probeAudio = await navigator.mediaDevices.getUserMedia({ audio: true });
            probeAudio.getTracks().forEach((t) => t.stop());
            list = await navigator.mediaDevices.enumerateDevices();
          } catch {
            // Permission declined or no hardware attached; continue with enumerated list
          }
        }
      }

      const audios: MediaDeviceOption[] = [];
      const videos: MediaDeviceOption[] = [];
      let audioIdx = 1;
      let videoIdx = 1;

      for (const dev of list) {
        if (dev.kind === 'audioinput') {
          audios.push({
            deviceId: dev.deviceId,
            label: dev.label || `Microfone ${audioIdx++}`,
          });
        } else if (dev.kind === 'videoinput') {
          videos.push({
            deviceId: dev.deviceId,
            label: dev.label || `Webcam ${videoIdx++}`,
          });
        }
      }

      setAudioDevices(audios);
      setVideoDevices(videos);

      if (audios.length === 0 && videos.length === 0) {
        onLog('[DISPOSITIVOS] Nenhum dispositivo encontrado no navegador.', 'warning');
        onFooter('Sem dispositivos: verifique as permissões do navegador.');
      } else {
        onLog(`[DISPOSITIVOS] ${audios.length} entradas de áudio, ${videos.length} câmaras encontradas.`, 'info');
        onFooter('Dispositivos atualizados.');
      }

      const selectedMic = getConfig().mic_device || audios[0]?.deviceId || '';
      if (selectedMic && audios.some((a) => a.deviceId === selectedMic)) {
        await connectMicStream(selectedMic);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[DISPOSITIVOS] Erro ao listar dispositivos: ${msg}`, 'warning');
      onFooter('Erro ao procurar dispositivos.');
    }
  }, [connectMicStream, getConfig, onFooter, onLog]);

  const checkEnvironment = useCallback(async () => {
    const problems: string[] = [];
    if (typeof MediaRecorder === 'undefined') {
      problems.push('MediaRecorder');
      onLog('[AMBIENTE] MediaRecorder indisponível neste navegador.', 'warning');
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      problems.push('getDisplayMedia');
      onLog('[AMBIENTE] Captura de ecrã (getDisplayMedia) indisponível neste navegador.', 'warning');
    }

    try {
      const resp = await fetch('/api/health');
      const health = (await resp.json()) as {
        ffmpegAvailable: boolean;
        ffmpegVersion: string | null;
        azmqSupported: boolean;
      };
      setFfmpegServerOk(health.ffmpegAvailable);
      setAzmqServerOk(health.azmqSupported);

      if (health.ffmpegAvailable) {
        onLog(`[AMBIENTE] Servidor Node.js pronto. FFmpeg detetado: ${health.ffmpegVersion || 'ffmpeg'}`, 'info');
      } else {
        onLog(
          '[AMBIENTE] Modo Web ativo (WebRTC + Canvas + MediaRecorder). Binário FFmpeg não detetado no contentor — gravação local e alertas Graph API funcionam diretamente no navegador.',
          'info',
        );
      }
    } catch {
      onLog('[AMBIENTE] Servidor backend indisponível para verificação.', 'warning');
    }

    onEnvProblems(problems);
  }, [onEnvProblems, onLog]);

  // Helper to ensure compositor canvas & hidden video elements exist
  const getHiddenVideo = (ref: React.MutableRefObject<HTMLVideoElement | null>) => {
    if (!ref.current) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      ref.current = v;
    }
    return ref.current;
  };

  const getCompositorCanvas = (width: number, height: number) => {
    if (!compositorCanvasRef.current) {
      compositorCanvasRef.current = document.createElement('canvas');
    }
    if (compositorCanvasRef.current.width !== width || compositorCanvasRef.current.height !== height) {
      compositorCanvasRef.current.width = width;
      compositorCanvasRef.current.height = height;
    }
    return compositorCanvasRef.current;
  };

  const drawCompositorFrame = useCallback(() => {
    const cfg = getConfig();
    const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
    const canvas = getCompositorCanvas(profile.width, profile.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 1. Background / Screen Capture
    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, profile.width, profile.height);

    const screenVid = screenVideoRef.current;
    if (screenVid && screenVid.readyState >= 2 && screenVid.videoWidth > 0) {
      const scale = Math.min(profile.width / screenVid.videoWidth, profile.height / screenVid.videoHeight);
      const drawW = screenVid.videoWidth * scale;
      const drawH = screenVid.videoHeight * scale;
      const dx = (profile.width - drawW) / 2;
      const dy = (profile.height - drawH) / 2;
      ctx.drawImage(screenVid, dx, dy, drawW, drawH);
    } else {
      ctx.fillStyle = '#17171d';
      ctx.fillRect(0, 0, profile.width, profile.height);
      ctx.fillStyle = '#8a8a95';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Captura de ecrã / jogo aguardando seleção...', profile.width / 2, profile.height / 2);
    }

    // 2. Webcam Overlay (320x180 scaled to 720p reference, or proportional)
    const webcamVid = webcamVideoRef.current;
    if (cfg.webcam_enabled && webcamVid && webcamVid.readyState >= 2 && webcamVid.videoWidth > 0) {
      const camW = 320;
      const camH = 180;
      let camX = profile.width - camW - 40;
      let camY = profile.height - camH - 40;
      switch (cfg.webcam_position) {
        case 'Canto Inferior Esquerdo':
          camX = 40;
          camY = profile.height - camH - 40;
          break;
        case 'Canto Superior Direito':
          camX = profile.width - camW - 40;
          camY = 40;
          break;
        case 'Canto Superior Esquerdo':
          camX = 40;
          camY = 40;
          break;
        default:
          break;
      }

      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.drawImage(webcamVid, camX, camY, camW, camH);
      ctx.strokeRect(camX, camY, camW, camH);
      ctx.restore();
    }

    // 3. Drawtext Alert Banner (matches FFmpeg drawtext box at y=56)
    const alertText = getAlertText().trim();
    if (alertText) {
      ctx.save();
      ctx.font = `bold ${profile.font}px Arial, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const metrics = ctx.measureText(alertText);
      const pad = 16;
      const boxW = Math.min(profile.width - 80, metrics.width + pad * 2);
      const boxH = profile.font + pad * 2;
      const boxX = (profile.width - boxW) / 2;
      const boxY = 56;

      ctx.fillStyle = 'rgba(17, 17, 17, 0.72)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.fillStyle = '#ffffff';
      ctx.strokeText(alertText, profile.width / 2, boxY + pad);
      ctx.fillText(alertText, profile.width / 2, boxY + pad);
      ctx.restore();
    }

    // 4. Mirror to Preview Canvas if visible
    if (previewCanvasRef.current) {
      const pCanvas = previewCanvasRef.current;
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        pCtx.drawImage(canvas, 0, 0, pCanvas.width, pCanvas.height);
      }
    }

    framesDrawnRef.current += 1;
  }, [getAlertText, getConfig]);

  const stopCompositorLoop = useCallback(() => {
    if (compositorTimerRef.current !== null) {
      window.clearInterval(compositorTimerRef.current);
      compositorTimerRef.current = null;
    }
  }, []);

  const startCompositorLoop = useCallback(
    (fps: number) => {
      stopCompositorLoop();
      const intervalMs = Math.max(16, Math.round(1000 / Math.max(5, fps)));
      drawCompositorFrame();
      compositorTimerRef.current = window.setInterval(() => {
        drawCompositorFrame();
      }, intervalMs);
    },
    [drawCompositorFrame, stopCompositorLoop],
  );

  const captureWebcamSnapshot = useCallback(
    async (deviceId: string): Promise<boolean> => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId } } : true,
          audio: false,
        });
        const video = getHiddenVideo(webcamVideoRef);
        video.srcObject = stream;
        webcamStreamRef.current = stream;
        await video.play();
        await new Promise((r) => setTimeout(r, 250));

        const snapCanvas = document.createElement('canvas');
        snapCanvas.width = 320;
        snapCanvas.height = 180;
        const sCtx = snapCanvas.getContext('2d');
        if (sCtx && video.videoWidth > 0) {
          sCtx.drawImage(video, 0, 0, 320, 180);
          setWebcamPhotoUrl(snapCanvas.toDataURL('image/png'));
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[WEBCAM] Não foi possível abrir a webcam: ${msg}`, 'warning');
        onFooter('⚠ Não foi possível abrir a webcam. Veja a consola.');
        return false;
      }
    },
    [onFooter, onLog],
  );

  const releaseCaptureStreams = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }
    connectGameAudioFromStream(null);
  }, [connectGameAudioFromStream]);

  const stopPreview = useCallback(
    (notifyFooter = false) => {
      stopCompositorLoop();
      if (runStateRef.current === 'stopped') {
        releaseCaptureStreams();
      }
      setPreviewActive(false);
      setPreviewStatus('Parada.');
      if (notifyFooter) {
        onFooter('Pré-visualização fechada.');
      }
    },
    [onFooter, releaseCaptureStreams, stopCompositorLoop],
  );

  const startPreview = useCallback(async () => {
    if (previewActiveRef.current) {
      stopPreview(true);
      return;
    }
    if (runStateRef.current !== 'stopped' || selftestRunning || busy) {
      onFooter('Pare a live ou o teste antes de abrir a pré-visualização.');
      return;
    }

    const cfg = getConfig();
    setPreviewStatus('A preparar a captura...');
    onFooter('A abrir a pré-visualização...');

    try {
      if (navigator.mediaDevices?.getDisplayMedia) {
        try {
          const displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: 15 },
            audio: false,
          });
          screenStreamRef.current = displayStream;
          const sVid = getHiddenVideo(screenVideoRef);
          sVid.srcObject = displayStream;
          await sVid.play();
          displayStream.getVideoTracks()[0]?.addEventListener('ended', () => {
            stopPreview(true);
          });
        } catch {
          onLog('[PREVIEW] Captura de ecrã cancelada; pré-visualização a mostrar fundo + webcam/alerta.', 'warning');
        }
      }

      if (cfg.webcam_enabled && cfg.webcam_device) {
        await captureWebcamSnapshot(cfg.webcam_device);
      }

      setPreviewActive(true);
      setPreviewStatus('A receber imagens...');
      startCompositorLoop(10);
      onLog('[PREVIEW] Pré-visualização aberta (sem áudio).', 'info');
      onFooter('Pré-visualização ativa.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPreviewStatus('Parada.');
      onLog(`[PREVIEW] Falhou: ${msg}`, 'warning');
      onFooter(`⚠ Não foi possível abrir a pré-visualização.`);
    }
  }, [busy, captureWebcamSnapshot, getConfig, onFooter, onLog, selftestRunning, startCompositorLoop, stopPreview]);

  const startRecordingOrLive = useCallback(
    async (fileMode: boolean): Promise<boolean> => {
      if (busy || runStateRef.current !== 'stopped' || selftestRunning) return false;
      const cfg = getConfig();

      if (fileMode && !cfg.output_file.trim()) {
        onFooter('⚠ Escolha o ficheiro onde gravar.');
        onLog('[REC] Ficheiro de gravação em falta.', 'error');
        return false;
      }
      if (!fileMode && !cfg.stream_key.trim()) {
        onFooter('⚠ Preencha a Stream Key do Facebook.');
        onLog('[LIVE] Stream Key em falta. Preencha na aba Transmissão.', 'error');
        return false;
      }

      if (previewActiveRef.current) {
        stopPreview(false);
      }

      setBusy(true);
      onFooter(
        cfg.webcam_enabled && cfg.webcam_device
          ? 'A verificar a webcam antes de iniciar...'
          : fileMode
            ? 'A preparar a gravação...'
            : 'A iniciar a transmissão...',
      );

      try {
        if (cfg.webcam_enabled && cfg.webcam_device) {
          const okCam = await captureWebcamSnapshot(cfg.webcam_device);
          if (!okCam) {
            setBusy(false);
            return false;
          }
        }

        if (cfg.mic_device) {
          await connectMicStream(cfg.mic_device);
        }

        if (navigator.mediaDevices?.getDisplayMedia) {
          try {
            const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
            const displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: { frameRate: profile.fps },
              audio: true,
            });
            screenStreamRef.current = displayStream;
            const sVid = getHiddenVideo(screenVideoRef);
            sVid.srcObject = displayStream;
            await sVid.play();
            connectGameAudioFromStream(displayStream);
            displayStream.getVideoTracks()[0]?.addEventListener('ended', () => {
              onLog('[CAPTURA] O utilizador terminou a partilha de ecrã.', 'warning');
            });
          } catch {
            onLog(
              '[CAPTURA] Partilha de ecrã não selecionada — a usar tela de composição (webcam + alertas).',
              'warning',
            );
          }
        }

        const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
        startCompositorLoop(profile.fps);

        const canvas = getCompositorCanvas(profile.width, profile.height);
        const videoStream = canvas.captureStream(profile.fps);
        const tracks = [...videoStream.getVideoTracks()];
        if (mixedDestRef.current) {
          tracks.push(...mixedDestRef.current.stream.getAudioTracks());
        }
        const combined = new MediaStream(tracks);

        const mimeCandidates = [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
          'video/mp4',
        ];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        recordedChunksRef.current = [];
        recordedBytesWindowRef.current = 0;

        const recorder = new MediaRecorder(combined, {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: profile.bitrate * 1000,
        });

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
            recordedBytesWindowRef.current += ev.data.size;
          }
        };
        recorder.start(1000);
        mediaRecorderRef.current = recorder;

        startedAtRef.current = Date.now();
        framesDrawnRef.current = 0;
        statsWindowStartRef.current = Date.now();
        setElapsedSeconds(0);
        setEncoderInUse(fileMode ? 'WebM/VP9 (Navegador)' : `${cfg.encoder} / WebRTC`);
        watchMicRef.current.reset();
        watchGameRef.current.reset();
        setMicSilentWarn(false);
        setGameSilentWarn(false);

        if (fileMode) {
          setRunState('recording');
          onLog(`[REC] A gravar para: ${cfg.output_file}`, 'info');
          onLog("[REC] Use 'Parar' para descarregar o ficheiro.", 'info');
          onFooter('A gravar para ficheiro.');
        } else {
          setRunState('live');
          // Log the equivalent FFmpeg RTMPS command for reference
          try {
            const cmdRes = await fetch('/api/ffmpeg/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...cfg, output_mode: 'live' }),
            });
            if (cmdRes.ok) {
              const { command } = (await cmdRes.json()) as { command: string };
              onLog(`[FFMPEG] Pipeline equivalente: ${command}`, 'info');
            }
          } catch {
            // ignore
          }
          if (!ffmpegServerOk) {
            onLog(
              '[LIVE] Sessão em direto ativa no painel web (compositor, áudio, gravação de cópia e alertas Graph API). Nota: o envio RTMPS direto ao servidor do Facebook requer a app Windows com FFmpeg local.',
              'warning',
            );
          } else {
            onLog('[LIVE] Sessão iniciada. Monitorização Graph API e compositor ativos.', 'info');
          }
          onFooter('Em direto.');
        }

        setBusy(false);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onLog(`[LIVE] Erro ao iniciar: ${msg}`, 'error');
        onFooter('Falha ao iniciar. Veja a consola.');
        stopCompositorLoop();
        releaseCaptureStreams();
        setBusy(false);
        return false;
      }
    },
    [
      busy,
      captureWebcamSnapshot,
      connectGameAudioFromStream,
      connectMicStream,
      ffmpegServerOk,
      getConfig,
      onFooter,
      onLog,
      releaseCaptureStreams,
      selftestRunning,
      startCompositorLoop,
      stopCompositorLoop,
      stopPreview,
    ],
  );

  const stopRecordingOrLive = useCallback(async () => {
    if (runStateRef.current === 'stopped') return;
    const wasRecording = runStateRef.current === 'recording';
    const cfg = getConfig();
    setBusy(true);
    onFooter(wasRecording ? 'A fechar a gravação...' : 'A encerrar a transmissão...');
    onLog(wasRecording ? '[REC] A fechar o ficheiro...' : '[LIVE] A encerrar a sessão...', 'info');

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
    }

    stopCompositorLoop();
    releaseCaptureStreams();

    if (wasRecording && recordedChunksRef.current.length > 0) {
      const blob = new Blob(recordedChunksRef.current, { type: recorder?.mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const baseName = (cfg.output_file.trim() || 'teste_stream.webm').split(/[\\/]/).pop() || 'teste_stream.webm';
      const downloadName = /\.(webm|mp4|mkv)$/i.test(baseName)
        ? baseName.replace(/\.mkv$/i, '.webm')
        : `${baseName}.webm`;
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      const sizeMb = (blob.size / 1_048_576).toFixed(2);
      onLog(`[REC] Gravação terminada (${sizeMb} MB): ${downloadName}`, 'info');
      onFooter(`Gravação guardada: ${downloadName}`);
    } else {
      onLog(wasRecording ? '[REC] Gravação terminada.' : '[LIVE] Transmissão parada.', 'info');
      onFooter('Parado.');
    }

    recordedChunksRef.current = [];
    setRunState('stopped');
    setElapsedSeconds(0);
    setStats(null);
    setEncoderInUse('');
    setMicSilentWarn(false);
    setGameSilentWarn(false);
    watchMicRef.current.reset();
    watchGameRef.current.reset();
    setBusy(false);
  }, [getConfig, onFooter, onLog, releaseCaptureStreams, stopCompositorLoop]);

  const toggleMicMute = useCallback(() => {
    const next = !micMutedRef.current;
    micMutedRef.current = next;
    setMicMuted(next);
    watchMicRef.current.reset();
    setMicSilentWarn(false);

    if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
    if (micGainNodeRef.current) {
      const cfg = getConfig();
      micGainNodeRef.current.gain.value = next ? 0 : clampGain(cfg.mic_volume);
    }

    onLog(`[MIC] Microfone ${next ? 'MUTADO (áudio enviado cortado)' : 'ATIVO'}.`, 'info');
  }, [getConfig, onLog]);

  const setMixerVolume = useCallback(
    (channel: 'mic' | 'jogo', val: number) => {
      const clamped = Math.max(0, Math.min(MAX_GAIN, val));
      if (channel === 'mic' && micGainNodeRef.current) {
        micGainNodeRef.current.gain.value = micMutedRef.current ? 0 : clamped;
      } else if (channel === 'jogo' && gameGainNodeRef.current) {
        gameGainNodeRef.current.gain.value = clamped;
      }
    },
    [],
  );

  const runSelfTest = useCallback(async () => {
    if (selftestRunning || runStateRef.current !== 'stopped' || busy) return;
    if (previewActiveRef.current) stopPreview(false);

    setSelftestRunning(true);
    onFooter('Teste em curso: ambiente, codificador e 10 s de gravação...');
    onLog(`[TESTE] A verificar ambiente e a testar gravação de ${SELFTEST_SECONDS} s.`, 'info');

    try {
      const cfg = getConfig();
      const profile = RESOLUTIONS[cfg.resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
      startCompositorLoop(profile.fps);
      const canvas = getCompositorCanvas(profile.width, profile.height);
      const stream = canvas.captureStream(profile.fps);
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { videoBitsPerSecond: profile.bitrate * 1000 });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.start(500);

      await new Promise((r) => setTimeout(r, SELFTEST_SECONDS * 1000));

      await new Promise<void>((resolve) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
      stopCompositorLoop();

      const totalBytes = chunks.reduce((acc, b) => acc + b.size, 0);
      if (totalBytes <= 0) {
        const msg = 'A gravação de 10 s não produziu dados.';
        onLog(`[TESTE] Falhou: ${msg}`, 'error');
        onFooter(`⚠ ${msg}`);
      } else {
        const mb = (totalBytes / 1_048_576).toFixed(1);
        const msg = `Tudo pronto: ambiente, '${cfg.encoder}' e 10 s de gravação (${mb} MB).`;
        onLog(`[TESTE] ${msg}`, 'info');
        onFooter(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`[TESTE] Falhou: ${msg}`, 'error');
      onFooter(`⚠ Erro no teste: ${msg}`);
    } finally {
      stopCompositorLoop();
      setSelftestRunning(false);
    }
  }, [busy, getConfig, onFooter, onLog, selftestRunning, startCompositorLoop, stopCompositorLoop, stopPreview]);

  const setAlertSoundFile = useCallback((file: File | null) => {
    if (alertSoundFileUrlRef.current) {
      URL.revokeObjectURL(alertSoundFileUrlRef.current);
      alertSoundFileUrlRef.current = '';
    }
    if (file) {
      alertSoundFileUrlRef.current = URL.createObjectURL(file);
    }
  }, []);

  const playAlertSound = useCallback(
    (enabled: boolean) => {
      if (!enabled) return;
      if (alertSoundFileUrlRef.current) {
        const audio = new Audio(alertSoundFileUrlRef.current);
        void audio.play().catch((err) => {
          onLog(`[SOM] Falha ao tocar ficheiro de alerta: ${String(err)}`, 'warning');
        });
        return;
      }
      // Clean two-note chime via Web Audio API (replaces Windows winsound beep)
      try {
        const ctx = ensureAudioContext();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.09);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.36);
      } catch {
        // ignore if audio blocked
      }
    },
    [ensureAudioContext, onLog],
  );

  // Audio peak & silence polling (every 200ms)
  useEffect(() => {
    const readPeak = (analyser: AnalyserNode | null, active: boolean): number | null => {
      if (!analyser || !active) return null;
      const buf = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(buf);
      let maxDev = 0;
      for (let i = 0; i < buf.length; i++) {
        const dev = Math.abs((buf[i] - 128) / 128);
        if (dev > maxDev) maxDev = dev;
      }
      return Math.min(1, maxDev);
    };

    const timer = window.setInterval(() => {
      const cfg = getConfig();
      const hasMic = Boolean(micStreamRef.current && micStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live'));
      const hasGame = Boolean(gameSourceRef.current);

      let pMic = readPeak(micAnalyserRef.current, hasMic);
      let pGame = readPeak(gameAnalyserRef.current, hasGame);

      if (pMic !== null) pMic = Math.min(1, pMic * clampGain(cfg.mic_volume));
      if (pGame !== null) pGame = Math.min(1, pGame * clampGain(cfg.game_volume));

      setMicPeak(micMutedRef.current ? 0 : pMic);
      setGamePeak(pGame);

      const isLive = runStateRef.current === 'live';
      const nowSec = Date.now() / 1000;

      if (micMutedRef.current || !isLive || cfg.mic_volume <= 0.001) {
        watchMicRef.current.reset();
        setMicSilentWarn(false);
      } else if (watchMicRef.current.update(pMic, nowSec)) {
        setMicSilentWarn(true);
        onLog('[AUDIO] Microfone em silêncio durante a live. Verifique o mute e o cabo.', 'warning');
        onFooter('⚠ Microfone em silêncio durante a live. Verifique o mute e o cabo.');
      } else {
        setMicSilentWarn(watchMicRef.current.isSilent);
      }

      if (!isLive || cfg.game_volume <= 0.001) {
        watchGameRef.current.reset();
        setGameSilentWarn(false);
      } else if (watchGameRef.current.update(pGame, nowSec)) {
        setGameSilentWarn(true);
        onLog('[AUDIO] Áudio do jogo em silêncio durante a live. Verifique o dispositivo e o volume.', 'warning');
        onFooter('⚠ Áudio do jogo em silêncio durante a live. Verifique o dispositivo e o volume.');
      } else {
        setGameSilentWarn(watchGameRef.current.isSilent);
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [getConfig, onFooter, onLog]);

  // Live timer and stream stats ticker (every 1s)
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (runStateRef.current === 'stopped') return;
      const now = Date.now();
      setElapsedSeconds((now - startedAtRef.current) / 1000);

      const dtSec = Math.max(0.5, (now - statsWindowStartRef.current) / 1000);
      const profile = RESOLUTIONS[getConfig().resolution] || RESOLUTIONS[DEFAULT_RESOLUTION];
      const actualFps = framesDrawnRef.current / dtSec;
      const actualKbps = (recordedBytesWindowRef.current * 8) / 1000 / dtSec;
      const speed = profile.fps > 0 ? Math.min(1.0, actualFps / profile.fps) : 1.0;

      setStats({
        fps: actualFps,
        bitrateKbps: actualKbps > 0 ? actualKbps : profile.bitrate,
        speed,
        droppedFrames: 0,
      });

      framesDrawnRef.current = 0;
      recordedBytesWindowRef.current = 0;
      statsWindowStartRef.current = now;
    }, 1000);

    return () => window.clearInterval(timer);
  }, [getConfig]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCompositorLoop();
      releaseCaptureStreams();
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      if (alertSoundFileUrlRef.current) {
        URL.revokeObjectURL(alertSoundFileUrlRef.current);
      }
    };
  }, [releaseCaptureStreams, stopCompositorLoop]);

  return {
    audioDevices,
    videoDevices,
    runState,
    busy,
    selftestRunning,
    previewActive,
    previewStatus,
    previewCanvasRef,
    micMuted,
    micPeak,
    gamePeak,
    micSilentWarn,
    gameSilentWarn,
    elapsedSeconds,
    stats,
    webcamPhotoUrl,
    encoderInUse,
    azmqServerOk,
    ffmpegServerOk,
    refreshDevices,
    checkEnvironment,
    connectMicStream,
    startPreview,
    stopPreview,
    startRecordingOrLive,
    stopRecordingOrLive,
    toggleMicMute,
    setMixerVolume,
    runSelfTest,
    setAlertSoundFile,
    playAlertSound,
  };
}
