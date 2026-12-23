import { refused, request } from '@yaks/tracker/remote'
import type { TurnPart } from '@yaks/timing/operator'
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
// What the platform admin's Operator reads of the platform (T-146331): its
// errors and bugs in the platform tracker and every space's, a space's budget
// and spend, and
// the fee. They are offered only in the sessions of a person who owns the
// meta space (tool.ts `admin`), read through the whole directory, since an
// Operator's own is narrowed to its space. Each only reads: nothing that
// writes, erases, refunds, rolls back or stops is an Operator's. They carry
// the names the box's admin and tracker tools publish.
import type { Tool } from '@yaks/session'
import { errors } from '@yaks/tracker/errors'
import { type Options, read } from '@yaks/tracker/routes'
import { bugsIn, everywhere } from '@yaks/tracker/everywhere'
import { type Directory } from './directory.ts'
import type { Env } from './env.ts'
import { freePlan, standing } from './budget.ts'
import { budgetLines, freeBudgetLine } from '@yaks/platform/budget'
import { rate } from '@yaks/platform/fee'
import { perUnit } from '@yaks/platform/price'
import { refuse, rejected } from '@yaks/tools/arguments'
import { feeOf } from './sell.ts'

let text = (v: unknown) => typeof v == 'string' ? v.trim() : ''

// The platform tracker, through the Worker's binding onto it: the same
// signed reads the box makes, scoped to the platform.
let trackerOf = (env: Env): { options: Options; go: typeof fetch } => {
  let tracker = env.TRACKER
  if (!tracker || !env.TRACKER_SECRET) {
    throw Error('the platform tracker is not bound here')
  }
  return {
    options: {
      remote: { url: 'https://tracker.internal', secret: env.TRACKER_SECRET },
    },
    go: (input, init) => tracker.fetch(new Request(input, init)),
  }
}

/** Bounded turn traces read from the platform tracker with its admin ticket. */
export let operatorTimings = async (
  env: Env,
  turn?: string,
): Promise<TurnPart[]> => {
  let { options, go } = trackerOf(env)
  let q = turn
    ? line`.turn_part.turn=${turn}&.order=turn_part.at&.limit=100`
    : line`.turn_part.phase=${[
      'first word',
      'turn end',
      'edge intake',
    ]}&.order=-turn_part.at&.limit=100`
  let answer = await request(
    options.remote!,
    'query',
    new URLSearchParams({ q }),
    {},
    go,
  )
  if (!answer.ok) {
    await answer.body?.cancel()
    throw refused(
      answer,
      `Tracker could not read Operator timings (${answer.status})`,
    )
  }
  let rows: Bundle[] = await answer.json()
  return rows.map((row) => row.turn_part as TurnPart)
}

let bugs = async (env: Env, params: Record<string, string>) => {
  let { options, go } = trackerOf(env)
  let got = await read(
    options,
    'bugs',
    new URLSearchParams(params),
    undefined,
    go,
  )
  if (!got.ok) throw rejected(got.status, got.error)
  return JSON.stringify(got.value)
}

/** The platform admin's read-only tools, over the whole directory. */
export let adminTools = (env: Env, dir: Directory): Tool[] => [
  {
    name: 'admin_errors',
    title: "Read yaks.app's errors",
    step: {
      doing: "Reading yaks.app's errors…",
      done: "Read yaks.app's errors",
    },
    description:
      "Every unresolved bug in yaks.app's trackers, the platform's and each space's, newest first: lifetime count, first and last seen, global bug id, the space whose tracker holds it (the scope bug_show takes), who it reached, place and message. Then the time to fix of the bugs resolved in the window (a week without since), and how long the oldest has been open. bug_show reads one in full.",
    parameters: {
      type: 'object',
      properties: {
        since: {
          type: 'string',
          description:
            'Only bugs last seen in this window, such as 10m, 6h or 7d; every unresolved bug by default.',
        },
        resolved: {
          type: 'boolean',
          description:
            "Also list each bug resolved in the window with its resolver's explanation.",
        },
      },
    },
    readOnly: true,
    run: async (args) => {
      let { options, go } = trackerOf(env)
      return (await errors(text(args.since) || undefined, options, {
        fetch: go,
        resolved: args.resolved === true,
      })).join('\n')
    },
  },
  {
    name: 'bug_list',
    title: "List yaks.app's bugs",
    step: { doing: "Listing yaks.app's bugs…", done: "Listed yaks.app's bugs" },
    description:
      "List bugs in every yaks.app tracker, the platform's and each space's, open by default, as rows; a space tracker's rows name the space in $scope, the scope bug_show takes, and a tracker that could not be read is said in unread. A query narrows them, such as .bug.status=open .order=-bug.hits.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A tracker query.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'How many from each tracker; 50 by default.',
        },
      },
    },
    readOnly: true,
    run: async (args) => {
      let { options, go } = trackerOf(env)
      let query = text(args.query) || '.bug.status=open'
      let { rows, unread } = await everywhere(
        options,
        (scope) => bugsIn(options, scope, query, Number(args.limit ?? 50), go),
        go,
      )
      return JSON.stringify({ rows, ...unread.length ? { unread } : {} })
    },
  },
  {
    name: 'bug_show',
    title: 'Show a yaks.app bug',
    step: { doing: 'Reading a bug…', done: 'Read a bug', icon: 'read' },
    description:
      "Read a bug in yaks.app's tracker, its marks and its newest retained occurrences in full, with the requests they ran during. Answers rows, occurrences (how many it retains) and, where older ones remain, next: pass it as after to read the next page.",
    parameters: {
      type: 'object',
      properties: {
        bug: {
          type: 'string',
          description:
            'The bug’s global eid, or the hex it starts with (4fde03f7).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'How many occurrences, newest first; 5 by default.',
        },
        after: {
          type: 'string',
          description: 'The next a previous answer named.',
        },
        scope: {
          type: 'string',
          description:
            "The global eid of the space whose tracker holds the bug, as bug_list names it in $scope; the platform's by default.",
        },
      },
      required: ['bug'],
    },
    readOnly: true,
    run: (args) =>
      bugs(env, {
        bug: text(args.bug),
        limit: String(args.limit ?? 5),
        ...text(args.after) ? { after: text(args.after) } : {},
        ...text(args.scope) ? { scope: text(args.scope) } : {},
      }),
  },
  {
    name: 'admin_budget',
    title: 'Read an AI budget',
    step: {
      doing: 'Reading an AI budget…',
      done: 'Read an AI budget',
      icon: 'read',
    },
    description:
      "Read the Free plan's monthly AI allowance or a space's AI budget, what it spent this month as measured, what open holds draw beside that, what calls nothing measured were estimated at, which counts against nothing, and the building credit it began the month with.",
    parameters: {
      type: 'object',
      properties: {
        space: { type: 'string', description: 'The space, by its subdomain.' },
        tier: { type: 'string', enum: ['free'], description: 'The Free plan.' },
      },
    },
    readOnly: true,
    run: async (args) => {
      let slug = text(args.space)
      let tier = text(args.tier)
      if (tier) {
        if (tier != 'free' || slug) {
          throw refuse('arguments', 'choose a space or the Free plan')
        }
        return freeBudgetLine(freePlan(await dir.freeBudget()))
      }
      let space = slug ? await dir.space(slug) : null
      if (!space) throw refuse('missing', `no space is called "${slug}"`)
      return budgetLines(await standing(dir, space)).join('\n')
    },
  },
  {
    name: 'admin_fee',
    title: "Read yaks.app's fee",
    step: { doing: "Reading yaks.app's fee…", done: "Read yaks.app's fee" },
    description: 'Read the platform’s default fee or a space’s effective fee.',
    parameters: {
      type: 'object',
      properties: { space: { type: 'string', description: 'Space slug.' } },
    },
    readOnly: true,
    run: async (args) => {
      let slug = text(args.space)
      let space = await (slug ? dir.space(slug) : dir.platform())
      if (!space) {
        throw refuse(
          'missing',
          slug
            ? `no space is called "${slug}"`
            : 'the directory has not seeded yet',
        )
      }
      let bps = await feeOf(dir, space)
      return `${slug ? space.slug + ' · ' : ''}${bps} bps — ${
        perUnit(rate(bps), 'sale')
      }`
    },
  },
]
