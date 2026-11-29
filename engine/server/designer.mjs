// Gemini turns what was read from a company's website into a company: its profile (name, what it does, slogan,
// mission, brand voice and colors), and a management team that fits the business. No starter projects: the meetings stay empty until the CEO starts one.
// It reads the page text and looks at the site's share image or logo (multimodal), and answers in a fixed JSON schema.
import { fetchImage, saturation, logoPalette } from './site.mjs';
import { cleanGender, cleanLanguage } from './voices.mjs';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-flash-latest';
let resolvedModel = null;   // the model that worked, once a fallback had to be found

export class DesignError extends Error { constructor(msg, status = 502) { super(msg); this.status = status; } }

const S = (description) => ({ type: 'STRING', description });
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: S('The company name as the company writes it.'),
    about: S('What the company does and for whom, in one or two plain sentences (max 300 characters).'),
    slogan: S('Its slogan or tagline, at most 60 characters so it fits on two lines of the sign in the lobby. Use the one on the site if there is one (shortened to fit, keeping its meaning and language); otherwise write a short one in its voice.'),
    mission: S('Why the company exists, in one sentence.'),
    language: { type: 'STRING', enum: ['en', 'fr', 'de', 'es', 'pt'], description: 'The language of the company\'s own customers and website: en, fr, de, es or pt (the languages the team can speak aloud); en when it is another one.' },
    voice: S('The brand voice in a few words, e.g. "warm, calm and a little playful".'),
    brief: S('The business brief every teammate will read before every task: plain markdown, 1500 to 4000 characters, with these sections in order: "## What we offer" (each product or service, concretely, with prices or plans when the pages state them), "## Who it is for" (customers and their problems), "## What makes us different", "## Market and competitors" (who else is out there and how this company differs, from the market search), "## Key facts" (bullets: numbers, places, integrations, certifications, anything the pages state), "## Priorities now" (3 things a new team should push first, inferred from the site), "## How we talk" (voice, words to use and to avoid). Only what the pages and the search support: write "not stated on the site" instead of guessing.'),
    colors: { type: 'ARRAY', items: S('A brand color as #rrggbb.'), description: '2 to 4 brand colors, the main one first.' },
    team: {
      type: 'ARRAY', description: 'The management team the CEO starts with: 4 to 6 teammates, each holding a REAL management position this business needs (see the rules). The CEO is the person reading this, so never include a CEO.',
      items: {
        type: 'OBJECT',
        properties: {
          name: S('A human first name that clearly belongs to a man or a woman (and to the company\'s language), different for every teammate.'),
          gender: { type: 'STRING', enum: ['male', 'female'], description: 'The gender of the person that first name belongs to. Mix men and women across the team: no more than 5 men and no more than 5 women.' },
          intro: S('What this teammate says out loud to the CEO on the first day, in first person, in the company language: their name, position and what they will own, warm and in their personality (max 220 characters, two short sentences).'),
          job: S('The position, using the standard abbreviation when there is one: CTO, CMO, COO, CFO, CPO, CCO, CRO, CDO, CISO, or a "Head of …" title when no C-title fits. At most 4 words, never "Assistant" or "Specialist".'),
          function: S('What this executive owns in THIS company, concretely (max 200 characters).'),
          personality: S('A short personality that fits the brand (max 120 characters).'),
          objectives: { type: 'ARRAY', items: S('One objective, max 160 characters.'), description: '2 to 4 concrete objectives for this teammate in THIS company: what they must achieve, and how a good result is measured.' },
        },
        required: ['name', 'gender', 'intro', 'job', 'function', 'personality', 'objectives'],
      },
    },
  },
  required: ['name', 'about', 'slogan', 'mission', 'language', 'voice', 'brief', 'colors', 'team'],
};

const SYSTEM = `You set up companies in TeamDrop, where a company's CEO works with a team of AI agents.
From what was read on the company's website, describe the company truthfully and hire the team it needs first.
Rules: use only what the site supports; never invent customers, numbers or awards. Keep the company's own language
for names and the slogan, and write everything else in English. The team is the company's MANAGEMENT TEAM, real positions with real titles: always a CTO and a CMO, plus 2 to 4 others this
business needs most, chosen from COO (operations, fulfilment, delivery), CFO (money, pricing, funding), CPO (product),
CCO (customers, support, success), CRO (sales, revenue, partnerships), CDO (design, brand), CISO (security), or a
"Head of …" title when no C-title fits. Pick by what THIS business does (a tea shop needs a COO for fulfilment and a CCO
for customers, a developer tool needs a CTO, a CPO and a Head of Developer Relations). Each owns one area; no overlaps. Brand colors: look at the logo and the share image and name the colors you really see there (the main brand color first). The measured logo colors and the brand-named CSS variables are strong evidence; the list of most-used CSS colors is noisy (it includes status colors such as success greens and error reds, charts and third-party widgets), so use it only when the logo gives nothing, and never pick a color just because it is frequent. No greys, no white, no black.
Every teammate must know the company exactly: write the "brief" as a complete, factual briefing that someone joining tomorrow could
act on (its products and plans, customers, differentiators, rivals, facts and numbers from the pages). Write each teammate's
"function" as their concrete mission for THIS company (what they own) and their "objectives" as measurable goals that follow from the
brief (its products, customers, rivals and priorities), never a generic job description.`;

function promptFor(site, logoColors = [], shareColors = []) {
  const colors = site.colors?.brand?.map((c) => `${c.hex} (used ${c.count}x)`).join(', ') || 'none found';
  return [
    `Website: ${site.url}`,
    site.title && `Title: ${site.title}`,
    site.site_name && `Site name: ${site.site_name}`,
    site.description && `Description: ${site.description}`,
    site.headings?.length && `Headings: ${site.headings.join(' | ')}`,
    site.theme_color && `Theme color: ${site.theme_color}`,
    logoColors.length && `Dominant colors measured from the logo's pixels: ${logoColors.map((c) => `${c.hex} (${Math.round(c.share * 100)}% of the logo)`).join(', ')}`,
    shareColors.length && `Dominant colors measured from the share image's pixels (it may be a photo or artwork, so weigh them against the logo): ${shareColors.map((c) => `${c.hex} (${Math.round(c.share * 100)}%)`).join(', ')}`,
    site.brand_vars?.length && `Brand-named CSS variables: ${site.brand_vars.map((v) => `--${v.name}: ${v.hex}`).join(', ')}`,
    `Colors in its CSS, most used first (noisy, includes UI and status colors): ${colors}`,
    `Page text:\n${site.text || '(no text)'}`,
    ...(site.pages ?? []).map((pg) => `Another page of the site (${pg.url}):\n${pg.text}`),
    site.market && `The market around it (a web search, may be imperfect):\n${site.market.summary}${site.market.sources.length ? '\nSources: ' + site.market.sources.map((x) => x.title).join(' | ') : ''}`,
  ].filter(Boolean).join('\n');
}

async function call(path, key, body) {
  const res = await fetch(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  }).catch((e) => { throw new DesignError(e.name === 'TimeoutError' ? 'Gemini took too long to answer' : `could not reach Gemini (${e.message})`); });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** A Flash model this key can use, when the default name is not available. */
async function findModel(key) {
  const { status, data } = await call('models?pageSize=200', key);
  if (status !== 200) return null;
  const names = (data.models ?? []).filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  const flash = names.filter((n) => /flash/.test(n) && !/lite|image|tts|live|audio|thinking|exp/.test(n)).sort().reverse();
  return flash[0] ?? names[0] ?? null;
}

async function generate(key, body) {
  let model = process.env.GEMINI_MODEL || resolvedModel || DEFAULT_MODEL;
  let r = await call(`models/${model}:generateContent`, key, body);
  if (r.status === 404 && !process.env.GEMINI_MODEL) {
    const found = await findModel(key);
    if (found && found !== model) { model = found; r = await call(`models/${model}:generateContent`, key, body); }
  }
  if (r.status === 400 && /api key/i.test(r.data?.error?.message ?? '')) throw new DesignError('the Gemini API key is not valid (check GEMINI_API_KEY in .env)', 401);
  if (r.status !== 200) throw new DesignError(`Gemini: ${r.data?.error?.message ?? `HTTP ${r.status}`}`);
  resolvedModel = model;
  const text = (r.data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text) throw new DesignError(`Gemini gave no answer (${r.data.candidates?.[0]?.finishReason ?? r.data.promptFeedback?.blockReason ?? 'empty'})`);
  try { return { model, out: JSON.parse(text) }; } catch { throw new DesignError('Gemini answered something that is not JSON'); }
}

const clip = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const HEX = /^#[0-9a-f]{6}$/;
/** Like clip, but keeps the line breaks (the brief is markdown). */
const clipText = (v, n) => (typeof v === 'string' ? v.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n) : '');

/** Make whatever the model said safe to store: lengths, counts, unique names, valid colors and member indexes. */
export function cleanDesign(out, site) {
  const team = [], names = new Set();
  for (const t of Array.isArray(out?.team) ? out.team : []) {
    const name = clip(t?.name, 40).split(' ')[0];
    if (!name || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    team.push({ name, gender: cleanGender(t.gender), intro: clip(t.intro, 300), job: clip(t.job, 40) || 'Generalist', function: clip(t.function, 400), personality: clip(t.personality, 200), objectives: (Array.isArray(t.objectives) ? t.objectives : []).map((o) => clip(o, 200)).filter(Boolean).slice(0, 5) });
    if (team.length === 6) break;
  }
  if (!team.length) throw new DesignError('Gemini did not suggest a team');
  let colors = (Array.isArray(out?.colors) ? out.colors : []).map((c) => String(c).trim().toLowerCase()).filter((c) => HEX.test(c));
  if (!colors.length) colors = [...(site.logo_colors ?? []).map((c) => c.hex), site.theme_color, ...(site.share_colors ?? []).slice(0, 2).map((c) => c.hex), ...(site.brand_vars ?? []).map((v) => v.hex), ...(site.colors?.brand ?? []).map((c) => c.hex)].filter((c) => c && saturation(c) > 0.18);
  // the main color has to be one the logo really has: when the model's first pick is far from every measured logo color, the logo's own leads
  const near = (a, b) => [1, 3, 5].reduce((sum, k) => sum + Math.abs(parseInt(a.slice(k, k + 2), 16) - parseInt(b.slice(k, k + 2), 16)), 0) < 120;
  const measured = (site.logo_colors ?? []).filter((m) => m.share >= 0.08);       // a few stray pixels of a favicon do not decide the brand
  if (colors.length && measured.length && !measured.some((m) => near(m.hex, colors[0]))) colors = [measured[0].hex, ...colors];
  return {
    website: site.url,
    name: clip(out?.name, 60) || clip(site.site_name, 60) || clip(site.title, 60) || site.host,
    about: clip(out?.about, 400), slogan: clip(out?.slogan, 120), mission: clip(out?.mission, 400), brief: clipText(out?.brief, 6000),
    brand: { colors: [...new Set(colors)].slice(0, 4), voice: clip(out?.voice, 200), ...(site.logo ? { logo: site.logo } : {}) },
    team, language: cleanLanguage(out?.language),
  };
}

/** What was read from a site → a draft company (see cleanDesign). Needs GEMINI_API_KEY. */
export async function designCompany(site, { allowPrivate = false } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new DesignError('add GEMINI_API_KEY to the .env file to read websites', 503);
  // the model looks at the logo (its colors are the brand's) and at the share image (the feel of the site)
  const [logo, share] = await Promise.all([site.logo_image ?? fetchImage(site.logo, { allowPrivate }), site.image && site.image !== site.logo ? fetchImage(site.image, { allowPrivate }) : null]);
  const logoColors = logo ? logoPalette(logo.data) : [], shareColors = share ? logoPalette(share.data) : [];
  const parts = [{ text: promptFor(site, logoColors, shareColors) }];
  if (logo) parts.push({ text: 'The site\'s logo or icon:' }, { inlineData: { mimeType: logo.mime, data: logo.data } });
  if (share) parts.push({ text: 'The site\'s share image:' }, { inlineData: { mimeType: share.mime, data: share.data } });
  const image = logo ?? share;
  // a model now and then answers with no usable team (or half a JSON): one more try before giving up
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { model, out } = await generate(key, {
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.6 },
      });
      return { ...cleanDesign(out, { ...site, logo_colors: logoColors, share_colors: shareColors }), model, looked_at_image: !!image };
    } catch (e) { last = e; if (e?.status === 401 || e?.status === 503) throw e; }
  }
  throw last;
}

/** A small structured question to Gemini (used where speed matters: the router): resolves the parsed JSON answer. */
export async function askJson({ system, prompt, schema, temperature = 0.1, model = null, timeoutMs = 90_000 }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new DesignError('add GEMINI_API_KEY to the .env file', 503);
  if (model) {
    // a named model (the mediator's small fast one): no fallback search, a short timeout
    const r = await fetch(`${API}/models/${model}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature } }) }).catch((e) => { throw new DesignError(`could not reach Gemini (${e.message})`); });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new DesignError(`Gemini: ${data?.error?.message ?? `HTTP ${r.status}`}`);
    try { return JSON.parse((data.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? '').join('')); } catch { throw new DesignError('Gemini answered something that is not JSON'); }
  }
  const { out } = await generate(key, {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature, thinkingConfig: { thinkingBudget: 0 } },
  });
  return out;
}
