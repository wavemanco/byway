/** Where each of the deck's links goes, and the lock view a stored answer is checked against (page-copy.ts says how the parts fit). */
import { attributesOf, squashHtml } from '../html-tokens.ts';
import { deckLines, type PageDeck, readPageCopy, slotText } from './read.ts';

// ---- links: where each one goes ------------------------------------------------------------------------------------

export const hrefOf = (raw: string): string => attributesOf(raw).find((a) => a.name === 'href')?.value ?? '(no address)';
/** An address as the prompt and refusals name it: cut to 60 characters. */
const shortAddress = (h: string): string => (h.length > 60 ? `${h.slice(0, 57)}...` : h);

/** Why lines in a tangled link's reach cannot be changed, naming the link. */
export function tangledWhy(p: PageDeck): string {
  const href = p.tangledAt === undefined ? '(no address)' : hrefOf(p.tokens[p.tangledAt]!.raw);
  const link = href === '(no address)' ? 'a link on the page' : `a link on the page (to ${shortAddress(href)})`;
  return `${link} is left open or holds another link, around a table, a list box, an svg or other markup where byway cannot tell which words a browser shows as that link's words`;
}

/** 1-based line numbers as words: "Line 3", "Lines 3 to 5", "Lines 2, 4 to 6 and 9". */
export function linesNamed(ns: number[]): string {
  const runs: string[] = [];
  for (let k = 0; k < ns.length; ) {
    let j = k;
    while (j + 1 < ns.length && ns[j + 1] === ns[j]! + 1) j++;
    runs.push(j === k ? `${ns[k]}` : `${ns[k]} to ${ns[j]}`);
    k = j + 1;
  }
  return `${ns.length > 1 ? 'Lines' : 'Line'} ${runs.length > 1 ? `${runs.slice(0, -1).join(', ')} and ${runs.at(-1)}` : runs[0]}`;
}

/** Each link part of the deck, by position: its line (0-based), its words as shown, and its address. */
export function linkParts(p: PageDeck): { line: number; words: string; href: string }[] {
  const out: { line: number; words: string; href: string }[] = [];
  p.units.forEach((u, i) => {
    if (u.wholeLink !== undefined) out.push({ line: i, words: squashHtml(u.text), href: hrefOf(p.tokens[u.wholeLink]!.raw) });
    for (const s of u.segs) if (s.kind === 'link') out.push({ line: i, words: squashHtml(s.slots.map((x) => slotText(p, x)).join('')), href: hrefOf(p.tokens[s.link!]!.raw) });
  });
  return out;
}

/** At most this many links are named in the VOICE prompt, each address cut to 60 characters. */
const LEGEND_MAX = 40;

/**
 * What the VOICE prompt adds for a page, from the page itself (never from the person's answer), after the line rule the
 * workflow's question ends with (PAGE_LINES_RULE in workflow/wording.ts, R-SUFFIX): the bracket rule when a line has
 * link words in brackets, and where each link goes, so link words are the person's informed choice. Empty for a page
 * with neither, and no line that cannot be changed.
 */
export function pageVoiceSuffix(p: PageDeck): string {
  const parts: string[] = [];
  if (p.units.some((u) => u.marked)) parts.push("Words in [brackets] are a link's words: keep one pair of brackets per link, in order, and leave a pair empty, [], to remove that link. To write a bracket as text, put \\ before it.");
  // Lines in a tangled link's reach cannot be changed, so their links are not named.
  const links = linkParts(p).filter((x) => !p.units[x.line]!.tangled);
  if (links.length) {
    const shown = links.slice(0, LEGEND_MAX).map((x) => `line ${x.line + 1} "${x.words}" goes to ${shortAddress(x.href)}`);
    parts.push(`Links stay where they are; only their words change. Where each one goes: ${shown.join('; ')}${links.length > LEGEND_MAX ? `; and ${links.length - LEGEND_MAX} more` : ''}.`);
  }
  const tangled = p.units.flatMap((u, i) => (u.tangled ? [i + 1] : []));
  if (tangled.length) parts.push(`${linesNamed(tangled)} cannot be changed in this step: ${tangledWhy(p)}; leave ${tangled.length > 1 ? 'them as they are' : 'it as it is'}.`);
  return parts.join(' ');
}

/** The page keepsVoice lock: the deck as shown (marks included) and each link part's address, by position. */
export function pageLockView(html: string): string {
  const p = readPageCopy(html);
  return JSON.stringify({ deck: deckLines(p), links: linkParts(p).map((x) => x.href) });
}
