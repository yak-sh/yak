// Every refusal a hosted tool gives reaches Shep, grouped, once an hour
// (D-152906). A refusal is no bug (defects.ts `refused`): the caller asked
// for something the tool would not do. But a tool refused often, or for a
// cause its description never warned of, is an interface failing its callers:
// a schema, a description or a guide page worth fixing. So each one is kept
// in the platform store as an occurrence, and the store's hourly wake groups
// what has not yet been counted into one letter.
//
// An occurrence is `tool_refusal{tool, source, space, session, release, at}`,
// worn with `refusal{code}` and `content{body}`, its cause: the refusal's own
// words with the values in them taken out (`cause`), so a group gathers every
// call refused the same way and the record holds no argument, address or key
// a caller sent. Its eid derives from the call it refused (`source`), so a
// call seen at two boundaries, the Operator's session and a connector tool
// inside it, is one occurrence.
//
// The report is a `refusal_report{}` that is its own letter to Shep
// (mail-config.ts `toPlatform`: `doc{title, body}`, `mail`, `deliver`),
// written in one transaction with `counted{report}` on each occurrence it
// counts: a restart in between leaves either neither or both, and an
// occurrence that arrives late, or past a report's `MOST`, is simply not yet
// counted and goes in the next one. An hour with nothing to count writes
// nothing and sends nothing. The store's pool sends the letter as it sends
// every platform letter (@yaks/mail `mail_post`), waiting out a mail outage,
// and `delivered{at}` says it left.
//
// A refusal coded `app` is no tool failing its caller: the app's own code
// failed to load (dispatch.ts `unloaded`), and that reaches its space through
// app_errors. So it is never kept here, and no letter lists it.
//
// The letter is the record: it keeps the grouped counts for good. So the same
// firing forgets the occurrences behind them once their report has left and
// they are `KEPT` old (`forgotten`). One never counted, or counted in a
// letter still waiting on the mail, stays until it is reported.
//
// A report fires after the calls it counts, and a fix may ship in between.
// Worker version IDs are not shared across scripts: the Store that writes the
// letter cannot tell from its own ID what other Workers were serving.
import { line } from '@yaks/query'
import { REFUSAL_READ } from '@yaks/platform/query-refusal'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf, derivedEid, who } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { SHOW_MISSING } from '@yaks/graph/errors'
import type { Refused } from '@yaks/tools'
import { background, caught } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import { INTERNAL, NOREPLY, toPlatform } from './mail-config.ts'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from './speaks.ts'
import { running, VERSION } from '@yaks/platform/running'
import type { Ctx } from './tool.ts'

/** The most occurrences one report counts; the rest wait for the next. */
export let MOST = 500

let DAY = 86_400_000

/** How old an occurrence grows before it is forgotten, once the letter that
 * counted it has left. */
export let KEPT = 30 * DAY

/** The most groups a letter spells out; the rest are counted in one line. */
let GROUPS = 40

/** The most calls a group names as its evidence. */
let CALLS = 3

/** The most space names a group lists beneath its cause. */
let NAMES = 10

// What a value in a refusal's words looks like, each said as what it is: an
// address, a link, an id or key, a number, or something quoted at length.
let VALUES: [RegExp, string][] = [
  // An app a space does not hold reads as the refusal does, its names said
  // as what they are, so every such refusal counts as one cause.
  [
    /^App \S+ not found in space [\w-]+\./,
    'App <app> not found in space <space>.',
  ],
  // A space with no such domain, whether or not the call named the space.
  [/^[\w-]+ has no domain /, '<space> has no domain '],
  [/\bhttps?:\/\/\S+/g, '<url>'],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>'],
  [
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    '<id>',
  ],
  [/\b(?=[\w+/=-]*\d)[\w+/=-]{16,}/g, '<token>'],
  // A quote opens where no word runs into it and closes where none runs on,
  // so the words between two short quoted names, or an apostrophe's, stay.
  [/(?<!\w)(["'`])(?:(?!\1).){25,}?\1(?!\w)/g, '$1…$1'],
  [/\b\d+(\.\d+)?\b/g, '<n>'],
]

// A domain tool's refusal names the hostname the caller sent. Only there is a
// dotted word taken for one: elsewhere it is a file or a property
// (`vocab.json`, `doc.title`).
let HOSTNAME: [RegExp, string] = [
  /(?<![\p{L}\p{N}_.@-])(?:[\p{L}\p{N}_-]+\.)+(?:xn--[a-z0-9-]+|\p{L}{2,})(?![\p{L}\p{N}_@-])/gu,
  '<hostname>',
]

/**
 * A refusal's cause: its words with the values a caller sent taken out, so
 * every call refused the same way reads alike, and none of what one sent is
 * kept.
 *
 * ```ts
 * import { cause } from './refusals.ts'
 * cause('note: 342 characters, and a note is at most 200')
 * // 'note: <n> characters, and a note is at most <n>'
 * cause('no app ada@example.com/0b0f6b4e-6a8e-4f44-9c1c-3a1c3a1c3a1c')
 * // 'no app <email>/<id>'
 * cause('ada has no domain ada.example.com', 'domain_status')
 * // '<space> has no domain <hostname>'
 * ```
 */
export let cause = (said: string, tool = ''): string =>
  (tool.startsWith('domain_') ? [HOSTNAME, ...VALUES] : VALUES)
    .reduce((s, [value, as]) => s.replace(value, as), said)
    .replace(/\s+/g, ' ').trim().slice(0, 300)

/** Where a refusal happened, as far as its boundary knows. */
export type Where = {
  space?: string | null
  session?: string | null
  release?: string
  // The space's slug the refusal's words may name, which a report leaves out
  // of the cause it groups by (`causeOf`) and lists beneath the group.
  slug?: string
}

/** Where a connector call was refused: the space it was admitted to, or
 * else the one its arguments name, where there is one. Only the space's eid
 * is kept, never what was sent. */
export let admitted = (ctx: Pick<Ctx, 'dir' | 'entered'>) =>
async (
  call: Bundle,
): Promise<Where> => {
  let entered = ctx.entered?.space
  if (entered) return { space: entered.eid, slug: entered.slug }
  let slug = argsOf(call).space
  if (typeof slug != 'string' || !slug) return {}
  let space = await ctx.dir.space(slug).catch((e) => {
    caught(e, { request: 'tool refusal space' })
    return null
  })
  // The slug only where the space was found: what the caller sent that names
  // no space stays out of the record.
  return { space: space?.eid ?? null, slug: space?.slug }
}

/** One occurrence as the platform store keeps it. */
export let occurrence = (
  refusal: Parameters<Refused>[0],
  call: Bundle,
  tool: string | undefined,
  where: Where,
  at: string,
): Row => ({
  entity: { eid: identityEid('tool_refusal', [call.entity.eid]) },
  tool_refusal: {
    tool: tool ?? '',
    source: call.entity.eid,
    space: where.space ?? null,
    session: where.session ?? who(call)?.via ?? null,
    release: where.release ?? VERSION,
    at,
    ...where.slug ? { slug: where.slug } : {},
  },
  refusal: { code: refusal.code },
  content: {
    body: refusal.code == SHOW_MISSING
      ? 'Some requested references name nothing in this store selection.'
      : cause(refusal.summary ?? refusal.said, tool),
  },
})

type Kernel = Pick<Env, 'STORE' | 'META' | 'CLOCK' | 'CF_VERSION_METADATA'>

let stamped = (env: Kernel) =>
  new Date(env.CLOCK?.now() ?? Date.now()).toISOString()

// Written behind the answer, never holding it up or failing it.
let keep = (env: Kernel, tool: string, row: () => Row | Promise<Row>) =>
  background(
    (async () => {
      await meta(env).apply([await row()], KERNEL)
    })().catch((e) => caught(e, { request: 'tool refusal', tool })),
  )

/** What hears a boundary's refusals: each one but an app's own error written to
 * the platform store. `where` is asked of each call as it is heard, since a call
 * admits its space as it runs. */
export let hearing = (
  env: Kernel,
  where: (call: Bundle) => Where | Promise<Where> = () => ({}),
): Refused =>
(refusal, call, tool) => {
  if (refusal.code == 'app') return
  let now = stamped(env)
  keep(env, tool ?? '', async () =>
    occurrence(refusal, call, tool, {
      release: env.CF_VERSION_METADATA?.id,
      ...await where(call),
    }, now))
}

/** A model call refused because the space's plan doesn't pay for the model
 * (model-spend.ts), kept as the tool `model`'s refusal:
 * `.tool_refusal.tool=model`. Its cause names the model, which is the
 * catalogue's word and no value a caller sent. */
export let unpaid = (
  env: Kernel,
  { call, space, model, plan }: {
    call: string
    space: string
    model: string
    plan: string
  },
) => {
  let said = `${model} is not a model ${plan} pays for`
  let row = occurrence(
    { code: 'limit', said },
    { entity: { eid: call } },
    'model',
    { space, release: env.CF_VERSION_METADATA?.id },
    stamped(env),
  )
  keep(env, 'model', () => ({ ...row, content: { body: said } }))
}

type Row = Bundle & {
  tool_refusal: Comp
  refusal?: Comp
  content?: Comp
}

let text = (c: Comp | undefined, k: string) =>
  c?.[k] == null ? '' : String(c[k])

/** A row's cause with the space slug it named taken out, so one cause counts
 * once whichever space said it. The detail keeps the slug (`letter`). */
let causeOf = (row: Row) => {
  let body = text(row.content, 'body')
  let slug = text(row.tool_refusal, 'slug')
  if (!slug) return body
  // Escaped, so a slug's own punctuation matches only itself.
  let escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let word = `(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`
  return body.replace(new RegExp(word, 'g'), '<space>')
}

/** The report a firing at `at` makes: one eid per firing, so a firing run
 * twice writes the same report. */
export let reportOf = (at: string) => derivedEid(`refusal_report ${at}`)

/** The query reading every occurrence a report counted. */
export let countedIn = (report: string) => line`.counted.report=${report} *`

/** The letter for a report's occurrences, grouped by tool, code and cause,
 * the most refused first. The report's Worker version is context, not a
 * baseline for ranking or dating versions of other Workers. */
export let letter = (report: string, rows: Row[], writer?: string) => {
  let groups = new Map<string, Row[]>()
  for (let row of rows) {
    let key = [
      text(row.tool_refusal, 'tool'),
      text(row.refusal, 'code'),
      causeOf(row),
    ].join('\n')
    groups.set(key, [...groups.get(key) ?? [], row])
  }
  let releases = (rows: Row[]) => [
    ...new Set(rows.map((r) => text(r.tool_refusal, 'release'))),
  ]
  let ranked = [...groups.values()].sort((a, b) => b.length - a.length)
  let distinct = (rows: Row[], k: string) =>
    new Set(rows.map((r) => text(r.tool_refusal, k)).filter(Boolean)).size
  let said = ranked.slice(0, GROUPS).map((rows) => {
    let times = rows.map((r) => text(r.tool_refusal, 'at')).sort()
    let [first] = rows
    let spaces = distinct(rows, 'space'), sessions = distinct(rows, 'session')
    let calls = rows.slice(0, CALLS).map((r) => text(r.tool_refusal, 'source'))
    let names = [
      ...new Set(rows.map((r) => text(r.tool_refusal, 'slug')).filter(Boolean)),
    ]
    return [
      `${rows.length} × ${text(first.tool_refusal, 'tool') || 'no tool'} · ${
        text(first.refusal, 'code')
      }`,
      causeOf(first),
      `first ${times[0]} · last ${
        times.at(-1)
      } · ${spaces} spaces · ${sessions} sessions · release ${
        releases(rows).join(', ')
      }`,
      `calls ${calls.join(', ')}${
        rows.length > calls.length
          ? ` and ${rows.length - calls.length} more`
          : ''
      }`,
      ...names.length
        ? [
          `named ${names.slice(0, NAMES).join(', ')}${
            names.length > NAMES ? ` and ${names.length - NAMES} more` : ''
          }`,
        ]
        : [],
    ].join('\n')
  })
  let rest = ranked.length - said.length
  return {
    title: `yaks.app tool refusals: ${rows.length} in ${ranked.length} ${
      ranked.length == 1 ? 'group' : 'groups'
    }`,
    body: [
      `${rows.length} tool refusals since the last report, grouped by tool, ` +
      'code and cause, the most first. A refusal is not a tracker bug; it ' +
      'can show where a tool should explain what it accepts more clearly. ' +
      "Each cause is the refusal's words with its values taken out: " +
      `${
        VALUES.map(([, as]) => as).filter((as) => as.startsWith('<'))
          .join(', ')
      } stand for what the caller sent, and its refusal ` +
      'named them; nothing kept here holds them.',
      ...writer
        ? [
          `The Store wrote this report on Worker version ${writer}. ` +
          'Other Workers have their own version IDs. Compare each occurrence ' +
          'with the release that shipped the fix before deciding whether it still applies.',
        ]
        : [],
      ...said,
      ...rest > 0 ? [`and ${rest} more groups`] : [],
      REFUSAL_READ,
      // Code, so the report's eid stays whole for the box to query by.
      `Every occurrence, for ${KEPT / DAY} days: ` +
      `\`yak admin query yak/platform '${
        countedIn(report)
      }' --as admin@bot.yak.sh\``,
    ].join('\n\n'),
  }
}

/** Count what no report has counted yet into one, written as its letter
 * with the marks that say each occurrence is counted, in one transaction.
 * Nothing to count writes nothing. `writer` is the reporting Store's version. */
export let reported = async (
  g: Pick<Graph, 'read' | 'get' | 'apply'>,
  at: string,
  most = MOST,
  writer = running()?.id,
): Promise<string | null> => {
  let report = reportOf(at)
  let [held] = await g.get([report])
  if (held && !held.tombstone) return report
  let rows = await g.read(
    line`.tool_refusal !counted * .order=tool_refusal.at .limit=${most}`,
  ) as Row[]
  if (!rows.length) return null
  let { title, body } = letter(report, rows, writer)
  let [address, mailed] = toPlatform(INTERNAL, report, {
    subject: title,
    body,
    reply: NOREPLY,
  })
  await g.apply([
    address,
    { ...mailed, refusal_report: {} },
    ...rows.map((row) => ({ entity: row.entity, counted: { report } })),
  ], { trusted: true })
  return report
}

/** Move delivered occurrences older than `KEPT` into recoverable graph trash.
 * The grouped report stays live; the individual evidence remains restorable. */
export let forgotten = async (
  g: Pick<Graph, 'read' | 'apply'>,
  at: string,
  most = MOST,
): Promise<number> => {
  let before = new Date(Date.parse(at) - KEPT).toISOString()
  let rows = await g.read(
    line`.tool_refusal.at<=${before} .counted.report.delivered .limit=${most}`,
  )
  if (!rows.length) return 0
  await g.apply(
    rows.map(({ entity: { eid } }) => ({ entity: { eid }, $delete: true })),
    { trusted: true },
  )
  return rows.length
}
