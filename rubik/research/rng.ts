/**
 * 供 research 脚本使用的小型确定性 PRNG。
 *
 * `Math.random` 无法重放，因此一个声称“800 个样本”的基准测试别人无法复现。
 * mulberry32 是一个 32 位生成器，其分布对于打乱序列来说足够好，只有四行代码，
 * 也不需要任何依赖。
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
