/** What the page renderer offers byway: its surfaces and options, the text a page shows with its markers, and the hosts a page may load from (pages.ts says how the parts fit). */
import type { Surface } from '../types.ts';

/** One surface's screenshots: whole-page tiles top to bottom, or the single first-screen shot. */
export interface SurfaceShots {
  surface: Surface;
  tiles: Uint8Array[];
}

export interface RenderOptions {
  /** Stops the render (closing its page) when aborted: the step was cancelled. */
  signal?: AbortSignal;
  /**
   * The time (as Date.now()) by which the load must finish, as well as within the renderer's own timeout: reads that
   * share one deadline share its time (a VOICE question's two reads, inside an activity's one minute). A render's two
   * screen sizes share it too; no step gives a render one yet (tests do, so a plain page after a stuck one has none).
   */
  deadline?: number;
  /**
   * Told, for each load of the page, the OS sandbox setting of the browser it is drawn in, before the page's content
   * runs: a step whose pages were drawn with the sandbox off says so (the run's note; ADR-0105).
   */
  drawn?: (how: { osSandbox: boolean }) => void;
}

/** Serves `/api/artifacts/<id>` requests from the artifact store; undefined is a 404. */
export type ArtifactResolver = (artifactId: string) => Promise<{ body: Uint8Array; contentType: string } | undefined>;

/**
 * The text of a page as a visitor sees it (VOICE's arbiter, ADR-0081): read by the runner's Chromium with JavaScript on,
 * at 1440 × 900, the screen the critic's wide renders use.
 *
 * How the page is read (the visitor read). The page's scripts run under a stopped clock set to one instant (READ_CLOCK)
 * that moves only as the read moves it, the same way each time, with Math.random seeded and animation frames run on that
 * clock twenty times a second; every IntersectionObserver is told at once that each element it watches is in view (a
 * visitor scrolls to every part of the page). Once the page has loaded, the line marks of a marked copy are taken out of
 * its text (a mark may stand in several text nodes, as where a script puts each letter of a heading in an element of its
 * own), its web fonts and images are loaded (lazy ones now), and the clock runs 1.5 s. The page is then scrolled from the
 * top in steps of 720 px (longer on a page taller than 21,600 px, so there are at most 30), then to its end, then back to
 * the top, where the clock runs on in the same steps; at each step a scroll event is dispatched, the clock runs 0.2 s and
 * the page is sampled, so every page is sampled at the same 33 instants, 1.5 s to 7.9 s after it loaded. Before the read
 * looks at the page (once loaded, before each sample, before the end) it waits for every file on its way from an admitted
 * host; a file that does not arrive whole stops the read, which is made once more, then fails (shownText). A sample takes
 * every animation and transition to its end and holds an endless one at the next of eight points of its cycle. Then, if
 * the document changed since the last sample (a script's change, seen by a mutation observer) or an animation runs, it
 * measures each text node a style shows (visible, with an ink of at least 0.05: the alpha of its fill colour, or of a
 * stroke, times its opacity counting filter: opacity()), unless it was measured with its present text where it is now
 * (its box and what clips it); else it measures nothing, so text a fixed header holds keeps the place it was measured at.
 * A node keeps the measurement where most of its characters are seen, then one taken while it was on the screen, then
 * the later one. So a section a script reveals as the visitor scrolls, by its opacity or by moving it into
 * view (a slide, a flip), a carousel's slides that move or fade and a ticker are read where they show, even when the
 * script hides them again on the way back. Whether a node is laid out at all is read at the end: a slide a script hides
 * by switching its display is read as not laid out unless it shows at the read's last instant. A node whose text a
 * script changed after its last measurement is measured at the end, and so is a node shown at the end that moved since
 * its measurement (an endless pulse, a tween that settled later, a slide moved on), so that how its characters sit
 * beside their neighbours is judged where it stands then. Each measurement notes until when it held: the first sample
 * at which its node was not shown where it was measured (hidden by a style, or elsewhere), and the first at which the
 * node no longer stood there (not laid out, or elsewhere). The last sample holds each endless animation at the first point
 * of its cycle; at the end each is held at every other point in turn, and each node shown at the last instant that such
 * an animation can move is measured again where it stands at that point (a motion a script draws is not such a one).
 *
 * What a character is. Each character (code point) that is not HTML whitespace, in the body's text nodes (not in a
 * script, a style, a textarea, a title, a template or a noscript), in document order:
 * - not laid out (its node has no box at the end of the read: display none, a closed details, an option, a canvas's
 *   or video's fallback, the content of a box with content-visibility: hidden, which skips its content only where
 *   layout containment applies, not on an inline box or a table row; text in a display: contents element is laid out
 *   where its parent is): not in the text, and not listed;
 * - shown: where it was measured, every clip keeps the middle of its box: every ancestor whose overflow is hidden or clip
 *   or that has paint containment (an absolutely or fixed positioned element escapes those below its containing block),
 *   an absolutely or fixed positioned ancestor's `clip` rect, and the bounding box of an ancestor's clip-path inset(),
 *   circle(), ellipse() or polygon() (one with no area keeps nothing), each in the box's own points where a transform
 *   turns, scales or skews it or CSS zoom scales it (a 3D matrix that keeps the box's own plane flat, as AOS's flip at
 *   rest, perspective(2500px) rotateY(0), is read as flat; a box whose place cannot be told, under a turn in 3D, keeps
 *   nothing, and the line marks of the text it hides are listed in `unplaced`); its middle is not short of the page's
 *   top or start edge (where no scrolling reaches), nor, when the page's overflow is hidden, beyond the screen's width or
 *   (down the page) its height; and it is not in the band an ellipsis takes at the end of a line a box cuts short
 *   (text-overflow: ellipsis on a box whose content overflows it, or the last line of a line-clamp box; on a box whose
 *   plane map is not the identity, as in vertical or turned text or a box a transform or zoom scales, from the box's own
 *   points along the line's own axes, and where those cannot be told, the whole box). Text in a marquee is measured by
 *   the marquee's own box, through which it scrolls;
 * - hidden from sight: laid out, but not shown (a screen-reader-only class; opacity, a clear text fill or a colour almost
 *   clear that leave it less than 0.05 of ink, and svg text by its fill and fill-opacity, or its stroke; font size 0; a
 *   character whose middle a box or a clip cuts off, such as a sliver of a row a box of fixed height cuts; cut off by an
 *   ellipsis; moved off the page).
 * A character with no box of its own (a zero-width or combining one) goes with the character before it in its text
 * node, or, opening the node, with the first after it that has one.
 * Not detected: text covered by another element, painted behind an ancestor's background or coloured as it, turned
 * away from the screen, clipped by a clip-path given by url() or path() or by a mask, or faint or small but over those
 * thresholds (opacity 0.06, a 3 px font); text inside a shadow root is not read.
 *
 * The fields:
 * - `text`: the shown characters in document order, each pair of neighbours with one separator between them, from
 *   where their boxes are and what lies between them in the document. None between a drop cap (the first letter of a
 *   block, with any punctuation before it, that the block or one it begins styles with a floated ::first-letter or an
 *   initial letter) and the rest of its word. The rest is judged from their boxes: at the read's last instant, where
 *   both are shown then (so an item that keeps moving is judged beside its neighbour where both stand), and, where an
 *   endless animation can move either, at every other point of its cycle where both are shown, glued if glued at any;
 *   else where they were measured, if both were shown there at one sample, or, never shown together, if both stood
 *   there side by side at one sample, laid out, one of them hidden by a style (a word a script reveals after its
 *   neighbour and hides again before the read comes back), not in one place (two nodes whose boxes overlap by more than
 *   half, as slides stacked and shown in turn). Else they were never side by side (a carousel's slides, stacked or on a
 *   track that moved on): a line break where the edge of a box lies between them, else as the text runs them (a space
 *   where whitespace lies between, else none). From the boxes, along the line their text runs along: each text node's
 *   frame (its line's direction and its block's) comes from its element's writing mode and the plane map of every
 *   transform and CSS zoom up to the page; two neighbours whose frames run within 10 degrees are judged along their
 *   common line from their corners (each character along the line its own advance, across it all of its outline), so
 *   flex items set top to bottom, or turned, with no gap show glued; neighbours whose frames run further apart, or whose
 *   corners cannot be told, are apart where their shapes stand further apart than the tolerance and glued where they
 *   meet, and where only their bounding boxes are known (a turn in 3D, a turn near an eighth of a turn) and those meet,
 *   a box's edge between them is never read as parting them: none, marked TURNED (in one flow of text, as the text runs
 *   them). Two pieces of vertical or turned text across a box's edge more than four times the font size apart along
 *   their line are apart across boxes (a line break) where the second stands after the first (in their direction), or
 *   where either stands in a box positioned out of the flow (absolutely or fixed) that the other is not in; else as
 *   follows. Then:
 *   REVERSED when a visitor sees the second before the first on one row (two characters of one direction: a letter by
 *   its script, a digit left to right, Arabic-Indic digits and the Arabic decimal and thousands separators included,
 *   with a number's own signs, a currency or percent sign beside its digits or a point, comma, colon, slash, plus or
 *   minus between two; punctuation or a symbol by the letters around it in its
 *   text node when those on both sides agree, else by its block's direction), except two apart in a paragraph or box of
 *   the other direction, which a visitor reads in that direction's order (punctuation beside a number resolves as the
 *   bidi algorithm resolves it, the number counting as right to left there). In one flow of text where right-to-left
 *   text is involved (either character, or the direction either is laid out in), a space where whitespace between them
 *   is laid out wider than the tolerance, else none, wherever the runs' order puts them. Where the two differ in
 *   direction, or either runs against the direction it is laid out in (its block's, or an isolating element's, as a
 *   dir attribute's), across a box's edge, between the boxes' text on that row. None when a visitor sees
 *   them glued (on one row, no more than a tenth of the smaller font size apart, whatever lies between them, as for
 *   flex items with no gap; or on two rows a word is broken over, with nothing between; the gap is measured between
 *   the parts of the two boxes a visitor sees, so a character its box cuts off part of ends at the cut); a line break
 *   when they are apart and the edge of a box of its own lies between them (a block, a flex or grid item, a table cell,
 *   a floated or positioned box, an inline block, a button, an image or a control) or a forced break does (a `<br>`, a
 *   newline a white-space style keeps); else a space (apart within one flow of text: on one row, or on rows the text
 *   wraps over with whitespace between). A row is an overlap across the line of at least half the shorter box; across
 *   a box's edge, also any overlap across it where the text of each one's box on its row stands beside the other's along
 *   the line, not over it (an item raised or lowered beside the next: a margin, padding or relative offset beside
 *   align-items: flex-start), and where a line height is set smaller than the letters, their middles nearer than half
 *   their line heights together (which two rows of their own never are): there, where the two meet along the line (no
 *   more than the tolerance apart), none, marked OFFSET, since whether a visitor sees them apart cannot be told. A run of
 *   characters with no glyph (a no-break or other space that is not HTML whitespace, a zero-width or format character)
 *   takes the separator of the visible characters on either side of it wherever those stand glued. HIDDEN_HERE follows
 *   the shown character after which text a visitor does not see stands, hidden from sight or in an
 *   element that is not laid out (or begins the text). In a marked copy (page-arbiter.ts), the line marks stand beside
 *   the characters they mark;
 * - `linked`: the same with each link's (`a[href]`) characters wrapped in markers: LINK_OPEN, the link's index in
 *   `hrefs` in the digits from LINK_DIGIT_0, LINK_INDEX_END, the characters, LINK_CLOSE;
 * - `hidden`: each run of characters hidden from sight within one text node, in document order: its text (whitespace
 *   collapsed, ends trimmed, line marks kept) and its link's href, or null;
 * - `unlaid`: the line marks found in text that is not laid out;
 * - `unplaced`: the line marks found in text hidden from sight by a box whose place the read cannot tell;
 * - `title`: document.title;
 * - `generated`: see below.
 */
export interface ShownText {
  title: string;
  text: string;
  linked: string;
  /** Each link's href attribute, by index. */
  hrefs: string[];
  hidden: [text: string, href: string | null][];
  unlaid: string;
  /**
   * The line marks found in text hidden from sight where a box clips it whose place on the screen the read cannot tell
   * (a box turned in 3D that hides its overflow): only to say why a line is not offered. A read without it has none.
   */
  unplaced?: string;
  /**
   * The text a stylesheet adds (CSS generated content, the strings of a ::before's or ::after's `content`) on each
   * element that shows it with no text of the page's own beside it (an empty element, an icon), in document order. A
   * read without it (the e2e scenarios' model) has none.
   */
  generated?: string[];
  /**
   * Where in `text` a line break stands between two characters on one row, apart across a box's edge (a flex item's, a
   * chip's), not on rows of their own: only to say so when a write is refused. A read without it has none.
   */
  rowBreaks?: number[];
}

/** The markers in ShownText.linked: noncharacters, which a page does not show. */
export const LINK_OPEN = '﷐';
export const LINK_INDEX_END = '﷑';
export const LINK_CLOSE = '﷒';
/** The digit 0 of a link's index; 1 to 9 follow it. */
export const LINK_DIGIT_0 = 0xfde0;
/** The marks page-arbiter.ts puts into a copy of a page: a line's start, its end (each followed by its number), the number's end. */
export const LINE_START = '﷓';
export const LINE_END = '﷔';
export const NUMBER_END = '﷕';
/** In ShownText.text: text hidden from sight stands here; and two neighbours a visitor sees in the other order. */
export const HIDDEN_HERE = '﷭';
export const REVERSED = '﷮';
/** In ShownText.text: text that is not laid out stands here (it tells why a line is not offered; it is not compared). */
export const GONE_HERE = '﷬';
/**
 * In ShownText.text: two neighbours read as glued only because the read cannot measure how they sit (vertical or
 * turned text it does not read: a turn in 3D, a turn near an eighth of a turn, where only their bounding boxes are
 * known and those meet; see ShownText).
 */
export const TURNED = '﷫';
/**
 * In ShownText.text: two neighbours across a box's edge, offset across their line (one raised or lowered beside the
 * next, as a flex item with a margin, padding or relative offset), that meet along it: read as glued only because the
 * read cannot tell whether a visitor sees them apart (see ShownText).
 */
export const OFFSET = '﷪';

export interface PageRenderer {
  /** PNG tiles of the whole page on a wide screen, top to bottom. */
  screenshots(html: string, resolve: ArtifactResolver, opts?: RenderOptions): Promise<Uint8Array[]>;
  /** The page as each surface shows it, in the order asked. */
  render(html: string, resolve: ArtifactResolver, surfaces: readonly Surface[], opts?: RenderOptions): Promise<SurfaceShots[]>;
  /** The text the page shows a visitor, read with JavaScript on (VOICE's arbiter; see ShownText). */
  shownText(html: string, resolve: ArtifactResolver, opts?: RenderOptions): Promise<ShownText>;
  /**
   * Starts the shared browser, or finds it running, under the sandbox setting in force, and draws byway's own test page
   * in it, with a script, the first time it is asked on that browser: so a run that will need the renderer is refused
   * before anything is spent when its page renderer cannot start (in its sandbox, when that is on). Rejects with a plain
   * step failure; one for a sandbox that cannot start says why on this computer and the fix. The browser it starts is
   * the one later renders reuse.
   */
  ready(): Promise<void>;
  /**
   * Closes the renderer's browsers (ADR-0106), for good: a render, read or readiness check asked of it afterwards fails
   * with "byway closed the page renderer as it shut down", and nothing is launched again.
   */
  close(): Promise<void>;
}

/** Hosts a rendered page may load from (spec §3.2). Everything else is blocked. */
export const RENDER_ALLOWLIST: readonly string[] = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com'];

/** Whether a rendered page may load `url` from the network: HTTPS from an allowlisted host. */
export function allowedUrl(url: URL, hosts: ReadonlySet<string>): boolean {
  return url.protocol === 'https:' && hosts.has(url.hostname);
}

/**
 * A file a page loads, as a read that failed on it names it: its origin and path, cut to 120 characters. Never its query
 * string or fragment: the reason reaches the step's error, which the run view shows and stores, and a query can carry
 * what the page passed along (the automated security review of 2026-10-16).
 */
export function fileSaid(url: URL): string {
  const where = `${url.origin}${url.pathname}`;
  return where.length > 120 ? `${where.slice(0, 117)}...` : where;
}

/** A private origin the page is served from, so relative artifact routes resolve without touching the network. */
export const ORIGIN = 'http://byway-render.localhost';
/** The address the page is served at. */
export const PAGE_URL = `${ORIGIN}/page`;
