// Office life between tasks: every teammate has a few needs that run down over time (a coffee, rest, a bit of fun, a
// chat). A teammate with nothing to do sits at the desk; when a need runs low they get up and see to it (the coffee bar,
// the lounge sofa, the fish tank, a colleague's desk), then go back and sit down. Work always comes first: a task sends
// them straight back to their desk. Pure: the scene runs the steps (game commands, see packs/core/commands.yaml).

export type Need = 'thirst' | 'energy' | 'fun' | 'social';
export type Needs = Record<Need, number>;          // 0 (urgent) .. 100 (fine)

/** How fast each need runs down, per second, while idle; working tires faster. */
export const DECAY: Needs = { thirst: 0.42, energy: 0.24, fun: 0.36, social: 0.3 };
export const WORK_DECAY = 1.6;
/** Below this a need sends its teammate off to see to it. */
export const LOW = 50;

/**
 * `steps` is what the teammate does; `partner` activities need a free colleague: `theirs` is what the colleague does at
 * the same time (a coffee talk: both walk to the coffee bar and say a few lines to each other). `also` is a second need it sees to.
 */
export type Activity = {
  id: string; need: Need; gain: number; also?: Partial<Needs>; partner?: boolean;
  steps: (pick: <T>(xs: T[]) => T, partner?: string) => any[];
  theirs?: (pick: <T>(xs: T[]) => T) => any[];
};

const say = (text: string) => ({ do: 'say', text });

/** Greetings for the time of day on this computer: a morning one only in the morning (a late-night line after midnight, and so on). */
export function timeGreetings(at: Date | number = new Date()): string[] {
  const h = typeof at === 'number' ? at : at.getHours();
  if (h >= 5 && h < 12) return ['Good morning!', 'Morning, boss!', 'Morning ☀️'];
  if (h >= 12 && h < 17) return ['Good afternoon!', 'Afternoon, boss!', 'Afternoon 👋'];
  if (h >= 17 && h < 22) return ['Good evening!', 'Evening, boss!', 'Evening 🌙'];
  return ['Burning the midnight oil?', 'Late night, boss!', 'Still up? 🌙'];
}
// a short exchange at the coffee bar: [what the one who proposed says, what the other answers]
const TALKS = [['Ready for the demo?', 'Almost, one more fix.'], ['That bug was nasty.', 'Fixed. Tests are green!'], ['Seen the new design?', 'Love it!'], ['Break time?', 'Always.'], ['Plans tonight?', 'Dinner with friends.'], ['How is your task going?', 'Better than expected!'], ['Coffee is on me.', 'You are the best ☕']];
let talk: string[] = TALKS[0];
export const ACTIVITIES: Activity[] = [
  { id: 'coffee', need: 'thirst', gain: 90, steps: (p) => [{ do: 'interact', with: 'coffee_bar', anim: 'gaze', ms: 3200, fx: 'steam' }, say(p(['☕', 'Coffee time.', 'Ahh, fresh brew.', 'One more cup…']))] },
  { id: 'mug', need: 'thirst', gain: 55, steps: () => [{ do: 'interact', with: 'coffee_table', anim: 'bow', ms: 2000, fx: 'steam' }] },
  { id: 'coffee_talk', need: 'social', gain: 80, also: { thirst: 60 }, partner: true,
    steps: (p) => { talk = p(TALKS); return [{ do: 'interact', with: 'coffee_table', anim: 'gaze', ms: 3000, fx: 'steam' }, say(talk[0]), { do: 'wait', ms: 2200 }]; },      // at the coffee table: room for two (the bar's strip fits one)
    theirs: () => [{ do: 'wait', ms: 900 }, { do: 'interact', with: 'coffee_table', anim: 'gaze', ms: 3000, fx: 'steam' }, say(talk[1]), { do: 'wait', ms: 1200 }] },
  { id: 'sofa', need: 'energy', gain: 90, steps: (p) => [{ do: '_sit', ms: 8000 }, say(p(['Recharged!', 'Ahh, that was nice.', 'Back to it.'])), { do: '_stand' }] },
  { id: 'stretch', need: 'energy', gain: 40, steps: () => [{ do: 'emote', kind: 'bow' }, { do: 'emote', kind: 'cheer' }] },
  { id: 'dance', need: 'fun', gain: 80, steps: (p) => [{ do: 'interact', with: 'coffee_table', anim: 'dance', ms: 5200, fx: 'music' }, say(p(['What a tune!', '🎶', 'Still got it.']))] },
  { id: 'fish', need: 'fun', gain: 70, steps: (p) => [{ do: 'interact', with: 'fish_tank', anim: 'gaze', ms: 4200, fx: 'bubbles' }, say(p(['🐟', 'So calm.', 'That one is new!']))] },
  { id: 'books', need: 'fun', gain: 65, steps: () => [{ do: 'interact', with: 'bookshelf', anim: 'think', ms: 3800 }] },
  { id: 'cat', need: 'fun', gain: 60, steps: (p) => [{ do: 'interact', with: 'cat_bed', anim: 'sniff', ms: 2400 }, say(p(['Hi kitty!', 'Where is the cat?', 'Purr…']))] },
  { id: 'print', need: 'fun', gain: 50, steps: (p) => [{ do: 'interact', with: 'printer', anim: 'bow', ms: 3200, fx: 'paper' }, say(p(['Printing…', 'Got my pages.', 'Warm off the press!']))] },
  { id: 'chat', need: 'social', gain: 80, partner: true, steps: (p, partner) => [{ do: 'walk_to', to: { kind: 'member', id: partner } }, say(p(CHAT)), { do: '_reply', who: partner, text: p(REPLY) }, { do: 'wait', ms: 1200 }] },
  { id: 'reception', need: 'social', gain: 55, steps: (p) => [{ do: 'interact', with: 'reception', anim: 'wave', ms: 2500 }, say(p([...timeGreetings(), 'Any visitors today?', 'Hey there!']))] },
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
 * What an idle teammate does next: the most urgent need below LOW, and an activity that sees to it (one with a colleague only
 * when a colleague is free; not the one they did last, when there is another; nothing that goes to a prop in `avoid`). Returns the steps (and the colleague's, for a
 * shared activity) and applies the gains, or null to stay at the desk.
 */
export function nextActivity(needs: Needs, { partners = [] as string[], rand = Math.random, last = '', avoid = [] as string[] } = {}): { id: string; steps: any[]; partner?: string; partnerSteps?: any[] } | null {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length) % xs.length];
  const low = (Object.keys(needs) as Need[]).filter((n) => needs[n] < LOW).sort((a, b) => needs[a] - needs[b]);
  for (const need of low) {
    // `avoid`: things somebody is using right now (the coffee bar's strip fits one person): an activity that goes there waits for another time
    const uses = (a: Activity) => a.steps((xs) => xs[0], partners[0]).some((st: any) => st.do === 'interact' && avoid.includes(st.with));
    let options = ACTIVITIES.filter((a) => a.need === need && (!a.partner || partners.length) && !uses(a));
    if (options.length > 1) options = options.filter((a) => a.id !== last);
    if (!options.length) continue;
    const a = pick(options), partner = a.partner ? pick(partners) : undefined;
    needs[need] = Math.min(100, needs[need] + a.gain);
    for (const [n, g] of Object.entries(a.also ?? {}) as [Need, number][]) needs[n] = Math.min(100, needs[n] + g);
    const steps = a.steps(pick, partner);
    return { id: a.id, steps, ...(partner && a.theirs ? { partner, partnerSteps: a.theirs(pick) } : {}), ...(partner && !a.theirs ? { partner } : {}) };
  }
  return null;
}
