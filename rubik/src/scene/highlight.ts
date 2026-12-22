/**
 * 贴纸高亮：在某一层被转动前将其点亮的 GLSL。
 *
 * 悬停提示回答的是光标本身无法表达的问题（“这次拖拽会转动哪一层？”），
 * 因此当指针停留在某一层的任意贴纸上时，整层都会发光。这里采用*注入*而非 `emissive`，
 * 因为边缘光必须遵循贴纸自身的局部坐标系：统一的 emissive 会把整个面都冲亮，
 * 而这种方式只在贴纸边缘附近增加光照，看起来像一条描边，又不会改变渲染检查所分类的颜色。
 *
 * uniform 是按材质分别设置的，所以每张贴纸都有自己的强度；当悬停层变化时，视图会独立地对它们做缓动。
 */
import * as THREE from 'three';
import { injectScreenAo } from './screenAo.ts';
import { injectStickerAnisotropy } from './stickerAnisotropy.ts';

/** 悬停边缘光的颜色；与 HUD 强调色一致。 */
export const HIGHLIGHT_COLOR = 0x6f9bff;

export interface StickerHighlight {
  /** 0..1；shader 将其边缘光乘以该值，因此它同时兼作淡入淡出系数。 */
  amount: { value: number };
  /** 秒；驱动呼吸效果，让提示显得是“活的”。 */
  time: { value: number };
  color: { value: THREE.Color };
  /** 贴纸边长的一半（以所在块的局部单位计）。 */
  halfSize: { value: number };
}

/** 附加在顶点阶段 `#include <common>` 之后的声明。 */
const VERTEX_PARS = /* glsl */ `
varying vec3 vHLLocal;
varying vec3 vHLNormal;
`;

/** 附加在 `#include <begin_vertex>` 之后。 */
const VERTEX_BODY = /* glsl */ `
vHLLocal = position;
vHLNormal = normal;
`;

/** 附加在片元阶段 `#include <common>` 之后的声明。 */
const FRAGMENT_PARS = /* glsl */ `
uniform float uHLAmount;
uniform float uHLTime;
uniform float uHLHalfSize;
uniform vec3 uHLColor;
varying vec3 vHLLocal;
varying vec3 vHLNormal;
`;

/**
 * 附加在 `#include <emissivemap_fragment>` 之后，
 * 即在`vec3 totalEmissiveRadiance = emissive;` 作用域内。
 *
 * 三个项，全部位于贴纸的局部坐标系中：
 *   - `hlRim` 是边缘带，取自未经拉伸的 `position` 而非 UV（圆角盒的 UV 是按面划分的，
 *     会把接缝放在斜边上的不同位置）。
 *   - `hlFacing` 让斜边保持暗色：物体空间的 +z 是贴纸朝外的面，而盒子的侧壁 z ~ 0，
 *     否则从侧向相机看时它们也会发光。
 *   - `hlPulse` 是缓慢的正弦波，避免提示看起来像静态染色。
 */
const FRAGMENT_BODY = /* glsl */ `
float hlRim = smoothstep( 0.58, 1.0, max( abs( vHLLocal.x ), abs( vHLLocal.y ) ) / uHLHalfSize );
float hlFacing = smoothstep( 0.30, 0.90, vHLNormal.z );
float hlPulse = 0.72 + 0.28 * sin( uHLTime * 3.4 );
totalEmissiveRadiance += uHLColor * uHLAmount * hlFacing * hlPulse * ( 0.14 + 0.86 * hlRim );
`;

/**
 * 将边缘光注入贴纸材质并返回其 uniform。
 *
 * 每张贴纸都有自己的材质实例（正因如此才能为每个块单独设置 `uHLAmount`），但它们共享同一个编译后的 program：
 * `customProgramCacheKey` 是常量，且注入的源码完全相同。黑色本体从不走这条路径，因此保留内置 program。
 */
export function withHighlight(
  material: THREE.MeshPhysicalMaterial,
  halfSize: number,
  color: number,
): StickerHighlight {
  const uniforms: StickerHighlight = {
    amount: { value: 0 },
    time: { value: 0 },
    color: { value: new THREE.Color(color) },
    halfSize: { value: halfSize },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHLAmount = uniforms.amount;
    shader.uniforms.uHLTime = uniforms.time;
    shader.uniforms.uHLHalfSize = uniforms.halfSize;
    shader.uniforms.uHLColor = uniforms.color;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAGMENT_BODY}`);
    injectScreenAo(shader);
    injectStickerAnisotropy(shader);
  };

  // 默认缓存键是 `onBeforeCompile.toString()`，会与本体材质的内置 shader 冲突；
  // 使用常量可让 54 个贴纸材质共用同一个 program，同时不影响本体。
  material.customProgramCacheKey = () => 'sticker-highlight';

  return uniforms;
}
