// The company: a town laid out from the team. Each agent lives in a house around the lobby, where the Meeting Room
// stands. The CEO walks, the assistant follows, a project walks to the hall when its chat starts.
// Phaser 4 (WebGL). Talks to React only through the store's event bus.
import { nearestProp, standSpots, facing, clampQueue, type Pt } from './commands';
import Phaser from 'phaser';
import { emit, on, toast } from '../store';
import { play } from '../audio/sfx';
import { TEX, CHAR_TEX, BEE_SCALE } from './pixels';
import { makeBuilding, makeMember, makePillar, makePoses, makeWorldArt } from './sprites';
import { companionOf, generatedRevision, movementDirection, walkFrame, IDLE_FRAME, type Direction } from './pixels';
import { homeGeometry, propGeometry } from './geometry';
import { clearWalk, NavigationGrid, type RouteSearch } from './navigation';
import { SolidIndex } from './solids';
import { companionPosition } from './companion-position';
import { decay, freshNeeds, nextActivity, timeGreetings, type Needs } from './sim';
import { feedOf, paintScreen, viewFor, type BrowserView, type ScreenFeed } from './screens';
import { BODY_FONT } from '../theme';
import { officeImage, companyLogo } from '../api';
const bodyFont = () => BODY_FONT;

const T = 16;                 // tile size in texture pixels
const ZOOM = 3;
const CEO_SPEED = 92;           // world pixels per second the CEO walks
/** The CEO is drawn a little bigger than the team (the redrawn art stands a few pixels shorter). */
const CEO_SIZE = 1.1;
/** Things reached along a strip one tile wide (the coffee bar and the aquarium, between the sofa and the bar): one person at a time. */
const LANE = new Set(['coffee_bar', 'fish_tank']);
const inLane = (p: { x: number; y: number }) => p.x > 694 && p.x < 730 && p.y > 40 && p.y < 212;

type Mode = 'home' | 'summoned' | 'gather' | 'task';
type Npc = { breakAt?: 'lounge'; homing?: boolean; askFrom?: Mode; mode: Mode; target: { x: number; y: number } | null; rest: number; slot: number; look: string; id: string; sprite: Phaser.GameObjects.Sprite; label: Phaser.GameObjects.Text; mark?: Phaser.GameObjects.Text; building: Phaser.GameObjects.Container; built: boolean; sign: Phaser.GameObjects.Text; home: { x: number; y: number }; data: any; frame: number; dir: Direction; lastX: number; lastY: number; working: boolean; queue?: any[]; wait?: number; base?: Mode; autoHome?: boolean; needs: Needs; seated?: boolean; idleErrand?: boolean; lift?: number; seat?: Pt; sofa?: number; lastActivity?: string; lookUntil?: number; lookDir?: Direction; greetAt?: number; stuckT?: number; chk?: Pt; chkT?: number; ghostUntil?: number; sideUntil?: number; sideVec?: Pt };

export class CompanyScene extends Phaser.Scene {
  company: any;
  startPosition: {x:number;y:number} | null = null;
  player!: Phaser.Physics.Arcade.Sprite;
  helper!: Phaser.GameObjects.Sprite;
  companionId = 'companion';
  companionForm = 'creature';
  companionLook = '';
  plan: any;
  keys!: Record<string, Phaser.Input.Keyboard.Key>;
  npcs = new Map<string, Npc>();
  routes = new Map<string, { target: Pt; points: Pt[]; at: number }>();
  navigation?: NavigationGrid;
  routeJobs = new Map<string, { member: Npc; target: Pt; search: RouteSearch }>();
  failedRoutes = new Map<string, { target: Pt; from: Pt; until: number }>();
  planningInFrame = false;
  rotationReactions = new Map<string, { target: Phaser.GameObjects.Sprite; tween: Phaser.Tweens.Tween }>();
  solids!: Phaser.Physics.Arcade.StaticGroup;
  prompt!: Phaser.GameObjects.Text;
  private labelDirection?: HTMLElement;
  near: string | null = null;
  unsub: Array<() => void> = [];
  walkT = 0;
  /** How much bigger than one tile the characters are drawn (scenery.yaml > characters.scale); the sprite art leaves margin inside its cell. */
  get charScale(): number { return Number(this.plan?.char_scale) || Number(this.company?.art?.scenery?.characters?.scale) || 1; }
  /** The office: where the secretary waits for the CEO (behind the reception counter), in world pixels. */
  get post(): Pt | null { const p = this.plan?.post; return p ? { x: p.x * T + 8, y: p.y * T + 12 } : null; }
  /** How far apart people stand and how near counts as "by the CEO": the spacing was made for tile-sized characters. */
  get space(): number { return Math.max(1, 1 + (this.charScale - 1) * 0.75); }
  walkTo: { x: number; y: number } | null = null;
  /** The CEO's clicked walk: the route's turns still to reach, and how long the CEO has been stuck on the way. */
  logoImg: HTMLImageElement | null = null;
  private logoWall?: Phaser.GameObjects.Container;
  /** Who is using the strip to the coffee bar / aquarium (a head-on meeting in it would freeze both): the others wait at their desks. */
  lane: { id: string; since: number; acting: boolean; until: number } | null = null;
  walkPath: Pt[] = []; walkStuck = 0; playerNav?: NavigationGrid;
  /** The secretary walks routes like a teammate (moveMember), through this stand-in. */
  helperWalker: { id: string; sprite: Phaser.GameObjects.Sprite; target: Pt | null } | null = null; helperRetry = 0;
  /** What the assistant is doing on a command (it leaves the CEO's side for it), and whether it is hurrying back. */
  helperTask: { queue: any[]; target: Pt | null; wait: number } | null = null; helperReturn = false;
  ceoMoving = false;
  companionOffset?: Pt;
  playerDir: Direction = 'down';
  terminal = { x: 0, y: 0 };
  homeRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  barriers = new SolidIndex(T);      // the same solids the CEO bumps into, for the team's walking and route search
  companionDir: Direction = 'down';
  helperShadow?: Phaser.GameObjects.Ellipse; helperLastX = 0; helperLean = 0; helperBobT = 0; followersKey = '';
  /** The secretary's own small life at the reception: when it next does something, and when it last greeted the CEO. */
  vpRest = 4000; vpGreeted = false;
  /** What each teammate's monitors show (screens.ts): the live turn, the page they browse, and the desk's screen canvases. */
  deskScreens = new Map<string, { steps: any[]; working: boolean; feed?: ScreenFeed; dirty: boolean; browser: BrowserView; slots: Array<{ tex: Phaser.Textures.CanvasTexture; img: Phaser.GameObjects.Image }> }>();
  screenClock = 0;
  /** Where teammates rest by the lounge sofa: who has each spot (reserved from the walk there). */
  sofaTaken: Array<string | null> = [];
  /** The big readable view of one teammate's screen, opened by clicking their desk's monitors. */
  peek: { role: string; tex: Phaser.Textures.CanvasTexture; box: Phaser.GameObjects.Container; at: Pt } | null = null;
  cat?: Phaser.GameObjects.Sprite;
  catDir: Direction = 'down';
  catTarget: Pt | null = null;
  catRest = 1800;
  catSleeping = false;
  /** The long nap in its bed in the lounge: on the way, in the bed, and when the next zzz shows. */
  catToBed = false; catOnBed = false; catZzz = 0;
  /** The cat's idle poses (its own sheet, packs/core/art/office/cat.png), the one it rests in, and until when it stretches. */
  catPoses = new Set<string>(); catPose = 'sit'; catStretchUntil = 0;
  /** The cat beside a teammate: about knee high. */
  get catScale() { return this.charScale / CHAR_TEX * (this.catPoses.size ? 0.62 : 0.72); }
  catReaction = 0;
  browsing = new Set<string>();              // members whose browser is in use right now: a globe over their head
  asking = new Set<string>();                // members with a request for access: they walk to the CEO and wait
  attention = new Set<string>();             // members waiting for the CEO (a seal or a sign-off): a "!" over their head
  atlasRev: string | null = null;

  constructor() { super('company'); }
  init(data: { company: any; position?: {x:number;y:number} }) { this.company = data.company; this.startPosition = data.position ?? null; }

  create() {
    this.labelDirection = document.createElement('bdi');
    this.npcs.clear(); this.routes.clear(); this.unsub = []; this.near = null; this.walkTo = null; this.homeRects = []; this.barriers.clear(); this.helperTask = null; this.helperReturn = false;
    this.navigation = undefined; this.playerNav = undefined; this.logoImg = null; this.lane = null; this.deskScreens.clear(); this.peek = null; this.screenClock = 0; this.sofaTaken = []; this.walkPath = []; this.helperWalker = null; this.routeJobs.clear(); this.failedRoutes.clear(); this.ceoMoving = false;
    this.companionOffset = undefined;
    this.logoWall = undefined;
    this.playerDir = this.companionDir = 'down';
    this.atlasRev = generatedRevision();
    const pal = this.company.theme.palette ?? {};
    const plan = this.company.scenery;
    this.plan = plan;
    const MAP_W = plan.w, MAP_H = plan.h;
    const office = plan.kind === 'office';
    const { groundScale } = office ? { groundScale: 1 } : makeWorldArt(this, plan, this.company.art);
    const comp = companionOf(this.company);
    this.companionId = comp?.id ?? 'companion';
    this.companionForm = office ? 'person' : comp?.look?.form ?? 'person';     // in the office the secretary is a colleague on foot
    this.companionLook = JSON.stringify(comp?.look ?? null);
    makeMember(this, 'companion', this.companionId);
    makeMember(this, 'cat', 'cat');
    this.catPoses = makePoses(this, 'cat', 'cat', ['sit', 'loaf', 'sleep', 'stretch']);
    const fs = makeMember(this, 'ceo', 'ceo');

    const cx = plan.plaza.x, cy = plan.plaza.y;
    this.solids = this.physics.add.staticGroup();
    this.physics.world.setBounds(T, T, (MAP_W - 2) * T, (MAP_H - 2) * T);
    if (office) this.buildOffice(plan, pal);
    else {
    const pillarSize = makePillar(this, this.company.art);
    this.add.image(0, 0, 'ground').setOrigin(0).setScale(groundScale).setDepth(0);
    this.addScenery(plan, pal);

    // the lobby landmark is the Meeting Room: parties are formed and opened here
    const pillarScale = 1.35;
    const pillar = this.add.image(cx * T + 8, cy * T + 12, 'pillar').setOrigin(0.5, 1).setScale(pillarScale / TEX).setDepth(cy * T + 12).setInteractive({ cursor: 'pointer' });
    pillar.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; play('ui.open'); emit('parties'); });
    this.terminal = { x: pillar.x, y: pillar.y + 6 };
    this.addSolid(pillar.x, pillar.y - 4, Math.min(34, pillarSize.w * pillarScale - 4), 10);
    const hallSign = this.add.text(pillar.x, pillar.y - pillarSize.h * pillarScale - 4, '', this.labelStyle(pal, 7)).setOrigin(0.5).setDepth(9999);
    this.setMapLabel(hallSign, this.company.theme.buildings?.party_hall ?? 'Meeting Room');
    hallSign.setInteractive({ cursor: 'pointer' })
      .on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; play('ui.open'); emit('parties'); });
    }

    // homes take the plan's plots in crew order (a team larger than the map's plots has no house for the rest)
    const homes = this.company.crew.filter((c: any) => c.id !== this.companionId);
    homes.slice(0, plan.slots.length).forEach((c: any, i: number) => (office ? this.addDesk(c, plan.desks[i], pal, i) : this.addHome(c, plan.slots[i], pal, i)));
    if (office) void this.loadOfficeArt(plan);
    // Street layouts can put a neighbour's roof over a door. Pick standing room
    // after every house is registered, so both spawning and returning home are safe.
    this.placeCrewAtHome();

    // ceo + companion
    const start = this.startPosition && this.walkable(this.startPosition.x, this.startPosition.y) ? this.startPosition : { x: plan.spawn.x * T + 8, y: plan.spawn.y * T };
    this.player = this.physics.add.sprite(start.x, start.y, 'ceo-down-2').setOrigin(0.5, 1).setScale(this.charScale / CHAR_TEX * CEO_SIZE);
    this.player.setCollideWorldBounds(true);
    const box = CHAR_TEX / (this.charScale * CEO_SIZE);
    (this.player.body as Phaser.Physics.Arcade.Body).setSize(8 * box, 6 * box).setOffset((fs.w - 8 * box) / 2, fs.h - 8 * box);   // the collision box stays the size of a tile-sized walker
    this.physics.add.collider(this.player, this.solids);
    const helperAt = this.post ?? { x: this.player.x - 14, y: this.player.y - 26 };
    this.helper = this.add.sprite(helperAt.x, helperAt.y, 'companion-down-2').setOrigin(0.5, 1).setScale(this.charScale / CHAR_TEX * (this.companionForm === 'creature' ? BEE_SCALE : 1)).setDepth(5000).setInteractive({ cursor: 'pointer' });
    this.helperShadow = this.add.ellipse(this.helper.x, this.helper.y + 20, 8, 3, 0x000000, 0.26).setDepth(1);
    this.helperShadow.setVisible(this.companionForm === 'creature');
    this.helperLastX = this.helper.x;
    this.helper.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; emit('poke'); this.balloon(this.companionId, '♥', 900); play('ui.open'); emit('talk', this.companionId); });

    // office cat: roams the office, naps near desks, and reacts when petted
    const catStart = { x: cx * T + 24, y: cy * T + 18 };
    const catScale = this.catScale;
    this.cat = this.add.sprite(catStart.x, catStart.y, 'cat-down-1').setOrigin(0.5, 1).setScale(catScale).setDepth(catStart.y).setInteractive({ cursor: 'pointer' });
    this.catDir = 'down'; this.catTarget = null; this.catRest = 1500; this.catSleeping = false; this.catToBed = false; this.catOnBed = false;
    this.cat.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!this.isOnCanvas(p) || !this.cat) return;
      play('ui.click');
      const lines = ['Purrrr… ♥', 'Meow! ♪', 'Mrrp?', '*stretches* ♥', 'Prrrr…'];
      const line = lines[this.catReaction++ % lines.length];
      this.catSleeping = false; this.catToBed = false; this.catOnBed = false; this.catStretchUntil = this.walkT + 1100;
      emit('speech', { role: 'cat', text: line, ms: 1800 });
      this.particles(this.cat.x, this.cat.y - 10, 0xff88aa, 7, 12);
      this.tweens.add({ targets: this.cat, y: this.cat.y - 4, duration: 110, yoyo: true, repeat: 1 });
      this.catTarget = this.ringSpot({ x: this.player.x, y: this.player.y }, 18, 3);
      this.catRest = 3500;
    });

    const cam = this.cameras.main;
    cam.setZoom(Number(plan.zoom) || ZOOM).setBounds(0, 0, MAP_W * T, MAP_H * T).startFollow(this.player, true, 0.15, 0.15);
    cam.centerOn(this.player.x, this.player.y);   // start on the CEO, not panning in from the map corner
    cam.setBackgroundColor(pal.ink ?? '#111');

    this.prompt = this.add.text(0, 0, '', this.labelStyle(pal, 5)).setOrigin(0.5).setDepth(10000).setVisible(false);

    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,E,SPACE', false) as any;
    kb.on('keydown-E', () => this.talkNear());
    kb.on('keydown-SPACE', () => this.talkNear());

    // click/tap to walk (ignored when the click hit a member, the helper or a building)
    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      if (over.length) return;
      // Phaser also hears presses that start outside the canvas (HUD buttons, open dialogs): those must not move the player
      if (!this.isOnCanvas(p)) return;
      this.walkToward({ x: p.worldX, y: p.worldY });
    });

    this.unsub.push(
      on('company', (w) => {
        if (!this.sys?.isActive?.() || !this.scene?.manager) return;      // a scene left over from a hot reload
        // Generated art changes props and collision geometry as well as character textures.
        const homes = (x: any) => JSON.stringify(x.crew.map((c: any) => [c.id, c.role]));
        if (JSON.stringify(w.art) !== JSON.stringify(this.company.art) || JSON.stringify(w.office) !== JSON.stringify(this.company.office) || homes(w) !== homes(this.company) || generatedRevision() !== this.atlasRev) { this.scene.restart({ company: w, position: {x:this.player.x,y:this.player.y} }); return; }
        const old = this.company.company, next = w.company;
        this.company = w;
        if (this.plan.logo && (old.name !== next.name || old.slogan !== next.slogan || old.website !== next.website || old.logo_revision !== next.logo_revision)) this.buildLogoWall(this.plan);
        this.refresh();
      }),
      on('attention', (ids: string[]) => { this.attention = new Set(ids); this.refresh(); }),
      on('asking', (ids: string[]) => this.setAsking(ids)),
      on('browsing', (ids: string[]) => { this.browsing = new Set(ids); this.refresh(); }),
      on('balloon', ({ role, text, ms }) => this.balloon(role, text, ms)),
      on('react', ({ role, reaction }) => this.react(role, reaction)),
      on('working', ({ role, working }) => this.setWorking(role, working)),
      on('summon', ({ ids }: { ids: string[] }) => this.callOver(ids, 'summoned')),
      on('gather', ({ ids }: { ids: string[] }) => this.callOver(ids, 'gather')),
      on('command', ({ role, commands }: { role: string; commands: any[] }) => this.runCommands(role, commands)),
      on('dismiss', ({ ids }: { ids?: string[] }) => this.sendHome(ids)),
      on('screen', ({ role, steps, working }: { role: string; steps: any[]; working: boolean }) => { const st = this.screenOf(role); st.steps = steps; st.working = working; st.dirty = true; }),
      on('screen-browser', (m: any) => {
        const st = this.screenOf(m.role);
        if (m.closed) { st.browser = null; return; }
        if (m.image) { const img = new Image(); img.onload = () => { st.browser = { image: img, url: m.url, title: m.title, active: m.active }; }; img.src = `data:image/jpeg;base64,${m.image}`; }
        else if (st.browser) st.browser.active = m.active;
      }),
      // a project finished: whoever is still sitting at the meeting table goes back to their desk
      on('meeting-over', ({ ids }: { ids: string[] }) => this.sendHome(ids.filter((id) => this.npcs.get(id)?.mode === 'gather'))),
    );
    const reportAnchors = () => {
      const camera = this.cameras.main;
      const positions: Record<string, { x: number; y: number; feet: number }> = {};
      const sx = this.scale.displaySize.width / this.scale.gameSize.width, sy = this.scale.displaySize.height / this.scale.gameSize.height;
      const anchor = (role: string, sprite: Phaser.GameObjects.Sprite, above?: number) => {
        if (!sprite?.visible) return;
        // a balloon sits over the head; for someone seated at a desk that is over their monitors, so it goes above the screens instead (`above` is their top)
        const point = camera.matrixCombined.transformPoint(sprite.x, Math.min(sprite.y - sprite.displayHeight - 3, above ?? Infinity));
        const foot = camera.matrixCombined.transformPoint(sprite.x, sprite.y - sprite.displayHeight * 0.07);   // the sheet keeps a little empty floor under the feet
        positions[role] = { x: point.x * sx, y: point.y * sy, feet: foot.y * sy };
      };
      anchor(this.companionId, this.helper);
      if (this.cat) anchor('cat', this.cat);
      for (const member of this.npcs.values()) {
        // at their own desk (seated or standing beside the chair), the balloon goes above the monitors, so the screens stay visible
        const screens = this.deskScreens.get(member.id)?.slots ?? [], top = screens.length ? Math.min(...screens.map((x) => x.img.y)) : 0;
        const left = screens.length ? Math.min(...screens.map((x) => x.img.x)) : 0, right = screens.length ? Math.max(...screens.map((x) => x.img.x + x.img.displayWidth)) : 0;
        const atDesk = screens.length > 0 && member.sprite.y > top && member.sprite.x > left - 30 && member.sprite.x < right + 30;
        anchor(member.id, member.sprite, atDesk ? top - 6 : undefined);
      }
      emit('agent-anchors', { width: this.scale.displaySize.width, height: this.scale.displaySize.height, positions });
    };
    this.game.events.on('postrender', reportAnchors);
    const cleanup = () => { for (const role of this.rotationReactions.keys()) this.resetRotation(role); this.game.events.off('postrender', reportAnchors); emit('agent-anchors', null); this.unsub.forEach((u) => u()); this.unsub = []; };
    this.events.once('shutdown', cleanup); this.events.once('destroy', cleanup);
    this.refresh();
    if (this.asking.size) this.setAsking([...this.asking]);
    emit('scene-ready');
  }

  isOnCanvas(p?: Phaser.Input.Pointer) {
    const t = (p?.event as Event | undefined)?.target as HTMLElement | undefined;
    return !t || t === this.game.canvas;
  }

  labelStyle(pal: any, size: number): Phaser.Types.GameObjects.Text.TextStyle {
    // names and signs in a bold readable face with a dark outline (the pixel font blurs at this size)
    const L = this.company.art?.scenery?.labels ?? {};                         // scenery.yaml > labels: how big map text is
    const k = L.scale ?? 1;
    return { fontFamily: bodyFont(), fontStyle: '700', fontSize: `${Math.max(L.min ?? 4, (size + 1) * k).toFixed(2)}px`, color: pal.parchment ?? '#fff', stroke: pal.ink ?? '#000', strokeThickness: (L.stroke ?? 2.5) * Math.min(1, k + 0.15), resolution: ZOOM * window.devicePixelRatio * 1.5 };
  }

  private setMapLabel(label: Phaser.GameObjects.Text, text: string) {
    if (label.text === text) return;
    if (this.labelDirection) {
      this.labelDirection.textContent = text;
      label.setRTL(this.labelDirection.matches(':dir(rtl)'));
    }
    label.setText(text);
  }

  // ---- the office (engine/server/office.mjs): one painted background, a desk per teammate ----
  /** Walls and furniture from the plan's walk grid, the meeting room (click it for projects) and the company's name on the lobby wall. */
  buildOffice(plan: any, pal: any) {
    for (let y = 0; y < plan.h; y++) {
      let x = 0;
      while (x < plan.w) {
        if (plan.ground[y][x] === 'X') { const x0 = x; while (x < plan.w && plan.ground[y][x] === 'X') x++; this.solids.add(this.add.zone(((x0 + x) / 2) * T, y * T + 8, (x - x0) * T, T)); }
        else x++;
      }
    }
    const table = plan.meeting?.table;
    if (table) {
      // the meeting table is where projects meet: clicking it (or its sign) opens them
      const zone = this.add.zone((table.x + table.w / 2) * T, (table.y + table.h / 2) * T, table.w * T, table.h * T).setInteractive({ cursor: 'pointer' });
      zone.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; play('ui.open'); emit('parties'); });
      this.terminal = { x: (table.x + table.w / 2) * T, y: (table.y + table.h) * T + 10 };
      const sign = this.add.text((table.x + table.w / 2) * T, table.y * T - 10, '', this.labelStyle(pal, 7)).setOrigin(0.5).setDepth(9999).setInteractive({ cursor: 'pointer' });
      this.setMapLabel(sign, this.company.theme.buildings?.party_hall ?? 'Meeting Room');
      sign.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; play('ui.open'); emit('parties'); });
    }
    const logo = plan.logo;
    if (logo) {
      const zone = this.add.zone((logo.x + logo.w / 2) * T, (logo.y + logo.h / 2) * T, logo.w * T, logo.h * T).setInteractive({ cursor: 'pointer' });
      zone.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; play('ui.open'); emit('company-settings'); });
      this.buildLogoWall(plan);
    }
  }
  /**
   * The lobby's wall panel: the company logo or initial, its name in the main brand color, its slogan, and its website.
   */
  buildLogoWall(plan: any) {
    this.logoWall?.destroy();
    this.logoImg = null;
    const wall = this.logoWall = this.add.container(0, 0).setDepth(3);
    const logo = plan.logo, c = this.company.company, pal = this.company.theme.palette ?? {};
    const brand = this.company.office?.brand?.[0] ?? pal.ink ?? '#1b1622';
    // the painted panel's white board (the plan's block covers its frame too)
    const left = logo.x * T + 3, top = logo.y * T + 1, right = (logo.x + logo.w) * T - 3, bottom = (logo.y + logo.h) * T - 1, mid = (top + bottom) / 2;
    const badge = 24, bx = left + 9 + badge / 2;
    const tint = Phaser.Display.Color.HexStringToColor(brand).color;
    const plate = this.add.graphics();
    plate.fillStyle(tint, 1).fillRoundedRect(bx - badge / 2, mid - badge / 2, badge, badge, 4);
    const initial = this.add.text(bx, mid, (c.name || '?').trim().charAt(0).toUpperCase(), { fontFamily: bodyFont(), fontSize: '14px', fontStyle: 'bold', color: '#ffffff', resolution: 4 }).setOrigin(0.5);
    // beside the badge, centred on it: the name, the slogan (up to two lines), the website
    const tx = bx + badge / 2 + 7, w = right - 6 - tx;
    let host = '';
    if (c.website) { host = String(c.website); try { host = new URL(host).hostname; } catch { /* shown as it was entered */ } host = host.replace(/^www\./, ''); }
    // the slogan wraps to the panel's width and keeps its first two lines (the second ends in an ellipsis when it was longer)
    const LINE = 7.5;
    let slogan: Phaser.GameObjects.Text | null = null, sloganLines = 0;
    if (c.slogan) {
      slogan = this.add.text(tx, 0, c.slogan, { fontFamily: bodyFont(), fontSize: '6px', color: '#5b5560', resolution: 6, wordWrap: { width: w }, lineSpacing: 1 }).setOrigin(0, 0);
      let words = String(c.slogan).split(/\s+/);
      while (slogan.getWrappedText(slogan.text).length > 2 && words.length > 1) { words = words.slice(0, -1); slogan.setText(words.join(' ').replace(/[,.;:–-]+$/, '') + '…'); }
      sloganLines = Math.min(2, slogan.getWrappedText(slogan.text).length);
    }
    const total = 15 + (sloganLines ? sloganLines * LINE + 2 : 0) + (host ? 9 : 0), y0 = mid - total / 2;
    const name = this.add.text(tx, y0, c.name, { fontFamily: bodyFont(), fontSize: '12px', fontStyle: 'bold', color: brand, resolution: 4 }).setOrigin(0, 0);
    wall.add([plate, initial, name]);
    if (name.width > w) name.setScale(w / name.width);
    // one line (the website): shrunk to fit, down to a size that still reads, then cut short with an ellipsis
    const oneLine = (t: Phaser.GameObjects.Text, text: string) => {
      const k = Math.max(0.75, Math.min(1, w / t.width)); t.setScale(k);
      let words = text.split(/\s+/);
      while (t.width * k > w && words.length > 1) { words = words.slice(0, -1); t.setText(words.join(' ').replace(/[,.;:–-]+$/, '') + '…'); }
    };
    let y = y0 + 16;
    if (slogan) { slogan.setY(y); wall.add(slogan); y += sloganLines * LINE + 2; }
    if (host) { const site = this.add.text(tx, y, host, { fontFamily: bodyFont(), fontSize: '6px', fontStyle: 'bold', color: brand, resolution: 6 }).setOrigin(0, 0).setAlpha(0.85); wall.add(site); oneLine(site, host); }
    // The logo takes the badge's place. Ignore a response for a wall that was redrawn while the image loaded.
    void companyLogo(c.id).then(async (blob) => {
      if (!blob || !wall.active) return;
      const url = URL.createObjectURL(blob), img = new Image(); img.src = url;
      try { await img.decode(); } catch { return; } finally { URL.revokeObjectURL(url); }
      if (!wall.active) return;
      if (this.textures.exists('company-logo')) this.textures.remove('company-logo');
      this.textures.addImage('company-logo', img);
      this.logoImg = img;      // the monitors' screensaver shows it too
      const k = badge / Math.max(img.width, img.height);
      plate.clear().fillStyle(0xffffff, 1).fillRoundedRect(bx - badge / 2, mid - badge / 2, badge, badge, 4);
      initial.destroy();
      wall.add(this.add.image(bx, mid, 'company-logo').setScale(k));
    }).catch(() => {});
  }
  /** The painted office and the desk sprites, graded toward the brand by the server. They arrive after the scene starts. */
  async loadOfficeArt(plan: any) {
    const id = this.company.company.id;
    const load = async (asset: 'office' | 'desks' | 'chairs') => {
      const url = URL.createObjectURL(await officeImage(id, asset));
      const img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url);
      return img;
    };
    try {
      // the server may be busy or restarting when the page opens: the painted office is asked for again a few times before giving up
      let got: [HTMLImageElement, HTMLImageElement, HTMLImageElement | null] | null = null;
      for (let attempt = 0; !got; attempt++) {
        try { got = await Promise.all([load('office'), load('desks'), load('chairs').catch(() => null)]); }
        catch (e) { if (attempt >= 7 || !this.sys?.isActive?.()) throw e; await new Promise((r) => setTimeout(r, Math.min(4000, 400 * 2 ** attempt))); }
      }
      const [bg, desks, chairs] = got;
      if (!this.sys?.isActive?.()) return;
      for (const k of ['office-bg', 'office-desks', 'office-chairs']) if (this.textures.exists(k)) this.textures.remove(k);
      this.textures.addImage('office-bg', bg);
      this.add.image(0, 0, 'office-bg').setOrigin(0).setDisplaySize(plan.w * T, plan.h * T).setDepth(0);
      // the reception counter again, on top, sorted by its front edge: the secretary standing behind it is hidden from the waist down
      const f = plan.counter_front, px = bg.width / (plan.w * T);
      if (f) {
        this.textures.get('office-bg').add('counter-front', 0, f.x * T * px, f.y * T * px, f.w * T * px, f.h * T * px);
        this.add.image(f.x * T, f.y * T, 'office-bg', 'counter-front').setOrigin(0).setScale(1 / px).setDepth((f.y + f.h) * T);
      }
      const tex = this.textures.addImage('office-desks', desks)!;
      const cells: Array<{ x: number; y: number; w: number; h: number }> = this.company.office?.cells ?? [];
      cells.forEach((c, i) => tex.add(`desk-${i}`, 0, c.x, c.y, c.w, c.h));
      const chairTex = chairs ? this.textures.addImage('office-chairs', chairs) : null;
      cells.forEach((c: any, i) => { if (c.chair) chairTex?.add(`chair-${i}`, 0, c.x + c.chair.x, c.y + c.chair.y, c.chair.w, c.chair.h); });
      for (const n of this.npcs.values()) {
        const d = plan.desks?.[n.slot], art = d && this.deskArt(d, n.slot);
        if (!art) continue;
        const img = this.add.image(art.left, art.top, 'office-desks', `desk-${art.index}`).setOrigin(0, 0).setScale(art.scale).setDepth((d.y + d.h) * T + 2);
        n.building.setDepth((d.y + d.h) * T + 2).add(img.setPosition(img.x - n.building.x, img.y - n.building.y).setData('y', img.y - n.building.y).setData('overlay', false));
        this.buildUp(n.building, true);
        // the chair again, on top, sorted by its foot like a person: it covers whoever sits on it, not who walks past in front
        const ch = art.cell.chair;
        if (chairTex && ch) { const foot = art.top + (ch.y + ch.h) * art.scale; this.add.image(art.left + ch.x * art.scale, art.top + ch.y * art.scale, 'office-chairs', `chair-${art.index}`).setOrigin(0, 0).setScale(art.scale).setDepth(foot - 1); }
        // the monitors' screens: a canvas each, showing what the teammate is doing; a click opens the big view
        const st = this.screenOf(n.id);
        st.slots = ((art.cell as any).screens ?? []).map((r: any, j: number) => {
          const key = `screen-${n.id}-${j}`;
          if (this.textures.exists(key)) this.textures.remove(key);
          const tex = this.textures.createCanvas(key, Math.round(r.w * 2), Math.round(r.h * 2))!;
          const img = this.add.image(art.left + r.x * art.scale, art.top + r.y * art.scale, key).setOrigin(0).setDisplaySize(r.w * art.scale, r.h * art.scale).setDepth((d.y + d.h) * T + 3).setInteractive({ cursor: 'zoom-in' });
          img.on('pointerdown', (p: Phaser.Input.Pointer) => { if (this.isOnCanvas(p)) this.togglePeek(n.id); });
          return { tex, img };
        });
        st.dirty = true;
      }
    } catch (e) { console.warn('office art', e); if (this.sys?.isActive?.()) toast({ kind: 'error', title: 'The office picture did not load', body: 'Reload the page to try again.' }); }
  }
  /** Where a desk's sprite goes (and its chair, cut from it): the art's cell for this desk, its scale and top-left corner. */
  deskArt(desk: any, slot: number) {
    const cells: Array<{ x: number; y: number; w: number; h: number; chair?: { x: number; y: number; w: number; h: number } }> = this.company.office?.cells ?? [];
    if (!cells.length) return null;
    const index = (slot * 5 + 3) % cells.length, cell = cells[index], scale = (4.6 * T) / cell.w;
    return { index, cell, scale, left: (desk.x + desk.w / 2) * T - cell.w * scale / 2, top: (desk.y + desk.h + 1) * T - cell.h * scale };
  }
  /** A teammate's desk: they sit on its chair (their home is the seat); the desk sprite arrives with the office art. */
  addDesk(c: any, desk: any, pal: any, i: number) {
    makeMember(this, `npc-${c.id}`, c.id);
    // the seat: the chair's middle, under the top of its back (standing room, clear of the desk); a sitter is drawn `lift`
    // higher, so the back covers them from the chest down and their head and shoulders show above it
    const art = this.deskArt(desk, i), chair = art?.cell.chair;
    const bx = chair ? art!.left + (chair.x + chair.w / 2) * art!.scale : desk.seat.x * T + 8;
    const by = chair ? art!.top + (chair.y + chair.h * 0.72) * art!.scale : desk.seat.y * T + 12, lift = chair ? chair.h * 0.12 * art!.scale : 0;
    // they sit only to work: between tasks they stand beside their chair (home), in front of the desk's corner
    const seat = { x: bx, y: by }, stand = { x: bx + 20, y: by + 8 };
    const building = this.add.container(0, 0).setDepth(by - 1);
    const sign = this.add.text((desk.x + desk.w / 2) * T, desk.y * T - 8, '', this.labelStyle(pal, 6)).setOrigin(0.5).setDepth(9999);
    const sprite = this.add.sprite(bx + 20, by + 8, `npc-${c.id}-down-2`).setOrigin(0.5, 1).setScale(this.charScale / CHAR_TEX).setDepth(by + 8).setInteractive({ cursor: 'pointer' });
    sprite.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; this.tryTalk(c.id); });
    const label = this.add.text(bx + 20, by + 10, '', this.labelStyle(pal, 6)).setOrigin(0.5, 0).setDepth(9999);
    this.npcs.set(c.id, { mode: 'home', target: null, rest: 1500 + (i * 977) % 3000, slot: i, id: c.id, look: JSON.stringify(c.look ?? null), sprite, label, building, built: true, sign, home: stand, seat, data: c, frame: 2, dir: 'down', lastX: stand.x, lastY: stand.y, working: false, needs: freshNeeds(), lift });
  }

  addHome(c: any, slot: { x: number; y: number }, pal: any, i: number) {
    const look = c.look;
    makeMember(this, `npc-${c.id}`, c.id);
    const house = makeBuilding(this, c.id, this.company.art, { seed: this.plan.seed, biome: this.plan.biome, mood: this.plan.mood, order: c.order });
    const size = house?.size;
    const geo = homeGeometry(this.plan.doors[i] ?? { x: slot.x, y: slot.y + 2 }, T, size, house?.block);
    // Keep crew outside the whole illustration, including roof overhangs and side walls.
    // The foot anchor at the door stays in front of the building's depth.
    this.homeRects.push({ x: geo.x - (size?.w ?? 64) / 2 - 4, y: geo.top, w: (size?.w ?? 64) + 8, h: geo.y - geo.top });
    const bx = geo.x, by = geo.y;
    // the home is a container of block sprites (walls, roof rows, door, windows, chimney, extras), not one image
    const building = this.add.container(bx, geo.bottom).setDepth(by - 1);
    for (const b of house?.blocks ?? []) building.add(this.add.image(b.x, -b.y, b.tex).setOrigin(0, 0).setScale(1 / TEX).setFlipX(b.flip).setData('y', -b.y).setData('overlay', b.overlay));
    const hit = this.add.zone(bx, geo.bottom - (size?.h ?? 48) / 2, size?.w ?? 48, size?.h ?? 48).setInteractive({ cursor: 'pointer' });
    this.addSolid(geo.solid.x, geo.solid.y, geo.solid.w, geo.solid.h);
    for (const w of geo.walls) this.addSolid(w.x, w.y, w.w, w.h);
    const sign = this.add.text(bx, geo.top - 8, '', this.labelStyle(pal, 7)).setOrigin(0.5).setDepth(9999);
    const sprite = this.add.sprite(bx, by, `npc-${c.id}-down-2`).setOrigin(0.5, 1).setScale(this.charScale / CHAR_TEX).setDepth(by).setInteractive({ cursor: 'pointer' });
    sprite.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; this.tryTalk(c.id); });
    hit.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!this.isOnCanvas(p)) return; this.tryTalk(c.id); });
    const label = this.add.text(bx, by + 2, '', this.labelStyle(pal, 6)).setOrigin(0.5, 0).setDepth(9999);
    this.npcs.set(c.id, { mode: 'home', target: null, rest: 1500 + (i * 977) % 3000, slot: i, id: c.id, look: JSON.stringify(look ?? null), sprite, label, building, built: false, sign, home: { x: bx, y: by }, data: c, frame: 2, dir: 'down', lastX: bx, lastY: by, working: false, needs: freshNeeds() });
  }

  /** Props, ground decor, water and ambient life from the seeded plan. */
  addScenery(plan: any, pal: any) {
    const defs = this.company.art.scenery;
    // water blocks walking: one collider per horizontal run of water cells
    for (let y = 0; y < plan.h; y++) {
      let x = 0;
      while (x < plan.w) {
        if ('wWV'.includes(plan.ground[y][x])) { const x0 = x; while (x < plan.w && 'wWV'.includes(plan.ground[y][x])) x++; this.solids.add(this.add.zone(((x0 + x) / 2) * T, y * T + 8, (x - x0) * T, T)); } else x++;
      }
    }
    for (const g of plan.ground_props) (this.add.image(g.x * T + 3 + ((g.x * 7 + g.y * 3) % 9), g.y * T + 14, `prop-${g.t}-0`).setOrigin(0.5, 1).setScale(1 / TEX).setDepth(1));
    let sway = 0;
    for (const p of plan.props) {
      const def = defs.props[p.t];
      const x = p.x * T + 8, y = p.y * T + 16;
      const img = this.add.image(x, y, `prop-${p.t}-${p.v}`).setOrigin(0.5, 1).setScale(1 / TEX).setDepth(y);
      const geo = propGeometry(def);
      if (geo.solid) this.addSolid(x, y - geo.footHeight / 2, geo.solid, geo.footHeight);
      if (def.sway && sway++ < 90) this.tweens.add({ targets: img, angle: { from: -1.6, to: 1.6 }, duration: 1800 + (p.x * 37 + p.y * 17) % 1400, yoyo: true, repeat: -1, ease: 'Sine.inOut', delay: (p.x * 91) % 1500 });
      if (def.glow) {
        // a soft halo over lamps and crystals
        const col = this.glowColor(defs.biomes[plan.biome], pal);
        this.add.image(x, y - img.displayHeight * 0.75, 'glow').setBlendMode(Phaser.BlendModes.ADD).setTint(Phaser.Display.Color.HexStringToColor(col).color).setScale(0.5 + 0.35 * def.glow).setAlpha(0.35).setDepth(y + 1);
      }
    }
    this.ambient(plan.particles, pal);
  }
  glowColor(biome: any, pal: any) {
    const t: string = biome.roles?.glow ?? 'pal.gold';
    return t.startsWith('pal.') ? pal[t.slice(4)] ?? '#ffd36b' : /^#/.test(t) ? t : pal.gold ?? '#ffd36b';
  }

  /** Slow ambient life over the whole map: fireflies, petals, snow, embers, rain, dust, sparks. */
  ambient(kind: string | undefined, pal: any) {
    if (!kind || kind === 'none') return;
    const W = this.plan.w * T, H = this.plan.h * T;
    const C = (h: string) => Phaser.Display.Color.HexStringToColor(h).color;
    const cfg: Record<string, { n: number; color: () => number; w: number; h: number; vx: number; vy: number; dur: [number, number]; add?: boolean; alpha: number }> = {
      fireflies: { n: 45, color: () => C(pal.gold ?? '#ffd36b'), w: 2, h: 2, vx: 18, vy: -10, dur: [2600, 5200], add: true, alpha: 0.9 },
      petals: { n: 40, color: () => C([pal.danger, pal.parchment, pal.gold][Math.floor(Math.random() * 3)] ?? '#fff'), w: 2, h: 2, vx: 36, vy: 70, dur: [4200, 7000], alpha: 0.85 },
      snow: { n: 90, color: () => 0xffffff, w: 1.5, h: 1.5, vx: 14, vy: 80, dur: [4500, 8000], alpha: 0.9 },
      embers: { n: 36, color: () => C(pal.gold ?? '#ffb347'), w: 1.5, h: 1.5, vx: 14, vy: -70, dur: [3000, 5200], add: true, alpha: 0.9 },
      rain: { n: 110, color: () => C(pal.parchment ?? '#cfe6ff'), w: 1, h: 5, vx: -14, vy: 150, dur: [650, 1100], alpha: 0.35 },
      dust: { n: 26, color: () => C(pal.parchment ?? '#fff'), w: 1.5, h: 1.5, vx: 30, vy: 6, dur: [6000, 10000], alpha: 0.35 },
      sparks: { n: 34, color: () => C(pal.turquoise ?? '#6fd8ff'), w: 2, h: 2, vx: 0, vy: 0, dur: [900, 2200], add: true, alpha: 0.95 },
    };
    const c = cfg[kind];
    if (!c) return;
    for (let i = 0; i < c.n; i++) {
      const r = this.add.rectangle(Math.random() * W, Math.random() * H, c.w, c.h, c.color()).setDepth(15000).setAlpha(0);
      if (c.add) r.setBlendMode(Phaser.BlendModes.ADD);
      const dur = c.dur[0] + Math.random() * (c.dur[1] - c.dur[0]);
      const wob = kind === 'fireflies' ? { x: `+=${(Math.random() - 0.5) * 2 * c.vx}`, y: `+=${(Math.random() - 0.5) * 2 * 14}` } : { x: `+=${c.vx * (dur / 1000) * (0.6 + Math.random() * 0.8)}`, y: `+=${c.vy * (dur / 1000)}` };
      this.tweens.add({ targets: r, ...wob, alpha: { from: 0, to: c.alpha }, duration: dur, yoyo: kind === 'fireflies' || kind === 'sparks', repeat: -1, delay: Math.random() * 3000, ease: kind === 'fireflies' ? 'Sine.inOut' : 'Linear', onRepeat: () => { if (!['fireflies', 'sparks'].includes(kind)) { r.x = Math.random() * W; r.y = c.vy > 0 ? -4 : H + 4; } else { r.x = Math.random() * W; r.y = Math.random() * H; } } });
    }
  }

  /** Apply the latest company state (names, homes, who is waiting for the CEO) to the scene. */
  refresh() {
    const byId = new Map(this.company.crew.map((c: any) => [c.id, c]));
    const pal = this.company.theme.palette ?? {};
    for (const n of this.npcs.values()) {
      const c: any = byId.get(n.id);
      if (!c) continue;
      n.data = c;
      this.setMapLabel(n.label, c.name);
      this.setMapLabel(n.sign, c.home);
      if (!n.built) { n.built = true; this.buildUp(n.building, true); }
      if (n.mark) { n.mark.destroy(); n.mark = undefined; }
      const mark = this.attention.has(n.id) ? '!' : this.browsing.has(n.id) ? '🌐' : null;
      if (mark) {
        n.mark = this.add.text(n.sprite.x, n.sprite.y - 30, mark, { ...this.labelStyle(pal, 12), color: pal.gold ?? '#fc0' }).setOrigin(0.5).setDepth(19000);
        this.tweens.add({ targets: n.mark, y: n.mark.y - 4, duration: 420, yoyo: true, repeat: -1 });
      }
    }
  }

  /** Members with a request for access walk over to the CEO and wait there; once it is answered they go back to what they were doing. */
  setAsking(ids: string[]) {
    this.asking = new Set(ids);
    for (const n of this.npcs.values()) {
      if (this.asking.has(n.id) && !n.askFrom) { n.askFrom = n.mode === 'summoned' ? 'summoned' : 'home'; this.callOver([n.id], 'summoned'); }
      else if (!this.asking.has(n.id) && n.askFrom) { const stay = n.askFrom === 'summoned'; n.askFrom = undefined; if (!stay) this.sendHome([n.id]); }
    }
  }

  tryTalk(id: string) {
    play('ui.open');
    emit('talk', id);
  }
  talkNear() {
    if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (this.near) this.tryTalk(this.near);
    else if (Phaser.Math.Distance.Between(this.player.x, this.player.y, this.terminal.x, this.terminal.y) < 30) { play('ui.open'); emit('parties'); }
    else if (Phaser.Math.Distance.Between(this.player.x, this.player.y, this.helper.x, this.helper.y) < 30) emit('talk', this.companionId);
  }

  /** What a character says out loud is a balloon over its head, drawn with the other balloons (ui/AgentBalloons) so they stack instead of covering each other. */
  balloon(role: string, text: string, ms = 2600) {
    if (!text) return;
    const visible = role === this.companionId ? this.helper.visible : !!this.npcs.get(role)?.sprite.visible;
    if (visible) emit('speech', { role, text, ms });
  }

  particles(x: number, y: number, color: number, count = 8, spread = 14) {
    for (let i = 0; i < count; i++) {
      const p = this.add.rectangle(x, y, 1.5, 1.5, color).setDepth(20000);
      const a = Math.random() * Math.PI * 2, d = spread * (0.4 + Math.random() * 0.6);
      this.tweens.add({ targets: p, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d - 6, alpha: 0, duration: 380 + Math.random() * 220, ease: 'Quad.out', onComplete: () => p.destroy() });
    }
  }

  resetRotation(role: string) {
    const current = this.rotationReactions.get(role);
    if (current) {
      this.rotationReactions.delete(role);
      current.tween.remove(); current.tween.destroy(); current.target.setAngle(0);
    }
    const target = role === this.companionId ? this.helper : this.npcs.get(role)?.sprite;
    target?.setAngle(0);
  }
  setWorking(role: string, working: boolean) {
    const member = this.npcs.get(role); if (member) member.working = working;
    if (this.deskScreens.has(role)) this.screenOf(role).dirty = true;      // the monitors wake up (or go to the screensaver)
    if (member && working) this.leaveSofa(role);
    // work comes first: a teammate on a break (an idle errand) goes straight back to the desk
    if (member && working && member.mode === 'task' && member.base === 'home' && member.idleErrand) { member.queue = []; member.mode = 'home'; member.base = undefined; member.idleErrand = false; member.target = { ...(member.seat ?? member.home) }; member.homing = true; }
    this.resetRotation(role);
  }
  /** Only one tilt per member; every swing starts and ends upright. */
  rotateReaction(role: string, target: Phaser.GameObjects.Sprite, angle: number, duration: number, repeat = 0) {
    this.resetRotation(role);
    const tween = this.tweens.add({ targets: target, angle: { from: 0, to: angle }, duration, yoyo: true, repeat,
      onComplete: () => {
        if (this.rotationReactions.get(role)?.tween !== tween) return;
        this.rotationReactions.delete(role); target.setAngle(0);
      },
    });
    this.rotationReactions.set(role, { target, tween });
  }
  /**
   * Squash a teammate for a moment (reading, bowing, shrugging). Always relative to their normal size (the sprite is
   * drawn from large art at a small scale, so an absolute scaleY like 0.92 would stretch them tall), only one squash at
   * a time, and it always ends at exactly the normal size. The assistant's scale is animated every frame, so it is skipped.
   */
  squash(target: Phaser.GameObjects.Sprite, factor: number, duration: number, extra: Partial<Phaser.Types.Tweens.TweenBuilderConfig> = {}) {
    if (target === this.helper) return;
    const normal = this.charScale / CHAR_TEX * (target === this.player ? CEO_SIZE : 1);
    (target.getData('squash') as Phaser.Tweens.Tween | undefined)?.remove();
    target.setScale(normal);
    const tween = this.tweens.add({ ...extra, targets: target, scaleY: normal * factor, duration, yoyo: true,
      onComplete: () => { if (target.getData('squash') === tween) { target.setData('squash', null); target.setScale(normal); } },
      onStop: () => target.setScale(normal) });
    target.setData('squash', tween);
  }

  /** Visual reaction to an agent event (from packs/core/interactions.yaml). */
  react(role: string, r: any) {
    if (!r) return;
    const target = role === this.companionId ? this.helper : this.npcs.get(role)?.sprite;
    if (!target) return;
    const pal = this.company.theme.palette ?? {};
    const col = (h: string, d: string) => Phaser.Display.Color.HexStringToColor(h ?? d).color;
    switch (r.anim) {
      case 'hammer':
        this.rotateReaction(role, target, -12, 90);
        this.particles(target.x + 6, target.y, col(pal.gold, '#fc0'), 10);
        this.cameras.main.shake(60, 0.0015);
        break;
      case 'bellows': this.particles(target.x, target.y - 8, 0xbbbbbb, 6, 10); break;
      case 'cheer': this.tweens.add({ targets: target, y: target.y - 6, duration: 120, yoyo: true, repeat: 2 }); this.particles(target.x, target.y - 10, 0xffffff, 12, 18); break;
      case 'wince': case 'faint': this.tweens.add({ targets: target, x: target.x + 2, duration: 40, yoyo: true, repeat: 3 }); target.setTint(0xff7777); this.time.delayedCall(300, () => target.clearTint()); break;
      case 'read_scroll': case 'gaze': this.squash(target, 0.92, 120); break;
      case 'think': this.tweens.add({ targets: target, y: target.y - 2, duration: 300, yoyo: true }); break;
      case 'bow': this.squash(target, 0.85, 160); break;
      case 'wave': this.rotateReaction(role, target, 10, 110, 5); break;
      case 'dance': this.rotateReaction(role, target, 8, 140, 7); this.tweens.add({ targets: target, y: target.y - 4, duration: 140, yoyo: true, repeat: 7 }); this.particles(target.x, target.y - 10, col(pal.gold, '#fc0'), 8, 16); break;
      case 'idle': this.resetRotation(role); break;
      case 'shrug': this.squash(target, 0.93, 180, { repeat: 1 }); break;
      case 'sniff': this.tweens.add({ targets: target, y: target.y - 1.5, duration: 160, yoyo: true, repeat: 3 }); break;
      case 'rest': this.squash(target, 0.88, 260, { hold: Math.max(0, (r.ms ?? 2500) - 520) }); break;
    }
    if (r.particles === 'steam') this.particles(target.x, target.y - 4, 0xffffff, 14, 16);
    if (r.balloon) this.balloon(role, r.balloonText ?? '', 1800);
  }

  /** A collision zone for the CEO, which the team walks around too. */
  addSolid(x: number, y: number, w: number, h: number) { this.solids.add(this.add.zone(x, y, w, h)); this.barriers.addCentered(x, y, w, h); }
  /** Is a map point standing room for a member (ground, path, plaza or bridge, outside every home)? */
  walkable(x: number, y: number) {
    const c = this.plan.ground[Math.floor(y / T)]?.[Math.floor(x / T)];
    if (!c || !'0123pPb'.includes(c)) return false;
    return !this.homeRects.some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) && !this.barriers.blocked(x, y);
  }
  placeCrewAtHome() {
    for (const n of this.npcs.values()) {
      if (this.walkable(n.home.x, n.home.y)) continue;
      let best: Pt | null = null, distance = Infinity;
      // Prefer the front or sides of the door, never the back of its roof.
      for (let dy = 0; dy <= T * 8; dy += 4) for (let dx = -T * 8; dx <= T * 8; dx += 4) {
        const d = Math.hypot(dx, dy), x = n.home.x + dx, y = n.home.y + dy;
        if (d < distance && this.walkable(x, y)) { best = { x, y }; distance = d; }
      }
      if (best) { n.home = best; n.sprite.setPosition(best.x, best.y); n.lastX = best.x; n.lastY = best.y; }
    }
  }
  /** Walk each route segment rather than taking a straight line through a house. */
  moveMember(n: Npc, distance: number) {
    if (!n.target) { this.routes.delete(n.id); this.routeJobs.delete(n.id); return; }
    const walkable = (x: number, y: number) => this.walkable(x, y);
    if (!walkable(n.sprite.x, n.sprite.y)) {      // pushed into a prop's edge (by someone else, or a new map): step out to the nearest free spot, or no route can start
      for (let r = 2; r <= 24; r += 2) {
        const free = [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]].map(([dx, dy]) => ({ x: n.sprite.x + dx, y: n.sprite.y + dy })).find((p) => walkable(p.x, p.y));
        if (free) { n.sprite.setPosition(free.x, free.y); break; }
      }
    }
    let route = this.routes.get(n.id);
    if (route?.points[0] && !clearWalk(n.sprite, route.points[0], walkable)) { this.routes.delete(n.id); route = undefined; }
    const now = performance.now();
    const drift = route ? Math.hypot(route.target.x - n.target.x, route.target.y - n.target.y) : Infinity;
    const job = this.routeJobs.get(n.id);
    if (job && Math.hypot(job.target.x - n.target.x, job.target.y - n.target.y) > 32) this.routeJobs.delete(n.id);
    if ((!route || (drift > 1 && (drift > 32 || now - route.at >= 120))) && !this.routeJobs.has(n.id)) {
      const failed = this.failedRoutes.get(n.id);
      if (failed && failed.until > now && Math.hypot(failed.target.x - n.target.x, failed.target.y - n.target.y) < 8 && Math.hypot(failed.from.x - n.sprite.x, failed.from.y - n.sprite.y) < 8) {
        if (!route) n.target = null;
      } else {
        this.navigation ??= new NavigationGrid(walkable, this.plan.w * T, this.plan.h * T, 8, (x, y) => this.onChair(x, y));
        const target = { ...n.target };
        this.routeJobs.set(n.id, { member: n, target, search: this.navigation.search({ x: n.sprite.x, y: n.sprite.y }, target) });
      }
    }
    // Unit/command callers can finish immediately. During update(), all crew share one bounded planning budget.
    if (!this.planningInFrame) this.planRoutes(Infinity, Infinity);
    route = this.routes.get(n.id);
    if (!route) return;
    while (route.points.length) {
      const at = route.points[0], dx = at.x - n.sprite.x, dy = at.y - n.sprite.y, d = Math.hypot(dx, dy);
      // a waypoint (or the goal) that someone is standing on cannot be reached, and pushing past them only circles it: once
      // close, it counts as reached, and the walk goes on to the next one
      if (d < (route.points.length > 1 ? 30 : 18) && d > distance && this.personAt(at, n.id)) { route.points.shift(); continue; }
      if (d > distance) {
        n.sprite.setPosition(n.sprite.x + dx / d * distance, n.sprite.y + dy / d * distance);
        return;
      }
      n.sprite.setPosition(at.x, at.y); distance -= d; route.points.shift();
    }
    if (n.target && Math.hypot(n.target.x - route.target.x, n.target.y - route.target.y) <= 1) n.target = null;
    this.routes.delete(n.id);
  }
  /** Standing at the desk with nothing to do: look around, stretch, sip the coffee, or take a few steps and come back. */
  idleMicro(n: Npc) {
    const pick = <X,>(xs: X[]) => xs[Math.floor(Math.random() * xs.length)], roll = Math.random();
    if (roll < 0.32) { n.lookDir = pick<Direction>(['left', 'right', 'down_left', 'down_right', 'up_left', 'up_right']); n.lookUntil = this.walkT + 1600 + Math.random() * 1600; }
    else if (roll < 0.5) this.react(n.id, { anim: pick(['bow', 'shrug', 'think']), ms: 1300 });
    else if (roll < 0.64) this.react(n.id, { anim: 'gaze', ms: 1800, particles: 'steam' });      // a sip from the mug
    else for (let k = 0; k < 6; k++) {                                                          // a few steps around the desk
      const x = n.home.x + (Math.random() - 0.5) * 48, y = n.home.y + Math.random() * 14;
      if (this.walkable(x, y) && !this.onChair(x, y)) { n.target = { x, y }; break; }
    }
  }
  /** Is someone (a teammate, the CEO or the secretary, not `selfId`) standing on this point? */
  personAt(p: Pt, selfId: string) {
    const R = 11 * this.space, near = (x: number, y: number) => Math.hypot(x - p.x, (y - p.y) * 1.8) < R;
    for (const o of this.npcs.values()) if (o.id !== selfId && o.sprite.visible !== false && near(o.sprite.x, o.sprite.y)) return true;
    if (this.player && near(this.player.x, this.player.y)) return true;
    return !selfId.startsWith('sec:') && this.companionForm !== 'creature' && !!this.helper && near(this.helper.x, this.helper.y);
  }
  /** Round-robin searches keep a crowded following crew from blocking animation or starving one member. */
  planRoutes(nodes = 1024, milliseconds = 2) {
    const deadline = performance.now() + milliseconds;
    while (nodes-- > 0 && this.routeJobs.size && performance.now() < deadline) {
      const [id, job] = this.routeJobs.entries().next().value!;
      this.routeJobs.delete(id);
      if (!job.member.target) continue;
      const result = job.search.next();
      if (!result.done) { this.routeJobs.set(id, job); continue; }
      const { member: n, target } = job;
      if (Math.hypot(n.target!.x - target.x, n.target!.y - target.y) > 32) continue;
      const points = result.value;
      if (!points) {
        this.failedRoutes.set(id, { target, from: { x: n.sprite.x, y: n.sprite.y }, until: performance.now() + 500 });
        if (!this.routes.has(id)) n.target = null;
        continue;
      }
      const walkable = (x: number, y: number) => this.walkable(x, y), pass = this.navigation?.pass ?? walkable;
      while (points.length > 1 && clearWalk(n.sprite, points[1], pass)) points.shift();
      if (!points[0] || !clearWalk(n.sprite, points[0], walkable)) continue;
      this.routes.set(id, { target, points, at: performance.now() }); this.failedRoutes.delete(id);
    }
  }
  /** A random spot in front of the member's home, so they potter about instead of standing still. */
  wanderTarget(n: Npc) {
    // in the office a teammate mostly stays at the desk, and now and then takes a break: the lounge, the coffee bar, the fish
    if (this.plan.kind === 'office') {
      if (Math.random() < 0.22) {
        const breaks: Pt[] = [...(this.plan.lounge?.seats ?? []), this.plan.places?.coffee_bar, this.plan.places?.fish_tank, this.plan.places?.bookshelf].filter(Boolean);
        const b = breaks[Math.floor(Math.random() * breaks.length)];
        if (b) { const spot = this.ringSpot({ x: b.x * T + 8, y: b.y * T + 8 }, 6, n.slot); if (this.walkable(spot.x, spot.y)) { n.breakAt = (this.plan.lounge?.seats ?? []).includes(b) ? 'lounge' : undefined; return spot; } }
      }
      n.breakAt = undefined;
      return { x: n.home.x, y: n.home.y };
    }
    for (let k = 0; k < 8; k++) {
      const x = n.home.x + (Math.random() - 0.5) * 72, y = n.home.y + Math.random() * 40 - 4;
      if (this.walkable(x, y)) return { x, y };
    }
    return { x: n.home.x, y: n.home.y };
  }
  /** Members come to the CEO ('summoned': they follow, also while they wait to ask something) or sit at the meeting table ('gather'). */
  callOver(ids: string[], mode: Mode) {
    for (const id of ids) {
      const n = this.npcs.get(id);
      if (!n) continue;
      // the lowest slot nobody else in this mode holds, so members called one by one never share a spot
      const taken = new Set([...this.npcs.values()].filter((o) => o !== n && (o.mode === mode || o.base === mode)).map((o) => o.slot));
      let slot = 0; while (taken.has(slot)) slot++;
      this.leaveSofa(id);
      n.mode = mode; n.slot = slot; n.queue = []; n.base = undefined; n.wait = 0; n.homing = false; n.autoHome = false;
      this.balloon(id, mode === 'gather' ? '…' : '!', 900);
    }
    // Refresh called members after assigning their slots.
    for (const n of this.npcs.values()) if (n.mode === mode) n.target = this.spotFor(n);
  }
  /** Members go back to their homes (the town terminal's "send home", and the assistant's send_home command). */
  sendHome(ids?: string[]) {
    for (const n of this.npcs.values()) if (!ids || ids.includes(n.id)) { this.leaveSofa(n.id); n.mode = 'home'; n.queue = []; n.base = undefined; n.homing = true; n.target = { x: n.home.x, y: n.home.y }; }
  }

  // ---- game commands: what members DO on the map (checked and spelled out by the server, see packs/core/commands.yaml) ----
  /** A new batch replaces whatever the member was doing; the member goes back to what it was doing before when it is done. */
  runCommands(role: string, commands: any[]) {
    const steps = clampQueue(commands, 12);
    if (!steps.length) return;
    if (role === this.companionId) { this.helperTask = { queue: steps, target: null, wait: 0 }; this.helperReturn = false; return; }
    const n = this.npcs.get(role);
    if (!n) return;
    if (n.mode !== 'task') n.base = n.mode;
    this.leaveSofa(role);
    n.mode = 'task'; n.queue = steps; n.wait = 0; n.target = null; n.autoHome = false; n.idleErrand = false;
  }
  slotOf(role: string) { return [...this.npcs.keys()].indexOf(role) + 1; }
  /** Room to stand around a point: the first free spot of a ring, a different one for each member. */
  ringSpot(c: Pt, r: number, slot: number): Pt {
    const ring = [0.8, 0.2, 1.2, 1.8, 0.5, 1.5, 1.0, 0.0];
    r *= this.space;
    for (const grow of [1, 1.5, 2]) for (let k = 0; k < ring.length; k++) {
      const a = Math.PI * ring[(slot + k) % ring.length], x = c.x + Math.cos(a) * r * grow, y = c.y + Math.sin(a) * r * grow * 0.65 + 6;
      if (this.walkable(x, y)) return { x, y };
    }
    return this.nearestStand({ x: c.x, y: c.y + 8 }) ?? { x: c.x, y: c.y + 8 };
  }
  propSpot(kind: string, from: Pt, role = ''): { stand: Pt; prop: Pt } | null {
    const all = [...(this.plan.props ?? []), ...(this.plan.ground_props ?? [])] as any[];
    // a prop with its own places to stand (the coffee machine, the cups, the aquarium, the coffee table) is used from there, looking
    // at it: the nearest place nobody is at or walking to, else the nearest
    const taken = (s: Pt) => [...this.npcs.values()].some((o) => o.id !== role && (Math.hypot(o.sprite.x - s.x, o.sprite.y - s.y) < 14 || (o.target && Math.hypot(o.target.x - s.x, o.target.y - s.y) < 8)));
    const mine = all.filter((p) => p.t === kind && p.stand && this.walkable(p.stand.x * T, p.stand.y * T))
      .sort((a, b) => Math.hypot(a.stand.x * T - from.x, a.stand.y * T - from.y) - Math.hypot(b.stand.x * T - from.x, b.stand.y * T - from.y));
    const best = mine.find((p) => !taken({ x: p.stand.x * T, y: p.stand.y * T })) ?? mine[0];
    if (best) return { stand: { x: best.stand.x * T, y: best.stand.y * T }, prop: { x: best.look.x * T, y: best.look.y * T } };
    const prop = nearestProp(all, kind, from, T);
    if (!prop) return null;
    const stand = standSpots(prop, T).find((p) => this.walkable(p.x, p.y)) ?? { x: prop.x, y: prop.y + T };
    return { stand, prop };
  }
  /** Is the strip to the coffee bar / aquarium free for `role`? (Frees it when its user is done and has walked out of it.) */
  laneFree(role: string): boolean {
    const l = this.lane; if (!l || l.id === role) return true;
    const h = this.npcs.get(l.id), now = this.walkT;      // the scene's own clock (frame time), which also runs when the tab is in the background
    if (!h || h.mode !== 'task' || now - l.since > 40000 || (l.acting && now > l.until && !inLane(h.sprite))) { this.lane = null; return true; }
    return false;
  }
  placeFor(role: string, to: any, from: Pt): (Pt & { look?: Pt }) | null {
    const slot = this.slotOf(role);
    switch (to?.kind) {
      case 'plaza': return this.plan.lobby ? this.ringSpot({ x: this.plan.lobby.x * T + 8, y: this.plan.lobby.y * T + 8 }, 26, slot) : this.ringSpot(this.terminal, 30, slot);
      case 'ceo': return this.ringSpot({ x: this.player.x, y: this.player.y }, 22, slot);
      case 'home': { if (role === this.companionId) return this.post ?? this.ringSpot({ x: this.player.x, y: this.player.y }, 22, 0); const n = this.npcs.get(role); return n ? this.wanderTarget(n) : null; }
      case 'member': { const o = this.npcs.get(to.id); return o ? this.ringSpot({ x: o.home.x, y: o.home.y }, 16, slot) : null; }
      case 'prop': { const s = this.propSpot(String(to.ref), from, role); return s ? { ...s.stand, look: s.prop } : null; }
    }
    return null;
  }
  faceToward(role: string, at: Pt) {
    if (role === this.companionId) { this.companionDir = facing({ x: this.helper.x, y: this.helper.y }, at, this.companionDir); return; }
    const n = this.npcs.get(role); if (n) n.dir = facing({ x: n.sprite.x, y: n.sprite.y }, at, n.dir);
  }
  markAt(x: number, y: number) {
    const m = this.add.text(x, y - 18, '▼', { fontFamily: bodyFont(), fontSize: '9px', color: (this.company.theme.palette ?? {}).gold ?? '#fc0', resolution: 3 }).setOrigin(0.5).setDepth(20000);
    this.tweens.add({ targets: m, y: y - 12, duration: 380, yoyo: true, repeat: 6 });
    this.time.delayedCall(5000, () => m.destroy());
  }
  /** Begin one step: returns where to walk, how long to wait, and any follow-up step. */
  beginStep(role: string, cmd: any, from: Pt): { target?: Pt; wait?: number; after?: any } {
    switch (cmd?.do) {
      case 'say': { const text = String(cmd.text ?? ''); this.balloon(role, text, Math.min(6000, 1600 + text.length * 60)); return { wait: 1400 }; }
      case 'emote': this.react(role, { anim: String(cmd.kind) }); return { wait: 1100 };
      case 'wait': return { wait: Number(cmd.ms) || 1000 };
      case 'walk_to': { const t = this.placeFor(role, cmd.to, from); return t ? { target: t } : {}; }
      case 'go_home': { const t = this.placeFor(role, { kind: 'home' }, from); return t ? { target: t } : {}; }
      case 'point_to': { const t = this.placeFor(role, cmd.to, from); return t ? { target: t, after: { do: '_point', at: t.look ?? t } } : {}; }
      case 'interact': {
        const kind = String(cmd.with), lane = LANE.has(kind) && this.npcs.has(role);
        // the strip to the bar fits one: whoever comes later waits where they are (at their desk), not in the strip. (A user who gets stuck frees it after 40 s, see laneFree, so the wait always ends.)
        if (lane && !this.laneFree(role) && (cmd._tries ?? 0) < 400) return { wait: 600, after: { ...cmd, _tries: (cmd._tries ?? 0) + 1 } };
        const s = this.propSpot(kind, from, role);
        if (lane) this.lane = s ? { id: role, since: this.walkT, acting: false, until: 0 } : this.lane;
        return s ? { target: s.stand, after: { do: '_act', anim: cmd.anim, ms: cmd.ms, face: s.prop, fx: cmd.fx, lane } } : {};
      }
      case '_act': if (cmd.lane && this.lane?.id === role) { this.lane.acting = true; this.lane.until = this.walkT + (Number(cmd.ms) || 2000); } this.faceToward(role, cmd.face); this.react(role, { anim: cmd.anim, ms: cmd.ms, ...(cmd.fx === 'steam' ? { particles: 'steam' } : {}) }); this.flair(role, cmd.fx, cmd.face, Number(cmd.ms) || 2000); return { wait: Number(cmd.ms) || 2000 };
      case '_sit': { const i = this.freeSofaSeat(from); if (i < 0) return {}; this.sofaTaken[i] = role; const st = this.plan.sofa.seats[i]; return { target: { x: st.x * T, y: st.y * T }, after: { do: '_sat', seat: i, ms: cmd.ms } }; }
      case '_sat': { const n = this.npcs.get(role); if (n) n.sofa = cmd.seat; return { wait: Number(cmd.ms) || 7000 }; }
      case '_stand': this.leaveSofa(role); return {};
      case '_point': this.markAt(cmd.at.x, cmd.at.y); this.react(role, { anim: 'cheer' }); return { wait: 1600 };
      case '_go': return cmd.at ? { target: { x: Number(cmd.at.x), y: Number(cmd.at.y) } } : {};
      case '_face': if (role === this.companionId) this.companionDir = cmd.dir; else { const o = this.npcs.get(role); if (o) o.dir = cmd.dir; } return { wait: Number(cmd.ms) || 1200 };
      case '_reply': { const o = this.npcs.get(cmd.who); if (o) { this.balloon(cmd.who, String(cmd.text ?? ''), 2200); o.needs.social = Math.min(100, o.needs.social + 35); } return { wait: 1800 }; }
      case 'summon': this.callOver(cmd.who ?? [], 'summoned'); return { wait: 800 };
      case 'gather': this.callOver(cmd.who ?? [], 'gather'); return { wait: 800 };
      case 'send_home': this.sendHome(cmd.who ?? []); return { wait: 800 };
      default: return {};
    }
  }
  /** Run a member's queue: walk, then the next step when they arrive; when it is empty they go back to what they were doing. */
  tickTask(n: Npc, dt: number) {
    if ((n.wait ?? 0) > 0) { n.wait! -= dt; return; }
    if (n.target) return;
    const step = n.queue?.shift();
    if (!step) {
      if (n.mode !== 'task') return;
      // after a while away from home, a short pause and the walk back, before the usual pottering
      if (n.base === 'home' && !n.autoHome && Phaser.Math.Distance.Between(n.sprite.x, n.sprite.y, n.home.x, n.home.y) > 40) { n.autoHome = true; n.queue = [{ do: 'wait', ms: 2500 }, { do: 'go_home' }]; return; }
      n.mode = n.base ?? 'home'; n.base = undefined; n.autoHome = false; n.idleErrand = false; n.rest = 3500 + Math.random() * 3500;     // a short while at the desk before the next break
      return;
    }
    const r = this.beginStep(n.id, step, { x: n.sprite.x, y: n.sprite.y });
    if (r.target) n.target = r.target;
    if (r.after) n.queue!.unshift(r.after);
    n.wait = r.wait ?? 0;
  }
  tickHelper(dt: number) {
    const t = this.helperTask!;
    if (t.wait > 0) { t.wait -= dt; return; }
    if (t.target) { if (Math.hypot(t.target.x - this.helper.x, t.target.y - this.helper.y) > 2) return; t.target = null; }
    const step = t.queue.shift();
    if (!step) { this.helperTask = null; this.helperReturn = true; return; }
    const r = this.beginStep(this.companionId, step, { x: this.helper.x, y: this.helper.y });
    if (r.target) t.target = r.target;
    if (r.after) t.queue.unshift(r.after);
    t.wait = r.wait ?? 0;
  }

  /** Is a point on a desk chair (in the office)? Routes go around other people's chairs. */
  onChair(x: number, y: number) {
    if (this.plan?.kind !== 'office') return false;
    for (const st of this.plan.sofa?.seats ?? []) if (Math.abs(x - st.x * T) < 12 && Math.abs(y - st.y * T) < 9) return true;
    for (const n of this.npcs.values()) if (n.seat && Math.abs(x - n.seat.x) < 16 && y > n.seat.y - 18 && y < n.seat.y + 14) return true;
    return false;
  }
  /** The nearest point someone can stand on, searching outward from `p` (below it first: in front of a desk or a sofa). */
  nearestStand(p: Pt, ok = (x: number, y: number) => this.walkable(x, y), reach = T * 4): Pt | null {
    if (ok(p.x, p.y)) return p;
    for (let r = 4; r <= reach; r += 4) {
      // every point on the square ring of radius r, the closest first (a tie goes to the one below: in front of a desk or a sofa)
      let best: Pt | null = null, bestD = Infinity;
      for (let dx = -r; dx <= r; dx += 4) for (let dy = -r; dy <= r; dy += 4) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = p.x + dx, y = p.y + dy, d = Math.hypot(dx, dy) - (dy > 0 ? 0.1 : 0);
        if (d < bestD && ok(x, y)) { best = { x, y }; bestD = d; }
      }
      if (best) return best;
    }
    return null;
  }
  /** Where the CEO's collision box fits: the feet point, with room for the box's width and the body above the feet. */
  ceoFits(x: number, y: number) { return this.walkable(x - 4.5, y - 1) && this.walkable(x + 4.5, y - 1) && this.walkable(x - 4.5, y - 8) && this.walkable(x + 4.5, y - 8); }   // the collision box: 8 wide, from 8 to 2 above the feet
  /** A click: walk there around desks, sofas and walls (or to the nearest standing room, when the click lands on furniture). */
  walkToward(p: Pt) {
    const fits = (x: number, y: number) => this.ceoFits(x, y);
    const goal = this.nearestStand(p, fits);
    if (!goal) return;
    this.playerNav ??= new NavigationGrid(fits, this.plan.w * T, this.plan.h * T, 4, (x, y) => this.onChair(x, y));      // a finer grid than the team's: the CEO's box fits the one-tile strips (the coffee bar) only on their centre line
    const from = { x: this.player.x, y: this.player.y }, search = this.playerNav.search(from, goal);
    let r = search.next(); while (!r.done) r = search.next();
    this.walkPath = r.value ?? [goal]; this.walkStuck = 0; this.walkTo = goal;
  }
  /** The secretary on foot: a teammate's routes and pace toward `to`. Returns whether it is walking. */
  walkHelper(to: Pt, dist: number, errand: boolean, dt: number): boolean {
    const w = this.helperWalker ??= { id: `sec:${this.companionId}`, sprite: this.helper, target: null };
    if (dist <= 2) { w.target = null; if (this.helperReturn) this.helperReturn = false; return false; }
    if (this.helperRetry > 0) { this.helperRetry -= dt; return false; }
    if (!w.target || Math.hypot(w.target.x - to.x, w.target.y - to.y) > 4) w.target = { ...to };
    const before = { x: this.helper.x, y: this.helper.y };
    this.moveMember(w as unknown as Npc, (errand ? 62 : dist > 80 ? 90 : 62) * dt / 1000);
    const mx = this.helper.x - before.x, my = this.helper.y - before.y, moved = Math.hypot(mx, my) > 0.01;
    if (moved) this.companionDir = movementDirection(mx, my, this.companionDir);
    if (!w.target && Math.hypot(to.x - this.helper.x, to.y - this.helper.y) > 2 && !this.routeJobs.has(w.id)) {
      // no way there: skip the errand's walk (the next step runs where the secretary stands), or try the post again in a moment
      if (errand && this.helperTask) this.helperTask.target = null; else this.helperRetry = 1500;
    }
    return moved;
  }
  /** A free spot around the CEO (summoned) or the terminal (gather), one per caller so nobody overlaps. */
  spotFor(n: Npc) {
    const seats = this.plan.meeting?.seats as Pt[] | undefined;
    if (n.mode === 'gather' && seats?.length) {
      // around the meeting table, spread evenly for the size of the meeting (plan.meeting.layouts[k - 1] seats k people)
      const group = [...this.npcs.values()].filter((o) => o.mode === 'gather').sort((a, b) => a.slot - b.slot), rank = Math.max(0, group.indexOf(n));
      const s = (this.plan.meeting?.layouts as Pt[][] | undefined)?.[group.length - 1]?.[rank] ?? seats[rank % seats.length];
      return { x: s.x * T + 8, y: s.y * T + 12 };
    }
    const gather = n.mode === 'gather', c = gather ? this.terminal : { x: this.player.x, y: this.player.y };
    const ring = [0.8, 0.2, 1.2, 1.8, 0.5, 1.5, 1.0, 0.0], r = ((gather ? 34 : this.ceoMoving ? 22 : 25) + Math.floor(n.slot / ring.length) * 14) * this.space;
    // the first free spot of the ring, wider rings in a crowded or narrow place, and never where another teammate is headed
    const claimed = [...this.npcs.values()].filter((o) => o !== n && o.target).map((o) => o.target!), gap = 13 * this.space;
    for (const grow of [1, 1.4, 1.9]) for (let k = 0; k < ring.length; k++) {
      const a = Math.PI * ring[(n.slot + k) % ring.length];
      const x = c.x + Math.cos(a) * r * grow, y = c.y + Math.sin(a) * r * grow * 0.65 + (gather ? 8 : 0);
      if (this.walkable(x, y) && !claimed.some((o) => Math.hypot(o.x - x, (o.y - y) * 1.8) < gap)) return { x, y };
    }
    return this.nearestStand({ x: c.x + (n.slot % 2 ? 1 : -1) * (14 + 10 * Math.floor(n.slot / 2)) * this.space, y: c.y + 6 });
  }

  /** A home appears block by block: walls from the ground up, then the roof rows, then the details. */
  buildUp(home: Phaser.GameObjects.Container, animate: boolean) {
    if (!animate || !this.tweens) return;
    const kids = home.list as Phaser.GameObjects.Image[];
    const order = [...kids].sort((a, b) => Number(a.getData('overlay')) - Number(b.getData('overlay')) || b.getData('y') - a.getData('y') || a.x - b.x);
    order.forEach((img, k) => {
      const y = img.getData('y');
      img.setAlpha(0).setY(y - 10);
      this.tweens.add({ targets: img, y, alpha: 1, duration: 160, delay: 40 * k, ease: 'Back.Out' });
    });
  }

  /**
   * A flying companion: the wings never stop (a quick flap when it travels, a lazy one when it hovers), it bobs up and
   * down, leans into its movement, and a small shadow on the ground shows how high it floats.
   */
  animateHelper(dt: number, travelling: boolean) {
    this.helperBobT += dt;
    const flapMs = travelling ? 55 : 85;
    const frame = walkFrame(this.helperBobT, flapMs);        // the four frames are a wing flap: up, halfway down, down, halfway up
    const bob = Math.sin(this.helperBobT / (travelling ? 170 : 300)) * (travelling ? 0.9 : 1.7);       // world pixels
    const vx = (this.helper.x - this.helperLastX) / Math.max(dt, 1) * 1000;                              // world px per second
    this.helperLastX = this.helper.x;
    const wantLean = Phaser.Math.Clamp(vx / 90, -1, 1) * 9, ease = 1 - Math.exp(-dt / 120);
    this.helperLean += (wantLean - this.helperLean) * ease;
    this.helper.setTexture(`companion-${this.companionDir}-${frame}`).setDepth(this.helper.y);
    this.helper.setOrigin(0.5, 1 + bob / Math.max(1, this.helper.displayHeight)).setAngle(this.helperLean);
    // squash and stretch with the flap, so he feels light
    const base = this.charScale / CHAR_TEX * BEE_SCALE, sq = 1 + [0.01, 0.03, -0.025, 0][frame];
    this.helper.setScale(base / sq, base * sq);
    const sh = this.helperShadow;
    if (sh) { const lift = 1 - Math.min(1, (bob + 2) / 8) * 0.12; sh.setPosition(this.helper.x, this.helper.y + 21).setScale(lift).setAlpha(0.26 - bob * 0.015).setDepth(this.helper.y - 1); }
  }

  /**
   * The secretary at the reception, between commands: it faces the lobby, greets the CEO who walks up, and now and then looks
   * around, sips a coffee, reads through papers or walks along the counter and back.
   */
  tickReception(dt: number) {
    const p = this.post!, near = Math.hypot(this.player.x - this.helper.x, this.player.y - this.helper.y) < 70 * this.space;
    if (near) {
      this.companionDir = facing({ x: this.helper.x, y: this.helper.y }, { x: this.player.x, y: this.player.y }, this.companionDir);
      if (!this.vpGreeted) {
        this.vpGreeted = true;
        const name = this.company.company.name;
        const lines = [`Welcome to ${name}!`, 'Hi boss! 👋', ...timeGreetings(), 'Good to see you!', 'The team is on it.', 'Need anything?'];
        this.balloon(this.companionId, lines[Math.floor(Math.random() * lines.length)], 2200);
      }
      return;
    }
    if (Math.hypot(this.player.x - this.helper.x, this.player.y - this.helper.y) > 140 * this.space) this.vpGreeted = false;
    this.companionDir = 'down';
    this.vpRest -= dt;
    if (this.vpRest > 0) return;
    this.vpRest = 5000 + Math.random() * 7000;
    const along = (dx: number) => ({ x: p.x + dx * T, y: p.y });
    const pick = <X,>(xs: X[]) => xs[Math.floor(Math.random() * xs.length)];
    const plans: any[][] = [
      [{ do: '_face', dir: 'left', ms: 1400 }, { do: '_face', dir: 'right', ms: 1400 }],
      [{ do: '_go', at: along(pick([-2.5, -1.5, 1.5, 2.5])) }, { do: '_face', dir: 'down', ms: 1600 }],
      [{ do: 'emote', kind: 'think' }, { do: 'say', text: pick(['Hmm, the schedule…', 'Checking the inbox.', 'All quiet.']) }],
      [{ do: 'say', text: '☕' }, { do: 'emote', kind: 'sniff' }],
      [{ do: '_face', dir: 'up', ms: 1800 }, { do: '_face', dir: 'down', ms: 600 }],
    ];
    this.runCommands(this.companionId, pick(plans));
  }

  freeSofaSeat(from: Pt) {
    const seats: Pt[] = this.plan.sofa?.seats ?? []; let best = -1, d = Infinity;
    seats.forEach((st, i) => { const dd = Math.hypot(st.x * T - from.x, st.y * T - from.y); if (!this.sofaTaken[i] && dd < d) { best = i; d = dd; } });
    return best;
  }
  /** Get up from the sofa (or give up the seat reserved for the walk there). */
  leaveSofa(role: string) {
    this.sofaTaken.forEach((who, i) => { if (who === role) this.sofaTaken[i] = null; });
    const n = this.npcs.get(role); if (n) n.sofa = undefined;
  }
  /** A little show with an activity, for its duration: steam off the coffee, paper from the printer, bubbles in the tank, music. */
  flair(role: string, fx: string | undefined, at: Pt | undefined, ms: number) {
    if (!fx) return;
    const n = this.npcs.get(role), each = (every: number, fn: () => void) => { for (let t = 0; t < ms - 300; t += every) this.time.delayedCall(t, fn); };
    if (fx === 'paper' && at) each(520, () => this.particles(at.x, at.y - 10, 0xffffff, 5, 10));
    else if (fx === 'bubbles' && at) each(450, () => this.particles(at.x + (Math.random() - 0.5) * 10, at.y - 8, 0x9fd8ff, 4, 8));
    else if (fx === 'music' && n) each(800, () => { this.balloon(role, ['♪', '♫', '♪♪'][Math.floor(Math.random() * 3)], 700); this.particles(n.sprite.x, n.sprite.y - 30, 0xffd166, 5, 14); });
  }
  screenOf(role: string) {
    let st = this.deskScreens.get(role);
    if (!st) { st = { steps: [], working: false, dirty: true, browser: null, slots: [] }; this.deskScreens.set(role, st); }
    return st;
  }
  /** Repaint the desks' screens (four times a second: the cursor blinks, the screensaver drifts) and the open peek. */
  tickScreens(dt: number) {
    if (!this.deskScreens.size && !this.peek) return;
    this.screenClock += dt;
    if (this.screenClock < 250) return;
    this.screenClock = 0;
    const brand = this.company.office?.brand?.[0] ?? '#3a6ea5', initial = (this.company.company.name || '?').trim().charAt(0).toUpperCase(), t = this.walkT;
    for (const [role, st] of this.deskScreens) {
      if (st.dirty || !st.feed) { st.feed = feedOf(st.steps, st.working || !!this.npcs.get(role)?.working); st.dirty = false; }
      st.slots.forEach((s, j) => {
        const view = viewFor(st.feed, st.browser, j, st.slots.length);
        paintScreen(s.tex.getContext(), s.tex.width, s.tex.height, view, st.feed, st.browser, { t, brand, initial, logo: this.logoImg, slot: j });
        s.tex.refresh();
      });
    }
    const pk = this.peek;
    if (pk) {
      if (Math.hypot(this.player.x - pk.at.x, this.player.y - pk.at.y) > 260) { this.closePeek(); return; }
      const st = this.screenOf(pk.role), n = this.npcs.get(pk.role);
      const view = st.browser?.active ? 'browser' : st.feed?.working ? 'terminal' : 'idle';
      const ctx = pk.tex.getContext(), w = pk.tex.width, h = pk.tex.height;
      paintScreen(ctx, w, h, view, st.feed, st.browser, { t, brand, initial, big: true, logo: this.logoImg });
      if (view === 'idle' && n) {
        // between tasks the big screen shows how they are doing: their needs
        const needs: Array<[string, number]> = [['☕ coffee', n.needs.thirst], ['⚡ energy', n.needs.energy], ['🎲 fun', n.needs.fun], ['💬 company', n.needs.social]];
        ctx.fillStyle = 'rgba(10,12,18,0.55)'; ctx.fillRect(w * 0.18, h * 0.22, w * 0.64, h * 0.56);
        ctx.font = '15px sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        ctx.fillStyle = '#fff'; ctx.fillText(`${n.data.name} is between tasks`, w * 0.22, h * 0.3);
        needs.forEach(([label, v], i) => {
          const y = h * 0.4 + i * 30;
          ctx.fillStyle = '#e8e6e3'; ctx.fillText(label, w * 0.22, y);
          ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(w * 0.46, y - 6, w * 0.32, 12);
          ctx.fillStyle = v < 45 ? '#ffb86b' : brand; ctx.fillRect(w * 0.46, y - 6, w * 0.32 * v / 100, 12);
        });
      }
      pk.tex.refresh();
    }
  }
  /** Open (or close) the big view of a teammate's screen, above their desk. */
  togglePeek(role: string) {
    const was = this.peek?.role;
    this.closePeek();
    if (was === role) return;
    const n = this.npcs.get(role), d = n && this.plan.desks?.[n.slot];
    if (!n || !d) return;
    play('ui.open');
    if (this.textures.exists('screen-peek')) this.textures.remove('screen-peek');
    const tex = this.textures.createCanvas('screen-peek', 560, 350)!;
    const W = 150, H = W * 350 / 560, cx = Phaser.Math.Clamp((d.x + d.w / 2) * T, W / 2 + 8, this.plan.w * T - W / 2 - 8), cy = Math.max(H / 2 + 14, d.y * T - H / 2 - 6);
    const frame = this.add.graphics();
    frame.fillStyle(0x1b1d24, 1).fillRoundedRect(-W / 2 - 4, -H / 2 - 13, W + 8, H + 17, 4).lineStyle(1, 0x000000, 1).strokeRoundedRect(-W / 2 - 4, -H / 2 - 13, W + 8, H + 17, 4);
    const title = this.add.text(-W / 2, -H / 2 - 7, `${n.data.name}'s screen`, { fontFamily: bodyFont(), fontSize: '6px', color: '#e8e6e3', resolution: 6 }).setOrigin(0, 0.5);
    const close = this.add.text(W / 2, -H / 2 - 7, '✕', { fontFamily: bodyFont(), fontSize: '6px', color: '#e8e6e3', resolution: 6 }).setOrigin(1, 0.5);
    const img = this.add.image(0, 0, 'screen-peek').setDisplaySize(W, H);
    const box = this.add.container(cx, cy, [frame, img, title, close]).setDepth(20000).setSize(W + 8, H + 17).setInteractive({ cursor: 'pointer' });
    box.on('pointerdown', (p: Phaser.Input.Pointer) => { if (this.isOnCanvas(p)) this.closePeek(); });
    box.setScale(0.6).setAlpha(0); this.tweens.add({ targets: box, scale: 1, alpha: 1, duration: 160, ease: 'Back.Out' });
    this.peek = { role, tex, box, at: { x: (d.x + d.w / 2) * T, y: (d.y + d.h) * T } };
    this.screenClock = 250;
  }
  closePeek() { if (!this.peek) return; this.peek.box.destroy(); this.peek = null; }

  /** The office cat wanders between desks and the lobby, curls up for naps, and trots over when petted. */
  tickCat(dt: number) {
    if (!this.cat) return;
    const catScale = this.catScale;
    if (this.catTarget && this.walkT < this.catStretchUntil) { this.cat.setScale(catScale).setTexture('cat-stretch').setDepth(this.cat.y); return; }     // a stretch first, then off it goes
    if (this.catTarget) {
      const dx = this.catTarget.x - this.cat.x, dy = this.catTarget.y - this.cat.y, d = Math.hypot(dx, dy);
      const step = 36 * dt / 1000;
      if (d <= step || !this.walkable(this.cat.x + (dx / d) * step, this.cat.y + (dy / d) * step)) {
        if (d <= step) { this.cat.x = this.catTarget.x; this.cat.y = this.catTarget.y; }
        this.catTarget = null;
        const bed = this.plan.cat_bed;
        if (this.catToBed && bed) {
          // it hops into the bed and settles for a long nap (about half a minute to a minute), breathing slowly
          this.catToBed = false; this.catOnBed = true; this.catSleeping = true; this.catDir = 'down';
          this.tweens.add({ targets: this.cat, x: bed.x * T, y: bed.y * T, duration: 420, ease: 'Sine.InOut' });
          this.catRest = 30000 + Math.random() * 35000; this.catZzz = this.walkT + 3500;
          emit('speech', { role: 'cat', text: 'zzz…', ms: 2200 });
        }
      } else {
        this.cat.x += (dx / d) * step;
        this.cat.y += (dy / d) * step;
        this.catDir = movementDirection(dx, dy, this.catDir);
        // the sheet draws the right-facing walks; the left-facing ones are those mirrored
        const left = this.catDir.includes('left'), dir = left ? this.catDir.replace('left', 'right') : this.catDir;
        this.cat.setScale(catScale, catScale).setFlipX(left).setTexture(`cat-${dir}-${walkFrame(this.walkT, 110)}`).setDepth(this.cat.y);
        return;
      }
    }
    this.catRest -= dt;
    if (this.catOnBed) {
      // napping in its bed: a soft zzz now and then; when it is rested it stretches and hops down
      if (this.walkT > this.catZzz) { this.catZzz = this.walkT + 9000 + Math.random() * 5000; emit('speech', { role: 'cat', text: 'zzz…', ms: 2400 }); }
      if (this.catRest <= 0) {
        const bed = this.plan.cat_bed;
        this.catOnBed = false; this.catSleeping = false; this.catStretchUntil = this.walkT + 1400;
        if (bed) { this.catTarget = { x: bed.front.x * T, y: bed.front.y * T }; this.cat.x = bed.x * T; this.cat.y = bed.y * T; }
        this.catRest = 4000;
      }
    } else if (this.catRest <= 0) {
      const roll = Math.random();
      const bed = this.plan.cat_bed;
      if (bed && roll < 0.22) {
        // off to its bed in the lounge for a long nap
        this.catSleeping = false; this.catToBed = true;
        this.catTarget = { x: bed.front.x * T, y: bed.front.y * T };
        this.catRest = 120000;                       // (set again when it lies down; this keeps it from deciding anything else on the way)
      } else if (roll < 0.28 + 0.22) {
        this.catSleeping = true;
        this.catRest = 4500 + Math.random() * 4000;
        emit('speech', { role: 'cat', text: 'zzz…', ms: 2200 });
      } else {
        this.catSleeping = false; this.catPose = Math.random() < 0.6 ? 'sit' : 'loaf';
        const spots: Pt[] = [{ x: this.terminal.x + 20, y: this.terminal.y + 10 }, { x: this.player.x + 18, y: this.player.y + 10 }];
        for (const n of this.npcs.values()) spots.push({ x: n.home.x + (Math.random() - 0.5) * 28, y: n.home.y + 8 });
        const pick = spots[Math.floor(Math.random() * spots.length)];
        for (let k = 0; k < 6; k++) {
          const tx = pick.x + (Math.random() - 0.5) * 44, ty = pick.y + (Math.random() - 0.5) * 32;
          if (this.walkable(tx, ty)) { this.catTarget = { x: tx, y: ty }; break; }
        }
        this.catRest = 2500 + Math.random() * 3500;
      }
    }
    if (this.catPoses.size) {
      // resting: curled up asleep (breathing), sitting or lying as a loaf, a stretch when petted
      const pose = this.walkT < this.catStretchUntil ? 'stretch' : this.catSleeping ? 'sleep' : this.catPose;
      const breath = this.catSleeping ? 1 + Math.sin(this.walkT / 520) * 0.025 : 1;
      this.cat.setScale(catScale, catScale * breath).setFlipX(this.catDir.includes('left')).setTexture(this.catPoses.has(pose) ? `cat-${pose}` : `cat-down-${IDLE_FRAME}`).setDepth(this.cat.y);
      return;
    }
    const breath = this.catSleeping ? 0.86 + Math.sin(this.walkT / 420) * 0.03 : 1;
    this.cat.setScale(catScale * (this.catSleeping ? 1.08 : 1), catScale * breath).setTexture(`cat-${this.catDir}-${IDLE_FRAME}`).setDepth(this.cat.y);
  }

  /**
   * How hard a teammate resists being pushed aside by another: someone on the way to their desk (to work) has the right of
   * way, someone standing is in between, someone walking an errand gives way. A seated teammate does not move at all. The
   * tiny part by index only keeps two equals apart.
   */
  resistance(n: Npc, index: number) {
    if (n.seated) return Infinity;
    const toDesk = n.homing || n.working || (!!n.target && !!n.seat && Math.hypot(n.target.x - n.seat.x, n.target.y - n.seat.y) < 4);
    return (toDesk ? 3 : n.target ? 1.5 : 2.2) + index * 0.001;
  }
  /**
   * Soft collision: nobody stands inside another. Two teammates who meet do not push each other half and half (that holds both
   * in place: each one's route pulls straight back): the one with less resistance gives way, sideways as well as back, and for
   * equals the same one always does. A teammate who has not got anywhere for a while sidesteps, then passes through the others
   * for a moment (see update()).
   */
  separate() {
    const MIN = 13 * this.space, SQUASH = 1.8, now = this.walkT;               // feet are wide and flat: y distances count more
    const all = [...this.npcs.values()].filter((n) => n.sprite.visible !== false);
    const fixed: { x: number; y: number }[] = [{ x: this.player.x, y: this.player.y }, ...all.filter((n) => n.seated).map((n) => ({ x: n.sprite.x, y: n.sprite.y }))];
    if (this.companionForm !== 'creature') fixed.push({ x: this.helper.x, y: this.helper.y });
    const walk = (x: number, y: number) => this.walkable(x, y);
    /** Move `n` by `amount` along (ux, uy) (away from the other), with a sideways part toward the side that has room. */
    const give = (n: Npc, ux: number, uy: number, amount: number) => {
      if (amount <= 0.01) return;
      const px = -uy, py = ux, room = (sx: number) => (walk(n.sprite.x + px * 7 * sx, n.sprite.y + py * 7 * sx) ? 1 : 0);
      const side = room(1) >= room(-1) ? 1 : -1;
      const tries: Array<[number, number]> = [[ux + px * side * 0.9, uy + py * side * 0.9], [ux, uy], [px * side, py * side], [px * -side, py * -side]];
      for (const [vx, vy] of tries) {
        const len = Math.hypot(vx, vy) || 1, x = n.sprite.x + (vx / len) * amount, y = n.sprite.y + (vy / len) * amount / SQUASH * 1.0;
        if (clearWalk(n.sprite, { x, y }, walk)) { n.sprite.setPosition(x, y); return; }
      }
    };
    const movers = all.filter((n) => !n.seated && !((n.ghostUntil ?? 0) > now));
    for (let i = 0; i < movers.length; i++) {
      const a = movers[i];
      for (let j = i + 1; j < movers.length; j++) {
        const b = movers[j];
        let dx = a.sprite.x - b.sprite.x, dy = (a.sprite.y - b.sprite.y) * SQUASH, d = Math.hypot(dx, dy);
        if (d >= MIN) continue;
        // someone already sitting at the meeting table does not block the way: the narrow strip behind the table is passable for whoever is still walking to a seat
        if ((a.mode === 'gather' && !a.target && b.target) || (b.mode === 'gather' && !b.target && a.target)) continue;
        if (d < 0.01) { dx = 1; dy = 0; d = 1; }                                   // exactly stacked: split sideways
        const ux = dx / d, uy = dy / d, over = MIN - d;
        const ia = [...this.npcs.keys()].indexOf(a.id), ib = [...this.npcs.keys()].indexOf(b.id), ra = this.resistance(a, ia), rb = this.resistance(b, ib);
        // a's share of the giving way: all of it when it resists less by a clear margin (or is the lower index among equals)
        const ka = Math.abs(ra - rb) < 0.5 ? (ia < ib ? 1 : 0) : rb / (ra + rb) > 0.5 ? 1 : 0;
        give(a, ux, uy, over * ka); give(b, -ux, -uy, over * (1 - ka));
      }
      for (const f of fixed) {
        let dx = a.sprite.x - f.x, dy = (a.sprite.y - f.y) * SQUASH, d = Math.hypot(dx, dy);
        if (d >= MIN) continue;
        if (d < 0.01) { dx = 1; dy = 0; d = 1; }
        give(a, dx / d, dy / d, MIN - d);
      }
    }
  }

  update(_t: number, frameMs: number) {
    if (!this.player) return;
    const dt = Math.min(frameMs, 50);      // after a hidden tab or a long stall the first frame is huge: never let everyone leap along the route
    this.planningInFrame = true;
    const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    const k = this.keys;
    let vx = typing ? 0 : (k.A.isDown || k.LEFT.isDown ? -1 : 0) + (k.D.isDown || k.RIGHT.isDown ? 1 : 0);
    let vy = typing ? 0 : (k.W.isDown || k.UP.isDown ? -1 : 0) + (k.S.isDown || k.DOWN.isDown ? 1 : 0);
    if (vx || vy) { this.walkTo = null; this.walkPath = []; }
    else if (this.walkPath.length) {
      // walk the route turn by turn; give up if something (a teammate, a wall) holds the CEO in place for a while
      while (this.walkPath.length && Math.hypot(this.walkPath[0].x - this.player.x, this.walkPath[0].y - this.player.y) < 3) this.walkPath.shift();
      const at = this.walkPath[0];
      if (at) {
        const dx = at.x - this.player.x, dy = at.y - this.player.y, d = Math.hypot(dx, dy);
        vx = dx / d; vy = dy / d;
        const body = this.player.body as Phaser.Physics.Arcade.Body, moved = Math.hypot(body.deltaX(), body.deltaY());
        this.walkStuck = moved < 0.2 ? this.walkStuck + dt : 0;
        if (this.walkStuck > 500) { this.walkPath = []; vx = vy = 0; this.walkStuck = 0; }
      }
      this.walkTo = this.walkPath[this.walkPath.length - 1] ?? null;
    }
    const len = Math.hypot(vx, vy) || 1;
    this.player.setVelocity((vx / len) * CEO_SPEED, (vy / len) * CEO_SPEED);
    this.playerDir = movementDirection(Math.abs(vx) < 0.35 ? 0 : vx, Math.abs(vy) < 0.35 ? 0 : vy, this.playerDir);
    this.walkT += dt;
    const moving = vx || vy;
    const justStopped = this.ceoMoving && !moving;
    this.ceoMoving = !!moving;
    this.player.setTexture(`ceo-${this.playerDir}-${moving ? walkFrame(this.walkT, 120) : IDLE_FRAME}`);
    this.player.setDepth(this.player.y);

    // companion floats behind the CEO
    const floating = this.companionForm === 'creature';
    if (this.helperTask) this.tickHelper(dt);
    const errand = this.helperTask?.target ?? null;                          // somewhere a command sent the assistant
    const gap = moving ? 18 : 22;
    let tx = this.player.x + (this.playerDir === 'left' ? gap : -gap), ty = this.player.y - (floating ? 20 : moving ? 14 : 16);
    const post = this.post;
    if (!this.helperTask && post) {
      tx = post.x; ty = post.y;
      if (Math.hypot(tx - this.helper.x, ty - this.helper.y) < 2) this.tickReception(dt);
    }
    else if (!this.helperTask) {
      const size = (sprite: Phaser.GameObjects.Sprite, scale = 1) => ({ width: sprite.displayWidth || 16 * this.charScale * scale, height: sprite.displayHeight || 16 * this.charScale * scale });
      const occupied = [this.player, ...[...this.npcs.values()].map(n => n.sprite)].filter(s => s.visible !== false).map(s => ({ x: s.x, y: s.y, ...size(s) }));
      const at = companionPosition({ x: tx, y: ty }, this.player, size(this.helper, floating ? BEE_SCALE : 1), occupied, (x, y) => this.walkable(x, y), this.companionOffset);
      tx = at.x; ty = at.y; this.companionOffset = { x: tx - this.player.x, y: ty - this.player.y };
    }
    if (errand) { tx = errand.x; ty = errand.y; } else if (this.helperTask) { tx = this.helper.x; ty = this.helper.y; }      // busy where it stands
    const dx = tx - this.helper.x, dy = ty - this.helper.y, dist = Math.hypot(dx, dy);
    let following = dist > 1;
    if (!floating) following = this.walkHelper({ x: tx, y: ty }, dist, !!errand, dt);
    else if (following) {
      this.companionDir = movementDirection(dx, dy, this.companionDir);
      if (errand || (this.helperReturn && dist > 24)) { const step = Math.min(dist, (errand ? 70 : 100) * dt / 1000); this.helper.x += dx / dist * step; this.helper.y += dy / dist * step; }
      else { this.helperReturn = false; const ease = 1 - Math.exp(-dt / 160); this.helper.x += dx * ease; this.helper.y += dy * ease; }
    }
    if (floating) this.animateHelper(dt, following);
    else {
      this.helper.setTexture(`companion-${this.companionDir}-${following ? walkFrame(this.walkT, 140) : IDLE_FRAME}`).setDepth(this.helper.y);
      // behind the reception counter the secretary stands right at it: drawn lower, so the counter's front hides its legs
      const f = this.plan.counter_front, behind = f && post && this.helper.x > f.x * T && this.helper.x < (f.x + f.w) * T && this.helper.y < f.y * T && this.helper.y > post.y - 10;
      this.helper.setOrigin(0.5, behind ? 1 - 15 / Math.max(1, this.helper.displayHeight) : 1);
    }
    if (this.cat) this.tickCat(dt);
    this.tickScreens(dt);

    // members potter about their homes, come when called, and face the CEO when close
    const sp = this.space;
    let best: string | null = null, bestD = 26 * sp;
    for (const n of this.npcs.values()) {
      const dp = Phaser.Math.Distance.Between(this.player.x, this.player.y, n.sprite.x, n.sprite.y);
      const office = this.plan.kind === 'office', atDesk = Math.hypot(n.sprite.x - n.home.x, n.sprite.y - n.home.y) < 1.5;
      const atSeat = !!n.seat && Math.hypot(n.sprite.x - n.seat.x, n.sprite.y - n.seat.y) < 1.5;
      const busy = n.mode === 'home' && dp < 30 * sp && !n.homing && !atDesk && !atSeat;   // standing by the CEO, unless sent home
      decay(n.needs, dt, n.working);
      // the CEO comes by their desk: a wave and a greeting, now and then
      if (office && n.mode === 'home' && atDesk && !n.working && dp < 55 * sp && (n.greetAt ?? 0) < this.walkT) {
        n.greetAt = this.walkT + 30000 + Math.random() * 20000;
        this.react(n.id, { anim: 'wave', ms: 1200 });
        this.balloon(n.id, (() => { const l = ['Hi boss!', ...timeGreetings(), 'Need me?', 'Hey there 👋']; return l[Math.floor(Math.random() * l.length)]; })(), 1800);
      }
      if (n.queue?.length || n.mode === 'task') this.tickTask(n, dt);
      if (n.mode === 'summoned' && (dp > 40 * sp || justStopped)) n.target = this.spotFor(n);
      // at the meeting: back to the seat if something moved them off it (a route that failed, a push)
      if (n.mode === 'gather' && !n.target) { const seat = this.spotFor(n); if (seat && Math.hypot(seat.x - n.sprite.x, seat.y - n.sprite.y) > 6) n.target = seat; }
      // working: to the desk, sit down and type; done: get up and stand beside the chair
      if (office && n.seat && n.working && n.mode === 'home' && !atSeat && !n.target) { n.target = { ...n.seat }; n.homing = true; }
      if (office && n.seat && !n.working && n.mode === 'home' && atSeat && !n.target) n.target = { ...n.home };
      if (!n.target && n.mode === 'home' && !busy && !n.working) {
        n.rest -= dt;
        if (n.rest <= 0) {
          n.rest = 3000 + Math.random() * 5000;
          if (!office) n.target = this.wanderTarget(n);
          else if (!atDesk) { n.target = { ...n.home }; n.homing = true; }
          else {
            // idle at the desk: see to a need (a coffee, the sofa, the fish, a chat with a colleague at their desk)
            const partners = [...this.npcs.values()].filter((o) => o !== n && o.mode === 'home' && !o.working && !o.target && Math.hypot(o.sprite.x - o.home.x, o.sprite.y - o.home.y) < 1.5).map((o) => o.id);
            const next = nextActivity(n.needs, { partners, last: n.lastActivity, avoid: this.laneFree(n.id) ? [] : [...LANE] });
            if (next) {
              n.lastActivity = next.id;
              this.runCommands(n.id, next.steps); n.idleErrand = true;
              // a shared activity (coffee talk): the colleague goes along
              const mate = next.partner && next.partnerSteps ? this.npcs.get(next.partner) : null;
              if (mate) { this.runCommands(mate.id, next.partnerSteps!); mate.idleErrand = true; mate.needs.social = Math.min(100, mate.needs.social + 55); mate.needs.thirst = Math.min(100, mate.needs.thirst + 55); }
            } else { n.rest = 2500 + Math.random() * 3000; this.idleMicro(n); }      // nothing needed: a small thing to do while waiting, not a statue
          }
        }
      }
      if (n.target && !(busy && n.mode === 'home')) {
        const speed = (n.mode === 'home' ? 26 : 62) * dt / 1000;
        this.moveMember(n, speed);
      }
      if (n.homing && !n.target) n.homing = false;
      // not getting anywhere (others in the way): sidestep after a moment, then pass through them for a moment
      n.chkT = (n.chkT ?? 0) + dt;
      if (n.chkT >= 400) {
        const moved = n.chk ? Math.hypot(n.sprite.x - n.chk.x, n.sprite.y - n.chk.y) : 99;
        n.stuckT = n.target && !n.seated && moved < 2 ? (n.stuckT ?? 0) + n.chkT : 0;
        n.chk = { x: n.sprite.x, y: n.sprite.y }; n.chkT = 0;
        if (n.stuckT >= 800 && !((n.sideUntil ?? 0) > this.walkT) && n.target) {
          const dx = n.target.x - n.sprite.x, dy = n.target.y - n.sprite.y, len = Math.hypot(dx, dy) || 1, px = -dy / len, py = dx / len;
          const room = (k: number) => this.walkable(n.sprite.x + px * k * 8, n.sprite.y + py * k * 8);
          n.sideVec = room(1) || !room(-1) ? { x: px, y: py } : { x: -px, y: -py }; n.sideUntil = this.walkT + 600;
          this.routes.delete(n.id);
        }
        if (n.stuckT >= 2000) { n.ghostUntil = this.walkT + 1500; n.stuckT = 0; this.routes.delete(n.id); }
      }
      if ((n.sideUntil ?? 0) > this.walkT && n.sideVec) {
        const x = n.sprite.x + n.sideVec.x * 34 * dt / 1000, y = n.sprite.y + n.sideVec.y * 34 * dt / 1000;
        if (clearWalk(n.sprite, { x, y }, (px, py) => this.walkable(px, py))) n.sprite.setPosition(x, y);
      }
      const mx = n.sprite.x - n.lastX, my = n.sprite.y - n.lastY;
      const walking = Math.hypot(mx, my) > 0.01;
      const table = n.mode === 'gather' && !n.target ? this.plan.meeting?.table : null;       // seated in a meeting: face the table
      n.dir = walking ? movementDirection(mx, my, n.dir)
        : table ? movementDirection((table.x + table.w / 2) * T - n.sprite.x, (table.y + table.h / 2) * T - n.sprite.y, n.dir)
        : dp < 30 * sp ? movementDirection(this.player.x - n.sprite.x, this.player.y - n.sprite.y, n.dir) : n.dir;
      // in the office a working teammate sits on the chair, facing the screens and typing; idle at the desk they face the room
      const onSofa = n.sofa !== undefined && !n.target;      // a nudge from a neighbour does not turn them away from the room
      n.seated = office && n.mode === 'home' && !n.target && !walking && atSeat;
      // taking a break by the lounge sofa on their own: standing in front of its cushions or the coffee table they face the room, not the sofa
      const atLounge = office && n.breakAt === 'lounge' && n.mode === 'home' && !walking && !n.target && !n.seated && !onSofa;
      if (atLounge) n.dir = 'down';
      if (onSofa) n.dir = 'down';                     // resting by the sofa: standing in front of it, facing us (the sofa behind them)
      else if (n.seated) n.dir = 'up';
      else if (office && atDesk && !walking && dp >= 30 * sp && n.mode === 'home') n.dir = (n.lookUntil ?? 0) > this.walkT && n.lookDir ? n.lookDir : 'down';
      const f = onSofa ? IDLE_FRAME : n.seated ? (n.working ? walkFrame(this.walkT, 230) : IDLE_FRAME) : n.working || walking ? walkFrame(this.walkT, 140) : IDLE_FRAME;
      n.frame = f; n.sprite.setTexture(`npc-${n.id}-${n.dir}-${f}`).setDepth(n.sprite.y);
      // seated: drawn a little up on the chair; typing: the head nods a little with the keys
      const up = n.seated ? (n.lift ?? 0) + (n.working && f % 2 ? 0.8 : 0) : 0;
      n.sprite.setOrigin(0.5, 1 + up / Math.max(1, n.sprite.displayHeight));
      n.lastX = n.sprite.x; n.lastY = n.sprite.y;
      // followers walk in a tight group: their names would overlap, and the nearest one is named by the prompt;
      // at the terminal they spread out, so first names fit
      n.label.setPosition(n.sprite.x, n.sprite.y + 2).setVisible(n.sprite.visible && n.mode !== 'summoned');
      const want = n.mode === 'gather' ? n.data.name.split(/\s+/)[0] : n.data.name;
      this.setMapLabel(n.label, want);
      if (n.mark) n.mark.setX(n.sprite.x);
      if (dp < bestD) { bestD = dp; best = n.id; }
    }
    this.planRoutes(); this.planningInFrame = false;
    this.separate();
    // Separation changes final positions: keep labels and draw order on those positions, not the previous frame's.
    for (const n of this.npcs.values()) { n.sprite.setDepth(n.sprite.y); n.label.setPosition(n.sprite.x, n.sprite.y + 2); n.lastX = n.sprite.x; n.lastY = n.sprite.y; }
    const shown: Phaser.Geom.Rectangle[] = [], toCeo = (n: Npc) => Math.hypot(n.sprite.x - this.player.x, n.sprite.y - this.player.y);
    for (const n of [...this.npcs.values()].filter((n) => n.label.visible).sort((a, b) => toCeo(a) - toCeo(b))) {
      const b = n.label.getBounds();
      if (shown.some((s) => Phaser.Geom.Rectangle.Overlaps(s, b))) n.label.setVisible(false); else shown.push(b);
    }
    this.helper.setDepth(this.helper.y);
    const followers = [...this.npcs.values()].filter((n) => n.mode === 'summoned' || (n.mode === 'task' && n.base === 'summoned')).map((n) => n.id).join(',');
    if (followers !== this.followersKey) { this.followersKey = followers; emit('following', followers ? followers.split(',') : []); }
    if (best !== this.near) {
      this.near = best;
      emit('near', best);
    }
    if (best) {
      const n = this.npcs.get(best)!;
      this.prompt.setVisible(true).setPosition(n.sprite.x, n.sprite.y - n.sprite.displayHeight - 4).setText(`E · \u2068${n.data.name}\u2069`);
    } else this.prompt.setVisible(false);
  }
}
