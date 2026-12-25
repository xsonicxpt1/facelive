const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  net,
  powerSaveBlocker,
  safeStorage,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const os = require('node:os');

// ---- Log em ficheiro ----
// Tudo o que aparece na consola da app fica tambem num ficheiro, para enviar
// quando uma live falha, sem copiar a consola a mao.
let ficheiroLogAtual = '';

function doisDigitos(valor) {
  return String(valor).padStart(2, '0');
}

function dataDeHoje(data = new Date()) {
  return `${data.getFullYear()}-${doisDigitos(data.getMonth() + 1)}-${doisDigitos(data.getDate())}`;
}

function horaAgora(data = new Date()) {
  return `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}:${doisDigitos(data.getSeconds())}`;
}

// %APPDATA%\FB Live Streamer\logs no Windows.
function pastaDeLogs() {
  try {
    return app.getPath('logs');
  } catch {
    return path.join(app.getPath('userData'), 'logs');
  }
}

function tamanhoDoFicheiro(ficheiro) {
  try {
    return fs.statSync(ficheiro).size;
  } catch {
    return 0;
  }
}

// Um ficheiro por dia. Se passar de 5 MB, continua com -2, -3...
function ficheiroLogDeHoje() {
  const base = `fblive-${dataDeHoje()}`;
  let ficheiro = path.join(pastaDeLogs(), `${base}.log`);
  let parte = 1;
  while (tamanhoDoFicheiro(ficheiro) >= 5 * 1024 * 1024) {
    parte += 1;
    ficheiro = path.join(pastaDeLogs(), `${base}-${parte}.log`);
  }
  ficheiroLogAtual = ficheiro;
  return ficheiro;
}

function escreverLog(linha) {
  try {
    fs.mkdirSync(pastaDeLogs(), { recursive: true });
    fs.appendFileSync(ficheiroLogDeHoje(), `${linha}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

// Texto igual ao da consola: erros com a pilha, objetos em JSON.
function textoDoLog(args) {
  return args
    .map((valor) => {
      if (typeof valor === 'string') return valor;
      if (valor instanceof Error) return valor.stack || valor.message;
      try {
        return JSON.stringify(valor);
      } catch {
        return String(valor);
      }
    })
    .join(' ');
}

// Linhas que o painel tambem escreve, com mais detalhe, ficam so na consola
// do processo principal. Assim o ficheiro de log nao tem duplicados.
let espelhoSuspenso = 0;

function logSoNaConsola(...args) {
  espelhoSuspenso += 1;
  try {
    console.log(...args);
  } finally {
    espelhoSuspenso -= 1;
  }
}

// O processo principal tambem escreve mensagens (por exemplo [UPDATE]).
// Copiam-se para o ficheiro sem mudar o que sai para a consola.
function instalarEspelhoDosLogs() {
  for (const metodo of ['log', 'error', 'warn']) {
    const original = console[metodo].bind(console);
    console[metodo] = (...args) => {
      original(...args);
      if (espelhoSuspenso > 0) return;
      escreverLog(`${dataDeHoje()} ${horaAgora()} [MAIN] ${textoDoLog(args)}`);
    };
  }
}

instalarEspelhoDosLogs();

process.env.ELECTRON = '1';
process.env.NODE_ENV = 'production';

const PORT = Number(process.env.PORT || 3210);
const APP_URL = `http://127.0.0.1:${PORT}`;
process.env.PORT = String(PORT);

// Fonte escolhida no painel. O handler do getDisplayMedia usa esta fonte.
let pendingDisplaySource = null;

function waitForServer(timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`${APP_URL}/api/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(1000, () => req.destroy());
    };
    const retry = () => {
      if (Date.now() - started >= timeoutMs) {
        reject(new Error('O servidor local nao iniciou a tempo.'));
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

// Lista ecras e janelas com miniatura e icone. A janela do proprio programa
// fica de fora para nao aparecer na lista.
async function listCaptureSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true,
  });

  return sources
    .filter((source) => source.name !== 'FB Live Streamer')
    .map((source) => {
      const isScreen = source.id.startsWith('screen:');
      return {
        id: source.id,
        name: source.name || (isScreen ? 'Ecra' : 'Janela sem titulo'),
        kind: isScreen ? 'screen' : 'window',
        thumbnail: source.thumbnail && !source.thumbnail.isEmpty() ? source.thumbnail.toDataURL() : '',
        appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
      };
    });
}

// Chaves da live (Stream Key e Access Token) ficam cifradas com o
// armazenamento seguro do Windows (DPAPI), em userData/secrets.bin.
function secretsFile() {
  return path.join(app.getPath('userData'), 'secrets.bin');
}

function emptySecrets() {
  return { stream_key: '', access_token: '', update_token: '' };
}

// Le tudo o que esta no ficheiro cifrado, incluindo o token das atualizacoes.
function readSecretsData() {
  if (!safeStorage.isEncryptionAvailable()) {
    return emptySecrets();
  }
  let raw = '';
  try {
    raw = fs.readFileSync(secretsFile(), 'utf8').trim();
  } catch {
    return emptySecrets();
  }
  if (!raw) return emptySecrets();
  try {
    const parsed = JSON.parse(safeStorage.decryptString(Buffer.from(raw, 'base64')));
    return {
      stream_key: typeof parsed.stream_key === 'string' ? parsed.stream_key : '',
      access_token: typeof parsed.access_token === 'string' ? parsed.access_token : '',
      update_token: typeof parsed.update_token === 'string' ? parsed.update_token : '',
    };
  } catch {
    // Ficheiro de outra conta ou de outra maquina: ignora, nao rebenta.
    return emptySecrets();
  }
}

function readSecrets() {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, ...emptySecrets() };
  }
  // A janela nao precisa do token das atualizacoes.
  const { update_token: _ignore, ...rest } = readSecretsData();
  return { ok: true, ...rest };
}

function writeSecrets(payload) {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false };
  }
  const atual = readSecretsData();
  const data = {
    stream_key: typeof payload?.stream_key === 'string' ? payload.stream_key : '',
    access_token: typeof payload?.access_token === 'string' ? payload.access_token : '',
    // O token das atualizacoes so muda quando e pedido de proposito.
    update_token:
      typeof payload?.update_token === 'string' ? payload.update_token : atual.update_token,
  };
  try {
    const encrypted = safeStorage.encryptString(JSON.stringify(data)).toString('base64');
    const file = secretsFile();
    const tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, encrypted, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (error) {
    console.error('Falha ao guardar as chaves no armazenamento seguro.', error);
    return { ok: false };
  }
}

function registerSecretsIpc() {
  ipcMain.handle('secrets:available', () => safeStorage.isEncryptionAvailable());
  ipcMain.handle('secrets:load', () => readSecrets());
  ipcMain.handle('secrets:save', (_event, payload) => writeSecrets(payload));
}

// Consola do painel e ficheiro de log: a janela envia cada linha e o botao
// "Abrir pasta do log" abre a pasta no Explorador do Windows.
function registerLogIpc() {
  ipcMain.handle('logs:append', (_event, entrada) => {
    if (!entrada || typeof entrada !== 'object') return false;
    const mensagem = String(entrada.message || '').trim();
    if (!mensagem) return false;
    const nivel = String(entrada.level || 'info').toUpperCase().slice(0, 7);
    return escreverLog(`${dataDeHoje()} ${horaAgora()} [${nivel}] ${mensagem}`);
  });

  ipcMain.handle('logs:abrir-pasta', async () => {
    const pasta = pastaDeLogs();
    try {
      fs.mkdirSync(pasta, { recursive: true });
      const erro = await shell.openPath(pasta);
      return { ok: !erro, path: pasta, error: erro || '' };
    } catch (error) {
      return { ok: false, path: pasta, error: (error && error.message) || 'falha' };
    }
  });

  // Botao "Copiar consola": o texto vem do painel e vai para a area de
  // transferencia do Windows.
  ipcMain.handle('logs:copiar', (_event, texto) => {
    try {
      clipboard.writeText(String(texto ?? ''));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error && error.message) || 'falha' };
    }
  });

  ipcMain.handle('logs:ficheiro', () => {
    const pasta = pastaDeLogs();
    const deHoje = path.basename(ficheiroLogAtual || '').startsWith(`fblive-${dataDeHoje()}`);
    return {
      folder: pasta,
      file: deHoje ? ficheiroLogAtual : path.join(pasta, `fblive-${dataDeHoje()}.log`),
    };
  });
}

function registerMetricsIpc() {
  ipcMain.handle('metrics:cpu:start', () => {
    iniciarAmostragemCpu();
    return true;
  });
  ipcMain.handle('metrics:cpu:stop', () => pararAmostragemCpu());
}

// Diagnostico de GPU: estado da aceleracao grafica do Chromium e placa usada.
// Serve para o log e o resumo da live.
async function gpuDiagnostics() {
  let featureStatus = {};
  try {
    featureStatus = app.getGPUFeatureStatus() || {};
  } catch {
    featureStatus = {};
  }
  let devices = [];
  try {
    const info = await app.getGPUInfo('basic');
    const lista = info && Array.isArray(info.gpuDevice) ? info.gpuDevice : [];
    devices = lista.map((device) => {
      const vendorId = Number(device && device.vendorId);
      const deviceId = Number(device && device.deviceId);
      return {
        vendorId: Number.isFinite(vendorId) ? vendorId : null,
        deviceId: Number.isFinite(deviceId) ? deviceId : null,
        vendorString: String((device && device.vendorString) || ''),
        deviceString: String((device && device.deviceString) || ''),
        driverVersion: String((device && device.driverVersion) || ''),
        active: Boolean(device && device.active),
      };
    });
  } catch {
    devices = [];
  }
  return { featureStatus, devices };
}

function registerGpuIpc() {
  ipcMain.handle('gpu:info', () => gpuDiagnostics());
}

function registerCaptureIpc() {
  ipcMain.handle('desktop:list-sources', () => listCaptureSources());

  ipcMain.handle('desktop:select-source', (_event, id, withAudio) => {
    if (typeof id !== 'string' || !id) return false;
    pendingDisplaySource = { mode: 'source', id, withAudio: Boolean(withAudio) };
    return true;
  });

  // Segunda captura, so quando a primeira vem sem audio. O loopback do ecra
  // traz o som do computador sem entrar na cena.
  ipcMain.handle('desktop:system-audio', () => {
    pendingDisplaySource = { mode: 'system-audio' };
    return true;
  });
}

let autoUpdaterRef = null;
// Modulo do servidor (server.cjs), para ler o pid do FFmpeg ativo.
let serverModule = null;
// Amostragem de CPU por parte da app durante a live.
let cpuSampling = null;

function media(lista) {
  return lista.length > 0 ? lista.reduce((a, b) => a + b, 0) / lista.length : null;
}

// No Linux o tempo de CPU de um processo le-se em /proc, sem processos externos.
// No Windows usa-se o leitor persistente abaixo (nunca por segundo).
function cpuSegundosDoProcesso(pid) {
  try {
    const partes = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').trim().split(/\s+/);
    const segundos = (Number(partes[13]) + Number(partes[14])) / 100;
    return Number.isFinite(segundos) ? segundos : null;
  } catch {
    return null;
  }
}

// No Windows, um unico PowerShell por FFmpeg le o tempo de CPU a cada segundo.
// Antes arrancava-se um wmic ou PowerShell novo em cada segundo, o que gastava
// CPU e memoria e sujava a propria medicao. O leitor escreve uma linha por
// segundo no stdout e sai quando o FFmpeg fecha ou quando a medicao para.
const LEITOR_CPU_RETRY_MS = 30_000;
let leitorCpuFfmpeg = null;
let leitorCpuFfmpegFalhouEm = 0;

function pararLeitorCpuFfmpeg() {
  const leitor = leitorCpuFfmpeg;
  leitorCpuFfmpeg = null;
  if (!leitor) return;
  try {
    leitor.proc.kill();
  } catch {
    // ignore
  }
}

function iniciarLeitorCpuFfmpeg(pid) {
  if (process.platform !== 'win32' || !pid) return;
  if (leitorCpuFfmpeg && leitorCpuFfmpeg.pid === pid) return;
  pararLeitorCpuFfmpeg();
  if (Date.now() - leitorCpuFfmpegFalhouEm < LEITOR_CPU_RETRY_MS) return;
  const script = [
    '$inv=[System.Globalization.CultureInfo]::InvariantCulture',
    `$p=Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue`,
    'if($null -eq $p){exit 0}',
    "while(-not $p.HasExited){try{$s=$p.TotalProcessorTime.TotalSeconds}catch{break};[Console]::Out.WriteLine($s.ToString('F3',$inv));[Console]::Out.Flush();Start-Sleep -Milliseconds 1000}",
  ].join('; ');
  let proc;
  try {
    proc = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    leitorCpuFfmpegFalhouEm = Date.now();
    console.log('[CPU] Nao foi possivel iniciar o leitor do FFmpeg:', err && err.message);
    return;
  }
  const leitor = { pid, proc, valor: null, valorEm: 0 };
  leitorCpuFfmpeg = leitor;
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (texto) => {
    if (leitorCpuFfmpeg !== leitor) return;
    buf += texto;
    const linhas = buf.split(/\r?\n/);
    buf = linhas.pop() || '';
    for (const linha of linhas) {
      const n = Number(linha.trim());
      if (Number.isFinite(n)) {
        leitor.valor = n;
        leitor.valorEm = Date.now();
      }
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (texto) => {
    if (leitorCpuFfmpeg !== leitor) return;
    const msg = String(texto).trim();
    if (msg) {
      leitorCpuFfmpegFalhouEm = Date.now();
      console.log('[CPU] Leitor do FFmpeg:', msg.slice(0, 200));
    }
  });
  proc.on('error', (err) => {
    if (leitorCpuFfmpeg === leitor) leitorCpuFfmpeg = null;
    leitorCpuFfmpegFalhouEm = Date.now();
    console.log('[CPU] Nao foi possivel iniciar o leitor do FFmpeg:', err && err.message);
  });
  proc.on('exit', (code) => {
    if (leitorCpuFfmpeg === leitor) leitorCpuFfmpeg = null;
    // Se saiu sem nenhum valor e com erro, espera antes de tentar outra vez
    // (evita um processo novo por segundo quando o PowerShell esta bloqueado).
    if (leitor.valor === null && code !== 0) {
      leitorCpuFfmpegFalhouEm = Date.now();
      console.log(`[CPU] O leitor do FFmpeg terminou sem valores (codigo ${code}).`);
    }
  });
}

function iniciarAmostragemCpu() {
  if (cpuSampling?.timer) clearInterval(cpuSampling.timer);
  // Chamada de aquecimento: o percentCPUUsage e a media desde a chamada
  // anterior. A primeira leitura real fica no primeiro tick.
  app.getAppMetrics();
  const amostras = { painel: [], gpu: [], ffmpeg: [] };
  let anteriorFfmpeg = null;

  const tick = () => {
    try {
      const metricas = app.getAppMetrics();
      const somar = (tipo) => {
        const lista = metricas.filter((m) => m.type === tipo);
        return lista.length
          ? lista.reduce((soma, m) => soma + Number(m.cpu?.percentCPUUsage || 0), 0)
          : null;
      };
      const painel = somar('Renderer');
      if (painel !== null) amostras.painel.push(painel);
      const gpu = somar('GPU');
      if (gpu !== null) amostras.gpu.push(gpu);
    } catch {
      // ignore
    }

    const pid = serverModule?.getActiveLivePid?.() ?? null;
    if (!pid) {
      pararLeitorCpuFfmpeg();
      anteriorFfmpeg = null;
      return;
    }
    let segundos = null;
    let quandoCpu = 0;
    if (process.platform === 'win32') {
      // Leitor persistente: o valor chega por stdout, sem processos novos.
      if (!leitorCpuFfmpeg || leitorCpuFfmpeg.pid !== pid) {
        iniciarLeitorCpuFfmpeg(pid);
      }
      const leitor = leitorCpuFfmpeg;
      if (leitor && leitor.pid === pid && leitor.valor !== null) {
        segundos = leitor.valor;
        quandoCpu = leitor.valorEm;
      }
    } else {
      segundos = cpuSegundosDoProcesso(pid);
      quandoCpu = Date.now();
    }
    if (segundos === null) return;
    if (anteriorFfmpeg && anteriorFfmpeg.pid === pid) {
      const dWall = (quandoCpu - anteriorFfmpeg.quando) / 1000;
      const dCpu = segundos - anteriorFfmpeg.cpu;
      if (dWall > 0 && dCpu >= 0) {
        const cores = Math.max(1, os.cpus().length);
        amostras.ffmpeg.push(Math.min(100, (dCpu / dWall / cores) * 100));
      }
    }
    anteriorFfmpeg = { pid, cpu: segundos, quando: quandoCpu };
  };

  cpuSampling = { timer: setInterval(tick, 1000) };
}

function pararAmostragemCpu() {
  pararLeitorCpuFfmpeg();
  if (!cpuSampling) return null;
  clearInterval(cpuSampling.timer);
  const { amostras } = cpuSampling;
  cpuSampling = null;
  return {
    painel: media(amostras.painel),
    gpu: media(amostras.gpu),
    ffmpeg: media(amostras.ffmpeg),
  };
}

// Janela principal, para enviar o estado da atualizacao ao painel.
let janelaAtualizacoes = null;
// Estado da atualizacao pedida pelo botao Atualizar.
let atualizacaoDescarregada = false;
let versaoDisponivel = '';
let instalacaoPedidaPeloBotao = false;

// Cresce enquanto o botao "Verificar atualizacoes" espera resposta. Nesse
// caso e o painel que escreve a linha do resultado, com mais detalhe.
let verificacoesPedidasPeloPainel = 0;

// Verdadeiro enquanto houver live ou gravacao. Nessa altura nao se abre nada
// por cima da janela: o aviso vai para a consola e a instalacao espera.
let liveAtiva = false;

// Bloqueio de energia do Windows durante a live e a gravacao: impede o ecra
// de apagar e o PC de suspender, o que deixaria a captura preta ou parada.
// 'prevent-display-sleep' mantem o ecra e o sistema ativos.
let bloqueioEnergiaId = null;

function atualizarBloqueioEnergia() {
  if (liveAtiva && bloqueioEnergiaId === null) {
    try {
      bloqueioEnergiaId = powerSaveBlocker.start('prevent-display-sleep');
      console.log(
        '[ENERGIA] Bloqueio ativo: o ecra nao apaga e o PC nao suspende durante a live/gravacao.',
      );
    } catch (err) {
      bloqueioEnergiaId = null;
      console.log('[ENERGIA] Nao foi possivel impedir o ecra de apagar:', err && err.message);
    }
  } else if (!liveAtiva && bloqueioEnergiaId !== null) {
    try {
      powerSaveBlocker.stop(bloqueioEnergiaId);
    } catch {
      // ignore
    }
    bloqueioEnergiaId = null;
    console.log('[ENERGIA] Bloqueio parado.');
  }
}

ipcMain.handle('fblive:set-active', (_event, ativa) => {
  liveAtiva = Boolean(ativa);
  atualizarBloqueioEnergia();
  return true;
});

// Token do GitHub para ler a release privada. Vazio volta ao feed publico.
// Com o repositorio publico, o token nao e preciso.
let tokenDeAtualizacaoEmUso = false;

function tokenDeAtualizacao() {
  return (process.env.FB_UPDATE_TOKEN || readSecretsData().update_token || '').trim();
}

function aplicarTokenAtualizacao(token) {
  if (!autoUpdaterRef) return false;
  const feed = { provider: 'github', owner: 'xsonicxpt1', repo: 'facelive' };
  if (token) {
    autoUpdaterRef.setFeedURL({ ...feed, private: true, token });
  } else {
    autoUpdaterRef.setFeedURL(feed);
  }
  tokenDeAtualizacaoEmUso = Boolean(token);
  return true;
}

// O repositorio publico le-se sem token. Devolve true se for publico,
// false se for privado e null se nao houver resposta.
async function repositorioPublico() {
  const controlo = new AbortController();
  const tempo = setTimeout(() => controlo.abort(), 5000);
  try {
    const resposta = await net.fetch('https://api.github.com/repos/xsonicxpt1/facelive', {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controlo.signal,
    });
    if (resposta.status === 200) return true;
    if (resposta.status === 404) return false;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(tempo);
  }
}

// Usa o feed publico quando o repositorio ja e publico, mesmo que fique um
// token guardado de quando era privado. Se for privado, usa o token.
async function atualizarFeedAtualizacao() {
  const token = tokenDeAtualizacao();
  if (!token) {
    aplicarTokenAtualizacao('');
    return;
  }
  const publico = await repositorioPublico();
  aplicarTokenAtualizacao(publico === true ? '' : token);
}

function erroDeAcessoAtualizacao(detalhe) {
  return (
    /\b(401|403|404)\b/.test(detalhe) ||
    /Resource not accessible by personal access token/i.test(detalhe) ||
    /Unable to find latest version/i.test(detalhe)
  );
}

function mensagemErroAtualizacao(detalhe) {
  if (!erroDeAcessoAtualizacao(detalhe)) return detalhe || 'falha desconhecida';
  if (tokenDeAtualizacaoEmUso) {
    return 'token do GitHub recusado. Confirme o acesso ao repositorio facelive ou remova o token se o repositorio for publico.';
  }
  return 'nao foi possivel ler a release portable. Confirme que o repositorio e publico ou guarde um token do GitHub em Consola/Logs.';
}

// Guarda o token no ficheiro cifrado, a par da Stream Key, e usa-o ja.
function guardarTokenAtualizacao(token) {
  const resultado = writeSecrets({ ...readSecretsData(), update_token: token });
  if (!resultado.ok) return false;
  aplicarTokenAtualizacao(token);
  return true;
}

ipcMain.handle('updates:get-token', () => {
  const token = readSecretsData().update_token;
  return {
    ok: safeStorage.isEncryptionAvailable(),
    hasToken: token.length > 0,
    hint: token ? `${token.slice(0, 4)}...${token.slice(-2)}` : '',
  };
});

ipcMain.handle('updates:set-token', (_event, token) => {
  const limpo = typeof token === 'string' ? token.trim() : '';
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: 'O armazenamento seguro do Windows nao esta disponivel.' };
  }
  if (!guardarTokenAtualizacao(limpo)) {
    return { ok: false, error: 'Nao foi possivel escrever o ficheiro das chaves.' };
  }
  return { ok: true, hasToken: limpo.length > 0 };
});

// Verificacao pedida pelo botao do cabecalho. Devolve o resultado em vez de
// esperar pelos avisos da janela.
async function verificarAtualizacoesAgora() {
  if (!app.isPackaged) {
    return {
      status: 'error',
      message: 'A verificacao so funciona na app instalada.',
    };
  }
  const autoUpdater = autoUpdaterRef;
  if (!autoUpdater) {
    return { status: 'error', message: 'O modulo de atualizacao nao arrancou.' };
  }
  await atualizarFeedAtualizacao();
  return new Promise((resolve) => {
    let acabou = false;
    let tempo = null;
    verificacoesPedidasPeloPainel += 1;
    const fim = (resultado) => {
      if (acabou) return;
      acabou = true;
      verificacoesPedidasPeloPainel -= 1;
      if (tempo) clearTimeout(tempo);
      autoUpdater.removeListener('update-available', aoHaverVersaoNova);
      autoUpdater.removeListener('update-not-available', aoEstarAtualizado);
      autoUpdater.removeListener('error', aoFalhar);
      resolve(resultado);
    };
    const aoHaverVersaoNova = (info) =>
      fim({ status: 'available', version: String((info && info.version) || '') });
    const aoEstarAtualizado = (info) =>
      fim({ status: 'current', version: String((info && info.version) || '') });
    const aoFalhar = (err) =>
      fim({
        status: 'error',
        message: mensagemErroAtualizacao(String((err && err.message) || 'falha desconhecida')),
      });

    tempo = setTimeout(() => fim({ status: 'error', message: 'Sem resposta em 15 s.' }), 15000);
    autoUpdater.once('update-available', aoHaverVersaoNova);
    autoUpdater.once('update-not-available', aoEstarAtualizado);
    autoUpdater.once('error', aoFalhar);
    autoUpdater.checkForUpdates().catch(aoFalhar);
  });
}

ipcMain.handle('fblive:check-updates', () => verificarAtualizacoesAgora());

function enviarEventoAtualizacao(tipo, versao, mensagem) {
  if (!janelaAtualizacoes || janelaAtualizacoes.isDestroyed()) return;
  janelaAtualizacoes.webContents.send('fblive:update-event', {
    kind: tipo,
    version: String(versao || ''),
    ...(mensagem ? { message: String(mensagem) } : {}),
  });
}

// Botao Atualizar: descarrega a versao nova e instala sozinha (a app fecha e
// o instalador arranca). Com uma live ou gravacao a decorrer nao interrompe:
// a atualizacao instala quando a app fechar.
async function instalarAtualizacaoAgora() {
  if (!app.isPackaged) {
    return { ok: false, error: 'A atualizacao so funciona na app instalada.' };
  }
  const autoUpdater = autoUpdaterRef;
  if (!autoUpdater) {
    return { ok: false, error: 'O modulo de atualizacao nao arrancou.' };
  }
  if (liveAtiva) {
    return {
      ok: false,
      error: 'Ha uma live ou gravacao a decorrer. Pare primeiro; a atualizacao instala quando a app fechar.',
    };
  }
  if (atualizacaoDescarregada) {
    logSoNaConsola('[UPDATE] A instalar a versao', versaoDisponivel || 'nova', '...');
    enviarEventoAtualizacao('installing', versaoDisponivel);
    setTimeout(() => {
      try {
        autoUpdater.quitAndInstall();
      } catch (err) {
        console.log('[UPDATE] Falha ao instalar:', err && err.message);
      }
    }, 600);
    return { ok: true, status: 'installing', version: versaoDisponivel };
  }
  if (!versaoDisponivel) {
    return { ok: false, error: 'Ainda nao ha versao nova. Clique em Verificar atualizacoes.' };
  }
  instalacaoPedidaPeloBotao = true;
  logSoNaConsola('[UPDATE] A descarregar a versao', versaoDisponivel, '...');
  enviarEventoAtualizacao('downloading', versaoDisponivel);
  autoUpdater.downloadUpdate().catch((err) => {
    const detalhe = String((err && err.message) || 'falha desconhecida');
    const mensagem = mensagemErroAtualizacao(detalhe);
    logSoNaConsola('[UPDATE] Falha ao descarregar:', mensagem);
    if (instalacaoPedidaPeloBotao) {
      instalacaoPedidaPeloBotao = false;
      enviarEventoAtualizacao('error', versaoDisponivel, mensagem);
    }
  });
  return { ok: true, status: 'downloading', version: versaoDisponivel };
}

ipcMain.handle('fblive:update-now', () => instalarAtualizacaoAgora());

// Atualizacao automatica pela release "portable" do GitHub. Verifica ao abrir
// e a cada 6 horas, descarrega em segundo plano e instala ao fechar a app.
function iniciarAtualizacoes(window) {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.log('[UPDATE] electron-updater indisponivel:', err && err.message);
    return;
  }

  // O download so comeca quando o utilizador clica em Atualizar. A app
  // instala sozinha quando o download acabar (se nao houver live a decorrer).
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdaterRef = autoUpdater;
  janelaAtualizacoes = window;

  // O feed publico funciona sem token. Se houver token guardado ou em
  // FB_UPDATE_TOKEN, o probe escolhe: publico usa feed publico; privado usa token.
  aplicarTokenAtualizacao('');

  const avisar = (titulo, mensagem) => {
    if (!window || window.isDestroyed()) return;
    dialog
      .showMessageBox(window, { type: 'info', title: titulo, message: mensagem, buttons: ['OK'] })
      .catch(() => {});
  };

  // O painel escreve estes avisos na consola. Durante uma live e o unico aviso.
  const enviarConsola = (tipo, versao) => {
    if (!window || window.isDestroyed()) return;
    window.webContents.send('fblive:update-event', {
      kind: tipo,
      version: String(versao || ''),
    });
  };

  const painelAberto = () => Boolean(window && !window.isDestroyed());

  // O painel repete o aviso com mais detalhe: aqui fica so na consola.
  const registarAviso = (...args) => {
    if (painelAberto()) logSoNaConsola(...args);
    else console.log(...args);
  };

  // So repete quando foi o botao a pedir e o painel vai escrever o resultado.
  const registarSePedidoPeloPainel = (...args) => {
    if (verificacoesPedidasPeloPainel > 0 && painelAberto()) logSoNaConsola(...args);
    else console.log(...args);
  };

  autoUpdater.on('update-available', (info) => {
    const versao = info && info.version;
    versaoDisponivel = String(versao || '');
    atualizacaoDescarregada = false;
    instalacaoPedidaPeloBotao = false;
    registarAviso('[UPDATE] Versao nova disponivel:', versao);
    enviarConsola('available', versao);
  });

  autoUpdater.on('update-not-available', () => {
    registarSePedidoPeloPainel('[UPDATE] Ja tem a versao mais recente.');
  });

  autoUpdater.on('update-downloaded', (info) => {
    const versao = info && info.version;
    versaoDisponivel = String(versao || versaoDisponivel || '');
    atualizacaoDescarregada = true;
    registarAviso('[UPDATE] Descarregada:', versao);
    enviarConsola('downloaded', versao);
    // A live manda: a instalacao fica para quando a app fechar.
    if (liveAtiva) {
      registarAviso('[UPDATE] A atualizacao instala quando a live terminar.');
      instalacaoPedidaPeloBotao = false;
      return;
    }
    // Pediu pelo botao Atualizar: instala sozinha, sem mais perguntas.
    if (instalacaoPedidaPeloBotao) {
      instalacaoPedidaPeloBotao = false;
      logSoNaConsola('[UPDATE] A instalar a versao', versao, '...');
      enviarEventoAtualizacao('installing', versao);
      setTimeout(() => {
        try {
          autoUpdater.quitAndInstall();
        } catch (err) {
          console.log('[UPDATE] Falha ao instalar:', err && err.message);
        }
      }, 600);
      return;
    }
    if (!window || window.isDestroyed()) return;
    dialog
      .showMessageBox(window, {
        type: 'info',
        title: 'Atualizacao pronta',
        message: `A versao ${versao} foi descarregada.`,
        detail: 'Instala ao fechar a app. Pode reiniciar agora.',
        buttons: ['Reiniciar agora', 'Ao fechar'],
        defaultId: 1,
        cancelId: 1,
      })
      .then((resposta) => {
        if (resposta.response === 0) {
          autoUpdater.quitAndInstall();
        }
      })
      .catch(() => {});
  });

  autoUpdater.on('error', (err) => {
    const detalhe = String((err && err.message) || 'falha desconhecida');
    const mensagem = mensagemErroAtualizacao(detalhe);
    registarSePedidoPeloPainel('[UPDATE] Falha ao verificar:', mensagem);
    if (instalacaoPedidaPeloBotao) {
      instalacaoPedidaPeloBotao = false;
      enviarEventoAtualizacao('error', versaoDisponivel, mensagem);
    }
  });

  const verificar = async () => {
    await atualizarFeedAtualizacao();
    autoUpdater.checkForUpdates().catch((err) => {
      console.log('[UPDATE] Falha ao verificar:', err && err.message);
    });
  };
  void verificar();
  setInterval(() => void verificar(), 6 * 60 * 60 * 1000);
}

async function start() {
  // O painel compoe a cena enquanto o jogo tapa ou minimiza a janela. Sem
  // isto, o Chromium trava timers e a captura, e a live encrava.
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  await app.whenReady();

  registerCaptureIpc();
  registerSecretsIpc();
  registerLogIpc();
  registerMetricsIpc();
  registerGpuIpc();

  // Primeira linha do ficheiro: versao e sistema, para situar a sessao.
  escreverLog('');
  escreverLog(
    `${dataDeHoje()} ${horaAgora()} [LOG] Arranque da app ${app.getVersion()} (${process.platform} ${process.arch})`,
  );

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['media', 'camera', 'microphone', 'display-capture'].includes(permission));
  });

  // O painel escolhe a fonte antes de chamar getDisplayMedia. Aqui entrega-se
  // essa fonte e, no Windows, o audio do sistema (loopback) na mesma captura
  // quando pedido. A segunda captura (system-audio) so entra se a primeira
  // vier sem audio.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const pending = pendingDisplaySource;
    pendingDisplaySource = null;
    if (!pending) {
      callback({});
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      if (pending.mode === 'system-audio') {
        const screen = sources.find((item) => item.id.startsWith('screen:'));
        if (!screen) {
          callback({});
          return;
        }
        callback({ video: screen, audio: 'loopback' });
        return;
      }
      const source = sources.find((item) => item.id === pending.id);
      if (!source) {
        callback({});
        return;
      }
      if (pending.withAudio && request.audioRequested && process.platform === 'win32') {
        callback({ video: source, audio: 'loopback' });
      } else {
        callback({ video: source });
      }
    } catch {
      callback({});
    }
  });

  // Pasta de videos do Windows (trata do OneDrive e do nome traduzido).
  // A live grava ali o ficheiro MP4, que os editores abrem.
  process.env.FBLIVE_RECORD_DIR = app.getPath('videos');
  // Pasta de dados da app: o servidor guarda ali o cache dos testes de
  // encoder (encoder-probes.json), para nao repetir o teste em cada live.
  process.env.FBLIVE_USER_DATA = app.getPath('userData');

  const serverPath = app.isPackaged
    ? path.join(process.resourcesPath, 'server.cjs')
    : path.join(__dirname, 'build', 'server.cjs');
  serverModule = require(serverPath);
  const server = serverModule;
  await server.createAppServer();
  await waitForServer();

  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 980,
    minHeight: 680,
    title: 'FB Live Streamer',
    icon: path.join(__dirname, 'fblive.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // A composicao da cena nao pode parar quando a janela fica atras do jogo.
      backgroundThrottling: false,
    },
  });

  // Links (por exemplo, a live no Facebook) abrem no navegador do sistema.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  window.loadURL(APP_URL);
  window.on('closed', () => app.quit());

  // Ultimo passo: a janela ja existe para os avisos da atualizacao.
  iniciarAtualizacoes(window);
}

app.on('will-quit', () => {
  pararLeitorCpuFfmpeg();
  if (bloqueioEnergiaId !== null) {
    try {
      powerSaveBlocker.stop(bloqueioEnergiaId);
    } catch {
      // ignore
    }
    bloqueioEnergiaId = null;
  }
});

app.on('window-all-closed', () => app.quit());

start().catch((error) => {
  console.error(error);
  app.quit();
});
