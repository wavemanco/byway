# F07's arbiter corpus

The pages, generators, hand cases and oracles that F07's fix rounds 12 to 14 ran page VOICE against ([ADR-0081](../../../../docs/adr/0081-voice-writes-the-persons-copy-exactly.md)), and every answer's outcome in round 14's run of the realistic pages. Run it again before any Playwright upgrade: the skeptic of the held questions' brief advised keeping it in the repository for that (2026-10-16, [decision-briefs-2026-10-16.md](../../../../docs/adr/evidence/decision-briefs-2026-10-16.md#the-held-questions)). Claude adds: and when a change touches how page VOICE reads or writes a page (`page-copy.ts` and its `page-copy/` folder, `page-arbiter.ts`, `pages.ts` and its `pages/` folder, `copy.ts`), since nothing else in the repository runs the arbiter on pages like these.

It does not run with `pnpm test` or `pnpm verify`: the realistic pages alone take hours, and every page needs the runner's Chromium. The files are `.mts`, so neither the typecheck nor vitest picks them up.

Until 2026-10-18 this existed only under the Windows Temp folder (`C:/Users/arvik/AppData/Local/Temp/byway-fixes/scratch/runner-copy/r13/ev/` and `r14/ev/`, and the round-4 to round-6 verifiers' case files in `scratch/verify-F07-r4/` to `verify-F07-r6/`). The files are copied unchanged but for their paths: they import the runner from this folder (`../../src/…`, `../helpers/voice-activity.ts`) and Playwright as the runner resolves it, and they write their outputs outside the repository, to `$F07_OUT` (default: the system's temp folder, `byway-f07/`) or the folder each command names. `run-realistic.sh`, `compare.mjs`, `compare-hand.mjs` and `expected/` were made for this folder when it was copied in.

## What is here

| | |
|---|---|
| `pages/` | The 46 realistic pages, byte for byte as round 14 read them (`.gitattributes` keeps their line ends) |
| `pages-verifier/` | The round-13 verifier's own four realistic pages |
| `act12.mts`, `act13.mts` | The real page VOICE activity (`openCheckpoint` and `finishHumanStep` through the runner's test helper, the runner's Chromium as the arbiter): one opened question per page, each answer tried against it |
| `real14r.mts` | Round 14's runner for the realistic pages: each offered line edited six ways (a word, appended, inserted, punctuation, rewritten, deleted), every stored write and every refusal, placed again, judged; a crashed oracle or Chromium is started afresh and that visit or answer made again |
| `oracle12.mts`, `judge12.mts` | The round-11 verifier's oracle: what a visitor sees, decided by paint |
| `vo13.mts`, `judge13.mts` | The round-12 verifier's oracle, written apart from both the arbiter and `oracle12`: the page's scripts on the real clock, vertical and turned text |
| `gen13.mts` | The round-11 verifier's generator (modes `atk`, `lv`, `xv`, `mix`, `x`, `glue`, `links`), judged by `oracle12` |
| `gen-v14.mts` | The round-12 verifier's generator (mode `r12`: rotated, vertical, motion-only and nudged rows), judged by `vo13` |
| `cases13.mts`, `cases/verify-F07-r4/` to `r6/` | Every hand case the round-4 to round-6 verifiers wrote, judged by `oracle12` |
| `hand12.mts`, `cases/cases-*.mts` | The hand cases round 12 ran (the round-11 verifier's and earlier rounds'), judged by `oracle12` |
| `hand13.mts`, `vcases/` | The round-12 verifier's hand cases (`cases-a` to `cases-h`), the round-6 verifier's reproductions (`cases-r6orig`) and the round-11 verifier's (`r11-cases-*`), judged by `vo13` |
| `run-realistic.sh` | Runs the realistic pages in round 14's groups, then `compare.mjs` |
| `compare.mjs`, `expected/round14.json` | Each answer's outcome in round 14's realistic runs (round 14's final code, 6285122; from its `out/real14b`), and the comparison of a new run with it |
| `compare-hand.mjs`, `expected/round13-hand.json` | Each hand case's outcome in round 13's runs (40c076c, and 5e3543f for hand13's `cases-c` and `cases-d`, which round 13 ran again there), and the comparison of a new run with it |
| `compare-gen.mjs`, `expected/generators-1.63.0/` | The generators' twelve jobs as they ran on Playwright 1.63.0 (F07 (a); below), each job's tally and the edits it lists, as the jobs wrote them, and the comparison of a new run with them |

## Running it

The realistic pages, compared with round 14, from the repository's root:

```sh
bash packages/runner/test/f07-corpus/run-realistic.sh [out-folder]
```

A relative out-folder is taken from where the command is run; each group's exit status is in `done.txt` there. `WORKERS` sets how many groups run at once (default 4; round 14 found that more than about 6 lose groups to crashed browsers). A group already begun in the out folder is skipped, so a second command on the same folder adds workers; to finish a stopped run, remove the stopped groups' locks and outputs and run it again on the folder. The second oracle's groups (`V…`) have one page each, as round 14 split them, because that oracle is slow. At the end `compare.mjs` prints every answer whose outcome differs from round 14's, or that round 14 did not have, and how many of round 14's answers the run is missing, and exits 1 if there is any of these. An outcome is a stored write with its oracle's verdict, a refusal by the arbiter with its reason, or a refusal by the reader or placement (the start of its message).

The generators and the hand cases, from `packages/runner`, as round 13 ran them (`OUT=…` names where each writes):

```sh
EDGE_TYPED=1 OUT=<out>/gen/atk-edge-12101 npx tsx test/f07-corpus/gen13.mts 12101 300 atk
OUT=<out>/gen/atk-12102 npx tsx test/f07-corpus/gen13.mts 12102 300 atk
EDGE_TYPED=1 OUT=<out>/gen/lv-edge-12103 npx tsx test/f07-corpus/gen13.mts 12103 300 lv
EDGE_TYPED=1 OUT=<out>/gen/xv-edge-12104 npx tsx test/f07-corpus/gen13.mts 12104 300 xv
EDGE_TYPED=1 OUT=<out>/gen/mix-edge-12105 npx tsx test/f07-corpus/gen13.mts 12105 300 mix
EDGE_TYPED=1 OUT=<out>/gen/x-edge-12106 npx tsx test/f07-corpus/gen13.mts 12106 300 x
OUT=<out>/gen/glue-12107 npx tsx test/f07-corpus/gen13.mts 12107 300 glue
OUT=<out>/gen/links-12108 npx tsx test/f07-corpus/gen13.mts 12108 300 links
EDGE_TYPED=1 OUT=<out>/genv/r12-edge-13101 npx tsx test/f07-corpus/gen-v14.mts 13101 300 r12
OUT=<out>/genv/r12-13102 npx tsx test/f07-corpus/gen-v14.mts 13102 300 r12
EDGE_TYPED=1 OUT=<out>/genv/r12-edge-13201 npx tsx test/f07-corpus/gen-v14.mts 13201 300 r12
OUT=<out>/genv/r12-13202 npx tsx test/f07-corpus/gen-v14.mts 13202 300 r12
CASES_OUT=<out>/cases/cases13.json npx tsx test/f07-corpus/cases13.mts
HAND_OUT=<out>/cases npx tsx test/f07-corpus/hand12.mts cases-h1.mts   # and cases-h2 to h5, cases-r10h1, cases-r6, cases-sliver
HAND_OUT=<out>/cases-v npx tsx test/f07-corpus/hand13.mts cases-a.mts  # and every other file in vcases/
```

On the owner's machine, on 2026-11-01 and 02, each `gen13.mts` job took about 10 to 20 minutes and each `gen-v14.mts` job about three hours, `vo13` running each page's scripts on the real clock: the twelve take about 14 hours one after another. Round 13's own times were not kept; the "about half an hour" a job this file said until then was an estimate (ADR-0110's Later note of 2026-11-02). Then, for the generators, from `packages/runner`:

```sh
node test/f07-corpus/compare-gen.mjs <out>
```

It compares each job of the baseline taken on Playwright 1.63.0 (`expected/generators-1.63.0`) with the job of that name in `<out>`: the tally's counts, then each edit the job lists, matched by page and answer, since the pages are seeded and a job makes the same pages each run while each page is offered the same number of lines. It prints every count and every edit that differs, and every job missing or stopped early, and exits 1 if there is any of these. A second folder after `<out>` is compared in place of the baseline. The jobs append to their lists, so remove a job's files from `<out>` before running it there again: a list longer than its tally counts is printed as `LIST`. Then, for the hand cases:

```sh
node test/f07-corpus/compare-hand.mjs <out>
```

It prints every case whose outcome differs from round 13's or that round 13 did not have, and every case of round 13's the run is missing, and exits 1 if there is any of these. A case is missing when its file was not run into `<out>`, or its harness stopped before writing (each writes its file once, at the end) or skipped it (`cases13.mts` and `hand12.mts` skip a file whose lock a stopped run left in `<out>`), so a run of some files only does not pass. A folder that does not exist exits 2. An outcome is cases13's outcome, or hand12's and hand13's kind with the oracle's verdict, or "NOT TRIED" with the lines offered when the case's answer does not fit the offer.

## Opening a page

The pages are sites the fix rounds' agents wrote, as a model writes a page. Their names, email addresses, phone numbers and social links were written by the model with the pages. Nobody checked whether any of them belongs to a real person or business, and a model can write a real one. They stay as written, because the pages are kept byte for byte.

A page opened in a browser runs the scripts it loads from CDNs (GSAP, Tailwind's browser build, AOS, Bootstrap, Alpine), with no integrity check. Two of those references name no exact version: `cdn.tailwindcss.com` (`pages/e-tailwind.html`) and `@tailwindcss/browser@4` (`pages/y1-tw-studio-turned.html` and `pages-verifier/q2-tailwind-saas.html`), so they load whatever build the CDN serves that day, which may not be the one round 14 ran; a rerun of those pages can differ for that reason alone. The oracles' browsers let through only the font and CDN hosts the pages use, and abort every other request.

## What a pass means

For the realistic pages, `compare.mjs` finds every answer's outcome as in round 14; for the hand cases, `compare-hand.mjs` finds every case's as in round 13. Neither record is all clean: ADR-0081 lists what its oracles judged otherwise and how each class was settled (by a plain look at the written page, an HTML diff and the other checks it names), and its "not checked" list. A changed outcome is a change in what the arbiter does, or in what an oracle sees, to be settled the same way. Both scripts print the second kind (the same write stored, or the same refusal, with the oracle's verdict alone differing) as `VERDICT DIFFERS`, and the first as `DIFFERENT`. The second oracle (`vo13`) runs the page's scripts on the real clock, and its verdict on a few cases varies from run to run (below): expect `VERDICT DIFFERS` lines from it on the portfolio and grill pages, and on hand13's `cases-b` case `nudge-left-link-typed-after`, so a run can exit 1 on those alone.

For the generators, `compare-gen.mjs` finds every count and every listed edit as in the baseline taken on Playwright 1.63.0. That baseline is not all clean either: its jobs list every stored write an oracle judged otherwise and every refusal by the arbiter, in the classes ADR-0081 settled for round 13's runs (below), and a changed outcome is settled the same way. It prints the two kinds as the other scripts do, and its `VERDICT DIFFERS` lines from `gen-v14.mts`'s jobs are expected for the same reason: `vo13` judges them. A job makes the baseline's pages only while each page is offered the same lines as then, since both generators draw each page's edits from the stream that makes their pages, a draw for each line offered (`gen-v14.mts` makes none for the first) and more for each line edited, by its text (below): after a page offered other lines, the job's later listed edits show as `DIFFERENT`, and the job is read by its counts. byway's read of a page runs on Playwright's stopped clock, and so does `oracle12`, which judges `gen13.mts`'s jobs: ordinary load slows those jobs, and the layout job run on a machine doing other work gave the baseline's outcomes exactly (below). Their parts on wall-clock time are limits: the read's 30 seconds, the question's 40 seconds for its two reads, and `oracle12`'s 60-second load and two 40 ms waits after a scroll. A page past one of them throws, its tally counts it, and the job's later pages shift. `vo13` judges `gen-v14.mts`'s pages on the real clock, with fixed waits, while some of their lines move or fade in on a timer, so a busy machine may move its verdicts (not measured): run those jobs on a machine left to them, as the baseline's were.

## Runs on this repository's code

On 2026-10-18 and 19, on the owner's Windows machine, on this branch's code (its runner is main's at 8401820):

- The realistic pages, with `run-realistic.sh` (5 workers; the second oracle's groups were then split by page, as the script now has them): all 10,055 of round 14's answers, the arbiter doing as in round 14 on every one. 9,991 outcomes are round 14's. On the other 64, stored both times, `vo13`'s verdict differed: 12 on the portfolio page and 52 on the grill page (`y3-gsap-zoom-sticker.html`), the two pages whose CSS ticker ADR-0081 names as the cause of most of that oracle's flags in round 14. In a second run of the grill page alone, the arbiter again did as in round 14 on all 171 of its answers, and `vo13`'s verdict differed from the first run's on 102 of them (from round 14's on 87): on that page its verdict varies from run to run.
- The hand cases, every file: 745 of the 746 cases as in round 13. The other, hand13's `cases-b` case `nudge-left-link-typed-after`, was refused by the arbiter with round 13's message, and `vo13` judged the refused write, placed again, GLUED where round 13's run had it ok. In two more runs of `cases-b` it judged it ok.
- The generators, a few pages each, to show they run (round 13 ran 300 pages a job): of 18 edits, `gen13.mts 12101 6 atk` with `EDGE_TYPED=1` stored 15, all judged ok, wrote nothing for 2 and refused 1 (it would have left a button empty); `gen-v14.mts 13102 6 r12` stored 15, of which `vo13` judged 14 ok and one, in vertical text, SPLIT, and wrote nothing for 3.

On 2026-11-01 and 02, on the owner's Windows machine, on main's code at f9cc336 with Playwright 1.63.0, the generators' baseline (F07 (a), [ADR-0110](../../../../docs/adr/0110-playwright-updated-within-two-weeks-of-each-release.md)): the twelve jobs as the commands above give them, one after another, on a machine left to them. Their outputs are `expected/generators-1.63.0`.

- `gen13.mts`, its eight jobs (124 minutes): of 18,657 deck lines 16,917 were offered. Of 7,200 edits, 924 changed nothing; the reader and placement refused 1,153 (605, 408, 126 and 14 by ADR-0081's four reasons); the arbiter refused 108; 5,015 were stored. The oracle judged 4,910 stored writes right and 105 otherwise, in ADR-0081's classes with its counts: 49 a changed line that was only a no-break space, 38 link words of a link the markup misnests, 14 a sliver of a letter an svg's box cuts, 2 a full stop in small sub or sup text (one in sup, and one in sub, which the oracle names a line not painted in one piece), 1 a screen-reader-only word over other text's ink, and 1 a space typed after a drop cap. Of the arbiter's 108 refusals the oracle judged 69 wrong as written and 39 right. Each figure is round 13's but for one edit, stored there and refused here; the attack seed 12101 stores 709 writes, every one judged right, as ADR-0081 says of round 13's run.
- That edit, found by running the layout job (`lv`, seed 12103) again on round 13's code (5e3543f, in a clone with this folder copied in): there it stores 657 and the arbiter refuses 20, which with the other seven jobs as here makes round 13's 5,016 stored and 107 refused. `compare-gen.mjs` on that run names two edits that differ from this baseline: an answer round 13's code stored, refused here as words in another order, and one both refuse, there as text a stylesheet adds left on its own ("•"), here as words in another order. The oracle judges both written pages right. Both edits moved with round 14's c2bfb67, which puts two pieces of text across a box's edge, offset across their line, on one row, so that the row's order test applies to them: run again in the same way on 2026-11-02, on a machine doing other work too, the job gives this baseline's counts and edits at c4cb532 (round 14's last change to the arbiter) and at c2bfb67, and round 13's at b441551, the commit before c2bfb67.
- `gen-v14.mts`, its four jobs (12.4 hours, 11,078 to 11,177 s a job): of 7,141 deck lines 6,808 were offered. Of 3,600 edits, 410 changed nothing, the arbiter refused 207 and 2,983 were stored, of which `vo13` judged 2,752 right and 231 otherwise (77 glued, 151 split, 3 with other characters); of the arbiter's 207 refusals it judged 96 wrong as written (48 glued, 45 split, 3 other characters) and 111 right. Round 13's four seeds (ADR-0081): 7,137 deck lines, 6,820 offered; 394 changed nothing, 225 refused by the arbiter, 2,981 stored, 2,757 judged right and 224 otherwise; of its refusals 120 wrong as written and 105 right. These are not the same pages: each generator draws its edits from the stream that makes its pages, a draw for each line offered and more for each line edited, so once one page is offered other lines every page after it differs (`gen13.mts`'s pages are round 13's, every page having been offered the same lines as then) (7,141 deck lines against 7,137), and round 14 changed what the read offers for turned and vertical text. The jobs are compared with round 13's in total only: ADR-0081 gives no figures per seed, and no class counts were made here. On this code the pages repeat for seed 13101's first 30 pages, run again on 2026-11-02, which listed the baseline's 5 refusals and its 1 write judged otherwise, each with the same message and verdict; a whole job run again is backlog row F07 (e).
- On 2026-11-28 (F07 (e)), seed 13101's job again, whole, on main's code at 5b6c76a with Playwright 1.63.0, in a clone of its own, on a machine left to it (its processor load, logged each minute beside it, averaged 9.5% and never passed 18.9%): 11,197 s, against the baseline's 11,177. compare-gen.mjs, against a folder holding that job alone (its three files from `expected/generators-1.63.0/genv`), found nothing different: the same tally, the same 58 refusals and the same 59 stored writes the job lists, each with the same message and verdict, and not one `VERDICT DIFFERS` line. So `gen-v14.mts`'s pages repeat on one code, and the first update compares its jobs edit by edit; on a busier machine `vo13`'s verdicts may still move, and a `VERDICT DIFFERS` line is read as that before anything else.
- On 2026-11-28, gen13's eight jobs run again on B-189's split of page-copy.ts (2abd025) gave the baseline's every list and edit but one: in `links-12108`, the answer `["T & <co>","Order Orderus now","R&D Call Order bread","Order [Fresh today]","us caféus now","[R&D us] six"]`, stored in both runs, was judged right in the baseline and DIFF:chars in the run (`compare-gen.mjs` prints it as DIFFERENT, NOT LISTED against STORED). The page it writes holds a `<marquee>`, and `oracle12.mts` measures its text where the marquee has moved it: judged ten times, the same written page was ok five times and DIFF:chars five times. The original page-copy.ts and the split write that page byte for byte the same. So a gen13 run can differ from the baseline on that edit with nothing changed; read it as the oracle's verdict alone.
- On 2026-11-28, the hand cases and gen13's eight jobs run again on B-189's split of pages.ts (d775331's code, in a clone of its own): the 746 hand cases as in round 13, and the eight jobs as the baseline in every count, list and edit, that marquee edit judged right as in the baseline.
- No job threw, timed out or lost a browser. Each job leaves its last page's bench folder (`byway-voice-*`) in the system's temp folder.

## Not kept

The runs' outputs, logs and screenshots (`out/`, among them `out/adjudge` and the first wave's `out/real`); the scripts that settled the oracles' findings by class (`classify.cjs`, `classes.cjs`, `look-real.mts`, `look-refused.mts`, `shot-json.mts`, `unturn.mts`, `cycleview.mts`, `genview.mts`, `genview-real.mts`, `cmp13b.cjs`, `cmpkind.cjs`, `diffcheck14.cjs`, `diffcheck.cjs`, `judge-self.mts`); `sameread.mts` and `sameread14.mts`; and the round-13 verifier's harness and probes (`real15.mts`, `judge-all.mts`, `run14.mts`, `vo14.mts`, `atk1`, `atk2`, `atk4`, `atk5`, `probe-3d`, `probe-ellipsis`, `probe-ellipsis-zoom`, `probe-zoomclip`). They were local working files. Of the baseline's run of 2026-11-01 and 02, its logs and the outputs of the layout job run again on round 13's code are not kept either: the logs hold only Node's notice that SQLite is experimental and each job's exit status, and that run's two differing edits are named above. Nor are the outputs of that job's runs on round 14's commits of 2026-11-02: each matches this baseline or round 13's run, as said above.
