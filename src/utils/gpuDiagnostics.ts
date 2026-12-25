import type { GpuInfo } from '../types/desktop';
import type { ResolutionProfile } from '../types/streamer';

// Diagnostico da GPU e do codificador do painel. Corre no Electron (com
// window.gpu) e no navegador (sem dados de GPU). Tudo so leitura.

export interface GpuResumo {
  texto: string;
  aceleracao: 'ativa' | 'parcial' | 'software' | 'desconhecida';
  aviso: string;
}

export interface GpuDiagnostico {
  info: GpuInfo | null;
  resumo: GpuResumo;
}

// Estado da aceleracao grafica do Chromium e placa usada.
export async function lerDiagnosticoGpu(): Promise<GpuDiagnostico> {
  let info: GpuInfo | null = null;
  try {
    info = (await window.gpu?.info?.()) ?? null;
  } catch {
    info = null;
  }
  if (!info) {
    return {
      info: null,
      resumo: {
        texto: 'aceleracao grafica desconhecida (sem dados do Electron)',
        aceleracao: 'desconhecida',
        aviso: '',
      },
    };
  }

  const status = (info.featureStatus || {}) as Record<string, string>;
  const composicao = String(status.gpu_compositing || 'desconhecido');
  const canvas = String(status['2d_canvas'] || 'desconhecido');
  const rasterizacao = String(status.rasterization || 'desconhecido');
  const decode = String(status.video_decode || 'desconhecido');
  const encode = String(status.video_encode || 'desconhecido');
  const ligado = (valor: string) => valor.startsWith('enabled');
  const temEstado = [composicao, canvas, rasterizacao, decode, encode].some(
    (valor) => valor !== 'desconhecido',
  );

  const placa = info.devices.find((device) => device.active) || info.devices[0] || null;
  const nomePlaca = placa
    ? placa.deviceString ||
      placa.vendorString ||
      `GPU ${placa.vendorId ?? '?'}:${placa.deviceId ?? '?'}`
    : '';
  const placaTexto = placa
    ? `${nomePlaca}${placa.driverVersion ? `, driver ${placa.driverVersion}` : ''}`
    : '';

  if (!temEstado) {
    return {
      info,
      resumo: {
        texto: `aceleracao grafica desconhecida (sem estado do Chromium)${
          placaTexto ? `; placa: ${placaTexto}` : ''
        }`,
        aceleracao: 'desconhecida',
        aviso: '',
      },
    };
  }

  const aceleracao: GpuResumo['aceleracao'] =
    ligado(composicao) && ligado(canvas)
      ? 'ativa'
      : !ligado(composicao) && !ligado(canvas)
        ? 'software'
        : 'parcial';
  const texto = `aceleracao grafica ${aceleracao} (composicao ${composicao}, canvas 2D ${canvas}, rasterizacao ${rasterizacao}, video_decode ${decode}, video_encode ${encode})${
    placaTexto ? `; placa: ${placaTexto}` : ''
  }`;
  const aviso =
    aceleracao === 'software'
      ? 'Aceleracao grafica em software: a captura, o canvas e o codificador do painel usam o CPU.'
      : '';
  return { info, resumo: { texto, aceleracao, aviso } };
}

export interface H264Diagnostico {
  suportado: boolean | null;
  texto: string;
  aviso: string;
}

interface VideoEncoderProbe {
  isConfigSupported?: (config: Record<string, unknown>) => Promise<{ supported?: boolean }>;
}

// Pergunta ao Chromium (WebCodecs) se ha H.264 com codificacao por hardware
// para o perfil escolhido. Nao codifica nada: so testa a configuracao.
export async function testarH264Hardware(profile: ResolutionProfile): Promise<H264Diagnostico> {
  const videoEncoder = (globalThis as unknown as { VideoEncoder?: VideoEncoderProbe }).VideoEncoder;
  if (!videoEncoder || typeof videoEncoder.isConfigSupported !== 'function') {
    return {
      suportado: null,
      texto: 'H.264 por hardware: indeterminado (WebCodecs indisponivel)',
      aviso: '',
    };
  }
  const codec =
    profile.height >= 1080
      ? profile.fps > 30
        ? 'avc1.64002a'
        : 'avc1.640028'
      : profile.fps > 30
        ? 'avc1.640020'
        : 'avc1.64001f';
  const detalhe = `${codec}, ${profile.width}x${profile.height} a ${profile.fps} fps, WebCodecs`;
  try {
    const resultado = await videoEncoder.isConfigSupported({
      codec,
      width: profile.width,
      height: profile.height,
      bitrate: profile.bitrate * 1000,
      framerate: profile.fps,
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'realtime',
    });
    if (resultado?.supported) {
      return {
        suportado: true,
        texto: `H.264 por hardware: sim (${detalhe})`,
        aviso: '',
      };
    }
    return {
      suportado: false,
      texto: `H.264 por hardware: nao (${detalhe})`,
      aviso: 'Sem H.264 por hardware: o codificador do painel pode usar software e gastar mais CPU.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      suportado: null,
      texto: `H.264 por hardware: indeterminado (${msg})`,
      aviso: '',
    };
  }
}

export interface CodecPainelDiagnostico {
  mime: string;
  nome: string;
  hardware: boolean | null;
  software: boolean;
  texto: string;
  aviso: string;
}

// Classifica o codec real que o MediaRecorder vai usar. VP8 e VP9 no
// Chromium sao sempre software; H.264 sem hardware tambem. O texto entra no
// log e no resumo da live.
export function classificarCodecPainel(
  mimeType: string,
  h264Suportado: boolean | null,
): CodecPainelDiagnostico {
  const mime = (mimeType || '').trim();
  const m = mime.toLowerCase();
  let nome = 'predefinido do navegador';
  let hardware: boolean | null = null;
  if (/h264|avc1/.test(m)) {
    nome = 'H.264';
    hardware = h264Suportado;
  } else if (/vp8/.test(m)) {
    nome = 'VP8';
    hardware = false;
  } else if (/vp9/.test(m)) {
    nome = 'VP9';
    hardware = false;
  } else if (/mp4/.test(m)) {
    nome = 'MP4';
    hardware = h264Suportado;
  } else if (m) {
    nome = mime;
  }
  const software =
    nome === 'VP8' ||
    nome === 'VP9' ||
    (nome === 'H.264' && hardware === false) ||
    (nome === 'MP4' && hardware === false) ||
    nome === 'predefinido do navegador';
  const hardwareTexto = software
    ? 'software'
    : hardware === true
      ? 'hardware'
      : 'hardware indeterminado';
  const texto = `${mime || 'predefinido do navegador'} (${nome}, ${hardwareTexto})`;
  let aviso = '';
  if (nome === 'VP8' || nome === 'VP9') {
    aviso = `Codificador do painel em software (${nome}): o CPU sobe e o FFmpeg tem de recodificar o video.`;
  } else if (nome === 'H.264' && hardware === false) {
    aviso =
      'Codificador do painel em software (H.264 sem hardware): o CPU sobe e o FFmpeg tem de recodificar o video.';
  } else if (nome === 'MP4' && hardware === false) {
    aviso = 'Codificador do painel em software (MP4 sem hardware): o CPU sobe.';
  } else if (nome === 'predefinido do navegador') {
    aviso = 'Codificador do painel sem codec escolhido: pode estar em software.';
  }
  return { mime, nome, hardware, software, texto, aviso };
}
