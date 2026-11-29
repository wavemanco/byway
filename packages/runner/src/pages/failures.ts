/** What a render or a read that failed says, and the screenshot's further tries (pages.ts says how the parts fit). */
import { setTimeout as pause } from 'node:timers/promises';
import { StepError } from '../activities/failures.ts';
import { RendererClosed } from '../render-browsers.ts';
import type { Page, PageScreenshotOptions } from 'playwright';

/**
 * A render's failure as its step sees it. A step failure (the deadline, a Chromium that could not start) and a cancel
 * (its own reason) pass as they are. Anything else is the renderer failing while it drew the page: a Playwright protocol
 * error ("Unable to capture screenshot", seen under load while a page opened dialogs), or a page or browser closed
 * underneath. That reached the step raw, an error the workflow does not know, so Temporal retried it as though it were
 * transient and the run showed Playwright's own words. It is one plain step failure instead, not retried, like the
 * deadline: Playwright's message (its method, the protocol command, its call log) stays on the cause. A browser byway
 * closed itself is named as such ("byway closed the page renderer …", ADR-0106); one closed underneath without that
 * (Playwright's "Target page, context or browser has been closed") went away on its own, as in a crash.
 */
export function drawFailure(err: unknown, signal: AbortSignal | undefined): unknown {
  if (err instanceof StepError) return err;
  if (signal?.aborted) return stopped(signal);
  if (err instanceof RendererClosed) return new StepError(`The page could not be drawn: ${err.message}.`, { cause: err });
  const first = firstLine(err);
  const said = playwrightSaid(first);
  const what = /screenshot/i.test(first) ? 'could not take its screenshot' : 'failed while drawing it';
  return new StepError(`The page could not be drawn: the page renderer ${what}${said ? ` (${said})` : ''}.`, { cause: err });
}

/**
 * A text read's failure as its step sees it (VOICE's arbiter, ADR-0081), as drawFailure is a render's: a step failure
 * (the deadline, a page that navigates away, a Chromium that could not start) and a cancel pass as they are; anything
 * else (a Playwright protocol error, a page or browser closed underneath) is one plain step failure, not retried, with
 * Playwright's message on the cause. A browser byway closed itself is named as such, as drawFailure names it.
 */
export function readFailure(err: unknown, signal: AbortSignal | undefined): unknown {
  if (err instanceof StepError) return err;
  if (signal?.aborted) return stopped(signal);
  if (err instanceof RendererClosed) return new StepError(`The page's text could not be read: ${err.message}.`, { cause: err });
  const said = playwrightSaid(firstLine(err));
  return new StepError(`The page's text could not be read: the page renderer failed while reading it${said ? ` (${said})` : ''}.`, { cause: err });
}

/**
 * The pauses before each further try of a screenshot Chromium could not capture: B-118 tried once more at once, and on
 * GitHub's Linux machine both tries were refused within one render (B-193), so each further try waits a little longer.
 */
export const SCREENSHOT_RETRY_PAUSES_MS = [500, 2_000] as const;

/**
 * A screenshot, taken again when Chromium answers "Unable to capture screenshot" (B-118, B-193). Chromium's DevTools
 * gives that answer when the capture brought back no image from its compositor, not when it refuses the page's content:
 * seen on GitHub's Linux machine after a card's fonts had loaded, on commits that changed no code, and under load while a
 * page opened dialogs. Playwright sends one capture and does not try again. Two more tries at most, after the pauses
 * above, under the same deadline and cancel (loaded): those end the render during a pause too, and the try a pause then
 * makes fails on the closed page, inside the load's own work, whose failure is already caught. A third refusal, or any
 * other error, is the render's plain step failure (drawFailure).
 */
export async function screenshot(page: Page, opts: PageScreenshotOptions): Promise<Buffer> {
  for (const ms of SCREENSHOT_RETRY_PAUSES_MS) {
    try {
      return await page.screenshot(opts);
    } catch (err) {
      if (!/Unable to capture screenshot/.test(firstLine(err))) throw err;
    }
    // Unreferenced: a pause the deadline or a cancel has already ended keeps nothing alive.
    await pause(ms, undefined, { ref: false });
  }
  return await page.screenshot(opts);
}

export const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split(/\r?\n/)[0] ?? '';

/** What Playwright's first line says, without its method or the protocol command. */
export const playwrightSaid = (first: string): string =>
  first
    .replace(/^[\w.]+:\s*/, '')
    .replace(/^Protocol error \([^)]*\):\s*/, '')
    .trim()
    .replace(/\.$/, '');

/** The error a cancelled render ends with: the signal's own reason (Temporal's CancelledFailure) when it has one. */
export function stopped(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('The render was stopped.');
}
