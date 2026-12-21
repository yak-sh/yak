// Who an Operator is and how it works, as personas in the graph (D-137704,
// "Layers"), worn through @yaks/persona like any agent's in the fleet.
//
// Two layers. The base is the yaks.app Operator persona, one for the whole
// platform, kept in the directory. It is data: the files under
// plugins/yaks-app/persona/, its own text and each doc it contains (what
// yaks.app is, how its conversation and forks work), which `based` keeps in
// the directory as they say it (@yaks/persona `shipped` and `kept`). On it is
// worn each space's own persona, kept in that space's Operator store: whose it
// is and what it is called, and whatever the space adds to its text.
//
// An edge stays within one store, so the space's persona names the base by
// its eid (`persona.base`) and the runner reads it from the directory
// (@yaks/harness `wear`), each answer held in the isolate for BASE_HELD and
// then refreshed behind the next ask (`heldBases`): a change to the base
// reaches every Operator within that and one turn, with nothing copied into
// the spaces.
import {
  type Bundle,
  type Comp,
  type Eid,
  type Graph,
  unheld,
} from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { link } from '@yaks/edge'
import { short } from '@yaks/id'
import { given, kept, type Reads, shipped } from '@yaks/persona'
import { line, stringify, whole } from '@yaks/query'
import { fill } from '@yaks/yaml'
import { APP_CULTURE, PERSONA } from './content.ts'
import type { Space } from '@yaks/platform/directory-types'
import { type Settings, worn } from './operator-settings.ts'
import type { Settings as PageSettings } from '@yaks/platform/operator-settings'
import type { Env } from './env.ts'
import { FREE, LETTERS } from '@yaks/platform/plans'
import { planPrice } from '@yaks/platform/price'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { type Host, hosted, url } from '@yaks/platform/host'
import { chatPath, managePath } from '@yaks/platform/routes'
import { choices, paceOf, type Speaking, voiceOf } from './speech.ts'
import { speechFrom } from '@yaks/speech'
import { BASE } from '@yaks/platform/operator-model'
import { timePolicy } from '@yaks/platform/local-time'
import { type Clock, expiring, type Kept, system } from '@yaks/fp'
import { refreshing } from './lib/shared.ts'

/** The persona every Operator is worn on, kept in the directory: the file
 * plugins/yaks-app/persona/base.md, as each doc's eid is its file's name, and
 * the model every Operator runs on (@yaks/platform/operator-model). */
export { BASE }

/** The Operator is a persona; the space it works for is a topic. Their
 * contains edges serve different purposes. */
export let personaFor = (space: Eid) =>
  derivedEid('operator-persona|space|' + space)

/** The directory, read as a persona's bases are (@yaks/persona `wear`). */
export let bases = (env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>): Reads => ({
  read: (q) =>
    meta(env).query(whole(stringify(q as Parameters<typeof stringify>[0]))),
  get: (eids) =>
    eids.length
      ? meta(env).query(line`.entity.eid=${eids}`)
      : Promise.resolve([]),
})

// What the base's files leave to the platform to say: what a free space
// holds, what the Plus plan costs and adds, where a person's invite is, and
// how the Operator says times in writing and on a call.
let slots = (env: Host) => ({
  app_culture: hosted(APP_CULTURE, env).replace(/^# /, '## '),
  free_apps: String(FREE.apps),
  free_emails: String(LETTERS.free),
  plus_price: planPrice('plus'),
  plus_emails: LETTERS.plus.toLocaleString('en-US'),
  invite_url: url(env, managePath('invite')),
  time_policy: timePolicy,
})

/** How long an isolate holds what the directory said of the base before it
 * reads it again behind the next ask. */
export let BASE_HELD = 60_000

type Held = { fresh: Kept<string, Bundle[]>; last: Map<string, Bundle[]> }

// The base's answers, by what was asked, for every Operator this isolate
// runs on one directory, timed by the env's clock: fresh for BASE_HELD, and
// the last answer after that. Held by directory and then by clock, so one
// directory's base is never answered from another's, as when test platforms
// share a clock (bug afba7bd0).
let heldBase = new WeakMap<Meta, WeakMap<Clock, Held>>()

/** The directory as a turn wears the base from it ({@link bases}), each
 * answer held for BASE_HELD and then answered from the last while a read
 * refreshes it. Every turn walks the base for its prompt and its tools,
 * read_open walks it again, and a tool's miss walks it for a Read the id may
 * name: asked of the directory each time, a directory stall stalled each of
 * them (T-6042), and a minute's hold still left one stall a turn, since turns
 * are minutes apart (T-5699). Only an isolate's first ask waits. */
export let heldBases = (env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>): Reads => {
  let dir = bases(env)
  let clock = env.CLOCK ?? system
  let door = meta(env)
  let clocks = heldBase.get(door)
  if (!clocks) heldBase.set(door, clocks = new WeakMap())
  let held = clocks.get(clock)
  if (!held) {
    clocks.set(
      clock,
      held = { fresh: expiring(BASE_HELD, clock), last: new Map() },
    )
  }
  let { fresh, last } = held
  let ask = (key: string, read: () => Promise<Bundle[]>) =>
    refreshing(fresh, last, key, read, 'operator base')
  return {
    read: (q) =>
      ask(
        stringify(q as Parameters<typeof stringify>[0]),
        async () => await dir.read(q),
      ),
    get: (eids) => ask(`.entity.eid=${eids}`, async () => await dir.get(eids)),
  }
}

/** Keep the base in the directory as plugins/yaks-app/persona says it,
 * writing only what the directory holds otherwise. */
export let based = async (
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK' | 'APEX'>,
) => {
  let said = slots(env)
  let rows = shipped(
    Object.fromEntries(
      Object.entries(PERSONA).map(([name, text]) => [name, fill(text, said)]),
    ),
    (name) => derivedEid('operator-persona|' + name),
  )
  let writes = await kept(bases(env), rows)
  if (writes.length) await meta(env).apply(writes, KERNEL)
}

// Each doc of `said`, contained by persona `from` in its order, or read
// where it says so: named by id and title for a turn to open.
let docs = (
  from: Eid,
  said: { key: string; title: string; body: string; reads?: boolean }[],
  key: (k: string) => Eid,
) =>
  said.flatMap((d, i) => [
    { entity: { eid: key(d.key) }, doc: { title: d.title, body: d.body } },
    link(from, d.reads ? 'reads' : 'contains', key(d.key), i + 1),
  ])

/** The settings persona `row` holds, its voice and pace worn on its base's
 * (`base`), and how its calls are answered the base's alone: the platform's
 * choice, which its admin makes (operator-voice.ts). */
let settingsOf = (row: Bundle | undefined, base?: Bundle): Settings => {
  let said = speechFrom(row, base)
  let platform = speechFrom(base)
  return {
    name: ((row?.doc as Comp | undefined)?.title as string) ?? null,
    voice: said.voice ?? null,
    voice_speed: said.pace ?? null,
    voice_model: platform.model ?? null,
    voice_backend: platform.backend ?? null,
    voice_speaker: platform.speaker ?? null,
    cache_retention: ((row?.cache as Comp | undefined)?.retention as number) ??
      null,
  }
}

/** The settings a person asked for, each one offered here: a name given,
 * and a voice listed, spoken at a pace. A voice's pace comes with the voice.
 * How a call is answered is the platform's, never a person's. */
export let checked = (set: Settings): Settings => {
  let voice = set.voice_speed || 'voice' in set
    ? voiceOf(String(set.voice ?? '')).id
    : undefined
  return {
    ...'name' in set ? { name: given(String(set.name ?? '')) } : {},
    ...voice ? { voice } : {},
    ...voice && set.voice_speed
      ? { voice_speed: paceOf(set.voice_speed).id }
      : {},
  }
}

/** The settings the persona of the space `space` holds, as its settings
 * page draws them (@yaks/platform/operator-settings), read without moving
 * it: a page reads them live once the page drawn from them has settled it. */
export let settingsIn = async (
  g: Reads,
  space: Eid,
): Promise<PageSettings> => {
  let { name, voice, voice_speed } = settingsOf(
    (await g.get([personaFor(space)]))[0],
  )
  return { name, voice, voice_speed }
}

// What `set` writes on persona `eid`: only the voice settings it names, null
// putting one back to its base's or the platform's. A name is never null.
let stored = (eid: Eid, set: Settings): Bundle => {
  let speech = Object.fromEntries(
    ([
      ['voice', 'voice'],
      ['pace', 'voice_speed'],
    ] as const).filter(([, k]) => k in set).map(([p, k]) => [p, set[k]]),
  )
  return {
    entity: { eid },
    ...set.name ? { doc: { title: set.name } } : {},
    ...Object.keys(speech).length ? { speech } : {},
    ...'cache_retention' in set
      ? { cache: { retention: set.cache_retention ?? null } }
      : {},
  }
}

// The settings that held none: a property the old `operator{}` (or the
// directory row) does not hold is left out, so moving it writes no null.
let present = (o: Settings): Settings =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null))

/**
 * The Operator's settings off its persona in the store `g` reads, worn on
 * the base persona the directory `dir` reads, with `space` worn in them, and
 * the write that moves a persona from before they were its own words, the
 * one shape after it:
 *
 * - one holding the retired `operator{}` (T-151515) has it moved onto its
 *   title, `speech{}` and `cache{}`, and `operator{}` taken off;
 * - one without a home (from before T-151515), or none at all, is given the
 *   directory row's name and the settings the row held then;
 * - one holding a model or backend of its own has them taken off: how a call
 *   is answered is the platform's.
 *
 * A persona with a home, no `operator{}` and no model or backend has moved,
 * and a second read writes nothing.
 */
export let held = async (
  g: Reads,
  dir: Reads,
  space: Space,
): Promise<{ space: Space; settings: Settings; copy: Bundle[] }> => {
  let eid = personaFor(space.eid)
  let [[row], [base]] = await Promise.all([g.get([eid]), dir.get([BASE])])
  let home = (row?.persona as { home?: string } | undefined)?.home
  let own = speechFrom(row)
  let platforms = own.model || own.backend || own.speaker
    ? { model: null, backend: null, speaker: null }
    : undefined
  if (home && !row.operator) {
    let settings = settingsOf(row, base)
    return {
      space: worn(space, settings),
      settings,
      copy: platforms ? [{ entity: { eid }, speech: platforms }] : [],
    }
  }
  let was = present(
    (row?.operator as Settings | undefined) ?? {
      voice: space.voice,
      voice_speed: space.voice_speed,
      voice_model: space.voice_model,
      voice_backend: space.voice_backend,
      cache_retention: space.cache_retention,
    },
  )
  let moved = stored(eid, { ...was, name: was.name || space.operator })
  let copy = {
    ...moved,
    ...platforms ? { speech: { ...moved.speech as Comp, ...platforms } } : {},
    ...row?.operator ? { operator: null } : {},
    persona: { base: BASE, home: space.eid },
  }
  let settings = settingsOf(moved, base)
  return { space: worn(space, settings), settings, copy: [copy] }
}

let settling = async (
  g: Pick<Graph, 'apply'> & { storage: Reads },
  dir: Reads,
  space: Space,
) => {
  let found = await held(g.storage, dir, space)
  if (found.copy.length) await g.apply(found.copy, { trusted: true })
  return found
}

/** `space` as its Operator's settings say, read off its store's persona,
 * worn on the base the directory `dir` reads, and moved there first where it
 * was not (`held`). */
export let settled = async (
  g: Pick<Graph, 'apply'> & { storage: Reads },
  dir: Reads,
  space: Space,
) => (await settling(g, dir, space)).space

/** What `space`'s Operator's settings are, after `set` is written on its
 * persona as `by` asked: the `/operator/settings` door its settings page
 * writes and a ring reads them by (build-door.ts `settingsAt`). A name set
 * here is `copy`'d to the directory before the door answers, so the page
 * that saved it reads it back at once; `operator_named` copies a name the
 * Operator sets itself. */
export let setting = async (
  g: Pick<Graph, 'apply'> & { storage: Reads },
  dir: Reads,
  space: Space,
  by: string,
  set?: Settings,
  copy: (entities: Bundle[]) => Promise<unknown> = () => Promise.resolve(),
): Promise<Settings> => {
  let found = await settling(g, dir, space)
  let change = set && Object.keys(set).length > 0 ? set : undefined
  if (!change && !found.copy.length) return found.settings
  let eid = personaFor(space.eid)
  if (change) {
    await g.apply([{ ...stored(eid, change), $actor: { by } }], {
      trusted: true,
    })
  }
  let [[row], [base]] = await Promise.all([
    g.storage.get([eid]),
    dir.get([BASE]),
  ])
  if (set?.name) await copy(named(row))
  return settingsOf(row, base)
}

/** The directory's copy of the Operator's name, as persona `row` holds it:
 * what lists, letters and pages read without the store
 * (@yaks/platform's `operator{name}`). None where the row is no space's. */
export let named = (row: Bundle | undefined): Bundle[] => {
  let name = (row?.doc as Comp | undefined)?.title as string | undefined
  let home = (row?.persona as { home?: string } | undefined)?.home
  return name && home ? [{ entity: { eid: home }, operator: { name } }] : []
}

/** The Operator's name, whose it is, and the links it gives to its own page
 * and to someone it tells about the platform. */
export let introduced = (space: Space, env: Host = {}, share?: string) =>
  `You are ${space.operator}, the Operator of ${space.slug}. You work for its owner. Replies are signed for you. Your conversation is at ${
    url(env, chatPath(space.slug))
  }. Texted links to their pages sign them in.${
    share ? ` When sharing yaks.app, link to ${share}.` : ''
  }`

/** Where a space's Operator's settings are, which it changes itself when
 * asked, and the voices, paces and models it may choose on here: a Read,
 * opened on the turns that ask about them. */
export let setUp = (space: Space, env?: Speaking) => {
  let eid = short(personaFor(space.eid))
  return `Your settings are yours to change when the person asks, on your persona ${eid} in your own graph: your name is its doc{title}, and how you sound on a call its speech{voice, pace}. Change one with graph_apply, self true and one bundle naming only the properties asked for, such as {"entity":{"eid":"${eid}"},"speech":{"voice":"<id>"}} or {"entity":{"eid":"${eid}"},"doc":{"title":"<name>"}}; null puts a speech property back to the platform's own. A name is up to 40 characters. Which model answers your calls is yaks.app's choice, the same for every Operator, and not a setting of yours. On a call your next line is said in the voice you set, unless the call says your provider fixes it.${
    env ? `\n\nThe choices on here, by id:\n${choices(env, space)}` : ''
  }`
}

/**
 * The space's own persona, worn on the base: what a store whose entities `g`
 * reads still needs written to make it what `space` and its settings say.
 * Its text is the space's to write, and its title the Operator's name.
 */
export let spaced = async (
  g: Reads,
  dir: Reads,
  from: Space,
  env?: Speaking & Host,
  share?: Promise<string | undefined>,
): Promise<Bundle[]> => {
  let eid = personaFor(from.eid)
  let [{ space, copy }, [old], address] = await Promise.all([
    held(g, dir, from),
    g.get([from.eid]),
    share,
  ])
  let moving = !!old?.persona
  // Earlier Operators wore the space itself as their persona. Move that
  // persona's editable text and holdings together, with its sessions, before
  // discovery gives the space any topic holdings. Repeating this moves none.
  let links = moving ? await g.read(`.contains .edge.from=${space.eid}`) : []
  let sessions = moving ? await g.read(`.session.persona=${space.eid}`) : []
  let wanted = [
    {
      entity: { eid },
      ...moving ? { doc: { ...old.doc as Comp, title: space.operator } } : {},
      persona: { base: BASE, home: space.eid },
    },
    { entity: { eid: space.eid }, project: {} },
    ...docs(eid, [{
      key: 'who',
      title: 'Who you are',
      body: introduced(space, env, address),
    }, {
      key: 'settings',
      title:
        'Your name and voice: open when asked what voices, paces or models you can use, or to change your name or how you sound',
      body: setUp(space, env),
      reads: true,
    }], (k) => derivedEid(`operator-persona|${k}|${space.eid}`)),
  ]
  return [
    ...copy,
    ...moving
      ? [
        {
          entity: { eid: space.eid },
          persona: null,
          doc: { title: space.title, body: null },
        },
        ...links.flatMap((b) => [
          link(
            eid,
            'contains',
            String((b.edge as Comp).to),
            Number((b.edge as Comp).ord ?? 0),
          ),
          { entity: b.entity, $delete: true },
        ]),
        ...sessions.map((b) => ({
          entity: b.entity,
          session: { persona: eid },
        })),
      ]
      : [],
    ...unheld(await g.get(wanted.map((b) => b.entity.eid)), wanted),
  ]
}
