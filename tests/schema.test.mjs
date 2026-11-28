// Updating TeamDrop must never damage a user's data: old companies are migrated with a backup, newer ones are left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { home, makeCompany } from './helpers/company.mjs';
import { DATA_SCHEMA, migrateDoc, schemaOf, isNewer } from '../engine/server/schema.mjs';
const { migrateCompanies, listCompanies, companyCtx } = await import('../engine/server/company.mjs');

const put = (id, doc) => { const dir = path.join(home, 'companies', id); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'company.yaml'), typeof doc === 'string' ? doc : YAML.stringify(doc)); return dir; };

test('schema helpers: a company without a stamp is format 1, a higher number is newer', () => {
  assert.equal(schemaOf({}), 1); assert.equal(schemaOf({ schema: 2 }), 2); assert.equal(schemaOf({ schema: 'x' }), 1);
  assert.equal(isNewer({ schema: DATA_SCHEMA + 1 }), true); assert.equal(isNewer({ schema: DATA_SCHEMA }), false);
  const doc = { name: 'x', keep: { me: true } };
  const steps = migrateDoc(doc);
  assert.ok(steps.length >= 1 && doc.schema === DATA_SCHEMA && doc.keep.me === true, 'fields the migration does not know stay');
  assert.deepEqual(migrateDoc(doc), [], 'migrating again does nothing');
});

test('a new company is stamped with the current data format', () => {
  const ctx = makeCompany();
  assert.equal(ctx.doc.schema, DATA_SCHEMA);
});

test('an older company is migrated at start-up, with a backup of what it was', () => {
  const original = '# my own comment\nname: Old Tea\nabout: from before 0.3.0\nfavourite_field: kept\ncrew:\n  - id: dot\n    role: companion\n    name: Dot\n';
  const dir = put('old-tea', original);
  const result = migrateCompanies().find((r) => r.id === 'old-tea');
  assert.equal(result.status, 'migrated'); assert.equal(result.from, 1); assert.equal(result.to, DATA_SCHEMA);
  assert.equal(fs.readFileSync(result.backup, 'utf8'), original, 'the backup is the file exactly as it was');
  assert.ok(result.backup.startsWith(path.join(dir, 'backups')));
  const now = YAML.parse(fs.readFileSync(path.join(dir, 'company.yaml'), 'utf8'));
  assert.equal(now.schema, DATA_SCHEMA); assert.equal(now.favourite_field, 'kept'); assert.equal(now.name, 'Old Tea');
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.tmp-')).length, 0, 'no temporary files are left');
  assert.equal(migrateCompanies().find((r) => r.id === 'old-tea'), undefined, 'a second start-up changes nothing');
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 1);
});

test('a company from a newer TeamDrop is never opened or changed', () => {
  const text = `name: From The Future\nschema: ${DATA_SCHEMA + 5}\nnew_thing: 1\ncrew: []\n`;
  const dir = put('future', text);
  const r = migrateCompanies().find((x) => x.id === 'future');
  assert.equal(r.status, 'newer');
  assert.equal(fs.readFileSync(path.join(dir, 'company.yaml'), 'utf8'), text, 'byte for byte the same');
  assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
  assert.equal(listCompanies().find((v) => v.id === 'future').newer, true);
  assert.throws(() => companyCtx('future', { fresh: true }), (e) => e.status === 409 && /newer TeamDrop/.test(e.message));
});

test('a company copied in while the app runs is migrated when it is opened', () => {
  put('copied-in', 'name: Copied\ncrew: []\n');
  const ctx = companyCtx('copied-in', { fresh: true });
  assert.equal(ctx.doc.schema, DATA_SCHEMA);
  assert.ok(fs.existsSync(path.join(home, 'companies', 'copied-in', 'backups')));
});
