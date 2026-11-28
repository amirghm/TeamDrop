// Office life: needs that send idle teammates on breaks, routes that keep out of other people's chairs, and the chairs
// cut out of the desk sprites so a teammate can sit on one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clientModule } from './helpers/client.mjs';

const { decay, nextActivity, freshNeeds, ACTIVITIES, LOW } = await clientModule('engine/client/src/game/sim.ts');
const { NavigationGrid, clearWalk } = await clientModule('engine/client/src/game/navigation.ts');
const { decodePng } = await import('../tools/lib/pngcodec.mjs');
const { ASSETS, officeArt } = await import('../engine/server/office-art.mjs');
const fixed = (k) => () => k;

test('needs run down over time, faster at work, and a low need sends an idle teammate to see to it', () => {
  const needs = { thirst: 50, energy: 50, fun: 50, social: 50 };
  decay(needs, 10_000);
  assert.ok(needs.thirst < 50 && needs.energy < 50 && needs.thirst > 40, 'ten seconds of idling');
  const resting = { thirst: 50, energy: 50, fun: 50, social: 50 }, working = { ...resting };
  decay(resting, 5000); decay(working, 5000, true);
  assert.ok(working.energy < resting.energy, 'work tires faster');
  assert.equal(nextActivity({ thirst: 90, energy: 90, fun: 90, social: 90 }), null, 'nothing needed: stay seated');
  const thirsty = { thirst: 5, energy: 90, fun: 30, social: 90 };
  const next = nextActivity(thirsty, { rand: fixed(0) });
  assert.equal(next.id, 'coffee', 'the most urgent need first');
  assert.ok(next.steps.some((s) => s.do === 'interact' && s.with === 'coffee_bar'));
  assert.ok(thirsty.thirst > LOW, 'the break sees to the need');
  for (let i = 0; i < 40; i++) assert.ok(freshNeeds().thirst > LOW, 'a new day starts with needs met');
});

test('a chat needs a free colleague and walks to their desk; every activity uses things the office has', () => {
  const lonely = () => ({ thirst: 90, energy: 90, fun: 90, social: 5 });
  for (let i = 0; i < 20; i++) assert.notEqual(nextActivity(lonely(), { rand: Math.random }).id, 'chat', 'nobody free: no chat');
  const chat = ACTIVITIES.find((a) => a.id === 'chat');
  const steps = chat.steps((xs) => xs[0], 'stella');
  assert.deepEqual(steps[0], { do: 'walk_to', to: { kind: 'member', id: 'stella' } });
  assert.ok(steps.some((s) => s.do === '_reply' && s.who === 'stella'), 'the colleague answers');
  const props = new Set(['coffee_bar', 'fish_tank', 'bookshelf', 'printer', 'sofa', 'cat_bed', 'reception', 'meeting_table', 'coffee_table']);
  for (const a of ACTIVITIES) for (const s of a.steps((xs) => xs[0], 'x')) if (s.do === 'interact') assert.ok(props.has(s.with), `${a.id}: ${s.with}`);
});

test('routes go around a chair someone else sits on', () => {
  const open = (x, y) => x >= 0 && y >= 0 && x < 320 && y < 160;
  const chair = (x, y) => x > 140 && x < 180 && y > 60 && y < 100;
  const grid = new NavigationGrid(open, 320, 160, 8, chair);
  const search = grid.search({ x: 20, y: 80 }, { x: 300, y: 80 });
  let r = search.next(); while (!r.done) r = search.next();
  const path = [{ x: 20, y: 80 }, ...r.value];
  for (let i = 1; i < path.length; i++) assert.ok(clearWalk(path[i - 1], path[i], (x, y) => open(x, y) && !chair(x, y)), 'never across the chair');
  // the owner can still reach their own chair
  const own = grid.search({ x: 20, y: 80 }, { x: 160, y: 80 });
  let o = own.next(); while (!o.done) o = own.next();
  assert.ok(o.value?.length, 'the way to one\'s own seat');
});

test('every desk sprite has its chair cut out at the same place, to draw over whoever sits on it', () => {
  const meta = JSON.parse(fs.readFileSync(new URL('../packs/core/art/office/desks.json', import.meta.url)));
  const chairs = decodePng(fs.readFileSync(new URL('../packs/core/art/office/chairs.png', import.meta.url)));
  const desks = decodePng(fs.readFileSync(new URL('../packs/core/art/office/desks.png', import.meta.url)));
  assert.deepEqual([chairs.width, chairs.height], [desks.width, desks.height]);
  assert.equal(ASSETS.chairs, 'chairs.png');
  for (const c of meta.cells) {
    const ch = c.chair;
    assert.ok(ch && ch.w > 40 && ch.h > 40 && ch.y > c.h / 2 && ch.x + ch.w <= c.w && ch.y + ch.h <= c.h, 'a chair-sized box in the lower half');
    let opaque = 0;
    for (let y = c.y + ch.y; y < c.y + ch.y + ch.h; y++) for (let x = c.x + ch.x; x < c.x + ch.x + ch.w; x++) if (chairs.data[(y * chairs.width + x) * 4 + 3]) opaque++;
    assert.ok(opaque > ch.w * ch.h * 0.4, 'the chair is there');
  }
  assert.ok(officeArt('chairs', []), 'served like the desks');
});
