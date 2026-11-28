/** The person's answer read as an exact positional edit of the deck (page-copy.ts says how the parts fit). */
import { decodeText, isHtmlSpace, noHtmlSpace, squashHtml } from '../html-tokens.ts';
import { deckLines, displayOf, escMarks, normSegs, type PageDeck, type Seg } from './read.ts';
import { tangledWhy } from './links.ts';

// ---- the person's answer as an exact positional edit ---------------------------------------------------------------

/**
 * A line of the person's answer. A changed line's `text` and `segs` are read with whitespace collapsed and the ends
 * trimmed; `lead` and `trail` say that the person's line, with its brackets taken out, begins or ends with whitespace:
 * a space at that edge, which parts the line from text a browser shows beside it (placement writes it where nothing
 * else parts them).
 */
export type EditLine = { changed: false } | { changed: true; text: string; segs: Seg[]; lead?: true; trail?: true };
export type PageEdit = { ok: true; lines: EditLine[] };
/** A refused page answer: the problem, and the 1-based lines it names. */
export type PageRefusal = { ok: false; problem: string; lines: number[] };

/** One line's notation: "[" and "]" are a link's edges; a backslash before "[", "]" or "\" makes it text. */
function parseMarked(line: string): Seg[] | string {
  const segs: Seg[] = [{ kind: 'out', text: '' }];
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '\\' && i + 1 < line.length && '[]\\'.includes(line[i + 1]!)) {
      segs.at(-1)!.text += line[++i];
      continue;
    }
    if (c === '[') {
      if (segs.at(-1)!.kind === 'link') return 'a "[" inside brackets';
      segs.push({ kind: 'link', text: '' });
      continue;
    }
    if (c === ']') {
      if (segs.at(-1)!.kind !== 'link') return 'a "]" with no "[" before it';
      segs.push({ kind: 'out', text: '' });
      continue;
    }
    segs.at(-1)!.text += c;
  }
  if (segs.at(-1)!.kind === 'link') return 'a "[" that is never closed';
  return segs;
}

const lfLines = (t: string): string[] => t.replace(/\r\n?/g, '\n').split('\n');

/**
 * Read the person's answer against the deck. `offered` is the text the question first offered and `firstOffer` says
 * the answered checkpoint is that first offer (not a re-ask): an in-flight question whose deck has since been read
 * differently is aligned by its words, and a changed line that no longer lines up is refused on the first offer and
 * read against the current deck on a re-ask.
 */
export function readPageEdit(p: PageDeck, answer: string, offered?: string, firstOffer = true): PageEdit | PageRefusal {
  const n = p.units.length;
  const lines = lfLines(answer);
  // Blank lines past the deck's end are read as nothing (a trailing newline); an empty last line still deletes it.
  while (lines.length > n && !noHtmlSpace(lines.at(-1)!)) lines.pop();
  const off = offered === undefined ? undefined : lfLines(offered);
  if (lines.length !== n) {
    let hint = '';
    if (off && off.length !== n) {
      const cur = deckLines(p);
      for (let i = 0, j = 0; i < off.length && j < cur.length; i++, j++) {
        if (squashHtml(off[i]!) === cur[j]) continue;
        if (j + 1 < cur.length && [`${cur[j]}${cur[j + 1]}`, `${cur[j]} ${cur[j + 1]}`].includes(squashHtml(off[i]!))) {
          hint = ` The page is now read with line ${i + 1} ("${squashHtml(off[i]!)}") as two lines: "${cur[j]}" and "${cur[j + 1]}".`;
          break;
        }
        hint = ` The page is now read differently from line ${i + 1}: it reads "${cur[j]}".`;
        break;
      }
    }
    // The person kept the lines they were offered, and the page is read with another number since: say so, not that
    // they added or dropped a line.
    if (off && off.length !== n && lines.length === off.length) {
      return {
        ok: false,
        problem: `This page is now read with ${n} lines, where this question offered ${off.length} (a browser shows it differently than when the question was asked, as when a stylesheet or font it loads comes back differently, or byway reads it differently), so byway cannot tell which lines you changed.${hint} Answer again with ${n} lines, one for each line the page has now.`,
        lines: [],
      };
    }
    return {
      ok: false,
      problem: `This page has one line per block of text: ${n} lines, and your text has ${lines.length}. Keep one line per block: merge a line you added into the line next to it, or put back a line you removed (an empty line empties its block).${hint}`,
      lines: [],
    };
  }
  // Alignment of an in-flight offer compares words only, every bracket and backslash dropped (older decks showed
  // literal brackets unescaped, and marks on no line).
  const plainOf = (l: string) => noHtmlSpace(decodeText(l)).replace(/[[\]\\]/g, '');
  const same = off && off.length === n ? off : undefined;
  const lined = (i: number) => !!same && plainOf(same[i]!) === plainOf(p.units[i]!.display);
  const out: EditLine[] = [];
  const problems: string[] = [];
  const named: number[] = [];
  const refuse = (i: number, problem: string) => {
    problems.push(problem);
    named.push(i + 1);
  };
  lines.forEach((raw, i) => {
    const u = p.units[i]!;
    if (noHtmlSpace(raw) && (squashHtml(raw) === u.display || (same && squashHtml(raw) === squashHtml(same[i]!)))) {
      out.push({ changed: false });
      return;
    }
    if (same && !lined(i) && firstOffer) {
      refuse(i, `Line ${i + 1} was read again since this question opened; it now reads "${u.display}": write your change to that line.`);
      return;
    }
    // A changed line in a tangled link's reach is refused: byway cannot tell which of its words a browser shows as
    // link words, so it cannot write it exactly.
    const changed = (line: EditLine) => {
      if (u.tangled) refuse(i, `Line ${i + 1} cannot be changed in this step: ${tangledWhy(p)}, so byway cannot write this line exactly. Leave line ${i + 1} as it was offered.`);
      else out.push(line);
    };
    if (!noHtmlSpace(raw)) {
      changed({ changed: true, text: '', segs: u.segs.map((s) => ({ kind: s.kind, text: '' })) });
      return;
    }
    // Browsers drop a null character from a page's text, so it could not show as written.
    if (raw.includes('\u0000')) {
      refuse(i, `Line ${i + 1} has a null character (U+0000), which browsers drop: take it out.`);
      return;
    }
    let segs = parseMarked(raw);
    if (typeof segs === 'string') {
      refuse(i, `Line ${i + 1} has ${segs}; to write a bracket as text, put \\ before it.`);
      return;
    }
    if (!u.marked) {
      const linkSegs = segs.filter((s) => s.kind === 'link');
      if (u.wholeLink !== undefined) {
        // A line that is all one link's words: plain, or one pair of brackets around the whole line.
        if (linkSegs.length === 1 && segs.every((s) => s.kind === 'link' || !noHtmlSpace(s.text))) segs = [{ kind: 'out', text: linkSegs[0]!.text }];
        else if (linkSegs.length) {
          refuse(i, `Line ${i + 1} is all one link's words: write them plain, or put the whole line in [brackets]. To write a bracket as text, put \\ before it.`);
          return;
        }
      } else if (linkSegs.length) {
        refuse(i, `Line ${i + 1} has no link, so it cannot have [brackets]: links cannot be added in this step. To write a bracket as text, put \\ before it: \\[ or \\].`);
        return;
      }
      segs = [{ kind: 'out', text: segs.map((s) => s.text).join('') }];
    }
    const ns = normSegs(segs);
    const display = u.marked ? displayOf(ns) : escMarks(ns.map((t) => t.text).join(''));
    if (display === u.display) {
      out.push({ changed: false });
      return;
    }
    const links = ns.filter((t) => t.kind === 'link').length;
    const want = u.segs.filter((s) => s.kind === 'link').length;
    if (u.marked && links !== want) {
      refuse(i, `Line ${i + 1} has ${want} link${want === 1 ? '' : 's'} in [brackets] and your line has ${links}: keep one pair per link, in order; leave a pair empty, [], to remove its link.`);
      return;
    }
    const flat = segs.map((t) => t.text).join('');
    const text = ns.map((t) => t.text).join('');
    // A no-break space (or another space that is not HTML whitespace) looks like any space in an editor: one the line
    // had at an edge and the person took out is read as a space typed there, so the line stays apart from the text
    // beside it, as it showed (the person cannot see that it was a character of the line).
    const had = [...squashHtml(u.text)];
    const now = [...text];
    const nbsp = (c: string | undefined) => c !== undefined && /^\p{Zs}$/u.test(c) && !isHtmlSpace(c);
    const lead = isHtmlSpace(flat[0]) || (nbsp(had[0]) && !nbsp(now[0]));
    const trail = isHtmlSpace(flat.at(-1)) || (nbsp(had.at(-1)) && !nbsp(now.at(-1)));
    changed({ changed: true, text, segs: ns, ...(text && lead ? { lead: true as const } : {}), ...(text && trail ? { trail: true as const } : {}) });
  });
  if (problems.length) return { ok: false, problem: problems.join(' '), lines: named };
  return { ok: true, lines: out };
}

/** The "unchanged" test for a page answer: line for line, HTML whitespace collapsed (pages render collapsed). */
export function samePageCopy(offered: string, answer: string): boolean {
  const o = lfLines(offered);
  const a = lfLines(answer);
  while (a.length > o.length && !noHtmlSpace(a.at(-1)!)) a.pop();
  return a.length === o.length && a.every((l, i) => squashHtml(l) === squashHtml(o[i]!));
}
