const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const http = require('node:http');

process.env.ELECTRON = '1';
process.env.NODE_ENV = 'production';

const PORT = Number(process.env.PORT || 3210);
const APP_URL = `http://127.0.0.1:${PORT}`;
process.env.PORT = String(PORT);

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

async function start() {
  await app.whenReady();

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['media', 'camera', 'microphone', 'display-capture'].includes(permission));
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
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.loadURL(APP_URL);
  window.on('closed', () => app.quit());
}

app.on('window-all-closed', () => app.quit());

start().catch((error) => {
  console.error(error);
  app.quit();
});
