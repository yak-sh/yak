// `app_stats`: who visited an app, or every app of a space, in words. The
// host counts (./tool-reach.ts `visits`); this admits the caller and words it.
import type { Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse } from '@yaks/tools/arguments'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Reach, type Reaching, saying } from '@yaks/platform/tool-reach'
import { installedBy, ratedAs } from '@yaks/platform/uptake-words'
import { ago, type Line, NOT_ON, type Stats } from '@yaks/platform/visit-counts'
import { says } from './visits-view.ts'

type Window = { days?: number; bots: boolean }

let UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

let list = (head: string, rows: Line[]) =>
  rows.length
    ? [`${head}:`, ...rows.map((r) => `- ${r.name} — ${r.views}`)]
    : []

// A published app's installs and rating, credited to its space (T-131912,
// T-160643).
let credited = async (reach: Reach, space: Space, app: App) => {
  if (!app.published) return []
  let { installs, rated } = await reach.uptake(app.eid, space.eid)
  return [installedBy(installs), ...rated ? [ratedAs(rated)] : []]
}

let counted = (seen: Stats, name: string, address: string) =>
  seen.total
    ? [
      `${name} — ${seen.total} ${seen.total == 1 ? 'visit' : 'visits'} in ` +
      `${seen.days} days${ago(seen)} (${address})`,
      ...seen.split ? [`Of every page load: ${says(seen.split)}`] : [],
      ...list('Pages', seen.pages),
      ...list('Came from', seen.from),
      ...list('First came by', seen.arrived ?? []),
      ...list('Countries', seen.countries),
    ]
    : [`${name} — nobody has opened it in ${seen.days} days${ago(seen)}`]

// Every live app of the space in a line, busiest first, as its Visits page
// counts them.
let everyApp = async (reach: Reach, args: Comp, { days, bots }: Window) => {
  let { space } = await reach.space(args)
  let apps = (await reach.apps(space)).filter((a) => !a.trashed)
  if (!apps.length) return `${space.slug} has no apps.`
  let all = await reach.visits.each(apps.map((a) => a.eid), days, bots)
  if (!all) return NOT_ON
  let seen = apps.map((app) => ({ app, stats: all.get(app.eid)! }))
    .sort((a, b) => b.stats.total - a.stats.total)
  let { stats: first } = seen[0]
  return [
    `${space.slug}, ${
      bots ? 'visits with bots' : "people's visits"
    } in ${first.days} days${ago(first)}:`,
    ...seen.map(({ app, stats }) =>
      `- ${app.slug} — ${stats.total} (${reach.address(space, app)})`
    ),
    'Name an app for its pages, referring sites and countries.',
  ].join('\n')
}

// One browser's pages of the app, in lines.
let trailed = async (reach: Reach, app: App, visitor: string) => {
  if (!UUID.test(visitor)) {
    throw refuse('visitor', 'a browser is named by its eid, a created.via')
  }
  let steps = await reach.visits.trail(app.eid, visitor.toLowerCase())
  if (!steps) return NOT_ON
  if (!steps.length) {
    return `No page of ${app.slug} ran in that browser in the last ` +
      `${reach.visits.kept} days.`
  }
  let first = steps.find((s) => s.source)
  return [
    `${steps.length} ${steps.length == 1 ? 'page' : 'pages'} of ${app.slug} ` +
    `ran in that browser${first ? `; it first came by ${first.source}` : ''}:`,
    ...steps.map((s) =>
      `- ${s.at} ${s.path}${s.site ? ` from ${s.site}` : ''}${
        s.country ? ` (${s.country})` : ''
      }${s.source ? ` — first visit, by ${s.source}` : ''}`
    ),
  ].join('\n')
}

// One app's counts. A host that cannot count says so in a sentence rather
// than an error, since the caller can do nothing about it.
let oneApp = async (reach: Reach, args: Comp, { days, bots }: Window) => {
  let { space, app } = await reach.app(args)
  if (args.visitor != null) return trailed(reach, app, String(args.visitor))
  let took = await credited(reach, space, app)
  let seen = await reach.visits.of(app.eid, days, bots)
  let said = seen
    ? counted(seen, `${space.slug}/${app.slug}`, reach.address(space, app))
    : [NOT_ON]
  return [...said, ...took].join('\n')
}

/** The implementation of the tool ./vocab/stats-tools.vocab.json declares. */
export let runs = (_host: unknown, { reach }: Reaching): Runs => ({
  app_stats: async (call) => {
    let args = argsOf(call)
    let window = {
      days: args.days == null ? undefined : Number(args.days),
      bots: args.bots === true,
    }
    return saying(
      await (args.app == null ? everyApp : oneApp)(reach, args, window),
    )
  },
})
