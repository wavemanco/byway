/** The exact verifier of a written page against the edit and placement's witness (page-copy.ts says how the parts fit). */
import { decodeText, isHtmlSpace, noHtmlSpace, squashHtml, tokenize } from '../html-tokens.ts';
import { type El, escMarks, inside, isControl, type PageDeck, readPageCopy, slotRaw, slotText, spanEnd } from './read.ts';
import { type EditLine, type PageEdit } from './edit.ts';
import { hrefOf, linesNamed } from './links.ts';
import { brRuns, deletedUnitsOf, gapKept, namedWithoutText, removable, showsWithoutText, slotCounts, slotSpan, within } from './removal.ts';
import { EDIT_MAX, editPairs, oneForOne, type Pairs, type Witness } from './place.ts';

// ---- the exact verifier ------------------------------------------------------------------------------------------

/** Check a written page against the edit and placement's witness. Never throws: a fault is a problem. */
export function pageEditProblems(before: string, after: string, edit: PageEdit, witness: Witness, notOffered?: ReadonlySet<number>): string[] {
  try {
    return verify(before, after, edit, witness, notOffered);
  } catch (e) {
    return [`byway could not check this edit (${(e as Error).message}).`];
  }
}

function verify(before: string, after: string, edit: PageEdit, witness: Witness, notOffered?: ReadonlySet<number>): string[] {
  const p = readPageCopy(before, notOffered);
  // 0. No changed line in a tangled link's reach: byway cannot tell its link words (the reader refuses these too).
  const tangled = p.units.flatMap((u, i) => (u.tangled && edit.lines[i]!.changed ? [i + 1] : []));
  if (tangled.length) return tangled.map((n) => `Line ${n} cannot be changed in this step: a link on the page is left open or holds another link there.`);
  const a = tokenize(after);
  const B = p.tokens.map((t, i) => ({ t, i })).filter((x) => x.t.kind !== 'text');
  const A = a.map((t, i) => ({ t, i })).filter((x) => x.t.kind !== 'text');
  const changedSlots = new Set(p.units.flatMap((u, i) => (edit.lines[i]!.changed ? u.slots : [])));
  // Slots with text outside the changed lines: a removal may take none of them.
  const fixedText = slotCounts(p, (s) => !changedSlots.has(s) && noHtmlSpace(slotText(p, s)) !== '');
  const candidate = (el: El | undefined) => !!el && removable(p, el) && within(fixedText, ...slotSpan(p, el.start, spanEnd(el)!)) === 0;
  const brCandidates = new Set(brRuns(p, deletedUnitsOf(p, edit)));
  // 1. Markup. Each witnessed removal must be one the shared rule allows, and the written page's markup must be the page
  // before, less exactly those removals, token for token. Linear; no search (overlapping removals are marked by
  // difference arrays).
  const removed = new Set<El>();
  const tokMarks = new Int32Array(p.tokens.length + 2);
  const slotMarks = new Int32Array(p.slots.length + 1);
  for (const st of new Set(witness.removed)) {
    const el = p.els.get(st);
    if (!candidate(el)) return ['The page changed beyond its text: it removes an element this edit may not remove.'];
    removed.add(el!);
    tokMarks[el!.start]!++;
    tokMarks[spanEnd(el!)! + 1]!--;
    const [s0, s1] = slotSpan(p, el!.start, spanEnd(el!)!);
    if (s1 >= s0) {
      slotMarks[s0]!++;
      slotMarks[s1 + 1]!--;
    }
  }
  const removedTok = new Uint8Array(p.tokens.length + 1);
  for (let t = 0, run = 0; t <= p.tokens.length; t++) {
    run += tokMarks[t]!;
    if (run > 0) removedTok[t] = 1;
  }
  for (const t of new Set(witness.brs)) {
    if (!brCandidates.has(t)) return ['The page changed beyond its text: it removes a line break this edit may not remove.'];
    removedTok[t] = 1;
  }
  const kept = B.filter((x) => !removedTok[x.i]);
  if (kept.length !== A.length || kept.some((x, k) => x.t.raw !== A[k]!.t.raw)) return ['The page changed beyond its text: its markup is not the page before the edit, less the elements the edit emptied.'];
  const map = new Map<number, number>(kept.map((x, k) => [x.i, A[k]!.i]));
  const inRemoved = new Uint8Array(p.slots.length);
  for (let s = 0, run = 0; s < p.slots.length; s++) {
    run += slotMarks[s]!;
    if (run > 0) inRemoved[s] = 1;
  }
  // 2 and 3. Chains: before slots the removals merged into one after slot (they share the next kept token). Every slot
  // of a chain has a known after text except one changed line's run: unchanged slots keep their bytes, a deleted
  // line's slots keep only its edge whitespace. The rest of the after slot is that changed line's text.
  const lineOfSlot = new Int32Array(p.slots.length).fill(-1);
  p.units.forEach((u, i) => {
    for (const s of u.slots) lineOfSlot[s] = i;
  });
  const known = (s: number): string | undefined => {
    const i = lineOfSlot[s]!;
    const line = i >= 0 ? edit.lines[i]! : undefined;
    if (!line || !line.changed) return slotRaw(p, s);
    if (line.text) return undefined;
    const u = p.units[i]!;
    return `${u.lead.get(s) ?? ''}${u.trail.get(s) ?? ''}`;
  };
  const afterTextAt = (beforeTok: number): string => {
    const end = beforeTok === p.tokens.length ? a.length : map.get(beforeTok)!;
    let s = end - 1;
    let t = '';
    while (s >= 0 && a[s]!.kind === 'text') {
      t = a[s]!.raw + t;
      s--;
    }
    return t;
  };
  const chains = new Map<number, number[]>();
  p.slots.forEach((sl, s) => {
    if (inRemoved[s]) return;
    let t = sl.end;
    while (t < p.tokens.length && (removedTok[t] || p.tokens[t]!.kind === 'text')) t++;
    const c = chains.get(t);
    if (c) c.push(s);
    else chains.set(t, [s]);
  });
  const slotAfter = new Map<number, string>(); // each kept before slot's text in the written page
  const alone = new Set<number>(); // kept slots no removal merged with another: their written text is exactly theirs
  for (const ss of chains.values()) if (ss.length === 1) alone.add(ss[0]!);
  const problems: string[] = [];
  // Between two slots of a chain lies one removal: a <br>, which leaves nothing, or an element, which leaves what the
  // shared rule says (gapKept): the edge whitespace of a deleted line it held, where text stands on both sides, else
  // nothing. Whitespace a changed line's run held in it is that line's (unknown, like the line's own slots).
  const removedAt = new Map<number, El>([...removed].map((el) => [el.start, el]));
  const isDeleted = (i: number) => i >= 0 && edit.lines[i]!.changed && !(edit.lines[i] as { text: string }).text;
  type Item = { text?: string; line: number; slot?: number; gapOf?: number[] };
  const gapItem = (el: El | undefined): Item => {
    if (!el) return { text: '', line: -1 };
    const [s0, s1] = slotSpan(p, el.start, spanEnd(el)!);
    const keep = gapKept(p, el);
    let text = '';
    const gapOf: number[] = [];
    for (let s = s0; s <= s1; s++) {
      const i = lineOfSlot[s]!;
      if (i >= 0 && edit.lines[i]!.changed && (edit.lines[i] as { text: string }).text) return { line: i };
      if (keep && isDeleted(i) && p.slots[s]!.rendered) {
        text += known(s)!;
        if (!gapOf.includes(i)) gapOf.push(i);
      }
    }
    return { text, line: -1, gapOf };
  };
  for (const [tok, ss] of chains) {
    const got = afterTextAt(tok);
    const items: Item[] = [];
    ss.forEach((s, k) => {
      if (k > 0) items.push(gapItem(removedAt.get(p.slots[ss[k - 1]!]!.end)));
      const t = known(s);
      items.push(t === undefined ? { line: lineOfSlot[s]!, slot: s } : { text: t, line: -1, slot: s });
    });
    const unknown = items.flatMap((x, k) => (x.text === undefined ? [k] : []));
    const lines = new Set(unknown.map((k) => items[k]!.line));
    const first = unknown.length ? unknown[0]! : items.length;
    const last = unknown.length ? unknown.at(-1)! : items.length - 1;
    const lastSlot = unknown.length ? unknown.filter((k) => items[k]!.slot !== undefined).at(-1) : undefined;
    // A removal that leaves nothing, inside the changed line's run, is part of it.
    const inRun = (x: Item) => x.text === undefined || (x.slot === undefined && x.text === '');
    if (lines.size > 1 || (unknown.length && (!items.slice(first, last + 1).every(inRun) || lastSlot === undefined))) {
      problems.push('Two changed lines ended up in one run of text.');
      continue;
    }
    const pre = items.slice(0, first).map((x) => x.text!).join('');
    const post = items.slice(last + 1).map((x) => x.text!).join('');
    if (!got.startsWith(pre) || !got.endsWith(post) || got.length < pre.length + post.length || (!unknown.length && got !== pre + post)) {
      const gaps = [...new Set(items.flatMap((x) => (x.text ? (x.gapOf ?? []) : [])))];
      const del = [...new Set(ss.map((s) => lineOfSlot[s]!).filter(isDeleted))];
      if (gaps.length && !unknown.length && noHtmlSpace(got) === noHtmlSpace(pre + post)) problems.push(`${linesNamed(gaps.map((i) => i + 1))} ${gaps.length > 1 ? 'are' : 'is'} emptied, but the space ${gaps.length > 1 ? 'they' : 'it'} left between the lines beside ${gaps.length > 1 ? 'them' : 'it'} is not where the element that held it was.`);
      else problems.push(del.length ? `${del.map((i) => `Line ${i + 1}`).join(' and ')} must be empty.` : `Text outside your changed lines changed ("${(pre + post).slice(0, 40)}").`);
      continue;
    }
    items.forEach((x, k) => {
      if (x.slot !== undefined) slotAfter.set(x.slot, k < first || k > last ? x.text! : '');
    });
    if (lastSlot !== undefined) slotAfter.set(items[lastSlot]!.slot!, got.slice(pre.length, got.length - post.length));
  }
  // 4. Each changed line reads exactly as written, and each link part exactly its bracketed words.
  p.units.forEach((u, i) => {
    const line = edit.lines[i]!;
    if (!line.changed) return;
    const at = (s: number) => slotAfter.get(s) ?? '';
    // The line's words: each slot's text less the edge whitespace it held (checked on its own below), so the space
    // before an arrow at a link's end, kept where it was while words were added after the link, is not read as a
    // doubled space, and a doubled space anywhere else is.
    const lead = new Map(u.lead);
    const trail = new Map(u.trail);
    const wordsOf = (s: number) => {
      let t = at(s);
      const lw = lead.get(s);
      const tw = trail.get(s);
      if (lw && t.startsWith(lw)) t = t.slice(lw.length);
      if (tw && t.endsWith(tw)) t = t.slice(0, t.length - tw.length);
      return t;
    };
    const text = decodeText(u.slots.map(wordsOf).join('')).replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '');
    // A gap other than one space must be the page's own: the same whitespace between the same two words in the line
    // before (placement keeps it where both words stood side by side, unchanged).
    if (text !== line.text && !(squashHtml(text) === line.text && ownGaps(decodeText(u.slots.map((s) => slotRaw(p, s)).join('')), text))) problems.push(`Line ${i + 1} must read exactly "${line.text}" (it reads "${text}").`);
    else if (line.text) {
      // The line as it shows: all of its text, edge whitespace included, with HTML whitespace collapsed, is the
      // person's line. So edge space left between two characters, where the person wrote none, is refused.
      const shown = squashHtml(decodeText(u.slots.map(at).join('')));
      if (shown !== line.text) problems.push(`Line ${i + 1} must read exactly "${line.text}" (it reads "${shown}").`);
    }
    // Edge whitespace stays in its slot, at the same end, across every segment of the line: each slot before the
    // first that holds words keeps exactly the whitespace it held, and every other one still starts with it (so a gap
    // beside an empty icon or an image link never moves past it); the same at the end. A piece may be gone only where
    // it would have shown as a space between two characters (the line's characters on both sides of it, as written,
    // are not whitespace): new text glued to a word whose edge space sat inside a link. Slots a removal merged are
    // skipped.
    const words = line.text ? u.slots.filter((s) => noHtmlSpace(at(s))) : [];
    if (words.length) {
      const f = words[0]!;
      const l = words.at(-1)!;
      const shownAt = u.slots.map((s) => decodeText(at(s)));
      const index = new Map(u.slots.map((s, k) => [s, k]));
      // The line's last character before each slot, and its first character after each slot, as written.
      const before: (string | undefined)[] = [];
      const after: (string | undefined)[] = [];
      let last: string | undefined;
      shownAt.forEach((t, k) => {
        before[k] = last;
        if (t) last = t.at(-1);
      });
      let first: string | undefined;
      for (let k = shownAt.length - 1; k >= 0; k--) {
        after[k] = first;
        if (shownAt[k]) first = shownAt[k]![0];
      }
      const glued = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && !isHtmlSpace(x) && !isHtmlSpace(y);
      const leadOk = (s: number, ws: string) => {
        const k = index.get(s)!;
        return (s < f ? at(s) === ws : at(s).startsWith(ws)) || glued(before[k], shownAt[k] ? shownAt[k]![0] : after[k]);
      };
      const trailOk = (s: number, ws: string) => {
        const k = index.get(s)!;
        return (s > l ? at(s) === ws : at(s).endsWith(ws)) || glued(shownAt[k] ? shownAt[k]!.at(-1) : before[k], after[k]);
      };
      const moved = [...u.lead].some(([s, ws]) => alone.has(s) && !leadOk(s, ws)) || [...u.trail].some(([s, ws]) => alone.has(s) && !trailOk(s, ws));
      if (moved) problems.push(`Line ${i + 1}: the space before or after its words moved.`);
    }
    const unitSlots = new Set(u.slots);
    u.segs.forEach((seg, k) => {
      if (seg.kind !== 'link') return;
      const el = p.els.get(seg.link!)!;
      const want = line.segs[k]!.text;
      if (removed.has(el)) {
        if (want) problems.push(`Line ${i + 1}: a link was removed that should read "${want}".`);
        return;
      }
      const got = squashHtml(decodeText(inside(p, el).filter((s) => unitSlots.has(s)).map((s) => slotAfter.get(s) ?? '').join('')));
      if (got !== want) problems.push(`Line ${i + 1}: the link must read exactly "${want}" (it reads "${got}").`);
    });
  });
  // 5. No <a> or <button> whose words were in a changed line is left nameless: it keeps some text, or shows something
  // without text that is named (the removal rule's own test). One that held no words (an image or icon link beside
  // a changed line, whose empty slot after the image belongs to that line) had no name for the edit to take.
  // Only words a browser shows count: a hidden span names nothing.
  const changedHad = slotCounts(p, (s) => changedSlots.has(s) && p.slots[s]!.rendered && noHtmlSpace(slotText(p, s)) !== '');
  const afterHas = slotCounts(p, (s) => p.slots[s]!.rendered && noHtmlSpace(decodeText(slotAfter.get(s) ?? '')) !== '');
  for (const el of p.els.values()) {
    // Removed elements cover their whole token range, so one inside a removed one starts on a removed token.
    if (el.end === undefined || !isControl(p, el) || removedTok[el.start]) continue;
    const span = slotSpan(p, el.start, el.end);
    if (within(changedHad, ...span) === 0 || within(afterHas, ...span) > 0) continue;
    if (!showsWithoutText(p, el) || !namedWithoutText(p, el)) problems.push(`A ${el.name === 'a' ? 'link' : 'button'} in your changed lines is left without a name.`);
  }
  // 6. Read fresh: the written page's blocks hold exactly the expected text, block by block, in order; and each block's
  // words sit in the same links as the person put them, each link with its address (so words that crossed a link's
  // edge are refused, whichever way they got there).
  const wantRegion = new Map<number, { parts: Part[]; line: number }>();
  const linkPart = (el: number | undefined, raw: string): Part => (el === undefined ? { raw } : { el, href: hrefOf(p.tokens[el]!.raw), raw });
  // Lines not offered are the page's own text, unchanged.
  const all = [...p.units.map((u, i) => ({ u, i })), ...p.unoffered.map((u) => ({ u, i: -1 }))].sort((x, y) => x.u.slots[0]! - y.u.slots[0]!);
  for (const { u, i } of all) {
    const line: EditLine = i >= 0 ? edit.lines[i]! : { changed: false };
    const r = p.slots[u.slots[0]!]!.region;
    let parts: Part[];
    if (!line.changed) parts = partsOf(p, u.slots);
    else if (!line.text) parts = [];
    else if (u.marked) parts = u.segs.map((seg, k) => linkPart(seg.kind === 'link' ? seg.link : undefined, line.segs[k]!.text));
    else parts = [linkPart(u.wholeLink, line.text)];
    const w = wantRegion.get(r);
    if (w) {
      w.parts.push({ raw: ' ' }, ...parts);
      if (!w.line && i >= 0) w.line = i + 1;
    } else wantRegion.set(r, { parts, line: i + 1 });
  }
  const want = [...wantRegion.entries()].sort((x, y) => x[0] - y[0]).map(([, w]) => ({ ...w, form: formOf(w.parts) })).filter((w) => w.form.text);
  const q = readPageCopy(after);
  const gotRegion = new Map<number, number[]>();
  q.slots.forEach((s, k) => {
    if (!s.visible) return;
    const g = gotRegion.get(s.region);
    if (g) g.push(k);
    else gotRegion.set(s.region, [k]);
  });
  const got = [...gotRegion.entries()].sort((x, y) => x[0] - y[0]).map(([, ss]) => formOf(partsOf(q, ss))).filter((g) => g.text);
  if (got.length !== want.length || got.some((g, k) => g.text !== want[k]!.form.text)) problems.push(`The page, read again, does not have your lines block by block (expected ${want.length} blocks of text, found ${got.length}).`);
  else {
    got.forEach((g, k) => {
      if (g.links !== want[k]!.form.links) problems.push(`${want[k]!.line ? `Line ${want[k]!.line}` : 'Text you were not offered'}, read again, does not have its link words where ${want[k]!.line ? 'you put them' : 'they were'} (it reads "${g.shown}").`);
    });
    // And read as browsers show blocks (BLOCK, read.ts; end tags browsers ignore break nothing), with HTML whitespace collapsed:
    // each block of text is the page before with the person's lines in place, each changed or deleted line keeping the
    // edge whitespace it had (so the separators between lines are the page's own). So no two runs of text that showed
    // apart now run together, on separate lines or as words on one line, and no space shows that did not, whatever
    // wrote it.
    const anchor = new Map(p.units.map((u, i) => [i, [...u.lead.keys()].at(-1)!]));
    const shownWant = new Map<number, string>();
    p.slots.forEach((s, k) => {
      if (!s.rendered) return;
      const i = lineOfSlot[k]!;
      const line = i >= 0 ? edit.lines[i]! : undefined;
      let t = slotText(p, k);
      if (line?.changed) {
        const u = p.units[i]!;
        t = `${u.lead.get(k) ?? ''}${anchor.get(i) === k ? `${line.lead ? ' ' : ''}${line.text}${line.trail ? ' ' : ''}` : ''}${u.trail.get(k) ?? ''}`;
      }
      shownWant.set(s.vregion, `${shownWant.get(s.vregion) ?? ''}${t}`);
    });
    const shownGot = new Map<number, string>();
    q.slots.forEach((s, k) => {
      if (s.rendered) shownGot.set(s.vregion, `${shownGot.get(s.vregion) ?? ''}${slotText(q, k)}`);
    });
    const blocksOf = (m: Map<number, string>) => [...m.entries()].sort((x, y) => x[0] - y[0]).map(([, t]) => squashHtml(t)).filter((t) => t);
    const wantBlocks = blocksOf(shownWant);
    const gotBlocks = blocksOf(shownGot);
    let k = gotBlocks.findIndex((t, j) => t !== wantBlocks[j]);
    if (k < 0 && gotBlocks.length !== wantBlocks.length) k = gotBlocks.length - 1;
    if (k >= 0) {
      const g = gotBlocks[k] ?? '';
      const w = wantBlocks[k] ?? '';
      const at = g.slice(0, 80);
      if (noHtmlSpace(g) === noHtmlSpace(w)) {
        // The same characters, spaced otherwise: where they first differ, the browser showed a space, or did not.
        let j = 0;
        while (j < g.length && g[j] === w[j]) j++;
        problems.push(w[j] === ' ' ? `The page, read again, runs words together that a browser showed apart: it shows "${at}".` : `The page, read again, shows a space a browser did not: it shows "${at}".`);
      } else {
        problems.push(
          noHtmlSpace(g).length > noHtmlSpace(w).length
            ? `The page, read again, runs lines together that a browser showed apart: it shows "${at}" as one line.`
            : `The page, read again, breaks a line a browser showed whole: it shows "${at}" on a line of its own.`,
        );
      }
    }
  }
  return [...new Set(problems)];
}

/** A run of a block's text: outside links (no link), or one link's words (`el`, its start token) with its address. */
interface Part {
  el?: number;
  href?: string;
  raw: string;
}

/** A block's slots as runs: consecutive slots of the same link (by element) are one part; text decoded. */
function partsOf(p: PageDeck, slots: number[]): Part[] {
  const parts: Part[] = [];
  for (const s of slots) {
    const el = p.slots[s]!.link;
    const last = parts.at(-1);
    const text = slotText(p, s);
    if (last && last.el === el) last.raw += text;
    else parts.push(el === undefined ? { raw: text } : { el, href: hrefOf(p.tokens[el]!.raw), raw: text });
  }
  return parts;
}

/**
 * A block's text and link membership for comparing two readings: `text` is its words without HTML whitespace, `links`
 * the same with each link's words marked with its address (a link without words drops out, as the deck drops it), and
 * `shown` how the block reads with link words in brackets, for the message. Runs of one link separated only by
 * whitespace are one run: the deck may show one link as two lines (side by side, when the reader nests links), and the
 * written page reads it as one.
 */
/**
 * Whether every gap of `written` (a line's text) that is not one space is a gap of `before` (the line's text before),
 * with the same bytes, where it stood: between the same two characters (each such gap of the line before used once),
 * or between two words that stand, one for one, where the two words around that gap stood. The words are matched by
 * the verifier's own edit script (Myers, not placement's table), past 2,000 changes by the common first and last words,
 * and a run of changed words as long as the run it replaced stands for it one for one (oneForOne). (Placement keeps a
 * gap's bytes between two words that stand where two words stood side by side, word by word within each part of the
 * line, so where it kept one, one of these holds.)
 */
export function ownGaps(before: string, written: string): boolean {
  const split = (t: string) => {
    const parts = t.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, '').split(/([ \t\n\f\r]+)/);
    return { words: parts.filter((_, k) => k % 2 === 0), gaps: parts.filter((_, k) => k % 2 === 1) };
  };
  const o = split(before);
  const n = split(written);
  const triple = (w: { words: string[]; gaps: string[] }, k: number) => `${[...w.words[k]!].at(-1)}\u0000${w.gaps[k]}\u0000${[...w.words[k + 1]!][0]}`;
  const had = new Map<string, number>();
  o.gaps.forEach((_, k) => had.set(triple(o, k), (had.get(triple(o, k)) ?? 0) + 1));
  let pairs = editPairs(o.words, n.words, EDIT_MAX);
  if (!pairs) {
    pairs = [];
    let pre = 0;
    while (pre < o.words.length && pre < n.words.length && o.words[pre] === n.words[pre]) pairs.push([pre, pre++]);
    const tail: Pairs = [];
    for (let s = 1; s <= o.words.length - pre && s <= n.words.length - pre && o.words[o.words.length - s] === n.words[n.words.length - s]; s++) tail.push([o.words.length - s, n.words.length - s]);
    pairs.push(...tail.reverse());
  }
  const stands = oneForOne(pairs, o.words.length, n.words.length);
  return n.gaps.every((g, k) => {
    if (g === ' ') return true;
    const a = stands[k]!;
    if (a >= 0 && stands[k + 1] === a + 1 && o.gaps[a] === g) return true;
    const x = triple(n, k);
    const left = had.get(x) ?? 0;
    if (!left) return false;
    had.set(x, left - 1);
    return true;
  });
}

function formOf(parts: Part[]): { text: string; links: string; shown: string } {
  const runs: Part[] = [];
  for (const part of parts) {
    // A link without words reads as text outside links.
    const x: Part = part.el !== undefined && noHtmlSpace(part.raw) ? { ...part } : { raw: part.raw };
    const last = runs.at(-1);
    const gap = last && last.el === undefined && !noHtmlSpace(last.raw) ? runs.at(-2) : undefined;
    if (x.el !== undefined && gap && gap.el === x.el) {
      gap.raw += last!.raw + x.raw;
      runs.pop();
    } else if (last && last.el === x.el) last.raw += x.raw;
    else runs.push(x);
  }
  const edge = (re: RegExp, raw: string) => (re.test(raw) ? ' ' : '');
  const shown = runs.map((x) => (x.el === undefined ? escMarks(x.raw) : `${edge(/^[ \t\n\f\r]/, x.raw)}[${escMarks(squashHtml(x.raw), true)}]${edge(/[ \t\n\f\r]$/, x.raw)}`)).join('');
  const links = JSON.stringify(runs.filter((x) => noHtmlSpace(x.raw)).map((x) => (x.el === undefined ? noHtmlSpace(x.raw) : [x.href, noHtmlSpace(x.raw)])));
  return { text: parts.map((x) => noHtmlSpace(x.raw)).join(''), links, shown: squashHtml(shown) };
}
