/**
 * Screen-space ambient occlusion shared state for the post-processing chain.
 *
 * The AO factor is computed from a half-resolution normal + depth prepass and
 * then *sampled by the materials themselves* (like `bakeAo.ts` does for the
 * baked field) so it only scales three's indirect lighting terms: direct light
 * and the PCSS shadow map stay untouched, and the desktop receives the same
 * contact occlusion as the cubies.
 *
 * The uniform objects are shared by every material, so one texture swap in
 * `postfx.ts` updates the whole scene without touching individual materials.
 * Strength stays 0 whenever the post-processing pass is not drawing the main
 * scene (prepass, reflection pass, direct pixel checks), which turns the
 * injected code into an exact no-op.
 */
import * as THREE from 'three';

export interface ScreenAoUniforms {
  map: { value: THREE.Texture };
  strength: { value: number };
  /** Size of the main scene render target in pixels (for gl_FragCoord → UV). */
  size: { value: THREE.Vector2 };
}

function solidTexture(r: number, g: number, b: number): THREE.Texture {
  const texture = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

const neutralAoTexture = solidTexture(255, 255, 255);

export const screenAoUniforms: ScreenAoUniforms = {
  map: { value: neutralAoTexture },
  strength: { value: 0 },
  size: { value: new THREE.Vector2(1, 1) },
};

/** Points the shared uniforms back at the neutral texture after a target is disposed. */
export function resetScreenAo(): void {
  screenAoUniforms.map.value = neutralAoTexture;
  screenAoUniforms.strength.value = 0;
}

export interface ShaderPatchTarget {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
}

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uScreenAoMap;
uniform float uScreenAoStrength;
uniform vec2 uScreenAoSize;
`;

const FRAGMENT_BODY = /* glsl */ `
float screenAo = mix( 1.0, texture2D( uScreenAoMap, gl_FragCoord.xy / max( uScreenAoSize, vec2( 1.0 ) ) ).r, uScreenAoStrength );
reflectedLight.indirectDiffuse *= screenAo;
reflectedLight.indirectSpecular *= screenAo;
#ifdef USE_CLEARCOAT
	clearcoatSpecularIndirect *= screenAo;
#endif
`;

/** Injects the screen-AO sampler into a MeshPhysicalMaterial program. */
export function injectScreenAo(shader: ShaderPatchTarget): void {
  shader.uniforms.uScreenAoMap = screenAoUniforms.map;
  shader.uniforms.uScreenAoStrength = screenAoUniforms.strength;
  shader.uniforms.uScreenAoSize = screenAoUniforms.size;

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${FRAGMENT_BODY}`);
}
