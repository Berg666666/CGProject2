import * as THREE from 'three';
import { createCubie } from './Cubie.ts';
import type { CubieState, CubeState } from './CubeState.ts';
import { mat4FromMat3 } from './three-bridge.ts';

/**
 * Owns the 26 cubie objects and mirrors `CubeState` onto them.
 *
 * The state is always the single source of truth: after every turn the view
 * is re-synced from it, so rounding errors from the animation never pile up.
 */
export class CubeView {
  readonly group = new THREE.Group();

  private readonly state: CubeState;
  private readonly objects: THREE.Group[] = [];

  /** 0 = closed, 1 = fully separated. Driven by the explode tween. */
  explode = 0;

  constructor(state: CubeState) {
    this.state = state;
    this.group.name = 'cube';

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubie(state.cubies[i]);
      // Every surface, the plastic body included, reports the piece it belongs
      // to: a hit on the black seam between two pieces still has to resolve to
      // one of them. Stickers additionally carry `localNormal`.
      object.traverse((child) => {
        child.userData.cubieIndex = i;
      });
      this.objects.push(object);
      this.group.add(object);
    }

    this.sync();
  }

  objectFor(cubie: CubieState): THREE.Group {
    const index = this.state.cubies.indexOf(cubie);
    if (index < 0) throw new Error('cubie does not belong to this view');
    return this.objects[index];
  }

  /** Snaps every object back onto the integer grid described by the state. */
  sync(): void {
    const { cubies } = this.state;
    const scale = 1 + this.explode * 0.55;

    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.set(cubie.pos[0] * scale, cubie.pos[1] * scale, cubie.pos[2] * scale);
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }
}
