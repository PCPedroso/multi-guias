import { app, BrowserWindow, BrowserView, session, ipcMain } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
const paneViews = {}; // Armazena as 3 BrowserViews com partições persistentes
const reloadBtnViews = {}; // Armazena os 3 botões flutuantes nativos em camada superior (TopBrowserView)
const paneZoomFactors = { 1: 1.0, 2: 1.0, 3: 1.0 }; // Zoom individual e temporário (não persistido)
const paneZoomModes = { 1: false, 2: false, 3: false }; // Estado de ativação da captura de scroll para zoom
const paneCleanCssKeys = {}; // Chaves de CSS injetado para Modo Cinema por pane

function resetPaneZoom(id, sendNotification = true) {
  paneZoomFactors[id] = 1.0;
  const view = paneViews[id];
  if (view && !view.webContents.isDestroyed()) {
    try {
      view.webContents.setZoomFactor(1.0);
    } catch (err) {
      console.warn(`Erro ao resetar zoom na Guia ${id}:`, err);
    }
  }
  if (sendNotification && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pane-zoom-changed', { paneId: id, zoom: 1.0 });
  }
}

function adjustPaneZoom(id, direction) {
  const current = paneZoomFactors[id] || 1.0;
  // Incremento de 5% (0.05)
  const delta = direction === 'in' ? 0.05 : -0.05;
  // Limites entre 30% (0.30) e 300% (3.00)
  let next = Math.round((current + delta) * 100) / 100;
  if (next < 0.3) next = 0.3;
  if (next > 3.0) next = 3.0;

  paneZoomFactors[id] = next;
  const view = paneViews[id];
  if (view && !view.webContents.isDestroyed()) {
    try {
      view.webContents.setZoomFactor(next);
    } catch (err) {
      console.warn(`Erro ao aplicar zoom na Guia ${id}:`, err);
    }
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pane-zoom-changed', { paneId: id, zoom: next });
  }
}

function createPaneView(id) {
  const partition = `persist:pane-${id}`;
  const ses = session.fromPartition(partition);

  // Auto-permite mídia, câmera, autoplay e tela cheia
  ses.setPermissionRequestHandler((webContents, permission, callback) => callback(true));
  ses.setPermissionCheckHandler(() => true);

  const view = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, 'pane-preload.cjs'),
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false
    }
  });

  // Garante que popups de autenticação (Google OAuth) herdem estritamente a partição da sua guia
  view.webContents.setWindowOpenHandler(({ url }) => {
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          session: ses,
          contextIsolation: true
        }
      }
    };
  });

  // Notificações de eventos para a barra de navegação da UI
  view.webContents.on('did-navigate', (e, url) => {
    // Regra do Usuário: se trocar de endereço ou recarregar, sai do zoom imediatamente!
    resetPaneZoom(id);
    handleKickBotNavigation(id, url);
    mainWindow?.webContents.send('pane-url-changed', { paneId: id, url });
  });
  view.webContents.on('did-navigate-in-page', (e, url, isMainFrame) => {
    if (isMainFrame) {
      // Regra do Usuário: navegação interna na mesma aba também sai do zoom
      resetPaneZoom(id);
      handleKickBotNavigation(id, url);
      mainWindow?.webContents.send('pane-url-changed', { paneId: id, url });
    }
  });
  view.webContents.on('page-title-updated', (e, title) => {
    mainWindow?.webContents.send('pane-title-changed', { paneId: id, title });
  });
  view.webContents.on('did-start-loading', () => {
    mainWindow?.webContents.send('pane-loading-changed', { paneId: id, loading: true });
  });
  view.webContents.on('did-stop-loading', () => {
    mainWindow?.webContents.send('pane-loading-changed', { paneId: id, loading: false });
  });
  view.webContents.on('media-started-playing', () => {
    mainWindow?.webContents.send('pane-audio-state-changed', { paneId: id, isPlaying: true });
  });
  view.webContents.on('media-paused', () => {
    mainWindow?.webContents.send('pane-audio-state-changed', { paneId: id, isPlaying: false });
  });

  return view;
}

function createReloadButtonView(id) {
  const BAR_WIDTH  = 220; // largura total da barra pill (4 botões + divisor + padding)
  const BAR_HEIGHT = 54;  // altura da barra

  const btnView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  btnView.setBackgroundColor('#00000000');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        html, body {
          width: 100%; height: 100%;
          background: transparent;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          user-select: none;
          -webkit-app-region: no-drag;
        }
        .floating-bar {
          display: flex;
          align-items: center;
          gap: 2px;
          padding: 5px 10px;
          border-radius: 999px;
          background: rgba(10, 18, 36, 0.72);
          border: 1px solid rgba(255, 255, 255, 0.18);
          backdrop-filter: blur(22px);
          -webkit-backdrop-filter: blur(22px);
          box-shadow: 0 8px 32px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(255,255,255,0.05);
          opacity: 0.45;
          transition: opacity 0.28s ease;
          pointer-events: auto;
        }
        body:hover .floating-bar { opacity: 1; }
        .bar-btn {
          width: 36px; height: 36px;
          border-radius: 50%;
          background: transparent;
          border: none;
          color: rgba(255,255,255,0.78);
          display: flex; align-items: center; justify-content: center;
          cursor: pointer;
          transition: all 0.18s ease;
          flex-shrink: 0;
        }
        .bar-btn:hover {
          color: #38bdf8;
          background: rgba(56,189,248,0.14);
          transform: scale(1.13);
        }
        .bar-btn:active { transform: scale(0.93); }
        .bar-btn.active { color: #38bdf8; background: rgba(56,189,248,0.16); }
        .bar-btn.muted  { color: #f87171; background: rgba(248,113,113,0.13); }
        .bar-btn.active .slash { display: none; }
        .divider {
          width: 1px; height: 20px;
          background: rgba(255,255,255,0.18);
          margin: 0 4px; flex-shrink: 0;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        .bar-btn.spinning svg { animation: spin 0.55s cubic-bezier(0.4,0,0.2,1); }
        .vol-off { display: none; }
        .bar-btn.muted .vol-on  { display: none; }
        .bar-btn.muted .vol-off { display: block; }
      </style>
    </head>
    <body>
      <div class="floating-bar" id="bar">
        <!-- Recarregar -->
        <button class="bar-btn" id="btn-reload" title="Recarregar Guia ${id}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
          </svg>
        </button>
        <div class="divider"></div>
        <!-- Modo Cinema -->
        <button class="bar-btn" id="btn-cinema" title="Modo Cinema: Ocultar overlays">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
            <circle cx="12" cy="12" r="3"/>
            <line class="slash" x1="1" y1="1" x2="23" y2="23"/>
          </svg>
        </button>
        <!-- Mudo -->
        <button class="bar-btn" id="btn-mute" title="Silenciar / Reativar áudio">
          <svg class="vol-on" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
          </svg>
          <svg class="vol-off" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
            <line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>
          </svg>
        </button>
        <!-- Zoom Reset -->
        <button class="bar-btn" id="btn-zoom" title="Restaurar zoom (100%)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            <line x1="11" y1="8" x2="11" y2="14"/>
            <line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
      </div>
      <script>
        const api = window.electronAPI;
        const btnReload = document.getElementById('btn-reload');
        const btnCinema = document.getElementById('btn-cinema');
        const btnMute   = document.getElementById('btn-mute');
        const btnZoom   = document.getElementById('btn-zoom');

        btnReload.addEventListener('click', () => {
          if (api?.reload) api.reload(${id});
          btnReload.classList.add('spinning');
          setTimeout(() => btnReload.classList.remove('spinning'), 600);
        });

        btnCinema.addEventListener('click', () => {
          const active = btnCinema.classList.toggle('active');
          if (active) {
            if (api?.injectCSS) api.injectCSS(${id}, \`
              body > * { visibility: hidden !important; pointer-events: none !important; }
              video, canvas { visibility: visible !important; pointer-events: auto !important; position: fixed !important; top:0!important;left:0!important;width:100vw!important;height:100vh!important;z-index:2147483647!important;object-fit:contain!important;background:#000!important; }
              #__nuxt,#app,#root,body { visibility: visible !important; background: #000 !important; }
              #__nuxt>*:not(video):not(canvas),#app>*:not(video):not(canvas),#root>*:not(video):not(canvas){visibility:hidden!important;}
            \`);
          } else {
            if (api?.removeCSS) api.removeCSS(${id});
          }
        });

        btnMute.addEventListener('click', () => {
          const muted = btnMute.classList.toggle('muted');
          if (api?.setMuted) api.setMuted(${id}, muted);
        });

        btnZoom.addEventListener('click', () => {
          if (api?.resetZoom) api.resetZoom(${id});
        });
      </script>
    </body>
    </html>
  `;

  btnView._barWidth  = BAR_WIDTH;
  btnView._barHeight = BAR_HEIGHT;
  btnView.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  return btnView;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    title: 'Multi-Guias | Divisão de Tela Inteligente (Sessões Isoladas)',
    backgroundColor: '#0a0f1d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false
    }
  });

  // Inicializa as 3 BrowserViews e os 3 botões flutuantes nativos
  [1, 2, 3].forEach(id => {
    paneViews[id] = createPaneView(id);
    reloadBtnViews[id] = createReloadButtonView(id);
  });

  // Carrega a interface construída
  const isDev = process.env.NODE_ENV === 'development' || process.argv.includes('--dev');
  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Remove o menu superior padrão do Windows para visual imersivo
  mainWindow.setMenuBarVisibility(false);

  // Sincroniza o redimensionamento quando a janela do Windows é redimensionada
  mainWindow.on('resize', () => {
    mainWindow.webContents.send('window-resized');
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Handlers IPC para controle das BrowserViews a partir da interface Multi-Guias
ipcMain.on('update-panes-bounds', (event, { boundsMap, isZen }) => {
  if (!mainWindow) return;

  Object.entries(boundsMap).forEach(([idStr, bounds]) => {
    const id = parseInt(idStr);
    const view = paneViews[id];
    const btnView = reloadBtnViews[id];
    if (!view) return;

    if (bounds.visible && bounds.width > 0 && bounds.height > 0) {
      // Anexa a view do site à janela se ainda não estiver anexada
      if (!mainWindow.getBrowserViews().includes(view)) {
        mainWindow.addBrowserView(view);
      }
      view.setBounds({
        x: Math.max(0, Math.floor(bounds.x)),
        y: Math.max(0, Math.floor(bounds.y)),
        width: Math.max(1, Math.floor(bounds.width)),
        height: Math.max(1, Math.floor(bounds.height))
      });

      // No modo Zen/Fullscreen (F10), anexa e eleva a barra flutuante nativa centralizada ao topo
      if (isZen && btnView) {
        if (!mainWindow.getBrowserViews().includes(btnView)) {
          mainWindow.addBrowserView(btnView);
        }
        mainWindow.setTopBrowserView(btnView);
        const barW = btnView._barWidth || 220;
        const barH = btnView._barHeight || 54;
        btnView.setBounds({
          x: Math.max(0, Math.floor(bounds.x + (bounds.width - barW) / 2)),
          y: Math.max(0, Math.floor(bounds.y + 14)),
          width: Math.min(barW, Math.max(1, Math.floor(bounds.width))),
          height: barH
        });
      } else if (btnView) {
        if (mainWindow.getBrowserViews().includes(btnView)) {
          mainWindow.removeBrowserView(btnView);
        }
      }
    } else {
      if (mainWindow.getBrowserViews().includes(view)) {
        mainWindow.removeBrowserView(view);
      }
      if (btnView && mainWindow.getBrowserViews().includes(btnView)) {
        mainWindow.removeBrowserView(btnView);
      }
    }
  });
});

ipcMain.on('pane-navigate', (event, { paneId, url }) => {
  const view = paneViews[paneId];
  if (view && url) {
    view.webContents.loadURL(url).catch(err => {
      console.log(`Erro ao carregar URL na Guia ${paneId}:`, err.message);
    });
  }
});

ipcMain.on('pane-reload', (event, { paneId }) => {
  const view = paneViews[paneId];
  if (view) {
    // Regra do Usuário: até mesmo um refresh na página deve sair do zoom
    resetPaneZoom(paneId);
    view.webContents.reload();
  }
});

// Listener acionado pelo pane-preload.cjs quando o scroll é girado na página
ipcMain.on('pane-scroll-zoom-step', (event, { direction }) => {
  // Identifica qual BrowserView enviou o evento
  const senderWebContents = event.sender;
  for (const [idStr, view] of Object.entries(paneViews)) {
    if (view && view.webContents === senderWebContents) {
      const paneId = parseInt(idStr);
      adjustPaneZoom(paneId, direction);
      break;
    }
  }
});

// Ativa/desativa o modo de zoom por scroll para a guia
ipcMain.on('pane-set-zoom-mode', (event, { paneId, active }) => {
  paneZoomModes[paneId] = !!active;
  const view = paneViews[paneId];
  if (view && !view.webContents.isDestroyed()) {
    view.webContents.send('pane-zoom-mode-update', !!active);
  }
});

// Ajuste direto de zoom (ex: botões ou atalhos)
ipcMain.on('pane-adjust-zoom', (event, { paneId, direction }) => {
  adjustPaneZoom(paneId, direction);
});

// Reset manual de zoom para 100%
ipcMain.on('pane-reset-zoom', (event, { paneId }) => {
  resetPaneZoom(paneId);
});

ipcMain.on('pane-go-back', (event, { paneId }) => {
  const view = paneViews[paneId];
  if (view && view.webContents.canGoBack()) {
    resetPaneZoom(paneId);
    view.webContents.goBack();
  }
});

ipcMain.on('pane-go-forward', (event, { paneId }) => {
  const view = paneViews[paneId];
  if (view && view.webContents.canGoForward()) {
    resetPaneZoom(paneId);
    view.webContents.goForward();
  }
});

ipcMain.on('pane-set-muted', (event, { paneId, muted }) => {
  const view = paneViews[paneId];
  if (view) {
    view.webContents.setAudioMuted(!!muted);
  }
});

ipcMain.on('global-set-muted', (event, { muted }) => {
  [1, 2, 3].forEach(id => {
    const view = paneViews[id];
    if (view) {
      view.webContents.setAudioMuted(!!muted);
    }
  });
});

// =========================================================================
// Kick.com Auto-Chat Emulator Bot Manager
// =========================================================================

const kickBots = {
  1: { active: false, typingTimer: null, loopTimer: null, retryTimer: null, config: null, status: 'idle', nextRunAt: null },
  2: { active: false, typingTimer: null, loopTimer: null, retryTimer: null, config: null, status: 'idle', nextRunAt: null },
  3: { active: false, typingTimer: null, loopTimer: null, retryTimer: null, config: null, status: 'idle', nextRunAt: null }
};

function checkIsKickUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'kick.com' || parsed.hostname.endsWith('.kick.com');
  } catch {
    return url.toLowerCase().includes('kick.com');
  }
}

function notifyKickBotStatus(paneId, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('kick-bot-status', { paneId, ...data });
  }
}

function clearKickBotTimers(paneId) {
  const bot = kickBots[paneId];
  if (!bot) return;
  if (bot.typingTimer) {
    clearTimeout(bot.typingTimer);
    bot.typingTimer = null;
  }
  if (bot.loopTimer) {
    clearTimeout(bot.loopTimer);
    bot.loopTimer = null;
  }
  if (bot.retryTimer) {
    clearTimeout(bot.retryTimer);
    bot.retryTimer = null;
  }
}

function stopKickBot(paneId, reason = 'user_stopped') {
  const bot = kickBots[paneId];
  if (!bot) return;
  clearKickBotTimers(paneId);
  bot.active = false;
  bot.status = 'idle';
  bot.nextRunAt = null;
  notifyKickBotStatus(paneId, { status: 'stopped', reason });
}

function handleKickBotNavigation(paneId, url) {
  const bot = kickBots[paneId];
  if (!bot || !bot.active) return;
  if (!checkIsKickUrl(url)) {
    stopKickBot(paneId, 'navigated_away');
  } else {
    // Continua no Kick: reinicia o ciclo após carregar a nova página/stream
    clearKickBotTimers(paneId);
    bot.retryTimer = setTimeout(() => {
      if (bot.active) {
        runKickBotCycle(paneId, true);
      }
    }, 4000);
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function emulateKickTypeMessage(webContents, message, selector = '[data-testid="chat-input"]') {
  // 1. Localiza o campo de chat e obtém suas coordenadas reais na tela
  const getCoordsCode = `
    (() => {
      const SELETOR = ${JSON.stringify(selector)};
      const campo = document.querySelector(SELETOR) || 
                    document.querySelector('div[contenteditable="true"][data-chat-input]') || 
                    document.querySelector('div[contenteditable="true"]');
      if (!campo) return { found: false };

      campo.scrollIntoView({ behavior: 'instant', block: 'center' });
      const rect = campo.getBoundingClientRect();
      return {
        found: true,
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + rect.height / 2),
        hasText: campo.textContent.trim().length > 0
      };
    })()
  `;

  let info = null;
  try {
    info = await webContents.executeJavaScript(getCoordsCode);
  } catch (err) {
    return { success: false, reason: err.message };
  }

  if (!info || !info.found) {
    return { success: false, reason: 'chat_not_found' };
  }

  // 2. Emula foco e clique real do mouse (mouseDown + mouseUp) nas coordenadas exatas do chat
  webContents.focus();
  webContents.sendInputEvent({
    type: 'mouseDown',
    x: info.x,
    y: info.y,
    button: 'left',
    clickCount: 1
  });
  await sleep(35 + Math.floor(Math.random() * 25));
  webContents.sendInputEvent({
    type: 'mouseUp',
    x: info.x,
    y: info.y,
    button: 'left',
    clickCount: 1
  });
  await sleep(80);

  // Garante o foco no elemento também na árvore DOM
  await webContents.executeJavaScript(`
    (() => {
      const campo = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('div[contenteditable="true"]');
      if (campo) campo.focus();
    })()
  `);
  await sleep(40);

  // 3. Emula limpeza de texto anterior via Ctrl+A e Backspace nativos
  if (info.hasText) {
    webContents.sendInputEvent({ type: 'keyDown', keyCode: 'a', modifiers: ['control'] });
    webContents.sendInputEvent({ type: 'char', keyCode: 'a', modifiers: ['control'] });
    await sleep(30);
    webContents.sendInputEvent({ type: 'keyUp', keyCode: 'a', modifiers: ['control'] });
    await sleep(40);

    webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
    webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
    await sleep(60);

    // Limpeza de segurança na DOM caso o site intercepte o atalho
    await webContents.executeJavaScript(`
      (() => {
        const campo = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('div[contenteditable="true"]');
        if (campo && campo.textContent.length > 0) {
          document.execCommand('selectAll', false, null);
          document.execCommand('delete', false, null);
        }
      })()
    `);
    await sleep(40);
  }

  // 4. Emula digitação real tecla por tecla (keyDown, char, keyUp) com cadência humana
  for (let i = 0; i < message.length; i++) {
    const char = message[i];
    webContents.focus();

    webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: char
    });
    webContents.sendInputEvent({
      type: 'char',
      keyCode: char
    });
    await sleep(25 + Math.floor(Math.random() * 20));
    webContents.sendInputEvent({
      type: 'keyUp',
      keyCode: char
    });

    // Intervalo de digitação humana entre cada caractere (70ms a 140ms)
    await sleep(70 + Math.floor(Math.random() * 70));
  }

  // 5. Verificação: confirma se o texto apareceu no campo; se o framework React não capturou char nativo, insere
  const checkTextCode = `
    (() => {
      const campo = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('div[contenteditable="true"]');
      return campo ? campo.textContent.trim() : '';
    })()
  `;
  const currentText = await webContents.executeJavaScript(checkTextCode);
  if (!currentText.includes(message)) {
    await webContents.executeJavaScript(`
      (() => {
        const campo = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('div[contenteditable="true"]');
        if (campo && !campo.textContent.includes(${JSON.stringify(message)})) {
          campo.focus();
          document.execCommand('insertText', false, ${JSON.stringify(message)});
        }
      })()
    `);
  }

  return { success: true };
}

async function emulateKickSendEnter(webContents, message, selector = '[data-testid="chat-input"]') {
  // 1. Verifica se o texto ainda está presente no campo
  const verifyCode = `
    (() => {
      const SELETOR = ${JSON.stringify(selector)};
      const campo = document.querySelector(SELETOR) || 
                    document.querySelector('div[contenteditable="true"][data-chat-input]') || 
                    document.querySelector('div[contenteditable="true"]');
      if (!campo) return { valid: false, reason: 'chat_not_found' };

      const current = campo.textContent.trim();
      const expected = ${JSON.stringify(message)}.trim();
      if (current !== expected) {
        return { valid: false, reason: 'text_altered' };
      }
      return { valid: true };
    })()
  `;

  let check = null;
  try {
    check = await webContents.executeJavaScript(verifyCode);
  } catch (err) {
    return { success: false, reason: err.message };
  }

  if (!check || !check.valid) {
    return { success: false, reason: check?.reason || 'text_altered' };
  }

  // 2. Emula pressionamento físico nativo da tecla Enter no Chromium
  webContents.focus();
  webContents.sendInputEvent({
    type: 'keyDown',
    keyCode: 'Enter'
  });
  webContents.sendInputEvent({
    type: 'char',
    keyCode: '\r'
  });
  await sleep(40 + Math.floor(Math.random() * 20));
  webContents.sendInputEvent({
    type: 'keyUp',
    keyCode: 'Enter'
  });
  await sleep(120);

  // 3. Dispara evento sintético e aciona botão de envio como garantia caso o React ignore o keyCode nativo
  await webContents.executeJavaScript(`
    (() => {
      const campo = document.querySelector(${JSON.stringify(selector)}) || document.querySelector('div[contenteditable="true"]');
      if (!campo) return;

      const opts = {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
        bubbles: true, cancelable: true
      };
      campo.dispatchEvent(new KeyboardEvent('keydown', opts));
      campo.dispatchEvent(new KeyboardEvent('keyup', opts));

      setTimeout(() => {
        if (campo.textContent.trim().length > 0) {
          const form = campo.closest('form') || campo.parentElement?.parentElement;
          const btn = form?.querySelector('button[type="submit"]') || 
                      document.querySelector('button[data-testid="chat-send-button"]') ||
                      form?.querySelector('button svg')?.closest('button');
          if (btn) btn.click();
        }
      }, 120);
    })()
  `);

  return { success: true };
}

async function runKickBotCycle(paneId, isInitial = false) {
  const bot = kickBots[paneId];
  if (!bot || !bot.active) return;

  const view = paneViews[paneId];
  if (!view || view.webContents.isDestroyed()) {
    stopKickBot(paneId, 'view_destroyed');
    return;
  }

  const {
    message = 'gg',
    selector = '[data-testid="chat-input"]',
    waitBeforeSendMs = 60000
  } = bot.config || {};

  notifyKickBotStatus(paneId, { status: 'typing_attempt', message: `Emulando digitação de "${message}"...` });

  const typeResult = await emulateKickTypeMessage(view.webContents, message, selector);

  if (!typeResult || !typeResult.success) {
    if (typeResult?.reason === 'chat_not_found') {
      notifyKickBotStatus(paneId, { status: 'chat_not_found', message: 'Chat não encontrado. Tentando novamente em 6s...' });
      clearKickBotTimers(paneId);
      bot.retryTimer = setTimeout(() => {
        if (bot.active) runKickBotCycle(paneId);
      }, 6000);
      return;
    } else {
      notifyKickBotStatus(paneId, { status: 'error', error: typeResult?.reason || 'Erro ao digitar' });
      scheduleNextKickCycle(paneId);
      return;
    }
  }

  // Texto digitado com sucesso no campo!
  const waitSec = Math.round(waitBeforeSendMs / 1000);
  notifyKickBotStatus(paneId, {
    status: 'waiting_to_send',
    waitSec,
    sendAt: Date.now() + waitBeforeSendMs,
    message: `Texto visível no campo. Enviando Enter em ${waitSec}s...`
  });

  clearKickBotTimers(paneId);
  bot.typingTimer = setTimeout(async () => {
    if (!bot.active) return;
    if (!view || view.webContents.isDestroyed()) {
      stopKickBot(paneId, 'view_destroyed');
      return;
    }

    const sendResult = await emulateKickSendEnter(view.webContents, message, selector);

    if (sendResult?.success) {
      const nowStr = new Date().toLocaleTimeString();
      notifyKickBotStatus(paneId, { status: 'sent', time: nowStr, message: `Enviado com sucesso às ${nowStr}` });
    } else if (sendResult?.reason === 'text_altered') {
      notifyKickBotStatus(paneId, { status: 'cancelled', message: 'Texto foi alterado no campo, envio cancelado.' });
    } else {
      notifyKickBotStatus(paneId, { status: 'error', error: sendResult?.reason || 'Falha ao pressionar Enter' });
    }

    // Agenda o próximo envio com tempo randômico entre min e max
    scheduleNextKickCycle(paneId);
  }, waitBeforeSendMs);
}

function scheduleNextKickCycle(paneId) {
  const bot = kickBots[paneId];
  if (!bot || !bot.active) return;

  const minMs = bot.config?.minIntervalMs || (10 * 60 * 1000);
  const maxMs = bot.config?.maxIntervalMs || (12 * 60 * 1000);

  const actualMin = Math.min(minMs, maxMs);
  const actualMax = Math.max(minMs, maxMs);
  const delayMs = Math.floor(Math.random() * (actualMax - actualMin + 1)) + actualMin;
  const nextRunAt = Date.now() + delayMs;

  bot.nextRunAt = nextRunAt;
  const delayMinutes = (delayMs / 60000).toFixed(1);

  notifyKickBotStatus(paneId, {
    status: 'scheduled',
    nextRunAt,
    delayMs,
    delayMinutes,
    message: `Próximo envio em ${delayMinutes} min (~${Math.round(delayMs / 1000)}s)`
  });

  clearKickBotTimers(paneId);
  bot.loopTimer = setTimeout(() => {
    if (bot.active) {
      runKickBotCycle(paneId);
    }
  }, delayMs);
}

ipcMain.on('kick-bot-start', (event, { paneId, config }) => {
  const bot = kickBots[paneId];
  if (!bot) return;

  clearKickBotTimers(paneId);
  bot.active = true;
  bot.config = {
    message: config?.message || 'gg',
    waitBeforeSendMs: (parseInt(config?.waitBeforeSendSec) || 60) * 1000,
    minIntervalMs: (parseFloat(config?.minIntervalMin) || 10) * 60 * 1000,
    maxIntervalMs: (parseFloat(config?.maxIntervalMin) || 12) * 60 * 1000,
    selector: config?.selector || '[data-testid="chat-input"]'
  };

  notifyKickBotStatus(paneId, { status: 'started', message: 'Bot ativado. Iniciando primeiro envio...' });
  runKickBotCycle(paneId, true);
});

ipcMain.on('kick-bot-stop', (event, { paneId }) => {
  stopKickBot(paneId, 'user_stopped');
});

ipcMain.on('kick-bot-test', async (event, { paneId, config }) => {
  const view = paneViews[paneId];
  if (!view || view.webContents.isDestroyed()) {
    notifyKickBotStatus(paneId, { status: 'test_result', success: false, error: 'Guia não carregada' });
    return;
  }

  const message = config?.message || 'gg';
  const selector = config?.selector || '[data-testid="chat-input"]';

  notifyKickBotStatus(paneId, { status: 'testing', message: `Emulando digitação de "${message}"...` });
  const typeResult = await emulateKickTypeMessage(view.webContents, message, selector);

  if (!typeResult?.success) {
    notifyKickBotStatus(paneId, { status: 'test_result', success: false, error: typeResult?.reason === 'chat_not_found' ? 'Campo de chat não encontrado na página' : typeResult?.reason });
    return;
  }

  // No teste, aguarda 3s para o usuário ver o texto no campo e então emula o Enter
  setTimeout(async () => {
    if (!view || view.webContents.isDestroyed()) return;
    const sendResult = await emulateKickSendEnter(view.webContents, message, selector);
    notifyKickBotStatus(paneId, {
      status: 'test_result',
      success: sendResult?.success,
      error: sendResult?.reason,
      time: new Date().toLocaleTimeString()
    });
  }, 3000);
});

// ─── Modo Cinema: injeção/remoção de CSS nas BrowserViews ───────────────────
ipcMain.on('pane-inject-css', async (event, { paneId, css }) => {
  const view = paneViews[paneId];
  if (!view || view.webContents.isDestroyed()) return;
  try {
    // Remove CSS anterior se existir
    if (paneCleanCssKeys[paneId]) {
      await view.webContents.removeInsertedCSS(paneCleanCssKeys[paneId]);
      delete paneCleanCssKeys[paneId];
    }
    const key = await view.webContents.insertCSS(css);
    paneCleanCssKeys[paneId] = key;
  } catch (err) {
    console.warn(`Erro ao injetar CSS na Guia ${paneId}:`, err);
  }
});

ipcMain.on('pane-remove-css', async (event, { paneId }) => {
  const view = paneViews[paneId];
  if (!view || view.webContents.isDestroyed()) return;
  if (paneCleanCssKeys[paneId]) {
    try {
      await view.webContents.removeInsertedCSS(paneCleanCssKeys[paneId]);
    } catch (err) {
      console.warn(`Erro ao remover CSS da Guia ${paneId}:`, err);
    }
    delete paneCleanCssKeys[paneId];
  }
});

// Inicialização do Electron
app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
