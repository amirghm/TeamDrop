// Drop a link: reading a company's website and letting Gemini draft the company.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, call } from './helpers/server.mjs';

const { readSite, siteUrl, isPrivateAddress, cssColors, visibleText } = await import('../engine/server/site.mjs');
const { cleanDesign, designCompany } = await import('../engine/server/designer.mjs');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const HTML = `<!doctype html><html><head><title>Lantern Tea &amp; Co</title>
<meta name="description" content="Loose-leaf tea by mail.">
<meta property="og:site_name" content="Lantern Tea">
<meta property="og:image" content="/share.png">
<meta name="theme-color" content="#3FB5A8">
<link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/main.css">
<style>.btn{background:#e8b04a;color:#ffffff} .x{color:#e8b04a}</style>
<script>var secret = "not text";</script></head>
<body><h1>Tea worth slowing down for</h1><p>Small-batch teas,<br>delivered monthly.</p><div style="color: rgb(63, 181, 168)">Join us</div></body></html>`;

function siteServer(t) {
  const server = http.createServer((req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(HTML); }
    if (req.url === '/old') { res.writeHead(301, { location: '/' }); return res.end(); }
    if (req.url === '/main.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end('a{color:#3fb5a8} b{color:#3fb5a8} body{background:#f5f5f5}'); }
    if (req.url === '/share.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { t.after(() => server.close()); resolve(`http://127.0.0.1:${server.address().port}`); }));
}

test('a website as people type it', () => {
  assert.equal(siteUrl('lanterntea.com'), 'https://lanterntea.com/');
  assert.equal(siteUrl(' https://lanterntea.com/about#team '), 'https://lanterntea.com/about');
  for (const bad of ['', 'localhost', 'ftp://x.com', 'javascript:alert(1)', 'https://user:pw@x.com']) assert.throws(() => siteUrl(bad), /website/);
});

test('private and local addresses are never fetched', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '151.101.1.140', '2606:4700::1111']) assert.ok(!isPrivateAddress(ip), ip);
  await assert.rejects(readSite('http://127.0.0.1:9/'), /not a public website/);
  await assert.rejects(readSite('http://localhost.localhost/'), /not a public website/);
});

test('colors and text come out of a page', () => {
  const c = cssColors('a{color:#3fb5a8} b{color:#3FB5A8} c{color:#fff} d{color:rgb(232,176,74)} e{color:#fffefb}');
  assert.deepEqual(c.brand.map((x) => x.hex), ['#3fb5a8', '#e8b04a']);
  assert.deepEqual(c.neutral.map((x) => x.hex).sort(), ['#fffefb', '#ffffff'], 'near-white is a neutral too');
  assert.equal(visibleText('<p>Hi&nbsp;there</p><script>x()</script><style>p{}</style><p>you</p>'), 'Hi there. you.');
});

test('reading a site: text, headings, colors from its own stylesheet, logo and share image, redirects', async (t) => {
  const base = await siteServer(t);
  const site = await readSite(`${base}/old`, { allowPrivate: true });
  assert.equal(site.url, `${base}/`, 'followed the redirect');
  assert.equal(site.title, 'Lantern Tea & Co');
  assert.equal(site.site_name, 'Lantern Tea');
  assert.equal(site.description, 'Loose-leaf tea by mail.');
  assert.deepEqual(site.headings, ['Tea worth slowing down for']);
  assert.match(site.text, /Small-batch teas/);
  assert.doesNotMatch(site.text, /not text/, 'scripts are not text');
  assert.equal(site.theme_color, '#3fb5a8');
  assert.equal(site.colors.brand[0].hex, '#3fb5a8', 'the most used brand color first, counting the stylesheet');
  assert.ok(site.colors.brand.some((c) => c.hex === '#e8b04a'));
  assert.equal(site.logo, `${base}/favicon.ico`);
  assert.equal(site.image, `${base}/share.png`);
});

test('the draft is cleaned: unique names, valid members and colors, a fallback for colors', () => {
  const site = { url: 'https://x.com/', host: 'x.com', title: 'X', theme_color: '#3fb5a8', colors: { brand: [{ hex: '#e8b04a', count: 3 }] } };
  const d = cleanDesign({
    name: 'X Co', about: 'Things', slogan: 's', mission: 'm', voice: 'v', colors: ['grey', '#ABC'],
    team: [{ name: 'Ada Lovelace', job: 'Engineer', function: 'f', personality: 'p' }, { name: 'ada', job: 'Dup' }, { name: 'Bo', job: '', function: 'g' }],
    projects: [{ name: 'Launch', goal: 'Ship it', members: [1, 7, 0, 1] }, { name: 'Empty', goal: 'none', members: [9] }],
  }, site);
  assert.deepEqual(d.team.map((m) => m.name), ['Ada', 'Bo']);
  assert.equal(d.team[1].job, 'Generalist');
  assert.equal(d.projects, undefined, 'no starter projects: the meetings stay empty');
  assert.deepEqual(d.brand.colors, ['#3fb5a8', '#e8b04a'], 'no valid colors from the model: the site\'s own');
  assert.throws(() => cleanDesign({ team: [] }, site), /did not suggest a team/);
});

test('Gemini designs the company from the page and the share image, finding a model when the default is gone', async (t) => {
  const base = await siteServer(t);
  const site = await readSite(base, { allowPrivate: true });
  const realFetch = globalThis.fetch, sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const u = String(url);
    if (!u.startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, init);
    sent.push({ url: u, key: init.headers['x-goog-api-key'], body: init.body ? JSON.parse(init.body) : null });
    const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.includes('gemini-flash-latest')) return json(404, { error: { message: 'not found' } });
    if (u.includes('/models?')) return json(200, { models: [{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-9-flash-lite', supportedGenerationMethods: ['generateContent'] }] });
    return json(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ name: 'Lantern Tea', about: 'Tea by mail', slogan: 'Slow down', mission: 'Calm', voice: 'warm', colors: ['#3fb5a8'], team: [{ name: 'Mira', job: 'Support Lead', function: 'Answers customers', personality: 'kind' }], projects: [{ name: 'Welcome', goal: 'A welcome email', members: [0] }] }) }] } }] });
  });
  const old = { key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL };
  process.env.GEMINI_API_KEY = 'test-key'; delete process.env.GEMINI_MODEL;
  t.after(() => { if (old.key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = old.key; if (old.model !== undefined) process.env.GEMINI_MODEL = old.model; });
  const draft = await designCompany(site, { allowPrivate: true });
  assert.equal(draft.model, 'gemini-9-flash', 'the newest plain Flash model');
  assert.equal(draft.website, `${base}/`);
  assert.equal(draft.team[0].job, 'Support Lead');
  assert.ok(draft.looked_at_image);
  const asked = sent.at(-1);
  assert.equal(asked.key, 'test-key', 'the key goes in a header, never in the URL');
  assert.ok(!asked.url.includes('test-key'));
  assert.equal(asked.body.generationConfig.responseMimeType, 'application/json');
  assert.ok(asked.body.contents[0].parts.some((p) => p.inlineData?.mimeType === 'image/png'), 'Gemini looks at the share image');
  assert.match(asked.body.contents[0].parts[0].text, /Small-batch teas/);
});

test('without a key the drop says what to do; the route refuses local addresses', async (t) => {
  const old = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;
  t.after(() => { if (old !== undefined) process.env.GEMINI_API_KEY = old; });
  await assert.rejects(designCompany({ url: 'https://x.com/', colors: {} }), /GEMINI_API_KEY/);
  await startServer(t);
  const r = await call('POST', '/api/drop', { website: 'http://127.0.0.1:4000/' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /not a public website/);
});

test('a company founded from a draft gets its team and its starter projects', async (t) => {
  await startServer(t);
  const r = await call('POST', '/api/companies', {
    name: 'Draft Co', website: 'draft.example', about: 'Drafts', slogan: 'Draft it', brand: { colors: ['#112233'] }, template: 'blank', brain: { provider: 'none' },
    crew: [{ name: 'Mira', job: 'Support Lead', function: 'Answers customers', personality: 'kind' }, { name: 'Theo', job: 'Marketer', function: 'Posts' }],
    projects: [{ name: 'Welcome', goal: 'A welcome email', members: [1, 0] }],
  });
  assert.equal(r.status, 200);
  const view = (await call('GET', `/api/companies/${r.data.id}/company`)).data;
  assert.equal(view.company.slogan, 'Draft it');
  assert.deepEqual(view.crew.filter((c) => c.role === 'agent').map((c) => c.job), ['Support Lead', 'Marketer']);
  assert.equal(view.crew.find((c) => c.name === 'Mira').personality, 'kind');
  const project = view.parties.find((p) => p.name === 'Welcome');
  assert.ok(project, 'the starter project exists');
  assert.deepEqual(project.members.map((id) => view.crew.find((c) => c.id === id).name), ['Theo', 'Mira'], 'members in order, the first leads');
});

test('Tavily: the pages that explain a business are read, the noise is not', async () => {
  const { pickPages } = await import('../engine/server/tavily.mjs');
  const urls = ['https://acme.com/', 'https://acme.com/blog/launch-post', 'https://acme.com/login', 'https://docs.acme.com/start', 'https://acme.com/pricing', 'https://acme.com/about', 'https://acme.com/products/tea', 'https://acme.com/privacy', 'https://other.com/about', 'https://acme.com/x.png'];
  assert.deepEqual(pickPages(urls, 'https://www.acme.com/'), ['https://acme.com/about', 'https://acme.com/products/tea', 'https://acme.com/pricing']);
  assert.deepEqual(pickPages([], 'https://acme.com/'), []);
});

test('a drop job reports its steps and says why it stopped', async (t) => {
  const { startDrop, dropState } = await import('../engine/server/drop.mjs');
  const keep = { g: process.env.GEMINI_API_KEY, t: process.env.TAVILY_API_KEY };
  delete process.env.GEMINI_API_KEY; delete process.env.TAVILY_API_KEY;
  t.after(() => { for (const [k, v] of [['GEMINI_API_KEY', keep.g], ['TAVILY_API_KEY', keep.t]]) if (v !== undefined) process.env[k] = v; });
  assert.throws(() => startDrop('not a site'), /website/);
  const base = await siteServer(t);
  const id = startDrop(base, { found: async () => assert.fail('no company without a design'), allowPrivate: true });
  let j;
  for (let i = 0; i < 100 && !(j = dropState(id)).done; i++) await new Promise((r) => setTimeout(r, 30));
  assert.ok(j.done && /GEMINI_API_KEY/.test(j.error), j.error);
  assert.deepEqual(j.steps.map((s) => s.id), ['open', 'map', 'read', 'market', 'design', 'build']);
  assert.equal(j.steps.find((s) => s.id === 'open').state, 'done');
  assert.equal(j.steps.find((s) => s.id === 'design').state, 'fail');
  assert.equal(dropState('nope'), null);
});
