/**
 * Drag-to-slice pointer binding for the 4x4 cube — the generic N x N binding
 * (`dragTurnN.ts`) with n = 4. Its fixed face centres do not exist on an even
 * cube, so the odd-cube centre fallback is simply never taken.
 */
export {
  bindDragTurnN as bindDragTurn4,
  type DragTurnNConfig as DragTurn4Config,
} from './dragTurnN.ts';