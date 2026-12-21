/**
 * 入口选择：`?size=4` 启动 4x4 模式，`?size=5` 启动 5x5 模式，其他情况均启动 3x3 模式。
 * 所有模式共用同一套 UI 外壳。
 */
import { carryPresentationParams } from './app/urlParams.ts';

const root = document.documentElement;
const requested = new URLSearchParams(location.search).get('size');
const size = requested === '4' ? '4' : requested === '5' ? '5' : '3';
root.dataset.size = size;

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

  // 在重新加载前先将当前页淡出。否则浏览器会直接从一种模式的外壳跳到另一种；
  // 而且在新入口脚本修正之前，旧的 HTML（3x3 控件 / 品牌标识）还会先绘制一帧。
  link.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (event.button !== 0 && event.type === 'click') return;

    const target = new URL(link.href, location.href);
    // 将展示相关设置（光照预设、后处理开关、阴影后端）带到目标模式，
    // 这样 A/B 对比链接在切换尺寸后仍能保留这些参数。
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

// 通过前进/后退缓存返回页面时，不能恢复成已经淡出的状态。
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
