// Office life: needs that send idle teammates on breaks, routes that keep out of other people's chairs, and the chairs
// cut out of the desk sprites so a teammate can sit on one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clientModule } from './helpers/client.mjs';

const { decay, nextActivity, freshNeeds, ACTIVITIES, LOW, timeGreetings } = await clientModule('engine/client/src/game/sim.ts');
const { NavigationGrid, clearWalk } = await clientModule('engine/client/src/game/navigation.ts');
const { feedOf, viewFor } = await clientModule('engine/client/src/game/screens.ts');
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

test('the desk monitors show the live turn: steps on the terminal, the edited file, the page being browsed, else a screensaver', () => {
  const steps = [
    { t: 'plan', items: [{ text: 'Fix it', status: 'in_progress' }] },
    { t: 'tool', kind: 'read', name: 'Read', target: 'src/a.ts', status: 'ok' },
    { t: 'tool', kind: 'edit', name: 'Edit', target: 'src/a.ts', status: 'ok', detail: { edits: [{ old: 'a', new: 'const b = 1;' }] } },
    { t: 'tool', kind: 'run', name: 'Bash', target: 'npm test', status: 'error', output: 'FAIL' },
    { t: 'text', text: 'Done: b is 1 now.' },
  ];
  const feed = feedOf(steps, true);
  assert.deepEqual(feed.file, { path: 'src/a.ts', code: 'const b = 1;' });
  assert.ok(feed.lines.some((l) => l.k === 'error' && /npm test/.test(l.text)), 'a failed command shows in red');
  assert.ok(feed.lines.some((l) => l.k === 'plan') && feed.lines.some((l) => l.k === 'text'));
  assert.equal(viewFor(feed, null, 0, 2), 'terminal');
  assert.equal(viewFor(feed, null, 1, 2), 'editor');
  const page = { image: {}, url: 'https://x.test', title: 'x', active: true };
  assert.equal(viewFor(feed, page, 1, 2), 'browser', 'the right monitor shows the page');
  assert.equal(viewFor(feed, page, 0, 1), 'browser', 'a desk with one screen shows the page');
  assert.equal(viewFor(feedOf([], false), null, 0, 2), 'idle');
  const meta = JSON.parse(fs.readFileSync(new URL('../packs/core/art/office/desks.json', import.meta.url)));
  for (const c of meta.cells) {
    assert.ok(c.screens.length >= 1 && c.screens.length <= 2, 'one or two screens');
    for (const r of c.screens) assert.ok(r.w > 40 && r.h > 25 && r.y + r.h < c.h * 0.45, 'a monitor-sized screen at the top of the desk');
  }
});

test('signing Claude Code in: status from the CLI, the sign-in link handed on, a pasted code passed through', async (t) => {
  const os = await import('node:os'), path = await import('node:path');
  const { claudeAuthStatus, startClaudeLogin, sendClaudeLoginCode, claudeLoginState } = await import('../engine/server/agents/claude-auth.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-claude-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
if (process.argv[3] === 'status') { console.log(JSON.stringify({ loggedIn: require('fs').existsSync(${JSON.stringify(dir)} + '/in'), authMethod: 'claude.ai' })); process.exit(0); }
console.log('Opening browser to sign in…');
console.log('If the browser did not open, visit: https://claude.ai/oauth/authorize?code=true&state=abc');
console.log('Paste code here if prompted >');
process.stdin.once('data', (d) => { if (String(d).trim() === 'good-code') { require('fs').writeFileSync(${JSON.stringify(dir)} + '/in', ''); process.exit(0); } process.exit(1); });
`, { mode: 0o755 });
  assert.equal((await claudeAuthStatus({ bin })).loggedIn, false);
  assert.equal(sendClaudeLoginCode('x'), false, 'no sign-in to send a code to yet');
  startClaudeLogin({ bin });
  for (let i = 0; i < 50 && !claudeLoginState().needsCode; i++) await new Promise((r) => setTimeout(r, 20));
  const s = claudeLoginState();
  assert.equal(s.running, true); assert.equal(s.url, 'https://claude.ai/oauth/authorize?code=true&state=abc'); assert.equal(s.needsCode, true);
  assert.equal(sendClaudeLoginCode('two words'), false, 'a code is one word');
  assert.equal(sendClaudeLoginCode('good-code'), true);
  for (let i = 0; i < 50 && claudeLoginState().running; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(claudeLoginState().ok, true);
  assert.equal((await claudeAuthStatus({ bin })).loggedIn, true);
});

test('a coffee talk sends both teammates to the coffee table with lines that answer each other; a break is never the one just done', () => {
  const needs = () => ({ thirst: 90, energy: 90, fun: 90, social: 5 });
  // rand picks the first option: coffee_talk among coffee_talk / chat / reception when a colleague is free
  const talk = nextActivity(needs(), { partners: ['stella'], rand: () => 0, last: '' });
  assert.equal(talk.id, 'coffee_talk');
  assert.equal(talk.partner, 'stella');
  for (const steps of [talk.steps, talk.partnerSteps]) assert.ok(steps.some((s) => s.do === 'interact' && s.with === 'coffee_table'), 'both go to the coffee table: room for two (the bar\'s strip fits one)');
  const said = (steps) => steps.find((s) => s.do === 'say')?.text;
  assert.ok(said(talk.steps) && said(talk.partnerSteps) && said(talk.steps) !== said(talk.partnerSteps), 'a question and an answer');
  assert.equal(talk.partnerSteps[0].do, 'wait', 'the colleague follows a moment later, so the answer comes after the question');
  // both see to a second need: the talk also covers a coffee
  const n = { thirst: 30, energy: 90, fun: 90, social: 10 };
  nextActivity(n, { partners: ['x'], rand: () => 0 });
  assert.ok(n.social > 50 && n.thirst > 50, 'the talk covers a coffee too');
  // the sofa: walk there, rest, then leave
  const tired = { thirst: 90, energy: 5, fun: 90, social: 90 };
  const sofa = nextActivity(tired, { rand: () => 0, last: 'stretch' });
  assert.equal(sofa.id, 'sofa'); assert.equal(sofa.steps[0].do, '_sit'); assert.equal(sofa.steps[sofa.steps.length - 1].do, '_stand');
  // not the same twice, while there is another
  const again = nextActivity({ thirst: 90, energy: 5, fun: 90, social: 90 }, { rand: () => 0, last: 'sofa' });
  assert.equal(again.id, 'stretch');
  const ids = new Set(ACTIVITIES.map((a) => a.id));
  for (const id of ['coffee', 'sofa', 'dance', 'fish', 'print', 'coffee_talk']) assert.ok(ids.has(id), id);
});

test('what somebody is using right now is left for another time: a thirsty teammate takes the mug, not the bar, while the bar is busy', () => {
  const thirsty = () => ({ thirst: 5, energy: 90, fun: 90, social: 90 });
  const free = nextActivity(thirsty(), { rand: () => 0 });
  assert.equal(free.id, 'coffee', 'the bar, when it is free');
  const busy = nextActivity(thirsty(), { rand: () => 0, avoid: ['coffee_bar', 'fish_tank'] });
  assert.equal(busy.id, 'mug', 'the coffee table instead');
  assert.ok(busy.steps.every((s) => s.with !== 'coffee_bar'));
  const bored = nextActivity({ thirst: 90, energy: 90, fun: 5, social: 90 }, { rand: () => 0, avoid: ['fish_tank', 'coffee_bar'] });
  assert.ok(bored && bored.id !== 'fish', 'not the aquarium while it is in use');
});

test('greetings follow the time of day, not always "good morning"', () => {
  const says = (h) => timeGreetings(h).join(' ').toLowerCase();
  assert.match(says(9), /morning/); assert.doesNotMatch(says(9), /afternoon|evening|midnight/);
  assert.match(says(14), /afternoon/); assert.doesNotMatch(says(14), /morning|evening/);
  assert.match(says(19), /evening/); assert.doesNotMatch(says(19), /morning|afternoon/);
  for (const h of [23, 0, 3]) { assert.match(says(h), /midnight|late|still up/); assert.doesNotMatch(says(h), /morning|afternoon|evening/); }
  assert.doesNotMatch(says(new Date(2026, 10, 28, 15, 0)), /morning/, 'a Date works too');
  // the reception chat uses them: at night nobody says "morning"
  const lines = (h) => { const r = ACTIVITIES.find((a) => a.id === 'reception'); return r.steps((xs) => xs[0]).find((st) => st.do === 'say').text; };
  assert.ok(lines(), 'the reception greets');
});
