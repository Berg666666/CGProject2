/**
 * Visual pieces of an N x N cube: rounded plastic body plus one rounded sticker
 * per exposed face. Reuses the shared PBR materials and hover-highlight shader.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACE_NORMAL, faceOfNormal, type Face } from '../cube/CubeState.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import { withBakedAo } from '../scene/bakeAo.ts';
import { HIGHLIGHT_COLOR, withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import {
  baseStickerMaterial,
  createBodyMaterial,
  setBakedAoAmount,
  stickerFaceQuaternion,
} from '../scene/materials.ts';
import { homeNormalsN, type CubieStateN } from './CubeNState.ts';
import { createAoFieldN, type AoFieldN } from './aoFieldN.ts';

/** Half extent of the whole cube in view units, matching the 3x3 model. */
const VIEW_HALF = 1.48;
/** Spacing between neighbouring cubie centres in view units. */
export function pitchForN(n: number): number {
  return (2 * VIEW_HALF) / (n - 1 + 0.96);
}

export const PITCH_4_ALIAS = pitchForN(4);

interface GeometryCache {
  pitch: number;
  body: RoundedBoxGeometry;
  sticker: RoundedBoxGeometry;
  cubieHalf: number;
  stickerOffset: number;
  ao: AoFieldN;
  bodyMaterial: THREE.MeshPhysicalMaterial;
}

const caches = new Map<number, GeometryCache>();

function cacheFor(n: number): GeometryCache {
  let cache = caches.get(n);
  if (!cache) {
    const pitch = pitchForN(n);
    const cubieSize = 0.96 * pitch;
    cache = {
      pitch,
      body: new RoundedBoxGeometry(cubieSize, cubieSize, cubieSize, 4, 0.1 * pitch),
      sticker: new RoundedBoxGeometry(0.8 * pitch, 0.8 * pitch, 0.06 * pitch, 3, 0.02 * pitch),
      cubieHalf: cubieSize / 2,
      stickerOffset: 0.49 * pitch,
      ao: createAoFieldN(n),
      bodyMaterial: createBodyMaterial(`cubieN-body-ao-${n}`),
    };
    caches.set(n, cache);
  }
  return cache;
}

/** Scales the baked seam occlusion as the cube explodes (1 = assembled). */
export function setBodyAoAmountN(n: number, amount: number): void {
  setBakedAoAmount(cacheFor(n).bodyMaterial, amount);
}

/** Converts a logical cubie coordinate to view space. */
export function viewPositionN(
  pos: readonly [number, number, number],
  n: number,
  explode = 0,
): THREE.Vector3 {
  const scale = (pitchForN(n) / 2) * (1 + explode * 0.55);
  return new THREE.Vector3(pos[0] * scale, pos[1] * scale, pos[2] * scale);
}

/** Half extent of one cubie body in view units. */
export function cubieHalfForN(n: number): number {
  return cacheFor(n).cubieHalf;
}

/** Outer sticker surface distance from a cubie centre in view units. */
export function stickerSurfaceForN(n: number): number {
  const cache = cacheFor(n);
  return cache.stickerOffset + 0.03 * cache.pitch;
}

function createStickerMaterial(
  n: number,
  face: Face,
): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, 0.4 * pitchForN(n), HIGHLIGHT_COLOR);
  return { material, highlight };
}

export function createCubieN(n: number, cubie: CubieStateN): THREE.Group {
  const cache = cacheFor(n);
  const pitch = cache.pitch;
  const group = new THREE.Group();
  group.name = `cubie${n}:${cubie.home.join(',')}`;

  const body = new THREE.Mesh(
    withBakedAo(cache.body, cubie.home, (home, local, normal) =>
      cache.ao.aoAt(home, local, normal, pitch),
    ),
    cache.bodyMaterial,
  );
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const normal of homeNormalsN(cubie.home, n)) {
    const face = faceOfNormal(normal);
    if (!(face in FACE_NORMAL)) continue;
    const { material, highlight } = createStickerMaterial(n, face);
    const sticker = new THREE.Mesh(cache.sticker, material);
    sticker.position.set(
      normal[0] * cache.stickerOffset,
      normal[1] * cache.stickerOffset,
      normal[2] * cache.stickerOffset,
    );
    sticker.quaternion.copy(stickerFaceQuaternion(face));
    sticker.receiveShadow = true;
    sticker.userData.localNormal = normal;
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.copy(viewPositionN(cubie.pos, n));
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
