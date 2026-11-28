// The company profile: what the company does, its slogan, mission, website and brand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, call, newCompany } from './helpers/server.mjs';

const { cleanProfile } = await import('../engine/server/company.mjs');
const { companyContext } = await import('../engine/server/agents/runner.mjs');

test('the profile is cleaned: lengths, websites, brand colors', () => {
  const p = cleanProfile({ slogan: '  Tea worth slowing down for.  ', website: 'lanterntea.com', brand: { colors: ['#3FB5A8', 'red', '#3fb5a8', '#112233'], voice: 'warm' } });
  assert.equal(p.slogan, 'Tea worth slowing down for.');
  assert.equal(p.website, 'https://lanterntea.com/');
  assert.deepEqual(p.brand.colors, ['#3fb5a8', '#112233'], 'only hex colors, once each');
  assert.equal(p.mission, undefined, 'fields not given stay untouched');
  assert.equal(cleanProfile({ website: '' }).website, '', 'an empty website clears it');
  assert.throws(() => cleanProfile({ website: 'javascript:alert(1)' }), /not a website/);
  assert.throws(() => cleanProfile({ website: 'localhost' }), /not a website/);
});

test('every teammate is told about the company', () => {
  const told = companyContext({ name: 'Lantern Tea', about: 'Loose-leaf tea by mail', slogan: 'Slow down.', mission: 'Calm mornings', brand: { colors: ['#3fb5a8'], voice: 'warm' } });
  for (const bit of ['About Lantern Tea', 'Loose-leaf tea by mail', 'Slogan: Slow down.', 'Mission: Calm mornings', 'Brand voice: warm', '#3fb5a8']) assert.ok(told.includes(bit), bit);
  assert.match(companyContext({ name: 'Blank Co' }), /has not described itself yet/);
});

test('the profile is set when a company is founded and changed in settings', async (t) => {
  await startServer(t);
  const c = await newCompany({ name: 'Profile Co', slogan: 'Drop a link.', mission: 'Teams for everyone', website: 'teamdrop.example', brand: { colors: ['#ff8800'] } });
  let view = (await call('GET', c.root + '/company')).data.company;
  assert.equal(view.slogan, 'Drop a link.');
  assert.equal(view.website, 'https://teamdrop.example/');
  assert.deepEqual(view.brand.colors, ['#ff8800']);
  const r = await call('PUT', c.root, { mission: 'A team for every founder' });
  assert.equal(r.status, 200);
  view = r.data.company;
  assert.equal(view.mission, 'A team for every founder');
  assert.equal(view.slogan, 'Drop a link.', 'a partial update keeps the rest');
  assert.equal((await call('PUT', c.root, { website: 'file:///etc/passwd' })).status, 400);
  assert.ok((await call('GET', '/api/boot')).data.companies.some((x) => x.slogan === 'Drop a link.'), 'the company list shows the slogan');
});
