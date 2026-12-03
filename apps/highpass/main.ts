/** Highpass's page: join or host a room, watch its turns, and draw the
 * replayed journey. Every choice the party makes goes to the room's worker as
 * an action; the page decides nothing the others must agree on. */
import type { Bundle } from '@yaks/graph'
import {
  connectRoom,
  hostRoom,
  inviteLink,
  type Joined,
  joinRoom,
  linkedRoom,
  postRoom,
  rememberRoom,
  roomPath,
  RoomRefused,
} from '@yaks/game/room'
import type { Friend, FriendsAt } from '@yaks/game/friends'
import {
  type Action,
  current,
  line,
  replay,
  type State,
  turnsOf,
} from './rules.ts'
import {
  cost,
  type Hex,
  key,
  neighbours,
  route,
  same,
  walkCost,
} from './world.ts'
import { createLook, HERO_COLORS, type Scene } from './look.ts'
import { type Actions, type Model, paint } from './ui.ts'

/** Every hex the active hero can reach with the steps rolled, by cost. */
let reachable = (s: State, from: Hex, steps: number): Hex[] => {
  let best = new Map<string, number>([[key(from), 0]])
  let out: Hex[] = []
  let open: [Hex, number][] = [[from, 0]]
  while (open.length) {
    let [h, spent] = open.shift()!
    for (let n of neighbours(h)) {
      let c = spent + cost(s.world, n, s.day)
      if (c > steps || (best.get(key(n)) ?? Infinity) <= c) continue
      best.set(key(n), c)
      out.push(n)
      open.push([n, c])
    }
  }
  return out
}

async function boot() {
  let canvas = document.querySelector('canvas')!
  let root = document.querySelector<HTMLElement>('#hud')!
  let look = createLook(canvas)
  let who: { role?: string; name?: string } = await fetch('api/me')
    .then((r) => r.ok ? r.json() : {}).catch(() => ({}))
  let m: Model = {
    screen: 'landing',
    canHost: who.role === 'owner' || who.role === 'editor',
    problem: '',
    s: null,
    seat: '',
    host: false,
    here: new Set(),
    invite: '',
    message: '',
    busy: false,
    target: 0,
    lock: false,
    name: typeof who.name === 'string'
      ? who.name.split(' ')[0].slice(0, 16)
      : '',
    friends: null,
    invited: new Set(),
    alerts: 'Notification' in globalThis
      ? Notification.permission
      : 'unsupported',
  }
  let member: Joined | null = null
  let rows: Bundle[] = []
  let seenTurn = -1
  let hovered: Hex | null = null
  let lastMine = -1
  let draw = () => paint(root, m, actions)

  let scene = (s: State, fresh: Bundle[]): Scene => {
    let turn = current(s)
    let mine = turn >= 0 && s.heroes[turn].seat === m.seat
    let h = s.phase === 'travel' && turn >= 0 ? s.heroes[turn] : null
    let reach = h && mine && s.pace && !s.moved
      ? reachable(s, h.at, s.steps)
      : []
    let path = h && mine && hovered && reach.some((r) => same(r, hovered!))
      ? route(s.world, h.at, hovered, s.day) ?? []
      : []
    let moves = turnsOf(fresh).filter((t) => t.kind === 'move' && t.path)
      .map((t) => ({ k: t.hero!, path: t.path! }))
    let f = s.fight
    let at = f
      ? (() => {
        let a = f.order[f.next]
        return a.side === 'hero'
          ? { side: 'hero' as const, i: a.k }
          : { side: 'foe' as const, i: a.i }
      })()
      : null
    return {
      board: { world: s.world, day: s.day, seen: s.seen, cleared: s.cleared },
      heroes: (s.phase === 'lobby' ? [] : s.heroes).map((x) => ({
        k: x.k,
        cls: x.cls,
        at: x.at,
        out: x.out,
        color: HERO_COLORS[x.k],
      })),
      active: turn,
      reach,
      path: walkCost(s.world, path, s.day) <= s.steps ? path : [],
      aims: rows.flatMap((r) => {
        let here = r.trek_here as { seat: string; aim: Hex | null } | undefined
        if (!here?.aim || here.seat === m.seat) return []
        let hero = s.heroes.find((x) => x.seat === here.seat)
        return [{ at: here.aim, color: hero ? HERO_COLORS[hero.k] : '#ffffff' }]
      }),
      fight: f
        ? {
          heroes: f.members.map((k) => ({
            k,
            cls: s.heroes[k].cls,
            out: s.heroes[k].out,
            color: HERO_COLORS[k],
          })),
          foes: f.foes.map((x) => ({ i: x.i, kind: x.kind, down: x.hp <= 0 })),
          turn: at,
          target: m.target,
        }
        : null,
      moves,
    }
  }

  let update = () => {
    if (!member) return
    let s = replay(member.room, turnsOf(rows))
    let fresh = rows.filter((r) =>
      ((r.trek_turn as { n?: number })?.n ?? -1) > seenTurn
    )
    let first = seenTurn < 0
    seenTurn = s.n - 1
    m.s = s
    m.here = new Set(
      rows.flatMap((r) =>
        (r.trek_here as { seat?: string })?.seat
          ? [(r.trek_here as { seat: string }).seat]
          : []
      ),
    )
    m.here.add(m.seat)
    if (s.fight && (s.fight.foes[m.target]?.hp ?? 0) <= 0) {
      m.target = Math.max(0, s.fight.foes.findIndex((x) => x.hp > 0))
    }
    let turn = current(s)
    let mine = turn >= 0 && s.heroes[turn].seat === m.seat
    if (mine && turn !== lastMine) yourTurn(s, turn, first)
    lastMine = mine ? turn : -1
    document.title = mine ? `Your turn · Highpass` : 'Highpass'
    if (fresh.length && !first) m.message = ''
    if (
      s.phase === 'travel' && turn >= 0 &&
      (first ||
        fresh.some((r) => (r.trek_turn as { kind: string }).kind === 'pace'))
    ) {
      look.focus(s.heroes[turn].at)
    }
    look.show(scene(s, first ? [] : fresh))
    draw()
  }

  let yourTurn = (s: State, k: number, first: boolean) => {
    if (first) return
    try {
      let ctx = new AudioContext()
      let o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = 660
      g.gain.setValueAtTime(0.08, ctx.currentTime)
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
      o.connect(g).connect(ctx.destination)
      o.start()
      o.stop(ctx.currentTime + 0.4)
    } catch { /* sound is a nicety */ }
    if (document.hidden && m.alerts === 'granted') {
      new Notification('Your turn in Highpass', {
        body: `${s.heroes[k].name} is waiting on you.`,
        tag: `highpass-${member?.room}`,
      })
    }
  }

  let send = async (action: Action) => {
    if (!member || m.busy) return
    m.busy = true
    m.message = ''
    draw()
    try {
      await postRoom(roomPath(member.room) + 'action', action)
      hovered = null
    } catch (error) {
      m.message = error instanceof RoomRefused
        ? error.message
        : 'That didn’t go through. Try again.'
      if (!(error instanceof RoomRefused)) reportError(error)
    } finally {
      m.busy = false
      draw()
    }
  }

  let enter = async (joined: Joined, invite?: string) => {
    member = joined
    m.seat = joined.seat
    m.host = joined.host
    m.screen = 'room'
    rememberRoom(joined.room)
    if (invite) joined.invite ??= invite
    if (joined.host || joined.invite) m.invite = (await inviteLink(joined)).href
    let { front, watch } = await connectRoom(joined, line(joined.room))
    watch.subscribe(() => {
      rows = watch.value as Bundle[]
      update()
    })
    rows = watch.value as Bundle[]
    update()
    let aim = (at: Hex | null) =>
      void Promise.resolve(
        front.mutate(
          [{
            entity: { eid: joined.seat },
            trek_here: { room: joined.room, seat: joined.seat, aim: at },
          }] as Bundle[],
        ),
      ).catch(reportError)
    aim(null)
    pointAt = aim
  }
  let pointAt: (at: Hex | null) => void = () => {}

  let actions: Actions = {
    host: async () => {
      m.busy = true
      draw()
      try {
        await enter(await hostRoom())
      } catch (error) {
        m.problem = error instanceof RoomRefused
          ? error.message
          : 'The journey could not start. Try again.'
        if (!(error instanceof RoomRefused)) reportError(error)
      } finally {
        m.busy = false
        draw()
      }
    },
    pick: (cls) => void send({ kind: 'pick', cls, name: m.name }),
    name: (value) => {
      m.name = value
      draw()
    },
    start: () => void send({ kind: 'start' }),
    camp: () => void send({ kind: 'camp' }),
    end: () => void send({ kind: 'end' }),
    event: () =>
      void send({ kind: 'event', lock: m.lock }).then(() => (m.lock = false)),
    buy: (item) => void send({ kind: 'buy', item }),
    use: (item, target) => void send({ kind: 'use', item, target }),
    skill: (skill) =>
      void send({ kind: 'skill', skill, target: m.target, lock: m.lock }).then(
        () => (m.lock = false),
      ),
    flee: () => void send({ kind: 'flee' }),
    skip: () => void send({ kind: 'skip' }),
    target: (i) => {
      m.target = i
      if (m.s) look.show(scene(m.s, []))
      draw()
    },
    lock: () => {
      m.lock = !m.lock
      draw()
    },
    copy: async () => {
      try {
        await navigator.clipboard.writeText(m.invite)
        m.message = 'Link copied. Send it to up to three friends.'
      } catch {
        m.message = 'Select the link and copy it.'
      }
      draw()
    },
    friends: async () => {
      try {
        let { friends } = await import(
          new URL('api/client.js', document.baseURI).href
        ) as { friends: FriendsAt }
        m.friends = await friends.list()
      } catch (error) {
        m.friends = { kind: 'signed-out' }
        reportError(error)
      }
      draw()
    },
    invite: async (f: Friend) => {
      try {
        let { friends } = await import(
          new URL('api/client.js', document.baseURI).href
        ) as { friends: FriendsAt }
        let link = new URL(m.invite)
        await friends.invite(f.person, `room${link.search}${link.hash}`)
        m.invited.add(f.person)
      } catch (error) {
        m.message = `Couldn’t invite ${f.name}. Send them the link instead.`
        reportError(error)
      }
      draw()
    },
    alerts: async () => {
      if (m.alerts === 'unsupported') return
      m.alerts = await Notification.requestPermission()
      draw()
    },
  }

  // Pointing and tapping: drag pans, pinch and wheel zoom, a tap walks or
  // chooses a foe.
  let pointers = new Map<
    number,
    { x: number; y: number; sx: number; sy: number }
  >()
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX,
      sy: e.clientY,
    })
  })
  canvas.addEventListener('pointermove', (e) => {
    let p = pointers.get(e.pointerId)
    if (!p) {
      if (e.pointerType === 'mouse' && m.s?.phase === 'travel') {
        let at = look.hover(e.clientX, e.clientY)
        if (at?.join() !== hovered?.join()) {
          hovered = at
          pointAt(at)
          if (m.s) look.show(scene(m.s, []))
        }
      }
      return
    }
    if (pointers.size === 2) {
      let spread = () => {
        let [a, b] = [...pointers.values()]
        return Math.hypot(a.x - b.x, a.y - b.y)
      }
      let before = spread()
      p.x = e.clientX
      p.y = e.clientY
      let after = spread()
      if (before && after) look.zoom(before / after)
      return
    }
    look.pan(e.clientX - p.x, e.clientY - p.y)
    p.x = e.clientX
    p.y = e.clientY
  })
  let lift = (e: PointerEvent) => {
    let p = pointers.get(e.pointerId)
    pointers.delete(e.pointerId)
    if (!p || Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 8 || !m.s) return
    tap(e.clientX, e.clientY)
  }
  canvas.addEventListener('pointerup', lift)
  canvas.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId))
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    look.zoom(e.deltaY > 0 ? 1.1 : 0.9)
  }, { passive: false })

  let tap = (x: number, y: number) => {
    let s = m.s!
    if (s.phase === 'fight') {
      let i = look.pickFoe(x, y)
      if (i !== null) actions.target(i)
      return
    }
    let turn = current(s)
    if (
      s.phase !== 'travel' || turn < 0 || s.heroes[turn].seat !== m.seat ||
      !s.pace || s.moved
    ) return
    let at = look.pick(x, y)
    if (!at) return
    let h = s.heroes[turn]
    let path = route(s.world, h.at, at, s.day)
    if (!path || walkCost(s.world, path, s.day) > s.steps) {
      m.message = `That is more than ${s.steps} steps away.`
      draw()
      return
    }
    // A first tap shows the way; tapping the same hex again walks it.
    if (hovered && same(hovered, at)) {
      void send({ kind: 'move', path })
    } else {
      hovered = at
      pointAt(at)
      m.message = 'Tap again to walk there.'
      look.show(scene(s, []))
      draw()
    }
  }

  let { room, invite } = linkedRoom()
  if (room) {
    try {
      await enter(await joinRoom(room, invite), invite)
    } catch (error) {
      m.screen = 'landing'
      m.problem = error instanceof RoomRefused
        ? `${error.message} Ask a friend in the party for a fresh link.`
        : 'This journey could not be opened. Try again in a moment.'
      if (!(error instanceof RoomRefused)) reportError(error)
    }
  }
  draw()
  document.querySelector('#loading')?.remove()
  addEventListener('pagehide', () => look.dispose(), { once: true })
}

boot().catch((error) => {
  document.querySelector('#loading')!.textContent =
    `Highpass couldn’t start: ${error.message}`
  reportError(error)
})
