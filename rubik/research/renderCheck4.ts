/**
 * 四阶魔方的渲染与状态一致性检查 —— 将通用的 N x N 检查
 * （`checkRenderedFacesN`）应用到 `Cube4State` 上。
 */
import type * as THREE from 'three';
import type { Cube4State } from '../src/cube4/Cube4State.ts';
import { checkRenderedFacesN, type FaceCheckN } from './renderCheckN.ts';

export type FaceCheck4 = FaceCheckN;

export function checkRenderedFaces4(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: Cube4State,
): FaceCheck4[] {
  return checkRenderedFacesN(renderer, scene, state);
}