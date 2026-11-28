#!/usr/bin/env node
// Save the part of Gradium's public voice catalog TeamDrop picks teammates' voices from, so a company can be created with no
// network and the picks are stable: node tools/voices-snapshot.mjs  (needs GRADIUM_API_KEY in .env)
import fs from 'node:fs';
import '../engine/server/env-init.mjs';

const KEY = process.env.GRADIUM_API_KEY;
if (!KEY) { console.error('add GRADIUM_API_KEY to .env'); process.exit(1); }
const all = [];
for (let skip = 0; ; skip += 100) {
  const r = await fetch(`https://api.gradium.ai/api/voices/?include_catalog=true&limit=100&skip=${skip}`, { headers: { 'x-api-key': KEY } });
  if (!r.ok) throw new Error(`Gradium answered ${r.status}`);
  const page = await r.json(); if (!page.length) break; all.push(...page);
}
const tag = (v, cat) => (v.tags ?? []).filter((t) => t.category === cat).map((t) => t.value);
const LANGS = new Set(['en', 'fr', 'de', 'es', 'pt']);
const voices = all.filter((v) => v.is_catalog && LANGS.has(v.language) && /^(male|female)$/i.test(v.gender ?? ''))
  .map((v) => ({ id: v.uid, name: v.name, gender: v.gender.toLowerCase(), language: v.language, locale: v.locale, age: String(v.age ?? '').toLowerCase(), rank: v.rank ?? 99, uses: tag(v, 'use-case'), emotion: tag(v, 'emotion'), about: String(v.description ?? '').slice(0, 90) }))
  .filter((v) => v.uses.some((u) => /^(Conversational|Customer Service)$/.test(u)))        // voices for talking with people, not characters or ads
  .sort((a, b) => a.rank - b.rank);
const kept = [], seen = {};
for (const v of voices) { const k = `${v.language}/${v.gender}`; seen[k] = (seen[k] ?? 0) + 1; if (seen[k] <= 24) kept.push(v); }     // the 24 best of each language and gender
fs.writeFileSync(new URL('../engine/server/voice-catalog.json', import.meta.url), JSON.stringify({ saved: new Date().toISOString().slice(0, 10), voices: kept }) + '\n');
const count = {}; for (const v of kept) count[`${v.language}/${v.gender}`] = (count[`${v.language}/${v.gender}`] ?? 0) + 1;
console.log(kept.length, 'voices kept of', voices.length, count);
