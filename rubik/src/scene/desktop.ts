/**
 * The virtual desktop the cube floats above.
 *
 * This replaces the old invisible `ShadowMaterial` catcher: the shadow now
 * lands on a surface the eye can read as a table. Three details let it do that
 * without disturbing the rest of the app:
 *
 *   - `FrontSide` only. Orbiting under the desk shows the cube, not the
 *     underside of a plane, which matches what the transparent catcher used to
 *     give and keeps the D face readable.
 *   - A soft-edged rectangular `alphaMap` fades the border into the backdrop,
 *     so the slab never shows a hard edge or a visible seam with the fog.
 *   - `userData.hideInRenderCheck` marks it for the offscreen face check, which
 *     needs the cube alone or its hue classifier would sample the desk.
 */
import * as THREE from 'three';
import { injectScreenAo } from './screenAo.ts';
import { injectPlanarReflection } from './planarReflection.ts';

/**
 * Height of the desk surface.
 *
 * Deliberately well below the cube: the lowest sticker sits at -1.48, so a gap
 * of about 1.6 units (half a cube) reads as "floating". The gap is also what
 * makes the shadow useful — with a directional key light the shadow is
 * projected onto the desk, so its offset from the cube is the visual cue that
 * the cube has no support.
 */
export const DESKTOP_Y = -3.1;

export interface Desktop {
  /** Everything that belongs to the desk, so a debug view can hide it. */
  group: THREE.Group;
  /** The surface itself, the only thing that receives the shadow. */
  surface: THREE.Mesh;
  /** Kept so the post-processing hooks can be installed before first compile. */
  material: THREE.MeshPhysicalMaterial;
}

/**
 * Soft-edged rectangular mask, used as `alphaMap`.
 *
 * `alphaMap` reads the *green channel*, so the mask has to be a grey ramp, not
 * white-on-transparent. Four linear gradients are multiplied together: white in
 * the middle, black at each border. Corners get darkened twice, which is what
 * gives the slab its rounded look without needing a blur filter.
 *
 * A radial mask was the obvious first choice, but it turns the desk into a
 * circular pool of light; a rectangle with soft edges still reads as a table.
 */
function createFadeTexture(size = 512, margin = 0.16): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d')!;
  const edge = Math.round(size * margin);

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);

  // Multiply four one-axis ramps over the whole canvas: each fills the middle
  // with white and only darkens its own border. Canvas gradients clamp past
  // their endpoints, so a single fillRect per side is enough.
  ctx.globalCompositeOperation = 'multiply';
  const ramps: [number, number, number, number][] = [
    [0, 0, 0, edge],                    // top
    [0, size, 0, size - edge],          // bottom
    [0, 0, edge, 0],                    // left
    [size, 0, size - edge, 0],          // right
  ];
  for (const [x0, y0, x1, y1] of ramps) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(0.45, '#595959');
    gradient.addColorStop(1, '#fff');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }

  ctx.globalCompositeOperation = 'source-over';

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createDesktop(scene: THREE.Scene): Desktop {
  const group = new THREE.Group();
  group.name = 'desktop';

  // Matte slate, not a glossy dark plastic: the shadow can only remove the
  // light the surface actually receives, so a surface whose brightness comes
  // from clearcoat/env specular shows almost no shadow (measured: 10/255
  // drop). A diffuse mid-tone with clearcoat off makes the same shadow a
  // 40/255 drop, which is the point of putting a desk under the cube.
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x525c70,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.14,
    transparent: true,
    alphaMap: createFadeTexture(),
    // Front faces only: from below the desk simply is not there, so the bottom
    // face of the cube stays visible instead of being hidden by a plane.
    side: THREE.FrontSide,
  });

  // Screen-space AO (indirect light only) and the optional planar reflection.
  // Both uniforms stay at zero unless postfx.ts is drawing the main scene, so
  // direct renders and pixel checks see the plain material.
  material.onBeforeCompile = (shader) => {
    injectScreenAo(shader);
    injectPlanarReflection(shader);
  };
  material.customProgramCacheKey = () => 'desktop-ao-reflection';

  // 20 units wide: big enough that the shadow (offset up to ~4 units) lands on
  // solid surface, small enough that the slab's edge stays inside the frame and
  // therefore still reads as a table rather than an infinite floor.
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), material);
  surface.name = 'desktop:surface';
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = DESKTOP_Y;
  surface.receiveShadow = true;
  surface.userData.hideInRenderCheck = true;
  group.add(surface);

  scene.add(group);
  return { group, surface, material };
}
