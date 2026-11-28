// The office: one hand-designed floor plan. The painted background is made from this plan (tools/office-guide.mjs draws
// the guide the painter follows), and the same plan says where people can walk, where each teammate's desk is, where the
// meeting table and the lounge are. Everything is in tiles (T = 16 world pixels); the map is W x H tiles.
export const W = 48, H = 32;

// Areas of floor. `kind` picks the guide color and what the painter is told the area is.
export const AREAS = [
  { id: 'workspace', kind: 'wood', x: 1, y: 15, w: 46, h: 16, label: 'open workspace' },
  { id: 'meeting', kind: 'carpet', x: 1, y: 4, w: 14, h: 11, label: 'meeting room' },
  { id: 'lobby', kind: 'tile', x: 15, y: 4, w: 18, h: 11, label: 'lobby' },
  { id: 'lounge', kind: 'rug', x: 33, y: 4, w: 14, h: 11, label: 'lounge' },
];

// Walls: the back wall (with windows) and the outer walls. Glass walls close the meeting room, with a door gap.
export const WALLS = [
  { kind: 'backwall', x: 0, y: 0, w: W, h: 4 },
  { kind: 'wall', x: 0, y: 4, w: 1, h: H - 4 },
  { kind: 'wall', x: W - 1, y: 4, w: 1, h: H - 4 },
  { kind: 'wall', x: 0, y: H - 1, w: W, h: 1 },
  { kind: 'glass', x: 14, y: 4, w: 1, h: 5 },        // meeting room, right side, above the door
  { kind: 'glass', x: 14, y: 12, w: 1, h: 3 },       // and below it (door at y 9-11)
  { kind: 'glass', x: 1, y: 14, w: 4, h: 1 },        // meeting room, front, left of the door
  { kind: 'glass', x: 9, y: 14, w: 5, h: 1 },        // and right of it (door at x 5-8)
  { kind: 'planter', x: 33, y: 4, w: 1, h: 4 },      // lounge divider: a low planter wall with an opening
  { kind: 'planter', x: 33, y: 12, w: 1, h: 3 },
];

// Desks are not painted into the office: one is placed for every teammate (deskSlots), up to MAX_DESKS. A desk is 4x3
// tiles; its teammate sits on the chair just below it.
export const MAX_DESKS = 12;
const DESK_W = 4, DESK_H = 3, PER_ROW = 6, PITCH = 6, FIRST_X = 4, ROW_YS = { one: [20], two: [17, 24] };
/** Where n desks go: side by side from the left (two tiles of aisle between neighbours), a second row after six. */
export function deskSlots(n) {
  const count = Math.max(0, Math.min(MAX_DESKS, n | 0));
  if (!count) return [];
  const rows = count <= PER_ROW ? ROW_YS.one : ROW_YS.two;
  return Array.from({ length: count }, (_, i) => {
    const x = FIRST_X + (i % PER_ROW) * PITCH, y = rows[Math.floor(i / PER_ROW)];
    return { x, y, w: DESK_W, h: DESK_H, seat: { x: x + 2, y: y + 3 } };
  });
}
/** The guide's desks (tools/office-guide.mjs draws the full office of eight). */
export const DESKS = deskSlots(8);

// Furniture that blocks walking, measured on the painting (packs/core/art/office/office.png, 32 px per tile): each block
// covers what is drawn, leaves and legs included, so nobody walks through or over it. `id` names the things teammates use.
export const FURNITURE = [
  // meeting room: the long table, plants and a lamp in the back corners, pictures on the wall
  { kind: 'table', x: 4, y: 8, w: 7, h: 3, id: 'meeting_table' },
  { kind: 'plant', x: 1, y: 4, w: 4, h: 4 }, { kind: 'plant', x: 12, y: 4, w: 2, h: 4 },
  { kind: 'pictures', x: 5, y: 4, w: 6, h: 2 },
  { kind: 'screen', x: 5, y: 2, w: 5, h: 2 },
  // lobby: the logo wall, the reception counter (three rows deep, its glowing edge included), a big plant on each side
  { kind: 'logo', x: 20, y: 1, w: 8, h: 3, id: 'logo_wall' },
  { kind: 'counter', x: 20, y: 6, w: 8, h: 3, id: 'reception' },
  { kind: 'plant', x: 16, y: 4, w: 2, h: 4 }, { kind: 'plant', x: 30, y: 4, w: 2, h: 4 },
  // lounge: pictures, an L sofa, a coffee table, a floor lamp, an armchair, a cat bed, the coffee bar, a hanging plant
  { kind: 'pictures', x: 35, y: 4, w: 9, h: 2 },
  { kind: 'sofa', x: 36, y: 6, w: 8, h: 2, id: 'sofa' },
  { kind: 'sofa', x: 42, y: 8, w: 2, h: 3 },          // the sofa's short arm ends at y 11.2; rows 11-12 stay open: the way from the rug to the coffee bar
  { kind: 'table', x: 38, y: 9, w: 3, h: 3, id: 'coffee_table', uses: [{ stand: { x: 38.6, y: 12.4 }, look: { x: 39, y: 10.3 } }, { stand: { x: 40.4, y: 12.4 }, look: { x: 40, y: 10.3 } }] },      // two places to stand, in front of it; painted to y 11.5 (its legs): the block reaches y 12, so nobody stands on its front edge
  { kind: 'lamp', x: 34, y: 9, w: 1, h: 1 },           // only the floor lamp's pole (painted x 34.9, y 8-10.0): the way stays open over its shade (the bookshelf corner is behind it) and under its base (y 10.1-10.6) toward the armchair
  { kind: 'armchair', x: 35, y: 11, w: 2, h: 3 },     // painted from x 34.8 to 37.3 and y 10.7 (its back) to 13.8; column 37 stays open: the way between it and the coffee table (painted from x 37.7)
  { kind: 'catbed', x: 42, y: 13, w: 2, h: 1, id: 'cat_bed' },   // painted from y 12.5 to 14.2
  // the coffee bar: someone stands in the narrow strip left of it (x 44.5) and looks at the machine, or at the cups and the dripper below it
  { kind: 'bar', x: 45, y: 7, w: 2, h: 7, id: 'coffee_bar', uses: [{ stand: { x: 44.5, y: 8.8 }, look: { x: 46, y: 8.8 } }, { stand: { x: 44.5, y: 11.3 }, look: { x: 46, y: 11.3 } }] },
  { kind: 'plant', x: 45, y: 4, w: 2, h: 3 },
  { kind: 'shelf', x: 35, y: 1, w: 5, h: 3, id: 'bookshelf' },
  { kind: 'tank', x: 41, y: 1, w: 4, h: 3, id: 'fish_tank', uses: [{ stand: { x: 44.5, y: 4.8 }, look: { x: 43, y: 2.4 } }] },     // the pictures hide the floor in front of the tank: its right edge is the place to watch from
  // workspace: a plant in each corner, the printer, the binder shelf
  { kind: 'plant', x: 1, y: 15, w: 2, h: 3 }, { kind: 'plant', x: 45, y: 15, w: 2, h: 3 },
  { kind: 'plant', x: 1, y: 28, w: 2, h: 3 }, { kind: 'plant', x: 45, y: 28, w: 2, h: 3 },
  { kind: 'printer', x: 1, y: 21, w: 2, h: 4, id: 'printer' },
  { kind: 'shelf', x: 45, y: 20, w: 2, h: 6 },
];

// Named places teammates can go to ("walk_to"). Each is a tile someone stands on.
export const PLACES = {
  lobby: { x: 24, y: 11 },
  meeting_room: { x: 7, y: 12 },
  lounge: { x: 40, y: 13 },
  coffee_bar: { x: 44, y: 10 },
  fish_tank: { x: 44, y: 5 },
  bookshelf: { x: 34, y: 6 },
  printer: { x: 3, y: 23 },
  reception: { x: 24, y: 5 },
};
// Seats around the meeting table (a project's members gather here) and in the lounge.
export const MEETING_SEATS = [{ x: 5, y: 7 }, { x: 7, y: 7 }, { x: 9, y: 7 }, { x: 3, y: 9 }, { x: 11, y: 9 }, { x: 5, y: 11 }, { x: 7, y: 11 }, { x: 9, y: 11 }];
// Which seats a meeting of k people takes (indexes into MEETING_SEATS: 0-2 the far side, 3 the left end, 4 the right end,
// 5-7 the near side), so a small meeting sits evenly around the table instead of bunched at one end.
const [T1, T2, T3, L, R, B1, B2, B3] = MEETING_SEATS.keys();
export const MEETING_LAYOUTS = [[T2], [L, R], [L, T2, R], [T1, T3, B1, B3], [L, T1, T3, R, B2], [L, T1, T3, R, B1, B3], [L, T1, T2, T3, R, B1, B3], [L, T1, T2, T3, R, B1, B2, B3]]
  .map((k) => k.map((i) => MEETING_SEATS[i]));
export const LOUNGE_SEATS = [{ x: 37, y: 8 }, { x: 39, y: 8 }, { x: 41, y: 8 }, { x: 41, y: 10 }, { x: 38, y: 13 }];
/** The cat's bed in the lounge (tiles): where it curls up for a long nap, and the spot in front of it it hops down to. */
export const CAT_BED = { x: 43, y: 13.45, front: { x: 43, y: 15.2 } };
export const SPAWN = { x: 24, y: 12 };
/** Where teammates rest by the lounge sofa, in tiles: standing in front of its cushions, facing the room. */
export const SOFA = { seats: [{ x: 36.9, y: 8.45 }, { x: 39.1, y: 8.45 }, { x: 41.3, y: 8.45 }] };
/** The reception counter as painted (its top and front, in tiles): drawn again over whoever stands behind it. */
export const COUNTER_FRONT = { x: 20, y: 6.15, w: 8, h: 2.45 };
/** Where the secretary (the assistant) waits for the CEO: behind the reception counter. */
export const RECEPTION_POST = PLACES.reception;
/** How the office is shown: the camera zoom, and how tall a character is in tiles (it fits the painted furniture). */
export const VIEW = { zoom: 2.2, char_scale: 2.2 };

/** The walk grid: one string per row, '.' = floor someone can stand on, '#' = wall or furniture (desks included). */
export function walkGrid(desks = DESKS) {
  const g = Array.from({ length: H }, () => Array(W).fill('#'));
  for (const a of AREAS) for (let y = a.y; y < a.y + a.h; y++) for (let x = a.x; x < a.x + a.w; x++) g[y][x] = '.';
  for (const b of [...WALLS, ...FURNITURE, ...desks]) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (g[y]?.[x] !== undefined) g[y][x] = '#';
  return g.map((r) => r.join(''));
}

/** Things on the map teammates can walk to and use ("interact"), by kind. */
export const USABLE = ['coffee_bar', 'fish_tank', 'bookshelf', 'printer', 'sofa', 'cat_bed', 'reception', 'meeting_table', 'coffee_table'];

/**
 * The office plan for a team of `agents` teammates (the assistant excluded), in the shape the map scene reads:
 * ground rows ('0' floor, 'X' blocked), one desk per teammate, the meeting table's seats, the lounge, named places.
 */
export function officePlan({ agents = 0, seed = '' } = {}) {
  const desks = deskSlots(agents);
  const grid = walkGrid(desks);
  // a thing can be used from several places (`uses`: where to stand and what to look at, in tiles); the others from just below
  const props = FURNITURE.filter((f) => f.id && USABLE.includes(f.id)).flatMap((f) => (f.uses ?? [null]).map((u) => ({ t: f.id, x: u ? Math.floor(u.look.x) : f.x + Math.floor(f.w / 2), y: u ? Math.floor(u.look.y) : f.y + f.h - 1, v: 0, ...(u ? { stand: u.stand, look: u.look } : {}) })));
  return {
    kind: 'office', seed: String(seed), w: W, h: H, tile: 16,
    ground: grid.map((row) => row.replace(/\./g, '0').replace(/#/g, 'X')),
    desks, slots: desks.map((d) => d.seat), doors: desks.map((d) => d.seat),
    props, ground_props: [],
    plaza: PLACES.lobby, lobby: PLACES.lobby, places: PLACES,
    meeting: { table: FURNITURE.find((f) => f.id === 'meeting_table'), seats: MEETING_SEATS, layouts: MEETING_LAYOUTS },
    lounge: { seats: LOUNGE_SEATS },
    cat_bed: CAT_BED,
    logo: FURNITURE.find((f) => f.id === 'logo_wall'), counter_front: COUNTER_FRONT, sofa: SOFA,
    post: RECEPTION_POST, zoom: VIEW.zoom, char_scale: VIEW.char_scale,
    spawn: SPAWN, particles: 'none',
  };
}

/**
 * How the office takes on a brand (engine/server/grade.mjs), in tiles: the meeting room carpet wears the main brand color,
 * the lounge the second one, the rest only a hint of the main one. The meeting table keeps most of its wood.
 */
export function brandRegions(colors = []) {
  const [c1, c2 = c1] = colors;
  if (!c1) return { base: null, regions: [] };
  return {
    base: { color: c1, strength: 0.15 },
    regions: [
      { x: 0, y: 0, w: W, h: 4, color: c1, strength: 0.25 },
      { x: 1, y: 15, w: 46, h: 16, color: c1, strength: 0.18 },
      { x: 15, y: 4, w: 18, h: 11, color: c1, strength: 0.3 },
      { x: 1, y: 4, w: 13, h: 10, color: c1, strength: 0.85 },
      { x: 4, y: 8, w: 7, h: 3, color: c1, strength: 0.15 },
      { x: 34, y: 4, w: 13, h: 11, color: c2, strength: 0.75 },
    ],
  };
}
