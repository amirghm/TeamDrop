// "Allow once" lasts for the teammate's next turn: a grant given while a turn is still running must survive that turn's end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCompany } from './helpers/company.mjs';
import { grant, consumeOnce, grantsOf } from '../engine/server/gate.mjs';

test('an allow-once given during a turn is kept for the next turn, and one given before it is used up', async () => {
  const ctx = makeCompany({ name: 'Once Co', crew: [{ name: 'Ada' }] });
  grant(ctx, { role: 'ada', capability: 'net.fetch', scope: 'before.example.com', answer: 'once' });
  await new Promise((r) => setTimeout(r, 5));
  const turnStart = Date.now();
  await new Promise((r) => setTimeout(r, 5));
  grant(ctx, { role: 'ada', capability: 'net.fetch', scope: 'during.example.com', answer: 'once' });   // answered while the turn ran
  grant(ctx, { role: 'ada', capability: 'net.fetch', scope: 'always.example.com', answer: 'always' });
  consumeOnce(ctx, 'ada', turnStart);                                                                   // the turn ends
  const left = grantsOf(ctx, 'ada').map((g) => g.scope).sort();
  assert.deepEqual(left, ['always.example.com', 'during.example.com'], 'the earlier once is used up; the later once and the always stay');
  consumeOnce(ctx, 'ada');                                                                              // no start given: every once ends
  assert.deepEqual(grantsOf(ctx, 'ada').map((g) => g.scope), ['always.example.com']);
});
