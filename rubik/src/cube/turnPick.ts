/**
 * 把贴纸上的拖动转换为面转动。
 *
 * 纯几何逻辑，不依赖 DOM 和 three.js，因此可在 Node 中测试。
 *
 * 拖动贴纸始终转动该贴纸所属的层，因此旋转轴就是贴纸的外法线 `n`；
 * 拖动只决定转动方向。使用 `n`（而不是 `n x drag`）也能避免一次拖动在用户并未抓取的情况下悄悄选中其他层。
 */
import {
  FACE_AXIS,
  FACES,
  STICKER_NORMALS,
  type CubeState,
  type CubieState,
  type Face,
  type Move,
} from './CubeState.ts';
import { matVec, type Mat3, type Vec3 } from './math.ts';

export interface DragTurn {
  move: Move;
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  /** 面上单位拖动方向（世界坐标）。 */
  direction: Vec3;
  /**
   * 拖动方向与正向转动（从外部看为逆时针）赋予抓取点的运动方向之间的
   * 带符号余弦值。接近零时拖动近似径向，转动方向不可信；调用方据此
   * 等待更明确的采样，而不是根据噪声触发。
   */
  alignment: number;
}

/** 叉积 */
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
/** 点积 */
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
/** 归一化 */
function normalize(v: Vec3): Vec3 | null {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length < 1e-9) return null;
  return [v[0] / length, v[1] / length, v[2] / length];
}

export function faceForLayer(axis: 0 | 1 | 2, layer: 1 | -1): Face | null {
  for (const face of FACES) {
    const info = FACE_AXIS[face];
    if (info.axis === axis && info.layer === layer) return face;
  }
  return null;
}

/** 贴纸所属切片的轴和侧。 */
export interface StickerLayer {
  axis: 0 | 1 | 2;
  layer: 1 | -1;
}

/**
 * 仅根据贴纸的世界法线求出旋转时会移动该贴纸的层（拖动方向不参与判断）。
 *
 * 悬停高亮和 `resolveDragTurn` 都经过这里，因此光标所示的层与拖动实际
 * 转动的层在设计上保持一致。
 */
export function layerOfSticker(rot: Mat3, localNormal: Vec3): StickerLayer | null {
  const normal = matVec(rot, localNormal);

  let axis: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normal[i]) > Math.abs(normal[axis])) axis = i as 0 | 1 | 2;
  }

  const value = normal[axis];
  if (Math.abs(value) < 0.5) return null;
  return { axis, layer: value > 0 ? 1 : -1 };
}

/**
 * 拖动方向符号可信所需的最小面内离轴距离。
 *
 * 面中心恰好位于旋转轴上，因此该点绕此轴旋转的速度为零，符号将完全是
 * 噪声。`effectiveGrabPoint` 会在这种情况下替换为附近的点。
 */
export const MIN_GRAB_RADIUS = 0.3;

/** 单个小块边长的一半；命中块体时命中点会落在这个距离上。 */
const PIECE_HALF = 0.5;

/**
 * 指针实际所在的 `cubie` 贴纸，用于命中塑料块体（黑色缝隙以及两块贴纸
 * 之间的圆角边缘）的情况。
 *
 * 使用小块自身的坐标系，因此“最近的面”指的是表面点所在的面，而不是恰好
 * 朝向相机的面：U 面上两块之间的缝隙必须解析为 U，即使 F 面或 R 面更正对
 * 镜头。仍然要求贴纸可见，因此命中块体时绝不会选中该块背面的贴纸。
 */
export function nearestSticker(
  cubie: CubieState,
  hitPoint: Vec3,
  rayDir: Vec3,
  center: Vec3 = cubie.pos,
): Vec3 | null {
  // 世界坐标 -> 小块坐标系；`rot` 是正交矩阵，其逆等于转置。
  // `center` 是小块实际绘制的位置（爆炸视图会将其移出逻辑槽位），
  // 因此偏移必须相对视觉中心计算。
  const rel: Vec3 = [
    hitPoint[0] - center[0],
    hitPoint[1] - center[1],
    hitPoint[2] - center[2],
  ];
  const local: Vec3 = [
    cubie.rot[0] * rel[0] + cubie.rot[3] * rel[1] + cubie.rot[6] * rel[2],
    cubie.rot[1] * rel[0] + cubie.rot[4] * rel[1] + cubie.rot[7] * rel[2],
    cubie.rot[2] * rel[0] + cubie.rot[5] * rel[1] + cubie.rot[8] * rel[2],
  ];

  let best: Vec3 | null = null;
  let bestScore = Infinity;

  for (const normal of STICKER_NORMALS) {
    // 只考虑该小块本身就带有贴纸的面。
    if (dot(normal, cubie.home) !== 1) continue;

    const facing = -dot(matVec(cubie.rot, normal), rayDir);
    if (facing <= 0.05) continue;

    // 表面点到该贴纸平面的距离。负向和正向偏差同样意味着离开平面，
    // 因此取绝对值。
    const offset = Math.abs(dot(local, normal) - PIECE_HALF);
    const score = offset - facing * 0.02;
    if (score < bestScore) {
      bestScore = score;
      best = normal;
    }
  }

  return best;
}

/**
 * 传给 `resolveDragTurn` 用于符号判断的点。
 *
 * 面中心位于旋转轴上，此处转动符号未定义，因此 `dragTurn` 会用
 * `classifyDragSign` 和 `resolveCentreGrab` 单独处理这类抓取，而不是
 * 假装几何能给出答案。
 */

/** 抓取点位于旋转轴上（中心贴纸）时返回 true。 */
export function isOnAxis(normal: Vec3, point: Vec3): boolean {
  const along = dot(point, normal);
  const radial: Vec3 = [
    point[0] - normal[0] * along,
    point[1] - normal[1] * along,
    point[2] - normal[2] * along,
  ];
  return Math.hypot(radial[0], radial[1], radial[2]) < MIN_GRAB_RADIUS;
}

/**
 * 面平面内的两个正交轴，用于读取中心抓取。
 *
 * `toward` 指向相机（投影到平面内），`side` 是它的伴随轴，在通常看到的
 * 面中该轴指向屏幕右侧。仅当相机方向与相机上方向在平面内都没有可用分量
 * 时返回 null。
 */
export function facePlaneBasis(
  normal: Vec3,
  toCamera: Vec3,
  cameraUp: Vec3,
): { toward: Vec3; side: Vec3 } | null {
  const inPlane = (v: Vec3): Vec3 | null =>
    normalize([
      v[0] - normal[0] * dot(v, normal),
      v[1] - normal[1] * dot(v, normal),
      v[2] - normal[2] * dot(v, normal),
    ]);

  const toward = inPlane(toCamera) ?? inPlane(cameraUp);
  if (!toward) return null;

  const side = normalize(cross(normal, toward));
  if (!side) return null;

  return { toward, side };
}

/**
 * 从屏幕空间拖动读取旋转轴上抓取的转动符号。
 *
 * 两个参数分别是 `toward` 和 `side` 的*像素*投影，因此比较发生在抓取
 * 瞬间固定的基中。这一点很重要：如果改为通过投影变换映射指针，世界方向
 * 会随拖动变长而旋转，导致同一手势在不同拖动长度下得到相反结果
 * （在 R 面上观察到过）。
 *
 * 拖动沿哪个轴移动更多就由哪个轴决定符号；因此方向相反的拖动总会得到
 * 相反的符号。
 */
export function classifyDragSign(
  drag: readonly [number, number],
  towardScreen: readonly [number, number],
  sideScreen: readonly [number, number],
): 1 | -1 {
  const along = (axis: readonly [number, number]): number => {
    const lengthSq = axis[0] * axis[0] + axis[1] * axis[1];
    // 轴长约为每单位不到一个像素时，透视缩短太严重，无法读取。
    if (lengthSq < 1) return 0;
    return (drag[0] * axis[0] + drag[1] * axis[1]) / lengthSq;
  };

  const toward = along(towardScreen);
  const side = along(sideScreen);
  const value = Math.abs(toward) >= Math.abs(side) ? toward : side;
  return value >= 0 ? 1 : -1;
}

/** 中心抓取产生的转动，符号由屏幕读取。 */
export interface CentreTurn {
  move: Move;
  axis: 0 | 1 | 2;
  layer: 1 | -1;
  sign: 1 | -1;
}

/**
 * 为旋转轴上的抓取构造转动。
 *
 * 层与其他抓取一样完全由贴纸法线决定；只有方向取自屏幕。正号对应
 * `resolveDragTurn` 所称的正向分支（从外部看为逆时针），因此中心抓取与
 * 边缘抓取遵循同一约定。
 */
export function resolveCentreGrab(
  rot: Mat3,
  localNormal: Vec3,
  sign: 1 | -1,
): CentreTurn | null {
  const normal = matVec(rot, localNormal);

  let axis: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) {
    if (Math.abs(normal[i]) > Math.abs(normal[axis])) axis = i as 0 | 1 | 2;
  }
  const value = normal[axis];
  if (Math.abs(value) < 0.5) return null;

  const layer: 1 | -1 = value > 0 ? 1 : -1;
  const face = faceForLayer(axis, layer);
  if (!face) return null;

  return {
    move: { face, turns: sign > 0 ? 3 : 1 },
    axis,
    layer,
    sign,
  };
}

/**
 * @param cubieIndex 被抓取小块在 `state.cubies` 中的索引
 * @param localNormal 小块自身坐标系中的贴纸法线
 * @param hitPoint    世界坐标中的抓取点（魔方位于原点）
 * @param dragDir     世界坐标中的拖动方向，无需单位长度
 */
export function resolveDragTurn(
  state: CubeState,
  cubieIndex: number,
  localNormal: Vec3,
  hitPoint: Vec3,
  dragDir: Vec3,
): DragTurn | null {
  const cubie = state.cubies[cubieIndex];
  if (!cubie) return null;

  const normal = matVec(cubie.rot, localNormal);
  const direction = normalize(dragDir);
  if (!direction) return null;

  // 贴纸的外法线沿坐标轴方向；它同时给出旋转轴以及该层位于轴的正侧
  // 还是负侧。与悬停提示共用，确保“光标所示的层”和“拖动转动的层”
  // 不会产生偏差。
  const layerInfo = layerOfSticker(cubie.rot, localNormal);
  if (!layerInfo) return null;
  const { axis, layer } = layerInfo;

  // 到旋转轴（沿 `normal` 穿过原点的直线）的距离。
  // 太近时下面的符号只会是噪声，而非用户意图。
  const along = dot(hitPoint, normal);
  const radial: Vec3 = [
    hitPoint[0] - normal[0] * along,
    hitPoint[1] - normal[1] * along,
    hitPoint[2] - normal[2] * along,
  ];
  if (Math.hypot(radial[0], radial[1], radial[2]) < MIN_GRAB_RADIUS) return null;

  // 在绕外法线的正向（从外部看为逆时针）旋转下，位于 `p` 的点沿 `n x p` 运动。
  const velocity = cross(normal, hitPoint);
  const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);
  if (speed < 1e-6) return null;

  // 从面中心直接向外拖动是沿半径方向而非切向：
  // 该点在任何旋转下都无法沿此方向移动，因此宁可拒绝也不猜测。
  // 阈值约为 9° 的圆锥。
  const alignment = dot(velocity, direction) / speed;
  if (Math.abs(alignment) < 0.15) return null;

  const angle = alignment > 0 ? 90 : -90;

  // 角度和层都是相对于外法线表达的，因此
  // `applyTurn` 的约定（绕正轴 -90 * turns * layer）可化简为下面的式子。
  const turns = (((-angle / 90) % 4) + 4) % 4;
  if (turns === 0) return null;

  const face = faceForLayer(axis, layer);
  if (!face) return null;

  return {
    move: { face, turns: turns as 1 | 2 | 3 },
    axis,
    layer,
    direction,
    alignment,
  };
}
