/**
 * 用户“减少动态效果”偏好的唯一来源。
 *
 * CSS 媒体查询已经禁用了过渡效果，但画布还有自己的动画（相机缓动、拆解缓动、高亮脉冲）。
 * 在这里读取同一个查询条件，可以让整个页面的行为保持一致。
 * 由于各个视图每一帧都会查询它，因此缓存结果；同时做了环境判断，
 * 让基于 Node 的检查也能导入使用它的模块。
 */
let cached: boolean | null = null;

export function prefersReducedMotion(): boolean {
  if (cached === null) {
    cached =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return cached;
}
