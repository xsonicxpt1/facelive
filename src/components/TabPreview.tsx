import type { RefObject } from 'react';
import { Play, Square } from 'lucide-react';
import type { StreamRunState } from '../types/streamer';

interface TabPreviewProps {
  previewActive: boolean;
  previewStatus: 'Parada.' | 'A preparar a captura...' | 'A receber imagens...';
  previewCanvasRef: RefObject<HTMLCanvasElement | null>;
  runState: StreamRunState;
  selftestRunning: boolean;
  onTogglePreview: () => void;
}

export function TabPreview({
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
        É o mesmo vídeo composto que vai para a gravação: jogo/ecrã, webcam e alerta. O áudio não
        toca na pré-visualização. Ao mudar a webcam ou a posição, as alterações refletem-se na
        imagem em tempo real.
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

      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          disabled={disabled}
          onClick={onTogglePreview}
          className="h-10 px-5 bg-[#2f6fed] hover:bg-[#3a7bf0] disabled:opacity-45 text-white text-sm font-semibold rounded-lg flex items-center gap-2 cursor-pointer transition-colors"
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

        <span
          className={`text-xs font-medium ${
            previewStatus === 'A receber imagens...' ? 'text-[#38d17a]' : 'text-[#9a9aa5]'
          }`}
        >
          {previewStatus}
        </span>
      </div>
    </div>
  );
}
