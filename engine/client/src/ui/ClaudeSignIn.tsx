// Under a "Claude Code is signed out" error in a chat: a button that signs the CLI in again (the server runs
// `claude auth login`, which opens the Anthropic sign-in page in the browser), then watches until it is signed in.
import { useEffect, useState } from 'react';
import { api } from '../api';

/** Is this error the CLI being signed out? */
export const claudeSignedOut = (message: string) => /claude auth login|signed out|failed to authenticate|oauth/i.test(message ?? '');

type State = { loggedIn?: boolean; error?: string; login?: { running?: boolean; url?: string | null; needsCode?: boolean; ok?: boolean; error?: string | null } };

export function ClaudeSignIn() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false), [code, setCode] = useState('');
  const running = !!state?.login?.running;
  // while a sign-in is open, check every two seconds whether it finished
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => { api<State>('/brains/claude/auth').then(setState).catch(() => {}); }, 2000);
    return () => clearInterval(t);
  }, [running]);
  useEffect(() => { api<State>('/brains/claude/auth').then(setState).catch(() => {}); }, []);

  const start = async () => {
    setBusy(true);
    try { const login = await api<State['login']>('/brains/claude/login', { method: 'POST' }); setState((s) => ({ ...s, login })); }
    catch (e: any) { setState((s) => ({ ...s, error: e.message })); }
    finally { setBusy(false); }
  };
  const sendCode = async () => {
    try { const login = await api<State['login']>('/brains/claude/login/code', { body: { code } }); setCode(''); setState((s) => ({ ...s, login })); }
    catch (e: any) { setState((s) => ({ ...s, error: e.message })); }
  };

  if (state?.loggedIn) return <div className="log ok">✔ Claude Code is signed in. Send your message again.</div>;
  return (
    <div className="claude-signin" style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '4px 0 8px 22px', alignItems: 'flex-start' }}>
      {!running && <button className="btn small primary" disabled={busy} onClick={start}>{busy ? 'Opening…' : 'Sign in to Claude'}</button>}
      {running && <div className="log">Finish signing in on the page that opened in your browser{state?.login?.url ? <> (or <a href={state.login.url} target="_blank" rel="noreferrer noopener">open it here</a>)</> : null}. This updates by itself.</div>}
      {running && state?.login?.needsCode && (
        <div style={{ display: 'flex', gap: 6 }}>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code from the sign-in page" aria-label="Sign-in code" />
          <button className="btn small" disabled={!code.trim()} onClick={sendCode}>Send</button>
        </div>
      )}
      {(state?.login?.error || state?.error) && !running && <div className="log err">✖ {state?.login?.error || state?.error}</div>}
    </div>
  );
}
