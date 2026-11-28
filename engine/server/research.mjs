// The web_research tool every teammate can use for deep research (Tavily). The team's Tavily key stays here on the server:
// a teammate never sees it. Reading the public web needs no sign-off, but every call is written to the company's audit log and
// each teammate has an hourly allowance, so a runaway loop cannot burn the credits.
import fs from 'node:fs';
import path from 'node:path';
import { tavilyConfigured, searchWeb, researchReport, readPages } from './tavily.mjs';

const LIMITS = { quick: 30, deep: 6 };                         // calls per teammate per hour
const calls = new Map();                                       // company/role/depth -> timestamps
const MAX_CHARS = 14000;

function allowance(ctx, role, depth) {
  const key = `${ctx.id}/${role}/${depth}`, now = Date.now();
  const recent = (calls.get(key) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= LIMITS[depth]) throw new Error(`you used your ${LIMITS[depth]} ${depth} research calls for this hour: work with what you have, or ask the CEO`);
  recent.push(now); calls.set(key, recent);
}

const sources = (list) => list.length ? `\n\nSources:\n${list.map((s, i) => `[${i + 1}] ${s.title || s.url} - ${s.url}`).join('\n')}` : '';

/** Run one research call for a teammate: { query, depth: 'quick' | 'deep', urls? }. Resolves the text the teammate reads. */
export async function webResearch(ctx, role, args = {}) {
  if (!tavilyConfigured()) throw new Error('web research is not set up: the CEO has to add a TAVILY_API_KEY');
  const query = String(args.query ?? '').trim().slice(0, 500);
  const urls = (Array.isArray(args.urls) ? args.urls : []).map(String).filter((u) => /^https?:\/\//i.test(u)).slice(0, 5);
  if (!query && !urls.length) throw new Error('give a query (a question to research) or urls to read');
  const depth = args.depth === 'deep' ? 'deep' : 'quick';
  allowance(ctx, role, urls.length && !query ? 'quick' : depth);
  try { fs.appendFileSync(path.join(ctx.dir, 'audit.log'), JSON.stringify({ at: new Date().toISOString(), role, tool: 'web_research', depth, target: (query || urls.join(' ')).slice(0, 160), ok: true }) + '\n', { mode: 0o600 }); } catch { /* company gone */ }
  let out;
  if (!query) {
    const pages = await readPages(urls);
    out = pages.length ? pages.map((p) => `# ${p.url}\n${p.text}`).join('\n\n') : 'None of those pages could be read.';
  } else if (depth === 'deep') {
    const r = await researchReport(query);
    out = `${r.report}${sources(r.sources)}`;
  } else {
    const r = await searchWeb(query);
    out = `${r.answer ? `Answer: ${r.answer}\n\n` : ''}${r.results.map((x, i) => `[${i + 1}] ${x.title}\n${x.url}\n${x.content}`).join('\n\n')}`;
    if (!out.trim()) out = 'Nothing found. Try other words.';
  }
  return out.length > MAX_CHARS ? `${out.slice(0, MAX_CHARS)}\n…(cut: ask a narrower question for the rest)` : out;
}
