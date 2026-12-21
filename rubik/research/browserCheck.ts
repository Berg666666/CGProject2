/**
 * 针对像素级渲染自检的无头浏览器检查。
 *
 * `?check` / `?size=4&check` / `?size=5&check` 三套测试位于
 * `import.meta.env.DEV` 之后，并且真正执行 WebGL 渲染，因此 Node 端的检查
 * 无法覆盖它们。本脚本会启动 Vite 开发服务器，在无头 Chromium 中打开全部三套
 * 测试，并断言每一套都达到“通过”状态且控制台没有错误。
 *
 *   npm run check:browser
 *
 * 设置 `PLAYWRIGHT_CHANNEL=msedge`（或 `chrome`）可以使用本机已安装的浏览器，
 * 而不是 Playwright 自带的 Chromium。
 */
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchPlaywrightBrowser } from './playwrightBrowser.ts';

interface Case {
  name: string;
  path: string;
  expected: string;
}

const CASES: Case[] = [
  { name: '3x3', path: '/?check', expected: '自检通过' },
  { name: '4x4', path: '/?size=4&check', expected: '4×4 渲染自检通过' },
  { name: '5x5', path: '/?size=5&check', expected: '5×5 渲染自检通过' },
];

const root = fileURLToPath(new URL('..', import.meta.url));

async function main(): Promise<void> {
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 5187, strictPort: true },
  });
  await server.listen();
  const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5187/';

  const browser = await launchPlaywrightBrowser([
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ]);

  let failed = 0;
  try {
    for (const testCase of CASES) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const logs: string[] = [];
      const errors: string[] = [];
      page.on('console', (message) => {
        const text = message.text();
        if (message.type() === 'error') errors.push(text);
        logs.push(text);
      });
      page.on('pageerror', (error) => errors.push(String(error)));

      const url = new URL(testCase.path, base).toString();
      let ok = false;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
        await page.waitForFunction(
          (expected) => (document.querySelector('#status')?.textContent ?? '').includes(expected),
          testCase.expected,
          { timeout: 120_000 },
        );
        ok = errors.length === 0;
      } catch (error) {
        errors.push(String(error));
      } finally {
        const status = await page
          .evaluate(() => document.querySelector('#status')?.textContent ?? '')
          .catch(() => '');
        await page.close();
        if (!ok) failed++;
        console.log(`\n[${testCase.name}] ${url}`);
        console.log(`  status: ${status || '(empty)'}`);
        for (const line of logs) console.log(`  [log] ${line}`);
        for (const line of errors) console.log(`  [error] ${line}`);
        if (!ok) console.log(`  RESULT: FAIL (expected status containing "${testCase.expected}" and no console errors)`);
        else console.log('  RESULT: ok');
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  if (failed > 0) {
    console.error(`\n浏览器渲染自检失败：${failed}/${CASES.length}`);
    process.exit(1);
  }
  console.log('\n浏览器渲染自检全部通过');
}

await main();
