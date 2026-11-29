/** What a render or a read that failed says, and the screenshot's one retry (pages.ts says how the parts fit). */
import { StepError } from '../activities/failures.ts';
import { RendererClosed } from '../render-browsers.ts';
import { type Page, type PageScreenshotOptions } from 'playwright';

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
 * A screenshot, taken once more when Chromium answers "Unable to capture screenshot" (B-118). Chromium's DevTools gives
 * that answer when the capture brought back no image from its compositor, not when it refuses the page's content: seen
 * on GitHub's Linux machine after a card's fonts had loaded, on two commits in a row that changed no code, and under load
 * while a page opened dialogs. Once more only, under the same deadline and cancel (loaded): a second refusal, or any
 * other error, is the render's plain step failure (drawFailure).
 */
export async function screenshot(page: Page, opts: PageScreenshotOptions): Promise<Buffer> {
  try {
    return await page.screenshot(opts);
  } catch (err) {
    if (!/Unable to capture screenshot/.test(firstLine(err))) throw err;
    return await page.screenshot(opts);
  }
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
