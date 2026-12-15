/**
 * Headless browser check for the pixel-level render self-tests.
 *
 * The `?check` / `?size=4&check` / `?size=5&check` suites live behind
 * `import.meta.env.DEV` and exercise real WebGL output, so the Node checks
 * cannot cover them. This script starts Vite's dev server, opens all three
 * suites in headless Chromium and asserts that each reaches its "passed"
 * status without console errors.
 *
 *   npm run check:browser
 *
 * Set `PLAYWRIGHT_CHANNEL=msedge` (or `chrome`) to use an installed browser
 * instead of Playwright's bundled Chromium.
 */
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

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
const channel = process.env.PLAYWRIGHT_CHANNEL?.trim() || undefined;

async function main(): Promise<void> {
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 5187, strictPort: true },
  });
  await server.listen();
  const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5187/';

  const browser = await chromium.launch({
    headless: true,
    channel,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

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
