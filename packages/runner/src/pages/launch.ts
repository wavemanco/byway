/** The renderer's one Chromium launch with its stated policy, where Chromium is on disk, and what a failed launch or readiness check says (pages.ts says how the parts fit). */
import { StepError } from '../activities/failures.ts';
import { RendererClosed } from '../render-browsers.ts';
import { browsersFolderOf, type ChromiumOnDisk, headlessShell, isChromiumMissing, isSandboxFailure, maybeTheSandbox, possibleSandboxCause, sandboxAdvice, sandboxFailureMessage, type SandboxHost, sandboxHost } from '../sandbox.ts';
import { type Env, namesFromEnvFile, withoutSecrets } from '@byway/gateway';
import { type Browser, type LaunchOptions } from 'playwright';
import { firstLine, playwrightSaid } from './failures.ts';
import { type PlaywrightPagesOptions } from './render.ts';

/** Chromium flags: WebRTC may not open UDP paths around the request filter. */
const LAUNCH_ARGS: readonly string[] = ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp'];

/**
 * Whether the renderer's Chromium runs inside its OS sandbox when nothing has said otherwise: on (ADR-0105). The setting
 * is the person's, kept in the store (Store.getRendererSettings) and read before each load; only Settings switches it
 * off, and a setting that cannot be read counts as on. With it on, the page renderer runs at Untrusted integrity on
 * Windows; with it off, Playwright adds --no-sandbox to every Chromium process.
 */
export const RENDERER_OS_SANDBOX_DEFAULT = true;

/** The one thing a launch of the renderer's Chromium can vary: the person's OS sandbox setting (ADR-0105). */
export interface LaunchSetting {
  osSandbox: boolean;
}

/**
 * How the renderer's Chromium is launched, for every use of it, under the OS sandbox setting. `env` exists so tests can
 * pass a fixture; it can only take variables away. Playwright would otherwise hand Chromium the engine's whole
 * environment, provider keys included; it gets none of them, nothing secret-looking and no name the secrets file listed
 * (withoutSecrets, the rule `next build` also follows: ADR-0030's "keys never enter a sandbox", applied to the renderer).
 */
export function chromiumLaunchOptions(setting: LaunchSetting, env: Env = process.env): LaunchOptions {
  return { headless: true, chromiumSandbox: setting.osSandbox, args: [...LAUNCH_ARGS], env: withoutSecrets(env, namesFromEnvFile(env)) };
}

/** What to run when Playwright's Chromium was never downloaded (it is a separate download from the package). */
const INSTALL_CHROMIUM = 'pnpm --filter ./apps/web exec playwright install chromium';

/** Playwright's first line, without its method ("browserType.launch: ") or a closing stop. */
const launchSaid = (err: unknown): string =>
  ((err instanceof Error ? err.message : String(err)).split(/\r?\n/)[0] ?? '')
    .replace(/^browserType\.launch:\s*/, '')
    .trim()
    .replace(/\.$/, '');

export interface LaunchFailureOptions extends ChromiumOnDisk {
  /**
   * The setting the launch was made with; a sandbox failure is told apart only when the sandbox was on (or unknown), and
   * named as a possible cause only when it was on.
   */
  osSandbox?: boolean;
  /** The computer, for the reason given; read from this one when not given. */
  host?: SandboxHost;
}

/**
 * A Chromium that could not start, as one plain step failure for every use of the renderer (a web page's view, an HTML
 * reference, a lineup card, the readiness check). Not retried: a missing or broken Chromium does not start on a second
 * try, and a retry would only repeat the wait. A sandbox that could not start says so, why on this computer and the fix
 * (sandbox.ts); anything else gives Playwright's first line and the install command. With the sandbox on, a Chromium
 * that died for no reason it gave, and was there to launch, names the sandbox as one possible cause, with why and the
 * fix: on Windows a sandbox that cannot start ends Chromium so, without the markers Linux prints (ADR-0105). Playwright's
 * box of advice and its call log stay on the cause.
 */
export function launchFailure(err: unknown, opts: LaunchFailureOptions = {}): StepError {
  const advice = () => sandboxAdvice(opts.host ?? sandboxHost(), { ...(opts.executable ? { executable: opts.executable } : {}), ...(opts.folder ? { folder: opts.folder } : {}), error: err });
  if (opts.osSandbox !== false && isSandboxFailure(err)) return new LaunchFailed(sandboxFailureMessage(advice()), opts.osSandbox, err);
  const couldNot = `The page renderer could not start (${launchSaid(err)}), so pages, and the cards that show a reviewer the examples beside the work, cannot be drawn.`;
  const install = `If Playwright's Chromium is not installed: ${INSTALL_CHROMIUM}`;
  if (opts.osSandbox === true && !isChromiumMissing(err)) return new LaunchFailed(`${couldNot} ${maybeTheSandbox(advice())} ${install}`, true, err);
  return new LaunchFailed(`${couldNot} ${install}`, opts.osSandbox, err);
}

/** launchFailure's step failure, which keeps the setting the launch was made with, for the readiness check (readyFailure). */
export class LaunchFailed extends StepError {
  readonly osSandbox: boolean | undefined;
  constructor(message: string, osSandbox: boolean | undefined, cause: unknown) {
    super(message, { cause });
    this.osSandbox = osSandbox;
  }
}

/** byway's test page not drawn within the renderer's own time, for the readiness check (readyFailure). */
export class TestPageLate extends StepError {}

/**
 * The Chromium byway launches, for the Windows fix (sandbox.ts headlessShell), and Playwright's browsers folder it comes
 * from (browsersFolderOf), for the start-up line; nothing when Playwright cannot say.
 */
function onDisk(chromium: { executablePath(): string } | undefined): ChromiumOnDisk & { browsers?: string } {
  try {
    if (!chromium) return {};
    const full = chromium.executablePath();
    const browsers = browsersFolderOf(full);
    return { ...headlessShell(full), ...(browsers ? { browsers } : {}) };
  } catch {
    return {};
  }
}

/** As onDisk, loading Playwright first; nothing when it cannot be loaded. */
export async function chromiumOnDisk(): Promise<ChromiumOnDisk & { browsers?: string }> {
  try {
    return onDisk((await import('playwright')).chromium);
  } catch {
    return {};
  }
}

/**
 * Playwright's browsers folder, which byway takes Chromium from, as Playwright resolves it (PLAYWRIGHT_BROWSERS_PATH
 * and, on Linux, XDG_CACHE_HOME move it), for the start-up line (ADR-0105): on Linux, the README's AppArmor profile
 * covers Playwright's own folder only, and this shows whether byway takes Chromium from there. Nothing when Playwright
 * cannot say.
 */
export async function browsersFolder(): Promise<string | undefined> {
  return (await chromiumOnDisk()).browsers;
}

/**
 * The renderer's Chromium, launched once per call as chromiumLaunchOptions() says, under the person's OS sandbox setting
 * (ADR-0105). It takes nothing else, so nothing can add a flag to the production launch; a test that needs one composes
 * it from chromiumLaunchOptions() in test code. A failure to start is launchFailure's plain message.
 */
export async function launchChromium(setting: LaunchSetting): Promise<Browser> {
  let chromium: typeof import('playwright').chromium | undefined;
  try {
    ({ chromium } = await import('playwright'));
    return await chromium.launch(chromiumLaunchOptions(setting));
  } catch (e) {
    throw launchFailure(e, { osSandbox: setting.osSandbox, ...onDisk(chromium) });
  }
}

/**
 * The readiness check's failure, which refuses a run before it spends (ADR-0105). With the sandbox on, once byway's last
 * start-up check found the sandbox cannot start on this computer (its probe drew the test page without it, or Chromium
 * said so), a failure that is not a missing Chromium nor byway's own close is the sandbox's message, as the start-up
 * line and Settings say it. Otherwise a launch that failed passes as it is (launchFailure names the sandbox as one
 * possible cause of a death Chromium gave no reason for), and a check past its deadline says so, with the sandbox on
 * naming the sandbox as one possible cause and a busy computer as another; a test page that could not be drawn says
 * so, and with the sandbox on, a failure Chromium tied to the sandbox is the sandbox's message, and any other names the
 * sandbox as one possible cause.
 */
export async function readyFailure(err: unknown, osSandbox: boolean, host: SandboxHost | undefined, lastCheck: PlaywrightPagesOptions['lastCheck']): Promise<unknown> {
  if (err instanceof RendererClosed) return new StepError(`byway's test page could not be drawn: ${err.message}.`, { cause: err });
  const advice = async () => sandboxAdvice(host ?? sandboxHost(), { ...(await chromiumOnDisk()), error: err });
  if (osSandbox && !isChromiumMissing(err)) {
    const found = await (lastCheck?.() ?? Promise.resolve(undefined)).catch(() => undefined);
    if (found?.sandbox === 'fails') return new StepError(sandboxFailureMessage(await advice()), { cause: err });
  }
  // A sandboxed test page past its time: Chromium gave no reason, so the sandbox is one possible cause (D2 (f)).
  if (osSandbox && err instanceof TestPageLate) return new StepError(`${err.message} ${maybeTheSandbox(await advice())} Another is a computer too busy to draw it in time.`, { cause: err });
  if (err instanceof StepError) return err;
  if (osSandbox && isSandboxFailure(err)) return new StepError(sandboxFailureMessage(await advice()), { cause: err });
  const said = playwrightSaid(firstLine(err)) || 'no reason given';
  if (osSandbox) return new StepError(possibleSandboxCause(said, await advice()), { cause: err });
  return new StepError(`The page renderer started but could not draw byway's test page (${said}).`, { cause: err });
}
