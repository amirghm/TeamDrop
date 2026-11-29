// Drop a link, get a company. One job per link, run on the server while the client shows its progress (polling):
//   1. open the site        (the page itself: text, colors, logo)         site.mjs
//   2. map the site         (Tavily Map: which pages exist)               tavily.mjs
//   3. read the key pages   (Tavily Extract: about, product, pricing…)
//   4. look at the market   (Tavily Search: who else does this)
//   5. design the company   (Gemini: profile, brief, management team with missions)   designer.mjs
//   6. build the office     (the company is founded and its art graded to the brand)
// Tavily is optional only so that a missing key still gives a company from the home page alone; with the key it is the input.
import crypto from 'node:crypto';
import { readSite, siteUrl, fetchImage } from './site.mjs';
import { designCompany } from './designer.mjs';
import { tavilyConfigured, mapSite, readPages, marketOf, pickPages } from './tavily.mjs';

const KEEP_MS = 30 * 60_000;
const jobs = new Map();

const STEPS = [
  ['open', 'Opening the website'],
  ['map', 'Mapping the site'],
  ['read', 'Reading the key pages'],
  ['market', 'Looking at the market'],
  ['design', 'Designing the company and its team'],
  ['build', 'Building the office'],
];

const view = (j) => ({ id: j.id, done: j.done, logo: !!j.logoImage, error: j.error ?? null, steps: j.steps, brand: j.brand ?? null, team: j.team ?? [], company: j.company ?? null });

/** Start a job for `website`. `found(draft)` founds the company from the draft and resolves { id }. Returns the job id at once. */
export function startDrop(website, { found, allowPrivate = false } = {}) {
  const url = siteUrl(website);                                  // a bad address is refused before any job exists
  const now = Date.now();
  for (const [id, j] of jobs) if (now - j.at > KEEP_MS) jobs.delete(id);
  const job = { id: crypto.randomUUID(), at: now, done: false, steps: STEPS.map(([id, label]) => ({ id, label, state: 'wait', detail: '' })) };
  jobs.set(job.id, job);
  void run(job, url, found, allowPrivate);
  return job.id;
}

/** The logo found on the site (its picture), once the first step has it: { mime, bytes } or null. */
export function dropLogo(id) { const l = jobs.get(id)?.logoImage; return l ? { mime: l.mime, bytes: Buffer.from(l.data, 'base64') } : null; }

export function dropState(id) { const j = jobs.get(id); return j ? view(j) : null; }

async function run(job, url, found, allowPrivate) {
  const step = (id) => job.steps.find((s) => s.id === id);
  const go = (id, detail = '') => { const s = step(id); s.state = 'run'; s.detail = detail; };
  const ok = (id, detail = '') => { const s = step(id); s.state = 'done'; s.detail = detail; };
  const skip = (id, detail = '') => { const s = step(id); s.state = 'skip'; s.detail = detail; };
  try {
    go('open', new URL(url).hostname);
    const site = await readSite(url, { allowPrivate });
    ok('open', site.title || site.host);
    job.brand = { host: site.host, title: site.site_name || site.host.replace(/^www\./, '').split('.')[0].replace(/^./, (c) => c.toUpperCase()), colors: (site.colors?.brand ?? []).slice(0, 4).map((c) => c.hex), logo: site.logo };
    job.logoImage = site.logo_image ?? await fetchImage(site.logo, { allowPrivate });          // shown while the rest is built

    if (tavilyConfigured() && !allowPrivate) {
      // a failed Tavily call only costs that step: the company is still built from what the page says
      let pages = [];
      go('map');
      try {
        const urls = await mapSite(site.url);
        pages = pickPages(urls, site.url);
        ok('map', `${urls.length} page${urls.length === 1 ? '' : 's'} found`);
      } catch (e) { skip('map', e.message); }
      go('read');
      try {
        const read = pages.length ? await readPages(pages) : [];
        if (read.length) { site.pages = read; ok('read', read.map((p) => new URL(p.url).pathname.replace(/\/$/, '') || '/').join('  ')); }
        else skip('read', 'only the home page');
      } catch (e) { skip('read', e.message); }
      go('market');
      try {
        const market = await marketOf(site.site_name || site.title || site.host, site.host);
        if (market) { site.market = market; ok('market', `${market.sources.length} sources on who else is out there`); }
        else skip('market', 'nothing found');
      } catch (e) { skip('market', e.message); }
    } else { skip('map', 'no Tavily key'); skip('read', 'only the home page'); skip('market', ''); }

    go('design', 'Gemini is reading it');
    const draft = await designCompany(site, { allowPrivate });
    job.brand = { ...job.brand, title: draft.name, colors: draft.brand.colors, logo: site.logo };
    job.team = draft.team.map((t) => ({ name: t.name, job: t.job }));
    ok('design', `${draft.name}: ${draft.team.length} teammates`);

    go('build', 'the walls go up');
    const { id } = await found(draft);
    ok('build', 'ready');
    job.company = id;
    job.done = true;
  } catch (e) {
    const s = job.steps.find((x) => x.state === 'run');
    if (s) { s.state = 'fail'; s.detail = ''; }
    job.error = e?.message ?? 'something went wrong';
    job.done = true;
  }
}
