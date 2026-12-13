import * as THREE from 'three';
import type { Mat3 } from './math.ts';

const scratch = new THREE.Matrix4();

/** Converts an integer 3x3 rotation into a homogeneous transform for three. */
export function mat4FromMat3(m: Mat3): THREE.Matrix4 {
  return scratch.set(
    m[0], m[1], m[2], 0,
    m[3], m[4], m[5], 0,
    m[6], m[7], m[8], 0,
    0, 0, 0, 1,
  );
}
