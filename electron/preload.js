const { contextBridge, ipcRenderer } = require('electron');

// Expõe APIs seguras para comunicação direta entre a UI e as BrowserViews do Electron
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  navigate: (paneId, url) => ipcRenderer.send('pane-navigate', { paneId, url }),
  reload: (paneId) => ipcRenderer.send('pane-reload', { paneId }),
  goBack: (paneId) => ipcRenderer.send('pane-go-back', { paneId }),
  goForward: (paneId) => ipcRenderer.send('pane-go-forward', { paneId }),
  updateBounds: (panesBounds) => ipcRenderer.send('update-panes-bounds', panesBounds),
  hidePane: (paneId) => ipcRenderer.send('hide-pane', { paneId }),
  showPane: (paneId) => ipcRenderer.send('show-pane', { paneId }),
  onUrlChanged: (callback) => ipcRenderer.on('pane-url-changed', (e, data) => callback(data)),
  onTitleChanged: (callback) => ipcRenderer.on('pane-title-changed', (e, data) => callback(data)),
  onLoadingChanged: (callback) => ipcRenderer.on('pane-loading-changed', (e, data) => callback(data)),
  setMuted: (paneId, muted) => ipcRenderer.send('pane-set-muted', { paneId, muted }),
  setGlobalMute: (muted) => ipcRenderer.send('global-set-muted', { muted }),
  onAudioStateChanged: (callback) => ipcRenderer.on('pane-audio-state-changed', (e, data) => callback(data)),
  setZoomMode: (paneId, active) => ipcRenderer.send('pane-set-zoom-mode', { paneId, active }),
  adjustZoom: (paneId, direction) => ipcRenderer.send('pane-adjust-zoom', { paneId, direction }),
  resetZoom: (paneId) => ipcRenderer.send('pane-reset-zoom', { paneId }),
  onZoomChanged: (callback) => ipcRenderer.on('pane-zoom-changed', (e, data) => callback(data)),
  startKickBot: (paneId, config) => ipcRenderer.send('kick-bot-start', { paneId, config }),
  stopKickBot: (paneId) => ipcRenderer.send('kick-bot-stop', { paneId }),
  testKickBot: (paneId, config) => ipcRenderer.send('kick-bot-test', { paneId, config }),
  onKickBotStatus: (callback) => ipcRenderer.on('kick-bot-status', (e, data) => callback(data)),
  injectCSS: (paneId, css) => ipcRenderer.send('pane-inject-css', { paneId, css }),
  removeCSS: (paneId) => ipcRenderer.send('pane-remove-css', { paneId })
});
