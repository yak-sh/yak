// The view tools, their rows apart from views.ts so a page that only serves a
// space never compiles the roster's words (T-148886).
import { APP, inApp, inSpace, SPACE as SPACE_ARG } from './tool.ts'
import { type Row, worded } from './tool-words.ts'
import { url as appUrl } from './directory.ts'
import { ago, NOT_ON, statsFor, statsOf, trail } from './views.ts'
import { KEPT_DAYS } from '@yaks/cloudflare/analytics-engine'
import { refuse } from '@yaks/tools/arguments'
import { installedBy, ratedAs } from './gallery-row.ts'
import { says } from '@yaks/platform/visits-view'

// The rows, said as rows: the words each says about itself are in
// tools.yml under its name (tool-words.ts `worded`).
let STATS: Row[] = [
  {
    name: 'app_stats',
    readOnly: true,
    // The numbers come from Cloudflare's analytics, past yaks.app.
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE_ARG,
        app: APP,
        days: {
          type: 'number',
          description: 'how far back, in days (default 30). Three months are ' +
            'kept, so anything past 90 is the same answer as 90.',
        },
        visitor: {
          type: 'string',
          description:
            "one browser's pages of the app instead, oldest first, with " +
            'where it first came from: the browser an order or a ' +
            'registration names as its writer (`created.via`), or an ' +
            "`arrived{}` row's",
        },
        bots: {
          type: 'boolean',
          description:
            "count bots' page loads too (default false: people's alone)",
        },
      },
    },
    run: async (ctx, args) => {
      let days = args.days == null ? undefined : Number(args.days)
      let bots = args.bots === true
      if (args.app == null) return await everyApp(ctx, args, days, bots)
      let { space, app } = await inApp(ctx, args)
      if (args.visitor != null) {
        return { text: await trailed(ctx, app, String(args.visitor)), space }
      }
      // No token, no numbers — one sentence rather than an error, because
      // there is nothing the agent or the person can do about it (views.ts).
      // A published app's installs and rating are credited to its space
      // (T-131912, T-160643).
      let uptake = app.published
        ? await ctx.dir.uptake(app.eid, space.eid)
        : null
      let took = uptake
        ? [
          installedBy(uptake.installs),
          ...uptake.rated ? [ratedAs(uptake.rated)] : [],
        ]
        : []
      let asked = statsOf(ctx.env, app.eid, days, Date.now(), bots)
      if (!asked) return { text: [NOT_ON, ...took].join('\n'), space }
      let seen = await asked
      let list = (head: string, rows: { name: string; views: number }[]) =>
        rows.length
          ? [`${head}:`, ...rows.map((r) => `- ${r.name} — ${r.views}`)]
          : []
      let text = seen.total
        ? [
          `${space.slug}/${app.slug} — ${seen.total} ${
            seen.total == 1 ? 'visit' : 'visits'
          } in ${seen.days} ` +
          `days${ago(seen)} (${appUrl(space, app, ctx.env)})`,
          ...seen.split
            ? [
              `Of every page load: ${says(seen.split)}`,
            ]
            : [],
          ...list('Pages', seen.pages),
          ...list('Came from', seen.from),
          ...list('First came by', seen.arrived ?? []),
          ...list('Countries', seen.countries),
        ].join('\n')
        : `${space.slug}/${app.slug} — nobody has opened it in ${seen.days} ` +
          `days${ago(seen)}`
      return { text: [text, ...took].join('\n'), space }
    },
  },
]

// Every live app of the space in a line, busiest first, as its Visits page
// counts them: every app in the same few queries (views.ts `statsFor`).
let everyApp = async (
  ctx: Parameters<Row['run']>[0],
  args: Parameters<Row['run']>[1],
  days: number | undefined,
  bots: boolean,
) => {
  let { space } = await inSpace(ctx, args)
  let apps = (await ctx.dir.apps(space)).filter((a) => !a.trashed)
  let asked = apps.length
    ? statsFor(ctx.env, apps.map((a) => a.eid), days, Date.now(), bots)
    : null
  if (!apps.length) return { text: `${space.slug} has no apps.`, space }
  if (!asked) return { text: NOT_ON, space }
  let all = await asked
  let seen = apps.map((app) => ({ app, stats: all.get(app.eid)! }))
    .sort((a, b) => b.stats.total - a.stats.total)
  let [first] = seen
  return {
    text: [
      `${space.slug}, ${bots ? 'visits with bots' : "people's visits"} in ${
        first!.stats.days
      } days${ago(first!.stats)}:`,
      ...seen.map(({ app, stats }) =>
        `- ${app.slug} — ${stats.total} (${appUrl(space, app, ctx.env)})`
      ),
      'Name an app for its pages, referring sites and countries.',
    ].join('\n'),
    space,
  }
}

// One browser's pages of the app, in lines (views.ts `trail`).
let trailed = async (
  ctx: Parameters<Row['run']>[0],
  app: { eid: string; slug: string },
  visitor: string,
) => {
  if (!UUID.test(visitor)) {
    throw refuse('visitor', 'a browser is named by its eid, a created.via')
  }
  let steps = await trail(ctx.env, app.eid, visitor.toLowerCase())
  if (!steps) return NOT_ON
  if (!steps.length) {
    return `No page of ${app.slug} ran in that browser in the last ` +
      `${KEPT_DAYS} days.`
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

let UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The connector row for reading an app's visitor counts. */
export let viewsTools = STATS.map(worded)
