/**
 * 4x4 奇偶（parity）算法，已对照应用所使用的同一转动模型验证。
 *
 * 在中心块还原且翼棱配对之后，降阶得到的 3x3 状态可能以两种标准方式非法：
 *   - OLL 奇偶：有奇数个合并棱被翻转（单个合并棱翻转）。
 *   - PLL 奇偶：角块与棱块的置换奇偶性不一致。
 * 下面两个算法都会让每个中心颜色留在自己的面上，并保持每一对翼棱不分离；
 * 它们只翻转对应的奇偶性。
 */
import { parseMoves4, type Move4 } from '../cube4/Cube4State.ts';

/**
 * 以内层转动记号表示的 Pochmann OLL 奇偶算法。
 * 在已还原的魔方上，它保持中心不变，让全部 12 对翼棱保持对齐，并恰好翻转
 * 一个合并棱（UF），因此它翻转的是棱块朝向奇偶性。
 */
export const OLL_PARITY_MOVES: readonly Move4[] = parseMoves4(
  "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2",
);

/**
 * PLL 奇偶：交换两个已配对的合并棱（在已还原魔方上为 UR 和 UL），同时保持
 * 中心已还原、每一对翼棱保持对齐，因此它翻转的是置换奇偶性。
 */
export const PLL_PARITY_MOVES: readonly Move4[] = parseMoves4(
  '2R2 U2 2R2 Uw2 2R2 Uw2',
);
