// Finding a site's logo: icons first (the biggest apple-touch-icon, then PNG icons, then .ico), an .ico read as PNG, no SVG.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePng, decodePng } from '../tools/lib/pngcodec.mjs';

const { icoToPng, isIco } = await import('../engine/server/ico.mjs');
const { logoCandidates } = await import('../engine/server/site.mjs');

function icoWith(entries) {                                    // entries: [{ w, h, body }]
  const head = Buffer.alloc(6 + entries.length * 16); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach((e, i) => { const at = 6 + i * 16; head[at] = e.w; head[at + 1] = e.h; head.writeUInt32LE(e.body.length, at + 8); head.writeUInt32LE(offset, at + 12); offset += e.body.length; });
  return Buffer.concat([head, ...entries.map((e) => e.body)]);
}
function bmp32(w, h, [r, g, b]) {                              // a 32-bit icon bitmap: header, bottom-up BGRA pixels, 1-bit mask
  const header = Buffer.alloc(40); header.writeUInt32LE(40, 0); header.writeInt32LE(w, 4); header.writeInt32LE(h * 2, 8); header.writeUInt16LE(1, 12); header.writeUInt16LE(32, 14);
  const px = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) px.set([b, g, r, 255], i * 4);
  return Buffer.concat([header, px, Buffer.alloc((((w + 31) >> 5) << 2) * h)]);
}

test('an .ico gives its biggest picture as PNG: a PNG inside, or an old-style bitmap', () => {
  const small = encodePng({ width: 2, height: 2, data: Buffer.alloc(16, 255) });
  const big = encodePng({ width: 4, height: 4, data: Buffer.alloc(64, 200) });
  const png = icoToPng(icoWith([{ w: 2, h: 2, body: small }, { w: 4, h: 4, body: big }]));
  assert.equal(decodePng(png).width, 4, 'the biggest');
  const fromBmp = decodePng(icoToPng(icoWith([{ w: 16, h: 16, body: bmp32(16, 16, [255, 0, 0]) }])));
  assert.equal(fromBmp.width, 16); assert.deepEqual([...fromBmp.data.subarray(0, 4)], [255, 0, 0, 255]);
  assert.equal(isIco(Buffer.from('not an icon at all, just text')), false);
  assert.equal(icoToPng(Buffer.from('garbage garbage garbage garbage')), null);
});

test('logo candidates: apple-touch-icon first, then PNG icons, then .ico, then what the page names, then well-known files; never SVG', () => {
  const abs = (h) => (h ? new URL(h, 'https://x.com/').href : null);
  const links = [
    { rel: 'icon', href: '/favicon.ico', sizes: '', type: '' }, { rel: 'icon', href: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    { rel: 'icon', href: '/32.png', sizes: '32x32', type: 'image/png' }, { rel: 'apple-touch-icon', href: '/180.png', sizes: '180x180', type: '' },
    { rel: 'mask-icon', href: '/mask.svg', sizes: '', type: '' },
  ];
  const html = '<script type="application/ld+json">{"@type":"Organization","logo":"https://x.com/logo.png"}</script>';
  const list = logoCandidates({ html, links, meta: { 'og:logo': 'https://x.com/og.png' }, abs, origin: 'https://x.com' });
  assert.deepEqual(list.slice(0, 3), ['https://x.com/180.png', 'https://x.com/32.png', 'https://x.com/favicon.ico']);
  assert.ok(list.includes('https://x.com/og.png') && list.includes('https://x.com/logo.png') && list.includes('https://x.com/apple-touch-icon.png'));
  assert.ok(!list.some((u) => /svg/.test(u)));
});
