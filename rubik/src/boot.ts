/**
 * Entry selection: `?size=4` boots the 4x4 mode, `?size=5` boots the 5x5
 * mode, and everything else boots the 3x3 mode. All modes share the UI shell.
 */
const requested = new URLSearchParams(location.search).get('size');
const size = requested === '4' ? '4' : requested === '5' ? '5' : '3';
document.body.dataset.size = size;
const stage = document.querySelector<HTMLCanvasElement>('#stage');
if (stage) stage.setAttribute('aria-label', `3D ${size === '3' ? '三阶' : size === '4' ? '四阶' : '五阶'}魔方：左键拖拽转动某一层，右键拖拽旋转视角`);

for (const link of document.querySelectorAll<HTMLAnchorElement>('.mode-switch a')) {
  if (link.dataset.mode === size) {
    link.classList.add('is-active');
    link.setAttribute('aria-current', 'page');
  }
}

if (size === '4') {
  void import('./main4.ts');
} else if (size === '5') {
  void import('./main5.ts');
} else {
  void import('./main.ts');
}
