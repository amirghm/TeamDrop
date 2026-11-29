// Where a brand's colors come from: brand-named CSS variables and the measured pixels of the logo, not how often a hex appears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePng } from '../tools/lib/pngcodec.mjs';

const { cssBrandVars, logoPalette } = await import('../engine/server/site.mjs');

test('brand-named CSS variables count, status and surface colors do not', () => {
  const css = ':root{--brand-main:#ff0033;--color-primary:rgb(10, 80, 200);--color-success:#2ba640;--surface-bg:#f0f0ff;--accent:#808080}';
  assert.deepEqual(cssBrandVars(css), [{ name: 'brand-main', hex: '#ff0033' }, { name: 'color-primary', hex: '#0a50c8' }]);
});

test('the logo palette is measured from the pixels: the big saturated colors, no transparency, no greys', () => {
  const w = 20, h = 20, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, red = x < 12, grey = x >= 18;
    data.set(grey ? [128, 128, 128, 255] : red ? [255, 0, 0, 255] : [0, 40, 255, 255], i);
    if (y === 0) data[i + 3] = 0;                                              // a transparent row
  }
  const palette = logoPalette(encodePng({ width: w, height: h, data }).toString('base64'));
  assert.equal(palette[0].hex, '#ff0000');
  assert.ok(palette.some((c) => c.hex === '#0028ff'));
  assert.ok(!palette.some((c) => c.hex === '#808080'), 'greys are left out');
  assert.deepEqual(logoPalette('not a png'), [], 'an unreadable logo gives nothing, not an error');
});
