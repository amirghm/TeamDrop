// Brand grading: recolor office art toward a company's brand colors, so the office feels like the brand's own.
// Works in OKLab: lightness is kept (the art keeps its shading and detail); the hue of colored pixels turns toward the
// brand's hue, more where the pixel is more colorful, and greys stay grey. How far it turns depends on where the pixel is:
// a region list (in pixels) says which brand color and how strongly, so the meeting room carpet can wear the main brand
// color, the lounge the second one, and floors and walls only a hint.
const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toSrgb = (c) => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(v * 255))); };
const LIN = new Float64Array(256).map((_, i) => toLin(i));

export function rgbToOklab(r, g, b) {
  const lr = LIN[r], lg = LIN[g], lb = LIN[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function oklabToRgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** A brand color as a target: its hue, and how colorful it is. Grey brand colors give no hue to turn toward. */
export function target(hex) {
  const [, a, b] = rgbToOklab(...hexRgb(hex));
  const chroma = Math.hypot(a, b);
  return chroma < 0.03 ? null : { a: a / chroma, b: b / chroma, chroma };
}

/**
 * Grade an image in place. `img` = { width, height, data (RGBA) }. `regions` = [{ x, y, w, h, color, strength }] in pixels,
 * later ones win; `base` = { color, strength } for everything else. `color` is a #rrggbb.
 */
export function gradeImage(img, { base = null, regions = [] } = {}) {
  const { width, height, data } = img;
  const pick = new Int16Array(width * height).fill(-1);
  regions.forEach((r, i) => { for (let y = Math.max(0, r.y); y < Math.min(height, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(width, r.x + r.w); x++) pick[y * width + x] = i; });
  const tRegions = regions.map((r) => ({ t: r.color ? target(r.color) : null, s: r.strength ?? 0.5, leaves: !!r.leaves })), tBase = { t: base?.color ? target(base.color) : null, s: base?.strength ?? 0, leaves: !!base?.leaves };
  const cache = new Map();
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    if (data[i + 3] === 0) continue;
    const g = pick[p] >= 0 ? tRegions[pick[p]] : tBase;
    if (!g.t || g.s <= 0) continue;
    const key = (pick[p] + 1) * 16777216 + (data[i] << 16 | data[i + 1] << 8 | data[i + 2]);
    let out = cache.get(key);
    if (!out) {
      const [L, a, b] = rgbToOklab(data[i], data[i + 1], data[i + 2]);
      const c = Math.hypot(a, b);
      // greys and near-greys keep their color; so do leaves (plants stay green whatever the brand)
      const hue = Math.atan2(b, a) * 180 / Math.PI, leafy = hue > 105 && hue < 175 && c > 0.05;
      const w = g.s * Math.min(1, c / 0.06) * (leafy && !g.leaves ? 0.1 : 1);
      // turn the pixel's hue toward the brand hue, keeping its own colorfulness (nudged a little toward the brand's)
      const ua = c ? a / c : 0, ub = c ? b / c : 0;
      let na = ua + (g.t.a - ua) * w, nb = ub + (g.t.b - ub) * w;
      const n = Math.hypot(na, nb) || 1; na /= n; nb /= n;
      const nc = c + (g.t.chroma - c) * w * 0.35;
      out = oklabToRgb(L, na * nc, nb * nc);
      cache.set(key, out);
    }
    data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2];
  }
  return img;
}
