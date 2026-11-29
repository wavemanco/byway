/** Deterministic placement of the person's edit into the page (page-copy.ts says how the parts fit). */
import { decodeText, escapeText, isHtmlSpace, noHtmlSpace, squashHtml } from '../html-tokens.ts';
import { type PageDeck, readPageCopy, slotRaw, slotText, spanEnd, type Unit } from './read.ts';
import type { PageEdit } from './edit.ts';
import { buttonEdge, closesFormatting, gapKept, lineOfSlots, opensFormatting, removalsFor, shownAfter, shownBefore, slotSpan, spaceBeside } from './removal.ts';
import { ownGaps } from './verify.ts';

// ---- deterministic placement --------------------------------------------------------------------------------------

/** At most this many cells in the word table (4 MB): a line of up to about a thousand words. */
const TABLE_CELLS = 1 << 20;
/** At most this many words added or removed in one changed block for its edit script (about 16 MB of trace). */
export const EDIT_MAX = 2000;

export type Pairs = [number, number][];

/** A longest common subsequence of two word lists, by the table: ties drop an old word first. */
export function tablePairs(ow: readonly string[], nw: readonly string[]): Pairs {
  const w = nw.length + 1;
  const L = new Int32Array((ow.length + 1) * w);
  for (let a = ow.length - 1; a >= 0; a--) for (let b = nw.length - 1; b >= 0; b--) L[a * w + b] = ow[a] === nw[b] ? 1 + L[(a + 1) * w + b + 1]! : Math.max(L[(a + 1) * w + b]!, L[a * w + b + 1]!);
  const pairs: Pairs = [];
  for (let a = 0, b = 0; a < ow.length && b < nw.length; ) {
    if (ow[a] === nw[b]) {
      pairs.push([a, b]);
      a++;
      b++;
    } else if (L[(a + 1) * w + b]! >= L[a * w + b + 1]!) a++;
    else b++;
  }
  return pairs;
}

/**
 * The matched words of a shortest edit script (Myers, 1986), for a block too long for the table: O((N+M)·D) time and
 * O(D²) memory for D words added or removed. Undefined when more than `maxD` differ.
 */
export function editPairs(a: readonly string[], b: readonly string[], maxD: number): Pairs | undefined {
  const n = a.length;
  const m = b.length;
  // trace[d][k + d] is the furthest x on diagonal k (y = x - k) after d edits.
  const trace: Int32Array[] = [];
  const goesDown = (prev: Int32Array, d: number, k: number) => k === -d || (k !== d && prev[k - 1 + d - 1]! < prev[k + 1 + d - 1]!);
  for (let d = 0; d <= Math.min(maxD, n + m); d++) {
    const v = new Int32Array(2 * d + 1);
    const prev = trace[d - 1];
    for (let k = -d; k <= d; k += 2) {
      let x = d === 0 ? 0 : goesDown(prev!, d, k) ? prev![k + 1 + d - 1]! : prev![k - 1 + d - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[k + d] = x;
      if (x >= n && y >= m) {
        trace.push(v);
        // Walk back: each step is one edit, then the run of matched words that followed it.
        const pairs: Pairs = [];
        let cx = n;
        let cy = m;
        for (let e = d; e > 0; e--) {
          const before = trace[e - 1]!;
          const ck = cx - cy;
          const down = goesDown(before, e, ck);
          const pk = down ? ck + 1 : ck - 1;
          const px = before[pk + e - 1]!;
          const sx = down ? px : px + 1;
          while (cx > sx) pairs.push([--cx, --cy]);
          cx = px;
          cy = px - pk;
        }
        while (cx > 0) pairs.push([--cx, --cy]);
        return pairs.reverse();
      }
    }
    trace.push(v);
  }
  return undefined;
}

/**
 * Old and new words matched, in order. A line of up to about a thousand words uses the table as it always has. A
 * longer block keeps its common first and last words and matches the rest by its edit script, so a few changed words
 * in a very long block stay cheap; past EDIT_MAX changes, the middle is one changed span (its formatting is not kept,
 * as when the person rewrites a whole line).
 */
function wordPairs(ow: readonly string[], nw: readonly string[]): Pairs {
  if ((ow.length + 1) * (nw.length + 1) <= TABLE_CELLS) return tablePairs(ow, nw);
  let pre = 0;
  while (pre < ow.length && pre < nw.length && ow[pre] === nw[pre]) pre++;
  let suf = 0;
  while (suf < ow.length - pre && suf < nw.length - pre && ow[ow.length - 1 - suf] === nw[nw.length - 1 - suf]) suf++;
  const a = ow.slice(pre, ow.length - suf);
  const b = nw.slice(pre, nw.length - suf);
  const mid = (a.length + 1) * (b.length + 1) <= TABLE_CELLS ? tablePairs(a, b) : (editPairs(a, b, EDIT_MAX) ?? []);
  const pairs: Pairs = [];
  for (let i = 0; i < pre; i++) pairs.push([i, i]);
  for (const [x, y] of mid) pairs.push([x + pre, y + pre]);
  for (let i = suf; i > 0; i--) pairs.push([ow.length - i, nw.length - i]);
  return pairs;
}

/**
 * Which old word each new word stands for (-1: none): the matched words, and, between two matched words (or the line's
 * edge), a run of changed words as long as the run it replaced, one for one in order. So "12 Baker" written "14 Baker"
 * has "14" stand for "12", and the gap between "Co." and "14" stands for the gap between "Co." and "12".
 */
export function oneForOne(pairs: Pairs, oldLength: number, newLength: number): Int32Array {
  const from = new Int32Array(newLength).fill(-1);
  let a0 = -1;
  let b0 = -1;
  for (const [a, b] of [...pairs, [oldLength, newLength] as [number, number]]) {
    if (a - a0 === b - b0) for (let k = 1; k < b - b0; k++) from[b0 + k] = a0 + k;
    if (b < newLength) from[b] = a;
    a0 = a;
    b0 = b;
  }
  return from;
}

/**
 * Where a segment sits in its line, for words that have no kept word beside them in it: the first segment's words
 * come before the line's first kept word (in the link after it), the last segment's after its last kept word.
 */
type Side = 'start' | 'end' | 'between';

/**
 * Spread a changed run of text over its slots: words kept from before stay in the slots they were in, so formatting
 * follows whole words or pieces of words; new words go to the shallowest slot around them. Words never cross a link's
 * edge: a segment's words go only into slots of its own link (`own`; undefined for words outside links), so a slot
 * inside an image or icon link that held no words never takes any. Words added at a line's edge go beside its first or
 * last kept word: into the shallowest slot reachable from it across only opening (or, after it, closing) formatting,
 * so an empty icon between keeps its place and its gap.
 */
function alignInto(p: PageDeck, group: number[], next: string, own: number | undefined, side: Side, keepGaps = true): Map<number, string> {
  const out = new Map<number, string>(group.map((s) => [s, '']));
  if (!group.length || !next) return out;
  // The old characters, each run of whitespace one ' ' with the page's own bytes (`ws`; undefined once the run spans
  // two slots, so formatting lies inside it).
  const oc: { c: string; s: number; ws?: string | undefined }[] = [];
  for (const s of group) {
    for (const c of slotText(p, s)) {
      if (isHtmlSpace(c)) {
        const last = oc.at(-1);
        if (last && last.c !== ' ') oc.push({ c: ' ', s, ws: c });
        else if (last) last.ws = last.s === s && last.ws !== undefined ? last.ws + c : undefined;
      } else oc.push({ c, s });
    }
  }
  while (oc.length && oc.at(-1)!.c === ' ') oc.pop();
  const holding = group.filter((s) => noHtmlSpace(slotText(p, s)));
  const depth = (s: number) => p.slots[s]!.depth;
  const allowed = (s: number) => p.slots[s]!.link === own;
  const indexIn = new Map(group.map((s, i) => [s, i]));
  /** Of `xs` (slot order), the allowed slot of least depth; of equally shallow ones the first, or the last when `nearHi`. */
  const best = (xs: number[], nearHi: boolean): number | undefined => {
    let b: number | undefined;
    for (const y of xs) if (allowed(y) && (b === undefined || depth(y) < depth(b) || (nearHi && depth(y) === depth(b)))) b = y;
    return b;
  };
  const range = (lo: number, hi: number) => group.slice(indexIn.get(lo)!, indexIn.get(hi)! + 1);
  const none = (): never => {
    throw new Error('no slot for these words outside the links beside them');
  };
  /** The shallowest allowed slot of the group in [lo, hi]. */
  const shallowest = (lo: number, hi: number, nearHi = false) => best(range(lo, hi), nearHi) ?? none();
  /** Beside slot `r`, before it: the slots reachable leftwards across only opening formatting. */
  const nearLeft = (r: number) => {
    let i = indexIn.get(r)!;
    while (i > 0 && group[i - 1] === group[i]! - 1 && opensFormatting(p, p.slots[group[i - 1]!]!.end)) i--;
    return best(group.slice(i, indexIn.get(r)! + 1), true) ?? shallowest(group[0]!, r, true);
  };
  /** Beside slot `l`, after it: the slots reachable rightwards across only closing formatting. */
  const nearRight = (l: number) => {
    let i = indexIn.get(l)!;
    while (i + 1 < group.length && group[i + 1] === group[i]! + 1 && closesFormatting(p, p.slots[group[i]!]!.end)) i++;
    return best(group.slice(indexIn.get(l)!, i + 1), false) ?? shallowest(l, group.at(-1)!);
  };
  const nc = [...next];
  const wordsOf = (cs: string[]) => {
    const w: { w: string; from: number; to: number }[] = [];
    let i = 0;
    while (i < cs.length) {
      if (cs[i] === ' ') {
        i++;
        continue;
      }
      let j = i;
      while (j < cs.length && cs[j] !== ' ') j++;
      w.push({ w: cs.slice(i, j).join(''), from: i, to: j });
      i = j;
    }
    return w;
  };
  const ow = wordsOf(oc.map((x) => x.c));
  const nw = wordsOf(nc);
  const pairs = wordPairs(ow.map((x) => x.w), nw.map((x) => x.w));
  // A gap between two words that stand, one for one, where two words stood side by side in the line before (both kept,
  // or either changed in place of the old one: oneForOne) keeps the page's own whitespace there (its line breaks, where
  // a white-space style keeps them) when it lay in one run of text; every other gap is the person's single space (by its
  // place in the new text). So an address keeps its breaks when a word beside one changes. (`keepGaps` false: every gap
  // is the person's single space; see place.)
  const kept = new Map<number, string>();
  const stands = oneForOne(pairs, ow.length, nw.length);
  for (let b = 0; keepGaps && b + 1 < nw.length; b++) {
    const a = stands[b]!;
    const ws = a >= 0 ? oc[ow[a]!.to]?.ws : undefined;
    if (a >= 0 && stands[b + 1] === a + 1 && ws !== undefined && nc[nw[b]!.to] === ' ') kept.set(nw[b]!.to, ws);
  }
  // So does a gap between two characters the person kept side by side, with whitespace between them before as now,
  // matched by an edit script of the characters, as the arbiter matches them and holds such a pair to the separator it
  // had: two words glued beside a kept break ("$29 From\nCall" written "$29From Call") or a word split beside one.
  if (keepGaps) {
    const oi: number[] = [];
    const ni: number[] = [];
    oc.forEach((x, k) => x.c !== ' ' && oi.push(k));
    nc.forEach((c, k) => c !== ' ' && ni.push(k));
    const ocs = oi.map((k) => oc[k]!.c);
    const ncs = ni.map((k) => nc[k]!);
    let cp = editPairs(ocs, ncs, EDIT_MAX);
    if (!cp) {
      cp = [];
      let pre = 0;
      while (pre < ocs.length && pre < ncs.length && ocs[pre] === ncs[pre]) cp.push([pre, pre++]);
      const tail: Pairs = [];
      for (let s = 1; s <= ocs.length - pre && s <= ncs.length - pre && ocs[ocs.length - s] === ncs[ncs.length - s]; s++) tail.push([ocs.length - s, ncs.length - s]);
      cp.push(...tail.reverse());
    }
    const fromChar = new Int32Array(ncs.length).fill(-1);
    for (const [a, b] of cp) fromChar[b] = a;
    for (let y = 1; y < ncs.length; y++) {
      const ox = fromChar[y - 1]!;
      const at = ni[y - 1]! + 1;
      if (ox < 0 || fromChar[y] !== ox + 1 || ni[y]! - ni[y - 1]! !== 2 || nc[at] !== ' ' || oi[ox + 1]! - oi[ox]! !== 2 || kept.has(at)) continue;
      const ws = oc[oi[ox]! + 1]!.ws;
      if (ws !== undefined) kept.set(at, ws);
    }
  }
  const spaced = (c: string, k: number): string => (c === ' ' ? (kept.get(k) ?? ' ') : c);
  if (holding.length <= 1) {
    const at = holding[0] ?? (side === 'start' ? nearLeft(group.at(-1)!) : side === 'end' ? nearRight(group[0]!) : shallowest(group[0]!, group.at(-1)!));
    out.set(at, kept.size ? nc.map(spaced).join('') : next);
    return out;
  }
  const ns: (number | undefined)[] = new Array(nc.length).fill(undefined);
  // Positions count characters (code points), as `oc` and `nc` do; a word's string length counts UTF-16 units.
  for (const [a, b] of pairs) for (let t = 0; t < nw[b]!.to - nw[b]!.from; t++) ns[nw[b]!.from + t] = oc[ow[a]!.from + t]!.s;
  let oa = 0;
  let na = 0;
  for (const [a, b] of [...pairs, [ow.length, nw.length] as [number, number]]) {
    const o1 = a < ow.length ? ow[a]!.from : oc.length;
    const n1 = b < nw.length ? nw[b]!.from : nc.length;
    const boundary = (x: number) => x === oa || x === o1 || oc[x - 1]!.s !== oc[x]!.s || oc[x - 1]!.c === ' ' || oc[x]!.c === ' ';
    let pp = 0;
    let q = 0;
    while (oa + pp < o1 && na + pp < n1 && oc[oa + pp]!.c === ' ' && nc[na + pp] === ' ') pp++;
    while (o1 - q - 1 >= oa + pp && n1 - q - 1 >= na + pp && oc[o1 - q - 1]!.c === ' ' && nc[n1 - q - 1] === ' ') q++;
    const spanSlots = new Set(oc.slice(oa + pp, o1 - q).filter((x) => x.c !== ' ').map((x) => x.s));
    if (spanSlots.size > 1) {
      // A changed span across formatting: keep the common prefix and suffix in their slots, at slot or word edges.
      const p0 = pp;
      const q0 = q;
      while (oa + pp < o1 - q && na + pp < n1 - q && oc[oa + pp]!.c === nc[na + pp]) pp++;
      while (pp > p0 && !boundary(oa + pp)) pp--;
      while (o1 - q - 1 >= oa + pp && n1 - q - 1 >= na + pp && oc[o1 - q - 1]!.c === nc[n1 - q - 1]) q++;
      while (q > q0 && !boundary(o1 - q)) q--;
    }
    for (let k = 0; k < pp; k++) ns[na + k] = oc[oa + k]!.s;
    for (let k = 0; k < q; k++) ns[n1 - 1 - k] = oc[o1 - 1 - k]!.s;
    const om = oc.slice(oa + pp, o1 - q).filter((x) => x.c !== ' ').map((x) => x.s);
    // om is in slot order. Every new character before na + pp is placed by now, and the one at n1 - q is placed (a
    // kept suffix or the next kept word) unless the span runs to the end: so each neighbour is one lookup.
    if (na + pp < n1 - q) {
      let target: number;
      if (om.length) target = shallowest(om[0]!, om.at(-1)!);
      else {
        const left = na + pp > 0 ? ns[na + pp - 1] : undefined;
        const right = n1 - q < nc.length ? ns[n1 - q] : undefined;
        // Words added before the line's first kept word go beside it, and after its last beside that one; text glued to
        // that word (no space between) goes into its slot, so it stays in the word's own box (a menu's price that a flex
        // row shows apart, a tag chip), where a slot outside it would show a gap the person did not type.
        if (left === undefined) target = right === undefined ? shallowest(group[0]!, group.at(-1)!) : nc[n1 - q - 1] !== ' ' && nc[n1 - q] !== ' ' && allowed(right) ? right : nearLeft(right);
        else if (right === undefined) target = nc[na + pp] !== ' ' && nc[na + pp - 1] !== ' ' && allowed(left) ? left : nearRight(left);
        else target = left === right && allowed(left) ? left : shallowest(Math.min(left, right), Math.max(left, right));
      }
      for (let k = na + pp; k < n1 - q; k++) ns[k] = target;
    }
    if (a < ow.length) {
      oa = ow[a]!.to;
      na = nw[b]!.to;
    }
  }
  if (!ns.every((s, k) => k === 0 || s! >= ns[k - 1]!)) throw new Error('placement out of order');
  nc.forEach((c, k) => out.set(ns[k]!, `${out.get(ns[k]!)}${spaced(c, k)}`));
  return out;
}

/**
 * The line's edge whitespace pieces (by slot) that would show as a space where the person's line has none. With every
 * piece back in its slot, at its end, the line's text is read in order: a run of whitespace between two characters
 * that holds no space of the person's own is made only of edge pieces, and would show as a space the person did not
 * write. Every other piece sits beside the person's own space or at the line's edge, where it shows nothing more.
 */
function strandedEdges(u: Unit, placed: Map<number, string>): { lead: Set<number>; trail: Set<number> } {
  const out = { lead: new Set<number>(), trail: new Set<number>() };
  let run: [Set<number>, number][] = [];
  let own = false; // the current run of whitespace holds a space the person typed
  let text = false; // a character came before the current run
  const piece = (set: Set<number>, s: number, ws: string | undefined) => {
    if (ws) run.push([set, s]);
  };
  for (const s of u.slots) {
    piece(out.lead, s, u.lead.get(s));
    for (const c of placed.get(s) ?? '') {
      if (isHtmlSpace(c)) {
        own = true;
        continue;
      }
      if (text && !own) for (const [set, x] of run) set.add(x);
      run = [];
      own = false;
      text = true;
    }
    piece(out.trail, s, u.trail.get(s));
  }
  return out;
}

/** What placement removed: the start token of each removed element (outermost only) and each removed <br>. */
export interface Witness {
  removed: number[];
  brs: number[];
}
export interface Placed extends Witness {
  page: string;
  problems: string[];
}

/**
 * Place an edit into the page (`notOffered`: the lines the deck the edit answers did not offer, see readPageCopy). Never
 * throws: a fault inside placement is a problem, and the page is returned unchanged.
 */
export function placePageEdit(before: string, edit: PageEdit, notOffered?: ReadonlySet<number>): Placed {
  try {
    return place(before, edit, notOffered);
  } catch (e) {
    return { page: before, problems: [`byway could not place this edit (${(e as Error).message}); change the line again, or leave it as it was offered.`], removed: [], brs: [] };
  }
}

function place(before: string, edit: PageEdit, notOffered?: ReadonlySet<number>): Placed {
  const p = readPageCopy(before, notOffered);
  const raws = p.tokens.map((t) => t.raw);
  const newText = new Map<number, string>();
  const inserts = new Map<number, string>();
  const problems: string[] = [];
  p.units.forEach((u, i) => {
    const line = edit.lines[i]!;
    if (!line.changed) return;
    const placeWords = (keepGaps: boolean, problems: string[]): Map<number, string> => {
      const texts = new Map<number, string>(u.slots.map((s) => [s, '']));
      if (line.text) {
        u.segs.forEach((seg, k) => {
          const t = line.segs[k]!.text;
          if (!t) return;
          // A part outside links with no slot outside links: none at all, or only the empty reach of a wordless link the
          // page leaves open (it ends where the next <a> starts).
          if (seg.kind === 'out' && u.marked && !seg.slots.some((s) => p.slots[s]!.link === undefined)) {
            // Words beside a link where the line had none: right after the link before, or right before the link after.
            const prevLink = u.segs[k - 1];
            const nextLink = u.segs[k + 1];
            const prev = prevLink ? p.els.get(prevLink.link!)! : undefined;
            if (prev && (prev.end! >= p.tokens.length || !(p.tokens[prev.end!]! as { closing?: boolean }).closing)) {
              // The link before is left open and ends where the next <a> starts: there is no place between them outside
              // both. A space can go at the end of the first (it shows the same); words cannot.
              if (noHtmlSpace(t)) {
                problems.push(
                  nextLink
                    ? `Line ${i + 1}: words cannot be added between these two links here: the page leaves the first one open, so a browser starts the second right where the first ends.`
                    : `Line ${i + 1}: words cannot be added after the link "${squashHtml(line.segs[k - 1]!.text)}" on this line: the page leaves that link open, so a browser makes the words after it, up to the next link, part of it.`,
                );
                return;
              }
              const last = prevLink!.slots.at(-1)!;
              texts.set(last, `${texts.get(last) ?? ''}${t}`);
              return;
            }
            const at = prev ? prev.end! + 1 : p.els.get(nextLink!.link!)!.start;
            const slot = p.slotEndingAt[at]!;
            if (slot < 0 || !u.slots.includes(slot) || p.slots[slot]!.link !== undefined) {
              problems.push(`Line ${i + 1}: words cannot be added on this side of the link here, because the link continues on the next or previous line.`);
              return;
            }
            texts.set(slot, `${texts.get(slot) ?? ''}${t}`);
            return;
          }
          // A link part's words stay in its link; words outside links stay outside every link, and on a whole-link line
          // every word is the link's.
          const own = u.marked ? seg.link : u.wholeLink;
          const side: Side = k === 0 ? 'start' : k === u.segs.length - 1 ? 'end' : 'between';
          for (const [s, x] of alignInto(p, seg.slots, t, own, u.marked ? side : 'between', keepGaps)) texts.set(s, `${texts.get(s) ?? ''}${x}`);
        });
      }
      return texts;
    };
    // A gap placement keeps as the page's own bytes must be one the in-code verifier sees standing where the line before
    // had it (ownGaps, by its own alignment of the line's words). Where it matches the words otherwise (a word repeated
    // beside a changed one, as "open" in "open\nopen Sign today" written "today! open Sign today"), every gap of the line
    // is the person's single space instead, which it always reads as written.
    let found: string[] = [];
    let texts = placeWords(true, found);
    if (line.text) {
      const t = u.slots.map((s) => texts.get(s)!).join('').replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
      if (t !== squashHtml(t) && !ownGaps(decodeText(u.slots.map((s) => slotRaw(p, s)).join('')), t)) {
        found = [];
        texts = placeWords(false, found);
      }
    }
    problems.push(...found);
    // Edge whitespace goes back into the slot that held it, at the same end: before the line's words at its start,
    // after them at its end, wherever the new words went. The new words carry their own spaces, so a gap beside an
    // empty icon or an arrow inside a link stays on its side of it (a space beside another one, with only formatting
    // between, shows as one). A piece that would show as a space where the person's line has none is dropped: the
    // person glued new text to a word whose edge space sat inside a link or formatting ("our shop\n  </a>" + ".").
    const stranded = strandedEdges(u, texts);
    for (const [s, ws] of u.lead) if (!stranded.lead.has(s)) texts.set(s, `${ws}${texts.get(s)}`);
    for (const [s, ws] of u.trail) if (!stranded.trail.has(s)) texts.set(s, `${texts.get(s)}${ws}`);
    // The line's edge whitespace also parts it from text beside it on the same screen line. Where new words went past the
    // slot that held it (into a shallower slot beyond formatting, or beyond a dropped piece), the line's new edge would
    // touch that text: a space goes at the new edge, beside the words ("<b>$20 </b> only " before "Now $15"). So does a
    // space the person typed at the line's edge (" there" beside "Hello", or "[] menu" with the link before "menu"
    // removed). Whitespace already beside the line is not weighed (a space more shows as one, and the reader cannot
    // always tell whether whitespace shows, as at a button's edge).
    if (line.text) {
      const words = u.slots.filter((s) => noHtmlSpace(texts.get(s)!) !== '');
      const joined = u.slots.map((s) => texts.get(s)!).join('');
      const had = (m: Map<number, string>) => [...m.values()].some((ws) => ws !== '');
      const first = u.slots[0]!;
      const last = u.slots.at(-1)!;
      // A typed space at the edge of a button's content never shows there (a button lays its content out on its own, so
      // whitespace at its edges is dropped). It is not written there; where the line would touch the text beside the
      // button, with no whitespace a browser shows between, it is refused, so it is never dropped unsaid.
      let lead = line.lead;
      let trail = line.trail;
      const opens = lead ? buttonEdge(p, first, 'start') : -1;
      if (opens >= 0) {
        if (shownBefore(p, first) && !spaceBeside(p, p.slotEndingAt[opens]!, 'before')) problems.push(`Line ${i + 1}: a space at the start of this line would be inside a button, where browsers do not show it, so it cannot part the line from the text before the button; leave the space out.`);
        lead = undefined;
      }
      const closes = trail ? buttonEdge(p, last, 'end') : -1;
      if (closes >= 0) {
        if (shownAfter(p, last) && !spaceBeside(p, p.slotEndingAt[closes]! + 1, 'after')) problems.push(`Line ${i + 1}: a space at the end of this line would be inside a button, where browsers do not show it, so it cannot part the line from the text after the button; leave the space out.`);
        trail = undefined;
      }
      if (words.length && !isHtmlSpace(joined[0]) && shownBefore(p, first) && (had(u.lead) || lead)) texts.set(words[0]!, ` ${texts.get(words[0]!)}`);
      if (words.length && !isHtmlSpace(joined.at(-1)) && shownAfter(p, last) && (had(u.trail) || trail)) texts.set(words.at(-1)!, `${texts.get(words.at(-1)!)} `);
    }
    for (const [s, t] of texts) newText.set(s, t);
  });
  for (const [s, t] of newText) {
    const toks = p.slots[s]!.toks;
    const value = escapeText(t);
    if (toks.length) toks.forEach((ti, k) => (raws[ti] = k === 0 ? value : ''));
    else if (value) inserts.set(p.slots[s]!.end, value);
  }
  const hasText = (s: number) => noHtmlSpace(newText.has(s) ? newText.get(s)! : slotText(p, s)) !== '';
  const rem = removalsFor(p, edit, hasText);
  problems.push(...rem.problems);
  const goneEls = new Map(rem.elements.map((st) => [st, p.els.get(st)!]));
  const goneBr = new Set(rem.brs);
  const lineOf = lineOfSlots(p);
  const out: string[] = [];
  let skip = -1;
  raws.forEach((r, i) => {
    if (i <= skip) return;
    const g = goneEls.get(i);
    if (g) {
      // An element the edit emptied goes, and what placement put in it (whitespace: a line's edge space, or a space
      // between two words) is written where it was, so the gap beside an icon stays and no two words run together. A
      // deleted line's edge whitespace in it is written there too where text stands on both sides (gapKept).
      const [a, b] = slotSpan(p, g.start, spanEnd(g)!);
      const gap = gapKept(p, g);
      let kept = '';
      for (let s = a; s <= b; s++) {
        const line = lineOf[s]! >= 0 ? edit.lines[lineOf[s]!]! : undefined;
        if (line?.changed && (line.text || (gap && p.slots[s]!.rendered))) kept += newText.get(s) ?? '';
      }
      out.push((inserts.get(i) ?? '') + escapeText(kept));
      skip = spanEnd(g)!;
      return;
    }
    if (goneBr.has(i)) {
      out.push(inserts.get(i) ?? '');
      return;
    }
    out.push((inserts.get(i) ?? '') + r);
  });
  if (inserts.has(raws.length)) out.push(inserts.get(raws.length)!);
  return { page: out.join(''), problems: [...new Set(problems)], removed: rem.elements, brs: rem.brs };
}
