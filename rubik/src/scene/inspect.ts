/**
 * Debug rendering modes that take the image apart term by term.
 *
 * Every entry removes exactly one component of the shading model, so the four
 * screenshots together read as a decomposition of the rendering equation
 * rather than as four unrelated tweaks:
 *
 *   direct      only the three directional lights  -> sum f_r * L_d * cos
 *   ibl         only the PMREM environment         -> integral over the sphere
 *   no-shadow   lights unchanged, shadow map off   -> contact shadow only
 *   normals     geometry only                      -> orientation of the 26 pieces
 *
 * `no-post` keeps the full lighting model but bypasses the post-processing
 * chain (AO / bloom / FXAA / planar reflection), showing what the same frame
 * looks like without the post-processed presentation.
 */
import * as THREE from 'three';
import type { LightingRig } from './lighting.ts';

export type InspectMode = 'normal' | 'direct' | 'ibl' | 'no-shadow' | 'normals' | 'no-post';

export interface Inspector {
  apply(mode: InspectMode): void;
  readonly mode: InspectMode;
}

export function createInspector(
  scene: THREE.Scene,
  rig: LightingRig,
  /** The desk the cube sits on; hidden in normal-view mode. */
  desktop: THREE.Object3D,
): Inspector {
  const normalMaterial = new THREE.MeshNormalMaterial();

  // Whatever the app configured at startup is the thing to restore.
  const base = {
    key: rig.keyLight.visible,
    rim: rig.rimLight.visible,
    bounce: rig.bounce.visible,
    ambient: rig.ambient.visible,
    castShadow: rig.keyLight.castShadow,
    environment: scene.environment,
  };

  let current: InspectMode = 'normal';

  const apply = (mode: InspectMode): void => {
    current = mode;

    scene.overrideMaterial = null;
    rig.keyLight.visible = base.key;
    rig.rimLight.visible = base.rim;
    rig.bounce.visible = base.bounce;
    rig.ambient.visible = base.ambient;
    rig.keyLight.castShadow = base.castShadow;
    scene.environment = base.environment;
    desktop.visible = true;

    switch (mode) {
      case 'direct':
        scene.environment = null;
        rig.ambient.visible = false;
        break;
      case 'ibl':
        rig.keyLight.visible = false;
        rig.rimLight.visible = false;
        rig.bounce.visible = false;
        rig.ambient.visible = false;
        break;
      case 'no-shadow':
        rig.keyLight.castShadow = false;
        break;
      case 'normals':
        scene.overrideMaterial = normalMaterial;
        desktop.visible = false;
        break;
      default:
        break;
    }
  };

  return {
    apply,
    get mode() {
      return current;
    },
  };
}
