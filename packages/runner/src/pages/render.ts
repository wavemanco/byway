/** playwrightPages: the page renderer, its renders and its reads of what a page shows, on one shared browser (pages.ts says how the parts fit). */
import { StepError } from '../activities/failures.ts';
import { renderBrowsers, RendererClosed } from '../render-browsers.ts';
import { fetchHop, MAX_RENDER_FETCH_BYTES } from '../render-fetch.ts';
import type { SandboxHost } from '../sandbox.ts';
import type { Surface } from '../types.ts';
import type { Browser, BrowserContext, Page, Route } from 'playwright';
import type { RendererCheck } from './check.ts';
import { allowedUrl, type ArtifactResolver, fileSaid, ORIGIN, PAGE_URL, type PageRenderer, RENDER_ALLOWLIST, type RenderOptions, type ShownText, type SurfaceShots } from './contract.ts';
import { drawFailure, lastRefusal, readFailure, screenshot, stopped } from './failures.ts';
import { launchChromium, LaunchFailed, type LaunchSetting, readyFailure, RENDERER_OS_SANDBOX_DEFAULT, TestPageLate } from './launch.ts';
import { bytesSaid, type Fetches, MAX_STEPS, READ_CLOCK, READ_KEY, SETTLE_MS, STEP_MS, STEP_PX, Unloaded, VISITOR_BEGIN, VISITOR_INIT } from './visitor.ts';

export interface PlaywrightPagesOptions {
  /** Wide-screen width (and the first screen's). */
  width?: number;
  /** The phone's screen. */
  mobile?: { width: number; height: number };
  /** Tile height limit: 2576 px keeps every tile inside the image models' size limits. */
  maxTileHeight?: number;
  /** Tile width limit, for a page that overflows its screen sideways. */
  maxTileWidth?: number;
  /** A runaway page stops here rather than producing dozens of tiles (per surface). */
  maxTiles?: number;
  allowHosts?: readonly string[];
  /**
   * For tests only: which network URLs a page may load, in place of the rule (HTTPS from `allowHosts`), because a local
   * test server speaks plain HTTP. Production passes none.
   */
  admit?: (url: URL) => boolean;
  /** How long one surface may take, from loading the page to its last screenshot. */
  timeoutMs?: number;
  /** The most one allowlisted response may hold (render-fetch.ts MAX_RENDER_FETCH_BYTES); tests pass a small one. */
  maxFetchBytes?: number;
  /**
   * How long a page's context may take to close once its render or read is over (to open and close, if it had not
   * opened) before its browser is retired: new renders launch another, and it is closed once the renders still on it
   * end (ADR-0106). A render that closes a retired browser waits for that close at most this long too.
   */
  closeTimeoutMs?: number;
  /**
   * The person's OS sandbox setting, read before each load (ADR-0105): the worker passes the store's
   * (storeOsSandbox). None: on.
   */
  osSandbox?: () => boolean | Promise<boolean>;
  /**
   * What byway's last start-up check found about the OS sandbox on this computer (the store's
   * RendererSettings.lastCheck), read when the readiness check fails: once that check found the sandbox cannot start
   * here, a sandboxed start that fails again says so as the start-up line and Settings do (ADR-0105). The worker passes
   * the store's (storeLastCheck). None: not known.
   */
  lastCheck?: () => Promise<Pick<RendererCheck, 'sandbox'> | undefined>;
  /**
   * For tests only: how to launch the browser, given the setting it is launched with. Production passes none, so it is
   * always launchChromium().
   */
  launch?: (setting: LaunchSetting) => Promise<Browser>;
  /** For tests only: the computer, for the reason a failure gives. */
  host?: SandboxHost;
}

/** The store's OS sandbox setting, as the renderer reads it before each load (ADR-0105). */
export const storeOsSandbox =
  (store: { getRendererSettings(): Promise<{ osSandbox: boolean }> }): (() => Promise<boolean>) =>
  async () =>
    (await store.getRendererSettings()).osSandbox;

/** What the store says byway's last start-up check found, as the readiness check reads it when it fails (ADR-0105). */
export const storeLastCheck =
  (store: { getRendererSettings(): Promise<{ lastCheck?: Pick<RendererCheck, 'sandbox'> }> }): (() => Promise<Pick<RendererCheck, 'sandbox'> | undefined>) =>
  async () =>
    (await store.getRendererSettings()).lastCheck;

/** byway's own test page for the readiness check: the title is set by its script, so a page renderer that runs it answers. */
const READY_PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>byway</title></head><body><script>document.title = String(6 * 7);</script></body></html>';
const READY_ANSWER = '42';
const noArtifacts: ArtifactResolver = async () => undefined;

/** The statuses a response redirects with. */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** Redirects one request may follow inside the allowlist (a CDN resolving a version takes one or two); more is a loop. */
const MAX_REDIRECTS = 5;
const FOLD_HEIGHT = 900;

const sleep = (ms: number) => new Promise<'late'>((r) => setTimeout(() => r('late'), ms).unref());

export function playwrightPages(opts: PlaywrightPagesOptions = {}): PageRenderer {
  const width = opts.width ?? 1440;
  const mobile = opts.mobile ?? { width: 390, height: 844 };
  const maxTile = opts.maxTileHeight ?? 2576;
  const maxWidth = opts.maxTileWidth ?? 2576;
  const maxTiles = opts.maxTiles ?? 8;
  const allow = new Set(opts.allowHosts ?? RENDER_ALLOWLIST);
  const admit = opts.admit ?? ((url: URL) => allowedUrl(url, allow));
  const timeout = opts.timeoutMs ?? 30_000;
  const maxFetchBytes = opts.maxFetchBytes ?? MAX_RENDER_FETCH_BYTES;
  const closeTimeout = opts.closeTimeoutMs ?? 5_000;
  const launch = opts.launch ?? launchChromium;
  /**
   * The shared browser and those retired from it (render-browsers.ts; ADR-0106), each launched with the OS sandbox
   * setting read for the load that launched it (ADR-0105).
   */
  const browsers = renderBrowsers((osSandbox) => launch({ osSandbox }), { timeoutMs: timeout, closeTimeoutMs: closeTimeout, ...(opts.osSandbox ? { osSandbox: opts.osSandbox } : {}) });
  /** Browsers that have drawn a page: the readiness check has nothing left to prove on them. */
  const proven = new WeakSet<Browser>();

  /**
   * Close a load's context once the load is over, whether it has opened yet or not: a context that opens after its load
   * gave up is closed as it opens. One not closed within closeTimeout means a stuck renderer, a browser that does not
   * answer, or the engine's own thread paused: its browser is retired, so new loads launch another, and the loads still
   * on it finish there instead of failing with it (ADR-0106).
   */
  const dispose = async (b: Browser, opening: Promise<BrowserContext>): Promise<void> => {
    const closing = opening.then(
      (context) => context.close(),
      () => undefined,
    );
    const closed = await Promise.race([closing.then(() => 'closed' as const, () => 'closed' as const), sleep(closeTimeout)]);
    if (closed === 'late') browsers.retire(b);
  };

  /**
   * An admitted request, fetched hop by hop. Playwright asks the route handler about a request's first URL only, and
   * Chromium follows a redirect by itself, so a request merely continued could be sent on from an allowlisted CDN to
   * any host. Here each hop is fetched without following redirects (render-fetch.ts); a hop is followed only to a URL
   * the same rule admits, for a GET or HEAD, at most MAX_REDIRECTS times, and anything else is blocked. A body over
   * maxFetchBytes is cut off and blocked too: it is never held whole. The page gets the final response under the URL it
   * asked for, so relative URLs inside it resolve against an admitted URL too.
   */
  const fetchAdmitted = async (r: Route, first: URL): Promise<string | undefined> => {
    const request = r.request();
    const method = request.method();
    const followable = method === 'GET' || method === 'HEAD';
    const headers = await request.allHeaders();
    const body = followable ? undefined : (request.postDataBuffer() ?? undefined);
    const signal = AbortSignal.timeout(timeout);
    let url = first;
    for (let hops = 0; ; hops++) {
      let hop: Awaited<ReturnType<typeof fetchHop>>;
      try {
        hop = await fetchHop({ url: url.href, method, headers, ...(body ? { body } : {}), signal, maxBytes: maxFetchBytes });
      } catch (e) {
        // The fetch itself failed (not the page's side of the request, as a request the page cancelled): a 404 to the
        // page, as before, and the reason to the caller.
        await r.fulfill({ status: 404, body: '' }).catch(() => undefined);
        return `could not be fetched (${e instanceof Error && /^(TimeoutError|AbortError)$/.test(e.name) ? 'it took too long' : 'the connection failed'})`;
      }
      if (REDIRECTS.has(hop.status)) {
        const next = hop.location ? new URL(hop.location, url) : undefined;
        if (!next || !followable || hops >= MAX_REDIRECTS || !admit(next)) {
          await r.abort('blockedbyclient');
          return hops >= MAX_REDIRECTS ? 'redirects more times than byway follows' : 'redirects where byway does not load from';
        }
        url = next;
        continue;
      }
      if (!hop.body) {
        await r.abort('blockedbyclient');
        return `came back cut off, larger than the ${bytesSaid(maxFetchBytes)} byway takes from one file`;
      }
      await r.fulfill({ status: hop.status, headers: hop.headers, body: hop.body });
      // A server's error that need not come again: a visitor who loads the page later gets the file.
      if (hop.status >= 500) return `came back with a server error (${hop.status})`;
      if (hop.status === 408 || hop.status === 429) return `came back refused for now (${hop.status})`;
      return undefined;
    }
  };

  /**
   * The request filter: the page and the artifact route are served, admitted hosts are fetched hop by hop (above),
   * everything else is blocked.
   * With `oneDocument`, a second navigation (a meta refresh, a link followed) is answered with No Content, so the
   * browser stays on the first document, the one read. With `fetches` (a text read), every file fetched from an admitted
   * host is counted while it is on its way, and the first that does not arrive whole is noted (see Fetches).
   */
  const route = (html: string, resolve: ArtifactResolver, oneDocument = false, fetches?: Fetches) => {
    let navigated = false;
    return async (r: Route) => {
      try {
        const request = r.request();
        // (Any frame's: a frame's text is not the page's, and a navigation's frame may not be known yet.)
        if (oneDocument && request.isNavigationRequest()) {
          // No Content: browsers stay on the page (an aborted navigation would show an error page instead).
          if (navigated) return await r.fulfill({ status: 204, body: '' });
          navigated = true;
        }
        const url = new URL(request.url());
        if (url.origin === ORIGIN) {
          if (url.pathname === '/page') return await r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
          const m = /^\/api\/artifacts\/(.+)$/.exec(url.pathname);
          const found = m ? await resolve(decodeURIComponent(m[1] as string)) : undefined;
          return await (found ? r.fulfill({ status: 200, contentType: found.contentType, body: Buffer.from(found.body) }) : r.fulfill({ status: 404, body: '' }));
        }
        if (admit(url)) {
          if (!fetches) return void (await fetchAdmitted(r, url));
          fetches.pending++;
          try {
            const why = await fetchAdmitted(r, url);
            if (why) fetches.failed ??= `it loads ${fileSaid(url)}, which ${why}`;
            return;
          } finally {
            if (--fetches.pending === 0) for (const done of fetches.idle.splice(0)) done();
          }
        }
        return await r.abort('blockedbyclient');
      } catch {
        // A resolver that failed (a missing or corrupt artifact) is a 404; a page already closed needs no answer.
        await r.fulfill({ status: 404, body: '' }).catch(() => undefined);
      }
    };
  };

  /** Whole-page tiles at the page's width (at least the screen's, at most maxWidth). */
  const tilesOf = async (page: Page, screenWidth: number): Promise<Uint8Array[]> => {
    // Strings, not functions: this package compiles without the DOM library.
    const size = JSON.parse(
      String(
        await page.evaluate(
          'JSON.stringify({ w: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0, 1), h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, 1) })',
        ),
      ),
    ) as { w: number; h: number };
    const w = Math.min(Math.max(screenWidth, size.w), maxWidth);
    const tiles: Uint8Array[] = [];
    for (let y = 0; y < size.h && tiles.length < maxTiles; y += maxTile) {
      const shot = await screenshot(page, { type: 'png', fullPage: true, animations: 'disabled', clip: { x: 0, y, width: w, height: Math.min(maxTile, size.h - y) } });
      tiles.push(new Uint8Array(shot));
    }
    return tiles;
  };

  /**
   * Load the page once in a fresh context and run `use` on it, everything from opening the context to the last
   * screenshot under one deadline and the step's cancel: a page that never settles, a browser that does not open a
   * context, or a step that is cancelled, ends the load, and its context is closed (SEC-5; dispose). The launch is not
   * under them: it keeps Playwright's own launch timeout, so a slow launch is not cut off. `text` loads it for the
   * arbiter's visitor read (ShownText): on the wide screen, its scripts under a stopped clock, Math.random seeded and
   * every element an IntersectionObserver watches in view, and it reads the first document only. `check` loads byway's
   * own test page for the readiness check, on the wide screen. `drawn` is told the browser's OS sandbox setting before
   * the page's content runs (ADR-0105).
   */
  const loaded = async <T>(
    html: string,
    resolve: ArtifactResolver,
    screen: 'wide' | 'phone' | 'text' | 'check',
    signal: AbortSignal | undefined,
    use: (page: Page) => Promise<T>,
    deadline?: number,
    fetches?: Fetches,
    drawn?: RenderOptions['drawn'],
  ): Promise<T> => {
    if (signal?.aborted) throw stopped(signal);
    const text = screen === 'text';
    // A deadline that comes while a screenshot is being taken again after Chromium refused it carries that refusal as its
    // cause (B-193).
    const late = (cut: boolean, cause?: unknown) => {
      const s = Math.round(timeout / 1000);
      const also = cause === undefined ? undefined : { cause };
      if (screen === 'check') return new TestPageLate(`The page renderer did not draw byway's test page within ${s} s.`);
      if (cut) return new StepError(`The page did not finish ${text ? 'loading' : 'rendering'} in the time byway gives a page's ${text ? 'reads, so its text could not be read' : 'renders, so it could not be shown'}.`, also);
      return new StepError(text ? `The page did not finish loading within ${s} s, so its text could not be read.` : `The page did not finish rendering within ${s} s, so it could not be shown.`, also);
    };
    if (deadline !== undefined && deadline <= Date.now()) throw late(true);
    // Counted on this browser until the load lets it go, below (render-browsers.ts). After byway closed the renderer, it
    // launches nothing and this fails with byway's reason (RendererClosed).
    const b = await browsers.take();
    const phone = screen === 'phone';
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    let opening: Promise<BrowserContext> | undefined;
    let shown: Page | undefined;
    try {
      const work = (async () => {
        opening = b.newContext({
          viewport: phone ? mobile : { width, height: FOLD_HEIGHT },
          deviceScaleFactor: 1,
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
          ...(phone ? { isMobile: true, hasTouch: true } : {}),
        });
        const context = await opening;
        // Every dialog any page of this context opens (alert, confirm, prompt, also from a popup) is answered here, and
        // a failed answer is swallowed. Without a listener Playwright answers them itself, and when the deadline closes
        // the context while a page opens dialogs in a loop, its own answer rejects unhandled ("session closed") and ends
        // the process the renderer runs in, which is the engine (SEC-5).
        context.on('dialog', (dialog) => {
          (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => undefined);
        });
        if (text) {
          // The visitor read: one stopped clock for every read, so a page's scripts read the same each time.
          await context.clock.install({ time: READ_CLOCK - 1 });
          await context.clock.pauseAt(READ_CLOCK);
          await context.addInitScript({ content: VISITOR_INIT });
        }
        await context.routeWebSocket(/.*/, (ws) => ws.close());
        await context.route('**/*', route(html, resolve, text, fetches));
        const page = await context.newPage();
        shown = page;
        page.setDefaultTimeout(timeout);
        drawn?.({ osSandbox: browsers.osSandboxOf(b) ?? RENDERER_OS_SANDBOX_DEFAULT });
        await page.goto(PAGE_URL, { waitUntil: 'load', timeout });
        // A page renderer started on this browser and loaded a page: the readiness check has nothing left to prove here.
        proven.add(b);
        return use(page);
      })();
      // Whichever loses the race below still settles later; it must not become an unhandled rejection.
      work.catch(() => undefined);
      const limit = new Promise<never>((_, reject) => {
        const left = deadline === undefined ? timeout : Math.min(timeout, deadline - Date.now());
        timer = setTimeout(() => reject(late(left < timeout, lastRefusal(shown))), Math.max(left, 0));
        if (signal) {
          onAbort = () => reject(stopped(signal));
          // A cancel that came while the browser started has already fired: no event will follow.
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }
      });
      limit.catch(() => undefined);
      return await Promise.race([work, limit]);
    } catch (e) {
      // A load that failed on a browser byway closed (it shut down, or a retired browser's backstop) says so, whatever
      // Playwright's error says: a call made after the close fails only with "Target page, context or browser has been
      // closed", the text a crash gives. The deadline and a cancel keep their own.
      const why = browsers.closedWith(b);
      if (why && !(e instanceof StepError) && !signal?.aborted) throw new RendererClosed(why, { cause: e });
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      try {
        if (opening) await dispose(b, opening);
      } finally {
        await browsers.release(b);
      }
    }
  };

  /** One screen size: load the page once and take the surfaces it serves, all under one deadline. */
  const shoot = (html: string, resolve: ArtifactResolver, screen: 'wide' | 'phone', want: readonly Surface[], renderOpts: RenderOptions): Promise<SurfaceShots[]> =>
    loaded(
      html,
      resolve,
      screen,
      renderOpts.signal,
      async (page) => {
        const phone = screen === 'phone';
        await page.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true');
        const out: SurfaceShots[] = [];
        // The first screen is taken before anything else touches the page: as a visitor lands.
        for (const surface of [...want].sort((a, b) => Number(b === 'fold') - Number(a === 'fold'))) {
          if (surface === 'fold') {
            await page.evaluate('window.scrollTo(0, 0)');
            out.push({ surface, tiles: [new Uint8Array(await screenshot(page, { type: 'png', animations: 'disabled' }))] });
          } else {
            out.push({ surface, tiles: await tilesOf(page, phone ? mobile.width : width) });
          }
        }
        return out;
      },
      renderOpts.deadline,
      undefined,
      renderOpts.drawn,
    );

  const render: PageRenderer['render'] = async (html, resolve, surfaces, renderOpts = {}) => {
    try {
      const wide = surfaces.filter((s) => s !== 'mobile');
      const shots = [
        ...(wide.length ? await shoot(html, resolve, 'wide', wide, renderOpts) : []),
        ...(surfaces.includes('mobile') ? await shoot(html, resolve, 'phone', ['mobile'], renderOpts) : []),
      ];
      return surfaces.map((s) => shots.find((x) => x.surface === s)!);
    } catch (e) {
      throw drawFailure(e, renderOpts.signal);
    }
  };

  return {
    render,
    async ready() {
      // Found (or launched) under the setting in force. A browser that has drawn a page has nothing left to prove; on one
      // that has not, byway's own test page is drawn and its script must run (ADR-0105). The test page is not a run's
      // content, so it never counts as a page drawn for a run (RenderOptions.drawn).
      let b: Browser;
      try {
        b = await browsers.find();
      } catch (e) {
        // A launch that failed: launchFailure's message, read with the setting the launch was made with; a renderer byway
        // had closed: its reason (render-browsers.ts launches nothing after close()). Anything else (a test seam's own
        // error) passes as it is.
        if (e instanceof RendererClosed) throw await readyFailure(e, false, opts.host, opts.lastCheck);
        if (!(e instanceof LaunchFailed)) throw e;
        throw await readyFailure(e, e.osSandbox === true, opts.host, opts.lastCheck);
      }
      if (proven.has(b)) return;
      let on = browsers.osSandboxOf(b) ?? RENDERER_OS_SANDBOX_DEFAULT;
      try {
        await loaded(
          READY_PAGE,
          noArtifacts,
          'check',
          undefined,
          async (page) => {
            const answer = String(await page.evaluate('document.title'));
            if (answer !== READY_ANSWER) throw new Error(`its script did not run (the page's title was ${JSON.stringify(answer)})`);
          },
          undefined,
          undefined,
          // The browser the test page was drawn in, which a change of setting since find() may have replaced.
          (how) => (on = how.osSandbox),
        );
      } catch (e) {
        throw await readyFailure(e, on, opts.host, opts.lastCheck);
      }
    },
    async screenshots(html, resolve, renderOpts) {
      return (await render(html, resolve, ['desktop'], renderOpts))[0]!.tiles;
    },
    async shownText(html, resolve, renderOpts = {}) {
      // A read in which a file the page loads from an admitted host did not arrive whole (a stylesheet, a script such as
      // Tailwind's browser build, a font) is not the page a visitor sees: the page is read once more, in a fresh context,
      // and if that file fails again the read fails plainly, saying which (fail closed: an unstyled read never decides
      // what a visitor sees). A failure is the read's plain step failure, as a render's is drawFailure's.
      for (let attempt = 1; ; attempt++) {
        const fetches: Fetches = { pending: 0, idle: [] };
        try {
          return await readOnce(html, resolve, renderOpts, fetches);
        } catch (e) {
          if (!(e instanceof Unloaded)) throw readFailure(e, renderOpts.signal);
          if (attempt === 1 && !renderOpts.signal?.aborted) continue;
          throw new StepError(`The page's text could not be read as a visitor sees it: ${e.message}, also when byway read the page again, and a page read without a file it loads is not the page a visitor sees.`);
        }
      }
    },
    close: () => browsers.close(),
  };

  /**
   * One visitor read (ShownText), in a fresh context. Before each step that looks at the page (once it has loaded, before
   * each sample and before the end), every file on its way from an admitted host is waited for, and the read stops
   * (Unloaded) as soon as one did not arrive whole.
   */
  function readOnce(html: string, resolve: ArtifactResolver, renderOpts: RenderOptions, fetches: Fetches): Promise<ShownText> {
    const settled = async () => {
      if (fetches.pending) await new Promise<void>((done) => fetches.idle.push(done));
      if (fetches.failed) throw new Unloaded(fetches.failed);
    };
    return loaded(
      html,
      resolve,
      'text',
      renderOpts.signal,
      async (page) => {
        // Only the first document is read. A navigation no route sees (to about:blank or about:srcdoc) replaces it, or
        // destroys the context the read runs in: either way the page's own text cannot be read. The read's functions
        // live in the first document (installed only where the init script found the page's own address), so each
        // call finds them gone once another document took its place. A move within the document (a fragment,
        // history.pushState) keeps it, so it is not one.
        const gone = () => new StepError('The page navigates away as it loads (a meta refresh, for example), so the text it shows could not be read.');
        const evaluate = async (code: string): Promise<unknown> => {
          try {
            return await page.evaluate(code);
          } catch (e) {
            if (/Execution context was destroyed|navigat/i.test((e as Error).message)) throw gone();
            throw e;
          }
        };
        const call = async (what: string): Promise<unknown> => {
          const v = JSON.parse(String(await evaluate(`(async () => { const r = window[${JSON.stringify(READ_KEY)}]; return r ? JSON.stringify(await (${what})) : 'null'; })()`))) as unknown;
          if (v === null) throw gone();
          return v;
        };
        await settled();
        if (!(await evaluate(VISITOR_BEGIN))) throw gone();
        await call('r.loadAll()');
        await page.clock.runFor(SETTLE_MS);
        const sample = async () => {
          await settled();
          await call('r.sample()');
        };
        await sample();
        const height = Number(await call('r.scroll(0)'));
        const step = Math.max(STEP_PX, Math.ceil(height / MAX_STEPS));
        let steps = 0;
        for (let y = 0; y < height && steps < MAX_STEPS; y += step, steps++) {
          await call(`r.scroll(${y})`);
          await page.clock.runFor(STEP_MS);
          await sample();
        }
        await call('r.scroll(1e9)');
        await page.clock.runFor(STEP_MS);
        await sample();
        // Back at the top, the clock runs on to the same total on every page, in the same steps, so the page is
        // sampled at the same instants however long it is (a slide a carousel shows only late is seen on every page).
        await call('r.scroll(0)');
        for (let k = steps; k <= MAX_STEPS; k++) {
          await page.clock.runFor(STEP_MS);
          await sample();
        }
        await settled();
        return (await call('r.final()')) as ShownText;
      },
      renderOpts.deadline,
      fetches,
      renderOpts.drawn,
    );
  }
}
