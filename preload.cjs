const { contextBridge, ipcRenderer } = require('electron');

// API minima para a janela escolher o ecra, a janela ou o jogo a capturar.
contextBridge.exposeInMainWorld('desktop', {
  listSources: () => ipcRenderer.invoke('desktop:list-sources'),
  selectSource: (id, withAudio) =>
    ipcRenderer.invoke('desktop:select-source', String(id), Boolean(withAudio)),
  requestSystemAudio: () => ipcRenderer.invoke('desktop:system-audio'),
});
