// The vale's store as this page holds it: a @yaks/client graph kept in step
// with the app's own doors at ./api/, the watches the game reads from, which
// hero this tab plays, and the clock everyone shares.
//
// A hero belongs to the person who made it: the store stamps every row with
// who wrote it (`created.by`), so a signed-in person finds their heroes on any
// device by asking for the ones they made. A hero made while signed out belongs
// to the browser that made it (`created.via`), which finds it on a later visit,
// until its player signs in and the store puts their name on it. A tab
// remembers which hero it is playing (sessionStorage), so two tabs can play two
// heroes, and a reload keeps playing the same one.
//
// Rows a player earns (a fall, a find, a gathering, a quest step) are written
// through `keep`, which sends them at once; the page's graph shows them
// before the store answers, so nothing on screen waits.
import { FIGURE_BUILDS, FIGURE_ROWS, useFigures } from './figure.ts'
import {
  type Client,
  client,
  type ClientOpts,
  type Watch,
  WriteRefused,
  WriteUnknown,
} from '@yaks/client'
import { comp, num, str } from './bundle.ts'
import { beside, loadVocab, type VocabDoc } from '@yaks/vocab'
import { areaOf, looksOf, placeOf, REACH } from './area.ts'
import { writer } from './chat.ts'
import { watchDesigns } from './design-watch.ts'
import { useNames } from './names.ts'
import { SPAWN_FAILURES, SPAWN_KINDS, useSpawnKinds } from './spawn.ts'
import { groupOf } from './party-state.ts'
import type { Tools } from './slash.ts'
import { SIZE } from './levels.ts'
import { weatherAt } from './air.ts'
import { type Look, lookOf } from './make.ts'
import { type Place, placeOf as savedPlace } from './place.ts'
import { type Get, once as read } from './once.ts'
import { pageDocs } from './page-state.ts'
import { toolEid } from '@yaks/tools/result'
import type { Clock } from '@yaks/fp'

export type Bundle = NonNullable<ReturnType<Client['ent']>>

/** One component of a row, or nothing: the fields are read with `num` and
 * `str`, which take what the store holds and default what it does not. */

/** Who is looking, as the app's door answers it. */
export type Me = {
  person: string | null
  /** this browser, as the store stamps what it writes */
  via: string | null
  name: string | null
  role: string | null
  reads: boolean
  writes: boolean
  signIn: string | null
}

/** A hero's look and saved position, as the gate lists a person's heroes
 * and the world and chat show anyone's. */
export type Hero = Look & { eid: string; position: Place | null }

// The store's words include this app's vocabulary, the platform's and those of
// the packages it uses, such as @yaks/game's, which the page's own words also
// carry: the store's are kept. A failed request waits for the store to recover
// before the page opens a client.
export let vocabulary = async (base: URL, get?: Get, clock?: Clock) => {
  let stored = await read<VocabDoc>(new URL('vocab.json', base), get, clock)
  return loadVocab([...stored, ...beside(stored, pageDocs())])
}

/** A hero, off their player row and their newest look row. */
let heroOf = (b: Bundle, look?: Bundle): Hero => ({
  eid: b.entity.eid,
  ...lookOf(comp(look, 'look')),
  position: savedPlace(b, 'position'),
})

// Each hero's newest look row, by hero.
let newest = (rows: Bundle[]) => {
  let by = new Map<string, Bundle>()
  for (let b of rows) {
    let l = comp(b, 'look'), p = str(l.player), had = by.get(p)
    if (!had || num(l.at) >= num(comp(had, 'look').at)) by.set(p, b)
  }
  return by
}

// The rows a hero earns, and the property of each that names the hero. One
// watch asks for all of them, so coming back costs one answer, not twelve.
let OWNED: Record<string, string> = {
  slain: 'by',
  item: 'owner',
  used: 'by',
  upgraded: 'by',
  journal: 'player',
  equip: 'player',
  learned: 'player',
  loadout: 'player',
  respec: 'player',
  fire: 'player',
  explored: 'player',
  visited_region: 'player',
}

// Which hero this tab plays.
let HERO = 'mossvale.hero'
let tab = {
  get: (): string | null => {
    try {
      return sessionStorage.getItem(HERO)
    } catch {
      return null
    }
  },
  set: (eid: string) => {
    try {
      sessionStorage.setItem(HERO, eid)
    } catch { /* a tab that cannot keep it asks again after a reload */ }
    try {
      localStorage.setItem(HERO, eid)
    } catch { /* the next visit waits for the picker to know its hero */ }
  },
  /** The hero this visit will most likely play: this tab's, or the last one
   * played in this browser. Only a guess of whose rows to ask for first. */
  likely: (): string | null => {
    try {
      return tab.get() ?? localStorage.getItem(HERO)
    } catch {
      return null
    }
  },
}

export type Net = ReturnType<ReturnType<typeof connect>['world']>

/** Open the store. World queries start after its designs have arrived. */
export let connect = (
  base: URL,
  vocab: ReturnType<typeof loadVocab>,
  opts: ClientOpts = {},
) => {
  let report: NonNullable<ClientOpts['report']> = opts.report ??
    ((e) =>
      console.warn(
        'mossvale store:',
        e.refused?.message ?? String(e.error),
        JSON.stringify(e.sent).slice(0, 300),
      ))
  let c = client(vocab, [], {
    vault: false,
    wireVault: false,
    ...opts,
    url: base.href.replace(/\/$/, ''),
    report,
  })
  // A bag watch knows gatherings without their place, including while the
  // next area's watch is loading. Every known gathering spends its node.
  let gathered = c.watch('.gathered', { remote: false })
  // How far a draft's visit (visit.ts) has moved this page's clock, in ms.
  let shift = 0
  let now = () => c.wire!.now() + shift
  let hero: string | null = null

  // A fire-and-forget effect: both local admission and a held server write
  // can refuse. Report either without breaking the game loop.
  let keep = (...batch: Bundle[]) => {
    let refused = (error: unknown) => {
      // The client already reports server outcomes. Local admission can
      // refuse before reaching that boundary and still needs reporting.
      if (
        !(error instanceof WriteRefused) && !(error instanceof WriteUnknown)
      ) {
        report({ sent: batch, error, reverted: false })
      }
    }
    try {
      let result = c.mutate(batch)
      if (result instanceof Promise) void result.catch(refused)
    } catch (error) {
      refused(error)
    }
  }

  let lookQuery = ''
  let lookWatch: Watch | null = null
  let lookBy = new Map<string, Bundle>()
  let area: ReturnType<typeof areaOf>
  // The stored world rows of each tile in the area, and the players and
  // creatures moving through it. The remote watches bring rows here; the
  // local view also sees a write this page just made, before the server adds
  // it to a remote watch's members.
  let tiles = new Map<number, Watch>()
  let near: Watch
  let nearby: Watch
  let pending: { area: typeof area; watch: Watch; off: () => void } | null =
    null
  // Watch the tiles of one area and no others. A tile the page keeps is never
  // asked for again, so walking on reads only the rows of the tiles it enters.
  let hold = (to: typeof area) => {
    let keep = new Set(to.tiles.map((t) => t.key))
    for (let [key, watch] of tiles) {
      if (keep.has(key)) continue
      watch.close()
      tiles.delete(key)
    }
    for (let t of to.tiles) {
      if (!tiles.has(t.key)) tiles.set(t.key, c.watch(t.query))
    }
  }
  let fightLevel = ''
  let fightWatch: Watch | null = null
  let packKey = ''
  let packWatch: Watch | null = null
  let follow = (x: number, z: number) => {
    let level = placeOf(x, z).level
    if (level != fightLevel) {
      fightWatch?.close()
      fightLevel = level
      fightWatch = c.watch(`.fight.level=${JSON.stringify(level)}&*`)
    }
    let next = areaOf(x, z, REACH)
    if (next.key == (pending?.area.key ?? area.key)) {
      syncLooks()
      return
    }
    pending?.off()
    pending?.watch.close()
    pending = null
    if (next.key == area.key) {
      hold(area)
      syncLooks()
      return
    }
    hold(next)
    let watch = c.watch(next.moving)
    let swap = () => {
      if (!watch.ready || pending?.watch != watch) return
      pending.off()
      near.close()
      nearby.close()
      near = watch
      nearby = c.watch(next.query, { remote: false })
      area = next
      pending = null
      syncLooks()
    }
    pending = { area: next, watch, off: watch.subscribe(swap) }
    swap()
  }
  let selected = new Map<string, { held: Bundle[]; rows: Bundle[] }>()
  let rows = (name: string): Bundle[] => {
    let held = nearby.value, was = selected.get(name)
    if (was?.held == held) return was.rows
    let found = held.filter((b) => b[name])
    selected.set(name, { held, rows: found })
    return found
  }
  let syncLooks = () => {
    let query = looksOf(area, hero ?? undefined)
    if (query == lookQuery) return
    lookWatch?.close()
    lookQuery = query
    lookWatch = c.watch(query)
  }
  let own: Record<string, Watch> = {}
  let chosen: Watch | null = null
  // The hero made in this tab last.
  let born: string | null = null
  let spawnFailures: Watch | null = null
  // Whose rows are being watched: the hero played, or one the gate
  // expects to be chosen.
  let following = ''
  let followHero = (eid: string) => {
    if (following == eid) return
    following = eid
    kept.clear()
    chosen?.close()
    for (let w of Object.values(own)) w.close()
    let q = JSON.stringify(eid)
    chosen = c.watch(`.entity.eid=${q}&?created&*`)
    let kinds = Object.entries(OWNED).map(([name, by]) => `.${name}.${by}=${q}`)
    own = {
      kept: c.watch(`(${kinds.join('|')})&?gathered&?crafted`),
      directive: c.watch(
        `.directive.player=${q}&?created&?companion&.order=-created.at&.limit=10`,
      ),
      teleport_request: c.watch(
        `.teleport_request.player=${q}&?created&?completed&.order=-created.at&.limit=10`,
      ),
    }
  }

  let none: Bundle[] = []

  // A hero's rows of one kind. The same array answers until one of that
  // kind's rows changes, so a new find does not rework the kinds beside it.
  let mine = (name: string): Bundle[] => {
    if (!Object.hasOwn(OWNED, name)) return own[name]?.value ?? none
    let held = own.kept?.value ?? none, was = kept.get(name)
    if (was?.held == held) return was.rows
    let by = OWNED[name]
    let rows = held.filter((b) => b[name] && comp(b, name)[by] == following)
    if (
      was && was.rows.length == rows.length &&
      was.rows.every((b, i) => b == rows[i])
    ) rows = was.rows
    kept.set(name, { held, rows })
    return rows
  }
  let kept = new Map<string, { held: Bundle[]; rows: Bundle[] }>()

  let ready = (w: Watch): Promise<void> =>
    w.ready ? Promise.resolve() : new Promise((done) => {
      let off = w.subscribe(() => {
        if (w.ready) {
          off()
          done()
        }
      })
    })

  // Families with the same startup deadline share a live answer. Each reader
  // still sees just its family and runs only when that family's rows change.
  let designs = (families: {
    name: string
    use?: (rows: Bundle[]) => void
    also?: string[]
  }[]): Promise<void> => {
    if (families.some(({ name }) => name == 'alias')) useNames(c.graph)
    let watch = c.watch(
      families.map(({ name, also = [] }) =>
        [`.${name}`, ...also.map((n) => `?${n}`)].join(' & ')
      ).join(' | '),
    )
    for (let { name, use, also = [] } of families) {
      if (use) {
        watchDesigns(
          watch,
          [name, ...also],
          use,
          (rows) => rows.filter((row) => row[name] != null),
        )
      }
    }
    return ready(watch)
  }

  // One indexed watch holds the looks of this hero and nearby heroes. Its
  // answer is cached across area changes so a new watch need not flash the
  // creation colours while it loads.
  let lookFor = (eid: string) => {
    syncLooks()
    let current = newest(lookWatch?.value ?? none)
    for (let [id, b] of current) lookBy.set(id, b)
    return lookBy.get(eid)
  }

  // A one-time read uses the app's query door. It does not add a subscription
  // to the page's hibernating socket while the gate or a distant name loads.
  let once = (query: string): Promise<Bundle[]> => {
    let url = new URL('query', base)
    url.search = query.split('&').map(encodeURIComponent).join('&')
    return read<Bundle>(url)
  }

  // The page and an agent use the same declared app command, with the same
  // caller and access checks. The selected hero is the page's default player.
  let command = async (
    name: string,
    args: Record<string, unknown>,
    submit?: (bundles: Bundle[]) => Promise<boolean>,
  ): Promise<string> => {
    let eid = crypto.randomUUID()
    let watch = c.watch(
      `.result.call=${eid}&?content|.output.source=${eid}&?content&?refusal&?exception`,
    )
    try {
      let bundles: Bundle[] = [{
        entity: { eid },
        call: {
          to: toolEid(name),
          args: {
            ...(hero && name != 'spawn' ? { player: hero } : {}),
            ...args,
          },
        },
      }]
      if (submit) {
        if (!await submit(bundles)) {
          throw new Error('Command was not acknowledged. Your draft is kept.')
        }
      } else await c.mutate(bundles)
      return await new Promise<string>((resolve, reject) => {
        let off = () => {}
        let answer = (rows: Bundle[]) => {
          let row = rows.find((b) => b.result)
          if (!row) return
          off()
          let text = str(comp(row, 'content').body) || `${name} completed.`
          if (rows.some((b) => b.refusal || b.exception)) {
            reject(new Error(text))
          } else resolve(text)
        }
        off = watch.subscribe(answer)
        answer(watch.value)
      })
    } finally {
      watch.close()
    }
  }

  let glimpsed = new Map<string, Hero | null>()
  let asking = new Map<string, Promise<{ hero: Hero | null; by: string }>>()
  let about = (eid: string): Promise<{ hero: Hero | null; by: string }> => {
    let pending = asking.get(eid)
    if (pending) return pending
    let read = async () => {
      let b = c.ent(eid)
      if (!b?.player || !b.created) {
        b =
          (await once(`.entity.eid=${JSON.stringify(eid)}&.player&?created&*`))[
            0
          ] ??
            b
      }
      let looks = await once(`.look.player=${JSON.stringify(eid)}&*`)
      let look = newest(looks).get(eid)
      if (look) lookBy.set(eid, look)
      let found = b?.player ? heroOf(b, look ?? lookBy.get(eid)) : null
      glimpsed.set(eid, found)
      return { hero: found, by: writer(b) }
    }
    let result = read()
    asking.set(eid, result)
    void result.catch(() => asking.delete(eid))
    return result
  }

  let net = {
    client: c,
    store: base.href,
    now,
    /** Move this page's clock to a time in ms, for a draft's visit. */
    visit: (at: number) => {
      shift += at - now()
    },
    /** Use one shared timestamp from now() for related sites or an event. */
    weatherAt: (x: number, z: number, at = now()) => weatherAt(at / 1000, x, z),
    designs,
    /** Keep the world rows and moving players near this point. */
    follow,
    players: () => rows('player'),
    fights: () => fightWatch?.value ?? [],
    /** the eid of the hero this tab plays, once there is one */
    get hero() {
      return hero
    },
    /** the hero this tab played before a reload, if it remembers one */
    played: tab.get,
    /** Ask for a hero's rows before they are chosen, so choosing them waits
     * for less. */
    prepare: (eid: string) => {
      if (!hero) followHero(eid)
    },
    /** play this hero in this tab */
    choose: (eid: string) => {
      if (hero == eid) return
      hero = eid
      tab.set(eid)
      followHero(eid)
      syncLooks()
    },
    /** the heroes a player made, once the store has answered: a person's,
     * and those this browser made signed out that nobody's name is on yet */
    heroes: async (who: Pick<Me, 'person' | 'via'>): Promise<Hero[]> => {
      let made = [
        who.person && `.player&.created.by=${JSON.stringify(who.person)}&*`,
        who.via &&
        `.player&.created.via=${JSON.stringify(who.via)}&!created.by&*`,
      ].filter((q) => !!q) as string[]
      // The store may name a hero's person between the two answers.
      let players = [
        ...new Map(
          (await Promise.all(made.map(once))).flat()
            .map((b) => [b.entity.eid, b]),
        ).values(),
      ]
      let ids = players.map((b) => b.entity.eid)
      let looks: Bundle[] = []
      // Each temporary query fits beside the page's other subscriptions.
      for (let i = 0; i < ids.length; i += 20) {
        looks.push(...await once(`.look.player=${ids.slice(i, i + 20)}`))
      }
      let by = newest(looks)
      for (let [id, b] of by) lookBy.set(id, b)
      return players.map((b) => heroOf(b, by.get(b.entity.eid)))
    },
    /** a hero as they look now, or null while the store holds no row of
     * theirs */
    who: (eid: string): Hero | null => {
      let b = c.ent(eid)
      if (b?.player) return heroOf(b, lookFor(eid))
      if (eid && !asking.has(eid)) void about(eid)
      return glimpsed.get(eid) ?? null
    },
    /** One named hero beyond the page's area, including their newest look
     * and the person who made them. */
    about,
    /** The party a named hero belongs to, from steps written by that hero's
     * owner even when they are beyond the page's world watch. */
    partyOf: async (eid: string): Promise<string> => {
      let { by } = await about(eid)
      if (!by) return ''
      let rows = await once(
        `.party_step.player=${JSON.stringify(eid)}&?created&*`,
      )
      return groupOf(rows, eid, by)
    },
    /** Whether the hero this tab remembers is still in the store. */
    known: async (eid: string): Promise<boolean> =>
      (await once(`.entity.eid=${JSON.stringify(eid)}&.player`)).length > 0,
    /** my rows of one kind */
    mine,
    /** whether the store has answered for all my rows */
    settled: (): boolean =>
      !!hero && !!chosen?.ready && Object.values(own).every((w) => w.ready),
    /** Wait for the selected hero and every row that shapes their sheet. */
    settle: async (): Promise<void> => {
      // A hero made in this tab has no rows for the store to answer with.
      if (!hero || !chosen || hero == born) return
      let watches = [chosen, ...Object.values(own)]
      // A hero back in this tab is known by their look too.
      if (lookWatch && !lookBy.has(hero!)) watches.push(lookWatch)
      await Promise.all(watches.map(ready))
    },
    /** the falls everyone has written */
    falls: (): Bundle[] => rows('slain'),
    /** the falls in these chunks, however far off, for as long as they are
     * asked for: a pack's, from along the road its fall lights (trails.ts) */
    fallsIn: (chunks: number[]): Bundle[] => {
      let key = chunks.join()
      if (key != packKey) {
        packWatch?.close()
        packKey = key
        packWatch = key ? c.watch(`.slain&.place.chunk=${key}&*`) : null
      }
      return packWatch?.value ?? none
    },
    spawned: (): Bundle[] => rows('spawned'),
    spawnFailures: (): Bundle[] => spawnFailures?.value ?? none,
    /** the nodes everyone has gathered */
    gathered: (): Bundle[] => gathered.value,
    keep,
    command,
    /** The commands this caller may discover, as the app door decides. */
    commands: async (): Promise<Tools> => {
      let r = await fetch(new URL('commands', base))
      if (!r.ok) throw new Error(`Commands unavailable (${r.status})`)
      return await r.json()
    },
    /** this frame's changes that stay on the page or go to the peers */
    move: (bundles: Bundle[]) => {
      if (bundles.length) c.mutate(bundles)
    },
    /** make a hero and play it in this tab */
    create: (look: Look) => {
      let eid = born = crypto.randomUUID()
      net.choose(eid)
      let worn = {
        entity: { eid: crypto.randomUUID() },
        look: { player: eid, ...lookOf(look), at: now() },
      }
      // Known at once: the looks' watch has yet to answer for a new hero.
      lookBy.set(eid, worn)
      keep({ entity: { eid }, player: {} }, worn)
      return eid
    },
    /** change how the hero this tab plays looks: a row of its own, sent
     * now, since a visitor may only add rows */
    restyle: (look: Look) => {
      if (!hero) return
      keep({
        entity: { eid: crypto.randomUUID() },
        look: { player: hero, ...lookOf(look), at: now() },
      })
    },
    /** who is looking */
    me: async (
      request = fetch(new URL('me', base)).catch(() => null),
    ): Promise<Me> => {
      let r = await request
      if (r?.status == 404) {
        return {
          person: null,
          via: null,
          name: null,
          role: null,
          reads: true,
          writes: true,
          signIn: null,
        }
      }
      let body = r?.ok ? await r.json() : {}
      return {
        person: body.person ?? null,
        via: body.via ?? null,
        name: body.name ?? null,
        role: body.role ?? null,
        reads: body.reads ?? true,
        writes: body.writes ?? true,
        signIn: body.signIn ?? null,
      }
    },
  }
  let opened = false
  return {
    client: c,
    close: () => {
      fightWatch?.close()
      c.close()
    },
    figures: () => {
      let watch = c.watch(FIGURE_ROWS, { evaluate: 'server' })
      let builds = c.watch(FIGURE_BUILDS, { evaluate: 'server' })
      let install = () => {
        if (!watch.ready || !builds.ready) return
        let rows = new Map(watch.value.map((row) => [row.entity.eid, row]))
        for (let row of builds.value) {
          let prior = rows.get(row.entity.eid)
          rows.set(row.entity.eid, {
            ...prior,
            ...row,
            built: { ...comp(prior, 'built'), ...comp(row, 'built') },
          })
        }
        useFigures([...rows.values()])
      }
      watchDesigns(watch, ['figure', 'built'], install)
      watchDesigns(builds, ['built', 'build'], install)
      return Promise.all([ready(watch), ready(builds)]).then(() => {})
    },
    spawnKinds: () => {
      let watch = c.watch(SPAWN_KINDS, { evaluate: 'server' })
      spawnFailures = c.watch(SPAWN_FAILURES, { evaluate: 'server' })
      watchDesigns(watch, ['built', 'build', 'spawned'], useSpawnKinds)
      return Promise.all([ready(watch), ready(spawnFailures)]).then(() => {})
    },
    designs,
    me: net.me,
    heroes: net.heroes,
    /** Open the world. The likely hero's rows are asked for first: the store
     * answers a page's watches in order, and the map's tiles are many. */
    world: (likely = tab.likely()) => {
      if (!opened) {
        if (likely) followHero(likely)
        area = areaOf(SIZE / 2, SIZE / 2, REACH)
        hold(area)
        near = c.watch(area.moving)
        nearby = c.watch(area.query, { remote: false })
        opened = true
      }
      return net
    },
  }
}
