// Tavily as the team's research tool, and the business brief every teammate carries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { webResearch } = await import('../engine/server/research.mjs');
const { companyContext } = await import('../engine/server/agents/runner.mjs');
const { cleanDesign } = await import('../engine/server/designer.mjs');
const { cleanMember, cleanProfile } = await import('../engine/server/company.mjs');
const { BRIDGE_TOOLS } = await import('../engine/server/browser-tools.mjs');
const { kindOf } = await import('../engine/server/agents/steps.mjs');

const ctxIn = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-research-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return { id: 'c-' + path.basename(dir), dir }; };
const withKey = (t, key) => { const old = process.env.TAVILY_API_KEY; if (key) process.env.TAVILY_API_KEY = key; else delete process.env.TAVILY_API_KEY; t.after(() => { if (old === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = old; }); };

test('web_research is a bridge tool every brain sees, shown as a web step', () => {
  assert.ok(BRIDGE_TOOLS.some((x) => x.name === 'web_research'));
  assert.equal(kindOf('mcp__td_browser__web_research'), 'tool.web');
});

test('web_research needs the key, a question, and answers with sources; each call is audited', async (t) => {
  const ctx = ctxIn(t);
  withKey(t, null);
  await assert.rejects(webResearch(ctx, 'maya', { query: 'x' }), /TAVILY_API_KEY/);
  withKey(t, 'tvly-test');
  await assert.rejects(webResearch(ctx, 'maya', {}), /give a query/);
  const real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), auth: init?.headers?.authorization, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ answer: 'Tea is big.', results: [{ title: 'T', url: 'https://t.example/a', content: 'about tea' }] }), { status: 200 }); };
  t.after(() => { globalThis.fetch = real; });
  const out = await webResearch(ctx, 'maya', { query: 'tea market', depth: 'quick' });
  assert.match(out, /Answer: Tea is big\./); assert.match(out, /\[1\] T\nhttps:\/\/t\.example\/a/);
  assert.equal(seen[0].url, 'https://api.tavily.com/search'); assert.equal(seen[0].auth, 'Bearer tvly-test'); assert.equal(seen[0].body.query, 'tea market');
  const log = fs.readFileSync(path.join(ctx.dir, 'audit.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([log[0].role, log[0].tool, log[0].depth], ['maya', 'web_research', 'quick']);
  assert.ok(!JSON.stringify(log).includes('tvly-test'), 'the key never reaches the log');
});

test('a teammate has an hourly allowance, so a loop cannot burn the credits', async (t) => {
  const ctx = ctxIn(t); withKey(t, 'tvly-test');
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ results: [] }), { status: 200 });
  t.after(() => { globalThis.fetch = real; });
  for (let i = 0; i < 30; i++) await webResearch(ctx, 'liam', { query: `q${i}` });
  await assert.rejects(webResearch(ctx, 'liam', { query: 'one more' }), /30 quick research calls/);
  await webResearch(ctx, 'someone-else', { query: 'fine' });
});

test('the business brief and each teammate\'s objectives are kept and told to every teammate', () => {
  const design = cleanDesign({ name: 'Acme', brief: '## What we offer\nTea.\n\n\n\n## Who it is for\nPeople.', team: [{ name: 'Mira', job: 'Support', function: 'Answers customers', personality: 'kind', objectives: ['Reply in 1 hour', '', 'Keep CSAT above 90%'] }], projects: [] }, { url: 'https://acme.com/', host: 'acme.com' });
  assert.equal(design.brief, '## What we offer\nTea.\n\n## Who it is for\nPeople.', 'markdown line breaks survive');
  assert.deepEqual(design.team[0].objectives, ['Reply in 1 hour', 'Keep CSAT above 90%']);
  assert.equal(cleanProfile({ brief: '  hello  ' }).brief, 'hello');
  assert.deepEqual(cleanMember({ name: 'Mira', objectives: ['a', 'b'] }, new Set()).objectives, ['a', 'b']);
  const ctx = companyContext({ name: 'Acme', about: 'Tea', brief: design.brief });
  assert.match(ctx, /Business brief/); assert.match(ctx, /## What we offer\nTea\./);
  assert.doesNotMatch(companyContext({ name: 'Acme', about: 'Tea' }), /Business brief/);
});
