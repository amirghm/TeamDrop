// Office life between tasks: every teammate has a few needs that run down over time (a coffee, rest, a bit of fun, a
// chat). A teammate with nothing to do sits at the desk; when a need runs low they get up and see to it (the coffee bar,
// the lounge sofa, the fish tank, a colleague's desk), then go back and sit down. Work always comes first: a task sends
// them straight back to their desk. Pure: the scene runs the steps (game commands, see packs/core/commands.yaml).

export type Need = 'thirst' | 'energy' | 'fun' | 'social';
export type Needs = Record<Need, number>;          // 0 (urgent) .. 100 (fine)

/** How fast each need runs down, per second, while idle; working tires faster. */
export const DECAY: Needs = { thirst: 0.55, energy: 0.3, fun: 0.45, social: 0.5 };
export const WORK_DECAY = 1.6;
/** Below this a need sends its teammate off to see to it. */
export const LOW = 45;

export type Activity = { id: string; need: Need; gain: number; partner?: boolean; steps: (pick: <T>(xs: T[]) => T, partner?: string) => any[] };

const say = (text: string) => ({ do: 'say', text });
export const ACTIVITIES: Activity[] = [
  { id: 'coffee', need: 'thirst', gain: 75, steps: (p) => [{ do: 'interact', with: 'coffee_bar', anim: 'gaze', ms: 3200 }, say(p(['☕', 'Coffee time.', 'Ahh, fresh brew.', 'One more cup…']))] },
  { id: 'mug', need: 'thirst', gain: 45, steps: () => [{ do: 'interact', with: 'coffee_table', anim: 'bow', ms: 2000 }] },
  { id: 'sofa', need: 'energy', gain: 70, steps: (p) => [{ do: 'interact', with: 'sofa', anim: 'rest', ms: 6500 }, say(p(['…zzz', 'Five more minutes.', 'Recharged!']))] },
  { id: 'stretch', need: 'energy', gain: 30, steps: () => [{ do: 'emote', kind: 'bow' }, { do: 'emote', kind: 'cheer' }] },
  { id: 'fish', need: 'fun', gain: 55, steps: (p) => [{ do: 'interact', with: 'fish_tank', anim: 'gaze', ms: 4000 }, say(p(['🐟', 'So calm.', 'That one is new!']))] },
  { id: 'books', need: 'fun', gain: 50, steps: () => [{ do: 'interact', with: 'bookshelf', anim: 'think', ms: 3800 }] },
  { id: 'cat', need: 'fun', gain: 45, steps: (p) => [{ do: 'interact', with: 'cat_bed', anim: 'sniff', ms: 2400 }, say(p(['Hi kitty!', 'Where is the cat?', 'Purr…']))] },
  { id: 'printer', need: 'fun', gain: 20, steps: () => [{ do: 'interact', with: 'printer', anim: 'bow', ms: 2200 }] },
  { id: 'chat', need: 'social', gain: 65, partner: true, steps: (p, partner) => [{ do: 'walk_to', to: { kind: 'member', id: partner } }, say(p(CHAT)), { do: '_reply', who: partner, text: p(REPLY) }, { do: 'wait', ms: 1200 }] },
  { id: 'reception', need: 'social', gain: 40, steps: (p) => [{ do: 'interact', with: 'reception', anim: 'wave', ms: 2500 }, say(p(['Morning!', 'Any visitors today?', 'Hey there!']))] },
];
const CHAT = ['How is it going?', 'Coffee later?', 'Saw the new build?', 'Nice work today!', 'Lunch plans?', 'Did you pet the cat?'];
const REPLY = ['Going well!', 'Sure, in a bit.', 'Looks great!', 'Thanks! 😊', 'Ramen?', 'Of course 🐱'];

export const freshNeeds = (rand = Math.random): Needs => ({ thirst: 55 + rand() * 45, energy: 60 + rand() * 40, fun: 55 + rand() * 45, social: 50 + rand() * 50 });

/** Needs after `ms` more of idling (or working). */
export function decay(needs: Needs, ms: number, working = false): Needs {
  const k = (ms / 1000) * (working ? WORK_DECAY : 1);
  for (const n of Object.keys(DECAY) as Need[]) needs[n] = Math.max(0, needs[n] - DECAY[n] * k);
  return needs;
}

/**
 * What an idle teammate does next: the most urgent need below LOW, and an activity that sees to it (a chat only when a
 * colleague is free). Returns the activity's steps and applies its gain, or null to stay seated.
 */
export function nextActivity(needs: Needs, { partners = [] as string[], rand = Math.random } = {}): { id: string; steps: any[] } | null {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length) % xs.length];
  const low = (Object.keys(needs) as Need[]).filter((n) => needs[n] < LOW).sort((a, b) => needs[a] - needs[b]);
  for (const need of low) {
    const options = ACTIVITIES.filter((a) => a.need === need && (!a.partner || partners.length));
    if (!options.length) continue;
    const a = pick(options), partner = a.partner ? pick(partners) : undefined;
    needs[need] = Math.min(100, needs[need] + a.gain);
    return { id: a.id, steps: a.steps(pick, partner) };
  }
  return null;
}
