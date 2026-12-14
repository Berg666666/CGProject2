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
import type { CubeView } from '../src/cube/CubeView.ts';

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
function classify(r: number, g: number, b: number): Face | '.' {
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
}

/**
 * Asserts that the cube casts a readable shadow onto the desktop.
 *
 * Renders three frames at a fixed camera (so the result does not depend on
 * wherever the user orbited to): cube + desk, desk only, and neither. Comparing
 * them separates "desk pixel" from "background" and "shadow" from "lit", which
 * is what makes the numbers meaningful instead of counting the cube itself.
 */
export function checkDesktopShadow(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): ShadowCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const cube = scene.getObjectByName('cube');
  const desk = scene.getObjectByName('desktop:surface');
  const previousBackground = scene.background;
  const previousFog = scene.fog;

  // A magenta backdrop makes "no desk here" unambiguous.
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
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
    const neither = grab();

    const luminance = (data: Uint8Array, i: number) =>
      0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];

    let deskPixels = 0;
    let shadowPixels = 0;
    let maxDrop = 0;

    for (let i = 0; i < withCube.length; i += 4) {
      // Desk pixels are the ones the desk actually draws, not the backdrop.
      if (difference(deskOnly, neither, i) < 4) continue;
      deskPixels++;

      const drop = luminance(deskOnly, i) - luminance(withCube, i);
      if (drop > 8) shadowPixels++;
      if (drop > maxDrop) maxDrop = drop;
    }

    const share = shadowPixels / Math.max(1, deskPixels);
    return {
      ok: deskPixels > 1000 && share > 0.05 && maxDrop > 15,
      shadowPixels,
      deskPixels,
      maxDrop,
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
export function checkHighlightVisible(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  view: CubeView,
  layer: { axis: 0 | 1 | 2; layer: 1 | -1 },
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

    view.highlightLayer(layer);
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

    return { ok: changedPixels > 300 && lit.size === 9, changedPixels, litPieces: lit.size };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    view.clearHighlight();
    settle();
  }
}
