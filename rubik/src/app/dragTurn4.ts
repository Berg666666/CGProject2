/**
 * 4x4 魔方的拖动切片指针绑定——即 n = 4 的通用 N×N 绑定
 * （`dragTurnN.ts`）。偶数阶魔方不存在固定的面中心，
 * 因此奇数阶的中心回退根本不会被走到。
 */
export {
  bindDragTurnN as bindDragTurn4,
  type DragTurnNConfig as DragTurn4Config,
} from './dragTurnN.ts';