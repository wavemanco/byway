/**
 * The weekly run's price report (scripts/price-report.ts; PRICE-CADENCE, block 2), at the owner's answer of 2026-10-21
 * 23:15, "Weekly report + monthly re-read + date in the app (Recommended)": "A weekly CI report (reporting only)
 * compares OpenRouter's price API exactly and checks the other providers' pages for changed figures; Claude re-reads
 * every page monthly and at once when the report flags a change". What it says is tested here on pages shaped as the
 * providers' are (a Markdown table, HTML tables, a pricing script, fal's price sentences, OpenRouter's JSON), built from
 * the price table so they hold whatever it records, and never on the network. Its step in verify.yml is in ci.test.ts.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRICES, PRICES_CHECKED, type PriceRow } from '../../packages/gateway/src/prices.ts';
import { decimal, OPENROUTER_MODELS, openRouterReport, pageReport, pageScripts, pageText, plain, priceStretch, pricePages, propsFigures, REREAD_DUE_DAYS, report, rereadLine, samePerToken, type OpenRouterModels, type PriceReportOptions } from '../price-report.ts';

const row = (provider: PriceRow['provider'], model: string, from?: string) => PRICES.find((r) => r.provider === provider && r.model === model && r.from === from)!;
const $ = (n: number) => `$${n.toFixed(Math.max(2, (String(n).split('.')[1] ?? '').length))}`;
const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
const CHECKED = new Date(`${PRICES_CHECKED}T12:00:00.000Z`);

/**
 * Anthropic's page as served in Markdown: one table row per model, base input, writes, hits and output, then Claude
 * Haiku 5.5's two rows priced by prompt length (no row of byway's: no profile uses it), and the long-context sentence
 * as the page words it, with its links.
 */
function anthropicPage(rows = PRICES.filter((r) => r.provider === 'anthropic'), names = pricePages(CHECKED)[0]!.names!): string {
  const lines = rows.map((r) => `| ${names[r.model]} | ${$(r.inputPerMTok)} / MTok | ${$(r.cacheWritePerMTok!)} / MTok | $99 / MTok | ${$(r.cacheReadPerMTok!)} / MTok | ${$(r.outputPerMTok)} / MTok |`);
  const haiku = ['| Claude Haiku 5.5 (for prompts up to 100,000 tokens) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |', '| Claude Haiku 5.5 (for prompts over 100,000 tokens) | $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |'];
  const sentence = 'Claude 4.6 and later models (except Claude Haiku 5.5) and [Claude Mythos Preview](https://example.test/glasswing) include the full [1M token context window](https://example.test/context) at standard pricing. (A 900k-token request is billed at the same per-token rate as a 9k-token request.)';
  return ['## Model pricing', '', '| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |', ...lines, ...haiku, '', '### Long context pricing', '', sentence, ''].join('\n');
}

/**
 * How OpenAI's page prices its other processing speeds against Standard, each in a table of its own that names every
 * model again: Batch at half, Fast at twice and Ultrafast at six times (the page as read on 2026-10-23). Its pricing
 * script has a map per speed at the same ratios, and a Flex map at Batch's. So when every price of a model doubles,
 * its Batch row shows the old figures, and when every price halves, its Fast row does.
 */
const OPENAI_SPEEDS = [
  ['Standard', 1],
  ['Batch', 0.5],
  ['Fast', 2],
  ['Ultrafast', 6],
] as const;
/** A figure times a factor, as the page would print it. */
const times = (n: number, k: number) => Math.round(n * k * 1_000_000) / 1_000_000;

/**
 * OpenAI's page: the Flagship models' heading and context-length switch, whose Long tab's label gives the threshold of
 * the rows' tier; a table per processing speed in the page's order, Standard first; the Cyber models' heading, switch
 * and table, of a model byway does not price; and the island that loads its pricing script. `scale` multiplies every
 * figure of a model, in every table, as a change of its prices would.
 */
function openaiPage(rows = PRICES.filter((r) => r.provider === 'openai'), scale: Readonly<Record<string, number>> = {}): string {
  const cells = (r: PriceRow, k: number) => [r.inputPerMTok, r.outputPerMTok, r.cacheReadPerMTok, r.cacheWritePerMTok].map((n) => `<td>${n === undefined ? '-' : $(times(n, k * (scale[r.model] ?? 1)))}</td>`).join('');
  const tables = OPENAI_SPEEDS.map(([speed, k]) => `<h4>${speed}</h4><table>${rows.map((r) => `<tr><td>${r.model}</td>${cells(r, k)}</tr>`).join('')}</table><p>All models</p>`).join('');
  const k = PRICES.find((r) => r.provider === 'openai' && r.longContext)!.longContext!.aboveInputTokens / 1000;
  const lengths = `<button aria-label="Short: ≤${k}K input tokens">Short</button><button aria-label="Long: &gt;${k}K input tokens">Long</button>`;
  const cyber = `<h2>Cyber models</h2>${lengths}<table><tr><td>gpt-5.6-sol</td><td>$4.00</td><td>$20.00</td></tr></table>`;
  return `<html><body><astro-island component-url="/_astro/pricing.Ab1.js?dpl=x" props="{}"></astro-island><astro-island component-url="https://elsewhere.example/_astro/x.js"></astro-island><h2>Flagship models</h2>${lengths}${tables}${cyber}<script>var hidden = "gpt-6-astra $1.00";</script></body></html>`;
}

/**
 * OpenAI's pricing script: the Long table as a map per processing speed, minified object literals in the script's
 * order (ultrafast, standard, fast, batch, flex), at the page's ratios to Standard; `scale` as for the page.
 */
function openaiScript(rows = PRICES.filter((r) => r.provider === 'openai' && r.longContext), scale: Readonly<Record<string, number>> = {}): string {
  const lit = (n: number) => String(n).replace(/^0\./, '.');
  const map = (k: number) =>
    rows
      .map((r) => {
        const t = r.longContext!;
        const at = (n: number) => lit(times(n, k * (scale[r.model] ?? 1)));
        // A cached-input rate a row does not record would still be in the script.
        return `"${r.model}":{input:${at(t.inputPerMTok)},output:${at(t.outputPerMTok)},cachedInput:${at(t.cacheReadPerMTok ?? t.inputPerMTok / 10)},cacheWrite:${at(t.cacheWritePerMTok!)}}`;
      })
      .join(',');
  return `var m={ultrafast:{${map(6)}},standard:{${map(1)}},fast:{${map(2)}},batch:{${map(0.5)}},flex:{${map(0.5)}}};export{m as default}`;
}

/**
 * Google's page: a section per model, each with its paid-tier input and output prices, tiers where it has them, their
 * threshold in the page's words; `first`, sections of models byway does not price, before byway's.
 */
function googlePage(rows: readonly PriceRow[] = PRICES.filter((r) => r.provider === 'google'), first = ''): string {
  const byModel = new Map<string, PriceRow[]>();
  for (const r of rows) byModel.set(r.model, [...(byModel.get(r.model) ?? []), r]);
  const price = (rs: PriceRow[], pick: (r: PriceRow) => number, long?: number) => {
    const k = (rs[0]!.longContext?.aboveInputTokens ?? 0) / 1000;
    return long !== undefined ? `${$(pick(rs[0]!))}, prompts &lt;= ${k}k tokens<br>${$(long)}, prompts &gt; ${k}k tokens` : rs.map((r) => `${$(pick(r))} ${r.from ? `starting ${r.from}` : 'now'}.`).join(' ');
  };
  const sections = [...byModel].map(([model, rs]) => {
    const long = rs[0]!.longContext;
    const image = rs[0]!.perImageUsd !== undefined ? ` Equivalent to ${$(rs[0]!.perImageUsd)} per 1K image.` : '';
    // The page's "Context caching price", where the row records one.
    const cache = rs[0]!.cacheReadPerMTok !== undefined ? `<tr><td>Context caching price</td><td>Not available</td><td>${price(rs, (r) => r.cacheReadPerMTok!, long?.cacheReadPerMTok)}</td></tr>` : '';
    return `<h3>${model}</h3><table><tr><td>Input price</td><td>Not available</td><td>${price(rs, (r) => r.inputPerMTok, long?.inputPerMTok)}</td></tr><tr><td>Output price</td><td>Not available</td><td>${price(rs, (r) => r.outputPerMTok, long?.outputPerMTok)}${image}</td></tr>${cache}</table>`;
  });
  return `<html><body>${first}${sections.join('')}</body></html>`;
}

/** A fal model page: its price in one sentence, Kling 2.5's first 5 seconds at its rate per second. */
const falPage = (r: PriceRow) => `<html><body><p>For 5s video your request will cost ${$(times(r.perSecondUsd!, 5))}. For every additional second you will be charged ${$(r.perSecondUsd!)}.</p><p>For every second of video you generated, you will be charged ${$(r.perSecondUsd!)} (audio off).</p><p>Your request will cost ${$(r.perSecondUsd!)} per second.</p></body></html>`;

/** OpenRouter's model list: the pinned models at the rates byway records, per token, and another model. */
function openrouterModels(rows = PRICES.filter((r) => r.provider === 'openrouter')): OpenRouterModels {
  const perToken = (n: number) => (n / 1_000_000).toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
  return { data: [...rows.map((r) => ({ id: r.model, pricing: { prompt: perToken(r.inputPerMTok), completion: perToken(r.outputPerMTok) } })), { id: 'other/model', pricing: { prompt: '0.000001', completion: '0.000002' } }] };
}

type Fetch = NonNullable<PriceReportOptions['fetch']>;
/** The pages as above, with any of them replaced or failing; and the requests made, with their headers. */
function web(over: Record<string, string | number | Error> = {}) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const pages: Record<string, string> = {
    [OPENROUTER_MODELS]: JSON.stringify(openrouterModels()),
    'https://platform.claude.com/docs/en/about-claude/pricing.md': anthropicPage(),
    'https://developers.openai.com/api/docs/pricing': openaiPage(),
    'https://developers.openai.com/_astro/pricing.Ab1.js?dpl=x': openaiScript(),
    'https://ai.google.dev/gemini-api/docs/pricing?hl=en': googlePage(),
    ...Object.fromEntries(PRICES.filter((r) => r.provider === 'fal').map((r) => [`https://fal.ai/models/${r.model}`, falPage(r)])),
  };
  const fetch: Fetch = async (url, init) => {
    asked.push({ url, headers: init.headers });
    const given = url in over ? over[url] : pages[url];
    if (given instanceof Error) throw given;
    if (typeof given === 'number') return { ok: false, status: given, text: async () => '' };
    if (given === undefined) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, text: async () => given };
  };
  return { fetch, asked };
}

async function run(fetch: Fetch, now = CHECKED) {
  const lines: string[] = [];
  const summary = path.join(mkdtempSync(path.join(tmpdir(), 'byway-prices-')), 'summary.md');
  writeFileSync(summary, '');
  const before = process.exitCode;
  await expect(report({ fetch, now: () => now, print: (l) => lines.push(l), summary })).resolves.toBeUndefined();
  expect(process.exitCode).toBe(before);
  return { lines, warnings: lines.filter((l) => l.startsWith('::warning')), summary: readFileSync(summary, 'utf8') };
}

/** What follows a flag: every page read again, as the owner's option of 2026-10-22 18:54 says (PRICES-6). */
const NEXT = 'The agent running the next session (any model with web access, or a person) reads every page again and updates prices.ts, as AGENTS.md says; until then estimates and recorded costs use the table as it is.';

describe("the weekly run's price report (PRICE-CADENCE)", () => {
  it('checks every row a provider charges for: OpenRouter in its model list, every other row on its own page', () => {
    // On the day of the last full re-read every row is in force or still to come.
    const onPages = pricePages(CHECKED).flatMap((p) => p.rows);
    const paid = PRICES.filter((r) => r.provider !== 'mock');
    expect([...onPages, ...PRICES.filter((r) => r.provider === 'openrouter')].sort((a, b) => paid.indexOf(a) - paid.indexOf(b))).toEqual(paid);
    for (const page of pricePages(CHECKED)) for (const r of page.rows) if (r.provider === 'anthropic') expect(page.names?.[r.model], r.model).toBeDefined();
    expect(OPENROUTER_MODELS).toBe('https://openrouter.ai/api/v1/models');
  });

  it('checks the rows in force on the day of the run and the rows still to come, not a row a later one has replaced (PRICES-4)', async () => {
    const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing?hl=en';
    const intro = row('google', 'gemini-3.8-flash');
    const later = row('google', 'gemini-3.8-flash', '2027-01-01');
    const googleRows = (now: Date) => pricePages(now).find((p) => p.label === 'Google')!.rows;
    expect(googleRows(day('2026-12-31'))).toEqual(expect.arrayContaining([intro, later]));
    expect(googleRows(day('2027-01-01'))).toContain(later);
    expect(googleRows(day('2027-01-01'))).not.toContain(intro);
    // Google's page once the introductory price is over, giving only the price from 2027-01-01.
    const after = googlePage(PRICES.filter((r) => r.provider === 'google' && r !== intro));
    const googleLines = async (now: Date) => (await run(web({ [GOOGLE]: after }).fetch, now)).lines.filter((l) => l.startsWith('Google'));
    expect(await googleLines(day('2027-01-05'))).toEqual([`Google: every figure byway records was found on ${GOOGLE}.`]);
    // Before then the introductory row is in force, so a page without its figures is flagged.
    expect(await googleLines(CHECKED)).toEqual([`Google gemini-3.8-flash: not found after its name on the page: input $${intro.inputPerMTok}, output $${intro.outputPerMTok}, cache read $${intro.cacheReadPerMTok}.`]);
  });

  it('finds every figure on pages shaped as the providers write them, and flags nothing', async () => {
    const { fetch, asked } = web();
    const out = await run(fetch);
    expect(out.lines).toEqual([
      `byway's price table was last read in full on ${PRICES_CHECKED}, 0 days ago.`,
      'OpenRouter: the prompt and completion prices of anthropic/claude-fable-5.1, anthropic/claude-opus-5.5, anthropic/claude-sonnet-5.5 match its model list exactly.',
      'Anthropic: every figure byway records was found on https://platform.claude.com/docs/en/about-claude/pricing.md.',
      'OpenAI: every figure byway records was found on https://developers.openai.com/api/docs/pricing.',
      'Google: every figure byway records was found on https://ai.google.dev/gemini-api/docs/pricing?hl=en.',
      ...PRICES.filter((r) => r.provider === 'fal').map((r) => `fal (${r.model}): every figure byway records was found on https://fal.ai/models/${r.model}.`),
    ]);
    expect(out.warnings).toEqual([]);
    expect(out.summary).toBe(`### Prices\n\n${out.lines.join('\n\n')}\n`);
    // The pages in English, each read once, with no key; the script of another site is not fetched.
    for (const a of asked) expect(a.headers, a.url).toEqual({ 'accept-language': 'en-US,en;q=0.9' });
    expect(asked.map((a) => a.url).filter((u) => u.includes('elsewhere'))).toEqual([]);
    expect(new Set(asked.map((a) => a.url)).size).toBe(asked.length);
  });

  it("flags a figure a page no longer shows after the model's name, naming the row and the figure, with one warning", async () => {
    const pro = row('google', 'gemini-3.1-pro-preview');
    const changed = googlePage().replace(`${$(pro.longContext!.inputPerMTok)}, prompts &gt; 200k tokens`, '$5.00, prompts &gt; 200k tokens');
    const out = await run(web({ 'https://ai.google.dev/gemini-api/docs/pricing?hl=en': changed }).fetch);
    const flagged = `Google gemini-3.1-pro-preview: not found after its name on the page: long-context input $${pro.longContext!.inputPerMTok}.`;
    expect(out.lines).toContain(flagged);
    expect(out.lines.filter((l) => !l.startsWith('::warning')).at(-1)).toBe(NEXT);
    expect(out.warnings).toEqual([`::warning title=Prices::${flagged} ${NEXT}`]);
    // The dated row of a model is checked too.
    const flash2027 = row('google', 'gemini-3.8-flash', '2027-01-01');
    const noLater = googlePage().replace(`${$(flash2027.outputPerMTok)} starting 2027-01-01.`, '$9.99 starting 2027-01-01.');
    expect((await run(web({ 'https://ai.google.dev/gemini-api/docs/pricing?hl=en': noLater }).fetch)).lines).toContain(`Google gemini-3.8-flash (the row from 2027-01-01): not found after its name on the page: output $${flash2027.outputPerMTok}.`);
  });

  it("reads a model's name as a whole name, and its figures only up to the next model it prices", async () => {
    // Without Claude Opus 5's own row, its figures are not read from Claude Opus 5.5's (whose name starts with it).
    const withoutOpus5 = anthropicPage(PRICES.filter((r) => r.provider === 'anthropic' && r.model !== 'claude-opus-5'));
    const opus5 = row('anthropic', 'claude-opus-5');
    expect((await run(web({ 'https://platform.claude.com/docs/en/about-claude/pricing.md': withoutOpus5 }).fetch)).lines).toContain(
      `Anthropic claude-opus-5: not found after its name on the page: input $${opus5.inputPerMTok}, output $${opus5.outputPerMTok}, cache read $${opus5.cacheReadPerMTok}, cache write $${opus5.cacheWritePerMTok}.`,
    );
    // A Markdown row is read to its end: a figure on the next line is not its own.
    const astra = row('openai', 'gpt-6-astra');
    const split = anthropicPage().replace(/(\| Claude Fable 5\.1 \| \$10\.00 \/ MTok)/, '$1 |\n| ');
    expect((await run(web({ 'https://platform.claude.com/docs/en/about-claude/pricing.md': split }).fetch)).lines.some((l) => l.startsWith('Anthropic claude-fable-5-1: not found'))).toBe(true);
    // In HTML, a model's stretch ends where the next model the page prices begins: gpt-6.1-sol's output, $10, does not
    // stand in for gpt-6-astra's input once that has changed.
    const sol = row('openai', 'gpt-6.1-sol');
    expect(sol.outputPerMTok).toBe(astra.inputPerMTok);
    const newAstraInput = openaiPage().replace(`<td>gpt-6-astra</td><td>${$(astra.inputPerMTok)}</td>`, '<td>gpt-6-astra</td><td>$11.00</td>');
    expect((await run(web({ 'https://developers.openai.com/api/docs/pricing': newAstraInput }).fetch)).lines).toContain(`OpenAI gpt-6-astra: not found after its name on the page: input $${astra.inputPerMTok}.`);
  });

  it("reads OpenAI's long-context rates from the page's own scripts, and flags them when they differ or cannot be read", async () => {
    expect(pageScripts(openaiPage(), 'https://developers.openai.com/api/docs/pricing')).toEqual(['https://developers.openai.com/_astro/pricing.Ab1.js?dpl=x']);
    const sol = row('openai', 'gpt-6.1-sol');
    const changed = openaiScript().replace(`"gpt-6.1-sol":{input:${sol.longContext!.inputPerMTok}`, '"gpt-6.1-sol":{input:4.5');
    const flagged = `OpenAI gpt-6.1-sol: the page's scripts do not give its long-context rates as byway records them (input $${sol.longContext!.inputPerMTok}, output $${sol.longContext!.outputPerMTok}).`;
    expect((await run(web({ 'https://developers.openai.com/_astro/pricing.Ab1.js?dpl=x': changed }).fetch)).lines).toEqual(expect.arrayContaining([flagged, NEXT]));
    // A script that cannot be read leaves the rates unread, which is said, for every tiered row.
    const unread = (await run(web({ 'https://developers.openai.com/_astro/pricing.Ab1.js?dpl=x': 503 }).fetch)).lines.filter((l) => !l.startsWith('::warning') && l.includes("the page's scripts do not give"));
    expect(unread.map((l) => l.split(':')[0])).toEqual(['OpenAI gpt-6.2-astra', 'OpenAI gpt-6.2-sol', 'OpenAI gpt-6-astra', 'OpenAI gpt-6.1-sol', 'OpenAI gpt-6-luna']);
  });

  it("reads OpenAI's Standard prices only: a model whose every price doubles or halves, in every table and every map, is flagged (PRICES-1)", async () => {
    for (const r of PRICES.filter((p) => p.provider === 'openai')) {
      for (const k of [2, 0.5]) {
        const pages = { 'https://developers.openai.com/api/docs/pricing': openaiPage(undefined, { [r.model]: k }), 'https://developers.openai.com/_astro/pricing.Ab1.js?dpl=x': openaiScript(undefined, { [r.model]: k }) };
        const lines = (await run(web(pages).fetch)).lines.filter((l) => l.startsWith(`OpenAI ${r.model}:`));
        const shown = [['input', r.inputPerMTok], ['output', r.outputPerMTok], ['cache read', r.cacheReadPerMTok], ['cache write', r.cacheWritePerMTok]].filter(([, n]) => n !== undefined);
        const expected = [`OpenAI ${r.model}: not found after its name on the page: ${shown.map(([what, n]) => `${what} $${n}`).join(', ')}.`];
        if (r.longContext) expected.push(`OpenAI ${r.model}: the page's scripts do not give its long-context rates as byway records them (input $${r.longContext.inputPerMTok}, output $${r.longContext.outputPerMTok}).`);
        expect(lines, `${r.model} x${k}`).toEqual(expected);
      }
    }
    // A model's stretch also ends where the page names it again, as when it ends one table and starts the next: here
    // every table holds gpt-6-astra alone, so its Standard row runs straight into its Batch row.
    const astra = row('openai', 'gpt-6-astra');
    const alone = (await run(web({ 'https://developers.openai.com/api/docs/pricing': openaiPage([astra], { [astra.model]: 2 }) }).fetch)).lines;
    expect(alone).toContain(`OpenAI gpt-6-astra: not found after its name on the page: input $${astra.inputPerMTok}, output $${astra.outputPerMTok}, cache read $${astra.cacheReadPerMTok}, cache write $${astra.cacheWritePerMTok}.`);
  });

  it("checks Kling 2.5's price for its first 5 seconds, on which its rate per second rests, as 5 times that rate (PRICES-2)", async () => {
    const kling = row('fal', 'fal-ai/kling-video/v2.5-turbo/pro/image-to-video');
    const url = `https://fal.ai/models/${kling.model}`;
    const base = `For 5s video your request will cost ${$(times(kling.perSecondUsd!, 5))}`;
    expect(falPage(kling)).toContain('For 5s video your request will cost $0.35.');
    // The base alone changes, the rate per second after it stays; a figure that only starts with byway's is another.
    for (const other of ['$0.50', '$0.355']) {
      const lines = (await run(web({ [url]: falPage(kling).replace(base, `For 5s video your request will cost ${other}`) }).fetch)).lines.filter((l) => l.startsWith(`fal (${kling.model})`));
      expect(lines, other).toEqual([`fal (${kling.model}): not found after "For 5s video your request will cost": 5 seconds at the $${kling.perSecondUsd} per second byway records, $${times(kling.perSecondUsd!, 5)}.`]);
    }
  });

  it("flags a sentence the table's reading of a page rests on that the page no longer carries, read whole (PRICES-3)", async () => {
    const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
    const said = 'Anthropic: the page no longer says "Claude 4.6 and later models (except Claude Haiku 5.5) and Claude Mythos Preview include the full 1M token context window at standard pricing".';
    expect((await run(web({ [ANTHROPIC]: anthropicPage().replace('at standard pricing', 'at long-context pricing') }).fetch)).lines).toContain(said);
    // A model added to the exceptions is no longer priced the same at every length, though the rest still reads so.
    const excepted = anthropicPage().replace('(except Claude Haiku 5.5)', '(except Claude Haiku 5.5 and Claude Opus 5.5)');
    expect((await run(web({ [ANTHROPIC]: excepted }).fetch)).lines.filter((l) => l.startsWith('Anthropic'))).toEqual([said]);
  });

  it("flags a long-context threshold that changed, read beside the row's figures or above its table, and a new tier on a row without one (PRICES-3)", async () => {
    // Google: Gemini 3.1 Pro's threshold lowered to 128k, while a model byway does not price still says 200k.
    const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing?hl=en';
    const pro = row('google', 'gemini-3.1-pro-preview');
    const lowered = PRICES.filter((r) => r.provider === 'google').map((r) => (r === pro ? { ...pro, longContext: { ...pro.longContext!, aboveInputTokens: 128_000 } } : r));
    const older = '<h3>gemini-2.5-pro</h3><table><tr><td>Input price</td><td>Not available</td><td>$1.25, prompts &lt;= 200k tokens<br>$2.50, prompts &gt; 200k tokens</td></tr></table>';
    expect(googlePage(lowered, older)).toContain('$4.00, prompts &gt; 128k tokens');
    expect((await run(web({ [GOOGLE]: googlePage(lowered, older) }).fetch)).lines.filter((l) => l.startsWith('Google'))).toEqual(['Google gemini-3.1-pro-preview: the page no longer gives its long-context tier as "prompts > 200k tokens" after its name.']);
    // OpenAI: the Flagship models' switch changed, while the Cyber models' switch below still says 272K.
    const flagship = openaiPage().replace('Long: &gt;272K input tokens', 'Long: &gt;128K input tokens');
    expect(flagship).toContain('Long: &gt;272K input tokens');
    expect((await run(web({ 'https://developers.openai.com/api/docs/pricing': flagship }).fetch)).lines.filter((l) => l.startsWith('OpenAI'))).toEqual(
      PRICES.filter((r) => r.provider === 'openai' && r.longContext).map((r) => `OpenAI ${r.model}: the page no longer gives its long-context tier as "Long: >272K input tokens" between "Flagship models" and its name.`),
    );
    // Anthropic: Claude Opus 5.5 split into two rows by prompt length, the first at byway's figures.
    const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
    const opus = anthropicPage().split('\n').find((l) => l.startsWith('| Claude Opus 5.5 |'))!;
    const split = anthropicPage().replace(opus, `${opus.replace('| Claude Opus 5.5 |', '| Claude Opus 5.5 (for prompts up to 200,000 tokens) |')}\n| Claude Opus 5.5 (for prompts over 200,000 tokens) | $8.00 / MTok | $10.00 / MTok | $16 / MTok | $0.40 / MTok | $40.00 / MTok |`);
    expect((await run(web({ [ANTHROPIC]: split }).fetch)).lines.filter((l) => l.startsWith('Anthropic'))).toEqual(["Anthropic claude-opus-5-5: the page prices it by prompt length after its name (\"(for prompts\"), and byway's row has no long-context tier."]);
    // Google: a tier on Gemini 3.8 Flash, whose rows have none.
    const flash = row('google', 'gemini-3.8-flash');
    const tiered = PRICES.filter((r) => r.provider === 'google').map((r) => (r === flash ? { ...flash, longContext: { aboveInputTokens: 200_000, inputPerMTok: 1.5, outputPerMTok: 7.5 } } : r));
    expect((await run(web({ [GOOGLE]: googlePage(tiered) }).fetch)).lines).toContain("Google gemini-3.8-flash: the page prices it by prompt length after its name (\"prompts >\"), and byway's row has no long-context tier.");
  });

  it("ends a row's stretch at the next model id on the page, priced or not, so a model byway does not price is never read as the row's (B-032)", async () => {
    const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing?hl=en';
    // A short section of a model with no row, priced by prompt length, just after the last priced one (a row with no tier).
    const unpriced = '<h3>gemini-9-flash-lite</h3><table><tr><td>Input price</td><td>$0.10, prompts &lt;= 128k tokens<br>$0.20, prompts &gt; 128k tokens</td></tr></table>';
    const page = googlePage().replace('</body>', `${unpriced}</body>`);
    expect(pageText(page, 'html').indexOf('gemini-9-flash-lite') - pageText(page, 'html').lastIndexOf(PRICES.filter((r) => r.provider === 'google').at(-1)!.model)).toBeLessThan(700);
    expect((await run(web({ [GOOGLE]: page }).fetch)).lines.filter((l) => l.startsWith('Google'))).toEqual(['Google: every figure byway records was found on https://ai.google.dev/gemini-api/docs/pricing?hl=en.']);
    // OpenAI's ids end a stretch the same way; a name that only contains an id ("gpt-6-astra-2027") is another model.
    expect(priceStretch('gpt-6-astra $1.00 o-series gpt-9-nano $9.00', 'gpt-6-astra', [], 'html', true)).toBe(' $1.00 o-series ');
    expect(priceStretch('gpt-6-astra $1.00 gpt-6-astra-2027 $9.00', 'gpt-6-astra', [], 'html', true)).toBe(' $1.00 ');
    // An id before the first price is the section's own: Google heads a section with its ids ("… and …-customtools").
    expect(priceStretch('gemini-3.1-pro-preview and gemini-3.1-pro-preview-customtools Input $2.00 gemini-9-pro $9.00', 'gemini-3.1-pro-preview', [], 'html', true)).toBe(' and gemini-3.1-pro-preview-customtools Input $2.00 ');
    // A page that names its models otherwise (fal's sentences) is read as before.
    expect(priceStretch('will cost $1.00 gpt-9-nano $9.00', 'will cost', [], 'html')).toBe(' $1.00 gpt-9-nano $9.00');
  });

  it("compares OpenRouter's prices exactly, as decimals: any spelling of the same number matches, any other number does not", () => {
    expect(decimal('0.000004')).toEqual({ digits: '4', exp: -6 });
    expect(decimal('0.0000125')).toEqual({ digits: '125', exp: -7 });
    expect(decimal('12.50')).toEqual({ digits: '125', exp: -1 });
    for (const [perToken, perMTok] of [['0.000004', 4], ['0.0000040', 4], ['.000004', 4], ['0.00000025', 0.25], ['0.0000125', 12.5], ['0', 0]] as const) expect(samePerToken(perToken, perMTok), `${perToken} ${perMTok}`).toBe(true);
    for (const [perToken, perMTok] of [['0.0000041', 4], ['0.00004', 4], ['4e-6', 4], ['', 4], [4e-6, 4], [null, 4], ['-0.000004', 4]] as const) expect(samePerToken(perToken, perMTok), `${String(perToken)} ${perMTok}`).toBe(false);
    const rows = PRICES.filter((r) => r.provider === 'openrouter');
    const list = openrouterModels();
    list.data![1]!.pricing!.completion = '0.000021';
    list.data = list.data!.filter((m) => m.id !== rows[2]!.model);
    expect(openRouterReport(list, rows)).toEqual({
      flagged: true,
      lines: [`OpenRouter ${rows[1]!.model}: the model list gives completion "0.000021" per token; byway records $${rows[1]!.outputPerMTok} per 1M tokens.`, `OpenRouter ${rows[2]!.model}: the model list no longer has it.`],
    });
  });

  it("reads OpenAI's image models from the data its tables are drawn from, where the Standard table hides them, and never takes their Batch row for Standard (2026-11-16)", () => {
    const page = pricePages(CHECKED).find((p) => p.label === 'OpenAI')!;
    const images = page.rows.filter((r) => r.estimatedOutputTokensPerImage !== undefined);
    expect(images.length).toBeGreaterThan(0);
    // As the page writes it: an Image row (input, output, cached) and a Text row (input, -, cached) per model.
    const entry = (r: PriceRow, k: number) => `{"model":[0,"${r.model}"],"rows":[1,[[1,[[0,"Image"],[0,${8 * k}],[0,${r.outputPerMTok * k}],[0,${2 * k}]]],[1,[[0,"Text"],[0,${r.inputPerMTok * k}],[0,"-"],[0,${1.25 * k}]]]]]}`;
    const body = (standard: number) => {
      const data = `[${images.map((r) => entry(r, standard)).join(',')}],[${images.map((r) => entry(r, standard / 2)).join(',')}]`.replace(/"/g, '&quot;');
      // In the page's text the image models appear only in the Batch table, at half the Standard figures.
      const batch = `<h4>Batch</h4><table>${images.map((r) => `<tr><td>${r.model}</td><td>Image</td><td>${$(4 * standard)}</td><td>${$((r.outputPerMTok * standard) / 2)}</td><td>Text</td><td>${$((r.inputPerMTok * standard) / 2)}</td></tr>`).join('')}</table>`;
      return openaiPage(page.rows.filter((r) => !images.includes(r))).replace('</body>', `<astro-island props="${data}"></astro-island>${batch}</body>`);
    };
    const flagged = (b: string) => pageReport(page, b, [openaiScript()]).lines.filter((l) => images.some((r) => l.includes(` ${r.model}:`)));
    expect(flagged(body(1))).toEqual([]);
    // Every Standard figure doubled: the Batch row now shows the old Standard figures, which the text alone would pass.
    expect(flagged(body(2))).toHaveLength(images.length);
    expect(propsFigures('{"model":[0,"gpt-9"],"rows":[1,[[0,7]]]}', 'gpt-image-2.5-flare')).toBeUndefined();
  });

  it("reads a text model from the data when the Standard table shows only its newest rows, and never takes its Batch row for Standard (2026-11-28)", () => {
    const page = pricePages(CHECKED).find((p) => p.label === 'OpenAI')!;
    const luna = page.rows.find((r) => r.model === 'gpt-6-luna')!;
    const others = page.rows.filter((r) => r !== luna);
    // As the page writes a text table's row: name, input, cached input, cache writes, output; Standard's table first.
    const row = (k: number) => `[1,[[0,"${luna.model}"],[0,${luna.inputPerMTok * k}],[0,${luna.cacheReadPerMTok! * k}],[0,${luna.cacheWritePerMTok! * k}],[0,${luna.outputPerMTok * k}]]]`;
    const body = (standard: number) => {
      const data = `{"rows":[1,[${row(standard)}]]},{"rows":[1,[${row(standard / 2)}]]}`.replace(/"/g, '&quot;');
      const batch = `<h4>Batch</h4><table><tr><td>${luna.model}</td>${[luna.inputPerMTok, luna.outputPerMTok, luna.cacheReadPerMTok!, luna.cacheWritePerMTok!].map((n) => `<td>${$((n * standard) / 2)}</td>`).join('')}</tr></table>`;
      return openaiPage(others).replace('</body>', `<astro-island props="${data}"></astro-island>${batch}</body>`);
    };
    const flagged = (b: string) => pageReport(page, b, [openaiScript()]).lines.filter((l) => l.includes(` ${luna.model}:`));
    expect(flagged(body(1))).toEqual([]);
    expect(flagged(body(2))).toHaveLength(1);
    expect(propsFigures(`[[0,"${luna.model}"],[0,0.1],[0,"-"],[0,0.5]]`, luna.model)).toEqual([0.1, 0.5]);
  });

  it('never fails: a page or list it cannot read is said in one line, and the others are still checked', async () => {
    const out = await run(web({ [OPENROUTER_MODELS]: new Error('getaddrinfo ENOTFOUND openrouter.ai'), 'https://ai.google.dev/gemini-api/docs/pricing?hl=en': 503, 'https://platform.claude.com/docs/en/about-claude/pricing.md': 'not a page' }).fetch);
    expect(out.lines).toContain('OpenRouter: its model list could not be read (getaddrinfo ENOTFOUND openrouter.ai), so this run did not check it.');
    expect(out.lines).toContain('Google: https://ai.google.dev/gemini-api/docs/pricing?hl=en could not be read (it answered 503), so this run did not check it.');
    expect(out.lines).toContain('OpenAI: every figure byway records was found on https://developers.openai.com/api/docs/pricing.');
    // A page that reads but shows none of its figures is flagged, not passed.
    expect(out.lines.filter((l) => l.startsWith('Anthropic claude-'))).toHaveLength(6);
    expect(out.summary).toContain(out.lines[1]!);
    // An answer that is not JSON is unreadable too.
    expect((await run(web({ [OPENROUTER_MODELS]: '<html>' }).fetch)).lines[1]).toMatch(/^OpenRouter: its model list could not be read \(.+\), so this run did not check it\.$/);
  });

  it('warns of a page or list it could not read, which it did not check, as of a flag, and of a report it could not make (PRICES-5)', async () => {
    const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing?hl=en';
    const page = await run(web({ [GOOGLE]: 403 }).fetch);
    const unread = `Google: ${GOOGLE} could not be read (it answered 403), so this run did not check it.`;
    expect(page.lines.filter((l) => !l.startsWith('::warning')).slice(-2)).toEqual([expect.stringMatching(/^fal /), NEXT]);
    expect(page.warnings).toEqual([`::warning title=Prices::${unread} ${NEXT}`]);
    const list = await run(web({ [OPENROUTER_MODELS]: 503 }).fetch);
    expect(list.warnings).toEqual([`::warning title=Prices::OpenRouter: its model list could not be read (it answered 503), so this run did not check it. ${NEXT}`]);
    // The report as a whole, here on a clock it cannot read.
    const whole = await run(web().fetch, new Date(Number.NaN));
    const made = 'The price report could not be made (Invalid time value), so this run checked nothing on prices.';
    expect(whole.lines).toContain(made);
    expect(whole.warnings).toEqual([`::warning title=Prices::${made} ${NEXT}`]);
  });

  it("prints nothing of a provider's answer that GitHub would read as a workflow command, in the log or the summary (SECURITY-2)", async () => {
    const GOOGLE = 'https://ai.google.dev/gemini-api/docs/pricing?hl=en';
    // A model list that is not JSON, whose parser's message quotes it with its newline; a page whose error carries
    // commands; and a price that is one, which its line quotes.
    const prices = openrouterModels();
    prices.data![0]!.pricing!.prompt = '##[error]planted';
    const outs = [
      await run(web({ [OPENROUTER_MODELS]: '\n::error::planted', [GOOGLE]: new Error('socket hang up\r\n::add-mask::x\u2028##[error]legacy\u001b[31m') }).fetch),
      await run(web({ [OPENROUTER_MODELS]: JSON.stringify(prices) }).fetch),
    ];
    for (const out of outs) {
      expect(out.warnings).toHaveLength(1);
      for (const line of [...out.lines, ...out.summary.split('\n\n')]) {
        expect(line, JSON.stringify(line)).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/);
        expect(line.split('\n').filter((l) => l.trim().startsWith('::') && !l.startsWith('::warning title=Prices::')), JSON.stringify(line)).toEqual([]);
        expect(line, JSON.stringify(line)).not.toContain('##[');
      }
      for (const line of out.lines) expect(line, JSON.stringify(line)).not.toContain('\n');
    }
    // What was said is still there to read, on one line.
    expect(outs[0]!.lines).toContain(`Google: ${GOOGLE} could not be read (socket hang up ::add-mask::x ## [error]legacy [31m), so this run did not check it.`);
    expect(outs[0]!.lines).toContain('OpenRouter: its model list could not be read (Unexpected token \':\', " ::error::planted" is not valid JSON), so this run did not check it.');
    expect(outs[1]!.lines).toContain(`OpenRouter ${prices.data![0]!.id}: the model list gives prompt "## [error]planted" per token; byway records $${row('openrouter', prices.data![0]!.id as string).inputPerMTok} per 1M tokens.`);
    // A line that would start with a command, after any spaces, has it broken.
    expect(plain('::error::x')).toBe(': :error::x');
    expect(plain(' \t::notice::x')).toBe('  : :notice::x');
    expect(plain('a::b')).toBe('a::b');
  });

  it(`says when the monthly re-read is due, from ${REREAD_DUE_DAYS} days after the last full read, with a warning`, async () => {
    expect(rereadLine('2026-10-22', day('2026-10-23'))).toEqual({ due: false, line: "byway's price table was last read in full on 2026-10-22, 1 day ago." });
    expect(rereadLine('2026-10-22', day('2026-11-20'))).toEqual({ due: false, line: "byway's price table was last read in full on 2026-10-22, 29 days ago." });
    expect(rereadLine('2026-10-22', day('2026-11-21'))).toEqual({ due: true, line: "byway's price table was last read in full on 2026-10-22, 30 days ago: the monthly re-read the owner chose on 2026-10-21 is due." });
    const due = new Date(CHECKED.getTime() + REREAD_DUE_DAYS * 86_400_000);
    const out = await run(web().fetch, due);
    expect(out.warnings).toEqual([`::warning title=Prices::${rereadLine(PRICES_CHECKED, due).line}`]);
    expect(out.lines).not.toContain(NEXT);
  });
});
