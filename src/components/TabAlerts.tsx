import { useRef, useState } from 'react';
import { Bell, Eye, EyeOff, Music, Volume2, RotateCcw } from 'lucide-react';
import {
  DEFAULT_ALERT_SOUND_LABEL,
  type ApiMonitorStatus,
  type StreamerConfig,
} from '../types/streamer';
import { formatAge } from '../utils/streamHelpers';

interface TabAlertsProps {
  config: StreamerConfig;
  onChangeConfig: <K extends keyof StreamerConfig>(key: K, value: StreamerConfig[K]) => void;
  onSelectSoundFile: (file: File | null) => void;
  onPreviewSound: () => void;
  onTestAlert: () => void;
  apiStatus: ApiMonitorStatus;
}

interface SubProps {
  config: StreamerConfig;
  onChangeConfig: <K extends keyof StreamerConfig>(key: K, value: StreamerConfig[K]) => void;
}

// Os quatro tipos de alerta que vem da Graph API.
const TIPOS_ALERTA = [
  { chave: 'alert_followers', texto: 'Novos Seguidores (Followers)' },
  { chave: 'alert_supporters', texto: 'Subscrições / Apoiantes (Supporters)' },
  { chave: 'alert_stars', texto: 'Estrelas (Facebook Stars)' },
  { chave: 'alert_engagement', texto: 'Partilhas (Shares) e Gostos/Reações (Likes)' },
] as const;

// Texto e cor da linha de estado da Graph API.
function descreveApi(status: ApiMonitorStatus, now: number): { text: string; color: string } {
  if (status.tokenError) {
    return {
      text: 'API: token inválido ou expirado. Gere um token novo no Graph API Explorer.',
      color: 'text-[#ff5a5a]',
    };
  }
  if (!status.running) {
    return {
      text: status.lastOkAt
        ? `API: parada. Última leitura OK há ${formatAge((now - status.lastOkAt) / 1000)}.`
        : 'API: parada.',
      color: 'text-[#9a9aa5]',
    };
  }
  if (!status.lastOkAt) {
    return {
      text: status.lastError
        ? 'API: sem leitura OK. Veja a consola.'
        : 'API: à espera da primeira leitura...',
      color: 'text-[#ffb02e]',
    };
  }
  const ageSec = (now - status.lastOkAt) / 1000;
  return ageSec <= 15
    ? { text: `API: OK — última leitura há ${formatAge(ageSec)}.`, color: 'text-[#38d17a]' }
    : {
        text: `API: sem leitura recente (última há ${formatAge(ageSec)}).`,
        color: 'text-[#ffb02e]',
      };
}

// Modo predefinido: so com Stream Key, sem API do Facebook.
function ModoStreamKey({ onEnable }: { onEnable: () => void }) {
  return (
    <div className="bg-[#15151b] rounded-xl p-4 border border-white/5 space-y-3">
      <div className="text-sm font-bold text-white">Modo Stream Key (sem Access Token)</div>
      <p className="text-xs text-[#d5d5dd] leading-relaxed">
        Neste modo a app não usa a API do Facebook. Não precisa de Access Token, nem de Live Video
        ID, nem de permissões da Meta.
      </p>
      <ol className="text-xs text-[#9a9aa5] leading-relaxed list-decimal pl-4 space-y-1">
        <li>Crie a live no Live Producer do Facebook.</li>
        <li>Copie a Stream Key.</li>
        <li>Cole no separador Transmissão e clique em Iniciar Live.</li>
      </ol>
      <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
        Fica sem as estatísticas e sem os alertas automáticos de seguidores, estrelas e partilhas. O
        alerta de teste (F11) continua a funcionar.
      </p>
      <button
        type="button"
        onClick={onEnable}
        className="w-full py-2 px-3 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
      >
        Ligar API do Facebook (com Access Token)
      </button>
    </div>
  );
}

export function TabAlerts({
  config,
  onChangeConfig,
  onSelectSoundFile,
  onPreviewSound,
  onTestAlert,
  apiStatus,
}: TabAlertsProps) {
  const [showToken, setShowToken] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const api = descreveApi(apiStatus, Date.now());

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 h-full">
      {/* Coluna esquerda: Graph API & tipos de alerta */}
      <div className="space-y-3">
        {config.api_advanced ? (
          <>
            <div>
              <label className="block text-sm font-bold text-white mb-1">
                Facebook Access Token
              </label>
              <div className="flex gap-1.5">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={config.access_token}
                  onChange={(e) => onChangeConfig('access_token', e.target.value)}
                  placeholder="EAA..."
                  className="flex-1 bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((s) => !s)}
                  className="w-10 flex items-center justify-center bg-[#2f6fed] hover:bg-[#3a7bf0] rounded-md text-white cursor-pointer transition-colors"
                  title={showToken ? 'Ocultar token' : 'Mostrar token'}
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-white mb-1">Live Video ID</label>
              <input
                type="text"
                value={config.live_video_id}
                onChange={(e) => onChangeConfig('live_video_id', e.target.value)}
                placeholder="Preenchido ao criar a live"
                className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-white mb-1">Page ID (opcional)</label>
              <input
                type="text"
                value={config.page_id}
                onChange={(e) => onChangeConfig('page_id', e.target.value)}
                placeholder="Detetado automaticamente se vazio"
                className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none focus:border-[#2f6fed]"
              />
            </div>

            <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
              Obtenha o token em developers.facebook.com/tools/explorer
              <br />
              Perfil: publish_video. Página: pages_manage_posts e pages_read_engagement.
              <br />
              Alertas: pages_read_user_content e read_insights. Para uma Página, use um token de
              Página.
            </p>

            <div className="pt-2 space-y-2">
              <div className="text-sm font-bold text-white">Tipos de alerta</div>
              {TIPOS_ALERTA.map((tipo) => (
                <label
                  key={tipo.chave}
                  className="flex items-center gap-2.5 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={config[tipo.chave]}
                    onChange={(e) => onChangeConfig(tipo.chave, e.target.checked)}
                    className="w-4 h-4 accent-[#2f6fed] cursor-pointer"
                  />
                  <span className="text-sm text-white">{tipo.texto}</span>
                </label>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onChangeConfig('api_advanced', false)}
              className="w-full py-2 px-3 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md cursor-pointer transition-colors"
            >
              Desligar API do Facebook (voltar ao modo Stream Key)
            </button>
          </>
        ) : (
          <ModoStreamKey onEnable={() => onChangeConfig('api_advanced', true)} />
        )}
      </div>

      {/* Coluna direita: som, banner e teste */}
      <div className="bg-[#1c1c23] rounded-2xl p-4 sm:p-5 border border-white/5 space-y-4">
        <SomDoAlerta
          config={config}
          onSelectSoundFile={onSelectSoundFile}
          onPreviewSound={onPreviewSound}
          fileInputRef={fileInputRef}
        />

        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={config.alert_sound_enabled}
            onChange={(e) => onChangeConfig('alert_sound_enabled', e.target.checked)}
            className="w-4 h-4 accent-[#2f6fed] cursor-pointer"
          />
          <span className="text-sm text-white">Reproduzir som nos alertas</span>
        </label>

        <BannerAoVivo config={config} onChangeConfig={onChangeConfig} />

        <button
          type="button"
          onClick={onTestAlert}
          className="w-full h-12 bg-[#8a4bf0] hover:bg-[#9a5cf5] text-white font-bold text-sm rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Bell className="w-4 h-4" />
          <span>Testar Alerta  (F11)</span>
        </button>

        {config.api_advanced ? (
          <>
            <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
              A monitorização usa a Graph API a cada 3 segundos e evita duplicados com IDs guardados
              em memória. Stars e Apoiantes dependem das permissões do token; se a Meta recusar, o
              programa deteta as estrelas nos comentários da live.
            </p>
            <p className={`text-xs font-bold ${api.color}`}>{api.text}</p>
          </>
        ) : (
          <p className="text-[11px] text-[#9a9aa5] leading-relaxed">
            Modo Stream Key: sem monitorização da Graph API. O som e o banner continuam a funcionar
            no alerta de teste.
          </p>
        )}
      </div>
    </div>
  );
}

interface SomDoAlertaProps {
  config: StreamerConfig;
  onSelectSoundFile: (file: File | null) => void;
  onPreviewSound: () => void;
  fileInputRef: { current: HTMLInputElement | null };
}

function SomDoAlerta({
  config,
  onSelectSoundFile,
  onPreviewSound,
  fileInputRef,
}: SomDoAlertaProps) {
  return (
    <div>
      <label className="block text-sm font-bold text-white mb-1.5">Som do alerta</label>
      <input
        type="text"
        readOnly
        value={config.alert_sound || DEFAULT_ALERT_SOUND_LABEL}
        placeholder={DEFAULT_ALERT_SOUND_LABEL}
        className="w-full bg-[#25252e] border border-white/10 rounded-md px-3 py-2 text-sm text-white placeholder-[#767684] focus:outline-none"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.wav,.ogg,audio/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] || null;
          if (file) {
            onSelectSoundFile(file);
          }
        }}
      />
      <div className="flex flex-wrap gap-2 mt-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="px-4 py-1.5 bg-[#2f6fed] hover:bg-[#3a7bf0] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Music className="w-3.5 h-3.5" />
          <span>Escolher .mp3/.wav</span>
        </button>
        <button
          type="button"
          onClick={onPreviewSound}
          className="px-3 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>Ouvir</span>
        </button>
        {config.alert_sound !== DEFAULT_ALERT_SOUND_LABEL && (
          <button
            type="button"
            onClick={() => {
              onSelectSoundFile(null);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
            className="px-3 py-1.5 bg-[#33333d] hover:bg-[#3d3d49] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Repor padrão</span>
          </button>
        )}
      </div>
    </div>
  );
}

// Posicao, cor e aviso do banner que aparece no video.
function BannerAoVivo({ config, onChangeConfig }: SubProps) {
  return (
    <>
      <label className="flex items-start gap-2.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={config.alert_banner_enabled !== false}
          onChange={(e) => onChangeConfig('alert_banner_enabled', e.target.checked)}
          className="mt-0.5 w-4 h-4 accent-[#2f6fed] cursor-pointer"
        />
        <span className="text-sm text-white">
          Mostrar alertas no vídeo
          <span className="block text-[11px] text-[#9a9aa5] leading-relaxed mt-0.5">
            O banner entra na live, na gravação e na pré-visualização. Ligado, a cena usa o canvas; desligado,
            a cena só de ecrã pode seguir sem canvas (mais leve) e o alerta fica só na janela do
            programa.
          </span>
        </span>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-[#d5d5dd] mb-1">
            Posição no vídeo
          </label>
          <select
            value={config.alert_position}
            onChange={(e) =>
              onChangeConfig('alert_position', e.target.value as 'Topo Centro' | 'Fundo Centro')
            }
            className="w-full bg-[#25252e] border border-white/10 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#2f6fed]"
          >
            <option value="Topo Centro">Topo Centro</option>
            <option value="Fundo Centro">Fundo Centro</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#d5d5dd] mb-1">
            Cor da borda do banner
          </label>
          <div className="flex items-center gap-2">
            {['#2f6fed', '#8a4bf0', '#1f9d55', '#e63946', '#ffb02e'].map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onChangeConfig('alert_color', hex)}
                aria-label={`Cor ${hex}`}
                className={`w-6 h-6 rounded-md cursor-pointer border-2 transition-transform ${
                  config.alert_color === hex ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>
      </div>

      <p className="text-[11px] text-[#9a9aa5]">
        Com a opção ligada, o banner entra na imagem durante 5 segundos. Vários alertas seguidos
        aparecem um a um, sem se perderem.
      </p>
    </>
  );
}
