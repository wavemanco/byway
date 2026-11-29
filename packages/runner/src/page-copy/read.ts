/** The page reader: a web page's copy deck, one line per run of visible text, and the blocks browsers show (page-copy.ts says how the parts fit). */
import { attributesOf, decodeText, isHtmlSpace, noHtmlSpace, squashHtml, type Token, tokenize } from '../html-tokens.ts';

/**
 * Formatting that sits inside a line of text (a deck run); any other tag ends the run, even one browsers show inline
 * (font, label, ins, del, button, img, svg), as does an end tag at which browsers end a block (see BLOCK).
 */
export const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
/**
 * Elements browsers show as blocks by their default stylesheet: text on either side of one's start tag, or of the end
 * tag that closes it, shows on separate lines, as it does on either side of a <br>. Every other element shows inline
 * (formatting, font, label, ins, del, images, svg, controls, custom elements) or not at all (script, a hidden element),
 * so removing what stood between two runs of text with only those between them would run the two together. A form is
 * left out: browsers ignore a form inside another. The table parts are blocks only inside a table (TABLE_PART).
 */
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'dd', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'head', 'header', 'hgroup', 'hr', 'html', 'legend', 'li', 'listing', 'main', 'menu', 'nav', 'ol', 'p', 'plaintext', 'pre', 'search', 'section', 'summary', 'ul', 'xmp', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th']);
/** Outside a table, browsers ignore these tags. */
const TABLE_PART = new Set(['caption', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th']);
/** A table's tags: an element holding one is never removed (markOf, removal.ts). */
export const TABLE_TAGS = new Set(['table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th']);
/** A table and its parts: the innermost open one says whether content stands in a cell (see OpenElements.fosters). */
const TABLE_STRUCT = new Set(['table', ...TABLE_PART]);
/**
 * WHATWG's "special" elements (HTML namespace): an end tag for an element that is neither special nor formatting is
 * ignored when one of these is open inside it, and the adoption agency closes formatting past them, leaving them open.
 */
const SPECIAL = new Set(['address', 'applet', 'area', 'article', 'aside', 'base', 'basefont', 'bgsound', 'blockquote', 'body', 'br', 'button', 'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dir', 'div', 'dl', 'dt', 'embed', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'iframe', 'img', 'input', 'keygen', 'li', 'link', 'listing', 'main', 'marquee', 'menu', 'meta', 'nav', 'noembed', 'noframes', 'noscript', 'object', 'ol', 'p', 'param', 'plaintext', 'pre', 'script', 'search', 'section', 'select', 'source', 'style', 'summary', 'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul', 'wbr', 'xmp']);
/** Inside svg or math, the elements that are special and bound a scope (integration points). */
const FOREIGN_SCOPE = new Set(['foreignobject', 'desc', 'title', 'mi', 'mo', 'mn', 'ms', 'mtext', 'annotation-xml']);
/** The adoption agency's formatting elements. */
const FORMATTING = new Set(['a', 'b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u']);
/**
 * What an end tag does not reach past ("has an element in scope"), with the adoption agency's markers and a list box:
 * an end tag for an element open outside a cell, a caption, a table, an object, a marquee, a template or a list box is
 * ignored inside it.
 */
const SCOPE = new Set(['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template', 'select']);
/** End tags browsers close by scope: the element and everything still open inside it. */
const SCOPED_END = new Set(['address', 'article', 'aside', 'blockquote', 'button', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'hgroup', 'listing', 'main', 'menu', 'nav', 'ol', 'pre', 'search', 'section', 'summary', 'ul', 'dd', 'dt', 'applet', 'marquee', 'object']);
const HEADING = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
/** Start tags that end an open p (WHATWG "close a p element"; a table only in no-quirks mode, so not here). */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'header', 'hgroup', 'main', 'menu', 'nav', 'ol', 'p', 'search', 'section', 'summary', 'ul', ...HEADING, 'pre', 'listing', 'form', 'li', 'dd', 'dt', 'plaintext', 'hr', 'xmp']);
/** What may stand in the head: any other start tag ends it. */
const HEAD_CONTENT = new Set(['base', 'basefont', 'bgsound', 'link', 'meta', 'noframes', 'noscript', 'script', 'style', 'template', 'title']);
/**
 * The adoption agency runs at most eight times, each time past one block opened inside the link: an </a> (or the next
 * <a>) with eight or more blocks open inside the link leaves it open in browsers.
 */
const AAA_DEPTH = 8;
/** Elements a person sees without text: a link or button holding one keeps a visible face. */
export const EMBEDDED = new Set(['img', 'svg', 'picture', 'video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'input', 'select', 'textarea', 'button']);
/**
 * Raw text that is markup, not copy (page behaviour, or text the deck does not offer): an element holding one is kept, so
 * its bytes stay. Textarea and iframe are EMBEDDED.
 */
export const RAW_KEPT = new Set(['script', 'style', 'noscript', 'template', 'xmp', 'noembed', 'noframes', 'plaintext']);
/** Blocks whose removal (when emptied) leaves no hole: everything else (a cell, a <dd>, a wrapper) is kept empty. */
export const TEXT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'figcaption']);
/**
 * Markup inside which browsers may stop, skip or resume a link the page leaves open (table modes and cells, the
 * formatting markers, a list box, svg and math): in its reach, byway cannot tell a link's words without building the
 * tree.
 */
const UNCLEAR = new Set(['table', 'caption', 'colgroup', 'col', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'applet', 'object', 'marquee', 'template', 'select', 'svg', 'math']);

/** A hook other parts of the page may use: an element carrying one is never removed. */
export const isHook = (name: string): boolean => ['id', 'for', 'name', 'role'].includes(name) || name.startsWith('data-') || (name.startsWith('aria-') && name !== 'aria-label');
/** A name for a link or button without text. */
export const isNameAttr = (name: string): boolean => name === 'aria-label' || name === 'aria-labelledby' || name === 'title';
export const hookOf = (raw: string): string | undefined => attributesOf(raw).find((a) => isHook(a.name))?.name;
export const hasHook = (raw: string): boolean => hookOf(raw) !== undefined;
/** Elements whose non-empty alt is their text alternative, so it names a link or button holding them. */
export const ALT_NAMED = new Set(['img', 'area', 'input']);

/** Shown text with the notation's characters escaped. A trailing backslash is escaped when a bracket of the notation follows. */
export function escMarks(t: string, followedByMark = false): string {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    const next = t[i + 1];
    if (c === '[' || c === ']') out += `\\${c}`;
    else if (c === '\\' && ((next !== undefined && '[]\\'.includes(next)) || (next === undefined && followedByMark))) out += '\\\\';
    else out += c;
  }
  return out;
}

export type Seg = { kind: 'out' | 'link'; text: string };
export const displayOf = (texts: Seg[]): string => texts.map((t, i) => (t.kind === 'link' ? `[${escMarks(t.text, true)}]` : escMarks(t.text, i < texts.length - 1))).join('');

interface Slot {
  /** Text token indices: the text between two non-text tokens. */
  toks: number[];
  /** The non-text token that ends it. */
  end: number;
  /** Deck runs: text separated by tags outside INLINE, and by end tags at which browsers end a block. */
  region: number;
  /** Blocks as browsers show them: text separated by the tags at which browsers start a new line (see BLOCK). A run lies in one. */
  vregion: number;
  /** The inline elements opened in its run and still open: how many, and the outermost one's start token (-1: none). */
  depth: number;
  outer: number;
  /** Offered: outside the head (the title aside) and outside <pre>. */
  visible: boolean;
  /** Shown by browsers: outside the head and the title, and not inside a hidden block (the hidden attribute, a closed dialog). */
  rendered: boolean;
  /** The outermost closed link holding it (its start token). */
  link?: number;
}
export interface El {
  start: number;
  end?: number;
  name: string;
  /**
   * An <a> whose end is where browsers end it, not its own closing tag: the next <a ...> or </a> tag, or the page's
   * end. Its words are read in that reach.
   */
  virtual?: true;
  /**
   * A virtual link's own closing tag in the markup, when the reader matched one (an <a> written around another): its
   * removal span. A virtual link with none is never removed.
   */
  markupEnd?: number;
  /**
   * Closed by its own end tag while it was the innermost open element, with nothing inside it ignored, closed out of
   * order or closed by another end tag: its tokens hold whole elements, as browsers read them. Only such an element is
   * removed.
   */
  balanced?: true;
  /** Inside svg or math. */
  foreign?: true;
  /** A block as browsers show it (its start tag was a line break, see BLOCK). */
  block?: true;
  /** A hidden element (the hidden attribute, a closed dialog, a datalist, a canvas): nothing inside it shows. */
  hidden?: true;
  /**
   * A hidden element browsers show inline (outside BLOCK): its text would sit inside a line a person sees, so it is not
   * offered (a hidden block is offered as its own lines: a script or the reader may open it).
   */
  concealed?: true;
  /** An <a> a later <a> start tag ends in browsers: closing it implicitly after that is not out of order. */
  superseded?: true;
  /** Its start tag ended other elements (an open p, li, heading or the head): it is never balanced. */
  endsOthers?: true;
}
/** The tokens an element's removal takes, to its last one: its own closing tag in the markup. */
export const spanEnd = (el: El): number | undefined => (el.virtual ? el.markupEnd : el.end);
interface SlotSeg {
  kind: 'out' | 'link';
  slots: number[];
  link?: number;
}
export interface Unit {
  slots: number[];
  segs: SlotSeg[];
  marked: boolean;
  text: string;
  display: string;
  /**
   * The whitespace before the line's first word, per slot that held it (slot order), and after its last word (last
   * slot first). Placement keeps each piece in its own slot, at the same end, wherever the new words go, so the gap
   * beside an empty icon stays where it was.
   */
  lead: Map<number, string>;
  trail: Map<number, string>;
  wholeLink?: number;
  block: number;
  /** In the reach of a tangled link (see readPageCopy): byway cannot tell which of its words are link words. */
  tangled?: true;
  /** The line's parts as the deck shows them: outside links, or one link's words (whitespace collapsed, ends trimmed). */
  words: Seg[];
}

/** A page read for its copy. */
export interface PageDeck {
  tokens: Token[];
  slots: Slot[];
  els: Map<number, El>;
  units: Unit[];
  slotEndingAt: Int32Array;
  blockOfRegion: Map<number, number>;
  /** The start token of the first tangled link: every line from it on cannot be changed. */
  tangledAt?: number;
  /**
   * The tokens that bound a virtual link's reach (its start tag, and the next <a> tag that ends it), each with the
   * other end (the page's length when it runs to the end): an element holding one end and not the other is kept.
   */
  reachEnds: Map<number, number[]>;
  /** Every <a> and </a> tag, in order. */
  aTags: number[];
  /** Start tags (and void tags) browsers move out of a table (OpenElements.fosters): never removed, nor what holds one. */
  fostered: Uint8Array;
  /**
   * Lines of the page that are not offered (VOICE's arbiter found no place where a browser shows them, ADR-0081): their
   * text is the page's own, like text the deck never offers, and stays byte for byte. In reading order.
   */
  unoffered: Unit[];
}

/** An <a> with an address is a link; one without is a placeholder (browsers show its words plain). */
const hasHref = (t: Token): boolean => t.kind === 'tag' && attributesOf(t.raw).some((a) => a.name === 'href');
/**
 * A control a person activates, which must keep a name: a button, a link, or an <a> without an address that a script
 * or a role makes one (role, tabindex or an on... handler). A placeholder <a> (a name or id only) may be left empty.
 */
export function isControl(p: PageDeck, el: El): boolean {
  if (el.name === 'button') return true;
  if (el.name !== 'a') return false;
  return attributesOf(p.tokens[el.start]!.raw).some((a) => a.name === 'href' || a.name === 'role' || a.name === 'tabindex' || a.name.startsWith('on'));
}

type TagToken = Extract<Token, { kind: 'tag' }>;
const lastOf = (xs: readonly number[]): number => (xs.length ? xs[xs.length - 1]! : -1);
/**
 * A hidden element: the hidden attribute, a dialog that is not open, a datalist, or a canvas, whose content is the
 * fallback only a browser without scripting shows (a visitor sees the canvas itself, like noscript content).
 */
function hiddenTag(t: TagToken): boolean {
  if (t.name === 'datalist' || t.name === 'canvas') return true;
  if (t.name !== 'dialog' && !/hidden/i.test(t.raw)) return false;
  const names = attributesOf(t.raw).map((a) => a.name);
  return names.includes('hidden') || (t.name === 'dialog' && !names.includes('open'));
}

/**
 * The elements the reader holds open, as a stack of start tokens, with end tags matched as browsers match them
 * (WHATWG tree construction, without building the tree):
 * - p, li, dd, dt, the headings and the block end tags close the element (any heading for a heading) and everything
 *   open inside it, unless a scope boundary (a table, a cell, a caption, an object, a marquee, a template, a list box)
 *   is open inside it; table parts close within their table. "</p>" with no p open makes an empty p, and "</br>" is a
 *   <br>, so both break the line;
 * - a formatting end tag (a, b, em, font, ...) closes its element; when a special element (a block, a control) is open
 *   inside it, browsers' adoption agency closes the formatting element and leaves the block open, and so does the
 *   reader (the element stays on the stack, closed, until the block above it closes);
 * - any other end tag closes its element unless a special element is open inside it; then browsers ignore it;
 * - "</body>" and "</html>" close nothing.
 * Start tags end what browsers end for them (implicitly: such an element keeps no end): a block ends an open p, an li
 * an open li and a dd or dt an open dd or dt (unless a block other than a div, an address or a p is open inside it), a
 * heading a heading that is the innermost element, and body content the head; an <a> marks an open <a> superseded.
 * Browsers ignore a table part outside a table, an html start tag after anything else, a body start tag once the body
 * has begun (explicitly, or implicitly with text or a start tag that does not belong in the head), a head once the head
 * or the body has begun, and a form inside a form: the reader opens no element for them, so none of them breaks a line. Foster parenting and the reconstruction of formatting are not modelled (links
 * are read where browsers end them, see readPageCopy); an element browsers foster-parent is marked (fosters), and never
 * removed. Lookups go through stacks of positions per name and per kind,
 * so each tag costs a constant amount, amortized.
 */
class OpenElements {
  readonly open: number[] = [];
  /** Out-of-order events so far (an ignored end tag, an element closed implicitly or past a block): see El.balanced. */
  private dirty = 0;
  private readonly dirtyAt = new Map<number, number>();
  private readonly byName = new Map<string, number[]>();
  private readonly special: number[] = [];
  private readonly scope: number[] = [];
  private readonly tableScope: number[] = [];
  /** Positions of open table structure (TABLE_STRUCT): the innermost says whether content sits in a cell. */
  private readonly tableCtx: number[] = [];
  /** Positions of open special elements other than address, div and p: an li, dd or dt start tag stops at one. */
  private readonly hardSpecial: number[] = [];
  private headSeen = false;
  /** A start tag or text has been read (browsers have made the html element): a later <html> is ignored. */
  private started = false;
  /**
   * The body has begun, explicitly or as browsers begin it implicitly (text, or a start tag that does not belong in the
   * head): a later <body> is ignored, as is a <head>.
   */
  private bodyBegun = false;
  /** Positions of open elements outside INLINE (for the block a run belongs to); closed ones are skipped lazily. */
  private readonly blocks: number[] = [];
  preDepth = 0;
  hiddenDepth = 0;
  /** Open concealed elements (El.concealed): their content is not offered. */
  concealDepth = 0;
  /** Open svg or math <title> elements: their text is a tooltip, not shown. A self-closed one opens nothing. */
  foreignTitleDepth = 0;
  private readonly els: Map<number, El>;
  constructor(els: Map<number, El>) {
    this.els = els;
  }

  /** The position of the innermost open element with this name, or -1. */
  named(name: string): number {
    return lastOf(this.byName.get(name) ?? []);
  }
  /** The head is open: its content is not shown. */
  get inHead(): boolean {
    return this.named('head') >= 0;
  }
  /**
   * Text that is not whitespace, outside the title: browsers end an open head there and put the text in the body ("in
   * head" and "before head"), so a <head> after it is ignored. Whether it ended the head.
   */
  text(): boolean {
    this.headSeen = true;
    this.started = true;
    this.bodyBegun = true;
    const k = this.named('head');
    if (k < 0) return false;
    this.endImplicitly(k);
    return true;
  }
  /** Browsers ignore this start tag: no element opens. */
  ignores(t: TagToken): boolean {
    if (t.foreign) return false;
    const n = t.name;
    if (TABLE_PART.has(n)) return this.named('table') < 0;
    if (n === 'html') return this.started;
    if (n === 'body') return this.bodyBegun;
    if (n === 'head') return this.headSeen || this.bodyBegun;
    if (n === 'form') return this.named('form') >= 0 && this.named('template') < 0;
    return false;
  }
  /** Note a start tag, ignored or not (after asking `ignores`): anything but the html, the head and head content begins the body. */
  sawStart(t: TagToken): void {
    this.started = true;
    if (t.foreign || (!HEAD_CONTENT.has(t.name) && t.name !== 'html' && t.name !== 'head')) this.bodyBegun = true;
  }
  /**
   * The ends browsers imply for a start tag they do not ignore (see the class comment). Whether it ended any element:
   * then the element it opens is never removed (without its start tag, what it ended would run on past it).
   */
  startTag(t: TagToken): boolean {
    if (t.foreign) return false;
    const depth = this.open.length;
    const n = t.name;
    if (n === 'head') this.headSeen = true;
    else if (this.inHead && !HEAD_CONTENT.has(n)) this.endImplicitly(this.named('head'));
    if (n === 'li' || n === 'dd' || n === 'dt') {
      const k = n === 'li' ? this.named('li') : Math.max(this.named('dd'), this.named('dt'));
      if (k >= 0 && lastOf(this.hardSpecial) <= k) this.endImplicitly(k);
    }
    if (CLOSES_P.has(n)) {
      const k = this.named('p');
      if (k >= 0 && k > Math.max(lastOf(this.scope), this.named('button'))) this.endImplicitly(k);
    }
    if (HEADING.includes(n) && this.open.length && HEADING.includes(this.els.get(this.open.at(-1)!)!.name)) this.endImplicitly(this.open.length - 1);
    return this.open.length < depth;
  }
  /**
   * Browsers move this start tag's element out of the table, before it (foster parenting): it stands in a table, a row
   * group, a row or a column group, outside any cell or caption (a row opened inside a cell ends the cell in browsers,
   * and the reader keeps that row innermost). The reader does not move it, so it never removes it (see markOf, removal.ts).
   */
  fosters(t: TagToken): boolean {
    if (t.foreign || TABLE_STRUCT.has(t.name) || t.name === 'col' || t.name === 'script' || t.name === 'style' || t.name === 'template') return false;
    const k = lastOf(this.tableCtx);
    return k >= 0 && !['td', 'th', 'caption'].includes(this.els.get(this.open[k]!)!.name);
  }
  /** Whether a start tag browsers do not ignore starts a new line (see BLOCK): read before the element is pushed. */
  startBreaks(t: TagToken): boolean {
    if (t.foreign || this.hiddenDepth > 0) return false;
    if (t.name === 'br') return true;
    return BLOCK.has(t.name) && !hiddenTag(t);
  }
  push(i: number, t: TagToken, block: boolean, endsOthers = false): void {
    const name = t.name;
    // Browsers end an open <a> (outside a cell, a table or a list box) where the next <a> starts.
    if (name === 'a' && !t.foreign) {
      const k = this.named('a');
      if (k >= 0 && k > lastOf(this.scope)) this.els.get(this.open[k]!)!.superseded = true;
    }
    const hidden = !t.foreign && hiddenTag(t);
    const concealed = hidden && !BLOCK.has(name);
    const el: El = { start: i, name, ...(t.foreign ? { foreign: true as const } : {}), ...(block ? { block: true as const } : {}), ...(hidden ? { hidden: true as const } : {}), ...(concealed ? { concealed: true as const } : {}), ...(endsOthers ? { endsOthers: true as const } : {}) };
    this.els.set(i, el);
    const k = this.open.length;
    this.open.push(i);
    const list = this.byName.get(name);
    if (list) list.push(k);
    else this.byName.set(name, [k]);
    if (t.foreign ? FOREIGN_SCOPE.has(name) : SPECIAL.has(name)) {
      this.special.push(k);
      if (t.foreign || !['address', 'div', 'p'].includes(name)) this.hardSpecial.push(k);
    }
    if (t.foreign ? FOREIGN_SCOPE.has(name) : SCOPE.has(name)) this.scope.push(k);
    if (!t.foreign && (name === 'html' || name === 'table' || name === 'template')) this.tableScope.push(k);
    if (!t.foreign && TABLE_STRUCT.has(name)) this.tableCtx.push(k);
    if (!INLINE.has(name)) this.blocks.push(k);
    if (name === 'pre') this.preDepth++;
    if (hidden) this.hiddenDepth++;
    if (concealed) this.concealDepth++;
    if (t.foreign && name === 'title') this.foreignTitleDepth++;
    this.dirtyAt.set(i, this.dirty);
  }
  /** The innermost open element outside INLINE (its start token), or -1. */
  innermostBlock(): number {
    while (this.blocks.length && this.isClosed(lastOf(this.blocks))) this.blocks.pop();
    return this.blocks.length ? this.open[lastOf(this.blocks)]! : -1;
  }
  /** Open special elements started after token `tok`. */
  specialsAfter(tok: number): number {
    let lo = 0;
    let hi = this.special.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.open[this.special[mid]!]! > tok) hi = mid;
      else lo = mid + 1;
    }
    return this.special.length - lo;
  }
  /** Match an end tag; whether it breaks the line in browsers. */
  endTag(i: number, t: TagToken): boolean {
    const name = t.name;
    const ignored = (breaks = false) => {
      this.dirty++;
      return breaks;
    };
    const within = (k: number, bound: number) => (k >= 0 && k >= bound ? this.close(k, i) : ignored());
    if (t.foreign) return within(this.named(name), 0);
    if (name === 'br') {
      this.started = this.bodyBegun = true;
      return ignored(this.hiddenDepth === 0);
    }
    if (name === 'p') {
      const k = this.named('p');
      if (k >= 0 && k > Math.max(lastOf(this.scope), this.named('button'))) return this.close(k, i);
      return ignored(this.hiddenDepth === 0 && this.named('select') < 0);
    }
    if (name === 'li') return within(this.named('li'), Math.max(lastOf(this.scope), this.named('ol'), this.named('ul')) + 1);
    if (HEADING.includes(name)) return within(Math.max(...HEADING.map((h) => this.named(h))), lastOf(this.scope) + 1);
    if (TABLE_PART.has(name) || name === 'table') return within(this.named(name), lastOf(this.tableScope));
    if (name === 'select') return within(this.named('select'), 0);
    if (FORMATTING.has(name)) {
      const k = this.named(name);
      if (k < 0 || lastOf(this.scope) > k) return ignored();
      if (lastOf(this.special) < k) return this.close(k, i);
      // A block opened inside it: browsers close the formatting here and leave the block open.
      const el = this.els.get(this.open[k]!)!;
      this.release(k);
      el.end = i;
      this.dirty++;
      return false;
    }
    if (SCOPED_END.has(name)) return within(this.named(name), lastOf(this.scope));
    if (name === 'body' || name === 'html') return ignored();
    return within(this.named(name), lastOf(this.special));
  }

  private isClosed(k: number): boolean {
    return k >= this.open.length || this.els.get(this.open[k]!)!.end !== undefined;
  }
  /** The element at position k leaves the open set (popped, or closed past a block). */
  private release(k: number): void {
    const el = this.els.get(this.open[k]!)!;
    const list = this.byName.get(el.name)!;
    if (lastOf(list) === k) list.pop();
    if (lastOf(this.special) === k) this.special.pop();
    if (lastOf(this.hardSpecial) === k) this.hardSpecial.pop();
    if (lastOf(this.scope) === k) this.scope.pop();
    if (lastOf(this.tableScope) === k) this.tableScope.pop();
    if (lastOf(this.tableCtx) === k) this.tableCtx.pop();
    if (el.name === 'pre') this.preDepth--;
    if (el.hidden) this.hiddenDepth--;
    if (el.concealed) this.concealDepth--;
    if (el.foreign && el.name === 'title') this.foreignTitleDepth--;
  }
  /** End the element at position k and everything open inside it, as browsers end them for a start tag: no end. */
  private endImplicitly(k: number): void {
    for (let j = this.open.length - 1; j >= k; j--) if (this.els.get(this.open[j]!)!.end === undefined) this.release(j);
    this.open.length = k;
    while (this.open.length && this.isClosed(this.open.length - 1)) this.open.pop();
    while (this.blocks.length && lastOf(this.blocks) >= this.open.length) this.blocks.pop();
  }
  /** Close the element at position k with end tag i, and everything open inside it (closed implicitly). */
  private close(k: number, i: number): boolean {
    let breaks = false;
    let implicit = false;
    for (let j = this.open.length - 1; j > k; j--) {
      const inner = this.els.get(this.open[j]!)!;
      if (inner.end !== undefined) continue; // closed past a block before: already released
      this.release(j);
      if (!inner.superseded) implicit = true;
      if (inner.block) breaks = true;
    }
    const el = this.els.get(this.open[k]!)!;
    if (!implicit && !el.endsOthers && this.dirty === this.dirtyAt.get(el.start)) el.balanced = true;
    if (implicit) this.dirty++;
    this.release(k);
    el.end = i;
    this.open.length = k;
    while (this.open.length && this.isClosed(this.open.length - 1)) this.open.pop();
    while (this.blocks.length && lastOf(this.blocks) >= this.open.length) this.blocks.pop();
    return breaks || !!el.block;
  }
}

/**
 * Read a page's copy deck (one pass over its tokens, plus link membership by token index). `notOffered` holds the
 * indices of lines (in the deck read without it) that are not offered: they become the page's own text.
 */
export function readPageCopy(html: string, notOffered?: ReadonlySet<number>): PageDeck {
  // Browsers read a start tag named "image" as <img> (tree construction): an image, void.
  const tokens = tokenize(html).map((t) => (t.kind === 'tag' && !t.closing && !t.foreign && t.name === 'image' ? { ...t, name: 'img' } : t));
  const slots: Slot[] = [];
  const els = new Map<number, El>();
  const open = new OpenElements(els);
  const slotEndingAt = new Int32Array(tokens.length + 1).fill(-1);
  const fostered = new Uint8Array(tokens.length);
  let region = 0;
  let vregion = 0;
  // The inline elements opened in the current run and still open (start tokens), with their positions by name.
  const inline: number[] = [];
  const inlineAt = new Map<string, number[]>();
  let inTitle = false;
  // The block a region belongs to: the innermost open non-inline element when the region starts (for <br> runs).
  const blockOfRegion = new Map<number, number>();
  blockOfRegion.set(0, -1);
  // At each <a> tag, the special elements open that started after the <a> tag before it (see AAA_DEPTH).
  const aDepth = new Map<number, number>();
  let prevA = -1;
  const next = (): Omit<Slot, 'end'> => ({
    toks: [],
    region,
    vregion,
    depth: inline.length,
    outer: inline.length ? inline[0]! : -1,
    visible: (!open.inHead || inTitle) && open.preDepth === 0 && open.concealDepth === 0,
    rendered: !open.inHead && !inTitle && open.hiddenDepth === 0 && open.foreignTitleDepth === 0,
  });
  let cur = next();
  tokens.forEach((t, i) => {
    if (t.kind === 'text') {
      if (!inTitle && noHtmlSpace(t.raw) !== '' && open.text() && !cur.toks.length) {
        // Text in the head ended it: the text is the body's, and starts a run of its own. It continues the body's first
        // screen line, as browsers show it (the head showed nothing, and a later <body> is ignored).
        region++;
        inline.length = 0;
        inlineAt.clear();
        blockOfRegion.set(region, open.innermostBlock());
        cur = next();
      }
      cur.toks.push(i);
      return;
    }
    slotEndingAt[i] = slots.length;
    slots.push({ ...cur, end: i });
    let breaks = false;
    if (t.kind === 'tag') {
      const name = t.name;
      if (name === 'a') {
        aDepth.set(i, open.specialsAfter(prevA));
        prevA = i;
      }
      // The html <title> is RCDATA: one text token, then its end tag. An svg or math <title> is an element like any other
      // there (a self-closed one opens nothing, and its svg's end closes an open one), so OpenElements tracks it.
      if (name === 'title' && !t.foreign) inTitle = !t.closing;
      // A start tag opens an element unless it is void or honours its self-closing flag (in svg or math, and <svg/>
      // and <math/> themselves); browsers ignore "/>" on other HTML elements, so "<a href=x/>" and "<span/>" open one.
      // Browsers ignore some start tags altogether (see OpenElements.ignores).
      const ignored = !t.closing && open.ignores(t);
      const opens = !t.closing && !ignored && !VOID.has(name) && !(t.selfClosing && (t.foreign || name === 'svg' || name === 'math'));
      if (!t.closing) {
        open.sawStart(t);
        const endsOthers = !ignored && open.startTag(t);
        if (!ignored && open.fosters(t)) fostered[i] = 1;
        breaks = !ignored && open.startBreaks(t);
        if (opens) open.push(i, t, breaks, endsOthers);
      } else breaks = open.endTag(i, t);
      if (!INLINE.has(name) || breaks) {
        region++;
        inline.length = 0;
        inlineAt.clear();
        blockOfRegion.set(region, name === 'br' ? (blockOfRegion.get(region - 1) ?? -1) : open.innermostBlock());
      } else if (opens) {
        const at = inlineAt.get(name);
        if (at) at.push(inline.length);
        else inlineAt.set(name, [inline.length]);
        inline.push(i);
      } else if (t.closing) {
        const k = lastOf(inlineAt.get(name) ?? []);
        if (k >= 0) {
          while (inline.length > k) {
            const s = inline.pop()!;
            inlineAt.get(els.get(s)!.name)!.pop();
          }
        }
      }
    }
    if (breaks) vregion++;
    cur = next();
  });
  slotEndingAt[tokens.length] = slots.length;
  slots.push({ ...cur, end: tokens.length });
  // Where browsers end each link (an <a> with an address; one without is a placeholder, and its words are plain). A
  // link ends at the next <a ...> or </a> tag, wherever the markup puts it: a link the page leaves open (an unclosed
  // <a>, "<a href=x/>", or one a misnested closing tag pops) is opened again in each following block until then, and
  // an <a> inside another ends the first. Such a link's end is read as browsers read it (virtual), so the deck,
  // placement, the verifier and the lock see the words a browser shows as its words. Where browsers may stop, skip or
  // resume it, byway cannot tell without building the tree: the link is tangled, keeps the markup's reading, and every
  // line from it on cannot be changed. That is when its reach holds UNCLEAR markup, when something UNCLEAR opened inside
  // it is still open at its own </a> (an </a> behind a cell, a caption, an object, a marquee, a table or a list box is
  // ignored: the reader does not match it), or when eight or more blocks opened inside it are open where it ends.
  let tangledAt: number | undefined;
  const reachEnds = new Map<number, number[]>();
  const pair = (x: number, y: number) => {
    const r = reachEnds.get(x);
    if (r) r.push(y);
    else reachEnds.set(x, [y]);
  };
  const aTags: number[] = [];
  tokens.forEach((t, i) => {
    if (t.kind === 'tag' && t.name === 'a') aTags.push(i);
  });
  {
    let at = 0;
    // Each link's reach runs to the next <a> tag, so the reaches do not overlap and the scans are linear.
    for (const el of [...els.values()].filter((e) => e.name === 'a').sort((x, y) => x.start - y.start)) {
      while (at < aTags.length && aTags[at]! <= el.start) at++;
      const n = at < aTags.length ? aTags[at]! : tokens.length;
      if (!hasHref(tokens[el.start]!)) continue;
      const deep = (aDepth.get(n) ?? 0) >= AAA_DEPTH;
      if (el.end === n) {
        // Closed by its own </a>, with no <a> inside: browsers read it the same, unless something UNCLEAR it holds is
        // still open there, or the adoption agency runs out of turns.
        let clear = !deep;
        for (let t = el.start + 1; clear && t < n; t++) {
          const tk = tokens[t]!;
          const inner = els.get(t);
          if (tk.kind === 'tag' && UNCLEAR.has(tk.name) && inner && (inner.end === undefined || inner.end > n)) clear = false;
        }
        if (!clear) tangledAt ??= el.start;
        continue;
      }
      let clear = !el.foreign && !deep;
      for (let t = el.start + 1; clear && t < n; t++) {
        const tk = tokens[t]!;
        if (tk.kind === 'tag' && UNCLEAR.has(tk.name)) clear = false;
      }
      if (clear) {
        if (el.end !== undefined) el.markupEnd = el.end;
        el.end = n;
        el.virtual = true;
        pair(el.start, n);
        if (n < tokens.length) pair(n, el.start);
      } else tangledAt ??= el.start;
    }
  }
  // Link membership: the outermost closed link holding the slot (a link spanning a <br> covers slots in two units).
  const aEls = [...els.values()].filter((e) => e.name === 'a' && e.end !== undefined && hasHref(tokens[e.start]!)).sort((x, y) => x.start - y.start);
  let ai = 0;
  const aStack: El[] = [];
  slots.forEach((s, k) => {
    const startTok = k === 0 ? -1 : slots[k - 1]!.end;
    while (aStack.length && aStack.at(-1)!.end! < s.end) aStack.pop();
    while (ai < aEls.length && aEls[ai]!.start <= startTok) {
      const e = aEls[ai++]!;
      while (aStack.length && aStack.at(-1)!.end! < e.start) aStack.pop();
      if (e.end! >= s.end) aStack.push(e);
    }
    const outer = aStack.find((e) => e.start <= startTok && s.end <= e.end!);
    if (outer) s.link = outer.start;
  });
  const page: PageDeck = { tokens, slots, els, units: [], slotEndingAt, blockOfRegion, reachEnds, aTags, fostered, unoffered: [] };
  const byRegion = new Map<number, number[]>();
  slots.forEach((s, i) => {
    if (!s.visible) return;
    const a = byRegion.get(s.region);
    if (a) a.push(i);
    else byRegion.set(s.region, [i]);
  });
  for (const ids of byRegion.values()) {
    const text = (xs: number[]) => squashHtml(xs.map((s) => slotText(page, s)).join(''));
    // The run's slots by the outermost inline element holding them (none: the run's own text), in one pass.
    const own: number[] = [];
    const byTop = new Map<number, number[]>();
    for (const i of ids) {
      const top = slots[i]!.outer;
      if (top < 0) own.push(i);
      else {
        const g = byTop.get(top);
        if (g) g.push(i);
        else byTop.set(top, [i]);
      }
    }
    const tops = [...byTop.entries()].filter(([, g]) => text(g)).map(([top]) => top);
    // A block of links side by side (a nav) reads as one line per link, not one glued line.
    const sideBySide = !text(own) && tops.length >= 2 && tops.every((t) => els.get(t)?.name === 'a' && hasHref(tokens[t]!));
    const groups = sideBySide ? tops.map((top) => byTop.get(top)!) : [ids];
    for (const g of groups) if (text(g)) page.units.push(makeUnit(page, g));
  }
  page.units.sort((a, b) => a.slots[0]! - b.slots[0]!);
  // A tangled link may reach the page's end, so every line with text after its start tag is flagged.
  if (tangledAt !== undefined) {
    page.tangledAt = tangledAt;
    for (const u of page.units) {
      const k = u.slots.at(-1)!;
      if (k > 0 && slots[k - 1]!.end >= tangledAt) u.tangled = true;
    }
  }
  if (notOffered?.size) {
    page.unoffered = page.units.filter((_, i) => notOffered.has(i));
    page.units = page.units.filter((_, i) => !notOffered.has(i));
  }
  return page;
}

export const slotRaw = (p: PageDeck, s: number): string => p.slots[s]!.toks.map((i) => p.tokens[i]!.raw).join('');
export const slotText = (p: PageDeck, s: number): string => decodeText(slotRaw(p, s));
/** Slots wholly inside an element (for a virtual link, its reach): a contiguous range, by token index. */
export function inside(p: PageDeck, el: El, end = el.end!): number[] {
  const a = p.slotEndingAt[el.start]! + 1;
  const b = p.slotEndingAt[end]!;
  const r: number[] = [];
  for (let s = a; s <= b; s++) r.push(s);
  return r;
}
/** Slots in an element's removal span (see spanEnd): for a virtual link, to its own closing tag. */
const spanSlots = (p: PageDeck, el: El): number[] => inside(p, el, spanEnd(el)!);

function makeUnit(p: PageDeck, g: number[]): Unit {
  const segs: SlotSeg[] = [];
  for (const s of g) {
    const link = p.slots[s]!.link;
    const last = segs.at(-1);
    if (last && last.link === link) last.slots.push(s);
    else segs.push(link === undefined ? { kind: 'out', slots: [s] } : { kind: 'link', slots: [s], link });
  }
  // A link without words in this line is not a part of it.
  for (const s of segs) {
    if (s.kind === 'link' && !squashHtml(s.slots.map((x) => slotText(p, x)).join(''))) {
      s.kind = 'out';
      delete s.link;
    }
  }
  const merged: SlotSeg[] = [];
  for (const s of segs) {
    const last = merged.at(-1);
    if (last && last.kind === 'out' && s.kind === 'out') last.slots.push(...s.slots);
    else merged.push({ ...s, slots: [...s.slots] });
  }
  // Alternate out/link/out…, with an empty out segment where two links touch or at an edge.
  const alt: SlotSeg[] = [];
  for (const s of merged) {
    if (s.kind === 'link' && (alt.length === 0 || alt.at(-1)!.kind === 'link')) alt.push({ kind: 'out', slots: [] });
    alt.push(s);
  }
  if (!alt.length || alt.at(-1)!.kind === 'link') alt.push({ kind: 'out', slots: [] });
  const outText = alt.filter((s) => s.kind === 'out').map((s) => s.slots.map((x) => slotText(p, x)).join('')).join('');
  const links = alt.filter((s) => s.kind === 'link');
  const marked = links.length > 1 || (links.length === 1 && squashHtml(outText) !== '');
  const texts = normSegs(alt.map((s) => ({ kind: s.kind, text: s.slots.map((x) => slotText(p, x)).join('') })));
  // Edge whitespace per slot, up to the first (and back to the last) slot with anything else in it. A unit always
  // has such a slot (its text is not empty), so no slot is counted in both.
  const edge = (order: number[], re: RegExp) => {
    const m = new Map<number, string>();
    for (const s of order) {
      const raw = slotRaw(p, s);
      const ws = re.exec(raw)![0];
      m.set(s, ws);
      if (ws.length < raw.length) break;
    }
    return m;
  };
  const region = p.slots[g[0]!]!.region;
  const text = texts.map((t) => t.text).join('');
  return {
    slots: g,
    segs: marked ? alt : [{ kind: 'out', slots: g }],
    marked,
    text,
    words: marked ? texts : [{ kind: links.length === 1 ? 'link' : 'out', text }],
    display: marked ? displayOf(texts) : escMarks(texts.map((t) => t.text).join('')),
    lead: edge(g, /^[ \t\n\f\r]*/),
    trail: edge([...g].reverse(), /[ \t\n\f\r]*$/),
    ...(!marked && links.length === 1 ? { wholeLink: links[0]!.link! } : {}),
    block: p.blockOfRegion.get(region) ?? -1,
  };
}

/** Segments as a reader sees them: whitespace at a link's edges moves outside it; runs collapse to one space; ends trimmed. */
export function normSegs(segs: Seg[]): Seg[] {
  const s = segs.map((x) => ({ ...x }));
  s.forEach((x, i) => {
    if (x.kind !== 'link') return;
    if (/^[ \t\n\f\r]/.test(x.text)) {
      x.text = x.text.replace(/^[ \t\n\f\r]+/, '');
      if (s[i - 1]) s[i - 1]!.text += ' ';
    }
    if (/[ \t\n\f\r]$/.test(x.text)) {
      x.text = x.text.replace(/[ \t\n\f\r]+$/, '');
      if (s[i + 1]) s[i + 1]!.text = ` ${s[i + 1]!.text}`;
    }
  });
  let prevSpace = true;
  for (const x of s) {
    let out = '';
    for (const c of x.text) {
      if (isHtmlSpace(c)) {
        if (!prevSpace) {
          out += ' ';
          prevSpace = true;
        }
      } else {
        out += c;
        prevSpace = false;
      }
    }
    x.text = out;
  }
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i]!.text === '') continue;
    s[i]!.text = s[i]!.text.replace(/ $/, '');
    break;
  }
  return s;
}

/** The deck's lines as the person is shown them. */
export const deckLines = (p: PageDeck): string[] => p.units.map((u) => u.display);
