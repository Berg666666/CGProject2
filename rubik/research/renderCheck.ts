/**
 * Render-versus-state consistency check.
 *
 * Development only: it renders each face into an offscreen target, reads the
 * pixels back, and classifies the nine stickers by hue. If the picture a user
 * sees disagrees with `CubeState`, the solver and the screen would diverge —
 * which is the costliest class of bug in a cube project, so it is tested.
 *
 * It also asserts that the cube's shadow actually lands on the virtual desktop.
 * That sounds trivial, but the shadow silently disappears if the key light is
 * moved onto the camera's side (the shadow hides behind the cube) or if the
 * desk material becomes specular-dominated (the shadow has almost no diffuse
 * term to remove), and neither failure is obvious in code review.
 */
import * as THREE from 'three';
import { FACES, FACE_LAYOUT, FACE_NORMAL, type CubeState, type Face } from '../src/cube/CubeState.ts';

const SIZE = 192;
const DISTANCE = 9;
const FOV = 40;

/** Largest per-channel difference between two RGB triples, in 0..255. */
function difference(a: Uint8Array, b: Uint8Array, i: number): number {
  return Math.max(
    Math.abs(a[i] - b[i]),
    Math.abs(a[i + 1] - b[i + 1]),
    Math.abs(a[i + 2] - b[i + 2]),
  );
}

/** Rec. 709 luminance of the pixel whose first channel is at `i`. */
function luminance(data: Uint8Array, i: number): number {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
}

export interface FaceCheck {
  face: Face;
  expected: string;
  seen: string;
  mismatches: number;
  /** Sampled colours, in reading order; kept for diagnosing mismatches. */
  rgb: [number, number, number][];
}

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

/** Face letters ordered by hue, used to read a lit sticker back as a colour. */
export function classify(r: number, g: number, b: number): Face | '.' {
  const { h, s, v } = rgbToHsv(r / 255, g / 255, b / 255);
  if (v < 0.22) return '.';
  // White stickers pick up a tint from the cool ambient; 20% saturation at a
  // high value still reads as white to the eye.
  if (s < 0.2) return 'U';
  if (h < 15 || h >= 340) return 'R';
  if (h < 40) return 'L';
  if (h < 70) return 'D';
  if (h < 175) return 'F';
  if (h < 265) return 'B';
  return 'R';
}

export function checkRenderedFaces(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: CubeState,
): FaceCheck[] {
  const facelets = state.toFacelets();
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
  // Render targets default to a linear buffer; ask for sRGB so the read-back
  // bytes match what the canvas actually shows.
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);

  const previousBackground = scene.background;
  const previousFog = scene.fog;
  const hidden: THREE.Object3D[] = [];

  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const material = mesh.material as (THREE.Material & { isShadowMaterial?: boolean }) | undefined;
    const hideable = material?.isShadowMaterial === true || object.userData.hideInRenderCheck === true;
    if (mesh.isMesh && hideable && object.visible) {
      object.visible = false;
      hidden.push(object);
    }
  });

  // A flat magenta background makes stray pixels obvious during read-back.
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

  /**
   * Neutral lighting for the colour check.
   *
   * This check answers "which colour is where", not "is the shading pretty", so
   * it must not depend on where the key light happens to point. With the real
   * rig, stickers that fall under a specular highlight or into the key light's
   * shadow occasionally read as a different hue (one sticker in ~54, at random
   * — which is exactly the flaky failure this replaces). Hiding the directional
   * lights and adding a plain white ambient makes the render colour-driven.
   */
  const fill = new THREE.AmbientLight(0xffffff, 2.2);
  const directional: { light: THREE.DirectionalLight; visible: boolean }[] = [];
  scene.traverse((object) => {
    const light = object as THREE.DirectionalLight;
    if (light.isDirectionalLight) {
      directional.push({ light, visible: light.visible });
      light.visible = false;
    }
  });
  scene.add(fill);

  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const project = new THREE.Vector3();
  const results: FaceCheck[] = [];

  try {
    for (const face of FACES) {
      const normal = FACE_NORMAL[face];
      const layout = FACE_LAYOUT[face];
      const n = new THREE.Vector3(...normal);
      const u = new THREE.Vector3(...layout.u);
      const v = new THREE.Vector3(...layout.v);

      camera.up.copy(v).negate();
      camera.position.copy(n).multiplyScalar(DISTANCE);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();

      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);

      let expected = '';
      let seen = '';
      let mismatches = 0;
      const rgb: [number, number, number][] = [];

      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          project
            .copy(n)
            .multiplyScalar(1.5)
            .addScaledVector(u, col - 1)
            .addScaledVector(v, row - 1)
            .project(camera);

          const px = Math.round((project.x * 0.5 + 0.5) * SIZE);
          const py = Math.round((project.y * 0.5 + 0.5) * SIZE);
          const i = (py * SIZE + px) * 4;

          const want = facelets[FACES.indexOf(face) * 9 + row * 3 + col];
          const sample: [number, number, number] = [pixels[i], pixels[i + 1], pixels[i + 2]];
          const got = classify(...sample);

          rgb.push(sample);
          expected += want;
          seen += got;
          if (got !== want) mismatches++;
        }
      }

      results.push({ face, expected, seen, mismatches, rgb });
    }
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    scene.background = previousBackground;
    scene.fog = previousFog;
    scene.remove(fill);
    for (const entry of directional) entry.light.visible = entry.visible;
    for (const object of hidden) object.visible = true;
  }

  return results;
}

export interface ShadowCheck {
  /** True when the shadow covers a believable share of the visible desk. */
  ok: boolean;
  /** Desk pixels darkened by the cube, and the share of the visible desk. */
  shadowPixels: number;
  deskPixels: number;
  /** Strongest darkening in 0..255; a hidden or washed-out shadow stays low. */
  maxDrop: number;
  /** Desk pixels in the soft edge of the shadow (20%..70% of maxDrop). */
  penumbraPixels: number;
  /** Penumbra pixels as a share of all shadow-affected pixels (edge + core). */
  penumbraShare: number;
}

/**
 * Asserts that the cube casts a readable, contact-hardened shadow onto the
 * desktop.
 *
 * Renders four frames at a fixed camera (so the result does not depend on
 * wherever the user orbited to): cube + desk, desk only, cube only, and
 * neither. Comparing them separates desk pixels from the backdrop *and* from
 * the cube's own pixels — without the cube-only frame the cube's dark body
 * counts as "deeply shadowed desk", which used to inflate both the pixel count
 * and the maximum drop.
 *
 * The penumbra share is what distinguishes the PCSS shadow from a fixed-radius
 * PCF kernel: a hard edge has almost no intermediate drops, while a penumbra
 * that scales with blocker distance leaves a measurable band of them.
 */
export function checkDesktopShadow(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  cubeName = 'cube',
): ShadowCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const cube = scene.getObjectByName(cubeName);
  const desk = scene.getObjectByName('desktop:surface');
  const previousBackground = scene.background;
  const previousFog = scene.fog;

  // A magenta backdrop makes "no desk here" unambiguous.
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    // The app now refreshes the shadow map only when geometry changes; this
    // check toggles cube visibility between grabs, so force a refresh each
    // time (the desk-only pass must not reuse the cube's shadow).
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  const cubeVisible = cube?.visible ?? false;
  const deskVisible = desk?.visible ?? false;

  try {
    if (desk) desk.visible = true;
    if (cube) cube.visible = true;
    const withCube = grab();

    if (cube) cube.visible = false;
    const deskOnly = grab();

    if (desk) desk.visible = false;
    if (cube) cube.visible = true;
    const cubeOnly = grab();

    if (cube) cube.visible = false;
    const neither = grab();

    // First pass: real desk pixels only, with the darkening each received.
    const drops: number[] = [];
    let maxDrop = 0;

    for (let i = 0; i < withCube.length; i += 4) {
      // Desk pixels are the ones the desk actually draws, not the backdrop...
      if (difference(deskOnly, neither, i) < 4) continue;
      // ...and not the ones the cube covers in the combined frame.
      if (difference(cubeOnly, neither, i) >= 4) continue;

      const drop = luminance(deskOnly, i) - luminance(withCube, i);
      drops.push(drop);
      if (drop > maxDrop) maxDrop = drop;
    }

    const deskPixels = drops.length;
    let shadowPixels = 0;
    let penumbraPixels = 0;

    for (const drop of drops) {
      if (drop > 8) shadowPixels++;
      if (drop > maxDrop * 0.2 && drop <= maxDrop * 0.7) penumbraPixels++;
    }

    const share = shadowPixels / Math.max(1, deskPixels);
    const penumbraShare = penumbraPixels / Math.max(1, shadowPixels + penumbraPixels);

    return {
      ok: deskPixels > 1000 && share > 0.05 && maxDrop > 8 && penumbraShare > 0.08,
      shadowPixels,
      deskPixels,
      maxDrop,
      penumbraPixels,
      penumbraShare,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    scene.background = previousBackground;
    scene.fog = previousFog;
    if (cube) cube.visible = cubeVisible;
    if (desk) desk.visible = deskVisible;
  }
}

export interface HighlightCheck {
  ok: boolean;
  /** Pixels the rim changed, so a silently failed shader compile is visible. */
  changedPixels: number;
  /** Distinct pieces whose stickers glowed; a layer has exactly nine. */
  litPieces: number;
}

/**
 * Asserts that the hover rim reaches the framebuffer and covers one layer.
 *
 * A custom shader has two failure modes that no type checker catches: the
 * injected GLSL does not compile (three logs to the console and the material
 * silently renders without it), or it compiles but the uniform never leaves
 * zero. Comparing the same camera with the cue off and on catches both, and the
 * per-piece bookkeeping catches a mask that lights the wrong pieces.
 */
export interface HighlightView {
  clearHighlight(): void;
  update(deltaSeconds: number): void;
  highlightAmounts(): { cubieIndex: number; amount: number }[];
}

export function checkHighlightVisible(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  view: HighlightView,
  applyHighlight: () => void,
  expectedPieces = 9,
): HighlightCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  // The fade is driven by the render loop, which is not running while a check
  // holds the frame; step it directly so the result cannot depend on timing.
  const settle = () => {
    for (let i = 0; i < 60; i++) view.update(0.05);
  };

  try {
    view.clearHighlight();
    settle();
    const before = grab();

    applyHighlight();
    settle();
    const after = grab();

    let changedPixels = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (difference(before, after, i) > 6) changedPixels++;
    }

    const lit = new Set<number>();
    for (const entry of view.highlightAmounts()) {
      if (entry.amount > 0.5) lit.add(entry.cubieIndex);
    }

    return {
      ok: changedPixels > 300 && lit.size === expectedPieces,
      changedPixels,
      litPieces: lit.size,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    view.clearHighlight();
    settle();
  }
}

export interface BakedAoCheck {
  ok: boolean;
  /** Pixel count rendered with the baked field flattened to 1 (no occlusion). */
  darkenedPixels: number;
  /** Pixels that got lighter instead; an occlusion field can only darken. */
  brightenedPixels: number;
  /** Largest darkening in 0..255. */
  maxDarkening: number;
  /** Body meshes in the scene that carry the `aBakeAo` attribute. */
  bodies: number;
}

/**
 * Asserts that the baked ambient occlusion reaches the framebuffer and only
 * darkens.
 *
 * The field is read in injected GLSL (`scene/bakeAo.ts`), so a typo in the
 * attribute name or an injection that silently fails to compile would leave
 * the picture identical — invisible to the type checker and to code review.
 * Rendering the same frame with every `aBakeAo` vertex flattened to 1 (no
 * occlusion) and diffing catches both, and the sign of the difference catches
 * an attribute that was written into the wrong channel of the lighting model.
 */
export function checkBakedAo(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  minBodies = 26,
): BakedAoCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  const baked: { attribute: THREE.BufferAttribute; values: Float32Array }[] = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const attribute = mesh.geometry.getAttribute('aBakeAo') as THREE.BufferAttribute | undefined;
    if (!attribute) return;
    baked.push({ attribute, values: Float32Array.from(attribute.array as Float32Array) });
  });

  try {
    const withAo = grab();
    for (const { attribute } of baked) {
      (attribute.array as Float32Array).fill(1);
      attribute.needsUpdate = true;
    }
    const withoutAo = grab();

    let darkenedPixels = 0;
    let brightenedPixels = 0;
    let maxDarkening = 0;
    for (let i = 0; i < withAo.length; i += 4) {
      const drop = luminance(withoutAo, i) - luminance(withAo, i);
      if (drop > 2) darkenedPixels++;
      else if (drop < -2) brightenedPixels++;
      if (drop > maxDarkening) maxDarkening = drop;
    }

    return {
      // One 3x3 CubeView has 26 cubie bodies; a 4x4 has 56.
      ok: baked.length >= minBodies && darkenedPixels > 500 && brightenedPixels === 0,
      darkenedPixels,
      brightenedPixels,
      maxDarkening,
      bodies: baked.length,
    };
  } finally {
    for (const { attribute, values } of baked) {
      (attribute.array as Float32Array).set(values);
      attribute.needsUpdate = true;
    }
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

export interface CompareSplitCheck {
  ok: boolean;
  leftStickerPixels: number;
  rightStickerPixels: number;
}

/**
 * Renders the comparison split through the real post-processing pipeline and
 * asserts that both halves still show sticker-coloured pixels.
 *
 * The regression this guards against: three's shadow-map pass clears the GL
 * scissor test and restores the bound render target's own viewport when it
 * finishes. Drawing the two halves into the HDR target with renderer-level
 * viewport state alone therefore loses the first half whenever shadows are
 * refreshed, while the compare logic itself still reports both sides solved.
 */
export function checkCompareSplit(
  renderer: THREE.WebGLRenderer,
  postfx: import('../src/scene/postfx.ts').PostFx,
  renderComparison: (
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ) => void,
): CompareSplitCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  try {
    postfx.setForcedSize(width, height);
    renderer.shadowMap.needsUpdate = true;
    postfx.render(
      camera,
      (r, cam, w, h) => renderComparison(r, cam, w, h),
      { outputTarget: target, overrides: { ao: false, reflection: false } },
    );
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);

    let left = 0;
    let right = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r = pixels[i] / 255;
        const g = pixels[i + 1] / 255;
        const b = pixels[i + 2] / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max < 0.42 || max - min < 0.34) continue;
        if (x < width / 2) left++;
        else right++;
      }
    }
    return {
      ok: left > 200 && right > 200 && Math.abs(left - right) <= Math.max(left, right) * 0.25,
      leftStickerPixels: left,
      rightStickerPixels: right,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    postfx.setForcedSize(null, null);
  }
}

export interface PostFxCheck {
  ok: boolean;
  /** Pixels bloom brightened and changed at all (vs bloom switched off). */
  bloomBrightened: number;
  bloomChanged: number;
  /** Pixels AO darkened; an occlusion factor must never brighten. */
  aoDarkened: number;
  aoBrightened: number;
  aoMaxDarkening: number;
  /** Pixels FXAA changed along edges (vs FXAA switched off). */
  fxaaChanged: number;
  /** Pixels the planar reflection changed / brightened on the desk. */
  reflectionChanged: number;
  reflectionBrightened: number;
  /** Pixels with no opaque/translucent surface where the backdrop still differed when the desk was toggled. */
  backdropSeamPixels: number;
  /** Pixels with no surface contribution that were checked for the backdrop seam. */
  backdropCleanPixels: number;
}

/**
 * Asserts that every post-processing pass reaches the framebuffer and has the
 * right sign.
 *
 * The post chain is injected GLSL and multi-pass plumbing: a silently failed
 * shader compile, a wrong texture binding, a missed render-target switch or an
 * AO texture that never gets uploaded all produce a valid-looking frame with
 * the effect missing. Rendering the same fixed camera through the real
 * `PostFx` pipeline with one toggle at a time and diffing the pixels catches
 * each of those. The fixed camera shows the cube over the desk, so bloom,
 * seam AO and the desk reflection all have something to act on.
 */
export function checkPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  postfx: import('../src/scene/postfx.ts').PostFx,
): PostFxCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const drawScene = (r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera): void => {
    r.render(scene, cam);
  };
  const grab = (overrides: import('../src/scene/postfx.ts').PostRenderOverrides): Uint8Array => {
    postfx.setForcedSize(width, height);
    postfx.render(camera, drawScene, { outputTarget: target, overrides });
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };
  const desktop = scene.getObjectByName('desktop');
  const desktopWasVisible = desktop?.visible ?? true;
  const grabDirect = (): Uint8Array => {
    postfx.setBypass(true);
    postfx.setForcedSize(width, height);
    postfx.render(camera, drawScene, { outputTarget: target });
    postfx.setBypass(false);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  try {
    renderer.shadowMap.needsUpdate = true;
    const plain = grab({ ao: false, bloom: false, fxaa: false, reflection: false });

    const bloomOn = grab({ ao: false, bloom: true, fxaa: false, reflection: false });
    let bloomBrightened = 0;
    let bloomChanged = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const diff = luminance(bloomOn, i) - luminance(plain, i);
      if (diff > 1.5) bloomBrightened++;
      if (Math.abs(diff) > 1.5) bloomChanged++;
    }

    const aoOn = grab({ ao: true, bloom: false, fxaa: false, reflection: false });
    let aoDarkened = 0;
    let aoBrightened = 0;
    let aoMaxDarkening = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const drop = luminance(plain, i) - luminance(aoOn, i);
      if (drop > 2) aoDarkened++;
      else if (drop < -2) aoBrightened++;
      if (drop > aoMaxDarkening) aoMaxDarkening = drop;
    }

    const fxaaOn = grab({ ao: false, bloom: false, fxaa: true, reflection: false });
    let fxaaChanged = 0;
    for (let i = 0; i < plain.length; i += 4) {
      if (difference(fxaaOn, plain, i) > 6) fxaaChanged++;
    }

    const reflectionOn = grab({ ao: false, bloom: false, fxaa: false, reflection: true });
    let reflectionChanged = 0;
    let reflectionBrightened = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const diff = luminance(reflectionOn, i) - luminance(plain, i);
      if (Math.abs(diff) > 1.5) reflectionChanged++;
      if (diff > 1.5) reflectionBrightened++;
    }

    // Backdrop must stay byte-identical whether or not a fully faded part of
    // the desk is drawn: the composite samples the backdrop itself instead of
    // letting the desk's alpha = 0 depth write push those pixels through ACES.
    let backdropCleanPixels = 0;
    let backdropSeamPixels = 0;
    if (desktop) {
      desktop.visible = false;
      const deskOffDirect = grabDirect();
      desktop.visible = true;
      const deskOnDirect = grabDirect();
      const deskPixels = new Uint8Array(width * height);
      for (let i = 0; i < plain.length; i += 4) {
        if (difference(deskOnDirect, deskOffDirect, i) > 0) deskPixels[i >> 2] = 1;
      }

      desktop.visible = false;
      const deskOffPost = grab({ ao: false, bloom: false, fxaa: false, reflection: false });
      desktop.visible = true;
      const deskOnPost = grab({ ao: false, bloom: false, fxaa: false, reflection: false });
      for (let i = 0; i < plain.length; i += 4) {
        if (deskPixels[i >> 2]) continue;
        backdropCleanPixels++;
        if (difference(deskOnPost, deskOffPost, i) > 1) backdropSeamPixels++;
      }
    }

    return {
      ok:
        bloomBrightened > 50 &&
        bloomChanged > 100 &&
        aoDarkened > 50 &&
        aoBrightened === 0 &&
        aoMaxDarkening > 3 &&
        fxaaChanged > 20 &&
        reflectionChanged > 50 &&
        reflectionBrightened > 20 &&
        backdropCleanPixels > 1000 &&
        backdropSeamPixels === 0,
      bloomBrightened,
      bloomChanged,
      aoDarkened,
      aoBrightened,
      aoMaxDarkening,
      fxaaChanged,
      reflectionChanged,
      reflectionBrightened,
      backdropSeamPixels,
      backdropCleanPixels,
    };
  } finally {
    if (desktop) desktop.visible = desktopWasVisible;
    renderer.setRenderTarget(null);
    target.dispose();
    postfx.setForcedSize(null, null);
  }
}
