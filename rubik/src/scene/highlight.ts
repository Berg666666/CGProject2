/**
 * Sticker highlight: the GLSL that lights up a layer before it is turned.
 *
 * The hover cue answers a question the cursor cannot ("which layer will this
 * drag move?"), so the whole layer glows while the pointer rests on any sticker
 * of it. It is done as an *injection* rather than with `emissive` because the
 * rim has to follow the sticker's own local frame: a uniform emissive would wash
 * the whole face, while this adds light only near the sticker's border, which
 * reads as an edge without changing the colour the render check classifies.
 *
 * The uniforms are per material, so each sticker carries its own amount; the
 * view eases them independently when the hovered layer changes.
 */
import * as THREE from 'three';
import { injectScreenAo } from './screenAo.ts';

/** Colour of the hover rim; matches the HUD accent. */
export const HIGHLIGHT_COLOR = 0x6f9bff;

export interface StickerHighlight {
  /** 0..1; the shader multiplies its rim by this, so it doubles as the fade. */
  amount: { value: number };
  /** Seconds; drives the breathing so the cue reads as "live". */
  time: { value: number };
  color: { value: THREE.Color };
  /** Half the sticker's edge length in the piece's local units. */
  halfSize: { value: number };
}

/** Declarations appended after `#include <common>` in the vertex stage. */
const VERTEX_PARS = /* glsl */ `
varying vec3 vHLLocal;
varying vec3 vHLNormal;
`;

/** Appended after `#include <begin_vertex>`. */
const VERTEX_BODY = /* glsl */ `
vHLLocal = position;
vHLNormal = normal;
`;

/** Declarations appended after `#include <common>` in the fragment stage. */
const FRAGMENT_PARS = /* glsl */ `
uniform float uHLAmount;
uniform float uHLTime;
uniform float uHLHalfSize;
uniform vec3 uHLColor;
varying vec3 vHLLocal;
varying vec3 vHLNormal;
`;

/**
 * Appended after `#include <emissivemap_fragment>`, i.e. after
 * `vec3 totalEmissiveRadiance = emissive;` is in scope.
 *
 * Three terms, all in the sticker's local frame:
 *   - `hlRim` is the border band, from the unstretched `position` rather than
 *     from UVs (the rounded box's UVs are per-face and would put the seam in a
 *     different place on the bevel).
 *   - `hlFacing` keeps the bevel dark: object-space +z is the sticker's outward
 *     face, while the box's side walls have z ~ 0 and would otherwise glow from
 *     an edge-on camera.
 *   - `hlPulse` is a slow sine so the cue does not look like a static tint.
 */
const FRAGMENT_BODY = /* glsl */ `
float hlRim = smoothstep( 0.58, 1.0, max( abs( vHLLocal.x ), abs( vHLLocal.y ) ) / uHLHalfSize );
float hlFacing = smoothstep( 0.30, 0.90, vHLNormal.z );
float hlPulse = 0.72 + 0.28 * sin( uHLTime * 3.4 );
totalEmissiveRadiance += uHLColor * uHLAmount * hlFacing * hlPulse * ( 0.14 + 0.86 * hlRim );
`;

/**
 * Injects the rim into a sticker material and returns its uniforms.
 *
 * Every sticker gets its own material instance (that is what makes a per-piece
 * `uHLAmount` possible), but all of them share a single compiled program:
 * `customProgramCacheKey` is constant, and the injected source is identical.
 * The black body never goes through this path, so it keeps the stock program.
 */
export function withHighlight(
  material: THREE.MeshPhysicalMaterial,
  halfSize: number,
  color: number,
): StickerHighlight {
  const uniforms: StickerHighlight = {
    amount: { value: 0 },
    time: { value: 0 },
    color: { value: new THREE.Color(color) },
    halfSize: { value: halfSize },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHLAmount = uniforms.amount;
    shader.uniforms.uHLTime = uniforms.time;
    shader.uniforms.uHLHalfSize = uniforms.halfSize;
    shader.uniforms.uHLColor = uniforms.color;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAGMENT_BODY}`);
    injectScreenAo(shader);
  };

  // The default key is `onBeforeCompile.toString()`, which would collide with
  // the body material's stock shader; a constant keeps the 54 sticker materials
  // on one program while leaving the body alone.
  material.customProgramCacheKey = () => 'sticker-highlight';

  return uniforms;
}
