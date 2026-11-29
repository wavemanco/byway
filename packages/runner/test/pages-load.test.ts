/**
 * Loading the runner loads no Playwright (B-189's second check, 2026-11-28). pages.ts and its files in pages/ take only
 * Playwright's types (`import type`, which the compiler erases) and load the package itself inside launchChromium and
 * chromiumOnDisk, where a Playwright that cannot load is a plain message. A type import written `import { type X }` is
 * kept at run time under verbatimModuleSyntax: the runner would then load Playwright as it starts, and a Playwright that
 * cannot load would stop byway starting.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/** Imports `entry` in a fresh Node and counts the imports of Playwright's packages that resolve while it loads. */
function playwrightImportsLoading(entry: string): number {
  const url = new URL(entry, import.meta.url).href;
  const script = `const { registerHooks } = await import('node:module'); let n = 0; registerHooks({ resolve(s, c, next) { if (/^(playwright|playwright-core|@playwright\\/[\\w-]+)(\\/|$)/.test(s)) n++; return next(s, c); } }); await import(${JSON.stringify(url)}); console.log(n);`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000 });
  return Number(out.trim().split('\n').pop());
}

describe('loading the runner', () => {
  it.each(['../src/index.ts', '../src/pages.ts', '../src/worker.ts'])('%s imports no Playwright until a launch needs it', (entry) => {
    expect(playwrightImportsLoading(entry)).toBe(0);
  }, 90_000);
});
