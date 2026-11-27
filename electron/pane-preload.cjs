const { ipcRenderer } = require('electron');

let isLeftMouseDown = false;
let isZoomingWithWheel = false;

// Monitora o estado do botão esquerdo do mouse
window.addEventListener('mousedown', (event) => {
  if (event.button === 0) { // 0 = Botão Esquerdo
    isLeftMouseDown = true;
    isZoomingWithWheel = false;
  }
}, { capture: true, passive: true });

window.addEventListener('mouseup', (event) => {
  if (event.button === 0) {
    isLeftMouseDown = false;
    isZoomingWithWheel = false;
  }
}, { capture: true, passive: true });

// Caso o cursor saia da janela durante o clique
window.addEventListener('blur', () => {
  isLeftMouseDown = false;
  isZoomingWithWheel = false;
});

// Intercepta o scroll: se o botão esquerdo estiver pressionado (ou event.buttons === 1), aplica o zoom!
window.addEventListener('wheel', (event) => {
  // event.buttons & 1 indica que o botão primário (esquerdo) está sendo pressionado durante a rolagem
  const leftPressed = (event.buttons & 1) === 1 || isLeftMouseDown;

  if (leftPressed) {
    // Cancela o scroll padrão da página
    event.preventDefault();
    event.stopPropagation();
    isZoomingWithWheel = true;

    // Remove qualquer seleção de texto indesejada iniciada ao segurar o botão esquerdo
    try {
      const sel = window.getSelection();
      if (sel && sel.removeAllRanges) {
        sel.removeAllRanges();
      }
    } catch {}

    // deltaY < 0 é rolagem para cima (Zoom In), deltaY > 0 é rolagem para baixo (Zoom Out)
    const direction = event.deltaY < 0 ? 'in' : 'out';
    ipcRenderer.send('pane-scroll-zoom-step', { direction });
  }
}, { passive: false, capture: true });
