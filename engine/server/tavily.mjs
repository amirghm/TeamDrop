// Tavily: the input to everything. Map finds which pages a site has, Extract reads the ones that say what the company is,
// Search looks at who else is in the space. The key stays on the server (TAVILY_API_KEY in .env), never in the browser.
const API = 'https://api.tavily.com';

export const tavilyConfigured = () => !!process.env.TAVILY_API_KEY;

async function post(path, body, timeout = 25_000) {
  const res = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  }).catch((e) => { throw new Error(e.name === 'TimeoutError' ? 'Tavily took too long' : `could not reach Tavily (${e.message})`); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new Error('the Tavily key is not valid');
  if (!res.ok) throw new Error(`Tavily: ${data?.detail?.error ?? data?.error ?? `HTTP ${res.status}`}`);
  return data;
}

/** The pages of a site, as URLs (the home page first). */
export async function mapSite(url) {
  const data = await post('map', { url, max_depth: 2, limit: 40 });
  return [...new Set((data.results ?? []).map((r) => (typeof r === 'string' ? r : r?.url)).filter(Boolean))];
}

// pages that say what a company is, most useful first; and pages that never do
const WANTED = [/about|story|mission|who-we|company|team/i, /product|solution|service|feature|platform|shop|store|menu|collection/i, /pricing|plans/i, /how-it-works|customers|use-case/i, /contact|faq/i];
const SKIPPED = /login|sign-?in|sign-?up|register|cart|checkout|account|privacy|terms|legal|cookie|imprint|impressum|careers|jobs|\.(pdf|png|jpe?g|zip|xml)(\?|$)|(^|\/)(blog|news|press|docs|api|tag|category|wp-json|community|trust|status)(\/|$)/i;

/** Up to `n` pages of the same site worth reading besides the home page, the ones that explain the business first. */
export function pickPages(urls, home, n = 4) {
  let host;
  try { host = new URL(home).hostname.replace(/^www\./, ''); } catch { return []; }
  const same = urls.filter((u) => { try { const p = new URL(u); return p.hostname.replace(/^www\./, '') === host && p.pathname.length > 1 && !SKIPPED.test(p.pathname + p.search); } catch { return false; } });
  const score = (u) => { const i = WANTED.findIndex((re) => re.test(new URL(u).pathname)); return i < 0 ? 99 : i; };
  return [...same].sort((a, b) => score(a) - score(b) || a.length - b.length).filter((u) => score(u) < 99).slice(0, n)
    .concat(same.filter((u) => score(u) === 99).sort((a, b) => a.length - b.length)).slice(0, n);
}

const squash = (s) => String(s ?? '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`>|]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Read pages: [{ url, text }], each cut to a size a model can take. */
export async function readPages(urls) {
  const data = await post('extract', { urls, extract_depth: 'basic', format: 'markdown' }, 40_000);
  return (data.results ?? []).map((r) => ({ url: r.url, text: squash(r.raw_content).slice(0, 3500) })).filter((p) => p.text.length > 80);
}

/** Who else is in this company's space: { summary, sources[] } or null. */
export async function marketOf(name, host) {
  const data = await post('search', { query: `${name} (${host}) competitors and alternatives`, search_depth: 'basic', max_results: 5, include_answer: true }, 30_000);
  const summary = squash(data.answer).slice(0, 700);
  const sources = (data.results ?? []).map((r) => ({ title: squash(r.title).slice(0, 120), url: r.url })).filter((r) => r.title);
  if (!summary && !sources.length) return null;
  return { summary, sources };
}

/** Search the web: { answer, results[{ title, url, content }] }. `advanced` reads deeper per page (slower, costs more). */
export async function searchWeb(query, { max = 6, advanced = true } = {}) {
  const data = await post('search', { query, search_depth: advanced ? 'advanced' : 'basic', max_results: max, include_answer: 'advanced' }, 45_000);
  return { answer: squash(data.answer), results: (data.results ?? []).map((r) => ({ title: squash(r.title).slice(0, 140), url: r.url, content: squash(r.content).slice(0, 700) })) };
}

/** Tavily Research: a cited report on a question. Takes up to about two minutes; polls until it is done. */
export async function researchReport(question, { model = 'mini', maxWaitMs = 150_000 } = {}) {
  const start = await post('research', { input: question, model, stream: false }, 30_000);
  const id = start.request_id;
  if (!id) throw new Error('Tavily did not start the research');
  const t0 = Date.now();
  while (Date.now() - t0 < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${API}/research/${id}`, { headers: { authorization: `Bearer ${process.env.TAVILY_API_KEY}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const g = await res?.json().catch(() => null);
    if (g?.status === 'completed') return { report: String(g.content ?? '').trim(), sources: (g.sources ?? []).map((x) => ({ title: squash(x.title).slice(0, 140), url: x.url })) };
    if (g?.status === 'failed') throw new Error('Tavily research failed');
  }
  throw new Error('the research took too long: ask a narrower question, or use depth "quick"');
}
