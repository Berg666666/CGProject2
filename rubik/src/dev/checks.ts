/**
 * 仅用于开发环境的像素级渲染检查桥接模块。
 *
 * 单独放在一个模块中，并且只在 `import.meta.env.DEV` 下动态导入，
 * 这样生产构建不会打包这些检查代码。
 */
import type * as THREE from 'three';
import type { Cube4State } from '../cube4/Cube4State.ts';
import type { Cube5State } from '../cubeN/Cube5State.ts';
import { checkRenderedFaces4 } from '../../research/renderCheck4.ts';
import { checkRenderedFacesN } from '../../research/renderCheckN.ts';

export function checkRenderedFacesFor(
  n: 4 | 5,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: unknown,
): { mismatches: number }[] {
  if (n === 4) return checkRenderedFaces4(renderer, scene, state as Cube4State);
  return checkRenderedFacesN(renderer, scene, state as Cube5State);
}
