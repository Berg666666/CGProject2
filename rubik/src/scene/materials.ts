/**
 * 3x3 和 4x4 小块共用的 PBR 材质。
 *
 * 将颜色、塑料本体和贴纸参数集中放在一处，
 * 可以让两种尺寸的魔方保持外观一致，并且对光照模型的修正只需做一次。
 */
import * as THREE from 'three';
import { FACE_NORMAL, type Face } from '../cube/CubeState.ts';
import { injectBakedAo } from './bakeAo.ts';
import { injectScreenAo } from './screenAo.ts';

/** 贴纸颜色，经过挑选，在 ACES 色调映射后仍不会显得发灰。 */
export const STICKER_COLORS: Record<Face, number> = {
  U: 0xeef1f6,
  D: 0xf2c200,
  R: 0xc4262b,
  L: 0xe8680f,
  F: 0x1a9b47,
  B: 0x1e5fc0,
};

/**
 * 黑色塑料本体，并装入了烘焙 AO 的着色器钩子。
 *
 * 烘焙场描述的是组装好的魔方；`bakeAoAmount` 让视图可以在魔方拆解时逐渐淡出遮蔽，
 * 因为小块一旦分离，烘焙时所依赖的接缝就不复存在了。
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

/** 1 = 组装好的魔方（应用烘焙遮蔽），0 = 分离的小块（无遮蔽）。 */
export function setBakedAoAmount(material: THREE.Material, amount: number): void {
  const uniform = material.userData.bakeAoAmount as { value: number } | undefined;
  if (uniform) uniform.value = Math.min(1, Math.max(0, amount));
}

const stickerMaterials = new Map<Face, THREE.MeshPhysicalMaterial>();

/**
 * 某一面的缓存基础贴纸材质。
 *
 * 每种尺寸的魔方都会为每张贴纸克隆一份，以便各自携带悬停高亮 uniform；
 * 六个基础材质则保持共用。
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
      // 拉丝薄膜各向异性：光泽高光沿贴纸的某一个方向拉伸，
      // 而不是保持为一个圆点。方向按世界空间面法线对齐，见 stickerAnisotropy.ts。
      anisotropy: 0.6,
      anisotropyRotation: Math.PI / 4,
    });
    stickerMaterials.set(face, material);
  }
  return material;
}

const FACE_QUATERNION = new Map<Face, THREE.Quaternion>();

/** 将贴纸本地 +Z 轴映射到面法线的旋转。 */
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
