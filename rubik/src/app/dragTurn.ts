/**
 * 拖动贴纸以转动其所在层。
 *
 * 左键保留给魔方：拖动贴纸会转动对应层，拖动其他任何位置则不做任何事。
 * 视角通过右键环绕（由 `createControls` 设置），因此两种手势不会相互冲突。
 *
 * 以下规则让手势保持可预期：
 *
 *   - 最近的表面优先。光线最先击中的对象（贴纸*或*塑料本体）决定所选小块；
 *     不允许光线穿过魔方落到背面的贴纸上，而且按在黑色缝隙上时，
 *     仍会转动它所在的表面。
 *   - 拖动方向是指针在贴纸自身平面内的运动，通过将指针光线与该平面求交得到。
 *     如果改为投影相机坐标轴，当表面以陡峭角度被观察时方向就会偏斜，
 *     而这恰恰是顺时针/逆时针判断错误最明显的情形。
 *   - 只有切向分量足够明确时才会触发一次采样。当符号仍属噪声时手势会保持
 *     存活，这样两个方向都能得到解析，而不会有一个方向悄无声息地什么都不做。
 *   - 当几何完全给不出答案时（按在旋转轴上，或拖动沿半径直直向外），
 *     改为在抓取时固定的基底中从屏幕读取符号，这样往回拖会反转转动，
 *     而不是重复同一转动。
 *
 * pointerdown 监听器挂在 `window` 的捕获阶段：它必须在 OrbitControls
 * 自己的 canvas 监听器之前运行，否则同一次按下就会开始环绕旋转，
 * 转动层的时候相机会跟着摆动。
 */
import * as THREE from 'three';
import type { CubeState, Move } from '../cube/CubeState.ts';
import { EXPLODE_SPREAD, type CubeView } from '../cube/CubeView.ts';
import { matVec, type Vec3 } from '../cube/math.ts';
import {
  classifyDragSign,
  facePlaneBasis,
  isOnAxis,
  nearestSticker,
  resolveCentreGrab,
  resolveDragTurn,
} from '../cube/turnPick.ts';

const THRESHOLD_PX = 12;
const HOVER_RECHECK_PX = 6;
/** 12 px 的采样若如此倾斜，就主要是径向分量：等待更清晰的采样。 */
const DECISIVE_ALIGNMENT = 0.45;

export interface DragTurnConfig {
  element: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  /** OrbitControls 只需要其 `enabled` 标志，因此不在这里导入。 */
  controls: { enabled: boolean };
  state: CubeState;
  view: CubeView;
  onMove: (move: Move) => void;
  /** 正在播放解法或求解器忙时为 true。 */
  blocked: () => boolean;
  /**
   * 指针下的贴纸（光线未击中魔方时为 null），用于悬停提示。
   * 仅对鼠标指针触发，且在阻塞状态下从不触发。
   */
  onHover?: (pick: { cubieIndex: number; localNormal: Vec3 } | null) => void;
}

interface Grab {
  pointerId: number;
  /** 触摸指针需要更大的容差，避免一次轻点变成转动。 */
  thresholdPx: number;
  startX: number;
  startY: number;
  cubieIndex: number;
  localNormal: Vec3;
  point: THREE.Vector3;
  /**
   * 表面平面坐标轴的像素投影（`toward` 指向相机，另一个与其配对），
   * 在抓取时固定。仅在抓取点落在旋转轴上、几何无法判断方向时使用。
   */
  screenBasis: { toward: [number, number]; side: [number, number] } | null;
}

export function bindDragTurn(config: DragTurnConfig): () => void {
  const { element, camera, state, view } = config;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  let grab: Grab | null = null;
  let controlsWereEnabled = true;
  let lastHoverX = Number.NaN;
  let lastHoverY = Number.NaN;

  /** 指针下被抓取的贴纸，光线未击中魔方时为 null。 */
  type Picked = Omit<Grab, 'pointerId' | 'thresholdPx'>;

  const pickAt = (clientX: number, clientY: number): Picked | null => {
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );

    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(view.group, true);

    // 最近的表面优先。继续沿列表往后查找会让光线穿过魔方，
    // 抓到背面的贴纸，这正是之前 U 面上的缝隙会转动 B 层的原因。
    const nearest = hits[0];
    if (!nearest) return null;

    const index = nearest.object.userData.cubieIndex;
    if (typeof index !== 'number') return null;

    const cubie = state.cubies[index];
    if (!cubie) return null;

    const explodeScale = 1 + view.explode * EXPLODE_SPREAD;
    const visualCenter: Vec3 = [
      cubie.pos[0] * explodeScale,
      cubie.pos[1] * explodeScale,
      cubie.pos[2] * explodeScale,
    ];
    const localNormal =
      (nearest.object.userData.localNormal as Vec3 | undefined) ??
      nearestSticker(
        cubie,
        [nearest.point.x, nearest.point.y, nearest.point.z],
        [raycaster.ray.direction.x, raycaster.ray.direction.y, raycaster.ray.direction.z],
        visualCenter,
      );
    if (!localNormal) return null;

    const point = nearest.point.clone();
    const world = matVec(cubie.rot, localNormal);
    const cameraUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const basis = facePlaneBasis(world, [
      camera.position.x - point.x,
      camera.position.y - point.y,
      camera.position.z - point.z,
    ], [cameraUp.x, cameraUp.y, cameraUp.z]);

    return {
      startX: clientX,
      startY: clientY,
      cubieIndex: index,
      localNormal,
      point,
      screenBasis: basis
        ? {
            toward: projectAxis(point, basis.toward),
            side: projectAxis(point, basis.side),
          }
        : null,
    };
  };

  /**
   * 沿世界坐标轴移动一个单位所产生的像素位移，使拖动可以在一个
   * 拖动过程中保持不变的基底中与表面自身的坐标轴比较。
   */
  const projectAxis = (origin: THREE.Vector3, axis: Vec3): [number, number] => {
    const rect = element.getBoundingClientRect();
    const from = origin.clone().project(camera);
    const to = origin
      .clone()
      .addScaledVector(new THREE.Vector3(axis[0], axis[1], axis[2]), 0.5)
      .project(camera);

    return [
      (to.x - from.x) * rect.width * 0.5,
      -(to.y - from.y) * rect.height * 0.5,
    ];
  };

  /** 被抓取贴纸的世界法线，根据实时状态重新计算。 */
  const grabNormal = (current: Grab): Vec3 | null => {
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;
    return matVec(cubie.rot, current.localNormal);
  };

  /**
   * 以被抓取贴纸所在平面表示的指针运动。
   *
   * 将指针光线与该平面求交，因此结果是指尖在表面上的精确世界位移。
   * 如果改为投影相机的右/上向量（之前的做法），在倾斜表面上它们之间的
   * 夹角会发生偏斜，从而恰好在最关键的场合翻转或模糊顺时针/逆时针判断。
   */
  const dragDirection = (current: Grab, clientX: number, clientY: number): Vec3 | null => {
    const n = grabNormal(current);
    if (!n) return null;

    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);

    const ray = raycaster.ray;
    const facing = ray.direction.dot(new THREE.Vector3(n[0], n[1], n[2]));
    // 几乎侧对视线：交点飞奔到无穷远，方向毫无意义。
    // 等待一个用户确实能看清的采样。
    if (Math.abs(facing) < 1e-3) return null;

    const toPlane = new THREE.Vector3(n[0], n[1], n[2]).dot(
      new THREE.Vector3().subVectors(current.point, ray.origin),
    );
    const distance = toPlane / facing;
    if (!Number.isFinite(distance) || distance <= 0) return null;

    const moved = ray.origin.clone().addScaledVector(ray.direction, distance).sub(current.point);
    if (moved.lengthSq() < 1e-9) return null;

    return [moved.x, moved.y, moved.z];
  };

  /** 中心/回退路径：由屏幕决定方向，由贴纸确定层。 */
  const screenMove = (current: Grab, clientX: number, clientY: number): Move | null => {
    if (!current.screenBasis) return null;
    const cubie = state.cubies[current.cubieIndex];
    if (!cubie) return null;

    const sign = classifyDragSign(
      [clientX - current.startX, clientY - current.startY],
      current.screenBasis.toward,
      current.screenBasis.side,
    );
    return resolveCentreGrab(cubie.rot, current.localNormal, sign)?.move ?? null;
  };

  /**
   * 将目前的手势转换为一步转动；符号仍未确定时返回 null。
   * `decisive` 要求明确的切向分量；释放路径传入 false，
   * 这样较长且主要为径向的拖动仍然能够提交。
   */
  const tryResolve = (
    current: Grab,
    clientX: number,
    clientY: number,
    decisive: boolean,
  ): Move | null => {
    const n = grabNormal(current);
    if (!n) return null;

    const hit: Vec3 = [current.point.x, current.point.y, current.point.z];

    // 中心贴纸位于旋转轴上；绕该轴旋转不会移动抓取点，
    // 因此几何无法给出答案，由屏幕来决定。
    if (isOnAxis(n, hit)) return screenMove(current, clientX, clientY);

    const direction = dragDirection(current, clientX, clientY);
    if (!direction) return null;

    const resolved = resolveDragTurn(state, current.cubieIndex, current.localNormal, hit, direction);
    if (!resolved) {
      // 对该表面而言拖动（几乎）是径向的，所以不仅中心处，
      // 几何在任何位置都无法选出方向。回退到屏幕读数，而不是丢弃手势：
      // 这保证了反向拖动不会悄无声息地什么都不做。
      return screenMove(current, clientX, clientY);
    }

    if (decisive) {
      const distance = Math.hypot(clientX - current.startX, clientY - current.startY);
      if (Math.abs(resolved.alignment) < DECISIVE_ALIGNMENT && distance < current.thresholdPx * 2.5) {
        return null;
      }
    }

    return resolved.move;
  };

  const release = () => {
    if (!grab) return;
    if (element.hasPointerCapture(grab.pointerId)) element.releasePointerCapture(grab.pointerId);
    grab = null;
    config.controls.enabled = controlsWereEnabled;
    element.style.cursor = '';
  };

  const onPointerDown = (event: PointerEvent) => {
    // 只有从 canvas 本身开始的按下方能转动层；HUD 和其他按钮上的点击不作处理。
    if (event.target !== element) return;

    // 第二根手指意味着“捏合/环绕”：放弃抓取层而不转动，
    // 让 pointerdown 到达 OrbitControls，避免双指手势被禁用的控件挡住。
    if (event.pointerType === 'touch' && grab && event.pointerId !== grab.pointerId) {
      release();
      return;
    }

    // 触摸魔方会把键盘交还回来：下拉框或速度滑块使用后会保留焦点，
    // 而获得焦点的控件会悄悄吞掉所有快捷键（空格、方向键、字母）。
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

    if (event.button !== 0 || !event.isPrimary || config.blocked()) return;
    if (grab) return;

    const picked = pickAt(event.clientX, event.clientY);
    if (!picked) return;

    // 在 OrbitControls 看到之前先占用该手势。
    event.stopPropagation();

    grab = {
      ...picked,
      pointerId: event.pointerId,
      thresholdPx: event.pointerType === 'touch' ? 18 : THRESHOLD_PX,
    };
    controlsWereEnabled = config.controls.enabled;
    config.controls.enabled = false;
    element.setPointerCapture(event.pointerId);
    element.style.cursor = 'grabbing';
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!grab) {
      // 悬停反馈：只有指针移动到足以可能改变结果时，才重新检查。
      if (event.pointerType !== 'mouse' || config.blocked()) {
        config.onHover?.(null);
        return;
      }
      const moved = Math.hypot(event.clientX - lastHoverX, event.clientY - lastHoverY);
      if (moved < HOVER_RECHECK_PX) return;
      lastHoverX = event.clientX;
      lastHoverY = event.clientY;
      const picked = pickAt(event.clientX, event.clientY);
      element.style.cursor = picked ? 'grab' : '';
      config.onHover?.(
        picked ? { cubieIndex: picked.cubieIndex, localNormal: picked.localNormal } : null,
      );
      return;
    }

    if (event.pointerId !== grab.pointerId) return;

    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    if (distance < grab.thresholdPx) return;

    const move = tryResolve(grab, event.clientX, event.clientY, true);
    if (!move) return;

    release();
    config.onMove(move);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!grab || event.pointerId !== grab.pointerId) return;

    // 指针在符号变得明确之前就停止了移动（缓慢且主要为径向的拖动）。
    // 按照最终位置所表示的结果提交，而不是丢弃手势：这样两个方向都能触发。
    const distance = Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY);
    const move = distance >= grab.thresholdPx ? tryResolve(grab, event.clientX, event.clientY, false) : null;

    release();
    if (move) config.onMove(move);
  };

  /** 被取消的指针（系统手势、丢失捕获）绝不能提交一次转动。 */
  const onPointerCancel = (event: PointerEvent) => {
    if (!grab || event.pointerId !== grab.pointerId) return;
    release();
  };

  const onPointerLeave = () => {
    if (!grab) element.style.cursor = '';
    config.onHover?.(null);
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerCancel);
  element.addEventListener('pointerleave', onPointerLeave);

  return () => {
    release();
    window.removeEventListener('pointerdown', onPointerDown, true);
    element.removeEventListener('pointermove', onPointerMove);
    element.removeEventListener('pointerup', onPointerUp);
    element.removeEventListener('pointercancel', onPointerCancel);
    element.removeEventListener('pointerleave', onPointerLeave);
  };
}
