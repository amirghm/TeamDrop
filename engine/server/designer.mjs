// Gemini turns what was read from a company's website into a company: its profile (name, what it does, slogan,
// mission, brand voice and colors), a team that fits the business, and one or two starter projects.
// It reads the page text and looks at the site's share image or logo (multimodal), and answers in a fixed JSON schema.
import { fetchImage, saturation } from './site.mjs';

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
    slogan: S('Its slogan or tagline. Use the one on the site if there is one; otherwise write a short one in its voice.'),
    mission: S('Why the company exists, in one sentence.'),
    voice: S('The brand voice in a few words, e.g. "warm, calm and a little playful".'),
    colors: { type: 'ARRAY', items: S('A brand color as #rrggbb.'), description: '2 to 4 brand colors, the main one first.' },
    team: {
      type: 'ARRAY', description: 'The first hires: 3 to 5 teammates whose jobs fit THIS business and what it needs next.',
      items: {
        type: 'OBJECT',
        properties: {
          name: S('A human first name, different for every teammate.'),
          job: S('Job title, at most 4 words.'),
          function: S('What this teammate does for this company, concretely (max 200 characters).'),
          personality: S('A short personality that fits the brand (max 120 characters).'),
        },
        required: ['name', 'job', 'function', 'personality'],
      },
    },
    projects: {
      type: 'ARRAY', description: '1 or 2 starter projects the team can begin today.',
      items: {
        type: 'OBJECT',
        properties: {
          name: S('Short project name.'),
          goal: S('The outcome, concretely, in one sentence.'),
          members: { type: 'ARRAY', items: { type: 'INTEGER' }, description: 'Indexes into team (0-based); the first one leads.' },
        },
        required: ['name', 'goal', 'members'],
      },
    },
  },
  required: ['name', 'about', 'slogan', 'mission', 'voice', 'colors', 'team', 'projects'],
};

const SYSTEM = `You set up companies in TeamDrop, where a company's CEO works with a team of AI agents.
From what was read on the company's website, describe the company truthfully and hire the team it needs first.
Rules: use only what the site supports; never invent customers, numbers or awards. Keep the company's own language
for names and the slogan, and write everything else in English. Team jobs must be specific to this business (a tea shop
gets a customer support lead and a social media marketer, a developer tool gets an engineer and a docs writer), never
generic "Assistant". Pick brand colors from the site's colors and images, not greys.`;

function promptFor(site) {
  const colors = site.colors?.brand?.map((c) => `${c.hex} (used ${c.count}x)`).join(', ') || 'none found';
  return [
    `Website: ${site.url}`,
    site.title && `Title: ${site.title}`,
    site.site_name && `Site name: ${site.site_name}`,
    site.description && `Description: ${site.description}`,
    site.headings?.length && `Headings: ${site.headings.join(' | ')}`,
    site.theme_color && `Theme color: ${site.theme_color}`,
    `Colors in its CSS, most used first: ${colors}`,
    `Page text:\n${site.text || '(no text)'}`,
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

/** Make whatever the model said safe to store: lengths, counts, unique names, valid colors and member indexes. */
export function cleanDesign(out, site) {
  const team = [], names = new Set();
  for (const t of Array.isArray(out?.team) ? out.team : []) {
    const name = clip(t?.name, 40).split(' ')[0];
    if (!name || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    team.push({ name, job: clip(t.job, 40) || 'Generalist', function: clip(t.function, 400), personality: clip(t.personality, 200) });
    if (team.length === 6) break;
  }
  if (!team.length) throw new DesignError('Gemini did not suggest a team');
  const projects = (Array.isArray(out?.projects) ? out.projects : []).slice(0, 2).map((p) => ({
    name: clip(p?.name, 60), goal: clip(p?.goal, 300),
    members: [...new Set((Array.isArray(p?.members) ? p.members : []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < team.length))],
  })).filter((p) => p.name && p.goal && p.members.length);
  let colors = (Array.isArray(out?.colors) ? out.colors : []).map((c) => String(c).trim().toLowerCase()).filter((c) => HEX.test(c));
  if (!colors.length) colors = [site.theme_color, ...(site.colors?.brand ?? []).map((c) => c.hex)].filter((c) => c && saturation(c) > 0.18);
  return {
    website: site.url,
    name: clip(out?.name, 60) || clip(site.site_name, 60) || clip(site.title, 60) || site.host,
    about: clip(out?.about, 400), slogan: clip(out?.slogan, 120), mission: clip(out?.mission, 400),
    brand: { colors: [...new Set(colors)].slice(0, 4), voice: clip(out?.voice, 200), ...(site.logo ? { logo: site.logo } : {}) },
    team, projects,
  };
}

/** What was read from a site → a draft company (see cleanDesign). Needs GEMINI_API_KEY. */
export async function designCompany(site, { allowPrivate = false } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new DesignError('add GEMINI_API_KEY to the .env file to read websites', 503);
  const parts = [{ text: promptFor(site) }];
  const image = await fetchImage(site.image ?? site.logo, { allowPrivate });
  if (image) parts.push({ text: 'The site\'s share image or logo:' }, { inlineData: { mimeType: image.mime, data: image.data } });
  const { model, out } = await generate(key, {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.6 },
  });
  return { ...cleanDesign(out, site), model, looked_at_image: !!image };
}
