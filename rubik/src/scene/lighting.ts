import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { installPcss, installPcssRawDepth, DEFAULT_PCSS, type PcssConfig } from './pcss.ts';

export type ShadowMode = 'pcss' | 'pcf' | 'soft';
export type ShadowBackend = 'pcss-raw' | 'pcss-compare' | 'pcf';

export interface LightingRig {
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  bounce: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
  /** The PMREM environment, kept so a debug view can switch IBL off. */
  environment: THREE.Texture;
  /** Shadow technique actually in use (after any fallback). */
  shadowBackend: ShadowBackend;
}

/**
 * Reads `?shadow=pcss|pcf|soft`; `?nopcss` is the legacy alias for `soft`.
 * Unknown values fall back to the default raw-depth PCSS path.
 */
export function parseShadowMode(search: string): ShadowMode {
  const params = new URLSearchParams(search);
  if (params.has('nopcss')) return 'soft';
  const requested = params.get('shadow');
  if (requested === 'pcf' || requested === 'soft' || requested === 'pcss') return requested;
  return 'pcss';
}

/**
 * Selects the shadow technique and installs the matching shader patch.
 *
 *   pcss  raw-depth PCSS on BasicShadowMap: the depth texture is bound as a
 *         plain sampler2D, so the injected getShadow reads blocker depth
 *         directly (no binary search).
 *   pcf   legacy compare-based PCSS on PCFShadowMap: binary search over the
 *         sampler2DShadow comparison, kept for A/B comparison.
 *   soft  three's stock PCF shadow (also what ?nopcss selects).
 *
 * A failed patch falls back to stock PCFShadowMap through the same path as
 * `?nopcss`, logging one warning that points at the affected file.
 *
 * Note: three r187 removed PCFSoftShadowMap (it warns and maps to
 * PCFShadowMap), so PCFShadowMap is the stock fallback.
 */
export function configureShadows(
  renderer: THREE.WebGLRenderer,
  mode: ShadowMode,
  config: PcssConfig = DEFAULT_PCSS,
): ShadowBackend {
  if (mode === 'pcf') {
    renderer.shadowMap.type = THREE.PCFShadowMap;
    if (installPcss(config)) return 'pcss-compare';
    return stockShadowFallback(renderer, 'PCF 比较模式');
  }

  if (mode === 'pcss') {
    renderer.shadowMap.type = THREE.BasicShadowMap;
    if (installPcssRawDepth(config)) return 'pcss-raw';
    return stockShadowFallback(renderer, '原始深度模式');
  }

  renderer.shadowMap.type = THREE.PCFShadowMap;
  return 'pcf';
}

function stockShadowFallback(renderer: THREE.WebGLRenderer, attempted: string): ShadowBackend {
  renderer.shadowMap.type = THREE.PCFShadowMap;
  console.warn(
    `[pcss] 未能在 three.js 的 shadowmap_pars_fragment 中定位 getShadow（${attempted}），已回退到内置 PCFShadowMap；升级 three.js 时请同步更新 src/scene/pcss.ts`,
  );
  return 'pcf';
}

export type LightingPresetId = 'studio' | 'warm' | 'cool';

interface LightingPreset {
  environmentRotationY: number;
  environmentIntensity: number;
  keyColor: number;
  keyIntensity: number;
  rimColor: number;
  rimIntensity: number;
  bounceColor: number;
  bounceIntensity: number;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;
  exposure: number;
}

/**
 * Three lighting moods. The studio entry is the tuned default; the other two
 * rotate the PMREM environment and rebalance the directional lights, which is
 * cheap because the environment is prefiltered once and only the rotation and
 * light colours change.
 */
export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPreset> = {
  studio: {
    environmentRotationY: 0,
    environmentIntensity: 0.5,
    keyColor: 0xfff3e0,
    keyIntensity: 1.45,
    rimColor: 0x9db8ff,
    rimIntensity: 0.5,
    bounceColor: 0xfff0dd,
    bounceIntensity: 0.85,
    ambientSky: 0xc6d4ff,
    ambientGround: 0x2b2a28,
    ambientIntensity: 0.5,
    exposure: 1.0,
  },
  warm: {
    environmentRotationY: 1.15,
    environmentIntensity: 0.55,
    keyColor: 0xffd9b0,
    keyIntensity: 1.7,
    rimColor: 0xffb680,
    rimIntensity: 0.35,
    bounceColor: 0xffd0a0,
    bounceIntensity: 0.75,
    ambientSky: 0xffe0c0,
    ambientGround: 0x352a22,
    ambientIntensity: 0.45,
    exposure: 1.05,
  },
  cool: {
    environmentRotationY: -1.2,
    environmentIntensity: 0.45,
    keyColor: 0xd8e6ff,
    keyIntensity: 1.35,
    rimColor: 0x7fa8ff,
    rimIntensity: 0.8,
    bounceColor: 0xbfd4ff,
    bounceIntensity: 0.6,
    ambientSky: 0xb8ccff,
    ambientGround: 0x1f2430,
    ambientIntensity: 0.55,
    exposure: 0.98,
  },
};

export function applyLightingPreset(
  scene: THREE.Scene,
  rig: LightingRig,
  renderer: THREE.WebGLRenderer,
  id: LightingPresetId,
): void {
  const preset = LIGHTING_PRESETS[id];
  scene.environmentRotation.set(0, preset.environmentRotationY, 0);
  scene.environmentIntensity = preset.environmentIntensity;
  rig.keyLight.color.setHex(preset.keyColor);
  rig.keyLight.intensity = preset.keyIntensity;
  rig.rimLight.color.setHex(preset.rimColor);
  rig.rimLight.intensity = preset.rimIntensity;
  rig.bounce.color.setHex(preset.bounceColor);
  rig.bounce.intensity = preset.bounceIntensity;
  rig.ambient.color.setHex(preset.ambientSky);
  rig.ambient.groundColor.setHex(preset.ambientGround);
  rig.ambient.intensity = preset.ambientIntensity;
  renderer.toneMappingExposure = preset.exposure;
}

/**
 * Wires the tools-card select to the lighting presets. `?light=warm|cool`
 * seeds the initial choice so a screenshot link can pin the mood.
 */
export function mountLightingPreset(
  scene: THREE.Scene,
  rig: LightingRig,
  renderer: THREE.WebGLRenderer,
  selector = '#light-preset',
): void {
  const requested = new URLSearchParams(location.search).get('light');
  const initial: LightingPresetId = requested === 'warm' || requested === 'cool' ? requested : 'studio';
  applyLightingPreset(scene, rig, renderer, initial);

  const select = document.querySelector<HTMLSelectElement>(selector);
  if (!select) return;
  select.value = initial;
  select.addEventListener('change', () => {
    const value = select.value;
    if (value === 'studio' || value === 'warm' || value === 'cool') {
      applyLightingPreset(scene, rig, renderer, value);
      // Keep the address in sync so switching cube size (which carries
      // `?light=` across the reload) keeps the chosen mood.
      const url = new URL(location.href);
      if (value === 'studio') url.searchParams.delete('light');
      else url.searchParams.set('light', value);
      window.history.replaceState(null, '', url);
    }
    select.blur();
  });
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
  const shadowBackend = configureShadows(renderer, parseShadowMode(location.search), {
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

  return { keyLight, rimLight, bounce, ambient, environment, shadowBackend };
}
