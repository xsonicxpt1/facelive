// Galeria de overlays desenhados na propria cena (canvas). Nao precisam de
// imagem nem de ficheiro: o programa desenha tudo em cima do jogo antes de
// gravar ou enviar para o Facebook.

export const OVERLAY_PRESETS = [
  { id: 'moldura-neon', name: 'Moldura Neon', hint: 'Moldura com brilho à volta do ecrã' },
  { id: 'moldura-classica', name: 'Moldura Clássica', hint: 'Moldura branca fina e dupla' },
  { id: 'moldura-cantos', name: 'Cantos de Mira', hint: 'Quatro cantos, estilo mira de jogo' },
  { id: 'barra-titulo', name: 'Barra de Título', hint: 'Barra no canto inferior esquerdo com o título' },
  { id: 'rodape-legendas', name: 'Rodapé de Legendas', hint: 'Faixa escura no fundo com texto centrado' },
  { id: 'ticker-topo', name: 'Ticker no Topo', hint: 'Faixa no topo com texto em destaque' },
  { id: 'cabecalho-topo', name: 'Cabeçalho no Topo', hint: 'Barra no topo com o nome do canal' },
  { id: 'marca-agua', name: 'Marca de Água', hint: 'Texto discreto no canto inferior direito' },
  { id: 'relogio', name: 'Relógio', hint: 'Hora atual no canto superior direito' },
  { id: 'contagem', name: 'Contagem Inicial', hint: 'Aviso no topo: a live vai começar' },
  { id: 'cartao-pausa', name: 'Cartão Fora de Ecrã', hint: 'Ecrã escurecido com aviso ao centro' },
  { id: 'vinheta', name: 'Vinheta', hint: 'Escurece as bordas da imagem' },
  { id: 'scanlines', name: 'Scanlines', hint: 'Linhas finas, estilo retro' },
] as const;

export type OverlayPresetId = (typeof OVERLAY_PRESETS)[number]['id'];

export function isOverlayPresetId(value: unknown): value is OverlayPresetId {
  return OVERLAY_PRESETS.some((preset) => preset.id === value);
}

export interface OverlayDrawOptions {
  width: number;
  height: number;
  text: string;
  color: string;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// Texto de uma linha, encolhido se nao couber na largura pedida.
function drawFitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontPx: number,
  align: CanvasTextAlign = 'left',
): void {
  let size = fontPx;
  ctx.font = `bold ${Math.round(size)}px Arial, system-ui, sans-serif`;
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `bold ${Math.round(size)}px Arial, system-ui, sans-serif`;
  }
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, maxWidth);
}

function clockText(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

// Desenha um overlay da galeria. Cada overlay e independente: podem estar
// varios ligados ao mesmo tempo.
export function drawOverlayPreset(
  ctx: CanvasRenderingContext2D,
  id: OverlayPresetId,
  opts: OverlayDrawOptions,
): void {
  const w = opts.width;
  const h = opts.height;
  const color = opts.color || '#2f6fed';
  const text = opts.text.trim();

  ctx.save();
  switch (id) {
    case 'moldura-neon': {
      const pad = w * 0.012;
      const lw = Math.max(2, w * 0.0045);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.shadowColor = color;
      ctx.shadowBlur = w * 0.02;
      roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, w * 0.012);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = Math.max(1, lw / 2);
      roundRect(ctx, pad * 2, pad * 2, w - pad * 4, h - pad * 4, w * 0.01);
      ctx.stroke();
      break;
    }

    case 'moldura-classica': {
      const pad = w * 0.01;
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(3, w * 0.003);
      ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = Math.max(1, w * 0.001);
      ctx.strokeRect(pad * 1.8, pad * 1.8, w - pad * 3.6, h - pad * 3.6);
      break;
    }

    case 'moldura-cantos': {
      const pad = w * 0.02;
      const len = w * 0.09;
      const lw = Math.max(3, w * 0.006);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = 'butt';
      const corners: Array<[number, number, number, number]> = [
        [pad, pad, 1, 1],
        [w - pad, pad, -1, 1],
        [pad, h - pad, 1, -1],
        [w - pad, h - pad, -1, -1],
      ];
      for (const [x, y, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(x + dx * len, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * len);
        ctx.stroke();
      }
      break;
    }

    case 'barra-titulo': {
      const bw = Math.min(w * 0.55, w * 0.9);
      const bh = h * 0.11;
      const x = w * 0.06;
      const y = h - bh - h * 0.09;
      ctx.fillStyle = 'rgba(13, 13, 18, 0.82)';
      roundRect(ctx, x, y, bw, bh, w * 0.006);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillRect(x, y, Math.max(4, w * 0.008), bh);
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, text || 'Transmissão de jogos', x + w * 0.028, y + bh / 2, bw - w * 0.05, h * 0.045);
      break;
    }

    case 'rodape-legendas': {
      const bh = h * 0.13;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(0, h - bh, w, bh);
      ctx.fillStyle = color;
      ctx.fillRect(0, h - bh, w, Math.max(3, h * 0.004));
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, text || 'Transmissão de jogos', w / 2, h - bh / 2, w - w * 0.1, h * 0.05, 'center');
      break;
    }

    case 'ticker-topo': {
      const bh = h * 0.075;
      ctx.fillStyle = 'rgba(13, 13, 18, 0.85)';
      ctx.fillRect(0, 0, w, bh);
      ctx.fillStyle = color;
      ctx.fillRect(0, bh - Math.max(3, h * 0.006), w, Math.max(3, h * 0.006));
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, text || 'FB Live Streamer', w / 2, bh / 2 - h * 0.003, w - w * 0.08, h * 0.035, 'center');
      break;
    }

    case 'cabecalho-topo': {
      const bh = h * 0.1;
      const grad = ctx.createLinearGradient(0, 0, 0, bh);
      grad.addColorStop(0, 'rgba(13, 13, 18, 0.9)');
      grad.addColorStop(1, 'rgba(13, 13, 18, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, bh);
      ctx.fillStyle = color;
      roundRect(ctx, w * 0.03, bh * 0.3, Math.max(6, w * 0.01), bh * 0.45, w * 0.004);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, text || 'FB Live Streamer', w * 0.055, bh * 0.52, w * 0.8, h * 0.045);
      break;
    }

    case 'marca-agua': {
      ctx.globalAlpha = 0.8;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = w * 0.008;
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, text || 'FB Live Streamer', w - w * 0.04, h - h * 0.06, w * 0.6, h * 0.035, 'right');
      break;
    }

    case 'relogio': {
      const label = clockText();
      const bw = w * 0.13;
      const bh = h * 0.07;
      const x = w - bw - w * 0.03;
      const y = h * 0.03;
      ctx.fillStyle = 'rgba(13, 13, 18, 0.78)';
      roundRect(ctx, x, y, bw, bh, bh * 0.4);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, h * 0.003);
      roundRect(ctx, x, y, bw, bh, bh * 0.4);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, label, x + bw / 2, y + bh / 2, bw - w * 0.02, h * 0.038, 'center');
      break;
    }

    case 'contagem': {
      const label = text || 'A começar em breve';
      ctx.font = `bold ${Math.round(h * 0.032)}px Arial, system-ui, sans-serif`;
      const bw = Math.min(w * 0.5, ctx.measureText(label).width + w * 0.06);
      const bh = h * 0.075;
      const x = (w - bw) / 2;
      const y = h * 0.045;
      ctx.fillStyle = 'rgba(13, 13, 18, 0.82)';
      roundRect(ctx, x, y, bw, bh, bh / 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, h * 0.004);
      roundRect(ctx, x, y, bw, bh, bh / 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + bh * 0.55, y + bh / 2, bh * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, label, x + bw / 2 + bh * 0.25, y + bh / 2, bw - bh * 1.1, h * 0.032, 'center');
      break;
    }

    case 'cartao-pausa': {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fillRect(0, 0, w, h);
      const bw = Math.min(w * 0.62, w * 0.9);
      const bh = h * 0.3;
      const x = (w - bw) / 2;
      const y = (h - bh) / 2;
      ctx.fillStyle = 'rgba(17, 17, 22, 0.94)';
      roundRect(ctx, x, y, bw, bh, w * 0.012);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, w * 0.004);
      roundRect(ctx, x, y, bw, bh, w * 0.012);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      drawFitText(ctx, 'Volto já', w / 2, y + bh * 0.38, bw - w * 0.06, h * 0.07, 'center');
      ctx.fillStyle = '#c9c9d3';
      drawFitText(ctx, text || 'Pausa curta', w / 2, y + bh * 0.7, bw - w * 0.08, h * 0.035, 'center');
      break;
    }

    case 'vinheta': {
      const grad = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.32,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.72,
      );
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.6)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      break;
    }

    case 'scanlines': {
      const step = Math.max(4, Math.round(h / 180));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.07)';
      for (let y = 0; y < h; y += step) {
        ctx.fillRect(0, y, w, Math.max(1, step / 2));
      }
      break;
    }

    default:
      break;
  }
  ctx.restore();
}
