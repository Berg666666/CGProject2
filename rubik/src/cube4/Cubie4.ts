/**
 * Visual pieces of the 4x4 cube: rounded plastic body plus one rounded sticker
 * per exposed face. Sticker materials use the same PBR parameters, clearcoat,
 * anisotropy and hover highlight injection as the 3x3 cube so both modes look
 * like one product.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';
import { STICKER_COLORS } from '../cube/Cubie.ts';
import { withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import { homeNormals4, type CubieState4 } from './Cube4State.ts';

/** Scales the 4x4 into the same bounding box the 3x3 cube occupies. */
export const PITCH_4 = 1.48 / 1.98;
const SCALE_TO_VIEW = PITCH_4 / 2;
const CUBIE_SIZE = 0.96 * PITCH_4;
const STICKER_SIZE = 0.8 * PITCH_4;
const STICKER_DEPTH = 0.06 * PITCH_4;
const STICKER_OFFSET = 0.49 * PITCH_4;
const HIGHLIGHT_COLOR = 0x6f9bff;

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

const bodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0x0d0f14,
  roughness: 0.42,
  metalness: 0.0,
  clearcoat: 0.6,
  clearcoatRoughness: 0.35,
});

const baseStickerMaterials = new Map<Face, THREE.MeshPhysicalMaterial>();

function baseStickerMaterial(face: Face): THREE.MeshPhysicalMaterial {
  let material = baseStickerMaterials.get(face);
  if (!material) {
    material = new THREE.MeshPhysicalMaterial({
      color: STICKER_COLORS[face],
      roughness: 0.26,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.5,
      anisotropy: 0.6,
      anisotropyRotation: Math.PI / 4,
    });
    baseStickerMaterials.set(face, material);
  }
  return material;
}

function createStickerMaterial(face: Face): {
  material: THREE.MeshPhysicalMaterial;
  highlight: StickerHighlight;
} {
  const material = baseStickerMaterial(face).clone();
  const highlight = withHighlight(material, STICKER_SIZE / 2, HIGHLIGHT_COLOR);
  return { material, highlight };
}

const FACE_QUATERNION = new Map<Face, THREE.Quaternion>();

function faceQuaternion(face: Face): THREE.Quaternion {
  let quaternion = FACE_QUATERNION.get(face);
  if (!quaternion) {
    const n = FACE_NORMAL[face];
    quaternion = new THREE.Quaternion();
    if (n[2] !== 0) quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), n[2] > 0 ? 0 : Math.PI);
    else if (n[0] !== 0) {
      quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (n[0] > 0 ? 1 : -1) * (Math.PI / 2));
    } else {
      quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (n[1] > 0 ? -1 : 1) * (Math.PI / 2));
    }
    FACE_QUATERNION.set(face, quaternion);
  }
  return quaternion;
}

/** Converts a logical cubie coordinate (odd integer) to view space. */
export function viewPosition4(pos: readonly [number, number, number], explode = 0): THREE.Vector3 {
  const scale = SCALE_TO_VIEW * (1 + explode * 0.55);
  return new THREE.Vector3(pos[0] * scale, pos[1] * scale, pos[2] * scale);
}

export function createCubie4(cubie: CubieState4): THREE.Group {
  const group = new THREE.Group();
  group.name = `cubie4:${cubie.home.join(',')}`;

  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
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
    sticker.quaternion.copy(faceQuaternion(face));
    sticker.receiveShadow = true;
    sticker.userData.localNormal = normal;
    sticker.userData.highlight = highlight;
    group.add(sticker);
  }

  group.position.copy(viewPosition4(cubie.pos));
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
