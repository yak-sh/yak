import { derivedEid } from '@yaks/graph/identity'
// Mossvale, a little voxel RPG that whoever is here plays together. This is
// the page: it grows the ground round home's fire off its own thread
// (grown.ts) while it opens the store and asks who you are and which of your
// heroes to play, and then runs the frame: the player's hands (input.ts), a step of the
// game on the graph (play.ts), the work at the nodes and the stations
// (work.ts), the stage (cast.ts, nodes.ts, papers.ts), the bits and numbers
// (fx.ts), the glass (hud.ts, and its action bar, bar.ts), what was said
// (chatbox.ts) and the panels over it (map.ts, pack.ts, board.ts,
// journal.ts, station.ts, notices.ts, menu.ts, and the deals with a
// villager, dealbox.ts). The world is one ground of many regions, and the
// page draws the chunks within sight of the hero (world.ts), grown and
// meshed in the workers as they come near. A hero returns to their last
// saved position.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import {
  frameLoop,
  keepUp,
  quality,
  renderer as makeRenderer,
} from '@yaks/stage/render'
import { conversations } from './conversations.ts'
import { ABILITIES, type Ability, useAbilities } from './abilities.ts'
import { effect, helps } from './ability-effects.ts'
import { bar } from './bar.ts'
import { board } from './board.ts'
import { useBeasts, useDens } from './beasts.ts'
import { figureOf, FIGURES, sizeOf } from './figure.ts'
import { pendingSpawns } from './spawn.ts'
import { aim, bearing, type Cam, depth, moveLook, steer } from '@yaks/stage/cam'
import { cast } from './cast.ts'
import { shotSource } from './combat.ts'
import { groundRay, pickRay } from '@yaks/stage/aim'
import type { chatbox } from './chatbox.ts'
import { companion } from './companion.ts'
import { companionView } from './companion-view.ts'
import { type Act, dealbox } from './dealbox.ts'
import { deals, type View } from './deals.ts'
import { fires } from './fires.ts'
import { exploration } from './explore.ts'
import { map } from './map.ts'
import { menu } from './menu.ts'
import { type Outcome, practice, type Result } from './trial-play.ts'
import { coach } from './trial-view.ts'
import { type Match, stamp } from './trials.ts'
import { dressVale } from './ui-style.ts'
import { BUILD, hero, type Puppet, stature } from './figures.ts'
import { type Kind } from './fx.ts'
import { bits, overlay } from '@yaks/stage/fx'
import { glyphText } from './glyphs.ts'
import { sunAt } from './day.ts'
import { shoalAt } from './herd.ts'
import { LODES, nodesNear } from './gather.ts'
import { findsNear, richFind, WAYS } from './trails.ts'
import { tracks } from './tracks.ts'
import { type Visit, visitOf } from './visit.ts'
import {
  capacity,
  chartFine,
  marked,
  meshed,
  template,
  useBuildingDesigns,
  useGraph,
  useThemeRows,
} from './grown.ts'
import { gateCard } from './gate.ts'
import { type Clock, hud } from './hud.ts'
import { releaseNotice } from './release.ts'
import { guide, tasksOf, tracked } from './journal.ts'
import { journal } from './journalbook.ts'
import { pack } from './pack.ts'
import { pace } from '@yaks/stage/pace'
import { LINK, parties } from './party.ts'
import { partybox } from './partybox.ts'
import { byKey } from './panel.ts'
import { character } from './character.ts'
import { anyLook, anyName } from './make.ts'
import { dialoguePortraits, portrait } from './portrait.ts'
import { listen } from './input.ts'
import type { ControlsState } from '@yaks/game/controls'
import { loading } from '@yaks/game/loading'
import { idb } from '@yaks/client'
import { preferences } from './settings.ts'
import { rooted } from './willow-plan.ts'
import { meter, shapeBytes } from '@yaks/stage/meter'
import { nodes } from './nodes.ts'
import { friendlyKey, interaction, prompted, workTarget } from './interact.ts'
import { type Board, noticeboard, notices } from './notices.ts'
import { papers } from './papers.ts'
import { ITEMS, useItems } from './items.ts'
import { GRADES, piece, RARITIES, type Rarity } from './rarity.ts'
import type { Held } from './rules.ts'
import { HOME, levelOf, LEVELS, type Spot } from './levels.ts'
import { connect, type Hero, type Me, vocabulary } from './net.ts'
import { type Event, type Frame, game, type Vec3 } from './play.ts'
import { FOES } from '@yaks/voxel/three'
import type { Place } from './place.ts'
import { formOf, SKILLS } from './skills.ts'
import { walled, within } from './solid.ts'
import { sound } from './sound.ts'
import { spellFx } from './spell_fx.ts'
import { burstOwnsImpact, damageLabel, spellLight } from './spell-light.ts'
import { flares } from '@yaks/stage/flares'
import { icon, refreshSprites } from './sprites.ts'
import { station } from './station.ts'
import { pageState } from './page-state.ts'
import { voices } from './voicebox.ts'
import { COARSER } from '@yaks/voxel/stream'
import {
  type Affects,
  CHUNK,
  floorUnder,
  groundAt,
  hearthNear,
  hearthOf,
  keepIn,
  roofOver,
  vale,
  VOXEL,
  withoutSpent,
} from './terrain.ts'
import { scenery, shelves } from './kept.ts'
import { TRADES } from './trades.ts'
import { ledger } from './tradebook.ts'
import { preview as tradePreview } from './trade-preview.ts'
import { world } from './world.ts'
import { village } from './village.ts'
import { arriveOf } from './ways.ts'
import { type Job, type Work, working } from './work.ts'

let link = new URL(location.href)
let directPlay = link.searchParams.get('play') == '1'
let test = link.searchParams.get('utm_source') == 'agent-check' ||
  navigator.webdriver
let playable = false
let postPlayed = (how: 'ready' | 'died', seconds: number) => {
  void fetch('https://yaks.app/api/played', {
    method: 'POST',
    mode: 'no-cors',
    credentials: 'omit',
    referrerPolicy: 'origin',
    keepalive: true,
    body: `/games ${how} ${seconds}${test ? ' test' : ''}`,
  }).catch(() => {})
}
let finishLoading = loading({
  name: 'mossvale',
  say: (how, seconds) => {
    if (how == 'died') postPlayed(how, seconds)
  },
})

let canvas = document.querySelector<HTMLCanvasElement>('.Stage')!
let gate = document.querySelector<HTMLElement>('.Gate')!
let card = gateCard(gate.querySelector<HTMLElement>('.Gate_Card')!)
let glass = document.querySelector<HTMLElement>('.Hud')!
releaseNotice(glass, gate)

let phone = matchMedia('(pointer: coarse)').matches
let drawing = () => {
  try {
    return makeRenderer(
      canvas,
      innerWidth,
      innerHeight,
      Math.min(devicePixelRatio, phone ? 1.6 : 2),
    )
  } catch (error) {
    if (!String(error).includes('Error creating WebGL context')) throw error
    card.graphicsUnavailable()
    finishLoading()
  }
}
// Without 3D there is no game to start: the card offers another try, and the
// page waits there.
let base = new URL('api/', document.baseURI)
let words = vocabulary(base)
let identity = fetch(new URL('me', base)).catch(() => null)
let renderer = drawing() ?? await new Promise<never>(() => {})
// Its depth fits each level's fog as the level is shown (cam.ts `depth`).
let camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight)
let fit = () => {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.fov = innerWidth < innerHeight ? 68 : 55
  camera.updateProjectionMatrix()
}
fit()
addEventListener('resize', fit)

let opening = connect(base, await words, {
  // Keeps the page-only rows, a signed-out player's settings, in this browser.
  vault: globalThis.indexedDB ? idb({ name: 'mossvale' }) : false,
})
// Workers read generated scenery from a page graph with no store watches.
let ground = scenery()
keepIn(shelves(ground, phone ? { ground: 100, walls: 100, planted: 160 } : {}))
useGraph(ground.graph)
// The world, shops, crafting and item pictures read store designs. Start
// asking who is here alongside the watches, then grow ground from them.
let asking = opening.me(identity)
// Resolve returning heroes as soon as the identity and region designs allow.
let prefs = preferences(opening.client)
let preferencesReady = asking.then(prefs.open)
let hadThemes = false
let hadBuildings = false
let redraw: (affects: Affects, kinds?: Set<string>) => void = () => {}
let regionReady = opening.designs([
  {
    name: 'theme_design',
    use: (rows) => {
      let affects = useThemeRows(rows)
      if (hadThemes) redraw(affects)
      hadThemes = true
    },
  },
  {
    name: 'building_design',
    use: (rows) => {
      let { affects, kinds } = useBuildingDesigns(rows)
      if (hadBuildings) redraw(affects, kinds)
      hadBuildings = true
    },
  },
])
// Keep the small terrain answer ahead of the rules. Figures and spawn data
// must still be installed before creatures can be rendered or fought.
let rulesReady = Promise.all([
  opening.designs([
    {
      name: 'item_design',
      use: (rows) => {
        useItems(rows)
        refreshSprites()
      },
    },
    { name: 'ability_design', use: useAbilities },
    {
      name: 'beast_design',
      use: useBeasts,
      also: ['combat', 'loot', 'sounds'],
    },
    { name: 'den', use: useDens },
    { name: 'alias', also: ['key'] },
  ]),
  opening.figures(),
  opening.spawnKinds(),
]).then(() => performance.mark('mossvale:rules'))
let visitor = Promise.all([asking, regionReady]).then(async ([me]) => {
  let heroes = me.reads ? await opening.heroes(me) : []
  performance.mark('mossvale:visitor')
  return { me, heroes }
})
await Promise.all([preferencesReady, regionReady])
performance.mark('mossvale:terrain-designs')
// Terrain and its first chunk use the store's region and building designs.
let net = opening.world()
// The voxel edge the ground is grown at, in metres: the player's own choice, or
// `?voxel=0.125` to compare. Any edge that divides a chunk's side will do.
let VOX = [
  Number(new URLSearchParams(location.search).get('voxel')),
  prefs.get('graphics').voxel ?? 0,
].find((n) => n >= 0.125 && n <= 2 && Number.isInteger(CHUNK / n)) ?? VOXEL
let v = vale(VOX)
// Willow Row (willow-row.ts) is on for whoever opened `?look=willow`, on every
// visit after, until they open `?look=plain`.
let asked = new URLSearchParams(location.search).get('look')
let chosen = asked == 'willow' || asked == 'plain' ? asked : undefined
if (chosen && chosen != prefs.get('graphics').look) {
  void prefs.set('graphics', { look: chosen })
}
let fine = (chosen ?? prefs.get('graphics').look) == 'willow'
chartFine(fine)
// Kick off the actual spawn terrain before building the HUD and other panels.
let hearth = (): Spot => hearthOf(HOME) ?? arriveOf(HOME)
let w = world(
  v,
  {
    capacity,
    chunk: (ci, ck, lod) => meshed(VOX * COARSER[lod], ci, ck, lod == 0, fine),
    template,
    marks: marked,
  },
  phone,
  fine,
)
redraw = (affects, kinds) => w.refresh(affects, kinds)
depth(camera, w.fog)
if (phone) w.sun.shadow.mapSize.set(1024, 1024)
let [homeX, homeZ] = hearth()
w.focus.set(homeX, 0, homeZ)
let firstGround = w.near().then(() =>
  performance.mark('mossvale:spawn-terrain')
)
// Give the store and the first ground request a head start over kit CSS.
let stylesReady = dressVale().catch(reportError)

let talk = conversations(net)
let deal = deals(net, talk)
let folk = village(net, deal, talk)
let camp = fires(net)
let explored = exploration(net)
// A friend's invitation link names the inviting hero; the party keeps the
// invitation, so the address drops it and a reload does not bring it back.
let party = parties(net, { link: link.searchParams.get(LINK) })
if (link.searchParams.has(LINK)) {
  link.searchParams.delete(LINK)
  history.replaceState(history.state, '', link.href)
}
let g = game(net, folk.at)
// The circuits' ways that are lit near the hero, this frame.
let litWays: ReadonlySet<string> = new Set()
let toil = working(
  net,
  (x, z, r, natural, target) => [
    ...nodesNear(x, z, r, natural, target),
    ...target ? [] : findsNear(v, x, z, r, net.now()),
  ],
  (n, now) =>
    LODES[n.lode].trade == 'fish'
      ? shoalAt(n, now)
      : { running: richFind(n, litWays, now) },
)
let prints = tracks(w.scene, v)
let walking = withoutSpent(
  fine ? rooted(v) : v,
  (p) => toil.spent(p, net.now()),
)
let helper = companion(net)
let typing = false
// The keyboard is someone else's while a name or a line is written, or while
// someone is talked to.
let elsewhere = () => typing || h.talking || !!chat?.typing
let uiState = pageState(undefined, opening.client)
let controlId = derivedEid(`Controls|${uiState.owner}`)
let hands = listen(canvas, glass, elsewhere, {
  get: () => ({
    entity: { eid: controlId },
    // The gestures are this page's; how the player steers is their setting.
    Controls: {
      ...uiState.row(controlId)
        .Controls as import('@yaks/game/controls').ControlsBundle['Controls'],
      ...prefs.get('steering'),
    },
  }),
  onChange: (b) => {
    let { swapped, strafe, hide_cursor } = b.Controls as ControlsState
    let was = prefs.get('steering')
    if (
      swapped != was.swapped || strafe != was.strafe ||
      hide_cursor != was.hide_cursor
    ) void prefs.set('steering', { swapped, strafe, hide_cursor })
    uiState.mutate([b as import('@yaks/graph').Bundle])
  },
})
let h = hud(glass, hands.press, elsewhere, uiState)
// What the look costs this device, one tap away in the tray.
let frames = meter(), painted = 0
if (fine) {
  glass.classList.add('Hud-willow')
  document.addEventListener('visibilitychange', () => {
    frames.clear()
    painted = 0
  })
  h.gauge(() => {
    let p = frames.read()
    return p
      ? [
        `${p.fps.toFixed(1)} fps`,
        `${p.mean.toFixed(1)} ms a frame`,
        `95% under ${p.slow.toFixed(1)} ms`,
        `${(shapeBytes(w.scene) / 1e6).toFixed(1)} MB of shapes`,
      ]
      : ['Measuring…']
  })
}
let marks = overlay(h.layer, camera, h.under)
let chat: ReturnType<typeof chatbox> | undefined
let chatMe: Me | undefined
let chatLoading: Promise<ReturnType<typeof chatbox> | undefined> | undefined
let chatClosed = false
let chatTriggers = new AbortController()
let loadChat = () =>
  chatLoading ??= import('./chatbox.ts').then(({ chatbox }) => {
    if (chatClosed) return
    chat = chatbox(
      glass,
      h.orbs.chat,
      net,
      marks,
      folk,
      (cmd, submit) => net.command(cmd.name, cmd.args, submit),
    )
    chatTriggers.abort()
    if (chatMe) chat.me(chatMe)
    return chat
  }).catch((error) => {
    chatLoading = undefined
    reportError(error)
    return undefined
  })
let converse = (slash = false) => {
  if (chat) chat.converse(slash)
  else void loadChat().then((box) => box?.converse(slash))
}
h.orbs.chat.button.addEventListener('click', () => converse(), {
  signal: chatTriggers.signal,
})
addEventListener('keydown', (e) => {
  if (glass.hidden || (e.key != 'Enter' && e.key != '/')) return
  if (
    e.target instanceof HTMLElement && (e.target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))
  ) return
  if (e.key == '/' && (e.altKey || e.ctrlKey || e.metaKey)) return
  e.preventDefault()
  converse(e.key == '/')
}, { signal: chatTriggers.signal })
addEventListener('pagehide', (e) => {
  if (e.persisted) return
  chatClosed = true
  chatTriggers.abort()
  chat?.close()
})
let m = map(
  h.panels.map,
  (to) => g.travel(to, camp.known()),
  fine ? v : undefined,
)
let p = pack(h.panels.bag, {
  wear: g.wear,
  take: g.take,
  choose: g.choose,
  practice: startPractice,
})
let you = character(h.panels.character, {
  restyle: (l) => {
    net.restyle(l)
    h.toast('Your new look is kept.')
  },
  typing: (on) => typing = on,
  paint: portrait(renderer, BUILD),
})
let bench = station(h.panels.craft, {
  make: toil.make,
  upgrade: toil.upgrade,
}, uiState)
let actions = bar(h.acts)
let skills = board(h.panels.skills, {
  practice: startPractice,
  learn: (id) => {
    g.learn(id)
    h.toast(`${SKILLS[id].name} learned`, { tone: 'gain' })
    sound.quest()
  },
  respec: () => {
    g.respec()
    h.toast('Every skill forgotten. Spend the points again.')
  },
})
let log = journal(h.panels.journal, { pin: g.pin }, uiState)
let trades = ledger(h.panels.trades, tradePreview, uiState)
// A quest taken from a notice board is pinned while it is on offer, so the
// way to whoever gives it is tracked; a villager's job is agreed to.
let notes = noticeboard(h.panels.notices, {
  take: (n) => {
    let said = n.job
      ? deal.agree(n.job.giver.id, n.job.eid)
      : (g.pin(n.id, true), `Tracked: ${n.title}. Find ${n.from}.`)
    if (!said) return
    h.toast(said, { tone: 'big' })
    sound.quest()
  },
})
// What the hero chose about a deal with a villager.
let chooseDeal = (a: Act, v: View) => {
  if (a == 'refuse') return deal.refuse(v.giver.id, v.eid)
  let s = last?.sheet
  let said = a == 'agree'
    ? deal.agree(v.giver.id, v.eid)
    : s
    ? deal.hand(v.giver.id, v.eid, s)
    : null
  if (!said) return
  h.toast(said, { tone: a == 'hand' ? 'gain' : 'big' })
  sound.quest()
}
let dealt = dealbox(h.panels.deal, chooseDeal)
let roster = partybox(h.panels.party, party, h.toast)

let dust = bits(w.scene, true, 400)
let glow = bits(w.scene, false, 300)
let magic = spellFx(dust, glow)
// Willow Row draws abilities from their rows, with light of their own; its
// lamps stand unlit from the start, so no spell compiles a shader.
let calm = matchMedia('(prefers-reduced-motion: reduce)').matches
let spells = fine
  ? spellLight(
    bits(w.scene, false, phone ? 120 : 240, { solid: true }),
    bits(w.scene, true, phone ? 80 : 120),
    flares(w.scene, calm ? 0 : phone ? 1 : 2),
  )
  : null
let stage = cast(w.scene, v, marks, BUILD, glow, fine)
let helperView = companionView(w.scene, glass)
let bounty = nodes(w.scene, v, marks, glow, phone)
let pins = papers(w.scene, v, marks, phone)

// The tilt the camera starts at, and how far it has eased from it toward a
// landmark down the road (vista.ts). A tilt the player chose is left alone.
let resting = NaN, tipped = 0
let GLANCE = 0.24
// The camera (cam.ts) follows the hero.
let cam: Cam = {
  yaw: 0,
  pitch: 0.42,
  dist: phone ? 11 : 9.5,
  reach: 9,
  x: NaN,
  y: 0,
  z: 0,
  shake: 0,
  snap: false,
  orbiting: false,
  lift: 0,
}
// Whether the camera goes straight to the hero next frame, rather than easing
// there. It keeps its place until then, since the rest of a frame reads it.
let jump = false
let target = new THREE.Vector3()
let mouseRay = new THREE.Raycaster()
let friendly = ''
// Where the hero stands, as the camera follows them.
let feet = new THREE.Vector3()

// The microphone (voicebox.ts): off until the player turns it on, from the
// tray's button, whose tap the browser may ask the player about.
let voice = voices(net, h.mic)
h.orbs.mic.button.addEventListener('click', () => void voice.toggle())
// The menu: the vale's sound, camera, frame rate and ground detail. Reloading through
// this tab keeps its hero, and the store keeps its position.
let frameRate: 30 | 60 = 60
prefs.follow(() => {
  let l = prefs.get('loudness')
  sound.mute(l.muted)
  sound.music.mute(l.music_muted)
  for (let name of ['music', 'effects', 'voice'] as const) {
    if (sound[name].level != l[name]) sound[name].set(l[name])
  }
  frameRate = prefs.get('graphics').frames == 30 ? 30 : 60
})
// A slider is heard as it moves and kept once let go.
let save = (name: 'music' | 'effects' | 'voice') =>
  void prefs.set('loudness', { [name]: sound[name].level })
let loud = (name: 'effects' | 'voice') => ({
  get level() {
    return sound[name].level
  },
  set: sound[name].set,
  save: () => save(name),
})
let settings = menu(h.panels.menu, {
  muted: () => sound.muted,
  mute: () => void prefs.set('loudness', { muted: !sound.muted }),
  music: {
    get level() {
      return sound.music.level
    },
    set: sound.music.set,
    save: () => save('music'),
    get muted() {
      return sound.music.muted
    },
    toggle: () =>
      void prefs.set('loudness', { music_muted: !sound.music.muted }),
  },
  effects: loud('effects'),
  voice: loud('voice'),
  swapped: hands.swapped,
  swap: hands.swap,
  hidesCursor: hands.hidesCursor,
  hideCursor: hands.hideCursor,
  strafes: hands.strafes,
  strafe: hands.strafe,
  voxel: {
    current: VOX,
    // Kept, the size is read back after the reload; where it can't be, the
    // address carries it.
    apply: async (size) => {
      let url = new URL(location.href)
      if (await prefs.set('graphics', { voxel: size })) {
        url.searchParams.delete('voxel')
      } else url.searchParams.set('voxel', String(size))
      history.replaceState(history.state, '', url.href)
      location.reload()
    },
  },
  frames: {
    get current() {
      return frameRate
    },
    set: (rate) => void prefs.set('graphics', { frames: rate }),
  },
})

// Who is playing: one of your heroes, or a new one made at the gate.
let look = anyLook()
let lookOf = (eid: string) => {
  let mine = net.who(eid) ?? look
  return { tint: mine.tint, hair: mine.hair, skin: mine.skin }
}
let playing = false
let starting = false
let preview: Puppet | null = null
let posed = ''
let dress = () => {
  let colours = [look.tint, look.hair, look.skin].join()
  if (preview && posed == colours) return
  posed = colours
  if (preview) w.scene.remove(preview.root)
  preview = hero(BUILD, look)
  let [hx, hz] = hearth()
  let x = hx, z = hz + 4
  preview.root.position.set(x, groundAt(v, x, z), z)
  preview.root.rotation.y = 0.5
  w.scene.add(preview.root)
}

// Play a hero at their saved position, or a new one at Mossvale's fire.
let reedVisit: Visit['reeds']
let litVisit: Visit['lit']
let begin = async (
  eid: string,
  stored: Place | null = null,
  welcome = '',
) => {
  if (starting) return
  starting = true
  card.entering(true)
  try {
    net.choose(eid)
    await Promise.all([net.settle(), stylesReady])
    let visit = visitOf(new URL(location.href), net.now())
    if (visit) {
      net.visit(visit.at)
      g.spare()
    }
    reedVisit = visit?.reeds
    litVisit = visit?.lit
    let place = visit?.place ?? stored
    if (place) g.resume(place)
    stage.prepare(eid, lookOf(eid), g.sheet())
    if (preview) w.scene.remove(preview.root)
    preview = null
    playing = true
    cam.yaw = visit?.yaw ?? 0
    cam.pitch = resting = innerWidth < innerHeight ? 0.6 : 0.42
    cam.dist = phone ? 11 : 9.5
    // The camera starts behind the hero, wherever they stand.
    jump = true
    cam.snap = true
    cam.orbiting = false
    gate.remove()
    glass.hidden = false
    if (welcome) h.toast(welcome, { tone: 'big' })
    canvas.focus()
  } catch (e) {
    reportError(e)
  } finally {
    starting = false
    card.entering(false)
  }
}

let enterNew = () => {
  look.name ||= anyName()
  return begin(net.create(look), null, `Welcome to Mossvale, ${look.name}.`)
}

// Make a hero, or go `back` to the heroes there are.
let make = (who: Me, back: (() => void) | null) => {
  look.name ||= anyName()
  card.make(who, look, {
    changed: dress,
    typing: (on) => typing = on,
    enter: () => {
      if (starting) return
      look.name ||= anyName()
      typing = false
      enterNew()
    },
    back,
  })
  dress()
  idleGate = true
}

// Choose one of your heroes, or make another.
let choose = (who: Me, heroes: Hero[]) => {
  // The hero played last is the likeliest pick: their rows load meanwhile.
  let at = (o: Hero) => o.position?.at ?? 0
  if (heroes.length) {
    net.prepare(heroes.reduce((a, b) => at(b) > at(a) ? b : a).eid)
  }
  card.choose(who, heroes, (o) => {
    begin(o.eid, o.position, `Welcome back, ${o.name}.`)
  }, () => make(who, () => choose(who, heroes)))
  idleGate = true
}

let clockOf = (d: number): Clock =>
  d < 0.22 || d > 0.8 ? 'night' : d < 0.3 ? 'dawn' : d < 0.7 ? 'day' : 'dusk'

// An ability's shape drawn in dust and light where it is done: a sweep
// before the hero, a ring about them, a flare for what they do to
// themselves, a puff where a dash sets off.
let flourish = (id: string, a: Ability, at: THREE.Vector3, yaw: number) => {
  let spot = (ang: number, r: number) =>
    new THREE.Vector3(
      at.x + Math.sin(ang) * r,
      at.y + 0.6,
      at.z + Math.cos(ang) * r,
    )
  let tint = a.tint ?? 0xf4ecd8
  let fire = a.element == 'fire'
  let sparks = fire ? glow : dust
  if (a.shape == 'arc') {
    for (let i = -4; i <= 4; i++) {
      sparks.emit(
        spot(yaw + (i / 4) * (a.arc ?? 1.2), 1.6 + (a.far ?? 0)),
        tint,
        2,
        {
          speed: 1.2,
          up: 1,
          life: 0.4,
          size: fire ? 0.16 : 0.1,
          flame: fire,
          halo: fire,
        },
      )
    }
  }
  if (id == 'blaze') {
    glow.emit(at.clone().setY(at.y + 1.4), tint, 12, {
      speed: 0.7,
      up: 2,
      life: 0.45,
      size: 0.13,
      flame: true,
    })
  }
  if (a.shape == 'ring' && a.element != 'earth') ring(at, a.far ?? 2, tint)
  if (aids(a) && !a.element) {
    glow.emit(at.clone().setY(at.y + 1), tint, 26, {
      speed: 1.6,
      up: 1.5,
      life: 0.8,
      size: 0.08,
      fall: -0.5,
      halo: true,
    })
  }
  if (effect(a.effects, 'dash') && a.element != 'shadow') {
    dust.emit(at.clone().setY(at.y + 0.2), tint, 10, {
      speed: 2,
      up: 1,
      life: 0.4,
      size: 0.12,
    })
  }
}
// Whether a move looks and sounds like help, whatever shape a skill gives it.
let aids = (a: Ability) =>
  a.shape == 'self' || a.shape == 'ally' ||
  !effect(a.effects, 'damage') && a.effects.some(helps)
// Dust thrown up in a ring `r` about `at`.
let ring = (at: THREE.Vector3, r: number, tint: number) => {
  for (let i = 0; i < 18; i++) {
    let a = (i / 18) * Math.PI * 2
    dust.emit(
      new THREE.Vector3(
        at.x + Math.sin(a) * r,
        at.y + 0.3,
        at.z + Math.cos(a) * r,
      ),
      tint,
      2,
      { speed: 1.5, up: 2, life: 0.5, size: 0.12 },
    )
  }
}
// Abilities of mine landing over a place, once their shots get there.
let bursts: {
  at: THREE.Vector3
  r: number
  tint: number
  when: number
  fire: boolean
  id: string
}[] = []

// A thing come into the bag, found or made: its toast, named and coloured as
// it rolled (rarity.ts), and the finer it is, the bigger the moment.
let got = (held: Held, at: THREE.Vector3) => {
  let t = piece(held), r = t.rarity
  let legend = r == 'legendary'
  h.toast(
    `${legend ? 'Legendary! ' : ''}${t.name}${held.n > 1 ? ` ×${held.n}` : ''}`,
    { tone: legend ? 'special' : 'gain', rarity: r, face: icon(held.kind) },
  )
  glow.emit(at, GRADES[r].light, legend ? 40 : 8, {
    speed: legend ? 3 : 1.5,
    up: legend ? 4 : 2,
    life: legend ? 1.2 : 0.6,
    size: legend ? 0.1 : 0.07,
    fall: 2,
  })
  if (r == 'epic' || legend) sound.spoil(null, 'epic')
  else sound.pick([at.x, at.y, at.z])
}

// A piece finer than common falling to the ground: it lights up and rings
// out, and a legendary shakes the ground, bursts, and says so.
let spoiled = (r: Rarity, at: THREE.Vector3) => {
  sound.spoil([at.x, at.y, at.z], r)
  if (RARITIES.indexOf(r) < RARITIES.indexOf('epic')) return
  let legend = r == 'legendary'
  glow.emit(at.clone().setY(at.y + 0.5), GRADES[r].light, legend ? 60 : 24, {
    speed: legend ? 5 : 3,
    up: legend ? 6 : 3,
    life: legend ? 1.6 : 1,
    size: legend ? 0.14 : 0.09,
    fall: 2,
  })
  if (legend) {
    for (let y = 0; y < 8; y += 0.5) {
      glow.emit(at.clone().setY(at.y + y), GRADES[r].light, 2, {
        speed: 0.3,
        up: 1.5,
        life: 1.8,
        size: 0.12,
        fall: -1,
      })
    }
    cam.shake = Math.max(cam.shake, 0.3)
    h.toast(
      `Something ${GRADES[r].name.toLowerCase()} fell!`,
      { tone: 'special', rarity: r },
    )
  }
}

let react = (e: Event, heroAt: THREE.Vector3) => {
  let p = (a: [number, number, number]) => new THREE.Vector3(...a)
  let float = (text: string, at: THREE.Vector3, kind: Kind) =>
    marks.float(text, at, kind)
  if (e.type == 'hit') {
    float(damageLabel(e.dmg, fine), p(e.at), e.great ? 'great' : 'hit')
    let m = stage.headOf(e.eid)
    dust.emit(
      m ?? p(e.at),
      figureOf(e.beast)?.dust ?? 0xd8c8a8,
      e.great ? 14 : 7,
      {
        speed: 3.5,
        up: 3,
      },
    )
    let element = e.by && ABILITIES[e.by]?.element
    if (spells) {
      // The number floats 0.4 m over its head; the sparks fly off its middle.
      let middle = p(e.at)
      middle.y -= 0.4 + sizeOf(e.beast) / 2
      spells.hit(ABILITIES[e.by ?? ''], middle, heroAt, !!e.great)
    } else if (element) {
      let at = element == 'earth'
        ? p(e.at).setY(groundAt(v, e.at[0], e.at[2]))
        : m ?? p(e.at)
      magic.hit(element, at)
    }
    if (
      !spells && ITEMS[last?.sheet.worn.main?.kind ?? '']?.family == 'sword'
    ) {
      glow.emit(m ?? p(e.at), 0xffd040, e.great ? 16 : 9, {
        speed: 3.5,
        up: 1.2,
        life: 0.3,
        size: 0.065,
        fall: 6,
        halo: true,
      })
    }
    sound.hit(e.eid, e.great)
    cam.shake = Math.max(cam.shake, e.great ? 0.22 : 0.08)
  } else if (e.type == 'struck') {
    float(damageLabel(e.dmg, fine), p(e.at), 'ally')
    sound.struck(e.eid)
  } else if (e.type == 'whiff') sound.whiff(net.hero, e.family)
  else if (e.type == 'roll') {
    dust.emit(p(e.at), 0xc9b896, 6, {
      speed: 1.4,
      up: 1,
      life: 0.5,
      size: 0.12,
    })
    sound.roll(net.hero)
  } else if (e.type == 'dodge') {
    float('Dodged!', p(e.at), 'dodge')
    sound.dodge(net.hero)
  } else if (e.type == 'hurt') {
    float(`-${damageLabel(e.dmg, fine)}`, p(e.at), 'hurt')
    sound.hurt(net.hero)
    cam.shake = Math.max(cam.shake, 0.18)
  } else if (e.type == 'fall') {
    dust.emit(p(e.at), figureOf(e.beast)?.dust ?? 0xaaaaaa, 22, {
      speed: 4,
      up: 4,
      life: 0.9,
      size: 0.16,
    })
    sound.fall(e.eid)
  } else if (e.type == 'xp') float(`+${e.n} xp`, p(e.at), 'xp')
  else if (e.type == 'loot') {
    got({ eid: e.piece, kind: e.item, n: e.n, rarity: e.rarity }, p(e.at))
  } else if (e.type == 'spoil') spoiled(e.rarity, p(e.at))
  else if (e.type == 'level') {
    h.toast(`Level ${e.lvl}! You feel stronger.`, { tone: 'big' })
    glow.emit(heroAt, 0xffd45a, 40, {
      speed: 3,
      up: 3,
      life: 1.2,
      size: 0.09,
      fall: 1,
    })
    sound.level()
  } else if (e.type == 'heal') {
    float(`+${e.n}`, p(e.at), 'heal')
    glow.emit(heroAt, 0x8ff07a, 16, {
      speed: 1,
      up: 2.5,
      life: 0.9,
      size: 0.07,
      fall: -1,
    })
    sound.heal(net.hero)
  } else if (e.type == 'faint') sound.fall(net.hero)
  else if (e.type == 'rise') h.toast('Back on your feet, by the fire.')
  else if (e.type == 'travel') {
    h.toast(`${levelOf(e.to)?.name ?? e.to}`, { tone: 'big' })
    sound.quest()
  } else if (e.type == 'say') h.toast(e.text)
  else if (e.type == 'wear') {
    let t = ITEMS[e.item]
    if (t) {
      h.toast(
        `${t.slot == 'main' || t.slot == 'off' ? 'In hand' : 'On'}: ${
          piece({ eid: e.piece, kind: e.item, rarity: e.rarity }).name
        }`,
        { tone: 'gain', rarity: e.rarity, face: icon(e.item) },
      )
    }
  } else if (e.type == 'shot') {
    let row = e.ability ? ABILITIES[e.ability] : undefined
    let flame = spells && row ? row.element == 'fire' : e.flame
    stage.fly(
      e.kind,
      e.from,
      e.to,
      e.ms,
      flame,
      shotSource.get(e) ?? trial?.hero ?? net.hero ?? undefined,
      fine && burstOwnsImpact(row),
    )
    if (e.kind == 'bolt') spells?.shot(p(e.from), p(e.to), e.ms, flame, row)
    sound.whiff(net.hero)
  } else if (e.type == 'ability') {
    // Mine as my skills make it; the others' as the row has it.
    let mine = e.by == (trial?.hero ?? net.hero)
    let a = (mine && last ? formOf(e.id, last.sheet.learned) : undefined) ??
      ABILITIES[e.id]
    if (!mine) stage.doing(e.by, e.id)
    let foot = p(e.at)
    float(a.name, foot.clone().setY(foot.y + 2.5), 'ability')
    if (spells) {
      let from = e.from && p(e.from)
      spells.cast(a, foot, e.yaw, from, e.to && p(e.to))
    } else flourish(e.id, a, foot, e.yaw)
    if (!spells && a.element) {
      magic.cast(a.element, foot, a.far)
      if (e.from) magic.travel(a.element, p(e.from), p(e.to ?? e.at))
    }
    if (aids(a)) sound.heal(e.by)
    else if (a.element == 'fire') sound.fire(e.by)
    else sound.whiff(e.by)
  } else if (e.type == 'burst') {
    bursts.push({
      at: p(e.at),
      r: e.r,
      tint: ABILITIES[e.id]?.tint ?? 0xf4ecd8,
      when: performance.now() + e.ms,
      fire: ABILITIES[e.id]?.element == 'fire',
      id: e.id,
    })
  } else if (e.type == 'held') float('Held!', p(e.at), 'dodge')
  else if (e.type == 'block') {
    float('Blocked!', p(e.at), 'dodge')
    sound.dodge(net.hero)
    glow.emit(heroAt, 0xffe08a, 12, { speed: 2, up: 1, life: 0.4, size: 0.07 })
  } else if (e.type == 'ward') float(`Warded ${e.n}`, p(e.at), 'ward')
}

// What the work at a node or a station did: chips flying at each stroke, and
// what it gave or made flying to the hero with the xp it was to their trade;
// and a station worked opens its sheet, or folds it away.
let worked = (e: Work) => {
  let v3 = (a: Vec3, up: number) => new THREE.Vector3(a[0], a[1] + up, a[2])
  if (e.type == 'stroke') {
    let wet = e.trade == 'fish' || e.trade == 'cauldron'
    let up = e.trade == 'fish' ? 0.05 : e.trade == 'cauldron' ? 1 : 0.6
    dust.emit(v3(e.at, up), e.chip, 6, {
      speed: wet ? 1.2 : 2,
      up: wet ? 3 : 2.5,
      life: 0.5,
      size: 0.08,
    })
    sound.stroke(e.at, e.trade)
    if (!wet) cam.shake = Math.max(cam.shake, 0.04)
  } else if (e.type == 'station') {
    if (bench.at == e.craft) bench.close()
    else if (job) bench.open(e.craft, job.trades)
  } else if (e.type == 'board') notes.toggle()
  else if (e.type == 'got') {
    got(
      { eid: e.piece ?? '', kind: e.item, n: e.n, rarity: e.rarity },
      target.clone().setY(target.y + 1),
    )
    marks.float(
      `+${e.xp} ${TRADES[e.trade].name}`,
      target.clone().setY(target.y + 1.2),
      'xp',
    )
    sound.done(e.at, e.trade)
  } else if (e.type == 'upgraded') {
    let t = piece({
      eid: e.piece,
      kind: e.item,
      rarity: e.rarity,
      plus: e.plus,
      gain: e.gain,
    })
    h.toast(
      `Upgraded: ${t.name}`,
      { tone: 'gain', rarity: t.rarity, face: icon(e.item) },
    )
    glow.emit(v3(e.at, 1), GRADES[t.rarity].light, 24, {
      speed: 2,
      up: 2.5,
      life: 0.9,
      size: 0.08,
      fall: 1,
    })
    marks.float(
      `+${e.xp} ${TRADES[e.trade].name}`,
      target.clone().setY(target.y + 1.2),
      'xp',
    )
    sound.done(e.at, e.trade)
    sound.spoil(null, 'rare')
  } else if (e.type == 'trade') {
    let t = TRADES[e.trade]
    h.toast(`${t.name} ${e.lvl}!`, { tone: 'big', face: glyphText(t.icon) })
    glow.emit(target, 0x9fe07a, 24, {
      speed: 2,
      up: 2.5,
      life: 1,
      size: 0.08,
      fall: 1,
    })
    sound.level()
  } else h.toast(e.text)
}

let greeted = new Map<string, boolean>()
let talkingPeer: string | null = null
let likenesses = dialoguePortraits(renderer, BUILD)
let offerTalk = (giver: NonNullable<Frame['talk']>, offer: View) => {
  talkingPeer = null
  h.panels.deal.close()
  h.talk(
    {
      offer,
      name: giver.name,
      hears: !!folk.near(),
      looks: folk.looks(giver.id),
      portrait: likenesses.of(giver),
    },
    {
      accept: () => chooseDeal('agree', offer),
      refuse: () => chooseDeal('refuse', offer),
    },
  )
}
let talkTo = async () => {
  let giver = last?.talk
  if (!giver) return
  let player = net.hero
  let { words: greets, done } = await folk.greeting(
    giver.id,
    giver.greets,
    greeted.get(player ?? ''),
  )
  if (last?.talk?.id != giver.id || net.hero != player) return
  talkingPeer = null
  let next = giver.next
  let standing = last ? deal.standing(last.sheet, giver.id) : []
  let offer = standing.find((v) => v.state == 'open')
  // A villager's offer uses the same Talk card as a quest they offer.
  if (!offer && standing.length) {
    dealt.open(giver.id, giver.name)
  }
  folk.engage(giver.id)
  if (offer) {
    offerTalk(giver, offer)
    converse()
    return
  }
  h.talk(
    {
      quest: next?.quest ?? null,
      state: next?.state ?? 'done',
      have: next?.have ?? 0,
      greets,
      name: giver.name,
      note: giver.id == 'pip' ? greets : null,
      link: giver.id == 'pip'
        ? { href: '/village-tasks/', label: 'Village Tasks' }
        : null,
      hears: !!folk.near(),
      looks: folk.looks(giver.id),
      portrait: likenesses.of(giver),
    },
    {
      accept: () => {
        if (!next) return
        g.accept(next.quest)
        h.toast(`Quest taken: ${next.quest.title}`, { tone: 'big' })
        sound.quest()
      },
      hand: () => {
        if (!next) return
        if (next.quest.id == 'pip-slimes') {
          void fetch(new URL('quest/pip', document.baseURI), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ player }),
          }).then(async (response) => {
            let awarded = await response.json()
            if (!response.ok) throw new Error(awarded.error)
            if (net.hero != player) return
            sound.quest()
            if (!h.talking) {
              h.talk({
                name: giver.name,
                portrait: likenesses.of(giver),
                awarded: awarded.goods,
                xp: awarded.xp,
                title: next.quest.title,
              })
            }
          }).catch((error) =>
            h.toast(
              error instanceof Error
                ? error.message
                : 'Pip’s reward could not be saved.',
            )
          )
          return
        }
        for (let e of g.handIn(next.quest)) react(e, target)
        folk.news(
          next.quest.giver,
          `${
            last?.sheet.name ?? 'A hero'
          } did what you asked: ${next.quest.title}.`,
        )
        sound.quest()
      },
    },
  )
  if (giver.id == 'pip' && player && done != null) greeted.set(player, done)
  converse()
}
let talkToPeer = () => {
  let peer = last?.peer
  if (!peer) return
  talkingPeer = peer.eid
  let together = party.members.some((m) => m.eid == peer.eid)
  h.talk({
    player: true,
    name: peer.name,
    message: !party.canJoin
      ? 'Sign in to invite heroes to a party.'
      : together
      ? 'You are in the same party. Open the party sheet to see where everyone is.'
      : 'Travel and talk together, wherever the road takes you.',
    invite: party.canJoin && !together,
  }, {
    invite: () => {
      void party.invite(peer.eid).then((sent) =>
        h.toast(
          sent
            ? `Invited ${peer.name} to your party.`
            : 'Could not send the invitation. Try again.',
        )
      )
    },
  })
}

let last: Frame | null = null
let trial: ReturnType<typeof practice> = null
let outcome: Outcome | null = null
let coachView = coach(glass, () => finishPractice(trial?.result ?? 'left'))
let returnYaw = 0

function startPractice(match: Match) {
  if (!last || trial) return
  trial = practice(net.client.vocab, net.now, walking, last, match)
  if (!trial) {
    h.toast('Practice needs clear ground at a village fire.')
    return
  }
  returnYaw = cam.yaw
  last = null
  cam.yaw = trial.start.yaw + Math.PI
  jump = true
  h.panels.bag.close()
  h.panels.skills.close()
  h.talk(null)
  h.work(null)
  outcome = null
  friendly = ''
  job = null
  coachView(match)
}

function finishPractice(result: Result) {
  if (!trial) return
  outcome = { match: trial.match, result }
  if (result == 'clear') g.trialWin(stamp(trial.match))
  trial.close()
  bursts = []
  spells?.clear()
  trial = null
  last = null
  cam.yaw = returnYaw
  jump = true
  coachView(undefined)
  h.panels.skills.show()
}

let followBody = (f: Frame, dt: number) => {
  let k = 1 - Math.exp(-dt * 10)
  if (jump) [cam.x, cam.y, cam.z] = [f.body.x, f.body.y, f.body.z]
  jump = false
  cam.x += (f.body.x - cam.x) * k
  cam.y += (f.body.y - cam.y) * (1 - Math.exp(-dt * 6))
  cam.z += (f.body.z - cam.z) * k
  target.set(cam.x, cam.y + stature(BUILD) * 0.8, cam.z)
}

let paintBursts = () => {
  let t = performance.now()
  bursts = bursts.filter((b) => {
    if (b.when > t) return true
    if (spells) {
      spells.land(ABILITIES[b.id], b.at, b.r)
      cam.shake = Math.max(cam.shake, 0.1)
      return false
    }
    if (b.fire) {
      for (let i = 0; i < 12; i++) {
        let a = i * Math.PI / 6
        glow.emit(
          new THREE.Vector3(
            b.at.x + Math.cos(a) * b.r * 0.6,
            b.at.y,
            b.at.z + Math.sin(a) * b.r * 0.6,
          ),
          b.tint,
          2,
          {
            speed: 0.7,
            up: 2.8,
            life: 0.7,
            size: 0.17,
            flame: true,
          },
        )
      }
    } else ring(b.at, b.r, b.tint)
    glow.emit(b.at, b.tint, 12, {
      speed: 3,
      up: 2,
      life: 0.5,
      size: 0.09,
      halo: true,
    })
    cam.shake = Math.max(cam.shake, 0.1)
    return false
  })
}

let drawTrial = (f: Frame, dt: number) => {
  if (!trial || !net.hero) return
  followBody(f, dt)
  w.focus.set(f.body.x, f.body.y, f.body.z)
  // The practice hero owns what they leave standing, so they are who is drawn.
  stage.tick(
    f,
    trial.hero,
    lookOf(net.hero),
    dt,
    () => null,
    f.sheet.name,
    null,
  )
  for (let e of f.events) react(e, target)
  h.show(f, 1, clockOf(w.day), bearing(cam.yaw), [], null)
  actions.show(f)
  coachView(trial.match, trial.taught)
  let result = trial.result
  if (result && f.now - (trial.ended ?? f.now) >= 700) finishPractice(result)
}
let job: Job | null = null
let firstFrame = false
let firstPaint = false
// Only the automatic new-guest launch starts with a cold village budget.
let openingVillagers = Infinity
let grounded = false
let idleGate = false
let paint = pace()
let adapt = keepUp(quality(renderer, w.sun, w.scene, devicePixelRatio))
let loop = frameLoop((t, dt, elapsed) => {
  if (!starting && playing) adapt(elapsed)
  let now = net.now()
  w.tick(now / 1000, dt)
  depth(camera, w.fog)
  if (playing && net.hero) {
    let i = hands.read(dt)
    camera.updateMatrixWorld()
    let pointer = hands.pointer()
    if (pointer) {
      mouseRay.setFromCamera(new THREE.Vector2(...pointer), camera)
      i.point = groundRay(
        mouseRay.ray.origin,
        mouseRay.ray.direction,
        (x, z) => groundAt(v, x, z),
      )
    }
    if (i.pick) {
      mouseRay.setFromCamera(new THREE.Vector2(...i.pick), camera)
      let from = mouseRay.ray.origin, ray = mouseRay.ray.direction
      let ground = groundRay(from, ray, (x, z) => groundAt(v, x, z))
      let far = Math.hypot(
        ground.x - from.x,
        ground.y - from.y,
        ground.z - from.z,
      )
      let marks = (last?.mobs ?? []).filter((m) => !m.down).map((m) => ({
        eid: m.eid,
        radius: Math.max(0.4, sizeOf(m.beast) * 0.6),
        body: { ...m.body, y: m.body.y + sizeOf(m.beast) * 0.5 },
      }))
      let friends = [
        ...(last?.givers ?? []).map((g) => ({
          eid: g.id,
          radius: 0.7,
          body: { x: g.x, y: g.y + 0.9, z: g.z },
        })),
        ...(last?.others ?? []).map((o) => ({
          eid: o.eid,
          radius: 0.7,
          body: { ...o.body, y: o.body.y + 0.9 },
        })),
        ...(job?.benches ?? []).map((b) => ({
          eid: friendlyKey(b.craft, b.at),
          radius: 1,
          body: { x: b.at[0], y: b.at[1] + 0.5, z: b.at[2] },
        })),
        ...(job?.nodes ?? []).filter((n) => !n.spent).map((n) => ({
          eid: n.eid,
          radius: 0.8,
          body: { x: n.at[0], y: n.at[1] + 0.5, z: n.at[2] },
        })),
      ]
      let picked = pickRay([...marks, ...friends], from, ray, far)
      let foe = picked && marks.some((m) => m.eid == picked.eid)
      i.target = foe && picked ? picked.eid : ''
      friendly = picked && !foe ? picked.eid : ''
      if (friendly) i.strike = false
    }
    i.friendly = trial ? '' : friendly
    if (i.mic && !trial) void voice.toggle()
    if (h.talking) {
      Object.assign(i, {
        move: [0, 0],
        turn: 0,
        strike: false,
        ability: 0,
        dodge: false,
        jump: false,
      })
    }
    let yaw = last?.body.yaw ?? cam.yaw + Math.PI
    steer(cam, i, yaw, dt)
    let heading = moveLook(cam, i, yaw, dt)
    let f = trial
      ? trial.frame(i, heading, dt)
      : g.frame(walking, i, heading, dt, openingVillagers)
    if (f && firstPaint && openingVillagers < 6) openingVillagers++
    if (openingVillagers == 6) openingVillagers = Infinity
    last = f
    if (f && trial) {
      w.reeds(Infinity, Infinity, f.now, false, dt)
      w.ways(Infinity, Infinity, f.now, new Set(), dt)
      drawTrial(f, dt)
    } else if (f) {
      if (!firstFrame) {
        firstFrame = true
        performance.mark('mossvale:first-frame')
      }
      let mine = net.who(net.hero) ?? look
      let dressed = lookOf(net.hero)
      if (litVisit) f.lit = new Set([...f.lit ?? [], litVisit])
      let lit = f.lit ?? new Set()
      for (let { id, way } of WAYS) {
        if (lit.has(id) && !litWays.has(id)) h.toast(`${way.title} is lit`)
      }
      litWays = lit
      let props = w.props()
      let natural = props.flatMap((c) => c.natural)
      job = toil.tick(
        v,
        // The gather key only works things: nobody to talk to stands in its way.
        i.gather ? { ...f, talk: null, peer: null } : f,
        (near) => i.gather || (i.talk && workTarget(interaction(f, near))),
        i.strike || i.dodge || i.jump || i.ability > 0,
        natural,
      )
      let interactionTarget = interaction(f, job)
      job = prompted(job, interactionTarget)
      if (interactionTarget != 'talk') f.talk = null
      if (interactionTarget != 'peer') f.peer = null
      let gaze = f.talk ?? f.peer?.body ??
        (job.near
          ? { x: job.near.at[0], y: job.near.at[1], z: job.near.at[2] }
          : job.bench
          ? { x: job.bench.at[0], y: job.bench.at[1], z: job.bench.at[2] }
          : null)
      if (gaze) {
        f.point = gaze
        if (f.friendly) f.aim = null
      }
      let helping = helper.tick(v, f, dt, natural)
      helperView.show(helping, dt, now)
      let d = job.doing
      stage.tick(
        f,
        net.hero,
        dressed,
        dt,
        voice.meter,
        mine.name,
        d ? { swing: d.swing, x: d.at[0], z: d.at[2] } : null,
      )
      h.mic(voice.mic, voice.input, voice.sending)
      bounty.tick(
        job,
        [f.body.x, f.body.y, f.body.z],
        dt,
        props,
        sunAt(net.now() / 1000),
      )
      prints.tick(f.body.x, f.body.z, net.now())
      let reedLit = reedVisit === 'clear' || (!reedVisit && !!f.reedLamps)
      w.reeds(f.body.x, f.body.z, f.now, reedLit, dt)
      w.ways(f.body.x, f.body.z, f.now, litWays, dt)
      folk.tick(f)
      let found = camp.tick(f)
      explored.tick(f)
      if (found) {
        h.toast(`${LEVELS[found.level].name} fire found`, { tone: 'big' })
      }
      // A villager's new offer opens the quest card at once.
      let talk = f.talk
      let news = deal.tick(f.level)
      let views = deal.standing(f.sheet)
      for (let n of news) {
        h.toast(n.text, { tone: 'gain' })
        let offer = views.find((v) => v.eid == n.offer)
        if (talk && offer?.giver.id == talk.id) offerTalk(talk, offer)
      }
      dealt.paint(
        views.filter((v) => v.giver.id == talk?.id),
        talk?.id ?? null,
        net.now(),
      )
      chat?.tick(f, stage.headOf)
      for (let invite of party.tick(f)) {
        h.toast(
          `${party.name(invite.from)} invited you to a party. Open Party${
            byKey('KeyO')
          }.`,
        )
      }
      h.partyBadge(party.invites.length)
      voice.tick(f, party.voices)
      followBody(f, dt)
      // Doors open for whoever is near them.
      w.swing([
        [f.body.x, f.body.y, f.body.z],
        ...(helping.at ? [helping.at] : []),
        ...f.others.map((
          o,
        ): [number, number, number] => [o.body.x, o.body.y, o.body.z]),
        ...f.givers.map((
          g,
        ): [number, number, number] => [g.x, groundAt(v, g.x, g.z), g.z]),
      ], dt)
      for (
        let spot of pendingSpawns(
          net.spawned(),
          (kind) => !!FIGURES[kind],
          net.spawnFailures(),
        )
      ) {
        if (Math.hypot(spot.x - f.body.x, spot.z - f.body.z) > 40) continue
        let a = Math.random() * Math.PI * 2
        glow.emit(
          new THREE.Vector3(
            spot.x + Math.sin(a) * 0.6,
            groundAt(v, spot.x, spot.z) + 0.2 + Math.random(),
            spot.z + Math.cos(a) * 0.6,
          ),
          0xa9e8d1,
          1,
          { speed: 0.2, up: 0.5, life: 0.8, size: 0.06, fall: -0.2 },
        )
      }
      for (let e of f.events) react(e, target)
      for (let e of job.events) worked(e)
      for (let e of helping.events) worked(e)
      if (i.talk && interactionTarget == 'talk') talkTo()
      else if (i.talk && interactionTarget == 'peer') talkToPeer()
      if (h.talking && (talkingPeer ? f.peer?.eid != talkingPeer : !f.talk)) {
        h.talk(null)
      }
      if (!h.talking) folk.leave()
      if (f.body.gait == 'run' && Math.random() < 0.35) {
        dust.emit(
          new THREE.Vector3(f.body.x, f.body.y + 0.05, f.body.z),
          0xc9b896,
          1,
          {
            speed: 0.7,
            up: 0.9,
            life: 0.45,
            size: 0.1,
            fall: 3,
          },
        )
      }
      let here = 1 + f.others.length
      // The hero's quests and deals, those the glass follows, and where
      // those go next.
      let tasks = tasksOf(f.sheet, views)
      let followed = tracked(tasks, f.level)
      let givers = Object.fromEntries(
        f.givers.map((n): [string, Spot] => [n.id, [n.x, n.z]]),
      )
      let way = guide(followed, givers, [f.body.x, f.body.z])
      h.show(f, here, clockOf(w.day), bearing(cam.yaw), followed, way.aim)
      log.show(tasks, f.level)
      actions.show(f)
      // A ward shimmers about the hero while it holds.
      if (f.ward > 0 && Math.random() < 0.5) {
        let a = Math.random() * Math.PI * 2
        glow.emit(
          new THREE.Vector3(
            f.body.x + Math.sin(a) * 0.7,
            f.body.y + 0.3 + Math.random() * 1.3,
            f.body.z + Math.cos(a) * 0.7,
          ),
          0x9fd8ff,
          1,
          { speed: 0.3, up: 0.6, life: 0.7, size: 0.06, fall: -0.3 },
        )
      }
      h.work(job)
      roster.paint(f)
      m.show(f, job.nodes, way.marks, camp.known(), explored.known(), reedLit)
      p.show(f)
      you.show(f.sheet, mine)
      skills.show(f, outcome)
      trades.show(f.sheet, job)
      // Walked off from the station its sheet is open at: it folds away.
      if (bench.at && !job.benches?.some((b) => b.craft == bench.at)) {
        bench.close()
      }
      bench.show(f.sheet, job)
      // And so does a board's. What each board in sight holds for the hero:
      // the one they stand at, to read, and a paper for each notice.
      let posted = job.posted
      if (notes.open && !posted) notes.close()
      let jobs = deal.posted(f.sheet)
      let read = (b: Board) =>
        notices(f.sheet.quests, b.level, givers, [b.at[0], b.at[2]], jobs)
      notes.show(posted ? read(posted) : [], posted?.level ?? '')
      pins.tick([f.body.x, f.body.z], (b) => read(b).length, job)
      settings.show()
      w.focus.set(f.body.x, f.body.y, f.body.z)
    }
  } else {
    // At the gate: the camera drifts around the fire, and the new hero stands
    // by it in the colours being chosen.
    let a = t / 9000
    let [hx, hz] = hearth()
    target.set(hx, groundAt(v, hx, hz) + 1.2, hz + 3)
    w.focus.copy(target)
    cam.x = target.x
    cam.y = target.y - 1.4
    cam.z = target.z
    cam.yaw = a
    cam.pitch = 0.3
    cam.dist = 9
    preview?.animate({
      speed: 0,
      air: false,
      swing: -1,
      hurt: 0,
      roll: -1,
      down: false,
      t: t / 1000,
    }, dt)
  }
  // The building the hero is in, if any: the camera looks down into it, and
  // what stands between the camera and the hero thins away, its roof and
  // upper floors too (soft.ts).
  feet.set(cam.x, cam.y, cam.z)
  let home = within(v, feet.x, feet.y, feet.z)
  let tilt = cam.pitch
  let toward = playing && tilt == resting ? w.glance(cam.yaw) : 0
  tipped += (toward - tipped) * (1 - Math.exp(-dt * 1.6))
  if (tilt > GLANCE) cam.pitch = tilt + (GLANCE - tilt) * tipped
  aim(
    cam,
    camera,
    target,
    (p) =>
      p.y < floorUnder(v, p.x, p.y, p.z) + 0.3 ||
      p.y > roofOver(v, p.x, target.y, p.z) - 0.3 ||
      walled(v, p.x, p.y, p.z, home),
    dt,
    home ? 0.85 : 0,
  )
  cam.pitch = tilt
  let foes = (last?.mobs ?? []).filter((m) => m.aim && !m.down && m.near < 8)
    .sort((a, b) => a.near - b.near).slice(0, FOES).map((m) => {
      let size = sizeOf(m.beast)
      return new THREE.Vector4(
        m.body.x,
        m.body.y + size * .55,
        m.body.z,
        Math.max(1.1, size * .85),
      )
    })
  w.see(camera.position, feet, stature(BUILD), dt, foes)
  bounty.see(camera.position, feet, stature(BUILD))
  pins.see(camera.position, feet, stature(BUILD))
  sound.listen(camera, v, playing ? last : null, net.hero, dt, party.spots)
  // Embers off the fire near, and at night fireflies about the player.
  let fire = hearthNear(target.x, target.z, 60)
  if (fire && Math.random() < 0.5) {
    let [hx, hz] = fire
    glow.emit(
      new THREE.Vector3(
        hx + (Math.random() - 0.5) * 0.8,
        groundAt(v, hx, hz) + 0.9,
        hz + (Math.random() - 0.5) * 0.8,
      ),
      0xffa040,
      1,
      {
        speed: 0.3,
        up: 1.4,
        life: 1.6,
        size: 0.06,
        fall: -0.4,
      },
    )
  }
  for (let b of v.buildings(target.x, target.z, 20)) {
    if (Math.hypot(b.x - target.x, b.z - target.z) > 20) continue
    for (let fire of b.glows) {
      if (!fire.fire || Math.random() >= 0.35) continue
      glow.emit(
        new THREE.Vector3(...fire.at),
        0xffa040,
        1,
        { speed: 0.22, up: 0.9, life: 0.9, size: 0.045, fall: -0.2 },
      )
    }
  }
  paintBursts()
  if ((w.day < 0.24 || w.day > 0.76) && Math.random() < 0.25) {
    let a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 14
    let x = target.x + Math.cos(a) * r, z = target.z + Math.sin(a) * r
    glow.emit(
      new THREE.Vector3(x, groundAt(v, x, z) + 0.6 + Math.random() * 1.5, z),
      0xd8ff7a,
      1,
      {
        speed: 0.25,
        up: 0.15,
        life: 3.5,
        size: 0.05,
        fall: 0,
      },
    )
  }
  dust.tick(dt)
  glow.tick(dt, camera)
  spells?.tick(dt, camera)
  marks.tick()
  if (paint(t, playing ? frameRate : 30)) {
    likenesses.draw()
    renderer.render(w.scene, camera)
    if (fine) {
      if (painted) frames.frame(t - painted)
      painted = t
    }
    if (playing && firstFrame && !firstPaint) {
      firstPaint = true
      performance.mark('mossvale:first-play-paint')
      // Keep chat off the first playable frame; it still opens on demand.
      setTimeout(() => void loadChat(), 0)
      // The focus is on the hero by now, who may stand far from the fire.
      void w.near().then(() => grounded = true)
    } else if (grounded && playing && !playable) {
      playable = true
      finishLoading()
      if (directPlay) {
        postPlayed('ready', Math.round(performance.now() / 100) / 10)
      }
    } else if (idleGate && !starting && !playing) {
      idleGate = false
      finishLoading()
    }
  }
}, performance.now())
// The renderer compiles what the first view actually draws, not everything
// in the starting scene (or the hero's gear) as a separate gate to playing.
// For whoever opens the console, and for a test driving the page.
Object.assign(globalThis, {
  mossvale: {
    net,
    game: g,
    voice,
    party,
    village: folk,
    deals: deal,
    get frame() {
      return last
    },
    get job() {
      return job
    },
    notices: notes,
    get vale() {
      return v
    },
    get world() {
      return w
    },
    renderer,
    camera,
    cam,
    sound,
    /** show and sound what happened, as if a frame said so */
    react: (e: Event) => react(e, target),
  },
})

let busy = gate.querySelector('.Gate_Busy')
if (busy) busy.textContent = 'Finding the others…'
let [{ me, heroes }] = await Promise.all([visitor, rulesReady, firstGround])
performance.mark('mossvale:ready')
requestAnimationFrame(loop)
chatMe = me
chat?.me(me)
talk.me(me)
folk.me(me)
party.me(me)
camp.me(me)
explored.me(me)
deal.me(me)
if (!me.reads) {
  card.closed(me.signIn)
  idleGate = true
} else if (me.person) {
  // Signed in: your heroes, wherever you made them.
  look.name = me.name?.split(/\s/)[0] ?? ''
  let played = net.played()
  let o = heroes.find((o) => o.eid == played)
  if (o) begin(o.eid, o.position)
  else if (heroes.length) choose(me, heroes)
  else make(me, null)
} else {
  // Signed out: the heroes this browser made, or a new one. A browser that
  // keeps no cookie has only the one its tab remembers.
  let played = net.played()
  let o = heroes.find((o) => o.eid == played)
  if (!me.writes) make(me, null)
  else if (o) begin(o.eid, o.position)
  else if (heroes.length) choose(me, heroes)
  else if (played && !me.via && await net.known(played)) begin(played)
  // Games launches straight into the same world with a new guest hero. A
  // returning tab, a signed-in player, or an ordinary visit keeps its gate.
  else if (!played && directPlay) {
    openingVillagers = 0
    await enterNew()
  } else make(me, null)
}
