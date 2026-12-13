/**
 * Render-versus-state consistency check.
 *
 * Development only: it renders each face into an offscreen target, reads the
 * pixels back, and classifies the nine stickers by hue. If the picture a user
 * sees disagrees with `CubeState`, the solver and the screen would diverge —
 * which is the costliest class of bug in a cube project, so it is tested.
 */
import * as THREE from 'three';
import { FACES, FACE_LAYOUT, FACE_NORMAL, type CubeState, type Face } from '../src/cube/CubeState.ts';
import { STICKER_COLORS } from '../src/cube/Cubie.ts';

const SIZE = 192;
const DISTANCE = 9;
const FOV = 40;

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
    if (
      mesh.isMesh &&
      (mesh.material as THREE.Material & { isShadowMaterial?: boolean })?.isShadowMaterial &&
      object.visible
    ) {
      object.visible = false;
      hidden.push(object);
    }
  });

  // A flat magenta background makes stray pixels obvious during read-back.
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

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
    for (const object of hidden) object.visible = true;
  }

  return results;
}

/** Allowed sticker colours, handy for asserting the palette stays in gamut. */
export function stickerPalette(): Record<Face, number> {
  return STICKER_COLORS;
}
