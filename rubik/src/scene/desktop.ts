/**
 * 魔方悬浮在其上方的虚拟桌面。
 *
 * 它取代了原先不可见的 `ShadowMaterial` 接影面：现在阴影落在一块肉眼看上去
 * 就像桌面的表面上。以下三个细节让它做到这一点，同时不影响应用的其他部分：
 *
 *   - 只渲染 `FrontSide`。从桌面下方环绕观察时看到的是魔方，而不是平面的
 *     背面；这与过去透明接影面的效果一致，也能保证 D 面清晰可读。
 *   - 柔边矩形 `alphaMap` 让边界渐隐到背景中，因此桌面板既不会出现生硬的
 *     边缘，也不会与雾效之间露出可见接缝。
 *   - `userData.hideInRenderCheck` 会把它标记给离屏面检查；该检查只需要魔方
 *     本身，否则色相分类器会采样到桌面。
 */
import * as THREE from 'three';
import { injectScreenAo } from './screenAo.ts';
import { injectPlanarReflection } from './planarReflection.ts';

/**
 * 桌面的高度。
 *
 * 特意放在远低于魔方的位置：最低的贴纸位于 -1.48，因此约 1.6 个单位
 * （半个魔方）的间隙会呈现出“悬浮”感。这个间隙也让阴影有了意义——在方向
 * 主光照射下，阴影投射到桌面上，它与魔方之间的偏移就是“魔方没有支撑”的
 * 视觉提示。
 */
export const DESKTOP_Y = -3.1;

export interface Desktop {
  /** 属于桌面的所有对象，便于调试视图将其隐藏。 */
  group: THREE.Group;
  /** 桌面本身，也是唯一接收阴影的对象。 */
  surface: THREE.Mesh;
  /** 保留下来，以便在首次编译前安装后处理钩子。 */
  material: THREE.MeshPhysicalMaterial;
}

/**
 * 柔边矩形遮罩，用作 `alphaMap`。
 *
 * `alphaMap` 读取的是*绿色通道*，因此遮罩必须是一张灰度渐变图，而不是在透明
 * 背景上画白色。将四条线性渐变相乘：中间为白色，每条边界为黑色。四个角会被
 * 压暗两次，正好让桌面板在不额外使用模糊滤镜的情况下呈现出圆角外观。
 *
 * 径向遮罩是最直观的第一选择，但它会把桌面变成一滩圆形的光；带柔边的矩形
 * 看起来仍然更像一张桌子。
 */
function createFadeTexture(size = 512, margin = 0.16): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d')!;
  const edge = Math.round(size * margin);

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);

  // 在整个画布上叠加四条单轴渐变：每条渐变都将中间填成白色，只压暗自己的
  // 那条边界。Canvas 渐变会钳制超出端点的范围，因此每边只需一次 fillRect。
  ctx.globalCompositeOperation = 'multiply';
  const ramps: [number, number, number, number][] = [
    [0, 0, 0, edge],                    // 上
    [0, size, 0, size - edge],          // 下
    [0, 0, edge, 0],                    // 左
    [size, 0, size - edge, 0],          // 右
  ];
  for (const [x0, y0, x1, y1] of ramps) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(0.45, '#595959');
    gradient.addColorStop(1, '#fff');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }

  ctx.globalCompositeOperation = 'source-over';

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function createDesktop(scene: THREE.Scene): Desktop {
  const group = new THREE.Group();
  group.name = 'desktop';

  // 哑光石板色，而不是有光泽的深色塑料：阴影只能减去表面实际接收到的光，
  // 因此如果表面亮度主要来自清漆层/环境镜面反射，阴影几乎看不出来（实测只
  // 暗 10/255）。关闭清漆层的漫反射中间调能让同一片阴影暗 40/255，这正是
  // 在魔方下方放一张桌面的意义。
  const material = new THREE.MeshPhysicalMaterial({
    color: 0x525c70,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.14,
    transparent: true,
    alphaMap: createFadeTexture(),
    // 仅渲染正面：从桌面下方看过去桌面根本不存在，
    // 因此魔方底面仍然可见，而不会被一个平面遮住。
    side: THREE.FrontSide,
  });

  // 屏幕空间 AO（仅作用于间接光）以及可选的平面反射。
  // 除非 postfx.ts 正在绘制主场景，否则两个 uniform 都保持为零，
  // 这样直接渲染和像素检查看到的仍是原始材质。
  material.onBeforeCompile = (shader) => {
    injectScreenAo(shader);
    injectPlanarReflection(shader);
  };
  material.customProgramCacheKey = () => 'desktop-ao-reflection';

  // 宽 20 个单位：大到足以让阴影（偏移最多约 4 个单位）落在实心桌面上，
  // 又小到让桌面板边缘保持在画面内，因此看起来仍像一张桌子，而不是
  // 无限延伸的地板。
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), material);
  surface.name = 'desktop:surface';
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = DESKTOP_Y;
  surface.receiveShadow = true;
  surface.userData.hideInRenderCheck = true;
  group.add(surface);

  scene.add(group);
  return { group, surface, material };
}
