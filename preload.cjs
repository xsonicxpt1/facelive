const { contextBridge, ipcRenderer } = require('electron');

// Medicao de CPU por parte da app durante a live.
contextBridge.exposeInMainWorld('metrics', {
  start: () => ipcRenderer.invoke('metrics:cpu:start'),
  stop: () => ipcRenderer.invoke('metrics:cpu:stop'),
});

// Diagnostico de GPU: estado da aceleracao grafica e placa usada.
contextBridge.exposeInMainWorld('gpu', {
  info: () => ipcRenderer.invoke('gpu:info'),
});

// API minima para a janela escolher o ecra, a janela ou o jogo a capturar.
contextBridge.exposeInMainWorld('desktop', {
  listSources: () => ipcRenderer.invoke('desktop:list-sources'),
  selectSource: (id, withAudio) =>
    ipcRenderer.invoke('desktop:select-source', String(id), Boolean(withAudio)),
  requestSystemAudio: () => ipcRenderer.invoke('desktop:system-audio'),
});

// Chaves da live no armazenamento seguro do Windows. O renderer so recebe
// texto simples quando o sistema consegue cifrar.
// Verificacao de atualizacoes pedida pelo botao do cabecalho.
contextBridge.exposeInMainWorld('updates', {
  check: () => ipcRenderer.invoke('fblive:check-updates'),
  // Botao Atualizar: descarrega e instala sozinha.
  updateNow: () => ipcRenderer.invoke('fblive:update-now'),
  tokenStatus: () => ipcRenderer.invoke('updates:get-token'),
  setToken: (token) => ipcRenderer.invoke('updates:set-token', String(token ?? '')),
  // Diz ao processo principal se ha live ou gravacao: ele nao abre janelas
  // por cima e mantem o ecra ligado (bloqueio de energia).
  setActive: (ativa) => ipcRenderer.invoke('fblive:set-active', Boolean(ativa)),
  // Avisos da atualizacao para a consola.
  onEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('fblive:update-event', handler);
    return () => ipcRenderer.removeListener('fblive:update-event', handler);
  },
});

// Log em ficheiro: cada linha da consola do painel vai para o mesmo ficheiro
// que o processo principal escreve. O botao abre a pasta no Explorador.
contextBridge.exposeInMainWorld('logs', {
  append: (entrada) =>
    ipcRenderer.invoke('logs:append', {
      time: String(entrada?.time ?? ''),
      message: String(entrada?.message ?? ''),
      level: String(entrada?.level ?? 'info'),
    }),
  openFolder: () => ipcRenderer.invoke('logs:abrir-pasta'),
  folder: () => ipcRenderer.invoke('logs:ficheiro'),
  // Botao "Copiar consola": poe o texto na area de transferencia.
  copy: (texto) => ipcRenderer.invoke('logs:copiar', String(texto ?? '')),
});

contextBridge.exposeInMainWorld('secrets', {
  isAvailable: () => ipcRenderer.invoke('secrets:available'),
  load: () => ipcRenderer.invoke('secrets:load'),
  save: (payload) =>
    ipcRenderer.invoke('secrets:save', {
      stream_key: String(payload?.stream_key ?? ''),
      access_token: String(payload?.access_token ?? ''),
    }),
});
