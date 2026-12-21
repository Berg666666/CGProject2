/**
 * 共轭 3-循环宏的缓存简化查找。
 *
 * 贪心 3-循环排序器每一步都会评估许多候选三元组，而同一个三元组会在
 * 不同步骤和不同求解中反复胜出。`setup.cycleMacro` 缓存原始的
 * `S⁻¹ · base · S` 序列；本包装层再按三元组增加简化形式
 * （实际计入步数预算的是它）。
 */

export interface SimplifiedCycleTable<M> {
  /** 有序三元组 (a, b, c) 的简化 `S⁻¹ · base · S`。 */
  macro(a: number, b: number, c: number): M[];
  /** 简化宏的长度，调用方无需为此持有宏本身。 */
  length(a: number, b: number, c: number): number;
}

const SIZE = 25 * 25 * 25;

export function createSimplifiedCycleCache<M>(
  table: { cycleMacro(a: number, b: number, c: number): M[] },
  simplify: (moves: readonly M[]) => M[],
): SimplifiedCycleTable<M> {
  const macros = new Array<M[] | undefined>(SIZE);
  const lengths = new Int16Array(SIZE);

  const macro = (a: number, b: number, c: number): M[] => {
    const index = a * 625 + b * 25 + c;
    let entry = macros[index];
    if (!entry) {
      entry = simplify(table.cycleMacro(a, b, c));
      macros[index] = entry;
      lengths[index] = entry.length;
    }
    return entry;
  };

  const length = (a: number, b: number, c: number): number => {
    const index = a * 625 + b * 25 + c;
    let value = lengths[index];
    if (value === 0) {
      macro(a, b, c);
      value = lengths[index];
    }
    return value;
  };

  return { macro, length };
}
