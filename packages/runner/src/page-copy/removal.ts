/** The one removal rule that placement and the verifier share (page-copy.ts says how the parts fit). */
import { attributesOf, isHtmlSpace, noHtmlSpace } from '../html-tokens.ts';
import { ALT_NAMED, type El, EMBEDDED, hasHook, hookOf, INLINE, isControl, isHook, isNameAttr, type PageDeck, RAW_KEPT, slotText, spanEnd, TABLE_TAGS, TEXT_BLOCKS } from './read.ts';
import { type PageEdit } from './edit.ts';

// ---- removal: the one rule placement and the verifier share --------------------------------------------------------

/** Prefix counts over the page's tokens, built once per page when removals are weighed (see markOf). */
interface Marks {
  /** Start tags of elements a person sees without text (EMBEDDED). */
  embedded: Int32Array;
  /**
   * Start tags that are embedded, carry a hook, or that browsers move out of a table (PageDeck.fostered), and markup that
   * is not the person's copy (a script, style, noscript, template or other raw text, a comment): an element holding one
   * is never removed, so those bytes stay.
   */
  kept: Int32Array;
  /** Start tags whose own aria-label or aria-labelledby, or (an image's) alt, is filled: they name what holds them. */
  naming: Int32Array;
}
const marksOf = new WeakMap<PageDeck, Marks>();
function markOf(p: PageDeck): Marks {
  const have = marksOf.get(p);
  if (have) return have;
  const n = p.tokens.length;
  const m: Marks = { embedded: new Int32Array(n + 1), kept: new Int32Array(n + 1), naming: new Int32Array(n + 1) };
  const filled = (attrs: { name: string; value: string }[], names: (n: string) => boolean) => attrs.some((a) => names(a.name) && a.value.trim() !== '');
  p.tokens.forEach((t, i) => {
    let e = 0;
    let k = 0;
    let nm = 0;
    if (t.kind === 'other') k = 1;
    // A table or a part of one, start or end tag: removing what holds it would change the table (round 7 removed an
    // emptied <sub> holding a <td> that ended its cell in browsers).
    else if (t.kind === 'tag' && TABLE_TAGS.has(t.name)) k = 1;
    if (t.kind === 'tag' && !t.closing) {
      const attrs = attributesOf(t.raw);
      e = EMBEDDED.has(t.name) ? 1 : 0;
      k = k || e || RAW_KEPT.has(t.name) || attrs.some((a) => isHook(a.name)) || p.fostered[i] ? 1 : 0;
      nm = filled(attrs, (x) => x === 'aria-label' || x === 'aria-labelledby' || (x === 'alt' && ALT_NAMED.has(t.name))) ? 1 : 0;
    }
    m.embedded[i + 1] = m.embedded[i]! + e;
    m.kept[i + 1] = m.kept[i]! + k;
    m.naming[i + 1] = m.naming[i]! + nm;
  });
  marksOf.set(p, m);
  return m;
}
/** How many marks lie in tokens a..b (inclusive); 0 when the range is empty. */
export const within = (xs: Int32Array, a: number, b: number): number => (b < a ? 0 : xs[b + 1]! - xs[a]!);

/** Something inside the element shows without text: an image, an icon, a control. */
export const showsWithoutText = (p: PageDeck, el: El): boolean => within(markOf(p).embedded, el.start + 1, el.end! - 1) > 0;

/**
 * Something names the element without its words, as a screen reader would name it: its own aria-label,
 * aria-labelledby or title, or inside it an image's alt or an element's own aria-label or aria-labelledby (each
 * non-empty; an empty alt marks an image as decoration).
 */
export function namedWithoutText(p: PageDeck, el: El): boolean {
  if (attributesOf(p.tokens[el.start]!.raw).some((a) => isNameAttr(a.name) && a.value.trim() !== '')) return true;
  return within(markOf(p).naming, el.start + 1, el.end! - 1) > 0;
}

/** The first index in sorted `xs` whose value is at least `v`. */
function lowerBound(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Tokens a..b hold one end of a virtual link's reach and not the other. Reaches run between consecutive <a> tags, so
 * only the first and the last <a> tag inside can pair with one outside.
 */
function crossesReach(p: PageDeck, a: number, b: number): boolean {
  const lo = lowerBound(p.aTags, a);
  const hi = lowerBound(p.aTags, b + 1) - 1;
  if (lo > hi) return false;
  return [p.aTags[lo]!, p.aTags[hi]!].some((t) => p.reachEnds.get(t)?.some((o) => o < a || o > b));
}

/**
 * An emptied element may go, from its start tag to its own closing tag: inline or a text block, outside svg and math,
 * with nothing inside that carries a hook or shows without text, and neither one browsers move out of a table (foster
 * parenting, which the reader does not model) nor one holding such an element. It must be balanced (El.balanced):
 * closed by its own end tag as browsers close it, with every element inside it whole, so removing it leaves no end tag
 * browsers would ignore and takes no start tag of a block browsers end later. A link the page leaves open (virtual, with no closing tag
 * of its own) never goes; nor does an element holding one end of a virtual link's reach and not the other (removing it
 * would move where browsers end that link). An <a> written around another goes whole, the inner link with it.
 */
export function removable(p: PageDeck, el: El): boolean {
  const end = spanEnd(el);
  if (end === undefined || !el.balanced || el.foreign) return false;
  if (!INLINE.has(el.name) && !TEXT_BLOCKS.has(el.name)) return false;
  if (within(markOf(p).kept, el.start, end) > 0) return false;
  return !crossesReach(p, el.start, end);
}

/**
 * The <br> runs deleted lines leave inside their block: a deleted line takes the run that ends it; a deleted last
 * line takes the run that ends the last kept line before it. Returns token indices.
 */
export function brRuns(p: PageDeck, deletedUnits: Set<number>): number[] {
  const out: number[] = [];
  const byBlock = new Map<number, number[]>();
  p.units.forEach((u, i) => {
    const a = byBlock.get(u.block);
    if (a) a.push(i);
    else byBlock.set(u.block, [i]);
  });
  for (const [block, us] of byBlock) {
    if (block < 0 || us.length < 2 || !us.some((i) => deletedUnits.has(i))) continue;
    // The <br> run after unit k: <br> tags (no hooks) between its last slot and the next text or block edge.
    const runAfter = (k: number): number[] => {
      const run: number[] = [];
      for (let t = p.slots[p.units[us[k]!]!.slots.at(-1)!]!.end; t < p.tokens.length; t++) {
        const tk = p.tokens[t]!;
        if (tk.kind === 'tag' && tk.name === 'br') {
          if (hasHook(tk.raw) || p.fostered[t]) return [];
          run.push(t);
        } else if (tk.kind === 'text' && noHtmlSpace(tk.raw)) break;
        else if (tk.kind === 'tag' && !INLINE.has(tk.name)) break;
      }
      return run;
    };
    us.forEach((ui, k) => {
      if (!deletedUnits.has(ui)) return;
      if (k + 1 < us.length) {
        out.push(...runAfter(k));
        return;
      }
      let j = k - 1;
      while (j >= 0 && deletedUnits.has(us[j]!)) j--;
      if (j >= 0) out.push(...runAfter(j));
    });
  }
  return [...new Set(out)];
}

/** Union-find over regions: removing a block or a <br> joins the regions on its two sides; never join two with text. */
class Regions {
  private readonly parent: Int32Array;
  private readonly text: Uint8Array;
  constructor(hasText: (r: number) => boolean, n: number) {
    this.parent = new Int32Array(n + 1);
    this.text = new Uint8Array(n + 1);
    for (let r = 0; r <= n; r++) {
      this.parent[r] = r;
      this.text[r] = hasText(r) ? 1 : 0;
    }
  }
  find(r: number): number {
    let x = r;
    while (this.parent[x] !== x) x = this.parent[x]!;
    let y = r;
    while (this.parent[y] !== x) {
      const n = this.parent[y]!;
      this.parent[y] = x;
      y = n;
    }
    return x;
  }
  wouldJoin(a: number, b: number): boolean {
    const x = this.find(a);
    const y = this.find(b);
    return x !== y && this.text[x] === 1 && this.text[y] === 1;
  }
  join(a: number, b: number): void {
    const x = this.find(a);
    const y = this.find(b);
    if (x === y) return;
    this.parent[x] = y;
    this.text[y] = this.text[x]! | this.text[y]!;
  }
}

/**
 * Tokens that show nothing between two slots of a line, read from the slot on their right going left (an inline
 * element opening, or a comment) or from the slot on their left going right (an inline element closing, or a comment).
 * Words placed across only these from a kept word stay beside it; across anything else (an empty icon's closing tag, a
 * link's end) they would land on the far side of something a person sees. Placement only.
 */
export function opensFormatting(p: PageDeck, tok: number): boolean {
  const t = p.tokens[tok];
  return !!t && (t.kind === 'other' || (t.kind === 'tag' && !t.closing && INLINE.has(t.name) && p.els.has(tok)));
}
export function closesFormatting(p: PageDeck, tok: number): boolean {
  const t = p.tokens[tok];
  return !!t && (t.kind === 'other' || (t.kind === 'tag' && t.closing && INLINE.has(t.name)));
}

export const deletedUnitsOf = (p: PageDeck, edit: PageEdit): Set<number> =>
  new Set(p.units.map((_, i) => i).filter((i) => {
    const l = edit.lines[i]!;
    return l.changed && l.text === '';
  }));

/** Prefix counts over the page's slots of those that satisfy `f`. */
export function slotCounts(p: PageDeck, f: (s: number) => boolean): Int32Array {
  const x = new Int32Array(p.slots.length + 1);
  for (let s = 0; s < p.slots.length; s++) x[s + 1] = x[s]! + (f(s) ? 1 : 0);
  return x;
}
/** The slots inside tokens a..b, where a is a start tag: a contiguous range [first, last] (empty when last < first). */
export const slotSpan = (p: PageDeck, a: number, b: number): [number, number] => [p.slotEndingAt[a]! + 1, p.slotEndingAt[b]!];
/** Each slot's line (its unit's index), or -1. */
export function lineOfSlots(p: PageDeck): Int32Array {
  const line = new Int32Array(p.slots.length).fill(-1);
  p.units.forEach((u, i) => {
    for (const s of u.slots) line[s] = i;
  });
  return line;
}

/**
 * For each slot, the nearest slot at or before it (`prev`) and at or after it (`next`) that holds text browsers show, as
 * the page was (-1: none). Vregions only grow along the slots, so text beside a slot in its own block is one lookup.
 */
interface ShownText {
  prev: Int32Array;
  next: Int32Array;
}
const shownOf = new WeakMap<PageDeck, ShownText>();
function shownText(p: PageDeck): ShownText {
  const have = shownOf.get(p);
  if (have) return have;
  const n = p.slots.length;
  const x: ShownText = { prev: new Int32Array(n), next: new Int32Array(n) };
  const shown = (s: number) => p.slots[s]!.rendered && noHtmlSpace(slotText(p, s)) !== '';
  for (let s = 0, last = -1; s < n; s++) x.prev[s] = last = shown(s) ? s : last;
  for (let s = n - 1, last = -1; s >= 0; s--) x.next[s] = last = shown(s) ? s : last;
  shownOf.set(p, x);
  return x;
}
/** Text browsers show stands before slot `s` (in a slot before it), in the same block as browsers show it. */
export function shownBefore(p: PageDeck, s: number): boolean {
  const t = s > 0 ? shownText(p).prev[s - 1]! : -1;
  return t >= 0 && p.slots[t]!.vregion === p.slots[s]!.vregion;
}
/** Text browsers show stands after slot `s` (in a slot after it), in the same block as browsers show it. */
export function shownAfter(p: PageDeck, s: number): boolean {
  const t = s + 1 < p.slots.length ? shownText(p).next[s + 1]! : -1;
  return t >= 0 && p.slots[t]!.vregion === p.slots[s]!.vregion;
}
/** Token `tok` is a `name` start tag (or, with `closing`, its end tag). */
const isTag = (p: PageDeck, tok: number, name: string, closing: boolean): boolean => {
  const t = p.tokens[tok];
  return !!t && t.kind === 'tag' && t.name === name && !!t.closing === closing && !t.foreign;
};

/**
 * The `<button>` start tag before slot `s` (or the `</button>` end tag after it) with nothing a browser shows between:
 * only tags, whitespace and hidden text. Its token, or -1. Whitespace there is at the edge of the button's content.
 */
export function buttonEdge(p: PageDeck, s: number, side: 'start' | 'end'): number {
  const shows = (k: number) => p.slots[k]!.rendered && noHtmlSpace(slotText(p, k)) !== '';
  // A button's other tag between means the slot is outside that button (after its end, or before its start).
  if (side === 'start') {
    for (let k = s - 1; k >= 0; k--) {
      const tok = p.slots[k]!.end;
      if (isTag(p, tok, 'button', false)) return tok;
      if (isTag(p, tok, 'button', true) || shows(k)) return -1;
    }
    return -1;
  }
  for (let k = s; k < p.slots.length; k++) {
    const tok = p.slots[k]!.end;
    if (isTag(p, tok, 'button', true)) return tok;
    if (isTag(p, tok, 'button', false) || (k + 1 < p.slots.length && shows(k + 1))) return -1;
  }
  return -1;
}

/**
 * Whitespace a browser shows parts the text it shows nearest slot `s` on that side (in a slot at or before `s`, or at or
 * after it) from what follows it, or precedes it: that slot's text ends (or starts) with whitespace, or a rendered slot
 * between holds some.
 */
export function spaceBeside(p: PageDeck, s: number, side: 'before' | 'after'): boolean {
  const { prev, next } = shownText(p);
  const t = side === 'before' ? prev[s]! : next[s]!;
  if (t < 0) return false;
  for (let k = s; side === 'before' ? k >= t : k <= t; k += side === 'before' ? -1 : 1) {
    if (!p.slots[k]!.rendered) continue;
    const text = slotText(p, k);
    if (k === t) return isHtmlSpace(side === 'before' ? text.at(-1) : text[0]);
    if ([...text].some(isHtmlSpace)) return true;
  }
  return false;
}

/**
 * The shared rule for the whitespace a deleted line held inside an element the edit removes: it is written where the
 * element was when text browsers show stands on both sides of the element in one block, as the page was, so the lines
 * on either side stay apart ("Price: <del>$20</del><span> now </span><ins>$15</ins>" with "now" deleted). Elsewhere it
 * would sit at a block's edge, where it shows nothing, and it goes with the element. Only whitespace a browser showed is
 * kept so (a slot that is rendered): a hidden block's whitespace never showed, and it goes with the element.
 */
export function gapKept(p: PageDeck, el: El): boolean {
  const before = p.slotEndingAt[el.start]!;
  const after = p.slotEndingAt[spanEnd(el)!]! + 1;
  if (p.slots[before]!.vregion !== p.slots[after]!.vregion) return false;
  const { prev, next } = shownText(p);
  const t = prev[before]!;
  const u = next[after]!;
  return t >= 0 && u >= 0 && p.slots[t]!.vregion === p.slots[before]!.vregion && p.slots[u]!.vregion === p.slots[after]!.vregion;
}

/**
 * The removals an edit makes, given which slots hold text afterwards (placement's own result). No removal may join two
 * runs of text: neither two deck runs (two lines, or a line and text it was apart from), nor two blocks of text as
 * browsers show them (BLOCK, read.ts; so a block between two runs of text that only inline elements, such as font, label or an
 * icon, hold apart is kept, empty). Weighed for all removals together, by union-find over both.
 */
export function removalsFor(p: PageDeck, edit: PageEdit, hasText: (s: number) => boolean): { elements: number[]; brs: number[]; problems: string[] } {
  const problems: string[] = [];
  const had = slotCounts(p, (s) => noHtmlSpace(slotText(p, s)) !== '');
  const has = slotCounts(p, hasText);
  // A control's name is the words a browser shows in it: words it hides (a hidden span) name nothing.
  const shownHad = slotCounts(p, (s) => p.slots[s]!.rendered && noHtmlSpace(slotText(p, s)) !== '');
  const shownHas = slotCounts(p, (s) => p.slots[s]!.rendered && hasText(s));
  const left = ([a, b]: [number, number]) => within(had, a, b) > 0 && within(has, a, b) === 0;
  // Emptied over its removal span (a removal candidate: hidden words count, so they are never dropped), and, for a link
  // or button, over its reach (left without words a browser shows).
  const emptied = [...p.els.values()].filter((el) => spanEnd(el) !== undefined && left(slotSpan(p, el.start, spanEnd(el)!)));
  const unworded = [...p.els.values()].filter((el) => {
    if (!isControl(p, el) || el.end === undefined) return false;
    const [a, b] = slotSpan(p, el.start, el.end);
    return within(shownHad, a, b) > 0 && within(shownHas, a, b) === 0;
  });
  const runText = new Uint8Array(p.slots.at(-1)!.region + 1);
  const blockText = new Uint8Array(p.slots.at(-1)!.vregion + 1);
  p.slots.forEach((s, k) => {
    if (!hasText(k)) return;
    if (s.visible) runText[s.region] = 1;
    if (s.rendered) blockText[s.vregion] = 1;
  });
  const runs = new Regions((r) => runText[r] === 1, runText.length - 1);
  const blocks = new Regions((r) => blockText[r] === 1, blockText.length - 1);
  const before = (tok: number) => p.slots[p.slotEndingAt[tok]!]!;
  const after = (tok: number) => p.slots[p.slotEndingAt[tok]! + 1]!;
  // Removing tokens a..b joins the run and the block before a with those after b.
  const joins = (a: number, b: number) => runs.wouldJoin(before(a).region, after(b).region) || blocks.wouldJoin(before(a).vregion, after(b).vregion);
  const join = (a: number, b: number) => {
    runs.join(before(a).region, after(b).region);
    blocks.join(before(a).vregion, after(b).vregion);
  };
  // Outermost removable emptied elements, in document order; one is kept (empty) when removing it would join text, and
  // what it holds may still go.
  const elements: number[] = [];
  const cover = new Int32Array(p.tokens.length + 1).fill(-1); // the removed element (start token) covering each token
  let coveredTo = -1;
  for (const el of emptied.filter((e) => removable(p, e)).sort((a, b) => a.start - b.start)) {
    if (el.start <= coveredTo) continue;
    const end = spanEnd(el)!;
    if (joins(el.start, end)) continue;
    join(el.start, end);
    for (let t = el.start; t <= end; t++) cover[t] = el.start;
    elements.push(el.start);
    coveredTo = end;
  }
  const brs = brRuns(p, deletedUnitsOf(p, edit))
    .filter((t) => cover[t]! < 0)
    .filter((t) => {
      if (joins(t, t)) return false;
      join(t, t);
      return true;
    });
  let lineOf: Int32Array | undefined;
  for (const el of unworded) {
    const last = Math.max(el.end!, spanEnd(el) ?? 0);
    if (cover[el.start]! >= 0 && cover[el.start] === cover[last]) continue;
    const visible = showsWithoutText(p, el);
    if (!visible || !namedWithoutText(p, el)) {
      lineOf ??= lineOfSlots(p);
      const [a, b] = slotSpan(p, el.start, el.end!);
      let at = -1;
      for (let s = a; s <= b && at < 0; s++) at = lineOf[s]!;
      const hook = hookOf(p.tokens[el.start]!.raw);
      const why = [...(hook ? [`it carries ${hook}, which other parts of the page may use`] : []), ...(within(has, a, b) > 0 ? ['it holds words a browser hides'] : [])];
      problems.push(`Line ${at + 1}: this ${el.name === 'a' ? 'link' : 'button'} cannot be removed in this step${why.length ? ` (${why.join('; ')})` : ''} and would be left ${visible ? 'without a name' : 'empty'}; keep some words for it, or leave the line as it was.`);
    }
  }
  return { elements, brs, problems };
}
