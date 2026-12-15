/**
 * Visual pieces of the 4x4 cube: rounded plastic body plus one rounded sticker
 * per exposed face. Sticker materials use the same PBR parameters, clearcoat
 * and anisotropy as the 3x3 cube so both modes look like one product.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import { withBakedAo } from '../scene/bakeAo.ts';
import { HIGHLIGHT_COLOR, withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import {
  baseStickerMaterial,
  createBodyMaterial,
  setBakedAoAmount,
  stickerFaceQuaternion,
} from '../scene/materials.ts';
import { homeNormals4, PITCH_4, type CubieState4 } from './Cube4State.ts';
import { aoAt4 } from './aoField4.ts';

export { PITCH_4 };

/** World units per logical grid step. */
export const SCALE_TO_VIEW_4 = PITCH_4 / 2;

const CUBIE_SIZE = 0.96 * PITCH_4;
/** Half extent of the plastic body in view units. */
export const CUBIE_HALF_4 = CUBIE_SIZE / 2;
const STICKER_SIZE = 0.8 * PITCH_4;
const STICKER_DEPTH = 0.06 * PITCH_4;
const STICKER_OFFSET = 0.49 * PITCH_4;

/** Distance from a cubie centre to the outer face of its sticker. */
export const STICKER_SURFACE_4 = STICKER_OFFSET + STICKER_DEPTH / 2;

const bodyGeometry = new RoundedBoxGeometry(
  CUBIE_SIZE,
  CUBIE_SIZE,
  CUBIE_SIZE,
  4,
  0.1 * PITCH_4,
);
const stickerGeometry = new RoundedBoxGeometry(
  STICKER_SIZE,
  STICKER_SIZE,
  STICKER_DEPTH,
  3,
  0.02 * PITCH_4,
);

const bodyMaterial = createBodyMaterial('cubie4-body-ao');

/** Scales the baked seam occlusion as the cube explodes (1 = assembled). */
export function setBodyAoAmount4(amount: number): void {
  setBakedAoAmount(bodyMaterial, amount);
}

/**
 * One material per sticker, so each can carry its own hover-highlight amount.
 * The clones are cheap and share one compiled program; see `withHighlight`.
 */
function createStickerMaterial(face: Face): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, STICKER_SIZE / 2, HIGHLIGHT_COLOR);
  return { material, highlight };
}

/** Converts a logical cubie coordinate (odd integer) to view space. */
export function viewPosition4(pos: readonly [number, number, number], explode = 0): THREE.Vector3 {
  const scale = SCALE_TO_VIEW_4 * (1 + explode * 0.55);
  return new THREE.Vector3(pos[0] * scale, pos[1] * scale, pos[2] * scale);
}

export function createCubie4(cubie: CubieState4): THREE.Group {
  const group = new THREE.Group();
  group.name = `cubie4:${cubie.home.join(',')}`;

  // The body geometry is cloned per cubie to carry that piece's baked AO.
  const body = new THREE.Mesh(withBakedAo(bodyGeometry, cubie.home, aoAt4), bodyMaterial);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const normal of homeNormals4(cubie.home)) {
    let face: Face | null = null;
    for (const candidate of Object.keys(FACE_NORMAL) as Face[]) {
      const n = FACE_NORMAL[candidate];
      if (n[0] === normal[0] && n[1] === normal[1] && n[2] === normal[2]) face = candidate;
    }
    if (!face) continue;

    const { material, highlight } = createStickerMaterial(face);
    const sticker = new THREE.Mesh(stickerGeometry, material);
    sticker.position.set(
      normal[0] * STICKER_OFFSET,
      normal[1] * STICKER_OFFSET,
      normal[2] * STICKER_OFFSET,
    );
    sticker.quaternion.copy(stickerFaceQuaternion(face));
    sticker.receiveShadow = true;
    sticker.userData.localNormal = normal;
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.copy(viewPosition4(cubie.pos));
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
