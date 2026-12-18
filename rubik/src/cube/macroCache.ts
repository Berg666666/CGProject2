/**
 * Cached simplified lookup for conjugated 3-cycle macros.
 *
 * The greedy 3-cycle sorters evaluate many candidate triples per step, and the
 * same triple keeps winning across steps and solves. `setup.cycleMacro` caches
 * the raw `S⁻¹ · base · S` sequence; this wrapper adds the simplified form
 * (which is what the move budget is actually charged) keyed by the triple.
 */

export interface SimplifiedCycleTable<M> {
  /** Simplified `S⁻¹ · base · S` for the ordered triple (a, b, c). */
  macro(a: number, b: number, c: number): M[];
  /** Length of the simplified macro, without forcing callers to hold it. */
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
