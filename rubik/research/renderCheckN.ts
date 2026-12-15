/**
 * Render-versus-state consistency check for an N x N cube.
 *
 * Mirrors `checkRenderedFaces4`: each face is rendered offscreen with neutral
 * lighting and every sticker sampled by projecting its logical grid point into
 * the face camera, then classified by hue and compared with `toFacelets()`.
 */
import * as THREE from 'three';
import { faceLayoutN, type CubeNState } from '../src/cubeN/CubeNState.ts';
import { FACE_NORMAL, FACES, type Face } from '../src/cube/CubeState.ts';
import { pitchForN, stickerSurfaceForN } from '../src/cubeN/CubieN.ts';
import { classify } from './renderCheck.ts';

const SIZE = 256;
const DISTANCE = 9;
const FOV = 40;
const STEP = 2;

export interface FaceCheckN {
  face: Face;
  expected: string;
  seen: string;
  mismatches: number;
  rgb: [number, number, number][];
}

export function checkRenderedFacesN(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: CubeNState,
): FaceCheckN[] {
  const n = state.n;
  const grid = n;
  const facelets = state.toFacelets();
  const layoutMap = faceLayoutN(n);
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
  const results: FaceCheckN[] = [];
  const pitch = pitchForN(n);
  const surface = stickerSurfaceForN(n);

  try {
    for (const face of FACES) {
      const normal = FACE_NORMAL[face];
      const layout = layoutMap[face];
      const nVec = new THREE.Vector3(...normal);
      const v = new THREE.Vector3(...layout.v);

      camera.up.copy(v).negate();
      camera.position.copy(nVec).multiplyScalar(DISTANCE);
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

      for (let row = 0; row < grid; row++) {
        for (let col = 0; col < grid; col++) {
          project.set(
            layout.origin[0] + layout.u[0] * col * STEP + layout.v[0] * row * STEP,
            layout.origin[1] + layout.u[1] * col * STEP + layout.v[1] * row * STEP,
            layout.origin[2] + layout.u[2] * col * STEP + layout.v[2] * row * STEP,
          );
          project.multiplyScalar(pitch / 2).addScaledVector(nVec, surface);
          project.project(camera);

          const px = Math.round((project.x * 0.5 + 0.5) * SIZE);
          const py = Math.round((project.y * 0.5 + 0.5) * SIZE);
          const i = (py * SIZE + px) * 4;

          const want = facelets[FACES.indexOf(face) * grid * grid + row * grid + col];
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
