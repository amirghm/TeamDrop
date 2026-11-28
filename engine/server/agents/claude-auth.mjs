// Signing Claude Code in from TeamDrop: when a teammate's turn fails because the `claude` CLI is signed out, the chat
// offers a "Sign in" button. It runs `claude auth login` here (which opens the Anthropic sign-in page in the browser and
// finishes by itself), hands the page's link to the client in case no browser opened, passes on a code if the CLI asks for
// one, and reports `claude auth status` until the CLI is signed in. Nothing here sees or stores a password or a token:
// the CLI and the browser do the signing in.
import { execFile } from 'node:child_process';
import spawn from 'cross-spawn';
import { cleanEnv } from './drivers/proc.mjs';

const LOGIN_MS = 10 * 60_000;
let login = null;      // the sign-in in progress: { child, url, needsCode, output, done, ok, error, started }

/** Is the CLI signed in? { loggedIn, method, email } (an error when the CLI is not installed). */
export function claudeAuthStatus({ bin = 'claude' } = {}) {
  return new Promise((resolve) => {
    execFile(bin, ['auth', 'status', '--json'], { env: cleanEnv(), timeout: 15_000 }, (err, stdout) => {
      try {
        const s = JSON.parse(stdout);
        resolve({ loggedIn: !!s.loggedIn, method: s.authMethod ?? null, email: s.email ?? s.account?.email ?? null });
      } catch { resolve({ loggedIn: false, error: err?.code === 'ENOENT' ? 'Claude Code is not installed' : 'could not read the sign-in status' }); }
    });
  });
}

const view = () => login && { running: !login.done, url: login.url, needsCode: login.needsCode, ok: login.ok, error: login.error };

/** Start `claude auth login` (once: a second call returns the one in progress). */
export function startClaudeLogin({ bin = 'claude' } = {}) {
  if (login && !login.done) return view();
  const child = spawn(bin, ['auth', 'login'], { env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  login = { child, url: null, needsCode: false, output: '', done: false, ok: false, error: null, started: Date.now() };
  const me = login;
  const read = (d) => {
    me.output = (me.output + String(d)).slice(-4000);
    me.url ??= /https:\/\/[^\s"'<>]+/.exec(me.output)?.[0] ?? null;
    if (/paste|enter (the )?code|authorization code/i.test(me.output)) me.needsCode = true;
  };
  child.stdout.on('data', read); child.stderr.on('data', read);
  child.stdin.on('error', () => {});
  const timer = setTimeout(() => child.kill('SIGTERM'), LOGIN_MS);
  child.on('error', (e) => { me.done = true; me.error = e.code === 'ENOENT' ? 'Claude Code is not installed' : e.message; clearTimeout(timer); });
  child.on('close', (code) => {
    clearTimeout(timer); me.done = true; me.ok = code === 0;
    if (code !== 0 && !me.error) me.error = me.output.trim().split('\n').slice(-2).join(' ').replace(/https:\/\/\S+/g, '').trim().slice(0, 200) || 'the sign-in did not finish';
  });
  return view();
}

/** A code the sign-in page showed, for a CLI that asks for it to be pasted. */
export function sendClaudeLoginCode(code) {
  const c = String(code ?? '').trim();
  if (!login || login.done || !c || c.length > 400 || /\s/.test(c)) return false;
  login.child.stdin.write(c + '\n');
  return true;
}

export const claudeLoginState = () => view() ?? { running: false };
