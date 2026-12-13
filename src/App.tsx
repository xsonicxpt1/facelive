import { useCallback, useEffect, useRef, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { SourcePicker } from './components/SourcePicker';
import { TabAlerts } from './components/TabAlerts';
import { TabConsole } from './components/TabConsole';
import { TabPreview } from './components/TabPreview';
import { TabStream } from './components/TabStream';
import { useFacebookLive } from './hooks/useFacebookLive';
import { useGraphMonitor } from './hooks/useGraphMonitor';
import { useStreamEngine } from './hooks/useStreamEngine';
import {
  ALERT_DISPLAY_MS,
  APP_NAME,
  APP_VERSION,
  DEFAULT_ALERT_SOUND_LABEL,
  UPLOAD_TEST_BYTES,
  UPLOAD_TEST_TIMEOUT_MS,
  type AppTab,
  type LogEntry,
  type LogLevel,
  type StreamerConfig,
} from './types/streamer';
import { describeUpload, loadConfig, nowTimeLabel, saveConfig } from './utils/streamHelpers';

export default function App() {
  const [config, setConfig] = useState<StreamerConfig>(() => loadConfig());
  const [activeTab, setActiveTab] = useState<AppTab>('stream');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [footerText, setFooterText] = useState('Pronto.');
  const [envProblems, setEnvProblems] = useState<string[]>([]);
  const [toastText, setToastText] = useState('');
  const [uploadTesting, setUploadTesting] = useState(false);

  const configRef = useRef<StreamerConfig>(config);
  const toastTextRef = useRef('');
  const toastTimerRef = useRef<number | null>(null);
  const logIdRef = useRef(1);
  const initializedRef = useRef(false);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const getConfig = useCallback(() => configRef.current, []);
  const getAlertText = useCallback(() => toastTextRef.current, []);
  const onSessionStoppedRef = useRef<(wasLive: boolean) => void>(() => {});
  const handleSessionStopped = useCallback((wasLive: boolean) => {
    onSessionStoppedRef.current(wasLive);
  }, []);

  const appendLog = useCallback((message: string, level: LogLevel = 'info') => {
    setLogs((prev) => {
      const next = [
        ...prev,
        {
          id: logIdRef.current++,
          time: nowTimeLabel(),
          message,
          level,
        },
      ];
      return next.length > 1500 ? next.slice(next.length - 1100) : next;
    });
  }, []);

  const engine = useStreamEngine({
    getConfig,
    getAlertText,
    onLog: appendLog,
    onFooter: setFooterText,
    onEnvProblems: setEnvProblems,
    onSessionStopped: handleSessionStopped,
  });

  const triggerAlert = useCallback(
    (text: string, playSound = true) => {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) return;

      toastTextRef.current = clean;
      setToastText(clean);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        toastTextRef.current = '';
        setToastText('');
        toastTimerRef.current = null;
      }, ALERT_DISPLAY_MS);

      if (playSound && configRef.current.alert_sound_enabled) {
        void engine.playAlertSound(true);
      }
      appendLog(`[ALERTA] ${clean}`, 'info');
    },
    [appendLog, engine],
  );

  const handleApiAlert = useCallback(
    (
      kind: 'followers' | 'supporters' | 'stars' | 'shares' | 'reactions',
      message: string,
    ) => {
      const cfg = configRef.current;
      const allowed: Record<typeof kind, boolean> = {
        followers: cfg.alert_followers,
        supporters: cfg.alert_supporters,
        stars: cfg.alert_stars,
        shares: cfg.alert_engagement,
        reactions: cfg.alert_engagement,
      };
      if (!allowed[kind]) return;
      triggerAlert(message, true);
    },
    [triggerAlert],
  );

  const graphMonitor = useGraphMonitor({
    getConfig,
    onAlert: handleApiAlert,
    onLog: appendLog,
  });

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    appendLog(`${APP_NAME} v${APP_VERSION} pronto (Modo Web).`, 'info');
    void engine.checkEnvironment();
    void engine.refreshDevices();
    appendLog('[ATALHOS] F9 = Live, F10 = Microfone, F11 = Alerta de teste (janela focada).', 'info');
  }, [appendLog, engine]);

  const handleChangeConfig = useCallback(
    <K extends keyof StreamerConfig>(key: K, value: StreamerConfig[K]) => {
      setConfig((prev) => {
        const next = { ...prev, [key]: value };
        configRef.current = next;
        return next;
      });
    },
    [],
  );

  const applyConfigPatch = useCallback((patch: Partial<StreamerConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      configRef.current = next;
      return next;
    });
  }, []);

  const facebook = useFacebookLive({
    getConfig,
    applyConfig: applyConfigPatch,
    onLog: appendLog,
    onFooter: setFooterText,
  });

  // Quando a sessao termina (normal ou por erro), para a monitorizacao da
  // Graph API e, se a opcao estiver ligada, encerra a live no Facebook.
  useEffect(() => {
    onSessionStoppedRef.current = (wasLive) => {
      if (!wasLive) return;
      graphMonitor.stop();
      if (!configRef.current.auto_end_live) return;
      void facebook.endLive(true);
    };
  }, [facebook.endLive, graphMonitor.stop]);

  const handleOverlayFilePicked = useCallback(
    (file: File | null) => {
      if (!file) {
        handleChangeConfig('overlay_name', '');
        handleChangeConfig('overlay_data_url', '');
        handleChangeConfig('overlay_enabled', false);
        appendLog('[OVERLAY] Overlay removido da cena.', 'info');
        setFooterText('Overlay removido.');
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        handleChangeConfig('overlay_name', file.name);
        handleChangeConfig('overlay_data_url', dataUrl);
        handleChangeConfig('overlay_enabled', true);
        appendLog(`[OVERLAY] Imagem '${file.name}' carregada e ativada na cena.`, 'info');
        setFooterText(`Overlay '${file.name}' ativo na cena.`);
      };
      reader.onerror = () => {
        appendLog(`[OVERLAY] Não foi possível ler '${file.name}'.`, 'error');
      };
      reader.readAsDataURL(file);
    },
    [appendLog, handleChangeConfig],
  );

  const handleSoundFilePicked = useCallback(
    (file: File | null) => {
      engine.setAlertSoundFile(file);
      if (!file) {
        handleChangeConfig('alert_sound', DEFAULT_ALERT_SOUND_LABEL);
        handleChangeConfig('alert_sound_data_url', '');
        appendLog('[ALERTA] Som reposto para o som padrão do programa.', 'info');
        setFooterText('Som padrão do programa restaurado.');
        return;
      }

      handleChangeConfig('alert_sound', file.name);
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (dataUrl) {
          handleChangeConfig('alert_sound_data_url', dataUrl);
        }
      };
      reader.readAsDataURL(file);
      appendLog(`[ALERTA] Som personalizado selecionado: ${file.name}`, 'info');
      setFooterText(`Som de alerta definido: ${file.name}`);
    },
    [appendLog, engine, handleChangeConfig],
  );

  const handleSaveConfig = useCallback(() => {
    const ok = saveConfig(configRef.current);
    if (ok) {
      appendLog('[CONFIG] Configuração guardada no armazenamento local do navegador.', 'info');
      setFooterText('Configuração guardada.');
    } else {
      const slim = {
        ...configRef.current,
        overlay_data_url: '',
        alert_sound_data_url: '',
      };
      if (saveConfig(slim)) {
        appendLog(
          '[CONFIG] Configuração guardada (os ficheiros pesados ficam ativos apenas nesta sessão).',
          'warning',
        );
        setFooterText('Configuração guardada (ficheiros grandes ativos nesta sessão).');
      } else {
        appendLog('[CONFIG] Falha ao guardar a configuração.', 'error');
      }
    }
  }, [appendLog]);

  const handleReloadConfig = useCallback(() => {
    const reloaded = loadConfig();
    configRef.current = reloaded;
    setConfig(reloaded);
    appendLog('[CONFIG] Configuração recarregada.', 'info');
    setFooterText('Configuração recarregada.');
  }, [appendLog]);

  const handleStartLive = useCallback(async () => {
    if (engine.runState !== 'stopped') return;

    if (configRef.current.auto_create_live) {
      const liveOk = await facebook.ensureLive();
      if (!liveOk) {
        setFooterText('⚠ Não foi possível criar a live no Facebook. Veja o cartão Live no Facebook.');
        return;
      }
    }

    const ok = await engine.startRecordingOrLive(false);
    if (ok) {
      graphMonitor.start();
    } else if (configRef.current.auto_end_live) {
      void facebook.endLive(true);
    }
  }, [engine, facebook, graphMonitor]);

  const handleCreateFacebookLive = useCallback(async () => {
    await facebook.createLive();
  }, [facebook]);

  const handleEndFacebookLive = useCallback(async () => {
    await facebook.endLive();
  }, [facebook]);

  const handleRefreshFacebookStatus = useCallback(async () => {
    await facebook.refreshStatus(true);
  }, [facebook]);

  const handleStartRecord = useCallback(async () => {
    await engine.startRecordingOrLive(true);
  }, [engine]);

  const handleStop = useCallback(async () => {
    graphMonitor.stop();
    await engine.stopRecordingOrLive();
  }, [engine, graphMonitor]);

  const handleTestAlert = useCallback(() => {
    triggerAlert('Teste de alerta: João enviou 100 Estrelas!', true);
    setFooterText('Alerta de teste enviado para o vídeo.');
  }, [triggerAlert]);

  const handleUploadTest = useCallback(async () => {
    if (uploadTesting || engine.runState !== 'stopped' || engine.selftestRunning || engine.busy) {
      return;
    }
    setUploadTesting(true);
    setFooterText('A medir o upload (3 MB)...');
    appendLog('[UPLOAD] A medir a velocidade de envio (3 MB).', 'info');

    const payload = new Uint8Array(UPLOAD_TEST_BYTES);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), UPLOAD_TEST_TIMEOUT_MS);
    const started = performance.now();

    let mbps: number | null = null;
    let expired = false;

    try {
      const resp = await fetch('/api/upload-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload,
        signal: controller.signal,
      });
      if (resp.ok) {
        const seconds = Math.max(0.05, (performance.now() - started) / 1000);
        mbps = (UPLOAD_TEST_BYTES * 8) / 1_000_000 / seconds;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        expired = true;
      }
    } finally {
      window.clearTimeout(timeoutId);
    }

    const result = describeUpload(mbps, expired);
    if (mbps !== null) {
      appendLog(`[UPLOAD] ${mbps.toFixed(1)} Mbps.`, 'info');
    }
    appendLog(`[UPLOAD] ${result.text}`, result.ok ? 'info' : 'warning');
    const summary = result.text.length <= 110 ? result.text : `${result.text.slice(0, 107)}...`;
    setFooterText(`${result.ok ? '✓ ' : '⚠ '}${summary}`);
    setUploadTesting(false);
  }, [appendLog, engine.busy, engine.runState, engine.selftestRunning, uploadTesting]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        e.preventDefault();
        if (engine.runState !== 'stopped') {
          void handleStop();
        } else {
          void handleStartLive();
        }
      } else if (e.key === 'F10') {
        e.preventDefault();
        engine.toggleMicMute();
      } else if (e.key === 'F11') {
        e.preventDefault();
        handleTestAlert();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, handleStartLive, handleStop, handleTestAlert]);

  return (
    <div className="min-h-screen bg-[#101014] text-[#eaeaf0] flex flex-col relative">
      {toastText && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 text-white font-bold text-base sm:text-lg px-6 py-3 rounded-xl shadow-2xl border border-white/20 max-w-[90vw] text-center"
          style={{ backgroundColor: config.alert_color || '#2f6fed' }}
        >
          {toastText}
        </div>
      )}

      <SourcePicker
        open={engine.sourcePickerOpen}
        loading={engine.sourcePickerLoading}
        error={engine.sourcePickerError}
        sources={engine.desktopSources}
        defaultWithAudio={engine.sourcePickerWithAudio}
        onRefresh={() => void engine.refreshDesktopSources()}
        onCancel={engine.cancelSourcePicker}
        onConfirm={(id, withAudio) => void engine.confirmSourcePicker(id, withAudio)}
      />

      <HeaderBar
        runState={engine.runState}
        elapsedSeconds={engine.elapsedSeconds}
        stats={engine.stats}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
      />

      <main className="flex-1 mx-4 my-2 bg-[#17171d] border border-white/5 rounded-2xl p-4 sm:p-5 flex flex-col min-h-0">
        {activeTab === 'stream' && (
          <TabStream
            config={config}
            onChangeConfig={handleChangeConfig}
            onSaveConfig={handleSaveConfig}
            onReloadConfig={handleReloadConfig}
            audioDevices={engine.audioDevices}
            videoDevices={engine.videoDevices}
            onRefreshDevices={() => void engine.refreshDevices()}
            onMicDeviceSelected={(devId) => void engine.connectMicStream(devId)}
            onWebcamChanged={(enabled, devId) => void engine.syncWebcamState(enabled, devId)}
            onSelectScreen={() => void engine.selectScreenSource(true)}
            screenActive={engine.screenActive}
            screenSourceName={engine.screenSourceName}
            onOverlayFilePicked={handleOverlayFilePicked}
            runState={engine.runState}
            busy={engine.busy || facebook.busy === 'create' || facebook.busy === 'end'}
            selftestRunning={engine.selftestRunning}
            uploadTesting={uploadTesting}
            onStartLive={() => void handleStartLive()}
            onStartRecord={() => void handleStartRecord()}
            onStop={() => void handleStop()}
            onSelfTest={() => void engine.runSelfTest()}
            onUploadTest={() => void handleUploadTest()}
            micMuted={engine.micMuted}
            onToggleMic={engine.toggleMicMute}
            micPeak={engine.micPeak}
            gamePeak={engine.gamePeak}
            micSilentWarn={engine.micSilentWarn}
            gameSilentWarn={engine.gameSilentWarn}
            onVolumeChange={engine.setMixerVolume}
            webcamPhotoUrl={engine.webcamPhotoUrl}
            encoderInUse={engine.encoderInUse}
            facebookStatusLabel={facebook.statusLabel}
            facebookPermalink={facebook.permalinkUrl}
            facebookBusy={facebook.busy}
            facebookError={facebook.error}
            onCreateFacebookLive={() => void handleCreateFacebookLive()}
            onEndFacebookLive={() => void handleEndFacebookLive()}
            onRefreshFacebookStatus={() => void handleRefreshFacebookStatus()}
          />
        )}

        {activeTab === 'preview' && (
          <TabPreview
            config={config}
            onChangeConfig={handleChangeConfig}
            onWebcamToggle={(enabled) => void engine.syncWebcamState(enabled, config.webcam_device)}
            onSelectScreen={() => void engine.selectScreenSource(true)}
            onTestAlert={handleTestAlert}
            previewActive={engine.previewActive}
            previewStatus={engine.previewStatus}
            previewCanvasRef={engine.previewCanvasRef}
            runState={engine.runState}
            selftestRunning={engine.selftestRunning}
            onTogglePreview={() => void engine.startPreview()}
          />
        )}

        {activeTab === 'alerts' && (
          <TabAlerts
            config={config}
            onChangeConfig={handleChangeConfig}
            onSelectSoundFile={handleSoundFilePicked}
            onPreviewSound={() => void engine.playAlertSound(true)}
            onTestAlert={handleTestAlert}
            apiStatus={graphMonitor.status}
          />
        )}

        {activeTab === 'console' && (
          <TabConsole logs={logs} onClearLogs={() => setLogs([])} />
        )}
      </main>

      <footer className="px-5 pb-3 pt-1 space-y-1">
        {envProblems.length > 0 && (
          <div className="text-xs font-bold text-[#ffb02e]">
            ⚠ Ambiente: {envProblems.join(', ')} indisponível neste navegador. Veja a consola.
          </div>
        )}
        <div className="flex items-center justify-between gap-4 text-xs">
          <span className="text-[#8a8a95] truncate">{footerText}</span>
          <span
            className={`font-bold shrink-0 ${
              engine.micMuted ? 'text-[#ff5a5a]' : 'text-[#38d17a]'
            }`}
          >
            MIC: {engine.micMuted ? 'MUTADO' : 'ATIVO'}
          </span>
        </div>
      </footer>
    </div>
  );
}
