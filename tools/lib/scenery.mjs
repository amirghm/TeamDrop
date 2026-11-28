// Seeded interior office planner. Pure functions: (scenery pack, seed, mood, biome, homes) -> an interior office plan.
// Desks are placed right next to each other in neat horizontal rows, with no outdoor paths, and the interior office
// room expands automatically as more agents join the team.
import { decorate } from './decor.mjs';

export function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (const ch of String(str)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export function rngFrom(seed) {
  let a = hashStr(seed) || 1;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const tileRoll = (seedHash, x, y, salt = 0) => { let h = (seedHash ^ Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt + 1, 2246822519)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (t) => t * t * (3 - 2 * t);
function valueNoise(seedHash, x, y, salt = 0) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = smooth(x - x0), fy = smooth(y - y0);
  const a = tileRoll(seedHash, x0, y0, salt), b = tileRoll(seedHash, x0 + 1, y0, salt), c = tileRoll(seedHash, x0, y0 + 1, salt), d = tileRoll(seedHash, x0 + 1, y0 + 1, salt);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

const WORDS = ['amber', 'bramble', 'cinder', 'dune', 'ember', 'fable', 'glade', 'harbor', 'iris', 'juniper', 'kelp', 'lumen', 'moss', 'nova', 'onyx', 'pebble', 'quill', 'reed', 'saffron', 'thistle', 'umber', 'violet', 'willow', 'yarrow', 'zephyr'];
export function newSeed(rand = Math.random) {
  return `${WORDS[Math.floor(rand() * WORDS.length)]}-${String(Math.floor(rand() * 9000) + 1000)}`;
}

export function guessMood(defs, text) {
  const words = new Set(String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []);
  let best = null, score = 0;
  for (const [id, m] of Object.entries(defs.moods ?? {})) {
    const s = (m.keywords ?? []).reduce((n, k) => n + (words.has(k) ? 1 : 0), 0);
    if (s > score) { best = id; score = s; }
  }
  return best;
}

export function resolveWorld(defs, { seed, mood, biome, layout }) {
  const moods = Object.keys(defs.moods ?? {}), r = rngFrom(`${seed}:world`);
  const m = defs.moods?.[mood] ? mood : moods[Math.floor(r() * moods.length)];
  const md = defs.moods[m];
  const b = defs.biomes?.[biome] ? biome : md.biomes[Math.floor(r() * md.biomes.length)];
  const lay = (defs.layouts ?? []).includes(layout) ? layout : md.layouts[Math.floor(r() * md.layouts.length)];
  return { seed: String(seed), mood: m, biome: b, layout: lay };
}

/**
 * Desks are placed right next to each other in ordered horizontal office rows around the central Meeting Room:
 * Row 0 (desks 0..3): right above the Meeting Room, side by side (step dx = 6 tiles)
 * Row 1 (desks 4..7): right below the Meeting Room, side by side
 * Row 2 (desks 8..11): second upper desk row
 * Row 3 (desks 12..15): second lower desk row
 */
function deskSlots(defs, seed, cx, cy, W, H, used = 0) {
  const n = defs.home_slots ?? 16;
  const shiftX = (hashStr(seed) % 3) - 1;
  const dx = 6;
  const rowYs = [cy - 4, cy + 8, cy - 11, cy + 15];
  const out = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / 4) % rowYs.length;
    const col = i % 4;
    // Center the active desks in a row when fewer than 4 desks are in that row
    const inThisRow = used > row * 4 ? Math.min(4, Math.max(1, used - row * 4)) : 4;
    const off = (col - (inThisRow - 1) / 2) * dx;
    const x = Math.max(5, Math.min(W - 6, Math.round(cx + off + shiftX)));
    const y = Math.max(5, Math.min(H - 6, rowYs[row]));
    out.push({ x, y });
  }
  return out;
}

export function planScenery(defs, opts) {
  const { w: W, h: H } = defs.size ?? { w: 64, h: 44 };
  const world = resolveWorld(defs, opts);
  const mood = defs.moods[world.mood], biome = defs.biomes[world.biome];
  const used = Math.max(0, Math.min(opts.homes ?? 0, defs.home_slots ?? 16));
  const sh = hashStr(world.seed);
  const cx = W >> 1, cy = H >> 1;

  // Start with exterior dark background ('V'), then carve out the interior office room based on agent count!
  const grid = Array.from({ length: H }, () => Array(W).fill('V'));
  const set = (x, y, c) => { if (x >= 0 && y >= 0 && x < W && y < H) grid[y][x] = c; };
  const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? grid[y][x] : 'V');
  const isGround = (c) => c >= '0' && c <= '3';

  const slots = deskSlots(defs, world.seed, cx, cy, W, H, used);
  const activeDesks = slots.slice(0, Math.max(1, used));

  // The interior office room expands dynamically based on the active desks (`used`)!
  const minX = Math.max(2, Math.min(cx - 13, ...activeDesks.map((s) => s.x - 5)));
  const maxX = Math.min(W - 3, Math.max(cx + 13, ...activeDesks.map((s) => s.x + 5)));
  const minY = Math.max(2, Math.min(cy - 10, ...activeDesks.map((s) => s.y - 6)));
  const maxY = Math.min(H - 3, Math.max(cy + 8, ...activeDesks.map((s) => s.y + 5)));

  // Fill the interior office room with warm wood parquet flooring ('0'..'3') and an interior wall border ('W')
  for (let y = minY - 1; y <= maxY + 1; y++) {
    for (let x = minX - 1; x <= maxX + 1; x++) {
      if (x === minX - 1 || x === maxX + 1 || y === minY - 1 || y === maxY + 1) {
        set(x, y, 'W');
      } else {
        const v = tileRoll(sh, x, y, 1);
        set(x, y, v < 0.62 ? '0' : v < 0.82 ? '1' : v < 0.94 ? '2' : '3');
      }
    }
  }

  // Central Meeting Room zone ('P'): clean rectangular carpet/terrazzo zone in the middle of the office, with a wood walkway above it
  for (let y = 0; y <= 4; y++) {
    for (let x = -5; x <= 5; x++) {
      set(cx + x, cy + y, 'P');
    }
  }

  const doors = slots.map((s) => ({ x: s.x, y: s.y + 2 }));

  // Interior office props (plants, bookshelves, coffee bar, water cooler, whiteboards, sofas) placed around the perimeter of the active office
  const zone = [{ x: cx, y: cy + 2, rx: 7, ry: 4.5 }, ...slots.slice(0, used).map((s) => ({ x: s.x, y: s.y - 1, rx: 4, ry: 4.5 }))];
  const inZone = (x, y) => zone.some((z) => Math.abs(x - z.x) <= z.rx && y >= z.y - z.ry && y <= z.y + z.ry + 1.5);
  const weights = Object.entries(biome.props ?? {}).filter(([id]) => defs.props?.[id]);
  const totalW = weights.reduce((n, [, v]) => n + v, 0) || 1;
  const pick = (u) => { let acc = 0; for (const [id, v] of weights) { acc += v / totalW; if (u <= acc) return id; } return weights[0]?.[0]; };
  const dens = 0.08 * (mood.density ?? 1), blocked = new Set(), props = [], ground = [];
  const near = (x, y, rad, pred) => { for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) if (pred(at(x + i, y + j))) return true; return false; };

  for (let y = minY + 1; y <= maxY - 1; y++) {
    for (let x = minX + 1; x <= maxX - 1; x++) {
      if (!isGround(at(x, y)) || inZone(x, y)) continue;
      const cluster = valueNoise(sh, x / 8, y / 8, 21);
      const u = tileRoll(sh, x, y, 31), kind = tileRoll(sh, x, y, 41);
      if (u >= dens * (0.4 + cluster * 1.4)) continue;
      const id = pick(kind);
      if (!id || !defs.props[id]) continue;
      const def = defs.props[id];
      if (def.ground) { ground.push({ t: id, x, y, v: 0 }); continue; }
      const rad = Math.max(0, (def.foot ?? 1) - 1);
      const clearance = Math.max(1, rad, Math.ceil(((def.solid ?? 0) / 2 + 4) / 16));
      if (def.solid && near(x, y, clearance, (c) => !isGround(c))) continue;
      let clash = false;
      for (let i = -rad; i <= rad && !clash; i++) for (let j = -rad; j <= rad; j++) if (blocked.has(`${x + i},${y + j}`)) clash = true;
      if (clash || props.length >= 120) continue;
      for (let i = -rad; i <= rad; i++) for (let j = -rad; j <= rad; j++) blocked.add(`${x + i},${y + j}`);
      props.push({ t: id, x, y, v: def.variants ? Math.floor(tileRoll(sh, x, y, 51) * def.variants) : 0 });
    }
  }

  decorate(defs, { seed: world.seed, moodId: world.mood, biomeId: world.biome, mood, W, H, cx, cy, at, slots, used, doors, props, ground, blocked });
  props.sort((a, b) => a.y - b.y || a.x - b.x);

  return {
    ...world, w: W, h: H, tile: defs.size?.tile ?? 16, used,
    office: { minX, maxX, minY, maxY },
    ground: grid.map((row) => row.join('')),
    ground_props: ground, props,
    plaza: { x: cx, y: cy + 1 }, slots, doors, spawn: { x: cx, y: cy + 2 },
    particles: mood.particles,
  };
}
