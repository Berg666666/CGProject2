/**
 * Entry selection: `?size=4` boots the 4x4 mode, `?size=5` boots the 5x5
 * mode, and everything else boots the 3x3 mode. All modes share the UI shell.
 */
import { carryPresentationParams } from './app/urlParams.ts';

const root = document.documentElement;
const requested = new URLSearchParams(location.search).get('size');
const size = requested === '4' ? '4' : requested === '5' ? '5' : '3';
root.dataset.size = size;
document.body.dataset.size = size;

const stage = document.querySelector<HTMLCanvasElement>('#stage');
if (stage) {
  stage.setAttribute(
    'aria-label',
    `3D ${size === '3' ? '三阶' : size === '4' ? '四阶' : '五阶'}魔方：左键拖拽转动某一层，右键拖拽旋转视角`,
  );
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

for (const link of document.querySelectorAll<HTMLAnchorElement>('.mode-switch a')) {
  if (link.dataset.mode === size) {
    link.classList.add('is-active');
    link.setAttribute('aria-current', 'page');
  }

  // Fade the current page out before the reload. Without it the browser snaps
  // from one mode's shell to the next; the old HTML (3x3 controls / brand)
  // would also paint for a frame before the new entry script corrects it.
  link.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.button !== 0 && event.type === 'click') return;

    const target = new URL(link.href, location.href);
    // Carry presentation settings (lighting preset, post-processing toggles,
    // shadow backend) across modes so an A/B link survives a size switch.
    carryPresentationParams(location.search, target);

    if (link.dataset.mode === size) {
      event.preventDefault();
      return;
    }

    event.preventDefault();
    if (reducedMotion.matches) {
      location.assign(target.href);
      return;
    }

    root.classList.add('is-leaving');
    window.setTimeout(() => location.assign(target.href), 170);
  });
}

// Returning through the back/forward cache must not restore a faded-out page.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) root.classList.remove('is-leaving');
});

function showBootFailure(error: unknown): void {
  console.error(error);
  document.documentElement.classList.add('is-ready');
  const status = document.querySelector<HTMLElement>('#status');
  if (!status) return;
  const message = error instanceof Error ? error.message : String(error);
  status.textContent = /webgl/i.test(message)
    ? '当前浏览器或设备无法初始化 WebGL2，请升级浏览器或开启硬件加速'
    : '应用初始化失败，请刷新页面后重试';
  status.dataset.tone = 'busy';
}

const load =
  size === '4' ? import('./main4.ts') : size === '5' ? import('./main5.ts') : import('./main.ts');
void load.catch(showBootFailure);
