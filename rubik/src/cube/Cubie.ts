import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FACES, FACE_NORMAL, type CubieState, type Face } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';
import { withHighlight, type StickerHighlight } from '../scene/highlight.ts';
import { injectBakedAo, withBakedAo } from '../scene/bakeAo.ts';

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

// Baked inter-cubie occlusion (see `scene/bakeAo.ts`): scales indirect light
// on the body by the per-vertex `aBakeAo` attribute, so the grooves between
// pieces lose their environment reflection.
bodyMaterial.onBeforeCompile = (shader) => injectBakedAo(shader);
bodyMaterial.customProgramCacheKey = () => 'cubie-body-ao';

const stickerMaterials = new Map<Face, THREE.MeshPhysicalMaterial>();

/** Colour of the hover rim; the HUD accent, so the cue matches the UI. */
const HIGHLIGHT_COLOR = 0x6f9bff;

function baseStickerMaterial(face: Face): THREE.MeshPhysicalMaterial {
  let material = stickerMaterials.get(face);
  if (!material) {
    material = new THREE.MeshPhysicalMaterial({
      color: STICKER_COLORS[face],
      roughness: 0.26,
      metalness: 0.0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.5,
      // Brushed-film anisotropy: the gloss highlight stretches along one
      // direction of the sticker instead of staying a round dot.
      anisotropy: 0.6,
      anisotropyRotation: Math.PI / 4,
    });
    stickerMaterials.set(face, material);
  }
  return material;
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
    sticker.quaternion.copy(faceQuaternion(face));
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
