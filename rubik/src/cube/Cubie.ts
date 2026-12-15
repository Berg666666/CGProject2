import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACES, FACE_NORMAL, type CubieState, type Face } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';
import { HIGHLIGHT_COLOR, withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import { withBakedAo } from '../scene/bakeAo.ts';
import {
  baseStickerMaterial,
  createBodyMaterial,
  setBakedAoAmount,
  stickerFaceQuaternion,
} from '../scene/materials.ts';

const CUBIE_SIZE = 0.96;
const STICKER_SIZE = 0.8;
const STICKER_DEPTH = 0.06;
const BODY_SURFACE = CUBIE_SIZE / 2;
const STICKER_OFFSET = BODY_SURFACE + STICKER_DEPTH / 2 - 0.02;

const bodyGeometry = new RoundedBoxGeometry(CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE, 4, 0.1);
const stickerGeometry = new RoundedBoxGeometry(STICKER_SIZE, STICKER_SIZE, STICKER_DEPTH, 3, 0.02);

const bodyMaterial = createBodyMaterial('cubie-body-ao');

/** Scales the baked seam occlusion as the cube explodes (1 = assembled). */
export function setBodyAoAmount(amount: number): void {
  setBakedAoAmount(bodyMaterial, amount);
}

/**
 * One material per sticker, so each can carry its own highlight amount.
 *
 * The clone is cheap (the geometry and the six base materials stay shared) and
 * all 54 clones compile into a single program; see `withHighlight`.
 */
function createStickerMaterial(face: Face): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, STICKER_SIZE / 2, HIGHLIGHT_COLOR);
  return { material, highlight };
}

/** Builds the visual object for one cubie, positioned at its current state. */
export function createCubie(cubie: CubieState): THREE.Group {
  const group = new THREE.Group();
  group.name = `cubie:${cubie.home.join(',')}`;

  // The body geometry is cloned per cubie to carry that piece's baked AO.
  const body = new THREE.Mesh(withBakedAo(bodyGeometry, cubie.home), bodyMaterial);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const face of FACES) {
    const normal = FACE_NORMAL[face];
    // A sticker only exists if the piece touches that face in its home slot.
    if (normal[0] * cubie.home[0] + normal[1] * cubie.home[1] + normal[2] * cubie.home[2] !== 1) continue;

    const { material, highlight } = createStickerMaterial(face);
    const sticker = new THREE.Mesh(stickerGeometry, material);
    sticker.position.set(normal[0] * STICKER_OFFSET, normal[1] * STICKER_OFFSET, normal[2] * STICKER_OFFSET);
    sticker.quaternion.copy(stickerFaceQuaternion(face));
    sticker.receiveShadow = true;
    // Picking needs the sticker's outward direction in the piece's own frame.
    sticker.userData.localNormal = normal;
    // The view eases this per sticker; see `CubeView.update`.
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.set(cubie.pos[0], cubie.pos[1], cubie.pos[2]);
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
