/**
 * Launches a headless Chromium for the browser checks with a local fallback.
 *
 * Playwright's bundled Chromium is the default. If it is not installed (a
 * fresh clone that only ran `npm ci`), fall back to an installed Edge or
 * Chrome via the `channel` option so `npm run check:browser` works on a normal
 * dev machine without downloading another browser. Set `PLAYWRIGHT_CHANNEL` to
 * pin one channel explicitly.
 */
import { chromium, type Browser } from 'playwright';

const FALLBACK_CHANNELS = ['msedge', 'chrome'] as const;

function firstLine(error: unknown): string {
  return String(error).split('\n')[0]?.trim() ?? 'unknown error';
}

export async function launchPlaywrightBrowser(args: string[]): Promise<Browser> {
  const requested = process.env.PLAYWRIGHT_CHANNEL?.trim();
  const candidates: (string | undefined)[] = requested ? [requested] : [undefined, ...FALLBACK_CHANNELS];
  const failures: string[] = [];

  for (const channel of candidates) {
    try {
      return await chromium.launch({ headless: true, channel, args });
    } catch (error) {
      failures.push(`${channel ?? 'bundled chromium'}: ${firstLine(error)}`);
    }
  }

  const attempted = candidates.map((channel) => channel ?? 'bundled chromium').join(' / ');
  throw new Error(
    [
      `无法启动无头浏览器（尝试：${attempted}）`,
      ...failures.map((line) => `  - ${line}`),
      '修复方式：',
      '  1) 安装 Playwright 自带 Chromium：npm run setup:browser',
      '  2) 或使用本机 Edge / Chrome：PowerShell 执行 $env:PLAYWRIGHT_CHANNEL="msedge" 后重跑',
    ].join('\n'),
  );
}
