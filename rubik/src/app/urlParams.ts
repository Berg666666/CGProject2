/**
 * 在切换魔方尺寸时保留的展示查询参数。
 *
 * 光照、阴影后端和后处理开关是与模式无关的 A/B 设置，
 * 因此诸如 `?size=4&post=off&shadow=pcf` 的链接会在用户点击页眉中的
 * “五阶 5×5”时保留这些设置。目标链接上已有的参数保持不变。
 */
export const PRESENTATION_PARAMS = ['light', 'post', 'shadow', 'nopcss'] as const;

export function carryPresentationParams(currentSearch: string, target: URL): void {
  const current = new URLSearchParams(currentSearch);
  for (const name of PRESENTATION_PARAMS) {
    if (!current.has(name) || target.searchParams.has(name)) continue;
    const value = current.get(name);
    if (value === null) continue;
    target.searchParams.set(name, value);
  }
}
