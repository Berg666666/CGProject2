import * as THREE from 'three';
import type { Mat3 } from './math.ts';

/**
 * 将整数 3x3 旋转转换为 three.js 使用的齐次变换。
 *
 * 返回新矩阵而不是复用临时实例：一旦调用方在另一次调用后仍持有结果，
 * 共享缓冲区就会悄悄产生别名；而这种错误只有在两个旋转短暂不一致时
 * 才会暴露出来。
 */
export function mat4FromMat3(m: Mat3): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    m[0], m[1], m[2], 0,
    m[3], m[4], m[5], 0,
    m[6], m[7], m[8], 0,
    0, 0, 0, 1,
  );
}
