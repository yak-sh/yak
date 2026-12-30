// Topics live beside the Operator's work, projected for the person whose
// reach reads the spaces and apps they describe. Source documents are refreshed when consulted; the contents
// an oracle keeps are never replaced by discovery.
import {
  addressed,
  type Bundle,
  type Comp,
  type Graph,
  unheld,
} from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { link } from '@yaks/edge'
import { short } from '@yaks/id'
import { compile, gather, named, ORACLE } from '@yaks/topic'
import { safe } from '@yaks/text'
import type { Directory } from '@yaks/directory/directory'
import { appUrl } from '@yaks/platform/host'
import type { App, Space } from '@yaks/platform/directory-types'
import { refuse } from '@yaks/tools/arguments'
import { absent, and, eq, or } from '@yaks/query/core'

/** An app in a person's reach, and the space it is in. */
export type Subject = { space: Space; app: App }

/** Whom topics are read for. */
export type OracleCtx = { dir: Pick<Directory, 'spaces'>; person: string }

/** What the host reads of the apps and spaces its topics describe. */
export type OracleHost<C, R> = {
  /** every app the person reaches */
  reach: (ctx: C) => Promise<R[]>
  /** what each of `reach` declares, for the map of one space */
  listed: (ctx: C, reach: R[], scope: { space: string }) => Promise<
    (Subject & {
      kinds: string[]
      does: string[]
      noted: boolean
      shapes: string[]
    })[]
  >
  /** what an app of these kinds holds, in words */
  holds: (kinds: string[]) => string
  /** one app in full, with its notes and commands */
  entry: (ctx: C, space: Space, app: App) => Promise<string>
  /** a space's memories */
  told: (ctx: C, space: Space) => Promise<string>
  /** the platform's own guide */
  guide: (ctx: C) => string
}

// What yaks.app is to the Operator, and how it reaches the oracles, is the
// base persona's plugins/yaks-app/persona/platform.md.
let ORACULAR =
  "You are the oracle of the topic below. Answer questions from its cover, contents and sources. When they do not answer the question, read the app or space through your tools. Distinguish what you read from what you infer, and say when you do not know. Keep the topic accurate: when you learn something missing, rewrite its content.body through graph_apply with self true, the topic's #id and the $was token supplied below. Keep sources current; an app's notes and a space's memories outrank an older summary. Your final answer goes to the fork that asked you, which reports to the person. For another subject consult its oracle with spawn and topic. Your own graph is read or written with self true; app tools reach the apps as usual."

let keep = async (g: Graph, wanted: Bundle[]) => {
  let held = await g.get(wanted.map((b) => b.entity.eid))
  let writes = unheld(held, wanted)
  if (writes.length) await g.apply(writes, { trusted: true })
}

/** One reader's topic for a directory space or app. */
export let oracleOf = (person: string, subject: string): string =>
  derivedEid(`operator-oracle|${person}|${subject}`)

let projected = (person: string, subject: string, b: Bundle): Bundle => ({
  ...b,
  operator_oracle: { person, subject },
})

let topic = (
  person: string,
  subject: string,
  title: string,
  body: string,
): Bundle =>
  projected(person, subject, {
    entity: { eid: oracleOf(person, subject) },
    // Slugs can be reused while an older oracle still keeps its knowledge.
    topic: { name: named(`${title} ${oracleOf(person, subject)}`) },
    doc: { title, body },
  })

let source = (from: string, key: string, title: string, body: string) => {
  let eid = derivedEid(`operator-oracle|${key}|${from}`)
  return [
    { entity: { eid }, doc: { title, body } },
    link(from, 'contains', eid),
  ]
}

let sources = (
  person: string,
  subject: string,
  key: string,
  title: string,
  body: string,
) =>
  source(oracleOf(person, subject), key, title, body)
    .map((b) => projected(person, subject, b))

type Subjects = { spaces: Space[]; apps: Subject[] }
let subjects = async <C extends OracleCtx, R extends Subject>(
  host: OracleHost<C, R>,
  ctx: C,
): Promise<Subjects> => {
  let [spaces, apps] = await Promise.all([
    ctx.dir.spaces(ctx.person),
    host.reach(ctx),
  ])
  return {
    spaces: [...new Map(
      [...spaces, ...apps.map((r) => r.space)].map((s) => [s.eid, s]),
    ).values()],
    apps,
  }
}

let topics = (person: string, { spaces, apps }: Subjects): Bundle[] => [
  ...spaces.map((s) =>
    topic(person, s.eid, s.slug, `The space ${s.slug}: ${s.title}.`)
  ),
  ...apps.flatMap(({ space, app }) => [
    topic(
      person,
      app.eid,
      `${space.slug}/${app.slug}`,
      `${app.title || app.slug}. ${appUrl(space, app)}`,
    ),
    projected(
      person,
      app.eid,
      link(oracleOf(person, space.eid), 'contains', oracleOf(person, app.eid)),
    ),
  ]),
]

// The id the map gives each topic: its short handle, or its whole eid where
// another entity of the store starts the same way.
let handles = async (g: Graph, eids: string[]) => {
  let at = await g.named(eids.map(short))
  return (eid: string) => at.get(short(eid)) == eid ? short(eid) : `#${eid}`
}

/** The current space's map shared by a conversation and its work forks.
 * Its roster lists the apps, their kinds and the commands they declare
 * (T-162679, D-162751). `shapes` adds the kind properties to the map. */
export let oracleMap = async <C extends OracleCtx, R extends Subject>(
  host: OracleHost<C, R>,
  ctx: C,
  g: Graph,
  space: Space,
  { reach, shapes = true }: {
    reach?: Promise<R[]>
    shapes?: boolean
  } = {},
): Promise<string> => {
  let apps = (await (reach ?? host.reach(ctx))).filter((a) =>
    a.space.eid == space.eid
  )
  let [, lines] = await Promise.all([
    keep(g, topics(ctx.person, { spaces: [space], apps })),
    host.listed(ctx, apps, { space: space.eid }),
  ])
  let of = (subject: string) => oracleOf(ctx.person, subject)
  let id = await handles(
    g,
    [space, ...lines.map((l) => l.app)].map((s) => of(s.eid)),
  )
  return [
    '## Oracles',
    'This map describes the current space. Use commands to discover what apps in other spaces hold and do.',
    ...shapes
      ? []
      : ['Use graph_schema on the app and kind to read its properties.'],
    `- ${id(of(space.eid))} space ${safe(space.slug)}: ${safe(space.title)}`,
    ...lines.map(({ app, kinds, does, noted, shapes: detail }) =>
      `  - ${id(of(app.eid))} app ${safe(space.slug + '/' + app.slug)}: ${
        safe(app.title)
      }, ${
        shapes
          ? safe(host.holds(kinds))
          : `kinds ${safe((kinds.length ? kinds : ['doc']).join(', '))}`
      }${does.length ? `; does ${safe(does.join(', '))}` : ''}${
        noted ? '; its notes say how' : ''
      }${shapes ? detail.map((k) => `\n    - kind ${safe(k)}`).join('') : ''}`
    ),
  ].join('\n')
}

/** The topic an oracle is asked about, by space or space/app slug, or by
 * the short or full id the map names it with. */
export let oracleTopic = async <C extends OracleCtx, R extends Subject>(
  host: OracleHost<C, R>,
  ctx: C,
  g: Graph,
  said: string,
): Promise<string> => {
  let all = await subjects(host, ctx)
  await keep(g, topics(ctx.person, all))
  let app = all.apps.find(({ space, app }) =>
    `${space.slug}/${app.slug}` == said
  )?.app
  let subject = app ?? all.spaces.find((space) => space.slug == said)
  if (subject) return oracleOf(ctx.person, subject.eid)
  let [eid] = await addressed(g, [said])
  return resolve(ctx.person, all, eid)
}

let resolve = (person: string, all: Subjects, eid: string) => {
  let subject = [...all.spaces, ...all.apps.map((a) => a.app)]
    .find((s) => s.eid == eid || oracleOf(person, s.eid) == eid)
  if (!subject) throw refuse('access', 'That topic is outside your reach.')
  return oracleOf(person, subject.eid)
}

/** Refresh only this oracle's sources, then use the topic package's context
 * compiler. Discovery never overwrites the oracle's learned contents. */
export let oracleContext = async <C extends OracleCtx, R extends Subject>(
  host: OracleHost<C, R>,
  ctx: C,
  g: Graph,
  eid: string,
): Promise<string> => {
  let all = await subjects(host, ctx)
  eid = resolve(ctx.person, all, eid)
  let app = all.apps.find((a) => oracleOf(ctx.person, a.app.eid) == eid)
  let space = all.spaces.find((
    s,
  ) => (app ? s.eid == app.space.eid : oracleOf(ctx.person, s.eid) == eid))
  if (!space || (!app && oracleOf(ctx.person, space.eid) != eid)) {
    throw refuse('access', 'That topic is outside your reach.')
  }
  let memories = sources(
    ctx.person,
    space.eid,
    'memories',
    `${space.slug}: memories`,
    await host.told(ctx, space),
  )
  let guide = source(
    ORACLE,
    'platform',
    'yaks.app connector guide',
    host.guide(ctx),
  )
  let [persona] = await g.get([ORACLE])
  await keep(g, [
    ...topics(ctx.person, all),
    ...persona ? [] : [{
      entity: { eid: ORACLE },
      persona: {},
      doc: { title: 'Oracle', body: ORACULAR },
    }],
    ...guide,
    ...memories,
    ...app
      ? [
        ...sources(
          ctx.person,
          app.app.eid,
          'app',
          `${space.slug}/${app.app.slug}: notes and commands`,
          await host.entry(ctx, space, app.app),
        ),
        projected(
          ctx.person,
          app.app.eid,
          link(eid, 'contains', memories[0].entity.eid),
        ),
      ]
      : [],
  ])
  // A private work store may have topics discovered for a different person.
  // Their app and space subjects must not enter this person's topic outline.
  let allowed = new Set(
    topics(ctx.person, all).filter((b) => b.topic).map((b) => b.entity.eid),
  )
  let visible = (b: Bundle) => !b.topic || allowed.has(b.entity.eid)
  let visibility = {
    entity: and(
      or(absent('operator_oracle'), eq('operator_oracle.person', ctx.person)),
    ),
  }
  let view: Graph = {
    ...g,
    read: (q, opts) => g.read(q, { ...opts, visibility }),
    get: async (ids, comps, opts) =>
      (await g.get(ids, comps, { ...opts, visibility })).filter(visible),
  }
  let got = await gather(view)(eid)
  if (!got) throw refuse('missing', 'That topic is gone.')
  return compile(g.vocab)(got)
}

export let topicOf = (b: Bundle | undefined): string | undefined =>
  (b?.session as Comp | undefined)?.topic as string | undefined

export let TOPIC: { type: string; description: string } = {
  type: 'string',
  description:
    'Consult the oracle of an app or space. Give its space/app slug, space slug or #id from the Oracles map and supply the question as prompt.',
}
