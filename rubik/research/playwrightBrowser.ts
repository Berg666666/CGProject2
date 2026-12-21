/**
 * 为浏览器检查启动无头 Chromium，并在不可用时回退到本地已安装的浏览器。
 *
 * 默认使用 Playwright 自带的 Chromium。如果它没有安装（例如全新克隆的仓库
 * 只执行过 `npm ci`），则通过 `channel` 选项回退到已安装的 Edge 或 Chrome，
 * 这样普通开发机无需再下载一个浏览器即可运行 `npm run check:browser`。
 * 设置 `PLAYWRIGHT_CHANNEL` 可以显式固定使用某一个 channel。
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
