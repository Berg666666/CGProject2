/**
 * Headless interaction smoke test for all three cube sizes.
 *
 * The render checks prove pixels match the logical state; this script drives
 * the real UI in a browser: scramble/import, solve → seek to end, compare mode
 * + Escape, layer keys, lighting preset, URL hash restore, a slow viewport and
 * WebGL context loss/restore. It uses the dev hooks exposed on `window` to
 * seed states and jump playback deterministically, so the test stays fast even
 * under software WebGL.
 *
 *   npm run check:interactions
 */
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchPlaywrightBrowser } from './playwrightBrowser.ts';

interface ModeCase {
  n: 3 | 4 | 5;
  hook: string;
  title: string;
  scramble: string;
}

const MODES: ModeCase[] = [
  { n: 3, hook: '__cube', title: '三阶魔方', scramble: "R U F' L D B2 R2 U' F" },
  { n: 4, hook: '__cube4', title: '四阶魔方', scramble: "R U 2R' Fw L D 2U R'" },
  { n: 5, hook: '__cube5', title: '五阶魔方', scramble: "R 2U F' 2R L D Rw U'" },
];

const root = fileURLToPath(new URL('..', import.meta.url));

async function main(): Promise<void> {
  const server = await createServer({
    root,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 5189, strictPort: true },
  });
  await server.listen();
  const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5189/';

  const browser = await launchPlaywrightBrowser([
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ]);

  let failures = 0;
  const fail = (name: string, detail = ''): void => {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  };
  const ok = (name: string): void => console.log(`  ok   ${name}`);

  try {
    for (const mode of MODES) {
      console.log(`\n[${mode.n}x${mode.n}] ${base}?size=${mode.n}`);
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(String(error)));

      const hook = mode.hook;
      const status = (): Promise<string> =>
        page.evaluate(() => document.querySelector('#status')?.textContent ?? '');
      const waitStatus = async (text: string, timeout = 120_000): Promise<void> => {
        await page.waitForFunction(
          (expected) => (document.querySelector('#status')?.textContent ?? '').includes(expected),
          text,
          { timeout },
        );
      };

      try {
        await page.goto(new URL(`?size=${mode.n}`, base).toString(), {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
        await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), {
          timeout: 60_000,
        });
        await page.waitForFunction((name) => Boolean((window as unknown as Record<string, unknown>)[name]), hook, {
          timeout: 60_000,
        });

        if ((await page.title()).startsWith(mode.title)) ok('title matches mode');
        else fail('title matches mode', await page.title());

        // Seed a scrambled state through the dev hook, then check hash restore.
        await page.evaluate(
          ({ name, scramble }) => {
            (window as unknown as Record<string, { applyMovesNow(text: string): void }>)[name]?.applyMovesNow(scramble);
          },
          { name: hook, scramble: mode.scramble },
        );
        await waitStatus('未还原', 10_000);
        ok('apply scramble');

        const scrambledFacelets = await page.evaluate(
          (name) =>
            (window as unknown as Record<string, { state: { toFacelets(): string } }>)[name]?.state.toFacelets() ?? '',
          hook,
        );
        // Reset first so the hash carries a different state; restoring the
        // identical state on purpose is a no-op by design.
        await page.click('#btn-reset');
        await waitStatus('已还原', 10_000);
        await page.evaluate((facelets) => {
          location.hash = `state=${facelets}`;
        }, scrambledFacelets);
        await waitStatus('已从链接恢复状态', 10_000);
        const restoredFacelets = await page.evaluate(
          (name) =>
            (window as unknown as Record<string, { state: { toFacelets(): string } }>)[name]?.state.toFacelets() ?? '',
          hook,
        );
        if (restoredFacelets === scrambledFacelets) ok('hash restore keeps state');
        else fail('hash restore keeps state');

        // Solve through the real button, then jump the replay to the end.
        await page.click('#btn-solve');
        await page.waitForFunction(
          () => {
            const plan = document.querySelector('#plan');
            return Boolean(plan && !plan.hasAttribute('hidden'));
          },
          undefined,
          { timeout: 120_000 },
        );
        await page.evaluate((name) => {
          (window as unknown as Record<string, { seek(index: number): void }>)[name]?.seek(999_999);
        }, hook);
        await waitStatus('已还原', 10_000);
        const solved = await page.evaluate(
          (name) =>
            Boolean(
              (window as unknown as Record<string, { state: { isSolved(): boolean } }>)[name]?.state.isSolved(),
            ),
          hook,
        );
        if (solved) ok('solve → seek to end is solved');
        else fail('solve → seek to end is solved', await status());

        // Reset button.
        await page.click('#btn-reset');
        await waitStatus('已还原', 10_000);
        ok('reset');

        // Compare mode on a fresh scramble, finish instantly, leave with Esc.
        await page.evaluate(
          ({ name, scramble }) => {
            (window as unknown as Record<string, { applyMovesNow(text: string): void }>)[name]?.applyMovesNow(scramble);
          },
          { name: hook, scramble: mode.scramble },
        );
        await page.click('#btn-compare');
        await page.waitForFunction(
          () => {
            const panel = document.querySelector('#compare');
            return Boolean(panel && !panel.hasAttribute('hidden'));
          },
          undefined,
          { timeout: 120_000 },
        );
        await page.evaluate((name) => {
          (window as unknown as Record<string, { finishCompare(): void }>)[name]?.finishCompare();
        }, hook);
        await waitStatus('对比完成', 10_000);
        ok('compare mode reaches both finishes');

        await page.keyboard.press('Escape');
        await page.waitForFunction(
          () => Boolean(document.querySelector('#compare')?.hasAttribute('hidden')),
          undefined,
          { timeout: 10_000 },
        );
        ok('Escape exits compare');

        // Import dialog rejects garbage and accepts the current facelets.
        await page.click('#btn-state');
        await page.waitForFunction(
          () => Boolean((document.querySelector('#state-dialog') as HTMLDialogElement | null)?.open),
          undefined,
          { timeout: 10_000 },
        );
        await page.fill('#state-input', 'U');
        await page.click('#state-submit');
        await page.waitForFunction(
          () => (document.querySelector('#state-error')?.textContent ?? '').length > 0,
          undefined,
          { timeout: 10_000 },
        );
        const stillOpen = await page.evaluate(
          () => Boolean((document.querySelector('#state-dialog') as HTMLDialogElement | null)?.open),
        );
        if (stillOpen) ok('invalid facelets stay in dialog with an error');
        else fail('invalid facelets stay in dialog with an error');

        const currentFacelets = await page.evaluate(
          (name) =>
            (window as unknown as Record<string, { state: { toFacelets(): string } }>)[name]?.state.toFacelets() ?? '',
          hook,
        );
        await page.fill('#state-input', currentFacelets);
        await page.click('#state-submit');
        await waitStatus('已导入状态', 10_000);
        ok('valid facelets import');

        if (mode.n > 3) {
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          await page.keyboard.press('2');
          await page.waitForFunction(
            () => (document.querySelector('#layer-mode') as HTMLSelectElement | null)?.value === 'inner',
            undefined,
            { timeout: 5_000 },
          );
          await page.keyboard.press('1');
          await page.waitForFunction(
            () => (document.querySelector('#layer-mode') as HTMLSelectElement | null)?.value === 'outer',
            undefined,
            { timeout: 5_000 },
          );
          ok('layer keys 1 / 2 switch layer mode');
        }

        await page.selectOption('#light-preset', 'warm');
        const rotation = await page.evaluate(
          (name) =>
            (window as unknown as Record<string, { scene: { environmentRotation: { y: number } } }>)[name]?.scene
              .environmentRotation.y ?? 0,
          hook,
        );
        if (Math.abs(rotation - 1.15) < 0.01) ok('lighting preset applies');
        else fail('lighting preset applies', String(rotation));
        await page.selectOption('#light-preset', 'studio');

        // Narrow phone-ish viewport: no horizontal overflow, tools reachable.
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(300);
        const layout = await page.evaluate(() => {
          const tools = document.querySelector('.hud--tools')?.getBoundingClientRect();
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            toolsOk: Boolean(tools && tools.left >= 0 && tools.right <= window.innerWidth + 1),
          };
        });
        if (layout.scrollWidth <= layout.innerWidth + 1 && layout.toolsOk) ok('narrow viewport has no overflow');
        else fail('narrow viewport has no overflow', JSON.stringify(layout));
        await page.setViewportSize({ width: 1280, height: 800 });

        if (mode.n === 3) {
          const lost = await page.evaluate(() => {
            const canvas = document.querySelector<HTMLCanvasElement>('#stage');
            const gl = canvas?.getContext('webgl2');
            const extension = gl?.getExtension('WEBGL_lose_context');
            if (!extension) return false;
            (window as unknown as Record<string, unknown>).__loseContext = extension;
            extension.loseContext();
            return true;
          });
          if (lost) {
            await waitStatus('上下文丢失', 10_000);
            await page.evaluate(() => {
              const extension = (window as unknown as Record<string, { restoreContext(): void }>).__loseContext;
              extension?.restoreContext();
            });
            await waitStatus('渲染已恢复', 10_000);
            ok('WebGL context loss and restore');
          } else {
            fail('WebGL context loss and restore', 'extension unavailable');
          }
        }
      } catch (error) {
        fail('interaction sequence', String(error));
      } finally {
        if (errors.length > 0) fail('console errors', errors.slice(0, 3).join(' | '));
        else ok('no console / page errors');
        await page.close();
      }
    }

    // Switching cube size must carry presentation settings (post / shadow / light).
    console.log('\n[mode switch] presentation parameters');
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await page.goto(new URL('?size=3&post=off&shadow=pcf&light=warm', base).toString(), {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
        await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), {
          timeout: 60_000,
        });
        await page.click('.mode-switch a[data-mode="4"]');
        await page.waitForURL(/[?&]size=4/, { timeout: 60_000 });
        const params = new URL(page.url()).searchParams;
        if (
          params.get('size') === '4' &&
          params.get('post') === 'off' &&
          params.get('shadow') === 'pcf' &&
          params.get('light') === 'warm'
        ) {
          ok('post / shadow / light survive a cube-size switch');
        } else {
          fail('post / shadow / light survive a cube-size switch', page.url());
        }
      } catch (error) {
        fail('mode switch presentation params', String(error));
      } finally {
        await page.close();
      }
    }

    // A rejected or redundant #state hash must not survive the next publish.
    console.log('\n[hash] stale hash cleanup');
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await page.goto(new URL('?size=3#state=not-a-valid-state', base).toString(), {
          waitUntil: 'domcontentloaded',
          timeout: 60_000,
        });
        await page.waitForFunction(() => document.documentElement.classList.contains('is-ready'), {
          timeout: 60_000,
        });
        await page.click('#btn-reset');
        await page.waitForFunction(() => location.hash === '', undefined, { timeout: 10_000 });
        ok('reset clears a rejected boot hash');

        const solvedFacelets = await page.evaluate(
          () =>
            (window as unknown as Record<string, { state: { toFacelets(): string } }>).__cube?.state
              .toFacelets() ?? '',
        );
        await page.evaluate((facelets) => {
          location.hash = `state=${facelets}`;
        }, solvedFacelets);
        await page.waitForFunction(() => location.hash === '', undefined, { timeout: 10_000 });
        ok('a same-state hash is normalised away');
      } catch (error) {
        fail('hash cleanup', String(error));
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  if (failures > 0) {
    console.error(`\n浏览器交互冒烟测试失败：${failures} 项`);
    process.exit(1);
  }
  console.log('\n浏览器交互冒烟测试全部通过');
}

void main();
