import * as THREE from 'three';
import { createCubie4, viewPosition4 } from './Cubie4.ts';
import type { CubieState4, Cube4State } from './Cube4State.ts';
import { mat4FromMat3 } from '../cube/three-bridge.ts';

/**
 * Owns the 56 4x4 cubie objects and mirrors `Cube4State` onto them, using the
 * same "logical state is the single source of truth" pattern as the 3x3 view.
 */
export class Cube4View {
  readonly group = new THREE.Group();

  private readonly state: Cube4State;
  private readonly objects: THREE.Group[] = [];

  /** 0 = closed, 1 = fully separated. Driven by the explode tween. */
  explode = 0;

  constructor(state: Cube4State) {
    this.state = state;
    this.group.name = 'cube4';

    for (let i = 0; i < state.cubies.length; i++) {
      const object = createCubie4(state.cubies[i]);
      object.traverse((child) => {
        child.userData.cubieIndex = i;
      });
      this.objects.push(object);
      this.group.add(object);
    }

    this.sync();
  }

  objectFor(cubie: CubieState4): THREE.Group {
    const index = this.state.cubies.indexOf(cubie);
    if (index < 0) throw new Error('cubie does not belong to this view');
    return this.objects[index];
  }

  sync(): void {
    const { cubies } = this.state;
    for (let i = 0; i < cubies.length; i++) {
      const cubie = cubies[i];
      const object = this.objects[i];
      object.position.copy(viewPosition4(cubie.pos, this.explode));
      object.quaternion.setFromRotationMatrix(mat4FromMat3(cubie.rot));
      object.updateMatrix();
    }
  }

}
