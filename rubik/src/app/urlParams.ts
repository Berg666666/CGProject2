/**
 * Presentation query parameters that survive switching cube size.
 *
 * Lighting, shadow backend and post-processing toggles are mode-independent
 * A/B settings, so a link such as `?size=4&post=off&shadow=pcf` keeps them
 * when the user clicks "五阶 5×5" in the header. Parameters already present on
 * the target link are left untouched.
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
