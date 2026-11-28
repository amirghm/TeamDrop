// Loads the repository's .env (KEY=value lines) into process.env, without overriding variables that are already set.
// Keys for partner services live there and nowhere else; .env is git-ignored.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function loadEnv(file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env')) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return 0; }
  let n = 0;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1); else v = v.replace(/\s+#.*$/, '');
    if (process.env[m[1]] === undefined && v !== '') { process.env[m[1]] = v; n++; }
  }
  return n;
}
