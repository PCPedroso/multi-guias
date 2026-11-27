import { SEARCH_ENGINES, POPULAR_PRESETS } from './presets.js';
import { Storage } from './storage.js';
import { SplitterManager } from './splitters.js';
import { ConflictDiagnostics } from './diagnostics.js';

class MultiGuiasApp {
  constructor() {
    this.state = Storage.getCurrentState();
    this.settings = Storage.getSettings();
    this.maximizedPaneId = null;
    this.isGlobalMuted = !!this.settings.isGlobalMuted;

    this.diagnostics = new ConflictDiagnostics(this);
    this.initElements();
    this.initSplitters();
    this.initEventListeners();
    this.applyTheme(this.settings.theme || 'theme-dark');
    this.applyLayout(this.state.layout, false);
    this.loadSavedPanes();
    this.updateMasterMuteUI();
    if (this.isGlobalMuted) { this.toggleGlobalMute(true); }
    this.renderWorkspacesList();
  }

  initElements() {
    this.workspace = document.getElementById('split-workspace');
    this.viewport = document.getElementById('workspace-viewport');
    this.activeCountText = document.getElementById('active-count-text');
    this.layoutButtons = document.querySelectorAll('.layout-btn');
    
    // Modals
    this.modalWorkspaces = document.getElementById('modal-workspaces');
    this.modalShortcuts = document.getElementById('modal-shortcuts');
    this.workspacesGrid = document.getElementById('workspaces-grid');
    this.toastContainer = document.getElementById('toast-container');

    this.isElectron = !!(window.electronAPI?.isElectron);

    // Panes instances
    this.panes = [1, 2, 3].map(id => ({
      id,
      element: document.getElementById(`pane-${id}`),
      titleEl: document.getElementById(`pane-${id}-title`),
      inputEl: document.getElementById(`pane-${id}-input`),
      iframeEl: document.getElementById(`pane-${id}-iframe`),
      speedDialEl: document.getElementById(`pane-${id}-speed-dial`),
      progressBar: document.querySelector(`#pane-${id} .pane-progress-bar`),
      clearBtn: document.querySelector(`#pane-${id} .btn-clear-url`),
      muteBtn: document.getElementById(`pane-${id}-mute`),
      zoomToggleBtn: document.getElementById(`pane-${id}-zoom-toggle`),
      zoomBadgeEl: document.getElementById(`pane-${id}-zoom-badge`),
      // Elementos do Kick Auto-Chat Emulator Bot
      kickWrapper: document.getElementById(`pane-${id}-kick-wrapper`),
      kickBtnGroup: document.getElementById(`pane-${id}-kick-btn-group`),
      kickBotBtn: document.getElementById(`pane-${id}-kick-bot`),
      kickGearBtn: document.getElementById(`pane-${id}-kick-gear`),
      kickMenu: document.getElementById(`pane-${id}-kick-menu`),
      kickStatusPill: document.getElementById(`pane-${id}-kick-status-pill`),
      kickMsgInput: document.getElementById(`pane-${id}-kick-msg`),
      kickWaitInput: document.getElementById(`pane-${id}-kick-wait`),
      kickMinInput: document.getElementById(`pane-${id}-kick-min`),
      kickMaxInput: document.getElementById(`pane-${id}-kick-max`),
      kickStatusBox: document.getElementById(`pane-${id}-kick-status-box`),
      kickStatusText: document.getElementById(`pane-${id}-kick-status-text`),
      kickCountdown: document.getElementById(`pane-${id}-kick-countdown`),
      kickToggleBtn: document.getElementById(`pane-${id}-kick-toggle-btn`),
      kickTestBtn: document.getElementById(`pane-${id}-kick-test-btn`),
      cleanViewBtn: document.getElementById(`pane-${id}-clean-view`),
      // Barra flutuante (Full Screen / Zen Mode)
      floatingBar: document.getElementById(`pane-${id}-floating-bar`),
      floatingReloadBtn: document.getElementById(`pane-${id}-floating-reload`),
      floatingCleanViewBtn: document.getElementById(`pane-${id}-floating-clean-view`),
      floatingMuteBtn: document.getElementById(`pane-${id}-floating-mute`),
      floatingZoomBtn: document.getElementById(`pane-${id}-floating-zoom`),
      isKickBotActive: false,
      kickBotState: { status: 'idle', nextRunAt: null, sendAt: null },
      zoomFactor: 1.0,
      isZoomScrollActive: false,
      isMuted: false,
      isPlayingAudio: false,
      isCleanViewActive: false,
      history: [],
      historyIndex: -1,
      currentUrl: ''
    }));

    // Listeners do Electron para BrowserView em modo desktop
    if (this.isElectron) {
      window.electronAPI.onUrlChanged(({ paneId, url }) => {
        const pane = this.panes.find(p => p.id === paneId);
        if (pane) {
          pane.currentUrl = url;
          pane.inputEl.value = url;
          pane.clearBtn.classList.add('has-text');
          try {
            const parsed = new URL(url);
            pane.titleEl.textContent = parsed.hostname.replace('www.', '');
          } catch {
            pane.titleEl.textContent = url;
          }
          this.checkKickBotVisibility(pane);
          this.resetCleanView(pane); // Desativa Modo Cinema ao navegar
          this.persistState();
        }
      });

      window.electronAPI.onKickBotStatus((data) => {
        this.handleKickBotStatus(data);
      });

      window.electronAPI.onZoomChanged(({ paneId, zoom }) => {
        this.handleZoomChanged(paneId, zoom);
      });

      window.electronAPI.onTitleChanged(({ paneId, title }) => {
        const pane = this.panes.find(p => p.id === paneId);
        if (pane && title) {
          pane.titleEl.textContent = title.length > 25 ? title.substring(0, 25) + '...' : title;
        }
      });

      window.electronAPI.onAudioStateChanged(({ paneId, isPlaying }) => {
        this.handleAudioStateChanged(paneId, isPlaying);
      });

      window.electronAPI.onLoadingChanged(({ paneId, loading }) => {
        const pane = this.panes.find(p => p.id === paneId);
        if (pane) {
          if (loading) pane.progressBar.classList.add('loading');
          else pane.progressBar.classList.remove('loading');
        }
      });

      // ResizeObserver para manter as BrowserViews perfeitamente alinhadas aos painéis
      const resizeObserver = new ResizeObserver(() => {
        this.syncPaneBounds();
      });
      this.panes.forEach(pane => {
        const wrapper = pane.element.querySelector('.pane-content-wrapper');
        if (wrapper) resizeObserver.observe(wrapper);
      });
      window.addEventListener('resize', () => this.syncPaneBounds());
    }

    // Renderiza speed dials e menus de presets, inicializa Kick Bot e monitora diagnósticos
    const savedKickSettings = Storage.getKickBotSettings();
    this.panes.forEach(pane => {
      this.diagnostics.monitorPane(pane);
      this.renderSpeedDial(pane);
      this.renderPresetsMenu(pane);
      this.bindPaneEvents(pane);

      // Configuração inicial dos campos do Kick Bot
      if (pane.kickMsgInput) pane.kickMsgInput.value = savedKickSettings.message || 'gg';
      if (pane.kickWaitInput) pane.kickWaitInput.value = savedKickSettings.waitBeforeSendSec || 60;
      if (pane.kickMinInput) pane.kickMinInput.value = savedKickSettings.minIntervalMin || 10;
      if (pane.kickMaxInput) pane.kickMaxInput.value = savedKickSettings.maxIntervalMin || 12;

      this.bindKickBotEvents(pane);
      this.checkKickBotVisibility(pane);
      this.bindCleanViewEvents(pane);
    });
    // Contador visual contínuo (atualiza a cada 1 segundo os tempos restantes)
    setInterval(() => {
      this.updateKickBotCountdowns();
    }, 1000);
  }

  syncPaneBounds() {
    if (!this.isElectron || !window.electronAPI?.updateBounds) return;
    const isZen = document.body.classList.contains('is-zen-mode') || !!document.fullscreenElement;
    const boundsMap = {};
    this.panes.forEach(pane => {
      const wrapper = pane.element.querySelector('.pane-content-wrapper');
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const isVisible = pane.element.offsetParent !== null && pane.currentUrl !== '';
      boundsMap[pane.id] = {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible: isVisible
      };
    });
    window.electronAPI.updateBounds({ boundsMap, isZen });
  }

  initSplitters() {
    this.splitterManager = new SplitterManager(this.workspace, () => {
      this.persistState();
      this.syncPaneBounds();
    });
  }

  // =========================================================================
  // Layout Management (1, 2 e 3 Telas)
  // =========================================================================

  applyLayout(layoutName, notify = true) {
    this.state.layout = layoutName;

    // Remove classes anteriores
    this.workspace.className = 'split-workspace ' + layoutName;

    // Atualiza botões ativos no header
    this.layoutButtons.forEach(btn => {
      if (btn.dataset.layout === layoutName) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    // Reorganiza a estrutura DOM caso seja layout híbrido (1+2 ou 2+1)
    this.restructureDOMForLayout(layoutName);

    // Atualiza contagem de guias ativas
    const activeCount = this.getActivePanesCount(layoutName);
    this.state.activePanesCount = activeCount;
    this.activeCountText.textContent = `${activeCount} Guia${activeCount > 1 ? 's' : ''}`;

    // Equaliza as proporções ao trocar de layout
    this.splitterManager.equalizeCurrentLayout();

    this.persistState();
    setTimeout(() => this.syncPaneBounds(), 50);

    if (notify) {
      this.showToast(`Layout alterado: ${this.getLayoutFriendlyName(layoutName)}`);
    }
  }

  getActivePanesCount(layout) {
    if (layout === 'layout-1-col') return 1;
    if (layout.startsWith('layout-2')) return 2;
    return 3;
  }

  getLayoutFriendlyName(layout) {
    switch (layout) {
      case 'layout-1-col': return '1 Guia (Foco Total)';
      case 'layout-2-cols': return '2 Colunas (50/50)';
      case 'layout-2-rows': return '2 Linhas Horizontais';
      case 'layout-3-cols': return '3 Colunas (33/33/33)';
      case 'layout-1-plus-2': return '1 Principal + 2 Empilhadas';
      case 'layout-2-plus-1': return '2 Empilhadas + 1 Principal';
      case 'layout-3-rows': return '3 Linhas Horizontais';
      default: return layout;
    }
  }

  restructureDOMForLayout(layout) {
    const splitter12 = document.querySelector('.splitter-1-2');
    const splitter23 = document.querySelector('.splitter-2-3');
    if (!splitter12 || !splitter23) return;

    // Configura direções dos splitters sem mover nenhum nó do DOM
    if (layout === 'layout-2-rows' || layout === 'layout-3-rows') {
      splitter12.dataset.direction = 'horizontal';
      splitter23.dataset.direction = 'horizontal';
    } else if (layout === 'layout-1-plus-2') {
      splitter12.dataset.direction = 'vertical';
      splitter23.dataset.direction = 'horizontal';
    } else if (layout === 'layout-2-plus-1') {
      splitter12.dataset.direction = 'horizontal';
      splitter23.dataset.direction = 'vertical';
    } else {
      splitter12.dataset.direction = 'vertical';
      splitter23.dataset.direction = 'vertical';
    }
  }

  // =========================================================================
  // Pane Navigation & URL Handling
  // =========================================================================

  bindPaneEvents(pane) {
    const paneEl = pane.element;

    // Focus state no clique do painel
    paneEl.addEventListener('mousedown', () => {
      this.setActivePaneFocus(pane.id);
    });

    // Input Enter ou Go
    pane.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.navigatePane(pane, pane.inputEl.value);
      }
    });

    pane.inputEl.addEventListener('input', () => {
      if (pane.inputEl.value.trim().length > 0) {
        pane.clearBtn.classList.add('has-text');
      } else {
        pane.clearBtn.classList.remove('has-text');
      }
    });

    const goBtn = paneEl.querySelector('.btn-go-url');
    if (goBtn) {
      goBtn.addEventListener('click', () => {
        this.navigatePane(pane, pane.inputEl.value);
      });
    }

    // Botão Limpar URL
    if (pane.clearBtn) {
      pane.clearBtn.addEventListener('click', () => {
        pane.inputEl.value = '';
        pane.clearBtn.classList.remove('has-text');
        pane.inputEl.focus();
      });
    }

    // Botões de navegação
    paneEl.querySelector('.btn-nav-reload').addEventListener('click', () => {
      this.reloadPane(pane);
    });

    paneEl.querySelector('.btn-nav-home').addEventListener('click', () => {
      this.showSpeedDial(pane);
    });

    paneEl.querySelector('.btn-nav-back').addEventListener('click', () => {
      if (this.isElectron && window.electronAPI?.goBack) {
        window.electronAPI.goBack(pane.id);
      } else if (pane.historyIndex > 0) {
        pane.historyIndex--;
        this.loadUrlInIframe(pane, pane.history[pane.historyIndex], false);
      }
    });

    paneEl.querySelector('.btn-nav-forward').addEventListener('click', () => {
      if (this.isElectron && window.electronAPI?.goForward) {
        window.electronAPI.goForward(pane.id);
      } else if (pane.historyIndex < pane.history.length - 1) {
        pane.historyIndex++;
        this.loadUrlInIframe(pane, pane.history[pane.historyIndex], false);
      }
    });

    // Eventos do Webview / Iframe
    if (pane.isElectron) {
      pane.iframeEl.addEventListener('did-start-loading', () => {
        pane.progressBar.classList.add('loading');
      });
      pane.iframeEl.addEventListener('did-stop-loading', () => {
        pane.progressBar.classList.remove('loading');
      });
      pane.iframeEl.addEventListener('page-title-updated', (e) => {
        if (e.title) {
          pane.titleEl.textContent = e.title.length > 25 ? e.title.substring(0, 25) + '...' : e.title;
        }
      });
      pane.iframeEl.addEventListener('did-navigate', (e) => {
        pane.currentUrl = e.url;
        pane.inputEl.value = e.url;
        pane.clearBtn.classList.add('has-text');
        this.persistState();
      });
      pane.iframeEl.addEventListener('did-navigate-in-page', (e) => {
        if (e.isMainFrame) {
          pane.currentUrl = e.url;
          pane.inputEl.value = e.url;
          pane.clearBtn.classList.add('has-text');
          this.persistState();
        }
      });
    } else {
      pane.iframeEl.addEventListener('load', () => {
        pane.progressBar.classList.remove('loading');
      });
    }

    // Pop-out em nova janela
    paneEl.querySelector('.btn-popout').addEventListener('click', () => {
      if (pane.currentUrl) {
        window.open(pane.currentUrl, '_blank');
      } else if (pane.inputEl.value) {
        window.open(this.parseUrlOrSearch(pane.inputEl.value), '_blank');
      }
    });

    // Maximizar guia individual (Foco temporário)
    paneEl.querySelector('.btn-maximize-pane').addEventListener('click', () => {
      this.toggleMaximizePane(pane.id);
    });

    if (pane.muteBtn) {
      pane.muteBtn.addEventListener('click', () => {
        this.togglePaneMute(pane);
      });
    }

    // Botão Modo Lupa / Zoom com Scroll
    if (pane.zoomToggleBtn) {
      pane.zoomToggleBtn.addEventListener('click', () => {
        this.togglePaneZoomMode(pane);
      });
    }

    // Badge Indicador de Zoom (Clique restaura 100%)
    if (pane.zoomBadgeEl) {
      pane.zoomBadgeEl.addEventListener('click', () => {
        this.resetPaneZoom(pane);
      });
    }

    // Permite também dar zoom com o scroll do mouse diretamente sobre a barra de navegação da guia!
    const paneNavbar = paneEl.querySelector('.pane-navbar');
    if (paneNavbar) {
      paneNavbar.addEventListener('wheel', (e) => {
        // Se estiver sobre a barra de navegação, scroll ajusta o zoom diretamente (+5% / -5%)
        e.preventDefault();
        const direction = e.deltaY < 0 ? 'in' : 'out';
        this.adjustPaneZoom(pane, direction);
      }, { passive: false });
    }

    // ── Barra flutuante centralizada (Full Screen / Zen Mode) ──────────────
    // Reload
    if (pane.floatingReloadBtn) {
      pane.floatingReloadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        pane.floatingReloadBtn.classList.add('spinning');
        setTimeout(() => pane.floatingReloadBtn.classList.remove('spinning'), 600);
        this.reloadPane(pane);
      });
    }
    // Modo Cinema
    if (pane.floatingCleanViewBtn) {
      pane.floatingCleanViewBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleCleanView(pane);
      });
    }
    // Mudo
    if (pane.floatingMuteBtn) {
      pane.floatingMuteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleMutePane(pane);
      });
    }
    // Zoom reset
    if (pane.floatingZoomBtn) {
      pane.floatingZoomBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.resetPaneZoom(pane);
      });
    }

    // Iframe Load Handler
    pane.iframeEl.addEventListener('load', () => {
      pane.progressBar.classList.remove('loading');
    });
  }

  transformEmbedUrl(rawUrl) {
    try {
      // 1. YouTube transformations
      // https://www.youtube.com/watch?v=VIDEO_ID
      const ytWatchMatch = rawUrl.match(/(?:https?:\/\/)?(?:www\.)?youtube\.com\/watch\?(?:.*&)?v=([a-zA-Z0-9_-]+)/i);
      if (ytWatchMatch && ytWatchMatch[1]) {
        return `https://www.youtube-nocookie.com/embed/${ytWatchMatch[1]}?enablejsapi=1&autoplay=0`;
      }

      // https://youtu.be/VIDEO_ID
      const ytShortMatch = rawUrl.match(/(?:https?:\/\/)?youtu\.be\/([a-zA-Z0-9_-]+)/i);
      if (ytShortMatch && ytShortMatch[1]) {
        return `https://www.youtube-nocookie.com/embed/${ytShortMatch[1]}?enablejsapi=1&autoplay=0`;
      }

      // https://www.youtube.com/shorts/VIDEO_ID
      const ytShortsMatch = rawUrl.match(/(?:https?:\/\/)?(?:www\.)?youtube\.com\/shorts\/([a-zA-Z0-9_-]+)/i);
      if (ytShortsMatch && ytShortsMatch[1]) {
        return `https://www.youtube-nocookie.com/embed/${ytShortsMatch[1]}?enablejsapi=1&autoplay=0`;
      }

      // 2. Vimeo transformation
      const vimeoMatch = rawUrl.match(/(?:https?:\/\/)?(?:www\.)?vimeo\.com\/(\d+)/i);
      if (vimeoMatch && vimeoMatch[1]) {
        return `https://player.vimeo.com/video/${vimeoMatch[1]}`;
      }

      // 3. Spotify transformation
      const spotifyMatch = rawUrl.match(/(?:https?:\/\/)?open\.spotify\.com\/(track|album|playlist|episode)\/([a-zA-Z0-9]+)/i);
      if (spotifyMatch && spotifyMatch[1] && spotifyMatch[2]) {
        return `https://open.spotify.com/embed/${spotifyMatch[1]}/${spotifyMatch[2]}`;
      }
    } catch {
      // Mantém original se houver erro
    }
    return rawUrl;
  }

  parseUrlOrSearch(query) {
    const trimmed = query.trim();
    if (!trimmed) return '';

    // Atalhos especiais de busca (ex: "yt: lofi" ou "youtube: trailer")
    if (/^(yt:|youtube:)/i.test(trimmed)) {
      const searchTerm = trimmed.replace(/^(yt:|youtube:)\s*/i, '');
      return `https://www.youtube-nocookie.com/embed?listType=search&list=${encodeURIComponent(searchTerm)}`;
    }

    // Verifica se é uma URL válida ou se parece com domínio
    const hasProtocol = /^https?:\/\//i.test(trimmed);
    const looksLikeUrl = /^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?(\/.*)?$/i.test(trimmed) || trimmed.startsWith('localhost:');

    let finalUrl = '';
    if (hasProtocol) {
      finalUrl = trimmed;
    } else if (looksLikeUrl) {
      finalUrl = 'https://' + trimmed;
    } else {
      // É uma busca padrão
      const engine = SEARCH_ENGINES.find(e => e.id === this.settings.defaultSearchEngine) || SEARCH_ENGINES[0];
      return engine.url + encodeURIComponent(trimmed);
    }

    // Transforma URLs para versões compatíveis com iframe e multi-guias
    return this.transformEmbedUrl(finalUrl);
  }

  navigatePane(pane, rawInput) {
    if (!rawInput || !rawInput.trim()) {
      this.showSpeedDial(pane);
      return;
    }

    const targetUrl = this.parseUrlOrSearch(rawInput);
    this.loadUrlInIframe(pane, targetUrl, true);
  }

  loadUrlInIframe(pane, url, pushHistory = true) {
    pane.currentUrl = url;
    pane.inputEl.value = url;
    pane.clearBtn.classList.add('has-text');

    // Atualiza título da guia
    try {
      const parsed = new URL(url);
      pane.titleEl.textContent = parsed.hostname.replace('www.', '');
    } catch {
      pane.titleEl.textContent = url;
    }

    // Gerencia histórico
    if (pushHistory) {
      if (pane.historyIndex < pane.history.length - 1) {
        pane.history = pane.history.slice(0, pane.historyIndex + 1);
      }
      pane.history.push(url);
      pane.historyIndex = pane.history.length - 1;
    }

    // Oculta speed dial e exibe iframe / view
    pane.speedDialEl.style.display = 'none';

    // Barra de progresso animada
    pane.progressBar.classList.add('loading');
    this.diagnostics.log(`Guia ${pane.id}`, 'Navigate', `Carregando URL: ${url}`);
    
    if (this.isElectron && window.electronAPI?.navigate) {
      pane.iframeEl.style.display = 'none';
      window.electronAPI.navigate(pane.id, url);
      setTimeout(() => this.syncPaneBounds(), 50);
    } else {
      pane.iframeEl.style.display = 'block';
      pane.iframeEl.src = url;
    }

    this.checkKickBotVisibility(pane);
    this.persistState();
  }

  reloadPane(pane) {
    if (pane.currentUrl) {
      // Regra do Usuário: até mesmo um refresh na página deve sair do zoom
      this.resetPaneZoom(pane);
      pane.progressBar.classList.add('loading');
      this.diagnostics.log(`Guia ${pane.id}`, 'Reload', `Recarregando URL: ${pane.currentUrl}`);
      if (this.isElectron && window.electronAPI?.reload) {
        window.electronAPI.reload(pane.id);
      } else {
        pane.iframeEl.src = pane.currentUrl;
      }
      this.showToast(`Guia ${pane.id} recarregada`);
    }
  }

  showSpeedDial(pane) {
    this.resetPaneZoom(pane);
    pane.currentUrl = '';
    pane.inputEl.value = '';
    pane.clearBtn.classList.remove('has-text');
    pane.titleEl.textContent = `Guia ${pane.id}`;
    pane.speedDialEl.style.display = 'flex';
    if (this.isElectron) {
      this.syncPaneBounds();
    } else {
      pane.iframeEl.src = 'about:blank';
      pane.iframeEl.style.display = 'none';
    }
    this.checkKickBotVisibility(pane);
    this.persistState();
  }

  setActivePaneFocus(paneId) {
    this.panes.forEach(p => {
      if (p.id === paneId) {
        p.element.classList.add('is-focused');
      } else {
        p.element.classList.remove('is-focused');
      }
    });
  }

  toggleMaximizePane(paneId) {
    if (this.maximizedPaneId === paneId) {
      // Desmaximizar: restaura layout original
      this.maximizedPaneId = null;
      this.applyLayout(this.state.layout, false);
      this.showToast('Visualização normal restaurada');
    } else {
      // Maximizar temporariamente este painel
      this.maximizedPaneId = paneId;
      this.panes.forEach(p => {
        if (p.id === paneId) {
          p.element.style.display = 'flex';
          p.element.style.flex = '1 1 100%';
          p.element.style.width = '100%';
          p.element.style.height = '100%';
        } else {
          p.element.style.display = 'none';
        }
      });
      document.querySelectorAll('.splitter-handle').forEach(s => s.style.display = 'none');
      this.showToast(`Guia ${paneId} em foco total (Pressione Esc para sair)`);
    }

    setTimeout(() => this.syncPaneBounds(), 50);
  }

  // =========================================================================
  // Speed Dial & Presets Rendering
  // =========================================================================

  renderSpeedDial(pane) {
    const speedDial = pane.speedDialEl;
    let html = `
      <div class="speed-dial-hero">
        <h3>🚀 Guia ${pane.id} Pronta</h3>
        <p>Selecione um atalho rápido ou digite um link/pesquisa acima</p>
      </div>
      <div class="speed-dial-grid">
    `;

    POPULAR_PRESETS.forEach(cat => {
      cat.items.slice(0, 2).forEach(item => {
        html += `
          <div class="speed-dial-card" data-url="${item.url}">
            <span class="card-icon">${item.icon}</span>
            <span class="card-name">${item.name}</span>
            <span class="card-desc">${item.desc}</span>
          </div>
        `;
      });
    });

    html += `
      </div>
      <div class="iframe-security-banner">
        <span>💡</span>
        <p><strong>Dica de Navegação:</strong> A maioria das ferramentas e páginas web funcionam perfeitamente aqui. Caso algum site com proteção avançada não carregue, utilize o botão <strong>↗ (Popout)</strong> no topo para abrir direto em uma janela do navegador.</p>
      </div>
    `;

    speedDial.innerHTML = html;

    speedDial.querySelectorAll('.speed-dial-card').forEach(card => {
      card.addEventListener('click', () => {
        const url = card.dataset.url;
        this.navigatePane(pane, url);
      });
    });
  }

  renderPresetsMenu(pane) {
    const menu = pane.element.querySelector('.presets-menu');
    const btn = pane.element.querySelector('.btn-presets');
    let html = '';

    POPULAR_PRESETS.forEach(category => {
      html += `<div class="preset-category-title">${category.category}</div>`;
      category.items.forEach(item => {
        html += `
          <div class="preset-item" data-url="${item.url}">
            <span>${item.icon}</span>
            <span>${item.name}</span>
            <span class="preset-item-badge">${item.badge}</span>
          </div>
        `;
      });
    });

    menu.innerHTML = html;

    // Toggle dropdown
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.presets-menu').forEach(m => {
        if (m !== menu) m.classList.remove('open');
      });
      menu.classList.toggle('open');
    });

    // Clique no item de preset
    menu.querySelectorAll('.preset-item').forEach(item => {
      item.addEventListener('click', () => {
        const url = item.dataset.url;
        this.navigatePane(pane, url);
        menu.classList.remove('open');
      });
    });

    // Fecha ao clicar fora
    document.addEventListener('click', () => {
      menu.classList.remove('open');
    });
  }

  // =========================================================================
  // Workspaces & Persistência
  // =========================================================================

  persistState() {
    const stateToSave = {
      layout: this.state.layout,
      activePanesCount: this.state.activePanesCount,
      panes: this.panes.map(p => ({
        url: p.currentUrl,
        title: p.titleEl.textContent
      }))
    };
    Storage.saveCurrentState(stateToSave);
  }

  loadSavedPanes() {
    if (this.state.panes && Array.isArray(this.state.panes)) {
      this.state.panes.forEach((saved, index) => {
        if (this.panes[index] && saved.url) {
          this.loadUrlInIframe(this.panes[index], saved.url, true);
        } else if (this.panes[index]) {
          this.showSpeedDial(this.panes[index]);
        }
      });
    }
  }

  renderWorkspacesList() {
    const workspaces = Storage.getWorkspaces();
    this.workspacesGrid.innerHTML = '';

    workspaces.forEach(ws => {
      const card = document.createElement('div');
      card.className = 'workspace-card';
      card.innerHTML = `
        <div class="workspace-card-info">
          <h4>${ws.name}</h4>
          <p>${this.getLayoutFriendlyName(ws.layout)} • ${ws.panes.length} guias configuradas</p>
        </div>
        <div class="workspace-card-actions">
          <button class="btn-workspace-load" data-id="${ws.id}">Carregar</button>
          <button class="btn-workspace-delete" data-id="${ws.id}">🗑️</button>
        </div>
      `;

      card.querySelector('.btn-workspace-load').addEventListener('click', () => {
        this.loadWorkspace(ws);
        this.modalWorkspaces.classList.remove('open');
      });

      card.querySelector('.btn-workspace-delete').addEventListener('click', () => {
        Storage.deleteWorkspace(ws.id);
        this.renderWorkspacesList();
        this.showToast('Workspace removido');
      });

      this.workspacesGrid.appendChild(card);
    });
  }

  loadWorkspace(ws) {
    this.applyLayout(ws.layout);
    ws.panes.forEach((p, idx) => {
      if (this.panes[idx]) {
        if (p.url) {
          this.loadUrlInIframe(this.panes[idx], p.url, true);
        } else {
          this.showSpeedDial(this.panes[idx]);
        }
      }
    });
    this.showToast(`Workspace carregado: ${ws.name}`);
  }

  saveCurrentAsWorkspace(name) {
    if (!name.trim()) return;
    const newWs = {
      id: 'ws-' + Date.now(),
      name: name.trim(),
      layout: this.state.layout,
      panes: this.panes.map(p => ({
        url: p.currentUrl,
        title: p.titleEl.textContent
      }))
    };
    Storage.saveWorkspace(newWs);
    this.renderWorkspacesList();
    this.showToast(`Workspace "${name}" salvo com sucesso!`);
  }

  // =========================================================================
  // Global Event Listeners & Shortcuts
  // =========================================================================

  initEventListeners() {
    // Botões de layout
    this.layoutButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const layout = btn.dataset.layout;
        this.applyLayout(layout);
      });
    });

    // Equalizar
    // Master Mute Global
    const btnMasterMute = document.getElementById('btn-master-mute');
    if (btnMasterMute) {
      btnMasterMute.addEventListener('click', () => {
        this.toggleGlobalMute();
      });
    }

    const btnEqualize = document.getElementById('btn-equalize');
    if (btnEqualize) {
      btnEqualize.addEventListener('click', () => {
        this.splitterManager.equalizeCurrentLayout();
        this.showToast('Painéis equalizados com sucesso');
      });
    }

    // Recarregar todas
    const btnReloadAll = document.getElementById('btn-reload-all');
    if (btnReloadAll) {
      btnReloadAll.addEventListener('click', () => {
        this.panes.forEach(pane => {
          if (pane.currentUrl) this.reloadPane(pane);
        });
        this.showToast('Todas as guias foram recarregadas');
      });
    }

    // Modal Workspaces
    const btnWorkspaces = document.getElementById('btn-workspaces');
    if (btnWorkspaces) {
      btnWorkspaces.addEventListener('click', () => {
        this.renderWorkspacesList();
        this.modalWorkspaces.classList.add('open');
      });
    }
    const btnCloseWorkspaces = document.getElementById('btn-close-workspaces');
    if (btnCloseWorkspaces) {
      btnCloseWorkspaces.addEventListener('click', () => {
        this.modalWorkspaces.classList.remove('open');
      });
    }
    const btnSaveWorkspace = document.getElementById('btn-save-workspace') || document.getElementById('btn-save-new-workspace');
    if (btnSaveWorkspace) {
      btnSaveWorkspace.addEventListener('click', () => {
        const input = document.getElementById('workspace-name-input') || document.getElementById('new-workspace-name');
        if (input) {
          this.saveCurrentAsWorkspace(input.value);
          input.value = '';
        }
      });
    }

    // Modal Atalhos
    const btnShortcuts = document.getElementById('btn-shortcuts');
    if (btnShortcuts) {
      btnShortcuts.addEventListener('click', () => {
        this.modalShortcuts.classList.add('open');
      });
    }
    const btnCloseShortcuts = document.getElementById('btn-close-shortcuts');
    if (btnCloseShortcuts) {
      btnCloseShortcuts.addEventListener('click', () => {
        this.modalShortcuts.classList.remove('open');
      });
    }

    // Alternar Tema
    const btnThemeToggle = document.getElementById('btn-theme-toggle');
    if (btnThemeToggle) {
      btnThemeToggle.addEventListener('click', () => {
        const themes = ['theme-dark', 'theme-cyber', 'theme-light'];
        const currentIdx = themes.indexOf(this.settings.theme || 'theme-dark');
        const nextTheme = themes[(currentIdx + 1) % themes.length];
        this.applyTheme(nextTheme);
      });
    }

    // Botão Modo Imersivo no Header (F10)
    const btnToggleZen = document.getElementById('btn-toggle-zen') || document.getElementById('btn-fullscreen');
    if (btnToggleZen) {
      btnToggleZen.addEventListener('click', () => {
        this.toggleZenMode();
      });
    }

    // Badge de saída do modo imersivo
    const zenPill = document.getElementById('zen-exit-pill');
    if (zenPill) {
      zenPill.addEventListener('click', () => {
        this.toggleZenMode(false);
      });
    }

    // Fechar modais ao clicar no backdrop
    [this.modalWorkspaces, this.modalShortcuts].forEach(modal => {
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) modal.classList.remove('open');
        });
      }
    });

    // Recuperação de foco ao passar o mouse sobre o header e barras da aplicação
    document.querySelectorAll('.app-header, .pane-navbar, .splitter-handle, .zen-exit-pill').forEach(el => {
      el.addEventListener('mouseenter', () => {
        window.focus();
      });
    });

    // Atalhos globais de teclado (com Capture para máxima prioridade)
    const handleKeydown = (e) => {
      const isF10 = e.key === 'F10' || e.code === 'F10' || e.keyCode === 121 || e.which === 121;
      const isAltZ = e.altKey && (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ');

      // F10 ou Alt+Z: Alterna a ocultação do painel de colunas e barras de navegação (Modo Imersivo)
      if (isF10 || isAltZ) {
        e.preventDefault();
        e.stopPropagation();
        this.toggleZenMode();
        return;
      }

      // F11: Tela cheia + Modo Imersivo
      if (e.key === 'F11' || e.code === 'F11') {
        this.toggleZenMode(true, false);
      }

      // Esc para fechar modais, sair do modo imersivo ou desmaximizar painel
      if (e.key === 'Escape' || e.code === 'Escape') {
        if (document.body.classList.contains('is-zen-mode')) {
          this.toggleZenMode(false, true);
          return;
        }
        if (this.modalWorkspaces) this.modalWorkspaces.classList.remove('open');
        if (this.modalShortcuts) this.modalShortcuts.classList.remove('open');
        if (this.maximizedPaneId) {
          this.toggleMaximizePane(this.maximizedPaneId);
        }
      }

      // Alt + 1, 2, 3, 4
      if (e.altKey && (e.key === '1' || e.code === 'Digit1')) {
        e.preventDefault();
        this.applyLayout('layout-1-col');
      } else if (e.altKey && (e.key === '2' || e.code === 'Digit2')) {
        e.preventDefault();
        this.applyLayout('layout-2-cols');
      } else if (e.altKey && (e.key === '3' || e.code === 'Digit3')) {
        e.preventDefault();
        this.applyLayout('layout-3-cols');
      } else if (e.altKey && (e.key === '4' || e.code === 'Digit4')) {
        e.preventDefault();
        this.applyLayout('layout-1-plus-2');
      } else if (e.altKey && (e.key === 'e' || e.key === 'E' || e.code === 'KeyE')) {
        e.preventDefault();
        this.splitterManager.equalizeCurrentLayout();
        this.showToast('Painéis equalizados');
      } else if (e.altKey && (e.key === 'r' || e.key === 'R' || e.code === 'KeyR')) {
        e.preventDefault();
        this.panes.forEach(pane => {
          if (pane.currentUrl) this.reloadPane(pane);
        });
      }
    };

    window.addEventListener('keydown', handleKeydown, { capture: true });
    document.addEventListener('keydown', handleKeydown, { capture: true });

    // Escuta saída nativa de tela cheia
    document.addEventListener('fullscreenchange', () => {
      const isFullscreen = !!document.fullscreenElement;
      if (!isFullscreen && document.body.classList.contains('is-zen-mode')) {
        this.toggleZenMode(false, false);
      }
    });
  }

  toggleZenMode(forcedState = null, triggerNativeFullscreen = false) {
    const isZen = forcedState !== null ? forcedState : !document.body.classList.contains('is-zen-mode');
    const zenPill = document.getElementById('zen-exit-pill');

    if (isZen) {
      document.body.classList.add('is-zen-mode');
      
      if (triggerNativeFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      }

      if (zenPill) {
        zenPill.classList.add('visible-temporarily');
        setTimeout(() => {
          zenPill.classList.remove('visible-temporarily');
        }, 3500);
      }

      this.showToast('Barras ocultadas (F10 ou Esc para restaurar)');
    } else {
      document.body.classList.remove('is-zen-mode');

      if (triggerNativeFullscreen && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }

      if (zenPill) {
        zenPill.classList.remove('visible-temporarily');
      }

      this.showToast('Barras e painel superior restaurados');
    }

    setTimeout(() => this.syncPaneBounds(), 50);
  }


  // =========================================================================
  // Controle de Áudio & Mute (Global e por Guia)
  // =========================================================================

  toggleGlobalMute(forceState) {
    this.isGlobalMuted = typeof forceState === 'boolean' ? forceState : !this.isGlobalMuted;
    
    // Atualiza estado no Electron se disponível
    if (this.isElectron && window.electronAPI?.setGlobalMute) {
      window.electronAPI.setGlobalMute(this.isGlobalMuted);
    }

    // Atualiza o estado de todas as guias
    this.panes.forEach(pane => {
      pane.isMuted = this.isGlobalMuted;
      this.updatePaneMuteUI(pane);
      
      // Fallback para iframes em modo web
      if (!this.isElectron && pane.iframeEl) {
        try {
          const doc = pane.iframeEl.contentDocument || pane.iframeEl.contentWindow?.document;
          if (doc) {
            doc.querySelectorAll('video, audio').forEach(el => { el.muted = this.isGlobalMuted; });
          }
        } catch {}
      }
    });

    this.updateMasterMuteUI();
    this.settings.isGlobalMuted = this.isGlobalMuted;
    Storage.saveSettings(this.settings);

    this.showToast(this.isGlobalMuted ? '🔇 Áudio Silenciado em Todas as Guias' : '🔊 Áudio Ativado em Todas as Guias');
  }

  setPaneMuted(pane, isMuted) {
    pane.isMuted = !!isMuted;
    
    if (this.isElectron && window.electronAPI?.setMuted) {
      window.electronAPI.setMuted(pane.id, pane.isMuted);
    }

    // Fallback para iframes
    if (!this.isElectron && pane.iframeEl) {
      try {
        const doc = pane.iframeEl.contentDocument || pane.iframeEl.contentWindow?.document;
        if (doc) {
          doc.querySelectorAll('video, audio').forEach(el => { el.muted = pane.isMuted; });
        }
      } catch {}
    }

    this.updatePaneMuteUI(pane);
    this.showToast(pane.isMuted ? `🔇 Guia ${pane.id} Silenciada` : `🔊 Guia ${pane.id} com Áudio Ativo`);
  }

  togglePaneMute(pane) {
    this.setPaneMuted(pane, !pane.isMuted);
  }

  handleAudioStateChanged(paneId, isPlaying) {
    const pane = this.panes.find(p => p.id === paneId);
    if (pane) {
      pane.isPlayingAudio = !!isPlaying;
      if (pane.muteBtn) {
        pane.muteBtn.classList.toggle('is-playing-audio', pane.isPlayingAudio);
      }
      pane.element.classList.toggle('has-audio-playing', pane.isPlayingAudio);
    }
  }

  updatePaneMuteUI(pane) {
    if (!pane.muteBtn) return;
    const volOn = pane.muteBtn.querySelector('.icon-vol-on');
    const volOff = pane.muteBtn.querySelector('.icon-vol-off');
    
    pane.muteBtn.classList.toggle('is-muted', pane.isMuted);
    pane.muteBtn.title = pane.isMuted ? `Desmutar Guia ${pane.id}` : `Silenciar Guia ${pane.id}`;
    
    if (volOn) volOn.style.display = pane.isMuted ? 'none' : 'block';
    if (volOff) volOff.style.display = pane.isMuted ? 'block' : 'none';

    // Sincroniza ícone na barra flutuante
    if (pane.floatingMuteBtn) {
      pane.floatingMuteBtn.classList.toggle('muted', pane.isMuted);
      const fOn = pane.floatingMuteBtn.querySelector('.icon-vol-on');
      const fOff = pane.floatingMuteBtn.querySelector('.icon-vol-off');
      if (fOn) fOn.style.display = pane.isMuted ? 'none' : 'block';
      if (fOff) fOff.style.display = pane.isMuted ? 'block' : 'none';
    }
  }

  updateMasterMuteUI() {
    const btn = document.getElementById('btn-master-mute');
    if (!btn) return;
    
    const volOn = btn.querySelector('.icon-vol-on');
    const volOff = btn.querySelector('.icon-vol-off');
    const label = document.getElementById('master-mute-label');

    btn.classList.toggle('is-muted-active', this.isGlobalMuted);
    btn.title = this.isGlobalMuted ? 'Ativar som de todas as guias [Alt + M]' : 'Silenciar todo o áudio de todas as guias [Alt + M]';

    if (volOn) volOn.style.display = this.isGlobalMuted ? 'none' : 'block';
    if (volOff) volOff.style.display = this.isGlobalMuted ? 'block' : 'none';
    if (label) label.textContent = this.isGlobalMuted ? 'Silenciado' : 'Som Ativo';
  }

  // =========================================================================
  // Controle de Zoom Individual por Guia
  // =========================================================================

  togglePaneZoomMode(pane) {
    // Permite alternar zoom via clique ou informa a instrução do gesto
    this.adjustPaneZoom(pane, 'in');
    this.showToast(`🔍 Guia ${pane.id}: Dica: Segure o Botão Esquerdo + Scroll para zoom instantâneo!`);
  }

  adjustPaneZoom(pane, direction) {
    if (this.isElectron && window.electronAPI?.adjustZoom) {
      window.electronAPI.adjustZoom(pane.id, direction);
    } else {
      // Fallback para iframes em modo web puro
      const delta = direction === 'in' ? 0.05 : -0.05;
      let next = Math.round((pane.zoomFactor + delta) * 100) / 100;
      if (next < 0.3) next = 0.3;
      if (next > 3.0) next = 3.0;
      this.handleZoomChanged(pane.id, next);
    }
  }

  resetPaneZoom(pane) {
    if (this.isElectron && window.electronAPI?.resetZoom) {
      window.electronAPI.resetZoom(pane.id);
    } else {
      this.handleZoomChanged(pane.id, 1.0);
    }
    this.showToast(`Guia ${pane.id}: Zoom restaurado para 100%`);
  }

  handleZoomChanged(paneId, zoomFactor) {
    const pane = this.panes.find(p => p.id === paneId);
    if (!pane) return;

    pane.zoomFactor = zoomFactor;
    const percent = Math.round(zoomFactor * 100);

    // Atualiza o badge indicador de zoom
    if (pane.zoomBadgeEl) {
      pane.zoomBadgeEl.textContent = `${percent}%`;
      // Exibe o badge se diferente de 100%
      if (percent !== 100) {
        pane.zoomBadgeEl.classList.add('visible');
      } else {
        pane.zoomBadgeEl.classList.remove('visible');
      }
    }

    // Se estiver em modo web puro (iframe), aplica CSS transform
    if (!this.isElectron && pane.iframeEl) {
      if (percent === 100) {
        pane.iframeEl.style.transform = '';
        pane.iframeEl.style.width = '100%';
        pane.iframeEl.style.height = '100%';
      } else {
        pane.iframeEl.style.transformOrigin = 'top left';
        pane.iframeEl.style.transform = `scale(${zoomFactor})`;
        pane.iframeEl.style.width = `${100 / zoomFactor}%`;
        pane.iframeEl.style.height = `${100 / zoomFactor}%`;
      }
    }

    // Feedback flutuante com percentual
    this.showToast(`🔍 Guia ${pane.id}: Zoom em ${percent}%`);
  }

  // =========================================================================
  // Kick.com Auto-Chat Emulator Bot
  // =========================================================================

  isKickUrl(url) {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      return parsed.hostname === 'kick.com' || parsed.hostname.endsWith('.kick.com');
    } catch {
      return url.toLowerCase().includes('kick.com');
    }
  }

  checkKickBotVisibility(pane) {
    if (!pane.kickWrapper) return;
    const onKick = this.isKickUrl(pane.currentUrl);
    if (onKick) {
      pane.kickWrapper.style.display = 'inline-flex';
    } else {
      pane.kickWrapper.style.display = 'none';
      pane.kickMenu?.classList.remove('open');
      if (pane.isKickBotActive) {
        this.stopKickBot(pane, 'navigated_away');
      }
    }
  }

  bindKickBotEvents(pane) {
    if (!pane.kickBotBtn || !pane.kickGearBtn) return;

    // Botão principal: liga/desliga com um clique
    pane.kickBotBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleKickBot(pane);
    });

    // Botão de engrenagem: abre/fecha o menu de configurações
    pane.kickGearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.presets-menu, .kick-bot-menu').forEach(m => {
        if (m !== pane.kickMenu) m.classList.remove('open');
      });
      pane.kickMenu?.classList.toggle('open');
    });

    // Botão de alternar dentro do menu
    pane.kickToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleKickBot(pane);
    });

    // Botão de teste dentro do menu
    pane.kickTestBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.testKickBot(pane);
    });

    // Salvar configurações ao alterar inputs
    const saveInputs = () => {
      const settings = {
        message: pane.kickMsgInput?.value.trim() || 'gg',
        waitBeforeSendSec: parseInt(pane.kickWaitInput?.value) || 60,
        minIntervalMin: parseFloat(pane.kickMinInput?.value) || 10,
        maxIntervalMin: parseFloat(pane.kickMaxInput?.value) || 12
      };
      Storage.saveKickBotSettings(settings);

      // Sincroniza os inputs com as outras guias
      this.panes.forEach(p => {
        if (p !== pane) {
          if (p.kickMsgInput) p.kickMsgInput.value = settings.message;
          if (p.kickWaitInput) p.kickWaitInput.value = settings.waitBeforeSendSec;
          if (p.kickMinInput) p.kickMinInput.value = settings.minIntervalMin;
          if (p.kickMaxInput) p.kickMaxInput.value = settings.maxIntervalMin;
        }
      });
    };

    [pane.kickMsgInput, pane.kickWaitInput, pane.kickMinInput, pane.kickMaxInput].forEach(inp => {
      inp?.addEventListener('change', saveInputs);
    });

    // Evita fechar o menu ao clicar dentro dele
    pane.kickMenu?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    // Fecha ao clicar fora
    document.addEventListener('click', () => {
      pane.kickMenu?.classList.remove('open');
    });
  }

  toggleKickBot(pane) {
    if (pane.isKickBotActive) {
      this.stopKickBot(pane, 'user_stopped');
    } else {
      this.startKickBot(pane);
    }
  }

  startKickBot(pane) {
    const config = {
      message: pane.kickMsgInput?.value.trim() || 'gg',
      waitBeforeSendSec: parseInt(pane.kickWaitInput?.value) || 60,
      minIntervalMin: parseFloat(pane.kickMinInput?.value) || 10,
      maxIntervalMin: parseFloat(pane.kickMaxInput?.value) || 12,
      selector: '[data-testid="chat-input"]'
    };

    pane.isKickBotActive = true;
    pane.kickBtnGroup?.classList.add('active');
    pane.kickBotBtn?.setAttribute('title', `Kick Bot: Ativo ("${config.message}")`);
    if (pane.kickStatusPill) {
      pane.kickStatusPill.className = 'kick-status-pill active';
      pane.kickStatusPill.textContent = 'Ativo';
    }
    if (pane.kickToggleBtn) {
      pane.kickToggleBtn.className = 'kick-btn kick-btn-toggle active';
      pane.kickToggleBtn.textContent = 'Pausar Bot';
    }
    if (pane.kickStatusText) {
      pane.kickStatusText.textContent = `Ativado! Digitando "${config.message}" no chat...`;
    }

    if (this.isElectron && window.electronAPI?.startKickBot) {
      window.electronAPI.startKickBot(pane.id, config);
    }

    this.showToast(`Kick Bot ativado na Guia ${pane.id} ("${config.message}")`);
  }

  stopKickBot(pane, reason = 'user_stopped') {
    pane.isKickBotActive = false;
    pane.kickBotState = { status: 'idle', nextRunAt: null, sendAt: null };
    pane.kickBtnGroup?.classList.remove('active');
    pane.kickBotBtn?.setAttribute('title', 'Kick Bot: Clique para ativar envio de "gg"');
    if (pane.kickStatusPill) {
      pane.kickStatusPill.className = 'kick-status-pill idle';
      pane.kickStatusPill.textContent = 'Desativado';
    }
    if (pane.kickToggleBtn) {
      pane.kickToggleBtn.className = 'kick-btn kick-btn-toggle';
      pane.kickToggleBtn.textContent = 'Ativar Bot';
    }
    if (pane.kickCountdown) {
      pane.kickCountdown.style.display = 'none';
      pane.kickCountdown.textContent = '';
    }
    if (pane.kickStatusText) {
      pane.kickStatusText.textContent = reason === 'navigated_away'
        ? 'Bot pausado automaticamente pois saiu do Kick.'
        : 'Bot pausado pelo usuário.';
    }

    if (this.isElectron && window.electronAPI?.stopKickBot) {
      window.electronAPI.stopKickBot(pane.id);
    }

    if (reason === 'user_stopped') {
      this.showToast(`Kick Bot desativado na Guia ${pane.id}`);
    }
  }

  testKickBot(pane) {
    const config = {
      message: pane.kickMsgInput?.value.trim() || 'gg',
      selector: '[data-testid="chat-input"]'
    };

    if (pane.kickStatusText) {
      pane.kickStatusText.textContent = `[Teste] Digitando "${config.message}" no chat...`;
    }
    if (pane.kickCountdown) {
      pane.kickCountdown.style.display = 'block';
      pane.kickCountdown.textContent = 'Aguardando 3s e enviando Enter...';
    }

    if (this.isElectron && window.electronAPI?.testKickBot) {
      window.electronAPI.testKickBot(pane.id, config);
    }
  }

  handleKickBotStatus(data) {
    const { paneId, status, message, error, time, nextRunAt, sendAt, waitSec, delayMinutes } = data;
    const pane = this.panes.find(p => p.id === paneId);
    if (!pane) return;

    pane.kickBotState.status = status;

    if (status === 'started' || status === 'typing_attempt') {
      pane.isKickBotActive = true;
      pane.kickBtnGroup?.classList.add('active');
      if (pane.kickStatusPill) {
        pane.kickStatusPill.className = 'kick-status-pill active';
        pane.kickStatusPill.textContent = 'Digitando...';
      }
      if (pane.kickStatusText) pane.kickStatusText.textContent = message || 'Digitando texto no chat...';
      if (pane.kickCountdown) pane.kickCountdown.style.display = 'none';
    } else if (status === 'waiting_to_send') {
      pane.kickBotState.sendAt = sendAt;
      if (pane.kickStatusPill) {
        pane.kickStatusPill.className = 'kick-status-pill active';
        pane.kickStatusPill.textContent = 'Texto Visível';
      }
      if (pane.kickStatusText) pane.kickStatusText.textContent = 'Texto digitado no campo do chat.';
      if (pane.kickCountdown) {
        pane.kickCountdown.style.display = 'block';
        pane.kickCountdown.textContent = `Enviando Enter em ${waitSec}s...`;
      }
    } else if (status === 'sent') {
      pane.kickBotState.sendAt = null;
      if (pane.kickStatusText) pane.kickStatusText.textContent = `Enviado com sucesso às ${time}!`;
      if (pane.kickCountdown) pane.kickCountdown.textContent = 'Enviado! Calculando próximo intervalo...';
      this.showToast(`Guia ${pane.id}: Mensagem enviada no Kick!`);
    } else if (status === 'scheduled') {
      pane.kickBotState.sendAt = null;
      pane.kickBotState.nextRunAt = nextRunAt;
      if (pane.kickStatusPill) {
        pane.kickStatusPill.className = 'kick-status-pill active';
        pane.kickStatusPill.textContent = 'Aguardando';
      }
      if (pane.kickStatusText) pane.kickStatusText.textContent = `Próximo envio em ~${delayMinutes} min (randômico)`;
      if (pane.kickCountdown) pane.kickCountdown.style.display = 'block';
    } else if (status === 'chat_not_found') {
      if (pane.kickStatusText) pane.kickStatusText.textContent = '⚠️ ' + (message || 'Chat não encontrado. Tentando novamente...');
    } else if (status === 'cancelled') {
      pane.kickBotState.sendAt = null;
      if (pane.kickStatusText) pane.kickStatusText.textContent = '⚠️ ' + message;
    } else if (status === 'error') {
      if (pane.kickStatusText) pane.kickStatusText.textContent = '❌ Erro: ' + (error || 'Desconhecido');
    } else if (status === 'test_result') {
      if (data.success) {
        if (pane.kickStatusText) pane.kickStatusText.textContent = `✅ Teste concluído com sucesso às ${time}!`;
        if (pane.kickCountdown) pane.kickCountdown.textContent = 'Enter enviado ao chat com sucesso.';
        this.showToast(`Guia ${pane.id}: Teste Kick enviado com sucesso!`);
      } else {
        if (pane.kickStatusText) pane.kickStatusText.textContent = `❌ Falha no teste: ${error}`;
        if (pane.kickCountdown) pane.kickCountdown.style.display = 'none';
      }
    } else if (status === 'stopped') {
      this.stopKickBot(pane, data.reason);
    }
  }

  updateKickBotCountdowns() {
    const now = Date.now();
    this.panes.forEach(pane => {
      if (!pane.isKickBotActive) return;

      if (pane.kickBotState.sendAt && pane.kickBotState.sendAt > now) {
        const remainSec = Math.ceil((pane.kickBotState.sendAt - now) / 1000);
        if (pane.kickCountdown) {
          pane.kickCountdown.style.display = 'block';
          pane.kickCountdown.textContent = `Enviando Enter em ${remainSec}s...`;
        }
        pane.kickBotBtn?.setAttribute('title', `Kick Bot: Enviando Enter em ${remainSec}s`);
      } else if (pane.kickBotState.nextRunAt && pane.kickBotState.nextRunAt > now) {
        const totalSec = Math.ceil((pane.kickBotState.nextRunAt - now) / 1000);
        const m = Math.floor(totalSec / 60);
        const s = totalSec % 60;
        const sPad = s < 10 ? '0' + s : s;
        const timeStr = `${m}m ${sPad}s`;
        if (pane.kickCountdown) {
          pane.kickCountdown.style.display = 'block';
          pane.kickCountdown.textContent = `Próximo envio em ${timeStr}`;
        }
        pane.kickBotBtn?.setAttribute('title', `Kick Bot: Próximo envio em ${timeStr}`);
      }
    });
  }

  applyTheme(themeName) {
    document.body.className = document.body.classList.contains('is-zen-mode') ? `${themeName} is-zen-mode` : themeName;
    this.settings.theme = themeName;
    Storage.saveSettings(this.settings);
    const name = themeName === 'theme-cyber' ? 'Cyberpunk' : (themeName === 'theme-light' ? 'Claro' : 'Escuro');
    this.showToast(`Tema: ${name}`);
  }

  showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>✨</span><span>${message}</span>`;
    this.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 2400);
  }
  // ─── Modo Cinema: oculta todos os overlays, mostra apenas o vídeo ──────────

  // CSS injetado na BrowserView para esconder tudo exceto o vídeo/canvas
  static CLEAN_VIEW_CSS = `
    /* Modo Cinema — Multi-Guias */
    body > * {
      visibility: hidden !important;
      pointer-events: none !important;
    }
    video, canvas {
      visibility: visible !important;
      pointer-events: auto !important;
      position: fixed !important;
      top: 0 !important; left: 0 !important;
      width: 100vw !important; height: 100vh !important;
      z-index: 2147483647 !important;
      object-fit: contain !important;
      background: #000 !important;
    }
    /* Necessário para frameworks SPA (Nuxt/Vue/React) que envolhem tudo num root */
    #__nuxt, #app, #root, body {
      visibility: visible !important;
      background: #000 !important;
    }
    /* Reesconde filhos do root que não sejam video/canvas */
    #__nuxt > *:not(video):not(canvas),
    #app > *:not(video):not(canvas),
    #root > *:not(video):not(canvas) {
      visibility: hidden !important;
    }
  `;

  bindCleanViewEvents(pane) {
    if (!pane.cleanViewBtn) return;
    pane.cleanViewBtn.addEventListener('click', () => {
      this.toggleCleanView(pane);
    });
  }

  toggleCleanView(pane) {
    if (!this.isElectron) return;
    pane.isCleanViewActive = !pane.isCleanViewActive;
    if (pane.isCleanViewActive) {
      pane.cleanViewBtn?.classList.add('active');
      pane.floatingCleanViewBtn?.classList.add('active');
      window.electronAPI.injectCSS(pane.id, MultiGuiasApp.CLEAN_VIEW_CSS);
      this.showToast(`🎬 Guia ${pane.id}: Modo Cinema ativado`);
    } else {
      pane.cleanViewBtn?.classList.remove('active');
      pane.floatingCleanViewBtn?.classList.remove('active');
      window.electronAPI.removeCSS(pane.id);
      this.showToast(`👁 Guia ${pane.id}: Modo Cinema desativado`);
    }
  }

  // Chamado automaticamente ao navegar — desativa sem toast
  resetCleanView(pane) {
    if (!pane.isCleanViewActive) return;
    pane.isCleanViewActive = false;
    pane.cleanViewBtn?.classList.remove('active');
    pane.floatingCleanViewBtn?.classList.remove('active');
    if (this.isElectron && window.electronAPI?.removeCSS) {
      window.electronAPI.removeCSS(pane.id);
    }
  }

}

// Inicializa a aplicação ao carregar a página
window.addEventListener('DOMContentLoaded', () => {
  new MultiGuiasApp();
});

