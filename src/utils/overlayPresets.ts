// Galeria de overlays desenhados na propria cena (canvas). Nao precisam de
// imagem nem de ficheiro: o programa desenha tudo em cima do jogo antes de
// gravar ou enviar para o Facebook.

export const OVERLAY_PRESETS = [
  { id: 'moldura-neon', name: 'Moldura Neon' },
  { id: 'moldura-classica', name: 'Moldura Clássica' },
  { id: 'moldura-cantos', name: 'Cantos de Mira' },
  { id: 'barra-titulo', name: 'Barra de Título' },
  { id: 'rodape-legendas', name: 'Rodapé de Legendas' },
  { id: 'ticker-topo', name: 'Ticker no Topo' },
  { id: 'cabecalho-topo', name: 'Cabeçalho no Topo' },
  { id: 'marca-agua', name: 'Marca de Água' },
  { id: 'relogio', name: 'Relógio' },
  { id: 'contagem', name: 'Contagem Inicial' },
  { id: 'cartao-pausa', name: 'Cartão Fora de Ecrã' },
  { id: 'vinheta', name: 'Vinheta' },
  { id: 'scanlines', name: 'Scanlines' },
] as const;

export type OverlayPresetId = (typeof OVERLAY_PRESETS)[number]['id'];

const IDS = new Set<string>(OVERLAY_PRESETS.map((preset) => preset.id));

export function isOverlayPresetId(value: unknown): value is OverlayPresetId {
  return typeof value === 'string' && IDS.has(value);
}

export interface OverlayDrawOptions {
  width: number;
  height: number;
  text: string;
  color: string;
}

const NOME_PADRAO = 'FB Live Streamer';
const TITULO_PADRAO = 'Transmissão de jogos';

const FUNDO = 'rgba(13, 13, 18, 0.82)';
const BRANCO = '#ffffff';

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

// Caixa arredondada: fundo, e borda opcional.
function caixa(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  raio: number,
  cor: string,
  traco: number,
  fundo: string = FUNDO,
): void {
  ctx.fillStyle = fundo;
  roundRect(ctx, x, y, w, h, raio);
  ctx.fill();
  if (traco > 0) {
    ctx.strokeStyle = cor;
    ctx.lineWidth = traco;
    roundRect(ctx, x, y, w, h, raio);
    ctx.stroke();
  }
}

// Tamanho da letra ja ajustado, por texto, largura e tamanho base. O ciclo
// de measureText so corre uma vez; os quadros seguintes reutilizam o valor.
const fonteCache = new Map<string, number>();
const FONTE_CACHE_MAX = 256;

function fonteAjustada(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontPx: number,
): number {
  const key = `${fontPx}\u0000${maxWidth}\u0000${text}`;
  const guardado = fonteCache.get(key);
  if (guardado !== undefined) {
    return guardado;
  }
  let size = fontPx;
  ctx.font = `bold ${Math.round(size)}px Arial, system-ui, sans-serif`;
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `bold ${Math.round(size)}px Arial, system-ui, sans-serif`;
  }
  const final = Math.round(size);
  if (fonteCache.size >= FONTE_CACHE_MAX) fonteCache.clear();
  fonteCache.set(key, final);
  return final;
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
  const size = fonteAjustada(ctx, text, maxWidth, fontPx);
  ctx.font = `bold ${size}px Arial, system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, maxWidth);
}

// Moldura com dois traços. O primeiro e o mais forte.
function moldura(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pad: number,
  traco: number,
  cor: string,
  raio: number,
  brilho: boolean,
): void {
  const lw = Math.max(2, traco);
  ctx.strokeStyle = cor;
  ctx.lineWidth = lw;
  if (brilho) {
    ctx.shadowColor = cor;
    ctx.shadowBlur = w * 0.02;
  }
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, raio);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(1, lw / 2);
  roundRect(ctx, pad * 2, pad * 2, w - pad * 4, h - pad * 4, raio * 0.8);
  ctx.stroke();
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
      moldura(ctx, w, h, w * 0.012, w * 0.0045, color, w * 0.012, true);
      break;
    }

    case 'moldura-classica': {
      moldura(ctx, w, h, w * 0.01, w * 0.003, BRANCO, 0, false);
      break;
    }

    case 'moldura-cantos': {
      const pad = w * 0.02;
      const len = w * 0.09;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(3, w * 0.006);
      const cantos: Array<[number, number, number, number]> = [
        [pad, pad, 1, 1],
        [w - pad, pad, -1, 1],
        [pad, h - pad, 1, -1],
        [w - pad, h - pad, -1, -1],
      ];
      for (const [x, y, dx, dy] of cantos) {
        ctx.beginPath();
        ctx.moveTo(x + dx * len, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * len);
        ctx.stroke();
      }
      break;
    }

    case 'barra-titulo': {
      const bw = w * 0.55;
      const bh = h * 0.11;
      const x = w * 0.06;
      const y = h - bh - h * 0.09;
      caixa(ctx, x, y, bw, bh, w * 0.006, color, 0);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, Math.max(4, w * 0.008), bh);
      ctx.fillStyle = BRANCO;
      drawFitText(
        ctx,
        text || TITULO_PADRAO,
        x + w * 0.028,
        y + bh / 2,
        bw - w * 0.05,
        h * 0.045,
      );
      break;
    }

    case 'rodape-legendas': {
      const bh = h * 0.13;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(0, h - bh, w, bh);
      ctx.fillStyle = color;
      ctx.fillRect(0, h - bh, w, Math.max(3, h * 0.004));
      ctx.fillStyle = BRANCO;
      drawFitText(ctx, text || TITULO_PADRAO, w / 2, h - bh / 2, w * 0.9, h * 0.05, 'center');
      break;
    }

    case 'ticker-topo': {
      const bh = h * 0.075;
      ctx.fillStyle = 'rgba(13, 13, 18, 0.85)';
      ctx.fillRect(0, 0, w, bh);
      ctx.fillStyle = color;
      ctx.fillRect(0, bh - Math.max(3, h * 0.006), w, Math.max(3, h * 0.006));
      ctx.fillStyle = BRANCO;
      drawFitText(
        ctx,
        text || NOME_PADRAO,
        w / 2,
        bh / 2 - h * 0.003,
        w * 0.92,
        h * 0.035,
        'center',
      );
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
      ctx.fillStyle = BRANCO;
      drawFitText(ctx, text || NOME_PADRAO, w * 0.055, bh * 0.52, w * 0.8, h * 0.045);
      break;
    }

    case 'marca-agua': {
      ctx.globalAlpha = 0.8;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = w * 0.008;
      ctx.fillStyle = BRANCO;
      drawFitText(ctx, text || NOME_PADRAO, w * 0.96, h * 0.94, w * 0.6, h * 0.035, 'right');
      break;
    }

    case 'relogio': {
      const data = new Date();
      const label = `${String(data.getHours()).padStart(2, '0')}:${String(
        data.getMinutes(),
      ).padStart(2, '0')}`;
      const bw = w * 0.13;
      const bh = h * 0.07;
      const x = w - bw - w * 0.03;
      const y = h * 0.03;
      caixa(ctx, x, y, bw, bh, bh * 0.4, color, Math.max(2, h * 0.003), 'rgba(13, 13, 18, 0.78)');
      ctx.fillStyle = BRANCO;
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
      caixa(ctx, x, y, bw, bh, bh / 2, color, Math.max(2, h * 0.004));
      ctx.beginPath();
      ctx.arc(x + bh * 0.55, y + bh / 2, bh * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = BRANCO;
      drawFitText(ctx, label, x + bw / 2 + bh * 0.25, y + bh / 2, bw - bh * 1.1, h * 0.032, 'center');
      break;
    }

    case 'cartao-pausa': {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fillRect(0, 0, w, h);
      const bw = w * 0.62;
      const bh = h * 0.3;
      const x = (w - bw) / 2;
      const y = (h - bh) / 2;
      caixa(ctx, x, y, bw, bh, w * 0.012, color, Math.max(3, w * 0.004), 'rgba(17, 17, 22, 0.94)');
      ctx.fillStyle = BRANCO;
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
  }
  ctx.restore();
}

// Overlays que mudam com o tempo (o relogio muda a cada minuto). Os outros
// ficam fixos para um dado tamanho, texto e cor e vao para uma camada em
// cache, desenhada uma vez. Assim brilho (shadowBlur), gradientes, scanlines
// e texto deixam de ser redesenhados em cada quadro.
const OVERLAY_DINAMICOS = new Set<OverlayPresetId>(['relogio']);
const camadasCache = new Map<string, HTMLCanvasElement>();
const CAMADAS_CACHE_MAX = 3;

function obterCamada(
  ids: readonly OverlayPresetId[],
  opts: OverlayDrawOptions,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cor = opts.color || '#2f6fed';
  const key = `${opts.width}x${opts.height}\u0000${cor}\u0000${opts.text}\u0000${ids.join(',')}`;
  const guardada = camadasCache.get(key);
  if (guardada) return guardada;

  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const c = canvas.getContext('2d');
  if (!c) return null;
  for (const id of ids) {
    try {
      drawOverlayPreset(c, id, opts);
    } catch {
      // Um overlay com erro nao pode parar os outros.
    }
  }
  if (camadasCache.size >= CAMADAS_CACHE_MAX) {
    const maisAntiga = camadasCache.keys().next().value;
    if (maisAntiga !== undefined) camadasCache.delete(maisAntiga);
  }
  camadasCache.set(key, canvas);
  return canvas;
}

// Desenha todos os overlays ligados pela ordem pedida. Os blocos seguidos de
// overlays estaticos saem de uma camada em cache; os dinamicos sao desenhados
// na hora. A ordem e o aspeto ficam iguais ao desenho direto.
export function drawOverlayPresets(
  ctx: CanvasRenderingContext2D,
  ids: readonly OverlayPresetId[],
  opts: OverlayDrawOptions,
): void {
  let inicio = 0;
  while (inicio < ids.length) {
    const dinamico = OVERLAY_DINAMICOS.has(ids[inicio]);
    let fim = inicio + 1;
    while (fim < ids.length && OVERLAY_DINAMICOS.has(ids[fim]) === dinamico) fim += 1;
    const bloco = ids.slice(inicio, fim);
    if (dinamico) {
      for (const id of bloco) {
        try {
          drawOverlayPreset(ctx, id, opts);
        } catch {
          // Um overlay com erro nao pode parar a composicao da cena.
        }
      }
    } else {
      const camada = obterCamada(bloco, opts);
      if (camada) {
        ctx.save();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(camada, 0, 0);
        ctx.restore();
      } else {
        for (const id of bloco) {
          try {
            drawOverlayPreset(ctx, id, opts);
          } catch {
            // Um overlay com erro nao pode parar a composicao da cena.
          }
        }
      }
    }
    inicio = fim;
  }
}
