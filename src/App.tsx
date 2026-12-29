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
import type { OverlayPresetId } from './utils/overlayPresets';
import {
  hasSecrets,
  loadSecrets,
  saveSecrets,
  secretsOf,
  secureStoreKind,
} from './utils/secureStore';

// Limite da fila de alertas: alertas seguidos esperam a sua vez em vez de
// substituirem o que esta no ecra.
const ALERT_QUEUE_MAX = 10;

export default function App() {
  const [config, setConfig] = useState<StreamerConfig>(() => loadConfig());
  const [activeTab, setActiveTab] = useState<AppTab>('stream');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [footerText, setFooterText] = useState('Pronto.');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [envProblems, setEnvProblems] = useState<string[]>([]);
  const [toastText, setToastText] = useState('');
  const [uploadTesting, setUploadTesting] = useState(false);
  const [updateVersion, setUpdateVersion] = useState('');
  const [updateState, setUpdateState] = useState<
    'idle' | 'available' | 'downloading' | 'downloaded' | 'installing'
  >('idle');

  const configRef = useRef<StreamerConfig>(config);
  const toastTextRef = useRef('');
  const toastTimerRef = useRef<number | null>(null);
  const alertQueueRef = useRef<Array<{ text: string; playSound: boolean }>>([]);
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
    const entrada: LogEntry = {
      id: logIdRef.current++,
      time: nowTimeLabel(),
      message,
      level,
    };
    // A mesma linha vai para o ficheiro de log. So existe na app instalada.
    const apiLogs = window.logs;
    if (apiLogs?.append) {
      apiLogs.append({ time: entrada.time, message, level }).catch(() => {});
    }
    setLogs((prev) => {
      const next = [...prev, entrada];
      return next.length > 1500 ? next.slice(next.length - 1100) : next;
    });
  }, []);

  // Botao do cabecalho: verifica agora e escreve o resultado na consola.
  const handleCheckUpdates = useCallback(async () => {
    if (!window.updates?.check) {
      appendLog('[UPDATE] So funciona na app instalada. No navegador nao ha atualizacao.', 'warning');
      return;
    }
    setCheckingUpdates(true);
    appendLog('[UPDATE] A verificar se ha versao nova...', 'info');
    try {
      const resultado = await window.updates.check();
      if (resultado.status === 'available') {
        setUpdateVersion(resultado.version || '');
        setUpdateState((estado) =>
          estado === 'downloading' || estado === 'downloaded' || estado === 'installing'
            ? estado
            : 'available',
        );
        // A linha vem do aviso do processo principal, para nao sair duas vezes.
        setFooterText(`Versao nova ${resultado.version} disponivel. Clique em Atualizar.`);
      } else if (resultado.status === 'current') {
        appendLog(
          `[UPDATE] Ja tem a versao mais recente (${resultado.version || APP_VERSION}).`,
          'info',
        );
        setFooterText('Ja tem a versao mais recente.');
      } else {
        appendLog(`[UPDATE] Falha ao verificar: ${resultado.message || 'erro desconhecido'}`, 'error');
        setFooterText('Falha ao verificar atualizacoes.');
      }
    } catch (err) {
      appendLog(
        `[UPDATE] Falha ao verificar: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setCheckingUpdates(false);
    }
  }, [appendLog]);

  // Avisos da atualizacao vindos do processo principal (consola, sempre).
  useEffect(() => {
    const api = window.updates;
    if (!api?.onEvent) return;
    return api.onEvent((evento) => {
      if (evento.kind === 'available') {
        setUpdateVersion(evento.version || '');
        setUpdateState((estado) =>
          estado === 'downloading' || estado === 'downloaded' || estado === 'installing'
            ? estado
            : 'available',
        );
        appendLog(
          `[UPDATE] Versao nova disponivel: ${evento.version}. Clique em Atualizar para instalar.`,
          'info',
        );
      } else if (evento.kind === 'downloading') {
        setUpdateState('downloading');
        appendLog(`[UPDATE] A descarregar a versao ${evento.version}...`, 'info');
      } else if (evento.kind === 'downloaded') {
        setUpdateState('downloaded');
        appendLog(`[UPDATE] Versao ${evento.version} descarregada.`, 'info');
      } else if (evento.kind === 'installing') {
        setUpdateState('installing');
        appendLog(
          `[UPDATE] A instalar a versao ${evento.version}. A app fecha e volta a abrir sozinha.`,
          'info',
        );
        setFooterText(`A instalar a versao ${evento.version}...`);
      } else if (evento.kind === 'error') {
        setUpdateState('available');
        appendLog(`[UPDATE] Falha ao descarregar: ${evento.message || 'erro desconhecido'}`, 'error');
      }
    });
  }, [appendLog]);

  const engine = useStreamEngine({
    getConfig,
    getAlertText,
    onLog: appendLog,
    onFooter: setFooterText,
    onEnvProblems: setEnvProblems,
    onSessionStopped: handleSessionStopped,
  });

  // Mostra um alerta e agenda o seguinte da fila. Cada alerta fica 5 s no
  // ecra e no video; alertas seguidos (por exemplo varias estrelas na mesma
  // leitura da API) aparecem um a um em vez de se sobreporem.
  const mostrarAlerta = useCallback(
    (text: string, playSound: boolean) => {
      const show = (t: string, som: boolean) => {
        toastTextRef.current = t;
        setToastText(t);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          toastTimerRef.current = null;
          const next = alertQueueRef.current.shift();
          if (next) {
            show(next.text, next.playSound);
          } else {
            toastTextRef.current = '';
            setToastText('');
          }
        }, ALERT_DISPLAY_MS);

        if (som && configRef.current.alert_sound_enabled) {
          void engine.playAlertSound(true);
        }
        appendLog(`[ALERTA] ${t}`, 'info');
      };
      show(text, playSound);
    },
    [appendLog, engine],
  );

  const triggerAlert = useCallback(
    (text: string, playSound = true) => {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) return;

      // Ja ha um alerta no ecra: fica na fila para aparecer a seguir.
      if (toastTimerRef.current !== null) {
        if (alertQueueRef.current.length >= ALERT_QUEUE_MAX) {
          alertQueueRef.current.shift();
        }
        alertQueueRef.current.push({ text: clean, playSound });
        return;
      }
      mostrarAlerta(clean, playSound);
    },
    [mostrarAlerta],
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

  // Diz ao processo principal se ha live ou gravacao. Assim a atualizacao nao
  // abre janelas por cima da transmissao, a instalacao espera, e o processo
  // principal mantem o ecra ligado e impede o PC de suspender durante a sessao.
  const temSessaoAtiva = engine.runState !== 'stopped';
  useEffect(() => {
    void window.updates?.setActive?.(temSessaoAtiva);
  }, [temSessaoAtiva]);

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
    // Mostra o caminho do ficheiro de log, para o encontrar sem procurar.
    const apiLogs = window.logs;
    if (apiLogs?.folder) {
      void apiLogs
        .folder()
        .then((info) => {
          if (info?.file) appendLog(`[LOG] Consola tambem no ficheiro: ${info.file}`, 'info');
        })
        .catch(() => {});
    } else {
      appendLog('[LOG] No navegador nao ha ficheiro. Na app instalada, o botao Abrir pasta do log mostra-o.', 'info');
    }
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
      if (!configRef.current.auto_end_live || !configRef.current.api_advanced) return;
      void facebook.endLive(true);
    };
  }, [facebook.endLive, graphMonitor.stop]);

  // Liga ou desliga um overlay da galeria. Le sempre a lista mais recente,
  // para que varios cliques seguidos nao percam selecoes.
  const handleToggleOverlayPreset = useCallback((id: OverlayPresetId) => {
    setConfig((prev) => {
      const on = prev.overlay_presets.includes(id);
      const next = {
        ...prev,
        overlay_presets: on
          ? prev.overlay_presets.filter((presetId) => presetId !== id)
          : [...prev.overlay_presets, id],
      };
      configRef.current = next;
      return next;
    });
  }, []);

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

  // Le a Stream Key e o Access Token do armazenamento seguro do Windows.
  // Se ainda estiverem no armazenamento local, passa-as para la e limpa a
  // copia antiga.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const kind = await secureStoreKind();
      if (cancelled) return;
      if (kind !== 'secure') {
        appendLog(
          '[CONFIG] Armazenamento seguro do Windows indisponivel: as chaves ficam no armazenamento local do navegador.',
          'warning',
        );
        return;
      }

      const stored = await loadSecrets();
      if (cancelled) return;
      const current = configRef.current;

      if (hasSecrets(stored)) {
        const next = {
          ...current,
          stream_key: stored?.stream_key ?? '',
          access_token: stored?.access_token ?? '',
        };
        configRef.current = next;
        setConfig(next);
        appendLog(
          '[CONFIG] Stream Key e Access Token lidos do armazenamento seguro do Windows.',
          'info',
        );
        // Remove uma eventual copia antiga do armazenamento local.
        saveConfig(next);
        return;
      }

      if (hasSecrets(secretsOf(current))) {
        const ok = await saveSecrets(secretsOf(current));
        if (cancelled) return;
        if (ok) {
          saveConfig(configRef.current);
          appendLog(
            '[CONFIG] Stream Key e Access Token movidos do armazenamento local para o armazenamento seguro do Windows.',
            'info',
          );
        } else {
          appendLog(
            '[CONFIG] Nao foi possivel mover as chaves para o armazenamento seguro do Windows.',
            'error',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appendLog]);

  const handleSaveConfig = useCallback(() => {
    void (async () => {
      const cfg = configRef.current;
      const kind = await secureStoreKind();
      const useSecure = kind === 'secure';

      if (!saveConfig(cfg, !useSecure)) {
        const slim = {
          ...cfg,
          overlay_data_url: '',
          alert_sound_data_url: '',
        };
        if (!saveConfig(slim, !useSecure)) {
          appendLog('[CONFIG] Falha ao guardar a configuração.', 'error');
          return;
        }
        appendLog(
          '[CONFIG] Configuração guardada (os ficheiros pesados ficam ativos apenas nesta sessão).',
          'warning',
        );
        setFooterText('Configuração guardada (ficheiros grandes ativos nesta sessão).');
      } else {
        appendLog('[CONFIG] Configuração guardada.', 'info');
        setFooterText('Configuração guardada.');
      }

      if (!useSecure) {
        appendLog(
          '[CONFIG] Sem armazenamento seguro do Windows: as chaves ficam no armazenamento local do navegador.',
          'warning',
        );
        return;
      }
      if (await saveSecrets(secretsOf(cfg))) {
        appendLog(
          '[CONFIG] Stream Key e Access Token guardados no armazenamento seguro do Windows.',
          'info',
        );
        setFooterText('Configuração guardada (chaves no armazenamento seguro do Windows).');
      } else {
        appendLog(
          '[CONFIG] Nao foi possivel guardar as chaves no armazenamento seguro do Windows.',
          'error',
        );
      }
    })();
  }, [appendLog]);

  const handleReloadConfig = useCallback(() => {
    void (async () => {
      const reloaded = loadConfig();
      if ((await secureStoreKind()) === 'secure') {
        const stored = await loadSecrets();
        if (stored) {
          reloaded.stream_key = stored.stream_key;
          reloaded.access_token = stored.access_token;
        }
      }
      configRef.current = reloaded;
      setConfig(reloaded);
      appendLog('[CONFIG] Configuração recarregada.', 'info');
      setFooterText('Configuração recarregada.');
    })();
  }, [appendLog]);

  // Botao Atualizar: descarrega a versao nova e deixa a app instalar sozinha.
  const handleUpdateNow = useCallback(async () => {
    if (!window.updates?.updateNow) {
      appendLog('[UPDATE] So funciona na app instalada. No navegador nao ha atualizacao.', 'warning');
      return;
    }
    if (engine.runState !== 'stopped') {
      appendLog(
        '[UPDATE] Ha uma live ou gravacao a decorrer. Pare primeiro para atualizar.',
        'warning',
      );
      return;
    }
    try {
      const r = await window.updates.updateNow();
      if (!r?.ok) {
        setUpdateState(updateVersion ? 'available' : 'idle');
        const msg = r?.error || 'Nao foi possivel atualizar.';
        appendLog(`[UPDATE] ${msg}`, 'warning');
        setFooterText(msg);
        return;
      }
      if (r.status === 'installing') setUpdateState('installing');
      else if (r.status === 'downloading') setUpdateState('downloading');
    } catch (err) {
      setUpdateState(updateVersion ? 'available' : 'idle');
      appendLog(
        `[UPDATE] Falha ao atualizar: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  }, [appendLog, engine.runState, updateVersion]);

  const handleStartLive = useCallback(async () => {
    if (engine.runState !== 'stopped') return;

    if (configRef.current.auto_create_live && configRef.current.api_advanced) {
      const liveOk = await facebook.ensureLive();
      if (!liveOk) {
        setFooterText('⚠ Não foi possível criar a live no Facebook. Veja o cartão Live no Facebook.');
        return;
      }
    }

    const ok = await engine.startRecordingOrLive(false);
    if (ok) {
      if (configRef.current.api_advanced) graphMonitor.start();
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
        liveDisplay={engine.liveDisplay}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        checkingUpdates={checkingUpdates}
        onCheckUpdates={() => void handleCheckUpdates()}
        updateVersion={updateVersion}
        updateState={updateState}
        onUpdateNow={() => void handleUpdateNow()}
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
            onToggleOverlayPreset={handleToggleOverlayPreset}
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
            liveDisplay={engine.liveDisplay}
            onVolumeChange={engine.setMixerVolume}
            onRunAudioDiagnostic={engine.runAudioDiagnostic}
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
          <TabConsole logs={logs} onClearLogs={() => setLogs([])} onLog={appendLog} />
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
