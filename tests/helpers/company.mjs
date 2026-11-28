// A throwaway TeamDrop home for tests, and a helper to found a company in it. Import this BEFORE any engine module:
// the engine reads TEAMDROP_HOME when it loads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const home = (process.env.TEAMDROP_HOME ??= fs.mkdtempSync(path.join(os.tmpdir(), 'td-test-')));
process.on('exit', () => { try { if (home.startsWith(os.tmpdir())) fs.rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ } });
const W = await import('../../engine/server/company.mjs');

/** Found a company (blank, no brain by default) and return its context. `crew`: [{ name, job, function, brain }]. */
export function makeCompany(input = {}) {
  const { id } = W.createCompany({ name: 'Lantern Tea', about: 'A small tea shop', template: 'blank', brain: { provider: 'none' }, ...input });
  return W.companyCtx(id, { fresh: true });
}
export const { companyCtx, saveCompany } = W;
