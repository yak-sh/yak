// Scheduled companion work runs here with the app's scoped store grant. A
// page only reads the state it writes, so closing every page changes nothing.
import { companionTick } from './companion-tick.ts'
import { writer } from './chat.ts'
import { claimPip } from './pip-reward.js'
import { LODES } from './gather.ts'
import { destinationOf } from './teleport.ts'
import { installBuildingDesigns, installThemeDesigns, vale } from './terrain.ts'
import { placeOf, placeText } from './place.ts'
import { creatureNamed, frontOf, heroLevel, spawnedAt } from './spawn.ts'
import { useBeasts, useDens } from './beasts.ts'
import { useItems } from './items.ts'
import { useNames } from './names.ts'
import { namesOf } from './name-rows.ts'
import { landOf, whyNot } from './deal-rows.ts'
import { resolveHero, resolveTarget } from './target.ts'
import { GIVERS } from './quests.ts'
import { plansOf, retired, where as villagerWhere } from './villagers.ts'
import { eidOf } from './villager-id.ts'
import { inspectOf } from './inspect.ts'
import { objectiveOf } from './companion.ts'

let read = async (door, line, live = false) => {
  let search = live
    ? `live=1&q=${encodeURIComponent(line)}`
    : `q=${encodeURIComponent(line)}`
  let res = await door.fetch(`query?${search}`)
  if (!res.ok) {
    throw new Error(`store query ${res.status}: ${await res.text()}`)
  }
  return await res.json()
}
let query = (env, line) => read(env.APP, line)
let live = (env, line) => read(env.STORE, line, true)

let apply = async (env, rows) => {
  if (!rows.length) return
  let res = await env.APP.fetch('apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities: rows }),
  })
  if (!res.ok) {
    throw new Error(`store apply ${res.status}: ${await res.text()}`)
  }
  await res.body?.cancel()
}

// A retained autonomous clock calls this once after release. Read only its
// named villager and remove only the canonical standing think schedule.
let retire = async (req, env) => {
  let input = await req.json()
  if (typeof input.villager != 'string') {
    return new Response('villager required', { status: 400 })
  }
  let [row] = await query(
    env,
    `.entity.eid=${JSON.stringify(input.villager)}&.villager&?call&?wake`,
  )
  let patch = row ? retired(row) : null
  if (patch) await apply(env, [patch])
  return Response.json({ retired: Boolean(patch) })
}

let choose = async (env, choices) => {
  let criteria = Object.fromEntries(choices.map((t, i) => [
    `tree${i + 1}`,
    `${LODES[t.kind].name}, ${Math.round(t.path.length / 4)} metres away`,
  ]))
  let res = await env.APP.fetch('ai/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'typesafe/jev',
      input: {
        state: [{
          role: 'user',
          content:
            'Gather wood for your companion. Choose one reachable natural tree.',
        }],
        questions: {
          tree: {
            type: 'choice',
            instructions: 'Which tree do you chop next?',
            criteria,
          },
        },
      },
    }),
  })
  if (!res.ok) {
    throw new Error(`Jev answered ${res.status}: ${await res.text()}`)
  }
  let key = (await res.json()).answers?.tree?.choice
  let i = Number(String(key).replace('tree', '')) - 1
  if (!choices[i]) throw new Error(`Jev chose ${String(key)}`)
  return choices[i]
}

let tick = async (req, env, v, themes) => {
  let call = req.headers.get('x-yak-command-call')
  let directive = req.headers.get('x-yak-command-source')
  let at = Date.parse(req.headers.get('x-yak-command-at') || '')
  if (!call || !directive || !Number.isFinite(at)) {
    return new Response('Scheduled calls only', { status: 403 })
  }
  await themes(env)
  let [row] = await query(
    env,
    `.entity.eid=${JSON.stringify(directive)}&?directive&?created&?companion`,
  )
  if (!row?.directive) return new Response('No directive', { status: 404 })
  let hero = row.directive.player
  let [[player], directives, items, upgraded, gathered] = await Promise.all([
    query(
      env,
      `.entity.eid=${JSON.stringify(hero)}&?player&?created&?position`,
    ),
    query(env, `.directive.player=${JSON.stringify(hero)}&?created`),
    query(env, `.item.owner=${JSON.stringify(hero)}&?gathered`),
    query(env, `.upgraded.by=${JSON.stringify(hero)}`),
    query(env, '.gathered&?place'),
  ])
  let rows = await companionTick(
    v,
    {
      hero: player,
      directive: row,
      directives,
      items,
      upgraded,
      gathered,
    },
    call,
    at,
    (choices) => choose(env, choices),
  )
  await apply(env, rows)
  return Response.json({ wrote: rows.length })
}

let heroOf = async (req, env, input) => {
  try {
    let hero = await resolveHero(
      input,
      (line) => read(env.STORE, line),
      req.headers.get('x-yak-person'),
      (line) => live(env, line),
    )
    return hero ??
      new Response(
        'No hero has that name or eid; omit it to use your own hero.',
        { status: 404 },
      )
  } catch (e) {
    return new Response(e.message, { status: 400 })
  }
}

let save = (env, rows) =>
  env.STORE.fetch('apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ entities: rows }),
  })

let damage = async (req, env) => {
  if (req.headers.get('x-yak-role') != 'owner') {
    return new Response('Only the app owner can change damage.', {
      status: 403,
    })
  }
  let args = await req.json().catch(() => null)
  if (typeof args?.on != 'boolean') {
    return new Response('Pass on=true or on=false.', { status: 400 })
  }
  let hero = await heroOf(req, env, args.player)
  if (hero instanceof Response) return hero
  return save(env, [{ entity: hero.entity, damageable: { on: args.on } }])
}

let gather = async (req, env) => {
  let args = await req.json().catch(() => null)
  let count = args?.count ?? 1
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    return new Response('Pass a count from 1 to 10.', { status: 400 })
  }
  let hero = await heroOf(req, env, args?.player)
  if (hero instanceof Response) return hero
  let person = req.headers.get('x-yak-person')
  if (!person || writer(hero) != person) {
    return new Response('You can only direct your own hero.', { status: 403 })
  }
  return save(env, [{
    entity: { eid: crypto.randomUUID() },
    directive: { player: hero.entity.eid, goal: 'wood', count },
    session: {},
    call: { to: 'eefb86f9-f686-84b2-a700-3bc81c73a701', args: {} },
    wake: { while: [{ match: '.directive', every: '5s' }] },
  }])
}

let where = async (req, env, themes) => {
  let args = await req.json().catch(() => null)
  let hero = await heroOf(req, env, args?.player)
  if (hero instanceof Response) return hero
  let player = hero.entity.eid
  let owner = req.headers.get('x-yak-role') == 'owner'
  let person = req.headers.get('x-yak-person')
  if (!owner && (!person || writer(hero) != person)) {
    return new Response('You can only locate your own hero.', { status: 403 })
  }
  let [[current]] = await Promise.all([
    live(env, `.entity.eid=${JSON.stringify(player)}&.position`),
    themes(env),
  ])
  // A place names its land, which the store's themes draw.
  let place = placeOf(current, 'position')
  let source = 'live'
  if (!place) {
    place = placeOf(hero, 'position')
    source = 'saved'
  }
  return new Response(
    place
      ? `Hero ${player}: ${placeText(place, source)}`
      : `Hero ${player} has no known position yet.`,
  )
}

let targetPlace = async (env, v, eid) => {
  let [moving] = await live(
    env,
    `.entity.eid=${JSON.stringify(eid)}&.position`,
  )
  let placed = placeOf(moving, 'position')
  if (placed) return placed
  let [stored] = await read(
    env.STORE,
    `.entity.eid=${JSON.stringify(eid)}&?companion`,
  )
  placed = placeOf(stored, 'companion')
  if (placed) return placed
  let giver = GIVERS.find((g) => eidOf(g.id) == eid)
  if (!giver) return null
  let choices = await read(
    env.STORE,
    `.going.villager=${
      JSON.stringify(eid)
    }&?created&.order=-created.at&.limit=60`,
  )
  let plans = plansOf(choices).get(giver.id) ?? []
  let [x, , z] = villagerWhere(giver, v, plans, Date.now())
  return placeOf({ companion: { x, z } }, 'companion')
}

let inspect = async (req, env, v, themes) => {
  if (req.headers.get('x-yak-role') != 'owner') {
    return new Response('Only the app owner can inspect an entity.', {
      status: 403,
    })
  }
  let args = await req.json().catch(() => null)
  await themes(env)
  let to
  try {
    if (args?.target === undefined) {
      let hero = await heroOf(req, env, undefined)
      if (hero instanceof Response) return hero
      to = { eid: hero.entity.eid }
    } else {
      if (typeof args.target != 'string' || !args.target.trim()) {
        return new Response('Pass a land, name, or entity id.', {
          status: 400,
        })
      }
      to = await resolveTarget(args.target, (line) => read(env.STORE, line))
    }
  } catch (e) {
    return new Response(e.message, { status: 400 })
  }
  if (!to) {
    return new Response('No land or entity has that name.', {
      status: 404,
    })
  }
  if ('level' in to) return new Response(inspectOf(to))

  let id = to.eid
  let [stored] = await read(
    env.STORE,
    `.entity.eid=${JSON.stringify(id)}` +
      '&?player&?villager&?directive&?item&?position&?companion&?doc&?created',
  )
  let at = await targetPlace(env, v, id)
  let giver = GIVERS.find((g) => eidOf(g.id) == id)
  let row = stored ?? (giver
    ? {
      entity: { eid: id },
      doc: { title: giver.name },
      villager: { id: giver.id, level: giver.level, home: giver.place },
    }
    : at
    ? { entity: { eid: id }, position: at }
    : null)
  if (!row) {
    return new Response('No inspectable entity has that id.', {
      status: 404,
    })
  }
  let related = { at }
  if (row.player) {
    let [looks, directives] = await Promise.all([
      read(
        env.STORE,
        `.look.player=${JSON.stringify(id)}&.order=-look.at&.limit=1`,
      ),
      read(
        env.STORE,
        `.directive.player=${
          JSON.stringify(id)
        }&?created&?companion&.order=-created.at&.limit=10`,
      ),
    ])
    related.look = looks[0]
    let objective = objectiveOf(row, directives)
    related.objective = directives.find((d) => d.entity.eid == objective?.eid)
  }
  if (row.villager) {
    let choices = await read(
      env.STORE,
      `.going.villager=${
        JSON.stringify(id)
      }&?created&.order=-created.at&.limit=10`,
    )
    related.going = choices.find((c) => plansOf([c]).size)
  }
  let objective = row.directive ? row : related.objective
  if (objective) {
    let gathered = await read(
      env.STORE,
      `.gathered.directive=${JSON.stringify(objective.entity.eid)}`,
    )
    related.progress = gathered.length
  }
  return new Response(inspectOf({ row, related }))
}

let teleport = async (req, env, v, themes) => {
  if (req.headers.get('x-yak-role') != 'owner') {
    return new Response('Only the app owner can teleport a hero.', {
      status: 403,
    })
  }
  let args = await req.json().catch(() => null)
  let named = typeof args?.level == 'string'
  let point = args?.x !== undefined || args?.z !== undefined
  let toward = typeof args?.to == 'string'
  if (
    Number(named) + Number(point) + Number(toward) != 1
  ) {
    return new Response(
      'Pass a hero and one destination: a land, x and z, or to=entity.',
      { status: 400 },
    )
  }
  await themes(env)
  let at
  try {
    if (point) {
      at = destinationOf(v, { x: args.x, z: args.z })
    } else {
      let to = await resolveTarget(
        named ? args.level : args.to,
        (line) => read(env.STORE, line),
      )
      if (!to) {
        return new Response('No land or entity has that name.', {
          status: 404,
        })
      }
      if ('level' in to) {
        at = destinationOf(v, to)
      } else {
        let place = await targetPlace(env, v, to.eid)
        if (!place) {
          return new Response('That entity has no usable position.', {
            status: 404,
          })
        }
        at = destinationOf(v, { x: place.x, z: place.z })
      }
    }
  } catch (e) {
    return new Response(e.message, { status: 400 })
  }
  let hero = await heroOf(req, env, args?.player)
  if (hero instanceof Response) return hero
  let player = hero.entity.eid
  let request = crypto.randomUUID()
  let saved = await save(env, [{
    entity: { eid: request },
    teleport_request: { player, ...at },
  }])
  if (!saved.ok) return saved
  let { pending } = await saved.json()
  return Response.json({ request, player, ...at, pending: !!pending })
}

// A villager's turn asks this before it writes a gift, an offer or a job
// (vocab.json `check`): the rules every page counts deals by, over the store's
// own rows. A deal that would not count is refused with why, which the villager
// hears before they speak.
let dealCheck = async (req, env) => {
  let asked = await req.json()
  let villagers = [...landOf(asked.villager).keys()].join(',')
  let of = (name) =>
    villagers ? query(env, `.${name}.villager=${villagers}&?created`) : []
  let [beasts, dens, names, items, ...rows] = await Promise.all([
    query(env, '.beast_design ?combat ?loot'),
    query(env, '.den'),
    query(env, '.alias ?key'),
    query(env, '.item_design'),
    ...['deal', 'agreed', 'handed', 'declined'].map(of),
  ])
  let [, ...replies] = rows
  let players = [
    ...new Set([
      asked.player,
      ...replies.flat().map((b) => (b.agreed ?? b.handed ?? b.declined).player),
    ]),
  ].filter(Boolean)
  let heroes = players.length
    ? await query(
      env,
      `.entity.eid=${
        players.map((p) => JSON.stringify(p)).join(',')
      }&.player&?created`,
    )
    : []
  // Installed and used in one step, since `spawn` installs the creatures
  // without what they leave.
  useBeasts(beasts)
  useDens(dens)
  useNames(namesOf(names))
  useItems(items)
  let by = req.headers.get('x-yak-person') ?? ''
  let why = whyNot(asked, rows.flat(), heroes, by, Date.now())
  return why
    ? Response.json({
      error: `Nothing was promised: ${why}. Before you speak, call again ` +
        'with terms that stand, or tell them no, as yourself.',
    }, { status: 409 })
    : Response.json({ stands: true })
}

// Spawn at an existing command target, or ahead of the caller's own hero.
let spawn = async (req, env, v, themes) => {
  let args = await req.json().catch(() => null)
  let { beast: word, at: target } = args ?? {}
  if (
    typeof word != 'string' || !word.trim() ||
    target !== undefined && (typeof target != 'string' || !target.trim())
  ) {
    return new Response(
      'Pass a creature and optionally --at a land or entity.',
      { status: 400 },
    )
  }
  let person = req.headers.get('x-yak-person')
  if (!person) return new Response('Sign in to spawn.', { status: 403 })
  let chosen = await heroOf(req, env, undefined)
  if (chosen instanceof Response) return chosen
  let player = chosen.entity.eid
  let [hero] = await live(
    env,
    `.entity.eid=${JSON.stringify(player)}&.position&?motion`,
  )
  if (target || hero?.position) await themes(env)
  let at
  try {
    if (target) {
      let to = await resolveTarget(target, (line) => read(env.STORE, line))
      if (!to) {
        return new Response('No land or entity has that name.', {
          status: 404,
        })
      }
      at = 'level' in to
        ? destinationOf(v, to)
        : await targetPlace(env, v, to.eid)
    } else {
      let current = placeOf(hero, 'position')
      if (current) at = frontOf(current, hero.motion?.yaw ?? 0)
    }
  } catch (e) {
    return new Response(e.message, { status: 400 })
  }
  if (!at) {
    return new Response(
      target
        ? 'That entity has no usable position.'
        : 'Your hero is not in the game.',
      { status: 404 },
    )
  }
  let who = JSON.stringify(player)
  let [beasts, keys, slain, journal] = await Promise.all([
    read(env.STORE, '.beast_design ?combat'),
    read(env.STORE, '.alias .key'),
    read(env.STORE, `.slain.by=${who}`),
    read(env.STORE, `.journal.player=${who}`),
  ])
  useBeasts(beasts)
  let beast
  try {
    beast = creatureNamed(word, beasts, keys)
  } catch (e) {
    return new Response(e.message, { status: 400 })
  }
  let lvl = heroLevel(slain, journal)
  let row = spawnedAt(beast, at.x, at.z, lvl)
  if (!beast) row.doc = { body: word.trim() }
  let saved = await save(env, [row])
  if (!saved.ok) return saved
  await saved.body?.cancel()
  let name = beasts.find((b) => b.entity.eid == beast)?.beast_design?.name
  let spot = target ? `at ${target}` : 'in front of you'
  return new Response(
    beast
      ? `${name ?? 'A creature'} stands ${spot}, at level ${lvl}.`
      : `A creature takes shape ${spot}: ${word.trim()}, at level ${lvl}.`,
  )
}

export let workerOf = (v) => {
  // The ground is grown from the store's themes and building plans, as on
  // the page (main.ts): without the plans, nothing near a building stands.
  let seen, built
  let themes = async (env) => {
    let [rows, plans] = await Promise.all([
      read(env.STORE, '.theme_design'),
      read(env.STORE, '.building_design'),
    ])
    let sorted = rows.sort((a, b) => a.entity.eid.localeCompare(b.entity.eid))
    let next = JSON.stringify(sorted)
    let planned = JSON.stringify(plans)
    if (planned != built) installBuildingDesigns(plans)
    built = planned
    if (next == seen) return
    installThemeDesigns(sorted)
    seen = next
  }
  return {
    fetch(req, env) {
      let path = new URL(req.url).pathname
      if (req.method == 'POST' && path.endsWith('/villager/retire')) {
        return retire(req, env)
      }
      if (req.method == 'POST' && path.endsWith('/quest/pip')) {
        return claimPip(req, env.STORE)
      }
      if (req.method == 'POST' && path.endsWith('/deal/check')) {
        return dealCheck(req, env)
      }
      if (req.method == 'POST' && path.endsWith('/companion/tick')) {
        return tick(req, env, v, themes)
      }
      if (req.method == 'POST' && path.endsWith('/damage')) {
        return damage(req, env)
      }
      if (req.method == 'POST' && path.endsWith('/gather')) {
        return gather(req, env)
      }
      if (req.method == 'POST' && path.endsWith('/teleport')) {
        return teleport(req, env, v, themes)
      }
      if (req.method == 'POST' && path.endsWith('/spawn')) {
        return spawn(req, env, v, themes)
      }
      if (req.method == 'POST' && path.endsWith('/where')) {
        return where(req, env, themes)
      }
      if (req.method == 'POST' && path.endsWith('/inspect')) {
        return inspect(req, env, v, themes)
      }
      return new Response('Not found', { status: 404 })
    },
  }
}

export default workerOf(vale())
