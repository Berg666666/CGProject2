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
  /** PMREM 环境贴图，保留它以便调试视图关闭 IBL。 */
  environment: THREE.Texture;
  /** 实际使用的阴影技术（经过任何回退之后）。 */
  shadowBackend: ShadowBackend;
}

/**
 * 解析 `?shadow=pcss|pcf|soft`；`?nopcss` 是 `soft` 的旧版别名。
 * 未知值回退到默认的原始深度 PCSS 路径。
 */
export function parseShadowMode(search: string): ShadowMode {
  const params = new URLSearchParams(search);
  if (params.has('nopcss')) return 'soft';
  const requested = params.get('shadow');
  if (requested === 'pcf' || requested === 'soft' || requested === 'pcss') return requested;
  return 'pcss';
}

/**
 * 选择阴影技术并安装对应的 shader 补丁。
 *
 *   pcss  在 BasicShadowMap 上使用原始深度 PCSS：深度纹理以普通 sampler2D
 *         绑定，因此注入的 getShadow 直接读取遮挡物深度（无需二分查找）。
 *   pcf   在 PCFShadowMap 上使用旧版基于比较的 PCSS：在 sampler2DShadow 比较
 *         结果上做二分查找，保留用于 A/B 对比。
 *   soft  three 内置的 PCF 阴影（?nopcss 也选择此模式）。
 *
 * 补丁失败时会走与 `?nopcss` 相同的路径回退到内置 PCFShadowMap，并输出一条
 * 指向受影响文件的警告。
 *
 * 注意：three r187 已移除 PCFSoftShadowMap（会发出警告并映射到
 * PCFShadowMap），因此 PCFShadowMap 是内置回退方案。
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
 * 三套光照氛围。studio 是调好的默认预设；另外两套旋转 PMREM 环境并重新平衡
 * 各方向光，开销很小，因为环境贴图只预过滤一次，改变的只是旋转和灯光颜色。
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
 * 将工具卡片里的下拉框接入光照预设。`?light=warm|cool` 设定初始选择，以便
 * 截图链接能固定氛围。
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
      // 同步地址栏，这样切换魔方尺寸（重载时会带上 `?light=`）时仍能保留所选
      // 氛围。
      const url = new URL(location.href);
      if (value === 'studio') url.searchParams.delete('light');
      else url.searchParams.set('light', value);
      window.history.replaceState(null, '', url);
    }
    select.blur();
  });
}

/**
 * 基于图像的光照（IBL）加一盏投射阴影的主光源。
 *
 * 环境贴图承担了大部分工作：它让塑料表面的清漆层有东西可反射，正是这一点
 * 让材质显得真实。方向光只负责提供方向和柔和的接触阴影。
 */
export function setupLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer): LightingRig {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.5;

  pmrem.dispose();

  // 主光源。故意放在立方体的右后方（方位角约 120 度，即在 z 方向与相机相反），
  // 这样它投出的阴影会落在立方体*前方*，相机能看到。放在相机一侧的光虽然能很好地
  // 照亮 R/F 面，却会把阴影完全藏在立方体后面 —— 之前的位置正是如此。
  const keyLight = new THREE.DirectionalLight(0xfff3e0, 1.45);
  keyLight.position.set(6.1, 7.1, -3.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  // 桌面现在位于立方体下方较远处，因此阴影会投影到远远超出轨道中心的位置；
  // 视锥必须覆盖这段偏移，否则阴影会被裁切成硬边矩形。
  keyLight.shadow.camera.far = 44;
  keyLight.shadow.camera.left = -9;
  keyLight.shadow.camera.right = 9;
  keyLight.shadow.camera.top = 9;
  keyLight.shadow.camera.bottom = -9;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.02;
  // 使用下方的 PCSS 补丁时，柔和程度来自建模的光源半径而非固定的 PCF 核；
  // 此值仅作为未打补丁时的回退路径使用。
  keyLight.shadow.radius = 4;
  scene.add(keyLight);

  // 接触硬化的阴影：半影由遮挡物与接收面之间的距离推导，因此阴影越靠近立方体
  // 越锐利。视锥/贴图参数与 shader 补丁共享，这样用于半影估计的线性化深度与
  // 阴影相机存储的深度保持一致。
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

  // 地面反弹光：没有它，用户绕到下方观察时底面会变得几乎全黑，且黄色会偏橙。
  const bounce = new THREE.DirectionalLight(0xfff0dd, 0.85);
  bounce.position.set(2.5, -7, 5);
  scene.add(bounce);

  const ambient = new THREE.HemisphereLight(0xc6d4ff, 0x2b2a28, 0.5);
  scene.add(ambient);

  return { keyLight, rimLight, bounce, ambient, environment, shadowBackend };
}
