/**
 * A web page's copy deck, and VOICE's exact write-back into the page (F07, ADR-0081). Imported by copy.ts and page-arbiter.ts.
 * The code is in page-copy/ (B-189): read.ts (the deck: INLINE, BLOCK, OpenElements, readPageCopy), edit.ts
 * (readPageEdit), links.ts, removal.ts (removable, the <br> runs, gapKept, markOf), place.ts (placePageEdit, wordPairs)
 * and verify.ts (pageEditProblems); this file re-exports the names the rest of byway uses.
 *
 * The deck: one line ("unit") per run of visible text, in reading order, read with the browser-faithful tokenizer
 * (html-tokens.ts). A run is text with no tag inside it but inline formatting (INLINE: a, abbr, b, bdi, bdo, cite,
 * code, data, dfn, em, i, kbd, mark, q, s, samp, small, span, strong, sub, sup, time, u, var, wbr), so a block is one
 * line unless a <br>, a nested block or any other tag splits it, including the tags of elements browsers show inline
 * (font, label, ins, del, button, an image, an svg, a control). Head content is not offered except the <title> (text
 * that is not whitespace ends the head, as browsers end it, and continues the body's first line); <pre>, raw text,
 * CDATA, attribute copy and the content of a hidden element browsers show inline (a canvas's fallback among them) are
 * not offered (a hidden block is read as its own lines; VOICE then leaves out every line Chromium does not show: see readPageCopy's notOffered, and
 * page-arbiter.ts). A block that holds only links side by side (a nav) gives one line per link. One notation holds on every line: a link's words inside a line are shown in [brackets]; a literal
 * "[", "]", or a backslash before one of them or before a bracket of the notation, is shown escaped with a backslash.
 * A line that is exactly one link's words is shown plain (a "whole-link" line). A link is an <a> with an href; one
 * without is a placeholder, and its words are plain.
 *
 * The reader builds no tree, but tracks the open elements as browsers do where that decides what is copy (see
 * OpenElements): end tags are matched by browsers' rules (scope, special elements, the adoption agency), browsers'
 * implied ends for start tags are applied, and ignored tags open nothing. Besides the deck's runs, it reads the page's
 * blocks as browsers show them by their default stylesheet (BLOCK): the removal rule and the verifier use those, so no
 * removal runs two lines together on screen as the reader reads blocks. Foster parenting is not modelled: what browsers
 * move out of a table is marked, and never removed. The reader is a model: the browser arbiter (page-arbiter.ts) has
 * the last word on every VOICE write.
 *
 * Links are read where browsers end them: at the next <a ...> or </a> tag. A link the page leaves open (an unclosed
 * <a>, "<a href=x/>", one a misnested closing tag pops) reaches the following blocks, and an <a> inside another ends
 * the first. Where browsers may stop, skip or resume it (its reach holds a table, a list box, svg or math; something
 * like that it holds is still open at its own </a>; or eight or more blocks opened inside it are open where it ends),
 * byway cannot tell without building the tree: the link is tangled, and every line from it on is offered but cannot be
 * changed.
 *
 * The write-back has three parts that never call a model:
 * - readPageEdit: the person's answer as an exact positional edit (one line per unit; an empty line deletes its text);
 * - placePageEdit: deterministic placement. Changed text goes into the line's text slots, words aligned to the old
 *   words so formatting follows whole words or pieces (a documented rule, not verified); link words go where the
 *   person put their brackets, and no word crosses a link's edge (words outside brackets never go into an image or
 *   icon link, and a whole-link line's words all stay in its link). A gap between two words the person kept, which
 *   stood side by side, keeps the page's own whitespace where it lay in one run of text (so a white-space style keeps
 *   an address's line breaks); every other gap is the person's single space. A line's edge whitespace stays in the slot that
 *   held it, unless it would then show as a space where the person's line has none (text glued to a link whose edge
 *   space sat inside it): then it is dropped. Elements left empty are removed when the shared rule allows (never one
 *   that carries a hook such as id, data-* or aria-*, never one browsers close elsewhere than its own end tag, never
 *   one whose removal would join two runs of text, as runs or as blocks on screen, or move where browsers end a link),
 *   and the whitespace placement put inside a removed element is written where it was, a deleted line's too where text
 *   stands on both sides (gapKept). Where new words go past the slot holding a line's edge whitespace, the line's new
 *   edge gets a space if text beside it on its screen line needs one. The <br> run a deleted line leaves goes with it.
 *   It returns its removals as a witness;
 * - pageEditProblems: the verifier. It checks the witness against the shared rule, compares the markup token for token
 *   (the page before, less exactly the witnessed removals), accounts for every run of text, checks each line's words
 *   (a gap other than one space only where the line before had those bytes between the same two words), the line as
 *   it shows (edge whitespace included, whitespace collapsed) and its edge whitespace, and each link
 *   part's words, that no link or button whose shown words were in a changed line is left without words a browser
 *   shows, unnamed (an image's alt or a label names one that keeps an image or icon; hidden words name nothing), and
 *   reads the written page fresh: each run's words, which of them are in which link (with its address), and each block
 *   as browsers show blocks, whitespace collapsed, against the page before with the person's lines in place and its own
 *   separators between lines. It shares the removal rules with placement (removable, the <br> runs, gapKept), not
 *   placement's alignment or its choices among removals, and it is not independent of the reader, so a page the reader
 *   misreads can pass it: the browser arbiter (page-arbiter.ts) checks every write after it.
 * Reading, placing and verifying are linear in the page (amortized), except that placement matches a changed block's
 * old and new words: by a table quadratic in the words of that block (a line of up to about a thousand words), and
 * past that by an edit script whose cost grows with the words changed (capped; see wordPairs). None of them throws.
 */
export { deckLines, type PageDeck, readPageCopy } from './page-copy/read.ts';
export { type EditLine, type PageEdit, type PageRefusal, readPageEdit, samePageCopy } from './page-copy/edit.ts';
export { linkParts, pageLockView, pageVoiceSuffix } from './page-copy/links.ts';
export { editPairs, oneForOne, type Placed, placePageEdit, tablePairs, type Witness } from './page-copy/place.ts';
export { pageEditProblems } from './page-copy/verify.ts';
