// The office: a desk for every teammate, a walk grid that matches the painting, and the brand grade.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, call, newCompany } from './helpers/server.mjs';
import { home } from './helpers/company.mjs';

const { deskSlots, officePlan, walkGrid, W, H, MAX_DESKS, FURNITURE, WALLS, AREAS, MEETING_SEATS, LOUNGE_SEATS, PLACES, SPAWN } = await import('../engine/server/office.mjs');
const { gradeImage, rgbToOklab } = await import('../engine/server/grade.mjs');
const { officeArt, deskCells, companyLogo } = await import('../engine/server/office-art.mjs');
const { decodePng } = await import('../tools/lib/pngcodec.mjs');
const { loadPacks, packRoots } = await import('../tools/lib/packs.mjs');

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const free = (grid, p) => grid[p.y]?.[p.x] === '.';

test('one desk per teammate, up to the maximum, never on furniture, walls or each other', () => {
  for (let n = 0; n <= MAX_DESKS + 3; n++) {
    const desks = deskSlots(n);
    assert.equal(desks.length, Math.min(n, MAX_DESKS), `${n} teammates`);
    const grid = walkGrid(desks);
    desks.forEach((d, i) => {
      assert.ok(AREAS.find((a) => a.id === 'workspace') && overlaps(d, AREAS.find((a) => a.id === 'workspace')), 'in the workspace');
      for (const f of [...FURNITURE, ...WALLS]) assert.ok(!overlaps(d, f), `desk ${i} of ${n} clear of ${f.kind}`);
      desks.slice(i + 1).forEach((e) => assert.ok(!overlaps({ ...d, x: d.x - 1, w: d.w + 2 }, e), `desks ${n}: room to walk between them`));
      assert.ok(free(grid, d.seat), `the chair of desk ${i} of ${n} is standing room`);
    });
  }
});

test('every named place, seat and the spawn is standing room, and all of it is reachable from the lobby', () => {
  const grid = walkGrid(deskSlots(MAX_DESKS));
  const spots = [SPAWN, ...Object.values(PLACES), ...MEETING_SEATS, ...LOUNGE_SEATS, ...deskSlots(MAX_DESKS).map((d) => d.seat)];
  for (const p of spots) assert.ok(free(grid, p), `${p.x},${p.y}`);
  // flood fill from the spawn: every spot must be reachable
  const seen = new Set([`${SPAWN.x},${SPAWN.y}`]), queue = [SPAWN];
  while (queue.length) {
    const { x, y } = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = `${x + dx},${y + dy}`; if (!seen.has(k) && free(grid, { x: x + dx, y: y + dy })) { seen.add(k); queue.push({ x: x + dx, y: y + dy }); } }
  }
  for (const p of spots) assert.ok(seen.has(`${p.x},${p.y}`), `reachable: ${p.x},${p.y}`);
});

test('the office plan has the shape the map reads, and every usable thing has an action', () => {
  const plan = officePlan({ agents: 5, seed: 's' });
  assert.equal(plan.kind, 'office');
  assert.equal(plan.ground.length, H); assert.ok(plan.ground.every((r) => r.length === W && /^[0X]+$/.test(r)));
  assert.equal(plan.desks.length, 5); assert.equal(plan.slots.length, 5);
  assert.ok(plan.meeting.table && plan.meeting.seats.length >= 6 && plan.logo);
  // a meeting of k people takes k different seats around the table
  plan.meeting.layouts.forEach((seats, i) => { assert.equal(seats.length, i + 1); assert.equal(new Set(seats.map((p) => `${p.x},${p.y}`)).size, i + 1); seats.forEach((p) => assert.ok(MEETING_SEATS.includes(p))); });
  // the sofa: each seat is standing room in front of the cushions, and the cushion overlay lies on the sofa's seat
  const grid = walkGrid(deskSlots(1));
  for (const st of plan.sofa.seats) assert.ok(grid[Math.floor(st.y)][Math.floor(st.x)] === '.', `sofa seat ${st.x},${st.y}`);
  const sofa = FURNITURE.find((f) => f.id === 'sofa');
  assert.ok(plan.sofa.overlay.y >= sofa.y && plan.sofa.overlay.y + plan.sofa.overlay.h <= sofa.y + sofa.h + 1, 'the overlay covers the sofa seat');
  // desks sit side by side from the left
  assert.deepEqual(deskSlots(3).map((d) => d.x), [4, 10, 16]);
  const interactions = loadPacks(packRoots(home)).byKind.game_commands.game_commands.interactions;
  for (const p of plan.props) assert.ok(interactions[p.t], `${p.t} has an action`);
});

test('the brand grade turns colors toward the brand, keeps greys, leaves and lightness', () => {
  const px = (r, g, b) => [r, g, b, 255];
  const img = { width: 4, height: 1, data: Buffer.from([...px(201, 162, 116), ...px(128, 128, 128), ...px(47, 158, 68), ...px(184, 125, 92)]) };
  const before = [0, 4, 8, 12].map((i) => rgbToOklab(img.data[i], img.data[i + 1], img.data[i + 2]));
  gradeImage(img, { base: { color: '#1c71ef', strength: 0.9 } });
  const after = [0, 4, 8, 12].map((i) => rgbToOklab(img.data[i], img.data[i + 1], img.data[i + 2]));
  const hue = ([, a, b]) => Math.atan2(b, a), blue = hue(rgbToOklab(0x1c, 0x71, 0xef));
  assert.ok(Math.abs(hue(after[0]) - blue) < Math.abs(hue(before[0]) - blue), 'the wood turns toward the brand blue');
  assert.deepEqual([...img.data.subarray(4, 7)], [128, 128, 128], 'grey stays grey');
  assert.ok(Math.abs(hue(after[2]) - hue(before[2])) < 0.2, 'a leaf stays green');
  for (const i of [0, 3]) assert.ok(Math.abs(after[i][0] - before[i][0]) < 0.02, 'lightness is kept');
});

test('the office art is served per company, graded toward its brand and cached', async (t) => {
  await startServer(t);
  assert.equal(deskCells().length, 8, 'eight desk sprites');
  const cat = decodePng(fs.readFileSync(new URL('../packs/core/art/office/cat.png', import.meta.url)));
  assert.deepEqual([cat.width / cat.height, cat.height], [24, 128], 'the cat: 20 walking frames (5 directions) and 4 idle poses');
  assert.ok(officePlan({ agents: 1 }).counter_front, 'the counter is drawn again over the VP behind it');
  const plain = officeArt('office', []), graded = officeArt('office', ['#1c71ef', '#ffc043'], { home });
  assert.ok(plain && graded && !plain.equals(graded), 'a brand changes the office');
  assert.ok(fs.readdirSync(`${home}/cache/office`).length >= 1, 'cached');
  const c = await newCompany({ name: 'Office Co', brand: { colors: ['#1c71ef'] } });
  const r = await call('GET', `${c.root}/office/office`);
  assert.equal(r.status, 200); assert.equal(r.headers['content-type'], 'image/png');
  const img = decodePng(r.data); assert.deepEqual([img.width, img.height], [W * 32, H * 32]);
  assert.equal((await call('GET', `${c.root}/office/nope`)).status, 404);
  const view = (await call('GET', `${c.root}/company`)).data;
  assert.equal(view.scenery.kind, 'office');
  assert.deepEqual(view.office.brand, ['#1c71ef']);
});

test('the company logo: fetched from the website once, cached, and never from a private address on the live route', async (t) => {
  const http = await import('node:http'), os = await import('node:os'), path = await import('node:path');
  const { encodePng } = await import('../tools/lib/pngcodec.mjs'), png = encodePng({ width: 4, height: 4, data: Buffer.alloc(64, 200) });
  let hits = 0;
  const site = http.createServer((req, res) => { hits++; if (req.url === '/icon.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(png); } else { res.writeHead(404); res.end(); } });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); t.after(() => site.close());
  const base = `http://127.0.0.1:${site.address().port}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-logo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = await companyLogo(`${base}/icon.png`, { home: dir, allowPrivate: true });
  assert.equal(a.mime, 'image/png'); assert.ok(a.bytes.equals(png));
  await companyLogo(`${base}/icon.png`, { home: dir, allowPrivate: true });
  assert.equal(hits, 1, 'cached after the first fetch');
  assert.equal(await companyLogo(`${base}/missing.png`, { home: dir, allowPrivate: true }), null);
  assert.equal(await companyLogo(`${base}/missing.png`, { home: dir, allowPrivate: true }), null);
  assert.equal(hits, 2, 'a missing logo is remembered too');
  assert.equal(await companyLogo(`${base}/icon.png`, { home: fs.mkdtempSync(path.join(dir, 'x-')) }), null, 'private addresses are refused');

  await startServer(t);
  const c = await newCompany({ name: 'Logo Co', brand: { colors: ['#1c71ef'], logo: `${base}/icon.png` } });
  assert.equal((await call('GET', `${c.root}/logo`)).status, 404, 'the live route only fetches public websites');
});
