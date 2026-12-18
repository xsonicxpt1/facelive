import { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Facebook,
  FolderOpen,
  RefreshCw,
  FlaskConical,
  Wifi,
  Play,
  Circle,
  Square,
  Mic,
  Monitor,
  Image as ImageIcon,
  Trash2,
  Volume2,
  Download,
  Check,
  Plus,
} from 'lucide-react';
import {
  ENCODERS,
  MAX_GAIN,
  OVERLAY_POSITIONS,
  RESOLUTIONS,
  WEBCAM_POSITIONS,
  type AudioDiagnostic,
  type MediaDeviceOption,
  type OverlayPosition,
  type StreamRunState,
  type StreamerConfig,
  type WebcamPosition,
} from '../types/streamer';
import { OVERLAY_PRESETS, type OverlayPresetId } from '../utils/overlayPresets';
import {
  audioDiagnosticWarnings,
  audioLevelPercent,
  formatAudioDiagnostic,
  formatLevelText,
} from '../utils/streamHelpers';
import type { LiveDisplayStore } from '../hooks/liveDisplay';

// Medidores de audio. Os valores mudam a cada 200 ms. Em vez de um estado
// React (que voltava a desenhar 5 vezes por segundo), a loja chama estas
// funcoes e o DOM do medidor e atualizado diretamente. O aspeto e as classes
// ficam iguais.
function classeMicBar(micMuted: boolean, micPeak: number | null, micSilentWarn: boolean): string {
  return `h-full transition-all duration-100 ${
    micMuted
      ? 'bg-[#8a8a95]'
      : micSilentWarn
        ? 'bg-[#ffb02e]'
        : micPeak === null
          ? 'bg-[#8a8a95]'
          : 'bg-[#38d17a]'
  }`;
}

function MicMeterBar({
  liveDisplay,
  micMuted,
}: {
  liveDisplay: LiveDisplayStore;
  micMuted: boolean;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const inicial = liveDisplay.getSnapshot();
  const pctInicial = micMuted ? 0 : Math.round(audioLevelPercent(inicial.micPeak) * 100);

  useEffect(() => {
    const draw = () => {
      const el = barRef.current;
      if (!el) return;
      const s = liveDisplay.getSnapshot();
      const pct = micMuted ? 0 : Math.round(audioLevelPercent(s.micPeak) * 100);
      el.style.width = `${pct}%`;
      el.className = classeMicBar(micMuted, s.micPeak, s.micSilentWarn);
    };
    draw();
    return liveDisplay.subscribe(draw);
  }, [liveDisplay, micMuted]);

  return (
    <div
      ref={barRef}
      className={classeMicBar(micMuted, inicial.micPeak, inicial.micSilentWarn)}
      style={{ width: `${pctInicial}%` }}
    />
  );
}

function classeGameBar(gamePeak: number | null, gameSilentWarn: boolean): string {
  return `h-full transition-all duration-100 ${
    gameSilentWarn
      ? 'bg-[#ffb02e]'
      : gamePeak === null
        ? 'bg-[#8a8a95]'
        : 'bg-[#38d17a]'
  }`;
}

function GameMeterBar({ liveDisplay }: { liveDisplay: LiveDisplayStore }) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const inicial = liveDisplay.getSnapshot();
  const pctInicial = Math.round(audioLevelPercent(inicial.gamePeak) * 100);

  useEffect(() => {
    const draw = () => {
      const el = barRef.current;
      if (!el) return;
      const s = liveDisplay.getSnapshot();
      const pct = Math.round(audioLevelPercent(s.gamePeak) * 100);
      el.style.width = `${pct}%`;
      el.className = classeGameBar(s.gamePeak, s.gameSilentWarn);
    };
    draw();
    return liveDisplay.subscribe(draw);
  }, [liveDisplay]);

  return (
    <div
      ref={barRef}
      className={classeGameBar(inicial.gamePeak, inicial.gameSilentWarn)}
      style={{ width: `${pctInicial}%` }}
    />
  );
}

function MicLevelText({
  liveDisplay,
  micMuted,
}: {
  liveDisplay: LiveDisplayStore;
  micMuted: boolean;
}) {
  const textRef = useRef<HTMLDivElement | null>(null);
  const inicial = liveDisplay.getSnapshot();

  useEffect(() => {
    const draw = () => {
      const el = textRef.current;
      if (!el) return;
      const s = liveDisplay.getSnapshot();
      el.textContent = micMuted ? 'MUDO' : formatLevelText(s.micPeak);
    };
    draw();
    return liveDisplay.subscribe(draw);
  }, [liveDisplay, micMuted]);

  return (
    <div ref={textRef} className={micMuted ? 'text-[#ff5a5a] font-semibold' : 'text-[#9a9aa5]'}>
      {micMuted ? 'MUDO' : formatLevelText(inicial.micPeak)}
    </div>
  );
}

function GameLevelText({ liveDisplay }: { liveDisplay: LiveDisplayStore }) {
  const textRef = useRef<HTMLDivElement | null>(null);
  const inicial = liveDisplay.getSnapshot();

  useEffect(() => {
    const draw = () => {
      const el = textRef.current;
      if (!el) return;
      el.textContent = formatLevelText(liveDisplay.getSnapshot().gamePeak);
    };
    draw();
    return liveDisplay.subscribe(draw);
  }, [liveDisplay]);

  return (
    <div ref={textRef} className="text-[#9a9aa5]">
      {formatLevelText(inicial.gamePeak)}
    </div>
  );
}

function SilenceWarnings({ liveDisplay }: { liveDisplay: LiveDisplayStore }) {
  const warnRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    const draw = () => {
      const el = warnRef.current;
      if (!el) return;
      const s = liveDisplay.getSnapshot();
      const silenceWarnings: string[] = [];
      if (s.micSilentWarn) silenceWarnings.push('⚠ Microfone em silêncio');
      if (s.gameSilentWarn) silenceWarnings.push('⚠ Áudio do jogo em silêncio');
      el.textContent = silenceWarnings.join('    ');
      el.classList.toggle('hidden', silenceWarnings.length === 0);
    };
    draw();
    return liveDisplay.subscribe(draw);
  }, [liveDisplay]);

  return <p ref={warnRef} className="hidden text-[11px] text-[#ffb02e] font-medium" />;
}

interface TabStreamProps {
  config: StreamerConfig;
  onChangeConfig: <K extends keyof StreamerConfig>(key: K, value: StreamerConfig[K]) => void;
  onSaveConfig: () => void;
  onReloadConfig: () => void;
  audioDevices: MediaDeviceOption[];
  videoDevices: MediaDeviceOption[];
  onRefreshDevices: () => void;
  onMicDeviceSelected: (deviceId: string) => void;
  onWebcamChanged: (enabled: boolean, deviceId: string) => void;
  onSelectScreen: () => void;
  screenActive: boolean;
  screenSourceName: string;
  onOverlayFilePicked: (file: File | null) => void;
  onToggleOverlayPreset: (id: OverlayPresetId) => void;
  runState: StreamRunState;
  busy: boolean;
  selftestRunning: boolean;
  uploadTesting: boolean;
  onStartLive: () => void;
  onStartRecord: () => void;
  onStop: () => void;
  onSelfTest: () => void;
  onUploadTest: () => void;
  micMuted: boolean;
  onToggleMic: () => void;
  liveDisplay: LiveDisplayStore;
  onVolumeChange: (channel: 'mic' | 'jogo', val: number) => void;
  onRunAudioDiagnostic: () => Promise<AudioDiagnostic>;
  webcamPhotoUrl: string | null;
  encoderInUse: string;
  facebookStatusLabel: string;
  facebookPermalink: string;
  facebookBusy: string | null;
  facebookError: string;
  onCreateFacebookLive: () => void;
  onEndFacebookLive: () => void;
  onRefreshFacebookStatus: () => void;
}

export function TabStream({
  config,
  onChangeConfig,
  onSaveConfig,
  onReloadConfig,
  audioDevices,
  videoDevices,
  onRefreshDevices,
  onMicDeviceSelected,
  onWebcamChanged,
  onSelectScreen,
  screenActive,
  screenSourceName,
  onOverlayFilePicked,
  onToggleOverlayPreset,
  runState,
  busy,
  selftestRunning,
  uploadTesting,
  onStartLive,
  onStartRecord,
  onStop,
  onSelfTest,
  onUploadTest,
  micMuted,
  onToggleMic,
  liveDisplay,
  onVolumeChange,
  onRunAudioDiagnostic,
  webcamPhotoUrl,
  encoderInUse,
  facebookStatusLabel,
  facebookPermalink,
  facebookBusy,
  facebookError,
  onCreateFacebookLive,
  onEndFacebookLive,
  onRefreshFacebookStatus,
}: TabStreamProps) {
  const [showKey, setShowKey] = useState(false);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diag, setDiag] = useState<AudioDiagnostic | null>(null);
  const [diagError, setDiagError] = useState('');
  const overlayInputRef = useRef<HTMLInputElement | null>(null);

  const diagText = diag ? formatAudioDiagnostic(diag) : '';
  const diagWarnings = diag ? audioDiagnosticWarnings(diag).length : 0;

  const handleRunDiagnostic = async () => {
    if (diagRunning) return;
    setDiagRunning(true);
    setDiagError('');
    try {
      setDiag(await onRunAudioDiagnostic());
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiagRunning(false);
    }
  };

  // Exporta o diagnostico como ficheiro de texto, para guardar ou enviar.
  const handleExportDiagnostic = () => {
    if (!diag) return;
    const stamp = new Date(diag.at).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const blob = new Blob([formatAudioDiagnostic(diag)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagnostico-audio-${stamp}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const isRunning = runState !== 'stopped';
  const controlsDisabled = isRunning || selftestRunning || busy;

  const micPct = Math.round(config.mic_volume * 100);
  const gamePct = Math.round(config.game_volume * 100);

  const facebookStatusColor =
    facebookStatusLabel === 'Em direto'
      ? 'text-[#38d17a]'
      : facebookStatusLabel === 'Terminada'
        ? 'text-[#8a8a95]'
        : facebookStatusLabel === 'Erro'
          ? 'text-[#ff5a5a]'
          : 'text-[#ffb02e]';
  const facebookActive = ['Em direto', 'Criada', 'Agendada'].includes(facebookStatusLabel);
  const facebookEnded = ['Terminada', 'Gravação'].includes(facebookStatusLabel);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 h-full min-h-0">
      {/* Coluna esquerda: Stream Key, Dispositivos e Overlays na Cena */}
      <div className="overflow-y-auto pr-1 space-y-3.5">
        <div>
          <label className="block text-sm font-bold text-white mb-1">
            Stream Key do Facebook
          </label>
          <div className="flex gap-1.5">
            <input
              type={showKey ? 'text' : 'password'}
              value={config.stream_key}
              onChange={(e) => onChangeConfig('stream_key', e.target.value)}
              placeholder="FB-xxxx-xxxx-xxxx"
              className="flex-1 bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
            />
            <button
              type="button"
              onClick={() => setShowKey((s) => !s)}
              title={showKey ? 'Ocultar Stream Key' : 'Mostrar Stream Key'}
              className="w-10 flex items-center justify-center bg-[#2f6fed] hover:bg-[#3a7bf0] rounded-md text-white cursor-pointer transition-colors"
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex gap-2 mt-2">
            <button
              type="button"
              onClick={onSaveConfig}
              className="px-4 py-1.5 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Guardar config
            </button>
            <button
              type="button"
              onClick={onReloadConfig}
              className="px-4 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Recarregar
            </button>
          </div>
        </div>

        {/* Live no Facebook */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-white">Live no Facebook</span>
            <span className={`text-xs font-bold ${facebookStatusColor}`}>
              {facebookStatusLabel}
            </span>
          </div>

          <div className="text-[11px] text-[#9a9aa5]">
            {config.live_video_id
              ? `Live Video ID: ${config.live_video_id}`
              : 'Ainda sem Live Video ID.'}
          </div>

          <input
            type="text"
            value={config.live_title}
            onChange={(e) => onChangeConfig('live_title', e.target.value)}
            placeholder="Título da live"
            maxLength={200}
            className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
          />

          {config.api_advanced && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onCreateFacebookLive}
              disabled={
                isRunning ||
                facebookBusy !== null ||
                facebookActive ||
                !config.access_token.trim()
              }
              className="flex-1 min-w-[130px] py-2 px-3 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Facebook className="w-4 h-4" />
              {facebookBusy === 'create' ? 'A criar...' : 'Criar live'}
            </button>
            <button
              type="button"
              onClick={onRefreshFacebookStatus}
              disabled={facebookBusy !== null || !config.live_video_id}
              className="py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${facebookBusy === 'status' ? 'animate-spin' : ''}`} />
              Estado
            </button>
            {config.live_video_id && (
              <button
                type="button"
                onClick={onEndFacebookLive}
                disabled={isRunning || facebookBusy !== null || facebookEnded}
                className="py-2 px-3 bg-[#5a2a2a] hover:bg-[#6a3333] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                {facebookBusy === 'end' ? 'A encerrar...' : 'Encerrar'}
              </button>
            )}
          </div>
          )}

          {facebookPermalink && (
            <a
              href={facebookPermalink}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-[11px] text-[#6aa8ff] underline"
            >
              Ver no Facebook
            </a>
          )}

          {facebookError && (
            <div
              role="alert"
              className="rounded-md border border-[#5a2a2a] bg-[#241316] p-2 text-[11px] leading-relaxed text-[#ff9a9a] whitespace-pre-line break-words"
            >
              {facebookError}
            </div>
          )}

          {config.api_advanced ? (
            <>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-[11px] text-white cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.auto_create_live}
                    onChange={(e) => onChangeConfig('auto_create_live', e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
                  />
                  Criar automaticamente ao iniciar
                </label>
                <label className="flex items-center gap-2 text-[11px] text-white cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.auto_end_live}
                    onChange={(e) => onChangeConfig('auto_end_live', e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
                  />
                  Encerrar a live no Facebook ao parar
                </label>
              </div>

              {!config.access_token.trim() && (
                <p className="text-[11px] text-[#ffb02e]">
                  Configure o Access Token em <strong>Alertas & API</strong>.
                </p>
              )}
              <p className="text-[11px] text-[#8a8a95] leading-relaxed">
                Página: preencha o Page ID e use um token de Página. Perfil: deixe o Page ID vazio.
                A Stream Key é preenchida ao criar a live.
              </p>
            </>
          ) : (
            <p className="text-[11px] text-[#8a8a95] leading-relaxed">
              Modo Stream Key: sem Access Token. Crie a live no Live Producer do Facebook, cole a
              Stream Key no topo deste separador e clique em Iniciar Live.
            </p>
          )}
        </div>

        {/* Fonte de Ecrã / Jogo */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white">Captura de Ecrã / Jogo</span>
            <span
              className={`text-xs font-bold ${
                screenActive ? 'text-[#38d17a]' : 'text-[#8a8a95]'
              }`}
            >
              {screenActive ? '● ATIVA' : '● SEM ECRÃ'}
            </span>
          </div>
          <button
            type="button"
            onClick={onSelectScreen}
            className="w-full py-2 px-3 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Monitor className="w-4 h-4" />
            <span>{screenActive ? 'Trocar Ecrã / Janela do Jogo' : 'Escolher Ecrã / Jogo'}</span>
          </button>
          {screenSourceName ? (
            <p className="text-[11px] text-[#38d17a] truncate" title={screenSourceName}>
              Fonte: {screenSourceName}
            </p>
          ) : (
            <p className="text-[11px] text-[#8a8a95]">
              Escolha a janela do jogo ou o ecrã inteiro. Clique em Partilhar para confirmar.
            </p>
          )}
        </div>

        {/* Microfone */}
        <div>
          <label className="block text-sm font-bold text-white mb-1">Microfone</label>
          <select
            value={config.mic_device}
            onChange={(e) => {
              onChangeConfig('mic_device', e.target.value);
              onMicDeviceSelected(e.target.value);
            }}
            className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2f6fed]"
          >
            <option value="">(nenhum)</option>
            {audioDevices.map((dev) => (
              <option key={dev.deviceId} value={dev.deviceId}>
                {dev.label}
              </option>
            ))}
          </select>
        </div>

        {/* Áudio do jogo */}
        <div>
          <label className="block text-sm font-bold text-white mb-1">Áudio do jogo</label>
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
            O som do jogo entra pela captura. Marque <strong>Incluir áudio do sistema</strong> na
            janela de escolha da fonte. O microfone é misturado à parte.
          </p>
        </div>

        {/* Webcam na Cena */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white">Webcam na Cena</span>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.webcam_enabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  onChangeConfig('webcam_enabled', enabled);
                  onWebcamChanged(enabled, config.webcam_device);
                }}
                className="w-4 h-4 accent-[#2f6fed] rounded cursor-pointer"
              />
              <span className="text-xs font-medium text-white">Ativar</span>
            </label>
          </div>

          <select
            value={config.webcam_device}
            onChange={(e) => {
              const devId = e.target.value;
              onChangeConfig('webcam_device', devId);
              onWebcamChanged(config.webcam_enabled, devId);
            }}
            className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white focus:outline-none focus:border-[#2f6fed]"
          >
            <option value="">(nenhuma)</option>
            {videoDevices.map((dev) => (
              <option key={dev.deviceId} value={dev.deviceId}>
                {dev.label}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-[#9a9aa5] mb-1">Posição</label>
              <select
                value={config.webcam_position}
                onChange={(e) =>
                  onChangeConfig('webcam_position', e.target.value as WebcamPosition)
                }
                className="w-full bg-[#25252e] border border-white/10 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#2f6fed]"
              >
                {WEBCAM_POSITIONS.map((pos) => (
                  <option key={pos} value={pos}>
                    {pos}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#9a9aa5] mb-1">
                <span>Tamanho</span>
                <span className="tabular-nums">{Math.round(config.webcam_scale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.12}
                max={0.45}
                step={0.01}
                value={config.webcam_scale}
                onChange={(e) => onChangeConfig('webcam_scale', parseFloat(e.target.value))}
                className="w-full accent-[#2f6fed] h-1.5 cursor-pointer mt-2"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-0.5">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-xs text-[#d5d5dd]">
              <input
                type="checkbox"
                checked={config.webcam_mirror}
                onChange={(e) => onChangeConfig('webcam_mirror', e.target.checked)}
                className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
              />
              <span>Espelhar</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-xs text-[#d5d5dd]">
              <input
                type="checkbox"
                checked={config.webcam_rounded}
                onChange={(e) => onChangeConfig('webcam_rounded', e.target.checked)}
                className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
              />
              <span>Cantos arredondados</span>
            </label>
          </div>
        </div>

        {/* Overlay Personalizado na Cena (PNG / Moldura / Logo) */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white">Overlay na Cena (PNG / Moldura)</span>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.overlay_enabled}
                onChange={(e) => onChangeConfig('overlay_enabled', e.target.checked)}
                className="w-4 h-4 accent-[#2f6fed] rounded cursor-pointer"
              />
              <span className="text-xs font-medium text-white">Ativar</span>
            </label>
          </div>

          <input
            ref={overlayInputRef}
            type="file"
            accept="image/png,image/webp,image/jpeg,image/svg+xml,image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0] || null;
              if (file) {
                onOverlayFilePicked(file);
              }
            }}
          />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => overlayInputRef.current?.click()}
              className="flex-1 py-1.5 px-3 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span className="truncate">
                {config.overlay_name ? config.overlay_name : 'Escolher imagem PNG/Logo'}
              </span>
            </button>
            {config.overlay_data_url && (
              <button
                type="button"
                onClick={() => {
                  onOverlayFilePicked(null);
                  if (overlayInputRef.current) overlayInputRef.current.value = '';
                }}
                title="Remover overlay"
                className="p-1.5 bg-[#33333d] hover:bg-[#b02a2a] text-white rounded-md cursor-pointer transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {config.overlay_data_url && (
            <div className="flex items-center gap-3 bg-[#101014] rounded-lg p-2 border border-white/5">
              <img
                src={config.overlay_data_url}
                alt="Pré-visualização do overlay"
                className="w-14 h-9 object-contain rounded bg-[#1c1c23]"
              />
              <div className="flex-1 grid grid-cols-1 gap-1.5">
                <select
                  value={config.overlay_position}
                  onChange={(e) =>
                    onChangeConfig('overlay_position', e.target.value as OverlayPosition)
                  }
                  className="w-full bg-[#25252e] border border-white/10 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#2f6fed]"
                >
                  {OVERLAY_POSITIONS.map((pos) => (
                    <option key={pos} value={pos}>
                      {pos}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {config.overlay_data_url && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex justify-between text-[11px] text-[#9a9aa5] mb-1">
                  <span>Tamanho</span>
                  <span className="tabular-nums">
                    {config.overlay_position === 'Ecrã Inteiro (Moldura)'
                      ? '100%'
                      : `${Math.round(config.overlay_scale * 100)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  disabled={config.overlay_position === 'Ecrã Inteiro (Moldura)'}
                  min={0.08}
                  max={0.8}
                  step={0.02}
                  value={config.overlay_scale}
                  onChange={(e) => onChangeConfig('overlay_scale', parseFloat(e.target.value))}
                  className="w-full accent-[#2f6fed] h-1.5 cursor-pointer disabled:opacity-40"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-[#9a9aa5] mb-1">
                  <span>Opacidade</span>
                  <span className="tabular-nums">{Math.round(config.overlay_opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={config.overlay_opacity}
                  onChange={(e) => onChangeConfig('overlay_opacity', parseFloat(e.target.value))}
                  className="w-full accent-[#2f6fed] h-1.5 cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>

        {/* Galeria de Overlays (desenhados na cena) */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white">Galeria de Overlays</span>
            <span className="text-xs font-bold text-[#8a8a95]">
              {config.overlay_presets.length} ligados
            </span>
          </div>
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
            Toque para ligar. Pode ligar vários ao mesmo tempo. Aparecem na pré-visualização, na
            gravação e na live.
          </p>
          <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
            {OVERLAY_PRESETS.map((preset) => {
              const on = config.overlay_presets.includes(preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onToggleOverlayPreset(preset.id)}
                  className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] font-semibold text-left transition-colors cursor-pointer ${
                    on
                      ? 'bg-[#2f6fed] border-[#2f6fed] text-white'
                      : 'bg-[#25252e] border-white/10 text-[#d5d5dd] hover:bg-[#2d2d38]'
                  }`}
                >
                  {on ? <Check className="w-3 h-3 shrink-0" /> : <Plus className="w-3 h-3 shrink-0" />}
                  <span className="truncate">{preset.name}</span>
                </button>
              );
            })}
          </div>

          {config.overlay_presets.length > 0 && (
            <div className="space-y-2">
              <input
                type="text"
                value={config.overlay_text}
                maxLength={80}
                onChange={(e) => onChangeConfig('overlay_text', e.target.value)}
                placeholder="Texto dos overlays (ex: nome do canal)"
                className="w-full bg-[#25252e] border border-white/10 rounded-md px-2.5 py-1.5 text-xs text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
              />
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#9a9aa5]">Cor</span>
                {['#2f6fed', '#8a4bf0', '#1f9d55', '#e63946', '#ffb02e', '#ffffff'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => onChangeConfig('overlay_color', hex)}
                    aria-label={`Cor ${hex}`}
                    className={`w-5 h-5 rounded-md cursor-pointer border-2 transition-transform ${
                      config.overlay_color === hex ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => onChangeConfig('overlay_presets', [])}
                  className="ml-auto text-[11px] text-[#9a9aa5] hover:text-white underline cursor-pointer"
                >
                  Limpar todos
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Cena de espera antes da captura */}
        <div className="bg-[#15151b] rounded-xl p-3 border border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-white">Cena de espera</span>
            <label className="flex items-center gap-1.5 text-[11px] text-[#d5d5dd] cursor-pointer">
              <input
                type="checkbox"
                checked={config.waiting_enabled}
                onChange={(e) => onChangeConfig('waiting_enabled', e.target.checked)}
                className="accent-[#2f6fed] cursor-pointer"
              />
              Ligada
            </label>
          </div>
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
            Enquanto não há imagem do ecrã, a cena mostra o título e uma contagem decrescente. A
            imagem do jogo entra assim que a captura começa.
          </p>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-[#9a9aa5]">Minutos</span>
            <input
              type="number"
              min={1}
              max={120}
              value={config.waiting_minutes}
              onChange={(e) => onChangeConfig('waiting_minutes', Number(e.target.value) || 1)}
              className="w-16 bg-[#25252e] border border-white/10 rounded-md px-2 py-1 text-xs text-white focus:outline-none focus:border-[#2f6fed]"
            />
          </div>
          <input
            type="text"
            value={config.waiting_text}
            maxLength={40}
            onChange={(e) => onChangeConfig('waiting_text', e.target.value)}
            placeholder="A live começa em"
            className="w-full bg-[#25252e] border border-white/10 rounded-md px-2.5 py-1.5 text-xs text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
          />
        </div>

        <button
          type="button"
          onClick={onRefreshDevices}
          className="w-full py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Procurar dispositivos</span>
        </button>

        {/* Saída de gravação */}
        <div className="space-y-1">
          <label className="block text-sm font-bold text-white mb-1">
            Saída de gravação
          </label>
                      <div className="flex gap-1.5">
              <label className="flex items-center gap-2 text-sm text-white cursor-pointer">
                <input
                  type="radio"
                  name="output_mode"
                  checked={config.output_mode === 'live'}
                  disabled={isRunning}
                  onChange={() => onChangeConfig('output_mode', 'live')}
                  className="w-4 h-4 accent-[#2f6fed] cursor-pointer"
                />
                <span>Live (para o Facebook)</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-white cursor-pointer">
                <input
                  type="radio"
                  name="output_mode"
                  checked={config.output_mode === 'file'}
                  disabled={isRunning}
                  onChange={() => onChangeConfig('output_mode', 'file')}
                  className="w-4 h-4 accent-[#2f6fed] cursor-pointer"
                />
                <span>Ficheiro (MP4 no disco)</span>
              </label>
            </div>
            {config.output_mode === 'file' && !isRunning && (
              <p className="text-[11px] text-[#ffb02e] leading-relaxed mt-1">
                Ao clicar em Iniciar Live, o envio força Live (Facebook) mesmo com esta opção em Ficheiro.
                Para gravar o MP4, use o botão Gravar.
              </p>
            )}
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
            O botão &lsquo;● Gravar&rsquo; não precisa de Stream Key nem ligação ao Facebook. Serve
            para testar cena, overlays, webcam, microfone e alertas (F11).
          </p>
        </div>

        {/* Ficheiro de gravação */}
        <div>
          <label className="block text-sm font-bold text-white mb-1">
            Ficheiro de gravação
          </label>
          <div className="flex gap-1.5">
            <input
              type="text"
              disabled={isRunning}
              value={config.output_file}
              onChange={(e) => onChangeConfig('output_file', e.target.value)}
              placeholder="teste_stream.webm"
              className="flex-1 bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] disabled:opacity-50 focus:outline-none focus:border-[#2f6fed]"
            />
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                const base = config.output_file.trim() || 'teste_stream.webm';
                const next = base.endsWith('.webm') ? 'gravacao_live.webm' : 'teste_stream.webm';
                onChangeConfig('output_file', next);
              }}
              title="Alternar nome predefinido do ficheiro"
              className="w-10 flex items-center justify-center bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-50 rounded-md text-white cursor-pointer transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed mt-1">
            O botão &lsquo;● Gravar&rsquo; não precisa de Stream Key nem ligação ao Facebook. Serve
            para testar cena, overlays, webcam, microfone e alertas (F11).
          </p>
        </div>

        {/* Testes rápidos */}
        <div className="space-y-1.5 pt-1">
          <button
            type="button"
            disabled={controlsDisabled || uploadTesting}
            onClick={onSelfTest}
            className="w-full py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] disabled:opacity-50 text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FlaskConical className="w-4 h-4" />
            <span>{selftestRunning ? 'A testar...' : 'Testar tudo (10 s)'}</span>
          </button>

          <button
            type="button"
            disabled={controlsDisabled || uploadTesting}
            onClick={onUploadTest}
            className="w-full py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] disabled:opacity-50 text-white text-sm font-medium rounded-md flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Wifi className="w-4 h-4" />
            <span>{uploadTesting ? 'A medir...' : 'Testar upload'}</span>
          </button>
        </div>

        {/* Foto de teste da webcam */}
        <div className="pt-1 pb-2">
          <label className="block text-sm font-bold text-white mb-1.5">
            Foto de teste da webcam
          </label>
          <div className="h-[160px] bg-[#15151b] border border-white/5 rounded-xl flex items-center justify-center overflow-hidden">
            {webcamPhotoUrl ? (
              <img
                src={webcamPhotoUrl}
                alt="Foto de teste da webcam"
                className="h-full w-auto object-contain rounded"
              />
            ) : (
              <span className="text-xs text-[#9a9aa5] px-4 text-center">
                A foto aparece aqui ao iniciar a pré-visualização, live ou gravação com webcam.
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Coluna direita: Qualidade, Encoder, Controlos e Mixer */}
      <div className="bg-[#1c1c23] rounded-2xl p-4 sm:p-5 flex flex-col justify-between border border-white/5">
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-bold text-white mb-1.5">Qualidade</label>
            <select
              disabled={isRunning}
              value={config.resolution}
              onChange={(e) => onChangeConfig('resolution', e.target.value)}
              className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white disabled:opacity-60 focus:outline-none focus:border-[#2f6fed]"
            >
              {Object.keys(RESOLUTIONS).map((res) => (
                <option key={res} value={res}>
                  {res}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-bold text-white">Codificador de hardware</label>
              {encoderInUse && (
                <span className="text-[11px] text-[#8a8a95]">A usar: {encoderInUse}</span>
              )}
            </div>
            <select
              disabled={isRunning}
              value={config.encoder}
              onChange={(e) => onChangeConfig('encoder', e.target.value)}
              className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white disabled:opacity-60 focus:outline-none focus:border-[#2f6fed]"
            >
              {Object.keys(ENCODERS).map((enc) => (
                <option key={enc} value={enc}>
                  {enc}
                </option>
              ))}
            </select>
          </div>

          {/* Botões Iniciar / Gravar / Parar */}
          <div className="space-y-2 pt-2">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onStartLive}
                className="h-14 bg-[#1f9d55] hover:bg-[#25b463] disabled:opacity-45 text-white font-bold text-base rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{busy && runState === 'stopped' ? 'A iniciar...' : 'Iniciar Live'}</span>
              </button>

              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onStartRecord}
                className="h-14 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 text-white font-bold text-base rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Circle className="w-3.5 h-3.5 fill-current" />
                <span>Gravar</span>
              </button>
            </div>

            <button
              type="button"
              disabled={!isRunning || busy}
              onClick={onStop}
              className="w-full h-11 bg-[#b02a2a] hover:bg-[#c73333] disabled:opacity-40 text-white font-bold text-sm rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>
                {runState === 'recording'
                  ? 'Parar Gravação'
                  : runState === 'live'
                    ? 'Parar Live'
                    : 'Parar'}
              </span>
            </button>
            <p className="text-[11px] text-[#9a9aa5]">
              Iniciar Live envia o vídeo para o Facebook por RTMPS.
            </p>
          </div>

          {/* Caixa do Microfone */}
          <div className="bg-[#15151b] rounded-xl p-4 border border-white/5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">Microfone</span>
              <span
                className={`text-xs font-bold ${micMuted ? 'text-[#ff5a5a]' : 'text-[#38d17a]'}`}
              >
                {micMuted ? '● MUTADO' : '● ATIVO'}
              </span>
            </div>

            <button
              type="button"
              onClick={onToggleMic}
              className={`w-full h-11 rounded-lg font-semibold text-sm text-white flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                micMuted ? 'bg-[#b02a2a] hover:bg-[#c73333]' : 'bg-[#2f6fed] hover:bg-[#3a7bf0]'
              }`}
            >
              <Mic className="w-4 h-4" />
              <span>{micMuted ? 'Ativar Microfone  (F10)' : 'Mutar Microfone  (F10)'}</span>
            </button>

            <p className="text-[11px] text-[#38d17a]">
              Mute no áudio enviado: GARANTIDO (aplicado diretamente no mixer Web Audio).
            </p>
          </div>

          {/* Níveis e volumes */}
          <div className="bg-[#15151b] rounded-xl p-4 border border-white/5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">Níveis e volumes</span>
              <span
                className={`text-[11px] font-medium ${
                  runState === 'live' ? 'text-[#38d17a]' : 'text-[#8a8a95]'
                }`}
              >
                {runState === 'live' ? 'ao vivo' : 'parado'}
              </span>
            </div>

            <div className="grid grid-cols-[100px_1fr_72px] items-center gap-3">
              <span className="text-xs text-[#d5d5dd]">Microfone</span>
              <div className="space-y-1">
                <div className="h-2 w-full bg-[#24242e] rounded-full overflow-hidden">
                  <MicMeterBar liveDisplay={liveDisplay} micMuted={micMuted} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={MAX_GAIN}
                  step={0.05}
                  value={config.mic_volume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onChangeConfig('mic_volume', v);
                    onVolumeChange('mic', v);
                  }}
                  className="w-full accent-[#2f6fed] h-1.5 cursor-pointer"
                />
              </div>
              <div className="text-[10px] text-right text-[#d5d5dd] leading-tight tabular-nums">
                <div>{micPct}%</div>
                <MicLevelText liveDisplay={liveDisplay} micMuted={micMuted} />
              </div>
            </div>

            <div className="grid grid-cols-[100px_1fr_72px] items-center gap-3">
              <span className="text-xs text-[#d5d5dd]">Jogo / sistema</span>
              <div className="space-y-1">
                <div className="h-2 w-full bg-[#24242e] rounded-full overflow-hidden">
                  <GameMeterBar liveDisplay={liveDisplay} />
                </div>
                <input
                  type="range"
                  min={0}
                  max={MAX_GAIN}
                  step={0.05}
                  value={config.game_volume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    onChangeConfig('game_volume', v);
                    onVolumeChange('jogo', v);
                  }}
                  className="w-full accent-[#2f6fed] h-1.5 cursor-pointer"
                />
              </div>
              <div className="text-[10px] text-right text-[#d5d5dd] leading-tight tabular-nums">
                <div>{gamePct}%</div>
                <GameLevelText liveDisplay={liveDisplay} />
              </div>
            </div>

            <SilenceWarnings liveDisplay={liveDisplay} />
          </div>

          {/* Diagnóstico de áudio */}
          <div className="bg-[#15151b] rounded-xl p-4 border border-white/5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-white">Diagnóstico de áudio</span>
              {diag && (
                <span
                  className={`text-[11px] font-bold ${
                    diagWarnings === 0 ? 'text-[#38d17a]' : 'text-[#ffb02e]'
                  }`}
                >
                  {diagWarnings === 0 ? 'OK' : 'ATENÇÃO'}
                </span>
              )}
            </div>

            <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
              Mostra o dispositivo predefinido, a faixa de loopback e os níveis medidos em 6 s.
              Serve para apanhar o jogo sem som antes de entrar em direto.
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleRunDiagnostic()}
                disabled={diagRunning}
                className="py-2 px-3 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Volume2 className="w-4 h-4" />
                {diagRunning ? 'A medir 6 s...' : 'Diagnóstico de áudio'}
              </button>
              {diag && (
                <button
                  type="button"
                  onClick={handleExportDiagnostic}
                  className="py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Exportar resultado
                </button>
              )}
            </div>

            {diagError && (
              <p className="text-[11px] text-[#ff9a9a]">
                Não foi possível medir o áudio: {diagError}
              </p>
            )}

            {diag && (
              <pre className="max-h-56 overflow-auto rounded-md bg-[#0d0d12] border border-white/5 p-2 text-[10px] leading-relaxed text-[#c9c9d3] whitespace-pre-wrap break-words">
                {diagText}
              </pre>
            )}
          </div>
        </div>

        <p className="text-[11px] text-[#9a9aa5] pt-3">
          Atalhos (com janela focada): F9 Iniciar/Parar • F10 Microfone • F11 Alerta de teste
        </p>
      </div>
    </div>
  );
}
