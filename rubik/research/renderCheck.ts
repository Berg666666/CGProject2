/**
 * 渲染与状态的一致性检查。
 *
 * 仅用于开发：将每个面渲染到离屏目标，回读像素，并按色相对九个贴纸
 * 进行分类。如果用户看到的画面与 `CubeState` 不一致，求解器和屏幕显示就会
 * 产生偏差 —— 这是魔方项目里代价最高的一类 bug，所以必须测试。
 *
 * 它还会断言魔方的阴影确实落在虚拟桌面上。这听起来微不足道，但如果主光源
 * 被移到相机一侧（阴影会藏到魔方背后），或者桌面材质变成以高光为主
 * （阴影几乎没有漫反射项可供削减），阴影就会悄无声息地消失，而这两种故障
 * 在代码审查中都不容易被发现。
 */
import * as THREE from 'three';
import { FACES, FACE_LAYOUT, FACE_NORMAL, type CubeState, type Face } from '../src/cube/CubeState.ts';

const SIZE = 192;
const DISTANCE = 9;
const FOV = 40;

/** 两个 RGB 三元组之间各通道差值的最大值，范围 0..255。 */
function difference(a: Uint8Array, b: Uint8Array, i: number): number {
  return Math.max(
    Math.abs(a[i] - b[i]),
    Math.abs(a[i + 1] - b[i + 1]),
    Math.abs(a[i + 2] - b[i + 2]),
  );
}

/** 第一个通道位于 `i` 的像素的 Rec. 709 亮度。 */
function luminance(data: Uint8Array, i: number): number {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
}

export interface FaceCheck {
  face: Face;
  expected: string;
  seen: string;
  mismatches: number;
  /** 按阅读顺序记录的采样颜色；保留用于诊断不匹配。 */
  rgb: [number, number, number][];
}

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

/** 按色相排序的面字母，用于把受光后的贴纸还原为颜色。 */
export function classify(r: number, g: number, b: number): Face | '.' {
  const { h, s, v } = rgbToHsv(r / 255, g / 255, b / 255);
  if (v < 0.22) return '.';
  // 白色贴纸会受到冷色环境光的影响而带上一点色偏；在高明度下，
  // 20% 的饱和度在肉眼看来仍然是白色。
  if (s < 0.2) return 'U';
  if (h < 15 || h >= 340) return 'R';
  if (h < 40) return 'L';
  if (h < 70) return 'D';
  if (h < 175) return 'F';
  if (h < 265) return 'B';
  return 'R';
}

export function checkRenderedFaces(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  state: CubeState,
): FaceCheck[] {
  const facelets = state.toFacelets();
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
  // 渲染目标默认是线性缓冲区；显式指定 sRGB，使回读到的字节与画布
  // 实际显示的内容一致。
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);

  const previousBackground = scene.background;
  const previousFog = scene.fog;
  const hidden: THREE.Object3D[] = [];

  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const material = mesh.material as (THREE.Material & { isShadowMaterial?: boolean }) | undefined;
    const hideable = material?.isShadowMaterial === true || object.userData.hideInRenderCheck === true;
    if (mesh.isMesh && hideable && object.visible) {
      object.visible = false;
      hidden.push(object);
    }
  });

  // 纯品红色背景能让回读时的杂散像素一目了然。
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

  /**
   * 颜色检查所用的中性光照。
   *
   * 这项检查回答的是“哪种颜色在哪里”，而不是“着色好不好看”，因此它绝不能
   * 依赖主光源恰好指向何方。使用真实灯光装置时，落在高光下或主光阴影中的
   * 贴纸偶尔会被读取为不同的色相（约每 54 个贴纸中就有一个，且是随机的
   * —— 这正是它要替代的偶发失败）。隐藏方向光并加入纯白环境光，
   * 就能让渲染结果完全由颜色决定。
   */
  const fill = new THREE.AmbientLight(0xffffff, 2.2);
  const directional: { light: THREE.DirectionalLight; visible: boolean }[] = [];
  scene.traverse((object) => {
    const light = object as THREE.DirectionalLight;
    if (light.isDirectionalLight) {
      directional.push({ light, visible: light.visible });
      light.visible = false;
    }
  });
  scene.add(fill);

  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const project = new THREE.Vector3();
  const results: FaceCheck[] = [];

  try {
    for (const face of FACES) {
      const normal = FACE_NORMAL[face];
      const layout = FACE_LAYOUT[face];
      const n = new THREE.Vector3(...normal);
      const u = new THREE.Vector3(...layout.u);
      const v = new THREE.Vector3(...layout.v);

      camera.up.copy(v).negate();
      camera.position.copy(n).multiplyScalar(DISTANCE);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();

      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);

      let expected = '';
      let seen = '';
      let mismatches = 0;
      const rgb: [number, number, number][] = [];

      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 3; col++) {
          project
            .copy(n)
            .multiplyScalar(1.5)
            .addScaledVector(u, col - 1)
            .addScaledVector(v, row - 1)
            .project(camera);

          const px = Math.round((project.x * 0.5 + 0.5) * SIZE);
          const py = Math.round((project.y * 0.5 + 0.5) * SIZE);
          const i = (py * SIZE + px) * 4;

          const want = facelets[FACES.indexOf(face) * 9 + row * 3 + col];
          const sample: [number, number, number] = [pixels[i], pixels[i + 1], pixels[i + 2]];
          const got = classify(...sample);

          rgb.push(sample);
          expected += want;
          seen += got;
          if (got !== want) mismatches++;
        }
      }

      results.push({ face, expected, seen, mismatches, rgb });
    }
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    scene.background = previousBackground;
    scene.fog = previousFog;
    scene.remove(fill);
    for (const entry of directional) entry.light.visible = entry.visible;
    for (const object of hidden) object.visible = true;
  }

  return results;
}

export interface ShadowCheck {
  /** 阴影覆盖了可见桌面中可信比例时为 true。 */
  ok: boolean;
  /** 被魔方压暗的桌面像素数，以及占可见桌面的比例。 */
  shadowPixels: number;
  deskPixels: number;
  /** 0..255 范围内的最大压暗值；阴影被遮挡或过淡时该值会很低。 */
  maxDrop: number;
  /** 位于阴影柔和边缘（maxDrop 的 20%..70%）的桌面像素数。 */
  penumbraPixels: number;
  /** 半影像素占所有受阴影影响像素（边缘 + 核心）的比例。 */
  penumbraShare: number;
}

/**
 * 断言魔方会在桌面上投下清晰可辨、接触处更实的阴影。
 *
 * 在固定相机下渲染四帧（因此结果不依赖用户把视角转到哪里）：魔方 + 桌面、
 * 仅桌面、仅魔方、两者都无。对比这些帧可以把桌面像素与背景 *以及* 魔方自身的
 * 像素区分开 —— 如果没有“仅魔方”这一帧，魔方深色的本体也会被算作
 * “被深深遮蔽的桌面”，从而同时抬高像素数量和最大压暗值。
 *
 * 半影占比正是区分 PCSS 阴影与固定半径 PCF 核的依据：硬边缘几乎没有中间档的
 * 压暗，而随遮挡物距离变化的半影则会留下一条可测量的过渡带。
 */
export function checkDesktopShadow(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  cubeName = 'cube',
): ShadowCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const cube = scene.getObjectByName(cubeName);
  const desk = scene.getObjectByName('desktop:surface');
  const previousBackground = scene.background;
  const previousFog = scene.fog;

  // 品红色背景让“此处没有桌面”变得明确无歧义。
  scene.background = new THREE.Color(0xff00ff);
  scene.fog = null;

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    // 应用现在只在几何变化时刷新阴影贴图；而本检查在每次抓帧之间切换
    // 魔方的可见性，所以每次都必须强制刷新（仅桌面的那一遍不能复用魔方的阴影）。
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  const cubeVisible = cube?.visible ?? false;
  const deskVisible = desk?.visible ?? false;

  try {
    if (desk) desk.visible = true;
    if (cube) cube.visible = true;
    const withCube = grab();

    if (cube) cube.visible = false;
    const deskOnly = grab();

    if (desk) desk.visible = false;
    if (cube) cube.visible = true;
    const cubeOnly = grab();

    if (cube) cube.visible = false;
    const neither = grab();

    // 第一遍：只处理真正的桌面像素，记录每个像素受到的压暗量。
    const drops: number[] = [];
    let maxDrop = 0;

    for (let i = 0; i < withCube.length; i += 4) {
      // 桌面像素是桌面实际绘制出来的像素，而不是背景……
      if (difference(deskOnly, neither, i) < 4) continue;
      // ……也不是合并帧中被魔方遮挡的那些像素。
      if (difference(cubeOnly, neither, i) >= 4) continue;

      const drop = luminance(deskOnly, i) - luminance(withCube, i);
      drops.push(drop);
      if (drop > maxDrop) maxDrop = drop;
    }

    const deskPixels = drops.length;
    let shadowPixels = 0;
    let penumbraPixels = 0;

    for (const drop of drops) {
      if (drop > 8) shadowPixels++;
      if (drop > maxDrop * 0.2 && drop <= maxDrop * 0.7) penumbraPixels++;
    }

    const share = shadowPixels / Math.max(1, deskPixels);
    const penumbraShare = penumbraPixels / Math.max(1, shadowPixels + penumbraPixels);

    return {
      ok: deskPixels > 1000 && share > 0.05 && maxDrop > 8 && penumbraShare > 0.08,
      shadowPixels,
      deskPixels,
      maxDrop,
      penumbraPixels,
      penumbraShare,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    scene.background = previousBackground;
    scene.fog = previousFog;
    if (cube) cube.visible = cubeVisible;
    if (desk) desk.visible = deskVisible;
  }
}

export interface HighlightCheck {
  ok: boolean;
  /** 轮廓光改变的像素数，这样着色器编译静默失败也能被发现。 */
  changedPixels: number;
  /** 贴纸发光的独立块数；一层的块数恰好为九。 */
  litPieces: number;
}

/**
 * 断言悬停轮廓光能到达帧缓冲，并且只覆盖一层。
 *
 * 自定义着色器有两种类型检查器抓不到的失效方式：注入的 GLSL 无法编译
 * （three 会在控制台打印日志，而材质会悄悄退化为不带该效果的渲染），或者
 * 虽然编译成功但 uniform 始终为零。在同一相机下对比关闭与开启该提示的画面
 * 可以同时捕获这两种情况，而逐块记录则能捕获把光照分配到错误块的遮罩。
 */
export interface HighlightView {
  clearHighlight(): void;
  update(deltaSeconds: number): void;
  highlightAmounts(): { cubieIndex: number; amount: number }[];
}

export function checkHighlightVisible(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  view: HighlightView,
  applyHighlight: () => void,
  expectedPieces = 9,
): HighlightCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  // 淡入淡出由渲染循环驱动，而检查占用帧期间渲染循环并未运行；
  // 因此直接推进它，使结果不依赖时机。
  const settle = () => {
    for (let i = 0; i < 60; i++) view.update(0.05);
  };

  try {
    view.clearHighlight();
    settle();
    const before = grab();

    applyHighlight();
    settle();
    const after = grab();

    let changedPixels = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (difference(before, after, i) > 6) changedPixels++;
    }

    const lit = new Set<number>();
    for (const entry of view.highlightAmounts()) {
      if (entry.amount > 0.5) lit.add(entry.cubieIndex);
    }

    return {
      ok: changedPixels > 300 && lit.size === expectedPieces,
      changedPixels,
      litPieces: lit.size,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    view.clearHighlight();
    settle();
  }
}

export interface BakedAoCheck {
  ok: boolean;
  /** 将烘焙场拉平为 1（无遮蔽）后渲染时产生的暗化像素数。 */
  darkenedPixels: number;
  /** 反而变亮的像素数；遮蔽场只可能让画面变暗。 */
  brightenedPixels: number;
  /** 0..255 范围内的最大压暗值。 */
  maxDarkening: number;
  /** 场景中带有 `aBakeAo` 属性的本体网格数量。 */
  bodies: number;
}

/**
 * 断言烘焙的环境光遮蔽能到达帧缓冲，并且只会让画面变暗。
 *
 * 该场在注入的 GLSL（`scene/bakeAo.ts`）中读取，因此属性名写错或注入代码
 * 静默编译失败都会让画面毫无变化 —— 类型检查器和代码审查都看不出来。
 * 将每个 `aBakeAo` 顶点拉平为 1（无遮蔽）后渲染同一帧并做差可以同时捕获这两种
 * 情况，而差值的正负则能捕获被写入光照模型错误通道的属性。
 */
export function checkBakedAo(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  minBodies = 26,
): BakedAoCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const grab = (): Uint8Array => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  const baked: { attribute: THREE.BufferAttribute; values: Float32Array }[] = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const attribute = mesh.geometry.getAttribute('aBakeAo') as THREE.BufferAttribute | undefined;
    if (!attribute) return;
    baked.push({ attribute, values: Float32Array.from(attribute.array as Float32Array) });
  });

  try {
    const withAo = grab();
    for (const { attribute } of baked) {
      (attribute.array as Float32Array).fill(1);
      attribute.needsUpdate = true;
    }
    const withoutAo = grab();

    let darkenedPixels = 0;
    let brightenedPixels = 0;
    let maxDarkening = 0;
    for (let i = 0; i < withAo.length; i += 4) {
      const drop = luminance(withoutAo, i) - luminance(withAo, i);
      if (drop > 2) darkenedPixels++;
      else if (drop < -2) brightenedPixels++;
      if (drop > maxDarkening) maxDarkening = drop;
    }

    return {
      // 一个 3x3 的 CubeView 有 26 个块本体；4x4 有 56 个。
      ok: baked.length >= minBodies && darkenedPixels > 500 && brightenedPixels === 0,
      darkenedPixels,
      brightenedPixels,
      maxDarkening,
      bodies: baked.length,
    };
  } finally {
    for (const { attribute, values } of baked) {
      (attribute.array as Float32Array).set(values);
      attribute.needsUpdate = true;
    }
    renderer.setRenderTarget(null);
    target.dispose();
  }
}

export interface CompareSplitCheck {
  ok: boolean;
  leftStickerPixels: number;
  rightStickerPixels: number;
}

/**
 * 通过真正的后处理管线渲染对比分割画面，并断言左右两半仍然都有贴纸颜色的像素。
 *
 * 它防范的回归：three 的阴影贴图通道结束时，会清除 GL 裁剪测试并恢复当前绑定
 * 渲染目标自身的视口。因此，如果只依赖渲染器级别的视口状态把两半画进 HDR
 * 目标，那么每当阴影被刷新时，左半部分就会丢失，而对比逻辑本身仍会报告两侧
 * 都已还原。
 */
export function checkCompareSplit(
  renderer: THREE.WebGLRenderer,
  postfx: import('../src/scene/postfx.ts').PostFx,
  renderComparison: (
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ) => void,
): CompareSplitCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  try {
    postfx.setForcedSize(width, height);
    renderer.shadowMap.needsUpdate = true;
    postfx.render(
      camera,
      (r, cam, w, h) => renderComparison(r, cam, w, h),
      { outputTarget: target, overrides: { ao: false, reflection: false } },
    );
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);

    let left = 0;
    let right = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r = pixels[i] / 255;
        const g = pixels[i + 1] / 255;
        const b = pixels[i + 2] / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max < 0.42 || max - min < 0.34) continue;
        if (x < width / 2) left++;
        else right++;
      }
    }
    return {
      ok: left > 200 && right > 200 && Math.abs(left - right) <= Math.max(left, right) * 0.25,
      leftStickerPixels: left,
      rightStickerPixels: right,
    };
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    postfx.setForcedSize(null, null);
  }
}

export interface PostFxCheck {
  ok: boolean;
  /** 相比关闭 bloom，被 bloom 提亮以及发生任何变化的像素数。 */
  bloomBrightened: number;
  bloomChanged: number;
  /** 被 AO 压暗的像素数；遮蔽因子绝不能让画面变亮。 */
  aoDarkened: number;
  aoBrightened: number;
  aoMaxDarkening: number;
  /** 相比关闭 FXAA，边缘上发生变化的像素数。 */
  fxaaChanged: number;
  /** 平面反射在桌面上改变或提亮的像素数。 */
  reflectionChanged: number;
  reflectionBrightened: number;
  /** 在切换桌面时，没有任何不透明/半透明表面却仍随桌面变化而变化的背景像素数。 */
  backdropSeamPixels: number;
  /** 被用于检查背景接缝的、没有任何表面贡献的像素数。 */
  backdropCleanPixels: number;
}

/**
 * 断言每一个后处理通道都能到达帧缓冲，并且方向（正负号）正确。
 *
 * 后处理链由注入的 GLSL 和多通道管线组成：着色器静默编译失败、纹理绑定错误、
 * 漏掉渲染目标切换，或者 AO 纹理从未上传，都会产生一帧看似正常但效果缺失的
 * 画面。在同一个固定相机下，通过真正的 `PostFx` 管线每次只开启一个开关并
 * 比较像素，就能捕获上述每一种情况。固定相机画面中是位于桌面上的魔方，
 * 因此 bloom、接缝 AO 和桌面反射都有作用对象。
 */
export function checkPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  postfx: import('../src/scene/postfx.ts').PostFx,
): PostFxCheck {
  const width = 320;
  const height = 200;
  const target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
  const camera = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 60);
  camera.position.set(5.0, 4.25, 6.35);
  camera.lookAt(0, -0.42, 0);
  camera.updateMatrixWorld();

  const pixels = new Uint8Array(width * height * 4);
  const drawScene = (r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera): void => {
    r.render(scene, cam);
  };
  const grab = (overrides: import('../src/scene/postfx.ts').PostRenderOverrides): Uint8Array => {
    postfx.setForcedSize(width, height);
    postfx.render(camera, drawScene, { outputTarget: target, overrides });
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };
  const desktop = scene.getObjectByName('desktop');
  const desktopWasVisible = desktop?.visible ?? true;
  const grabDirect = (): Uint8Array => {
    postfx.setBypass(true);
    postfx.setForcedSize(width, height);
    postfx.render(camera, drawScene, { outputTarget: target });
    postfx.setBypass(false);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    return Uint8Array.from(pixels);
  };

  try {
    renderer.shadowMap.needsUpdate = true;
    const plain = grab({ ao: false, bloom: false, fxaa: false, reflection: false });

    const bloomOn = grab({ ao: false, bloom: true, fxaa: false, reflection: false });
    let bloomBrightened = 0;
    let bloomChanged = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const diff = luminance(bloomOn, i) - luminance(plain, i);
      if (diff > 1.5) bloomBrightened++;
      if (Math.abs(diff) > 1.5) bloomChanged++;
    }

    const aoOn = grab({ ao: true, bloom: false, fxaa: false, reflection: false });
    let aoDarkened = 0;
    let aoBrightened = 0;
    let aoMaxDarkening = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const drop = luminance(plain, i) - luminance(aoOn, i);
      if (drop > 2) aoDarkened++;
      else if (drop < -2) aoBrightened++;
      if (drop > aoMaxDarkening) aoMaxDarkening = drop;
    }

    const fxaaOn = grab({ ao: false, bloom: false, fxaa: true, reflection: false });
    let fxaaChanged = 0;
    for (let i = 0; i < plain.length; i += 4) {
      if (difference(fxaaOn, plain, i) > 6) fxaaChanged++;
    }

    const reflectionOn = grab({ ao: false, bloom: false, fxaa: false, reflection: true });
    let reflectionChanged = 0;
    let reflectionBrightened = 0;
    for (let i = 0; i < plain.length; i += 4) {
      const diff = luminance(reflectionOn, i) - luminance(plain, i);
      if (Math.abs(diff) > 1.5) reflectionChanged++;
      if (diff > 1.5) reflectionBrightened++;
    }

    // 无论是否绘制完全淡出的桌面部分，背景都必须保持逐字节一致：
    // 合成时会直接采样背景本身，而不是让桌面 alpha = 0 的深度写入把那些像素
    // 送进 ACES。
    let backdropCleanPixels = 0;
    let backdropSeamPixels = 0;
    if (desktop) {
      desktop.visible = false;
      const deskOffDirect = grabDirect();
      desktop.visible = true;
      const deskOnDirect = grabDirect();
      const deskPixels = new Uint8Array(width * height);
      for (let i = 0; i < plain.length; i += 4) {
        if (difference(deskOnDirect, deskOffDirect, i) > 0) deskPixels[i >> 2] = 1;
      }

      desktop.visible = false;
      const deskOffPost = grab({ ao: false, bloom: false, fxaa: false, reflection: false });
      desktop.visible = true;
      const deskOnPost = grab({ ao: false, bloom: false, fxaa: false, reflection: false });
      for (let i = 0; i < plain.length; i += 4) {
        if (deskPixels[i >> 2]) continue;
        backdropCleanPixels++;
        if (difference(deskOnPost, deskOffPost, i) > 1) backdropSeamPixels++;
      }
    }

    return {
      ok:
        bloomBrightened > 50 &&
        bloomChanged > 100 &&
        aoDarkened > 50 &&
        aoBrightened === 0 &&
        aoMaxDarkening > 3 &&
        fxaaChanged > 20 &&
        reflectionChanged > 50 &&
        reflectionBrightened > 20 &&
        backdropCleanPixels > 1000 &&
        backdropSeamPixels === 0,
      bloomBrightened,
      bloomChanged,
      aoDarkened,
      aoBrightened,
      aoMaxDarkening,
      fxaaChanged,
      reflectionChanged,
      reflectionBrightened,
      backdropSeamPixels,
      backdropCleanPixels,
    };
  } finally {
    if (desktop) desktop.visible = desktopWasVisible;
    renderer.setRenderTarget(null);
    target.dispose();
    postfx.setForcedSize(null, null);
  }
}
