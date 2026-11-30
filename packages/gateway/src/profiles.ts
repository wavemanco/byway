import type { ModelProfile, ModelRef, ProfileStatus, ProviderId } from '@byway/contracts';
import { isConfigured, type Env } from './env.ts';

/** The contract's profile status, re-exported where this package has always exported it. */
export type { ProfileStatus };

const ref = (provider: ProviderId, model: string): ModelRef => ({ provider, model });

/**
 * Model profiles: data, chosen per run (judgment uses the big tier, execution the mid tier: default rule 5).
 * Every model id was checked against its provider's documentation on 2026-10-07, again on 2026-10-18 before the
 * first live run, on 2026-11-16 in the price re-read, on 2026-11-28 in the next, and on 2026-11-29, when the profiles
 * moved to the newer models below at the owner's "All four, now (Recommended)" (backlog row B-192) and every id below was
 * listed:
 * - Anthropic: platform.claude.com/docs/en/about-claude/models/overview (claude-fable-5-2, claude-opus-5-5, claude-sonnet-5-5;
 *   each a current model; on 2026-11-29 the model-deprecations page lists all three as Active, retiring not sooner than
 *   2027-11-09, 2027-09-22 and 2027-09-28). Claude Fable 5.2 takes the Best profile's big tier from Claude Fable 5.1
 *   (Active, not sooner than 2027-09-01), with the same request surface: thinking always on, no sampling parameters.
 * - OpenAI: developers.openai.com/api/docs/models (gpt-6.2-astra, gpt-6.2-sol, gpt-image-2.5-flare,
 *   gpt-image-2.5-sunburst; on 2026-11-29 all four listed, and none on developers.openai.com/api/docs/deprecations except
 *   the 2.5 image models as the replacements of older ones). gpt-6.2-astra and gpt-6.2-sol take the places of
 *   gpt-6-astra and gpt-6.1-sol, which that day's models page no longer lists. The image models stay on GPT Image 2.5:
 *   GPT Image 2.6 has its token rates but, by the calculator in OpenAI's image-generation guide, about 3.3 times its
 *   output tokens at the medium quality byway asks for (the owner's "Keep 2.5 for images (Recommended)", 2026-11-30).
 * - Google: ai.google.dev/gemini-api/docs/models (page dated 2026-10-13) and ai.google.dev/gemini-api/docs/deprecations
 *   (2026-10-12): gemini-3.8-flash and gemini-nano-banana-2.1 are stable; gemini-3.1-pro-preview is still a preview
 *   (listed without a status), and no shutdown date is announced for any of the three. On 2026-11-16 the deprecations
 *   page, moved to aistudio.google.com/docs/deprecations, still says "No shutdown date announced" for each, and on
 *   2026-11-28 and 2026-11-29 too.
 * - OpenRouter: openrouter.ai/api/v1/models (anthropic/claude-opus-5.5, anthropic/claude-sonnet-5.5).
 * - fal.ai: fal.ai/models/fal-ai/kling-video/v2.5-turbo/pro/image-to-video and fal.ai/models/fal-ai/kling-video/v3/pro/image-to-video
 *   (also listed in @fal-ai/client 1.10.1's endpoint types).
 *
 * `otherFamily` (contracts v5, FID-1): the reviewer for critics whose family knob is 'other' (01 CRITIC: a critic of
 * another family than the one that wrote the work, so it does not prefer its own family's writing). The runner uses it
 * when ProfileStatus.otherFamily says its key is present, and otherwise runs the same family in a fresh session and
 * says so. Every non-Anthropic judging call is recorded in the exposure register (exposure.ts, CR12), so the choice
 * matters for the studies: the Claude profiles use GPT-6.2 Astra (the Astra line), not the GPT Sol line or Gemini 3.1 Pro, which Study 1
 * plans as held-out judges (ADR-0036; exposure is counted by model line and role, ADR-0061 D22). The OpenAI and Google
 * profiles use Claude Opus 5.5. The OpenRouter profile has none: it exists for people with only an OpenRouter key, and
 * its pins allow Anthropic upstreams only.
 */
export const PROFILES: readonly ModelProfile[] = [
  {
    id: 'balanced',
    label: 'Balanced: Claude Opus 5.5 judges, Claude Sonnet 5.5 builds',
    tiers: { big: ref('anthropic', 'claude-opus-5-5'), mid: ref('anthropic', 'claude-sonnet-5-5') },
    // The cheapest verified image model ($0.0336 per 1K image); needs a Gemini key.
    image: ref('google', 'gemini-nano-banana-2.1'),
    // C5 relay links: Kling 2.5 Turbo Pro image-to-video at $0.07 per second; needs a fal.ai key.
    video: ref('fal', 'fal-ai/kling-video/v2.5-turbo/pro/image-to-video'),
    // Needs an OpenAI key.
    otherFamily: ref('openai', 'gpt-6.2-astra'),
  },
  {
    id: 'best',
    label: 'Best: Claude Fable 5.2 judges, Claude Opus 5.5 builds',
    tiers: { big: ref('anthropic', 'claude-fable-5-2'), mid: ref('anthropic', 'claude-opus-5-5') },
    // OpenAI's "most capable model for image generation and editing"; needs an OpenAI key.
    image: ref('openai', 'gpt-image-2.5-sunburst'),
    // C5 relay links: Kling 3 Pro image-to-video (3–15 s clips, audio off) at $0.112 per second; needs a fal.ai key.
    video: ref('fal', 'fal-ai/kling-video/v3/pro/image-to-video'),
    // Needs an OpenAI key.
    otherFamily: ref('openai', 'gpt-6.2-astra'),
  },
  {
    id: 'openai',
    label: 'OpenAI: GPT-6.2 Astra judges, GPT-6.2 Sol builds',
    tiers: { big: ref('openai', 'gpt-6.2-astra'), mid: ref('openai', 'gpt-6.2-sol') },
    image: ref('openai', 'gpt-image-2.5-flare'),
    // Needs an Anthropic key.
    otherFamily: ref('anthropic', 'claude-opus-5-5'),
  },
  {
    id: 'google',
    label: 'Google: Gemini 3.1 Pro judges, Gemini 3.8 Flash builds',
    tiers: { big: ref('google', 'gemini-3.1-pro-preview'), mid: ref('google', 'gemini-3.8-flash') },
    image: ref('google', 'gemini-nano-banana-2.1'),
    // Needs an Anthropic key.
    otherFamily: ref('anthropic', 'claude-opus-5-5'),
  },
  {
    id: 'openrouter',
    label: 'Claude through OpenRouter, pinned to Anthropic',
    tiers: { big: ref('openrouter', 'anthropic/claude-opus-5.5'), mid: ref('openrouter', 'anthropic/claude-sonnet-5.5') },
  },
  {
    id: 'demo',
    label: 'Demo: sample outputs, no AI calls',
    tiers: { big: ref('mock', 'mock-big'), mid: ref('mock', 'mock-mid') },
    image: ref('mock', 'mock-image'),
    video: ref('mock', 'mock-video'),
    // Stands in for another family, so a demo run takes the same path a configured one does.
    otherFamily: ref('mock', 'mock-other'),
  },
];

export const DEMO_PROFILE_ID = 'demo';

/**
 * OpenRouter upstream pins: each OpenRouter model is served only by the named provider slug, with fallbacks off, so
 * a run never silently moves to another host. A base slug matches that provider's regions but does not by itself opt
 * into a service-tier endpoint (the page's examples are `openai/fast` and `google-vertex/flex`), per
 * openrouter.ai/docs/guides/routing/provider-selection, read 2026-10-07 and again 2026-10-18.
 */
export const OPENROUTER_PINS: Readonly<Record<string, string>> = {
  'anthropic/claude-fable-5.1': 'anthropic',
  'anthropic/claude-opus-5.5': 'anthropic',
  'anthropic/claude-sonnet-5.5': 'anthropic',
};

/** Providers a profile's text tiers need. */
export function tierProviders(profile: ModelProfile): ProviderId[] {
  return [...new Set([profile.tiers.big.provider, profile.tiers.mid.provider])];
}

/** Whether each profile can run with the keys in the environment. Reports provider names only, never keys. */
export function profileStatus(profiles: readonly ModelProfile[], env: Env): ProfileStatus[] {
  return profiles.map((profile) => {
    const missing = tierProviders(profile).filter((p) => !isConfigured(env, p));
    return {
      profile,
      usable: missing.length === 0,
      missing,
      images: profile.image !== undefined && isConfigured(env, profile.image.provider),
      video: profile.video !== undefined && isConfigured(env, profile.video.provider),
      otherFamily: profile.otherFamily !== undefined && isConfigured(env, profile.otherFamily.provider),
    };
  });
}
