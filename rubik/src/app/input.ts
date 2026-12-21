/**
 * 将键盘绑定到应用命令。
 *
 * 映射本身位于 `keymap.ts`（纯函数并做了单元测试）；本模块只负责 DOM 监听器。
 */
import type { Face, Move } from '../cube/CubeState.ts';
import { shouldMerge, resolveKey, type KeyAction } from './keymap.ts';

export interface InputHandlers {
  /**
   * 一次面按键。当同一面在双击窗口内再次按下时 `merge` 为 true，
   * 即本次按压应完成 180° 转动，而不是开始第二次 90° 转动。
   */
  onMove(move: Move, merge: boolean): void;
  onPlayPause(): void;
  /** `R`：新的随机打乱。 */
  onScramble(): void;
  /** `F`：回到已复原的魔方。 */
  onReset(): void;
  onStep(delta: number): void;
  onSeekEdge(edge: 'start' | 'end'): void;
  onSpeed(delta: 1 | -1): void;
  onCycleView(): void;
  onToggleHelp(): void;
  /** Escape：退出对比模式，或暂停正在进行的重放。 */
  onEscape(): void;
  onSolve(): void;
  onCompare(): void;
  onExplode(): void;
}

/**
 * 双击手势的状态。
 *
 * 放在一个小的纯辅助结构中，以便重置规则无需 DOM 就能测试：
 * 任何非转动命令（打乱、重置、求解……）都必须中断该手势，
 * 否则在命令前后按下的同一个面可能合并成半圈转动——
 * 而且在打乱之后，动画器队列已经包含一些转动，合并路径会扩展这些转动，
 * 而不是转动用户指定的层。
 */
export interface TapState {
  face: Face | null;
  at: number;
}

export function createTapState(): TapState {
  return { face: null, at: 0 };
}

/** 推进手势状态；返回 `action` 是否完成一次 180° 转动。 */
export function nextMerge(tap: TapState, action: KeyAction, now: number): boolean {
  if (action.type !== 'turn') {
    tap.face = null;
    tap.at = 0;
    return false;
  }

  const merge = shouldMerge(tap.face, tap.at, action.move, now);
  tap.face = action.move.turns === 1 ? action.move.face : null;
  tap.at = now;
  return merge;
}

/** 绑定键盘快捷键。返回解绑函数。 */
export function bindKeyboard(handlers: InputHandlers): () => void {
  const tap = createTapState();

  const run = (action: KeyAction): void => {
    const merge = nextMerge(tap, action, performance.now());
    switch (action.type) {
      case 'turn': {
        handlers.onMove(action.move, merge);
        return;
      }

      case 'playPause':
        handlers.onPlayPause();
        return;

      case 'scramble':
        handlers.onScramble();
        return;

      case 'reset':
        handlers.onReset();
        return;

      case 'step':
        handlers.onStep(action.delta);
        return;

      case 'seekEdge':
        handlers.onSeekEdge(action.edge);
        return;

      case 'speed':
        handlers.onSpeed(action.delta);
        return;

      case 'cycleView':
        handlers.onCycleView();
        return;

      case 'toggleHelp':
        handlers.onToggleHelp();
        return;

      case 'explode':
        handlers.onExplode();
        return;

      case 'solve':
        handlers.onSolve();
        return;

      case 'compare':
        handlers.onCompare();
        return;

      case 'escape':
        handlers.onEscape();
        return;

      default:
        return;
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const action = resolveKey(event);
    if (action.type === 'none') return;

    // Escape 有意不取消默认行为：如果下拉框的菜单正打开，
    // 浏览器仍应关闭它，而应用并不依赖这一点。其他所有动作都会被占用，
    // 这正是阻止 Ctrl+R 刷新页面的原因。
    if (action.type !== 'escape') event.preventDefault();
    run(action);
  };

  window.addEventListener('keydown', onKeyDown);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
  };
}
