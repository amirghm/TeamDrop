// What a teammate's monitors show: their work live. Painted on canvases the office puts on each desk's screens (tiny: it reads
// as activity, colours and motion) and, when the CEO clicks a desk, on one big readable "peek" screen.
//   - a terminal: the steps of the turn (what it reads, edits, runs, searches) and the text it is writing;
//   - an editor: the file it is changing, with the new code;
//   - a browser: the page it is on (the frames the browser sends);
//   - idle: a screensaver in the brand colour.

export type ScreenLine = { k: string; text: string; status?: string };
export type ScreenFeed = { working: boolean; lines: ScreenLine[]; file: { path: string; code: string } | null; writing: string };
export type BrowserView = { image: HTMLImageElement; url: string; title: string; active: boolean } | null;
export type View = 'terminal' | 'editor' | 'browser' | 'idle';

const MONO = 'ui-monospace, Menlo, Consolas, monospace';
const KIND: Record<string, string> = { read: '#7cc4ff', edit: '#8ee08a', write: '#8ee08a', run: '#ffc66d', search: '#c9a2ff', browse: '#6fe3d8', think: '#7d8291', text: '#e8e6e3', plan: '#f2b8d0', error: '#ff7b72' };
const ICON: Record<string, string> = { read: '▸', edit: '✎', write: '✎', run: '$', search: '⌕', browse: '◎', plan: '☐' };

/** The steps of a live turn (the store's `live[thread].steps`) as screen lines, the file being edited and the text being written. */
export function feedOf(steps: any[] = [], working = false): ScreenFeed {
  const lines: ScreenLine[] = [];
  let file: ScreenFeed['file'] = null, writing = '';
  for (const s of steps.slice(-30)) {
    if (s.t === 'tool') {
      const k = /read|view|open|cat/i.test(s.kind ?? s.name) ? 'read' : /edit|write|patch/i.test(s.kind ?? s.name) ? 'edit' : /bash|run|command|exec|test/i.test(s.kind ?? s.name) ? 'run' : /grep|glob|search|find/i.test(s.kind ?? s.name) ? 'search' : /browse|navigate|click|page/i.test(s.kind ?? s.name) ? 'browse' : 'read';
      lines.push({ k: s.status === 'error' ? 'error' : k, text: `${ICON[k] ?? '▸'} ${s.name ?? ''} ${String(s.target ?? '').slice(0, 120)}`, status: s.status });
      const d = s.detail;
      if (d?.edits?.length) file = { path: String(s.target ?? ''), code: String(d.edits[d.edits.length - 1].new ?? '') };
      else if (typeof d?.write === 'string') file = { path: String(s.target ?? ''), code: d.write };
      if (s.status === 'ok' && typeof s.output === 'string' && k === 'run') for (const l of s.output.split('\n').filter(Boolean).slice(-3)) lines.push({ k: 'think', text: '  ' + l.slice(0, 120) });
    } else if (s.t === 'text') { writing = String(s.text ?? ''); for (const l of writing.slice(-500).split('\n').filter(Boolean).slice(-4)) lines.push({ k: 'text', text: l }); }
    else if (s.t === 'thinking') lines.push({ k: 'think', text: '… ' + String(s.text ?? '').slice(-100).replace(/\s+/g, ' ') });
    else if (s.t === 'plan') for (const it of (s.items ?? []).slice(0, 6)) lines.push({ k: 'plan', text: `${it.status === 'completed' ? '☑' : '☐'} ${it.text}` });
  }
  return { working, lines: lines.slice(-40), file, writing };
}

/** Which view a screen shows: `slot` 0 is the left monitor, 1 the right (a desk with one screen shows the most telling one). */
export function viewFor(feed: ScreenFeed | undefined, browser: BrowserView, slot: number, screens: number): View {
  if (browser?.active && (slot === 1 || screens === 1)) return 'browser';
  if (!feed?.working) return 'idle';
  if (slot === 1 && (feed.file || feed.writing)) return 'editor';
  return 'terminal';
}

const wrap = (ctx: CanvasRenderingContext2D, text: string, width: number) => {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (ctx.measureText(line + word).width > width && line) { out.push(line); line = word.trimStart(); } else line += word;
    }
    out.push(line);
  }
  return out;
};

const logos = new WeakMap<HTMLImageElement, HTMLCanvasElement>();
/**
 * The logo as the screensaver shows it: no white background of its own (white around it, reached from the edges, is cleared),
 * and a plain dark mark becomes white so it still shows on the dark screen.
 */
export function screenLogo(img: HTMLImageElement): HTMLCanvasElement {
  const hit = logos.get(img); if (hit) return hit;
  const k = Math.min(1, 160 / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(img, 0, 0, w, h);
  try {
    const im = ctx.getImageData(0, 0, w, h), d = im.data, near = (i: number) => d[i + 3] < 60 || (d[i + 3] > 200 && d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225);      // transparent or white: the way in from the edges runs through both
    const seen = new Uint8Array(w * h), stack: number[] = [];
    const push = (x: number, y: number) => { if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || !near((y * w + x) * 4)) return; seen[y * w + x] = 1; stack.push(y * w + x); };
    for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); } for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
    while (stack.length) { const p = stack.pop()!, x = p % w, y = (p - x) / w; d[p * 4 + 3] = 0; push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
    // a plain dark mark (no light parts in it) would vanish on the dark screen: it turns white. A logo with its own light parts is left as it is.
    let sum = 0, n = 0, light = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40) { const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; sum += l; n++; if (l > 0.7) light++; }
    if (n && sum / n < 0.4 && light < n * 0.02) for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = 255; }
    ctx.putImageData(im, 0, 0);
  } catch { /* a logo the canvas cannot read stays as it is */ }
  logos.set(img, c); return c;
}

/** Paint one screen. `t` (ms) animates the cursor and the screensaver; `big` is the readable peek. */
export function paintScreen(ctx: CanvasRenderingContext2D, w: number, h: number, view: View, feed: ScreenFeed | undefined, browser: BrowserView, opts: { t: number; brand: string; initial: string; big?: boolean; logo?: HTMLImageElement | null; slot?: number }) {
  const { t, brand, big } = opts, pad = big ? 14 : 3, fs = big ? 13 : Math.max(5, Math.round(h / 9)), lh = Math.round(fs * 1.35);
  ctx.save(); ctx.clearRect(0, 0, w, h);
  if (view === 'browser' && browser) {
    ctx.fillStyle = '#f4f4f6'; ctx.fillRect(0, 0, w, h);
    const bar = big ? 26 : Math.max(4, Math.round(h * 0.12));
    const k = Math.max(w / browser.image.width, (h - bar) / browser.image.height);
    ctx.drawImage(browser.image, 0, bar, browser.image.width * k, browser.image.height * k);
    ctx.fillStyle = '#dfe1e6'; ctx.fillRect(0, 0, w, bar);
    if (big) { ctx.fillStyle = '#fff'; ctx.fillRect(10, 5, w - 20, bar - 10); ctx.fillStyle = '#333'; ctx.font = `12px ${MONO}`; ctx.textBaseline = 'middle'; ctx.fillText(browser.url.slice(0, 80), 16, bar / 2); }
  } else if (view === 'idle') {
    // the screensaver: the brand colour, softly moving, with the company's logo (its initial, until the logo is there) drifting
    // across; each monitor of a desk drifts on its own path (`slot`), so two screens never show the same picture
    const g = ctx.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#11131a'); g.addColorStop(1, brand);
    ctx.globalAlpha = 0.55 + 0.15 * Math.sin(t / 1800); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
    const ph = (opts.slot ?? 0) * 2.4, cx = w / 2 + Math.sin(t / 2300 + ph) * w * 0.2, cy = h / 2 + Math.cos(t / 3100 + ph * 1.3) * h * 0.13;
    const logo = opts.logo && opts.logo.width ? screenLogo(opts.logo) : null;
    if (logo) {
      const side = h * 0.34, k = side / Math.max(logo.width, logo.height), lw = logo.width * k, lh = logo.height * k;
      ctx.drawImage(logo, cx - lw / 2, cy - lh / 2, lw, lh);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = `bold ${Math.round(h * 0.38)}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(opts.initial, cx, cy);
    }
  } else if (view === 'editor' && feed) {
    ctx.fillStyle = '#1e1f26'; ctx.fillRect(0, 0, w, h);
    const tab = big ? 24 : Math.max(4, Math.round(h * 0.14));
    ctx.fillStyle = '#2b2d36'; ctx.fillRect(0, 0, w, tab);
    ctx.font = `${fs}px ${MONO}`; ctx.textBaseline = 'top';
    if (big) { ctx.fillStyle = '#c9ccd6'; ctx.fillText(feed.file ? feed.file.path.split('/').slice(-2).join('/') : 'reply.md', pad, 5); }
    const code = feed.file?.code ?? feed.writing, gutter = big ? 34 : 6;
    const lines = (feed.file ? code.split('\n') : wrap(ctx, code, w - gutter - pad)).slice(-Math.floor((h - tab - pad) / lh));
    lines.forEach((l, i) => {
      const y = tab + pad / 2 + i * lh;
      if (big) { ctx.fillStyle = '#5b5f6b'; ctx.fillText(String(i + 1).padStart(3), 4, y); }
      // a little colour, like syntax highlighting
      ctx.fillStyle = /^\s*(\/\/|#)/.test(l) ? '#6b7280' : /\b(function|const|let|return|import|export|if|for|class|def)\b/.test(l) ? '#c9a2ff' : /["'`]/.test(l) ? '#a5d6a7' : '#e3e3e8';
      if (big) ctx.fillText(l.slice(0, 200), gutter, y); else ctx.fillRect(gutter, y + lh * 0.3, Math.min(w - gutter - 2, ctx.measureText(l.trimEnd()).width), Math.max(1, fs * 0.5));
    });
    if (Math.floor(t / 500) % 2) { const y = tab + pad / 2 + Math.min(lines.length, Math.floor((h - tab - pad) / lh)) * lh - lh; ctx.fillStyle = '#e8e6e3'; ctx.fillRect(gutter + Math.min(w - gutter - 8, ctx.measureText(lines[lines.length - 1] ?? '').width) + 2, y, Math.max(1, fs * 0.5), fs); }
  } else {
    // the terminal: newest lines at the bottom, a blinking cursor
    ctx.fillStyle = '#121419'; ctx.fillRect(0, 0, w, h);
    ctx.font = `${fs}px ${MONO}`; ctx.textBaseline = 'top';
    const width = w - 2 * pad, rows: ScreenLine[] = [];
    for (const l of feed?.lines ?? []) for (const part of big ? wrap(ctx, l.text, width) : [l.text]) rows.push({ k: l.k, text: part, status: l.status });
    const fit = rows.slice(-Math.floor((h - pad) / lh));
    fit.forEach((l, i) => {
      const y = pad + i * lh;
      ctx.fillStyle = KIND[l.k] ?? '#e8e6e3';
      if (big) ctx.fillText(l.text, pad, y); else ctx.fillRect(pad, y + lh * 0.3, Math.min(width, ctx.measureText(l.text).width), Math.max(1, fs * 0.5));
      if (big && l.status === 'running') { ctx.fillStyle = '#ffc66d'; ctx.fillText('…', pad + ctx.measureText(l.text).width + 4, y); }
    });
    if (Math.floor(t / 500) % 2) { ctx.fillStyle = '#8ee08a'; ctx.fillRect(pad, pad + fit.length * lh, Math.max(2, fs * 0.6), fs); }
  }
  ctx.restore();
}
