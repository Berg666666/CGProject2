/**
 * 后处理链共用的屏幕空间环境光遮蔽状态。
 *
 * AO 系数由半分辨率的法线 + 深度预通道计算得到，随后*由材质自身采样*
 * （与 `bakeAo.ts` 对烘焙场的做法相同），因此它只缩放 three 的间接光照项：
 * 直接光和 PCSS 阴影贴图不受影响，同时桌面也会获得与小块相同的接触遮蔽。
 *
 * 所有材质共用同一组 uniform 对象，因此在 `postfx.ts` 中只需替换一次纹理
 * 就能更新整个场景，无需逐个改动材质。只要后处理通道没有在绘制主场景
 * （预通道、反射通道、直接像素检查），strength 就保持为 0，使注入的代码
 * 成为严格意义上的空操作。
 */
import * as THREE from 'three';

export interface ScreenAoUniforms {
  map: { value: THREE.Texture };
  strength: { value: number };
  /** 主场景渲染目标的像素尺寸（用于 gl_FragCoord → UV）。 */
  size: { value: THREE.Vector2 };
}

function solidTexture(r: number, g: number, b: number): THREE.Texture {
  const texture = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

const neutralAoTexture = solidTexture(255, 255, 255);

export const screenAoUniforms: ScreenAoUniforms = {
  map: { value: neutralAoTexture },
  strength: { value: 0 },
  size: { value: new THREE.Vector2(1, 1) },
};

/** 渲染目标销毁后，将共用的 uniform 指回中性纹理。 */
export function resetScreenAo(): void {
  screenAoUniforms.map.value = neutralAoTexture;
  screenAoUniforms.strength.value = 0;
}

export interface ShaderPatchTarget {
  uniforms: Record<string, { value: unknown }>;
  vertexShader: string;
  fragmentShader: string;
}

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uScreenAoMap;
uniform float uScreenAoStrength;
uniform vec2 uScreenAoSize;
`;

const FRAGMENT_BODY = /* glsl */ `
float screenAo = mix( 1.0, texture2D( uScreenAoMap, gl_FragCoord.xy / max( uScreenAoSize, vec2( 1.0 ) ) ).r, uScreenAoStrength );
reflectedLight.indirectDiffuse *= screenAo;
reflectedLight.indirectSpecular *= screenAo;
#ifdef USE_CLEARCOAT
	clearcoatSpecularIndirect *= screenAo;
#endif
`;

/** 将屏幕 AO 采样器注入 MeshPhysicalMaterial 程序。 */
export function injectScreenAo(shader: ShaderPatchTarget): void {
  shader.uniforms.uScreenAoMap = screenAoUniforms.map;
  shader.uniforms.uScreenAoStrength = screenAoUniforms.strength;
  shader.uniforms.uScreenAoSize = screenAoUniforms.size;

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${FRAGMENT_BODY}`);
}
