/**
 * Shared command-line parsing for the research scripts.
 *
 * Flags always take a value (`--seed 42`, `--length 200`, `--finish layer`);
 * everything else is positional (`npm run evaluate -- 800`). Keeping one parser
 * avoids scripts treating a flag value as the sample count.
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
