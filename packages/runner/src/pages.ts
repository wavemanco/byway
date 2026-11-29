/**
 * RENDER for web pages (spec §3.1 `view`, §3.2), with Playwright Chromium. A page is rendered as the surfaces the
 * protocol's RENDER makes (06-runbook §1) and the critic, defect-check and tells-sweep prompts name (RENDER-1):
 * - `desktop`: the whole page on a wide screen, 1440 px wide;
 * - `mobile`: the whole page on a phone, 390 × 844 (a mobile viewport, so the page's own viewport tag applies);
 * - `fold`: the first screen as a visitor lands, 1440 × 900, not scrolled.
 * Whole pages are tiled into screenshots at most 2576 px tall, and at most 2576 px wide (a page wider than its screen
 * is shot as wide as it overflows, so the overflow shows). Motion is reduced; the network is blocked except an
 * allowlist (Google Fonts, jsDelivr, unpkg, cdnjs), checked on every redirect hop too and held to a byte cap per
 * response (render-fetch.ts), and the local artifact route, served from the artifact store, and WebSockets and
 * non-proxied WebRTC are blocked as well (ENG-14).
 *
 * A render is bounded (SEC-5): everything from opening the page's context to the last screenshot runs under one
 * deadline. A page that never settles (a script that loops after load) has its context closed, which stops its
 * renderer, and the render fails with a plain message that is not retried. A render whose step is cancelled stops the
 * same way, and so does one whose browser does not open a context. Dialogs the page opens (alert, confirm, prompt, even
 * in a loop) are dismissed by byway, and a dismissal that fails because the page was closed is swallowed, so such a page
 * cannot end the engine's process. A browser that crashed, disconnected or failed to launch is launched again on the
 * next render (ENG-14). Renders share one browser. A render whose page does not close in time retires that browser
 * rather than closing it under the others: new renders launch another, the renders still on it finish there, and byway
 * closes it when the last of them ends, at the latest one render's limit plus the close limit after it was retired; a
 * browser process that does not answer that close is killed by Playwright 30 s later (render-browsers.ts; ADR-0106).
 *
 * The renderer is shared by every medium, not only web pages: it draws C1 views of model-written HTML and JavaScript,
 * web-page references given as HTML, and the cards a GREAT critic sees whenever a lineup mixes forms (BLIND-1), which
 * decode reference images people upload and images providers return. All of that is untrusted, so its Chromium is
 * started in one place with one stated policy (F18; ADR-0084): chromiumLaunchOptions() says how; launchChromium() is the
 * only production launch and takes only the OS sandbox setting, so no caller can add a flag; Chromium's environment holds
 * no provider key, nothing secret-looking and nothing from the secrets file; and a Chromium that cannot start fails every
 * use with one plain message that is not retried.
 *
 * Chromium runs inside its OS sandbox unless the person switched it off in Settings (ADR-0105). The setting is the
 * store's, read before each load (render-browsers.ts): a change applies from the next load, and the loads under way
 * finish on the browser they started on. A sandbox that cannot start says why on this computer and the fix (sandbox.ts);
 * a sandboxed failure Chromium gave no reason for names the sandbox as one possible cause. ready() draws byway's own
 * test page, with a script, the first time it is asked on each browser, so the sandboxed page renderer itself has
 * started before a run that needs it spends anything, and once byway's last start-up check found the sandbox cannot
 * start here, its failure says so as that check does; checkRenderer() draws the test page at start-up and, to tell
 * whether the sandbox is the cause, tries the other setting on that test page, within a limit of its own.
 *
 * The same renderer, launched as stated above, reads the text a page shows a visitor, for VOICE's arbiter (ADR-0081):
 * the page is loaded with JavaScript on, as a visitor and the critic's renders see it, under the same allowlist, request
 * filter (every redirect hop and the byte cap included) and deadline as a render, and only its first document is read:
 * a later navigation the request filter sees (a meta refresh to an address, a script setting location) gets No
 * Content, a move within the document (a fragment, history.pushState) keeps it, and a page that navigates away where no
 * route sees it (a meta refresh to about:blank) is a plain StepError. Its scripts run under a stopped clock and a seeded
 * Math.random, so a page reads the same each time; the page is scrolled through and back, and what each character
 * shows is measured from its box (ShownText). It runs under the same sandbox setting as a render.
 *
 * The code is in pages/ (B-189): contract.ts (the surfaces and options, ShownText and its markers, the allowlist, the
 * address a page is served at), launch.ts (launchChromium and chromiumLaunchOptions, Chromium on disk, launchFailure),
 * render.ts (playwrightPages, its renders and reads), visitor.ts (the read inside Chromium), check.ts (checkRenderer)
 * and failures.ts (drawFailure, readFailure, the screenshot's further tries); this file re-exports the names the rest of
 * byway uses.
 */
export type { Surface } from './types.ts';
export { isSurface, SURFACES } from './surfaces.ts';
export { allowedUrl, type ArtifactResolver, fileSaid, GONE_HERE, HIDDEN_HERE, LINE_END, LINE_START, LINK_CLOSE, LINK_DIGIT_0, LINK_INDEX_END, LINK_OPEN, NUMBER_END, OFFSET, type PageRenderer, RENDER_ALLOWLIST, type RenderOptions, REVERSED, type ShownText, type SurfaceShots, TURNED } from './pages/contract.ts';
export { browsersFolder, chromiumLaunchOptions, launchChromium, launchFailure, type LaunchFailureOptions, type LaunchSetting, RENDERER_OS_SANDBOX_DEFAULT } from './pages/launch.ts';
export { playwrightPages, type PlaywrightPagesOptions, storeLastCheck, storeOsSandbox } from './pages/render.ts';
export { checkRenderer, type RendererCheck, type RendererCheckOptions, type RendererCheckProgress, rendererCheckWithin, rendererLine } from './pages/check.ts';
export { drawFailure, readFailure } from './pages/failures.ts';
