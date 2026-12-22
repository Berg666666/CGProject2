/**
 * 贴纸各向异性：用世界空间的面法线构造各向异性切/副切基，而不是依赖贴纸
 * 几何的 UV 切线。
 *
 * N 阶魔方的中心块在还原态允许在面内旋转 90° 的整数倍（颜色已经正确，求解器
 * 不关心朝向）；贴纸的 UV 切线会随所在小块一起转动，导致同一面上朝向相同的
 * 贴纸出现不同的高光方向，看起来像“个别方块渲染异常”。改用当前世界法线构造
 * 稳定的切/副切基后，同一面上的所有贴纸始终共享同一各向异性方向；转动动画
 * 期间方向随世界法线连续变化，转到新面后自然对齐。
 *
 * 只对贴纸材质注入（贴纸没有法线贴图，`normal` 即几何法线，不会影响其它
 * 依赖 `tbn` 的效果）。
 */
import * as THREE from 'three';
import type { ShaderPatchTarget } from './screenAo.ts';

const ORIGINAL_T = 'material.anisotropyT = tbn[ 0 ] * anisotropyV.x + tbn[ 1 ] * anisotropyV.y;';
const ORIGINAL_B = 'material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;';

const FACE_ALIGNED = /* glsl */ `
	vec3 stickerN = normalize( transpose( mat3( viewMatrix ) ) * normal );
	// 固定极点选 (1,1,1)/√3：六个面法线及其在转层动画中经过的坐标平面圆弧
	// 都不经过该极点，cross(pole, n) 恒不为零，动画期间基向量连续变化。
	vec3 stickerPole = vec3( 0.5773502691896258 );
	vec3 stickerT = normalize( cross( stickerPole, stickerN ) );
	vec3 stickerB = cross( stickerN, stickerT );
	vec3 stickerAnisoT = stickerT * anisotropyV.x + stickerB * anisotropyV.y;
	vec3 stickerAnisoB = stickerB * anisotropyV.x - stickerT * anisotropyV.y;
	mat3 stickerView = mat3( viewMatrix );
	material.anisotropyT = stickerView * stickerAnisoT;
	material.anisotropyB = stickerView * stickerAnisoB;
`;

let warned = false;

/** 将贴纸材质的各向异性方向改为按世界空间面法线对齐。 */
export function injectStickerAnisotropy(shader: ShaderPatchTarget): void {
  const chunk = THREE.ShaderChunk.lights_physical_fragment;
  if (!chunk.includes(ORIGINAL_T) || !chunk.includes(ORIGINAL_B)) {
    if (!warned) {
      warned = true;
      console.warn(
        '[sticker-anisotropy] 未能在 three.js 的 lights_physical_fragment 中定位各向异性赋值，已保留默认 UV 切线方向；升级 three.js 时请同步更新 src/scene/stickerAnisotropy.ts',
      );
    }
    return;
  }

  const patched = chunk.replace(ORIGINAL_T, FACE_ALIGNED.trim()).replace(ORIGINAL_B, '');
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', patched);
}
