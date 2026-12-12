import type { RefObject } from 'react';
import { Bell, Monitor, Play, Square } from 'lucide-react';
import type { StreamRunState, StreamerConfig } from '../types/streamer';

interface TabPreviewProps {
  config: StreamerConfig;
  onChangeConfig: <K extends keyof StreamerConfig>(key: K, value: StreamerConfig[K]) => void;
  onWebcamToggle: (enabled: boolean) => void;
  onSelectScreen: () => void;
  onTestAlert: () => void;
  previewActive: boolean;
  previewStatus: 'Parada.' | 'A preparar a captura...' | 'A receber imagens...';
  previewCanvasRef: RefObject<HTMLCanvasElement | null>;
  runState: StreamRunState;
  selftestRunning: boolean;
  onTogglePreview: () => void;
}

export function TabPreview({
  config,
  onChangeConfig,
  onWebcamToggle,
  onSelectScreen,
  onTestAlert,
  previewActive,
  previewStatus,
  previewCanvasRef,
  runState,
  selftestRunning,
  onTogglePreview,
}: TabPreviewProps) {
  const disabled = runState !== 'stopped' || selftestRunning;

  return (
    <div className="flex flex-col h-full gap-3">
      <p className="text-xs text-[#9a9aa5] leading-relaxed">
        É a mesma composição da cena que vai para o vídeo: jogo/ecrã, webcam, overlay PNG e alerta.
        Todas as alterações de posição, tamanho ou visibilidade aparecem em tempo real.
      </p>

      <div className="flex-1 min-h-[320px] bg-[#0d0d12] border border-white/5 rounded-xl flex items-center justify-center overflow-hidden relative">
        <canvas
          ref={previewCanvasRef}
          width={720}
          height={405}
          className={`max-w-full max-h-full aspect-video object-contain ${
            previewActive ? 'block' : 'hidden'
          }`}
        />
        {!previewActive && (
          <span className="text-xs text-[#8a8a95]">Pré-visualização fechada.</span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={onTogglePreview}
            className="h-10 px-4 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 text-white text-sm font-semibold rounded-lg flex items-center gap-2 cursor-pointer transition-colors"
          >
            {previewActive ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Fechar pré-visualização</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>Abrir pré-visualização</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onSelectScreen}
            className="h-10 px-3.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Monitor className="w-4 h-4" />
            <span>Trocar Ecrã</span>
          </button>

          <button
            type="button"
            onClick={onTestAlert}
            className="h-10 px-3.5 bg-[#8a4bf0] hover:bg-[#9a5cf5] text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Bell className="w-4 h-4" />
            <span>Testar Alerta (F11)</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-1.5 text-xs text-white cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.webcam_enabled}
              onChange={(e) => {
                onChangeConfig('webcam_enabled', e.target.checked);
                onWebcamToggle(e.target.checked);
              }}
              className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
            />
            <span>Webcam</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-white cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.overlay_enabled}
              onChange={(e) => onChangeConfig('overlay_enabled', e.target.checked)}
              className="w-3.5 h-3.5 accent-[#2f6fed] cursor-pointer"
            />
            <span>Overlay PNG</span>
          </label>

          <span
            className={`text-xs font-medium ${
              previewStatus === 'A receber imagens...' ? 'text-[#38d17a]' : 'text-[#9a9aa5]'
            }`}
          >
            {previewStatus}
          </span>
        </div>
      </div>
    </div>
  );
}
