import * as THREE from 'three';

/**
 * 创建应用统一使用的 WebGL 渲染器及其颜色管线：
 * 先进行 ACES 电影级色调映射，再输出到 sRGB，
 * 从而让在线性空间中编写的材质在屏幕上呈现正确的颜色。
 */
export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    throw new Error(`WebGL2 初始化失败：${error instanceof Error ? error.message : String(error)}`);
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  return renderer;
}

/** 烘焙到画布纹理中的径向影棚背景。 */
function createBackdrop(): THREE.Texture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(size * 0.5, size * 0.4, 0, size * 0.5, size * 0.5, size * 0.75);
  gradient.addColorStop(0, '#2a3446');
  gradient.addColorStop(0.45, '#141a25');
  gradient.addColorStop(1, '#05070b');

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = createBackdrop();
  scene.fog = new THREE.Fog(0x05070b, 18, 34);
  return scene;
}
