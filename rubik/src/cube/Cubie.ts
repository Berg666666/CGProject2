import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACES, FACE_NORMAL, type CubieState, type Face } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';

/** Sticker colours, chosen so they survive ACES tone mapping unwashed. */
export const STICKER_COLORS: Record<Face, number> = {
  U: 0xeef1f6,
  D: 0xf2c200,
  R: 0xc4262b,
  L: 0xe8680f,
  F: 0x1a9b47,
  B: 0x1e5fc0,
};

const CUBIE_SIZE = 0.96;
const STICKER_SIZE = 0.8;
const STICKER_DEPTH = 0.06;
const BODY_SURFACE = CUBIE_SIZE / 2;
const STICKER_OFFSET = BODY_SURFACE + STICKER_DEPTH / 2 - 0.02;

const bodyGeometry = new RoundedBoxGeometry(CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE, 4, 0.1);
const stickerGeometry = new RoundedBoxGeometry(STICKER_SIZE, STICKER_SIZE, STICKER_DEPTH, 3, 0.02);

const bodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0x0d0f14,
  roughness: 0.42,
  metalness: 0.0,
  clearcoat: 0.6,
  clearcoatRoughness: 0.35,
});

const stickerMaterials = new Map<Face, THREE.MeshPhysicalMaterial>();

function stickerMaterial(face: Face): THREE.MeshPhysicalMaterial {
  let material = stickerMaterials.get(face);
  if (!material) {
    material = new THREE.MeshPhysicalMaterial({
      color: STICKER_COLORS[face],
      roughness: 0.26,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.5,
    });
    stickerMaterials.set(face, material);
  }
  return material;
}

/** Rotation that maps the sticker's local +Z axis onto the face normal. */
const FACE_QUATERNION = new Map<Face, THREE.Quaternion>();

function faceQuaternion(face: Face): THREE.Quaternion {
  let quaternion = FACE_QUATERNION.get(face);
  if (!quaternion) {
    const n = FACE_NORMAL[face];
    quaternion = new THREE.Quaternion();
    if (n[2] !== 0) quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), n[2] > 0 ? 0 : Math.PI);
    else if (n[0] !== 0) quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (n[0] > 0 ? 1 : -1) * (Math.PI / 2));
    else quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), (n[1] > 0 ? -1 : 1) * (Math.PI / 2));
    FACE_QUATERNION.set(face, quaternion);
  }
  return quaternion;
}

/** Builds the visual object for one cubie, positioned at its current state. */
export function createCubie(cubie: CubieState): THREE.Group {
  const group = new THREE.Group();
  group.name = `cubie:${cubie.home.join(',')}`;

  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  for (const face of FACES) {
    const normal = FACE_NORMAL[face];
    // A sticker only exists if the piece touches that face in its home slot.
    if (normal[0] * cubie.home[0] + normal[1] * cubie.home[1] + normal[2] * cubie.home[2] !== 1) continue;

    const sticker = new THREE.Mesh(stickerGeometry, stickerMaterial(face));
    sticker.position.set(normal[0] * STICKER_OFFSET, normal[1] * STICKER_OFFSET, normal[2] * STICKER_OFFSET);
    sticker.quaternion.copy(faceQuaternion(face));
    sticker.receiveShadow = true;
    // Picking needs the sticker's outward direction in the piece's own frame.
    sticker.userData.localNormal = normal;
    group.add(sticker);
  }

  group.position.set(cubie.pos[0], cubie.pos[1], cubie.pos[2]);
  group.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
  return group;
}
