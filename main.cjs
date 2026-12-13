const { app, BrowserWindow, desktopCapturer, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const http = require('node:http');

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

async function start() {
  await app.whenReady();

  registerCaptureIpc();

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
}

app.on('window-all-closed', () => app.quit());

start().catch((error) => {
  console.error(error);
  app.quit();
});
