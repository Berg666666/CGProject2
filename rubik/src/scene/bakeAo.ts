/**
 * 烘焙环境光遮蔽在 three.js 一侧的实现（参见 `cube/aoField.ts`）。
 *
 * AO 场在启动时按每个小块顶点采样一次（三种标准小块，带记忆化，约 0.2 秒），
 * 并作为 `aBakeAo` 顶点属性存储在按小块克隆的本体几何体上。
 * 随后本体材质在 three 应用 aoMap 的同一位置使用该属性来缩放间接光照项——这样一来，
 * 小块之间的缝隙会丢失环境反射，而直接光和阴影贴图不受影响。
 *
 * 只有小块本体携带该属性：贴纸位于本体顶部上方 0.04 处，高于相邻小块，
 * 因此它们的烘焙 AO 处处为 1.0（`research/verify.ts` 中对此有断言）。
 */
import * as THREE from 'three';
import { aoAt } from '../cube/aoField.ts';
import type { Vec3 } from '../cube/math.ts';

/** 顶点属性名称，下方注入的 GLSL 会引用它。 */
const AO_ATTRIBUTE = 'aBakeAo';

/**
 * 克隆 `base`，并将位于 `home` 处小块的烘焙 AO 作为逐顶点属性添加进去。
 * 几何体坐标位于小块自身的坐标系中，这正是 `aoAt` 所期望的。
 */
export function withBakedAo(
  base: THREE.BufferGeometry,
  home: Vec3,
  sample: (home: Vec3, local: Vec3, normal: Vec3) => number = aoAt,
): THREE.BufferGeometry {
  const geometry = base.clone();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const count = position.count;
  const ao = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const local: Vec3 = [position.getX(i), position.getY(i), position.getZ(i)];
    const n: Vec3 = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    ao[i] = sample(home, local, n);
  }

  geometry.setAttribute(AO_ATTRIBUTE, new THREE.BufferAttribute(ao, 1));
  return geometry;
}

/** 材质回调：将属性传递到片元阶段并缩放间接光。 */
export function injectBakedAo(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>\nattribute float ${AO_ATTRIBUTE};\nvarying float vBakeAo;`,
    )
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBakeAo = ${AO_ATTRIBUTE};`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nuniform float uBakeAoAmount;\nvarying float vBakeAo;`)
    .replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
float bakeAo = mix( 1.0, vBakeAo, uBakeAoAmount );
reflectedLight.indirectDiffuse *= bakeAo;
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= bakeAo;
#endif
reflectedLight.indirectSpecular *= bakeAo;`,
    );
}
