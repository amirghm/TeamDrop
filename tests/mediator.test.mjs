// The mediator: who the CEO is talking to when they speak out loud. The rules answer most sentences with no model call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCompany } from './helpers/company.mjs';

const { mediate, ACK, ROUTER_MODEL } = await import('../engine/server/mediator.mjs');

const ctx = makeCompany({ name: 'Mediator Co', crew: [{ name: 'Maya', job: 'CMO', gender: 'female' }, { name: 'Liam', job: 'CTO', gender: 'male' }, { name: 'Priya', job: 'CFO', gender: 'female' }] });
const members = ctx.crew.filter((c) => c.role === 'agent').map((c) => c.id);
const keep = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;          // no model in these tests: the rules and the safe fallback only
test.after(() => { if (keep !== undefined) process.env.GEMINI_API_KEY = keep; });

test('moves: only when the CEO asks, and for the ones named (else everyone)', async () => {
  assert.deepEqual((await mediate(ctx, 'Everyone, come to me please', members)).action, { type: 'summon', who: members });
  assert.deepEqual((await mediate(ctx, "Let's have a team meeting in the meeting room", members)).action, { type: 'gather', who: members });
  assert.deepEqual((await mediate(ctx, 'Maya and Liam, go to the sofa and take a break', members)).action, { type: 'sofa', who: ['maya', 'liam'] });
  assert.deepEqual((await mediate(ctx, 'ok, back to your desks everyone', members)).action, { type: 'dismiss', who: members });
  assert.equal((await mediate(ctx, 'How is the launch going?', members)).action, null, 'no move unless it is asked');
});

test('a name means that person; several names or the whole team mean the team', async () => {
  assert.deepEqual(await mediate(ctx, 'Liam, how is the build?', members), { mode: 'person', who: ['liam'], end: false, action: null, via: 'rule' });
  assert.deepEqual((await mediate(ctx, 'Maya and Priya what do you both think?', members)).who, ['maya', 'priya']);
  assert.equal((await mediate(ctx, 'Maya and Priya what do you both think?', members)).mode, 'team');
  const all = await mediate(ctx, 'Everyone, give me a status', members);
  assert.equal(all.mode, 'team'); assert.deepEqual(all.who, members);
});

test('a talk with a person goes on for follow-ups and ends on goodbye', async () => {
  assert.deepEqual(await mediate(ctx, 'yes go on', members, { target: 'maya' }), { mode: 'person', who: ['maya'], end: false, action: null, via: 'rule' });
  const bye = await mediate(ctx, 'Thanks, bye!', members, { target: 'maya' });
  assert.deepEqual([bye.mode, bye.who, bye.end], ['person', ['maya'], true]);
  assert.equal((await mediate(ctx, 'Thanks, bye!', members)).end, false, 'nothing to end when nobody was being talked with');
  assert.deepEqual((await mediate(ctx, 'Priya, what about the budget?', members, { target: 'maya' })).who, ['priya'], 'turning to someone else switches');
});

test('with no model to ask, the safe choice: stay with the person, else the team', async () => {
  const a = await mediate(ctx, 'what should we do about pricing next quarter', members, { target: 'liam' });
  assert.deepEqual([a.mode, a.who, a.via], ['person', ['liam'], 'fallback']);
  const b = await mediate(ctx, 'what should we do about pricing next quarter', members);
  assert.deepEqual([b.mode, b.via], ['team', 'fallback']);
});

test('the mediator uses a small fast model, and says what it did in the company language', () => {
  assert.match(ROUTER_MODEL(), /flash-lite/);
  const old = process.env.GEMINI_ROUTER_MODEL; process.env.GEMINI_ROUTER_MODEL = 'gemini-x'; assert.equal(ROUTER_MODEL(), 'gemini-x', 'the .env setting wins'); if (old === undefined) delete process.env.GEMINI_ROUTER_MODEL; else process.env.GEMINI_ROUTER_MODEL = old;
  for (const l of ['en', 'de', 'fr', 'es', 'pt']) assert.deepEqual(Object.keys(ACK[l]).sort(), ['dismiss', 'gather', 'sofa', 'sofa1', 'summon', 'summon1']);
});

test('with the big talk button, standing next to a teammate sends the words to them, and away from everyone to the team', async () => {
  const next = await mediate(ctx, 'How is the build going?', members, { near: 'liam' });
  assert.equal(next.mode, 'person'); assert.deepEqual(next.who, ['liam']); assert.equal(next.via, 'near');
  const far = await mediate(ctx, 'How is the build going?', members, { near: null, target: 'maya' });
  assert.equal(far.mode, 'team'); assert.equal(far.via, 'far', 'away from everyone it is all hands, even after a talk with someone');
  assert.deepEqual((await mediate(ctx, 'Priya, a question', members, { near: 'liam' })).who, ['priya'], 'a name still wins');
  assert.equal((await mediate(ctx, 'Everyone, give me a status', members, { near: 'liam' })).mode, 'team', 'so does "everyone"');
  assert.equal((await mediate(ctx, 'Maya, come here', members, { near: null })).action.type, 'summon', 'and a move');
  assert.equal((await mediate(ctx, 'yes go on', members, { target: 'maya' })).who[0], 'maya', 'no position (a call from a panel): the talk simply goes on');
});

test('Gemini Decision 1 as the router: typed questions in, probabilities out, no text', async () => {
  const realFetch = globalThis.fetch, oldModel = process.env.GEMINI_ROUTER_MODEL, oldKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_ROUTER_MODEL = 'gemini-decision-1'; process.env.GEMINI_API_KEY = 'test-key';
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url: String(url), body: JSON.parse(init.body) }; return new Response(JSON.stringify({ answers: { owner: { choice: 'priya', confidence: 0.9 }, follow_up: { noul: sent.body.questions.follow_up ? 0.2 : 0 } } }), { status: 200 }); };
  try {
    const team = await mediate(ctx, 'What is our runway looking like?', members, {});
    assert.equal(team.via, 'decision'); assert.equal(team.mode, 'team'); assert.deepEqual(team.who, ['priya']);
    assert.match(sent.url, /\/v1beta\/decisions$/); assert.equal(sent.body.model, 'gemini-decision-1');
    assert.ok(!sent.body.questions.follow_up, 'no follow-up question when nobody is being talked with');
    assert.deepEqual(Object.keys(sent.body.questions.owner.criteria), members, 'every teammate is an option');
    const topic = await mediate(ctx, 'What about the taxes for next quarter then', members, { target: 'maya', recent: ['Maya: hi'] });
    assert.equal(topic.mode, 'team', 'a low follow-up probability means a new topic');
    globalThis.fetch = async () => new Response(JSON.stringify({ answers: { owner: { choice: 'liam' }, follow_up: { noul: 0.9 } } }), { status: 200 });
    assert.equal((await mediate(ctx, 'and what about the second one', members, { target: 'maya', recent: [] })).who[0], 'maya', 'a high one keeps the same person');
    globalThis.fetch = async () => new Response('{}', { status: 500 });
    assert.equal((await mediate(ctx, 'something new entirely', members, {})).via, 'fallback', 'a failing service falls back, never throws');
  } finally {
    globalThis.fetch = realFetch;
    if (oldModel === undefined) delete process.env.GEMINI_ROUTER_MODEL; else process.env.GEMINI_ROUTER_MODEL = oldModel;
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldKey;
  }
});
