const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  safeStorage,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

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
  return { stream_key: '', access_token: '' };
}

function readSecrets() {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, ...emptySecrets() };
  }
  let raw = '';
  try {
    raw = fs.readFileSync(secretsFile(), 'utf8').trim();
  } catch {
    return { ok: true, ...emptySecrets() };
  }
  if (!raw) {
    return { ok: true, ...emptySecrets() };
  }
  try {
    const json = safeStorage.decryptString(Buffer.from(raw, 'base64'));
    const parsed = JSON.parse(json);
    return {
      ok: true,
      stream_key: typeof parsed.stream_key === 'string' ? parsed.stream_key : '',
      access_token: typeof parsed.access_token === 'string' ? parsed.access_token : '',
    };
  } catch {
    // Ficheiro de outra conta ou de outra maquina: ignora, nao rebenta.
    return { ok: true, ...emptySecrets() };
  }
}

function writeSecrets(payload) {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false };
  }
  const data = {
    stream_key: typeof payload?.stream_key === 'string' ? payload.stream_key : '',
    access_token: typeof payload?.access_token === 'string' ? payload.access_token : '',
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

function registerCaptureIpc() {
  ipcMain.handle('desktop:list-sources', () => listCaptureSources());

  ipcMain.handle('desktop:select-source', (_event, id, withAudio) => {
    if (typeof id !== 'string' || !id) return false;
    pendingDisplaySource = { mode: 'source', id, withAudio: Boolean(withAudio) };
    return true;
  });

  // Pede uma captura separada do audio do sistema. A imagem de uma janela
  // pode nao trazer audio; o loopback do ecra traz o som do computador.
  ipcMain.handle('desktop:system-audio', () => {
    pendingDisplaySource = { mode: 'system-audio' };
    return true;
  });
}

let autoUpdaterRef = null;

// Verificacao pedida pelo botao do cabecalho. Devolve o resultado em vez de
// esperar pelos avisos da janela.
function verificarAtualizacoesAgora() {
  if (!app.isPackaged) {
    return Promise.resolve({
      status: 'error',
      message: 'A verificacao so funciona na app instalada.',
    });
  }
  const autoUpdater = autoUpdaterRef;
  if (!autoUpdater) {
    return Promise.resolve({ status: 'error', message: 'O modulo de atualizacao nao arrancou.' });
  }
  return new Promise((resolve) => {
    let acabou = false;
    let tempo = null;
    const fim = (resultado) => {
      if (acabou) return;
      acabou = true;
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
      fim({ status: 'error', message: (err && err.message) || 'falha desconhecida' });

    tempo = setTimeout(() => fim({ status: 'error', message: 'Sem resposta em 15 s.' }), 15000);
    autoUpdater.once('update-available', aoHaverVersaoNova);
    autoUpdater.once('update-not-available', aoEstarAtualizado);
    autoUpdater.once('error', aoFalhar);
    autoUpdater.checkForUpdates().catch(aoFalhar);
  });
}

ipcMain.handle('fblive:check-updates', () => verificarAtualizacoesAgora());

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

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdaterRef = autoUpdater;

  // O repositorio e privado: sem token o GitHub responde 404. O token pode vir
  // da variavel de ambiente FB_UPDATE_TOKEN (leitura apenas dos releases).
  const token = (process.env.FB_UPDATE_TOKEN || '').trim();
  if (token) {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'xsonicxpt1',
      repo: 'facelive',
      private: true,
      token,
    });
  }

  const avisar = (titulo, mensagem) => {
    if (!window || window.isDestroyed()) return;
    dialog
      .showMessageBox(window, { type: 'info', title: titulo, message: mensagem, buttons: ['OK'] })
      .catch(() => {});
  };

  autoUpdater.on('update-available', (info) => {
    console.log('[UPDATE] Versao nova disponivel:', info && info.version);
    avisar(
      'Versao nova',
      `A versao ${info && info.version} esta a ser descarregada. A app instala-a quando fechar.`,
    );
  });

  autoUpdater.on('update-not-available', () => {
    console.log('[UPDATE] Ja tem a versao mais recente.');
  });

  autoUpdater.on('update-downloaded', (info) => {
    console.log('[UPDATE] Descarregada:', info && info.version);
    if (!window || window.isDestroyed()) return;
    dialog
      .showMessageBox(window, {
        type: 'info',
        title: 'Atualizacao pronta',
        message: `A versao ${info && info.version} foi descarregada.`,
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
    // Sem release legivel e sem token, o GitHub responde 404. Nao incomoda quem usa.
    console.log('[UPDATE] Falha ao verificar:', err && err.message);
  });

  const verificar = () => {
    autoUpdater.checkForUpdates().catch((err) => {
      console.log('[UPDATE] Falha ao verificar:', err && err.message);
    });
  };
  verificar();
  setInterval(verificar, 6 * 60 * 60 * 1000);
}

async function start() {
  await app.whenReady();

  registerCaptureIpc();
  registerSecretsIpc();

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['media', 'camera', 'microphone', 'display-capture'].includes(permission));
  });

  // O painel escolhe a fonte antes de chamar getDisplayMedia. Aqui entrega-se
  // essa fonte e, no Windows, o audio do sistema (loopback) quando pedido.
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

  const serverPath = app.isPackaged
    ? path.join(process.resourcesPath, 'server.cjs')
    : path.join(__dirname, 'build', 'server.cjs');
  const server = require(serverPath);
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

app.on('window-all-closed', () => app.quit());

start().catch((error) => {
  console.error(error);
  app.quit();
});
