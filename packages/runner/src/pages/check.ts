/** byway's start-up check of the page renderer, its limit and the line it prints (pages.ts says how the parts fit). */
import { StepError } from '../activities/failures.ts';
import { isSandboxFailure, sandboxAdvice, sandboxFailureMessage, type SandboxHost, sandboxHost } from '../sandbox.ts';
import { type RendererCheckRecord } from '@byway/contracts';
import { type Browser } from 'playwright';
import { chromiumOnDisk, launchFailure, type LaunchSetting } from './launch.ts';
import { playwrightPages } from './render.ts';

/** What the start-up check found (RendererCheckRecord without its time, which the store adds). */
export type RendererCheck = Omit<RendererCheckRecord, 'at'>;

/** What the start-up check has found so far, while it runs: the start-up line's limit says this (rendererCheckWithin). */
export interface RendererCheckProgress {
  known?: RendererCheck;
}

/**
 * How long the probe of the other setting may take (a launch and byway's test page) before the check answers without
 * it, the sandbox unknown: less than the test page's own 30 s, so a probe that hangs is not read as a sandbox that fails
 * (a launch takes ~100 ms on an idle machine).
 */
const PROBE_MS = 15_000;

export interface RendererCheckOptions {
  /** For tests only: how to launch (PlaywrightPagesOptions.launch). Production passes none, so it is launchChromium(). */
  launch?: (setting: LaunchSetting) => Promise<Browser>;
  /** For tests only: the computer, for the reason given. */
  host?: SandboxHost;
  /** Told what the check has found before it probes the other setting (scripts/serve.ts passes it to rendererCheckWithin). */
  progress?: RendererCheckProgress;
  /** How long the probe may take (PROBE_MS); tests pass a short one. */
  probeMs?: number;
}

/**
 * Whether the renderer can draw a page on this computer under the person's OS sandbox setting, for the "renderer" line
 * byway prints at start-up and for Settings (ADR-0105). It draws byway's own test page, with a script, in a renderer of
 * its own, which it closes again, and never throws: byway keeps running either way, since prose, options and code-diff
 * runs need no renderer unless a lineup forms cards.
 *
 * With the sandbox on and failing for a reason Chromium did not tie to the sandbox, it draws the test page once more
 * without the sandbox: if that works, the sandbox is the cause; if that fails too, the sandbox is not shown to be, and
 * the check says what the attempt without it said. With the sandbox off, it draws the test page once more with the
 * sandbox, to say whether the sandbox could start now; Settings then offers to turn it back on. Neither changes the
 * setting, and neither draws anything but byway's own test page. Before either probe, `progress` is told what the check
 * has found; a probe that has not answered within `probeMs` is closed, and the check answers with that (the sandbox
 * unknown).
 */
export async function checkRenderer(setting: LaunchSetting, opts: RendererCheckOptions = {}): Promise<RendererCheck> {
  const host = opts.host ?? sandboxHost();
  const probeMs = opts.probeMs ?? PROBE_MS;
  /** The test page drawn under `osSandbox`, in a renderer of its own: `done` is undefined when it was drawn, else why not. */
  const attempt = (osSandbox: boolean) => {
    const pages = playwrightPages({ osSandbox: () => osSandbox, host, ...(opts.launch ? { launch: opts.launch } : {}) });
    const done = (async (): Promise<{ error: unknown } | undefined> => {
      try {
        await pages.ready();
        return undefined;
      } catch (error) {
        return { error };
      } finally {
        await pages.close().catch(() => undefined);
      }
    })();
    return { pages, done };
  };
  /** A probe's answer, or 'late' once probeMs have passed: then its renderer is closed, and the check does not wait. */
  const probe = async (osSandbox: boolean): Promise<{ error: unknown } | undefined | 'late'> => {
    const p = attempt(osSandbox);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), probeMs);
      timer.unref();
    });
    const answer = await Promise.race([p.done, late]);
    clearTimeout(timer);
    if (answer === 'late') void p.pages.close().catch(() => undefined);
    return answer;
  };
  const known = (check: RendererCheck): RendererCheck => {
    if (opts.progress) opts.progress.known = check;
    return check;
  };
  const plain = (osSandbox: boolean, error: unknown) => (error instanceof StepError ? error : launchFailure(error, { osSandbox, host })).message;
  const sandboxFails = async (error: unknown) => {
    const advice = sandboxAdvice(host, { ...(await chromiumOnDisk()), error });
    return { sandbox: 'fails' as const, message: sandboxFailureMessage(advice), why: advice.why, fix: advice.fix };
  };

  const first = await attempt(setting.osSandbox).done;
  if (setting.osSandbox) {
    if (!first) return { osSandbox: true, ready: true, sandbox: 'starts' };
    if (!isSandboxFailure(first.error)) {
      // Whether the sandbox is the cause: the same test page without it.
      const sandboxed = known({ osSandbox: true, ready: false, sandbox: 'unknown', message: plain(true, first.error) });
      const without = await probe(false);
      if (without === 'late') return sandboxed;
      if (without) return { osSandbox: true, ready: false, sandbox: 'unknown', message: plain(false, without.error) };
    }
    return { osSandbox: true, ready: false, ...(await sandboxFails(first.error)) };
  }
  if (first) return { osSandbox: false, ready: false, sandbox: 'unknown', message: plain(false, first.error) };
  // Whether the sandbox could start now. Chromium starts without it here, so a failure with it is the sandbox's.
  const drawn = known({ osSandbox: false, ready: true, sandbox: 'unknown' });
  const withIt = await probe(true);
  if (withIt === 'late') return drawn;
  return withIt ? { osSandbox: false, ready: true, ...(await sandboxFails(withIt.error)) } : { osSandbox: false, ready: true, sandbox: 'starts' };
}

/**
 * The start-up check's answer, waited for at most `ms` counted from this call, not from when the check began. byway
 * starts the check while it builds the app and starts the engine; on a busy machine Chromium's launch waits for them
 * (on GitHub's 2-CPU Windows machine it ran past a limit counted from its start, and byway said Chromium could not
 * start although it could), so byway calls this once the app is built (`built`; contributor mode builds nothing first)
 * and the engine is up, just before it prints its `renderer` line. When the limit comes first, the answer is what the
 * check had found by then (`progress`: the test page drawn, or not, while a probe of the other setting runs), or, if
 * nothing yet, that the check had not finished, from when the time was counted, and nothing about Chromium: whether it
 * is ready is then not known, so the answer has no `ready`. `osSandbox` is the setting the check runs under.
 */
export function rendererCheckWithin(checking: Promise<RendererCheck>, ms: number, { built, osSandbox, progress }: { built: boolean; osSandbox: boolean; progress?: RendererCheckProgress }): Promise<RendererCheck> {
  const since = built ? 'the app was built and the engine was up' : 'the engine was up';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<RendererCheck>((resolve) => {
    timer = setTimeout(() => resolve(progress?.known ?? { osSandbox, sandbox: 'unknown', message: `The check had not finished ${ms / 1000} s after ${since}, so byway could not tell whether it can draw pages.` }), ms);
    timer.unref?.();
  });
  return Promise.race([checking, late]).finally(() => clearTimeout(timer));
}

/**
 * The start-up `renderer` line (scripts/serve.ts) for what the check found: ready or not, or not checked in time; the
 * sandbox on or off and, when off, whether it could start now (ADR-0105). scripts/e2e.ts requires "Playwright's
 * Chromium, ready, inside its OS sandbox".
 */
export function rendererLine(check: RendererCheck): string {
  const off = 'with its OS sandbox off (switched off in Settings)';
  if (check.ready === undefined) return check.osSandbox ? `not checked in time: ${check.message}` : `not checked in time, ${off}: ${check.message}`;
  if (!check.ready) return check.osSandbox ? `not available: ${check.message}` : `not available, ${off}: ${check.message}`;
  if (check.osSandbox) return "Playwright's Chromium, ready, inside its OS sandbox";
  if (check.sandbox === 'starts') return `Playwright's Chromium, ready, ${off}. The sandbox can start on this computer now: Settings offers to turn it back on.`;
  if (check.sandbox === 'fails') return `Playwright's Chromium, ready, ${off}. The sandbox still cannot start here: ${check.why}`;
  return `Playwright's Chromium, ready, ${off}. byway could not tell whether the sandbox can start here now.`;
}
