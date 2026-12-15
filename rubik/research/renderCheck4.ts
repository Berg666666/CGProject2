/**
 * Render-versus-state consistency check for the 4x4 cube.
 *
 * Mirrors `checkRenderedFaces` for the 3x3: renders each face offscreen with
 * neutral lighting, reads back the 4x4 sticker grid and classifies every cell
 * by hue, so a mismatch between `Cube4State.toFacelets()` and what is drawn is
 * caught without eyeballing the screen.
 */
import * as THREE from 'three';
import { FACE_LAYOUT4, type Cube4State } from '../src/cube4/Cube4State.ts';
import { FACE_NORMAL, FACES, type Face } from '../src/cube/CubeState.ts';
import { SCALE_TO_VIEW_4, STICKER_SURFACE_4 } from '../src/cube4/Cubie4.ts';
import { classify } from './renderCheck.ts';

const SIZE = 256;
const DISTANCE = 9;
const FOV = 40;
const GRID = 4;
const STEP = 2;

export interface FaceCheck4 {
  face: Face;
  expected: string;
  seen: string;
  mismatches: number;
  rgb: [number, number, number][];
}

export function checkRenderedFaces4(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: Cube4State,
): FaceCheck4[] {
  const facelets = state.toFacelets();
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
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

  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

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
  const results: FaceCheck4[] = [];

  try {
    for (const face of FACES) {
      const normal = FACE_NORMAL[face];
      const layout = FACE_LAYOUT4[face];
      const n = new THREE.Vector3(...normal);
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

      for (let row = 0; row < GRID; row++) {
        for (let col = 0; col < GRID; col++) {
          project.set(
            layout.origin[0] + layout.u[0] * col * STEP + layout.v[0] * row * STEP,
            layout.origin[1] + layout.u[1] * col * STEP + layout.v[1] * row * STEP,
            layout.origin[2] + layout.u[2] * col * STEP + layout.v[2] * row * STEP,
          );
          project.multiplyScalar(SCALE_TO_VIEW_4).addScaledVector(n, STICKER_SURFACE_4);
          project.project(camera);

          const px = Math.round((project.x * 0.5 + 0.5) * SIZE);
          const py = Math.round((project.y * 0.5 + 0.5) * SIZE);
          const i = (py * SIZE + px) * 4;

          const want = facelets[FACES.indexOf(face) * GRID * GRID + row * GRID + col];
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
