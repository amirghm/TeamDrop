// Voices: every teammate has a gender and their own voice; who answers when the CEO speaks to the team.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCompany } from './helpers/company.mjs';

const { pickVoices, genderOf, cleanGender, cleanLanguage, agentRows } = await import('../engine/server/voices.mjs');
const { nameCalled, whoAnswers } = await import('../engine/server/voice.mjs');
const { cleanDesign } = await import('../engine/server/designer.mjs');
const { ensureAllHands } = await import('../engine/server/parties.mjs');

test('each person gets a different voice of their own gender, in the company language', () => {
  const people = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, gender: i % 2 ? 'male' : 'female' }));
  const v = pickVoices(people, { language: 'de', seed: 'acme' });
  assert.equal(new Set([...v.values()].map((x) => x.id)).size, 6, 'no voice is used twice');
  for (const p of people) { const x = v.get(p.id); assert.equal(x.gender, p.gender); assert.equal(x.language, 'de'); }
  assert.deepEqual([...pickVoices(people, { language: 'de', seed: 'acme' }).values()].map((x) => x.id), [...v.values()].map((x) => x.id), 'the same company always gets the same voices');
  assert.notDeepEqual([...pickVoices(people, { language: 'de', seed: 'other' }).values()].map((x) => x.id), [...v.values()].map((x) => x.id), 'another company sounds different');
  assert.equal(cleanGender('Female'), 'female'); assert.equal(cleanGender('x'), null); assert.equal(cleanLanguage('FR-ca'), 'fr'); assert.equal(cleanLanguage('ja'), 'en');
});

test('a drop gives every teammate a gender, an avatar and a voice that agree', () => {
  const d = cleanDesign({ name: 'Acme', language: 'de', brief: 'x', team: [{ name: 'Anna', gender: 'female', intro: 'Hi, I am Anna.', job: 'CTO', function: 'f', personality: 'p', objectives: [] }, { name: 'Ben', gender: 'robot', job: 'CMO', function: 'f', personality: 'p', objectives: [] }] }, { url: 'https://acme.com/', host: 'acme.com' });
  assert.deepEqual(d.team.map((t) => [t.gender, t.intro]), [['female', 'Hi, I am Anna.'], [null, '']]);
  assert.equal(d.language, 'de');
  const ctx = makeCompany({ name: 'Voice Co', language: 'es', crew: [{ name: 'Ana', gender: 'female' }, { name: 'Bruno', gender: 'male' }, { name: 'Carla', gender: 'female' }] });
  const rows = new Map(agentRows(ctx.packs).map((r) => [r.id, r.gender]));
  const agents = ctx.doc.crew.filter((m) => m.role === 'agent');
  for (const m of agents) { assert.equal(rows.get(m.avatar), m.gender, `${m.name} wears an avatar of their gender`); assert.equal(m.voice.language, 'es'); }
  assert.equal(new Set(ctx.doc.crew.map((m) => m.voice.id)).size, ctx.doc.crew.length, 'the assistant and every teammate sound different');
  assert.equal(genderOf(ctx, ctx.member('dot')), 'female');
});

test('who answers: a name wins, the whole team means a few, and a room for everyone is kept', async () => {
  const ctx = makeCompany({ name: 'Room Co', crew: [{ name: 'Maya', job: 'CMO', gender: 'female' }, { name: 'Liam', job: 'CTO', gender: 'male' }, { name: 'Priya', job: 'CFO', gender: 'female' }] });
  const members = ctx.crew.filter((c) => c.role === 'agent').map((c) => c.id);
  assert.equal(nameCalled(ctx, 'Liam, how is the build?', members), 'liam');
  assert.equal(nameCalled(ctx, 'how is the build going', members), null);
  assert.deepEqual(await whoAnswers(ctx, 'Hey Priya what do we owe?', members), ['priya']);
  assert.deepEqual(await whoAnswers(ctx, 'everyone, status please', members), members);
  const room = ensureAllHands(ctx);
  assert.deepEqual(room.party.members, members); assert.ok(room.party.all_hands);
  assert.equal(ensureAllHands(ctx).thread.id, room.thread.id, 'the same room and chat every time');
});

test('streamed text is spoken sentence by sentence, and stops where the metadata starts', async () => {
  const { sentencesOf, spokenText } = await import('../engine/client/src/speechText.ts');
  let r = sentencesOf('Hello boss. We shipped v2.1 today and');
  assert.deepEqual([r.done, r.rest], [['Hello boss.'], 'We shipped v2.1 today and'], 'a decimal point is not a sentence end');
  r = sentencesOf(r.rest + ' it went well! Next', false);
  assert.deepEqual([r.done, r.rest], [['We shipped v2.1 today and it went well!'], 'Next']);
  r = sentencesOf('Next we plan the launch.\n```td\n{"mood":"happy"}\n```', false);
  assert.deepEqual([r.done, r.closed], [['Next we plan the launch.'], true], 'nothing of the metadata block is spoken');
  assert.deepEqual(sentencesOf('Last words', true).done, ['Last words']);
  assert.deepEqual(spokenText('See **this** `code` at https://x.io 🎉 and @Liam, ok.'), ['See this code at and Liam, ok.']);
});
