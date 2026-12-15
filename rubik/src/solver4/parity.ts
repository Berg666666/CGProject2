/**
 * 4x4 parity algorithms, verified against the same move model the app uses.
 *
 * After centres are solved and wings are paired, the reduced 3x3 state can be
 * illegal in two standard ways:
 *   - OLL parity: an odd number of dedges is flipped (single flipped dedge).
 *   - PLL parity: corner and edge permutation parities disagree.
 * Both algorithms below keep every centre colour on its face and keep every
 * wing pair together; they only toggle the corresponding parity.
 */
import { parseMoves4, type Move4 } from '../cube4/Cube4State.ts';

/**
 * Pochmann's OLL parity algorithm in inner-slice notation.
 * On a solved cube it leaves centres intact, keeps all 12 pairs aligned and
 * flips exactly one dedge (UF), so it toggles edge orientation parity.
 */
export const OLL_PARITY_MOVES: readonly Move4[] = parseMoves4(
  "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2",
);

/**
 * PLL parity: swaps two paired dedges (UR and UL on a solved cube) while
 * keeping centres solved and every pair aligned, so it toggles permutation
 * parity.
 */
export const PLL_PARITY_MOVES: readonly Move4[] = parseMoves4(
  '2R2 U2 2R2 Uw2 2R2 Uw2',
);
