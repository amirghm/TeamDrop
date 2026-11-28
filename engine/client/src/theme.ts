// The interface wears the company's palette (theme.yaml > palette). Before a company is open the CSS defaults apply.
const KEYS = ['ink', 'parchment', 'gold', 'lapis', 'turquoise', 'clay', 'danger'];
export const BODY_FONT = 'Lexend';

export function applyUiTheme(palette?: Record<string, string> | null) {
  const root = document.documentElement.style;
  for (const k of KEYS) { if (palette?.[k]) root.setProperty(`--${k}`, palette[k]); else root.removeProperty(`--${k}`); }
}
export const resetUiTheme = () => applyUiTheme(null);

// ---- the interface in the company's brand colors ----
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
function toHsl(h: string): [number, number, number] {
  const [r, g, b] = hex(h), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hue * 60 + 360) % 360, s, l];
}
function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * The UI palette (theme.yaml keys) from a company's brand colors: the main color becomes the accent of buttons and highlights
 * (kept light enough for the dark text on them), the second the secondary accent, the panels and the dark ink take the main
 * hue, so the whole interface reads as that brand. With no usable color the theme's own palette stays.
 */
export function brandPalette(colors: string[] | undefined, base?: Record<string, string> | null): Record<string, string> | null {
  const list = (colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map(toHsl);
  if (!list.length) return base ?? null;
  const vivid = list.filter(([, s]) => s > 0.2);
  const [h1, s1] = vivid[0] ?? list[0], second = vivid.find(([h]) => Math.abs(((h - h1 + 540) % 360) - 180) < 150) ?? vivid[1] ?? [(h1 + 150) % 360, s1, 0.5];
  const sat = clamp(s1, 0.35, 0.85);
  return {
    ...(base ?? {}),
    ink: fromHsl(h1, clamp(s1 * 0.5, 0.15, 0.4), 0.11),
    parchment: fromHsl(h1, clamp(s1 * 0.55, 0.2, 0.5), 0.88),
    gold: fromHsl(h1, sat, 0.62),
    turquoise: fromHsl(second[0], clamp(second[1], 0.35, 0.8), 0.52),
    lapis: fromHsl(second[0], clamp(second[1] * 0.8, 0.3, 0.7), 0.36),
    clay: fromHsl(h1, clamp(s1, 0.3, 0.7), 0.42),
  };
}
