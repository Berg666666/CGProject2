/**
 * research 脚本共用的命令行参数解析。
 *
 * 所有选项都必须带值（`--seed 42`、`--length 200`、`--finish layer`）；
 * 其余参数一律按位置参数处理（`npm run evaluate -- 800`）。只保留一个解析器，
 * 可以避免各脚本把选项的取值误当成样本数量。
 */
export interface CliArgs {
  readonly positional: string[];
  stringFlag(name: string): string | null;
  numberFlag(name: string): number | null;
}

export function parseCliArgs(argv: string[] = process.argv.slice(2)): CliArgs {
  const positional: string[] = [];
  const flags = new Map<string, string>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const value = argv[++i];
      if (value === undefined || (value.startsWith('--') && value !== '--')) {
        throw new Error(`missing value for --${name}`);
      }
      flags.set(name, value);
      continue;
    }
    positional.push(arg);
  }

  const raw = (name: string): string | null => flags.get(name) ?? null;

  return {
    positional,
    stringFlag: raw,
    numberFlag(name) {
      const value = raw(name);
      if (value === null) return null;
      const number = Number(value);
      if (!Number.isFinite(number)) {
        throw new Error(`--${name} expects a number, got "${value}"`);
      }
      return number;
    },
  };
}
