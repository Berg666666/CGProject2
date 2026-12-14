import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { installPcss, DEFAULT_PCSS } from './pcss.ts';

export interface LightingRig {
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  bounce: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
  /** The PMREM environment, kept so a debug view can switch IBL off. */
  environment: THREE.Texture;
}

/**
 * Image based lighting plus one shadow-casting key light.
 *
 * The environment map does most of the work: it gives the clearcoat on the
 * plastic something to reflect, which is what sells the material. The
 * directional light only adds directionality and the soft contact shadow.
 */
export function setupLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer): LightingRig {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.5;

  pmrem.dispose();

  // Key light. Deliberately placed behind and to the right of the cube
  // (azimuth ~120 deg, i.e. opposite the camera in z) so the shadow it throws
  // lands *in front of* the cube where the camera can see it. A light on the
  // camera's side lights R/F nicely but hides the shadow completely behind the
  // cube — which is what the previous position did.
  const keyLight = new THREE.DirectionalLight(0xfff3e0, 1.45);
  keyLight.position.set(6.1, 7.1, -3.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  // The desk now sits far below the cube, so the shadow is projected well past
  // the orbit centre; the frustum has to cover that offset or the shadow gets
  // clipped into a hard-edged rectangle.
  keyLight.shadow.camera.far = 44;
  keyLight.shadow.camera.left = -9;
  keyLight.shadow.camera.right = 9;
  keyLight.shadow.camera.top = 9;
  keyLight.shadow.camera.bottom = -9;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.02;
  // With the PCSS patch below, softness comes from the modelled light radius
  // rather than from a fixed PCF kernel; this stays as a plain value for the
  // non-patched fallback path.
  keyLight.shadow.radius = 4;
  scene.add(keyLight);

  // Contact-hardening shadows: the penumbra is derived from the distance
  // between blocker and receiver, so the shadow gets sharper towards the cube.
  // The frustum/map values are shared with the shader patch so the linearised
  // depth used for the penumbra estimate matches what the shadow camera stores.
  if (!new URLSearchParams(location.search).has('nopcss')) installPcss({
    ...DEFAULT_PCSS,
    mapSize: keyLight.shadow.mapSize.x,
    frustumWidth: keyLight.shadow.camera.right - keyLight.shadow.camera.left,
    near: keyLight.shadow.camera.near,
    far: keyLight.shadow.camera.far,
  });

  const rimLight = new THREE.DirectionalLight(0x9db8ff, 0.5);
  rimLight.position.set(-7, 3.5, -8);
  scene.add(rimLight);

  // Floor bounce: without it the bottom face turns almost black when the user
  // orbits underneath, and its yellow drifts towards orange.
  const bounce = new THREE.DirectionalLight(0xfff0dd, 0.85);
  bounce.position.set(2.5, -7, 5);
  scene.add(bounce);

  const ambient = new THREE.HemisphereLight(0xc6d4ff, 0x2b2a28, 0.5);
  scene.add(ambient);

  return { keyLight, rimLight, bounce, ambient, environment };
}
