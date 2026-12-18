/**
 * Shared PBR materials for the 3x3 and 4x4 cubies.
 *
 * Keeping the colours, plastic body and sticker parameters in one place means
 * both cube sizes stay visually identical and fixes to the lighting model only
 * need to be made once.
 */
import * as THREE from 'three';
import { FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { injectBakedAo } from './bakeAo.ts';
import { injectScreenAo } from './screenAo.ts';

/** Sticker colours, chosen so they survive ACES tone mapping unwashed. */
export const STICKER_COLORS: Record<Face, number> = {
  U: 0xeef1f6,
  D: 0xf2c200,
  R: 0xc4262b,
  L: 0xe8680f,
  F: 0x1a9b47,
  B: 0x1e5fc0,
};

/**
 * Black plastic body with the baked-AO shader hook installed.
 *
 * The baked field describes the assembled cube; `bakeAoAmount` lets the view
 * fade the occlusion out as the cube explodes, because once pieces separate
 * the seams they were baked against no longer exist.
 */
export function createBodyMaterial(cacheKey: string): THREE.MeshPhysicalMaterial {
  const bakeAoAmount = { value: 1 };
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x0d0f14,
    roughness: 0.42,
    metalness: 0.0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.35,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBakeAoAmount = bakeAoAmount;
    injectBakedAo(shader);
    injectScreenAo(shader);
  };
  material.customProgramCacheKey = () => cacheKey;
  material.userData.bakeAoAmount = bakeAoAmount;
  return material;
}

/** 1 = assembled cube (baked occlusion), 0 = separated pieces (no occlusion). */
export function setBakedAoAmount(material: THREE.Material, amount: number): void {
  const uniform = material.userData.bakeAoAmount as { value: number } | undefined;
  if (uniform) uniform.value = Math.min(1, Math.max(0, amount));
}

const stickerMaterials = new Map<Face, THREE.MeshPhysicalMaterial>();

/**
 * Cached base sticker material for a face.
 *
 * Every cube size clones it per sticker so each can carry its own
 * hover-highlight uniform; the six base materials stay shared.
 */
export function baseStickerMaterial(face: Face): THREE.MeshPhysicalMaterial {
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

const FACE_QUATERNION = new Map<Face, THREE.Quaternion>();

/** Rotation that maps the sticker's local +Z axis onto the face normal. */
export function stickerFaceQuaternion(face: Face): THREE.Quaternion {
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
