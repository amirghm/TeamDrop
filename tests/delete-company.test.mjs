// Closing a company for good: everything TeamDrop keeps for it goes, the folders it worked in stay, other companies are untouched.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { makeCompany } from './helpers/company.mjs';

const { deleteCompany, listCompanies, companyCtx } = await import('../engine/server/company.mjs');

test('deleting a company removes its data and nothing else', () => {
  const a = makeCompany({ name: 'Doomed Co' }), b = makeCompany({ name: 'Safe Co' });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'td-work-')); fs.writeFileSync(path.join(work, 'keep.txt'), 'mine');
  fs.writeFileSync(path.join(a.dir, 'provider-keys.json'), '{"X":"secret"}');
  deleteCompany(a.id);
  assert.equal(fs.existsSync(a.dir), false, 'its folder is gone, keys and all');
  assert.ok(!listCompanies().some((c) => c.id === a.id));
  assert.throws(() => companyCtx(a.id), /not found/);
  assert.ok(listCompanies().some((c) => c.id === b.id), 'other companies stay');
  assert.equal(fs.readFileSync(path.join(work, 'keep.txt'), 'utf8'), 'mine', 'the CEO\'s own folders stay');
  assert.throws(() => deleteCompany('../' + b.id), /bad company id|not found/);
  assert.ok(fs.existsSync(b.dir));
});
