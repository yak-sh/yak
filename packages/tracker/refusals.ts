// Group tool refusals without retaining the values that callers sent.
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { derivedEid, who } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { SHOW_MISSING } from '@yaks/graph/errors'
import type { Refused } from '@yaks/tools'
import { fileCause, fileValues, queryValues } from './refusal-values.ts'

export let REFUSAL_READ: string =
  '.counted.report=<report-eid> selects occurrences in yak/platform. ' +
  'Read tool_refusal.source for the call ID, tool_refusal.session for the caller, ' +
  'tool_refusal.at for the time, tool_refusal.release for the release, and refusal.code for the code.'

/** The most occurrences one report counts; the rest wait for the next. */
export let MOST: number = 500

let DAY = 86_400_000

/** How old an occurrence grows before it is forgotten, once the letter that
 * counted it has left. */
export let KEPT: number = 30 * DAY

/** The most groups a letter spells out; the rest are counted in one line. */
let GROUPS = 40

/** The most calls a group names as its evidence. */
let CALLS = 3

/** The most space names a group lists beneath its cause. */
let NAMES = 10

// What a value in a refusal's words looks like, each said as what it is: an
// address, a link, an id or key, a number, or something quoted at length.
let VALUES: [RegExp, string][] = [
  // Take out the whole trashed-space slug before redacting tokens or numbers.
  // If the advice repeats the slug, both mentions must name the same space.
  [
    /^([a-z0-9][a-z0-9-]{0,62})( is in the trash — (?:ask an owner to call )?space_restore\(space: (['"]))\1\3\)/,
    '<space>$2<space>$3)',
  ],
  [
    /^[a-z0-9][a-z0-9-]{0,62}( is in the trash — ask an owner of the space to restore it)\b/,
    '<space>$1',
  ],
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
    .reduce((s, [value, as]) => s.replace(value, as), privateValues(said, tool))
    .replace(/\s+/g, ' ').trim().slice(0, 300)

let privateValues = (said: string, tool: string) => {
  if (['app_files', 'app_propose', 'app_test'].includes(tool)) {
    return fileCause(said)
  }
  if (tool == 'graph_query' || tool == 'graph_apply') return queryValues(said)
  return said
}

/** Where a refusal happened, as far as its boundary knows. */
export type Where = {
  space?: string | null
  session?: string | null
  release?: string
  // The space's slug the refusal's words may name, which a report leaves out
  // of the cause it groups by (`causeOf`) and lists beneath the group.
  slug?: string
}

let occurrenceCause = (
  said: string,
  call: Bundle,
  tool: string | undefined,
) => {
  let words = privateValues(said, tool ?? '')
  return cause(
    words === said && tool != 'graph_apply' ? fileValues(words, call) : words,
    tool,
  )
}

/** One occurrence as the platform store keeps it. */
export let occurrence = (
  refusal: Parameters<Refused>[0],
  call: Bundle,
  tool: string | undefined,
  where: Where,
  at: string,
  release: string,
): Row => ({
  entity: { eid: identityEid('tool_refusal', [call.entity.eid]) },
  tool_refusal: {
    tool: tool ?? '',
    source: call.entity.eid,
    space: where.space ?? null,
    session: where.session ?? who(call)?.via ?? null,
    release: where.release ?? release,
    at,
    ...where.slug ? { slug: where.slug } : {},
  },
  refusal: { code: refusal.code },
  content: {
    body: refusal.code == SHOW_MISSING
      ? 'Some requested references name nothing in this store selection.'
      : occurrenceCause(refusal.summary ?? refusal.said, call, tool),
  },
})

type Row = Bundle & {
  tool_refusal: Comp
  refusal?: Comp
  content?: Comp
}

let text = (c: Comp | undefined, k: string) =>
  c?.[k] == null ? '' : String(c[k])

/** A row's cause with the space slug it named taken out, so one cause counts
 * once whichever space said it. The detail keeps the slug (`letter`). The
 * `yak` of a `yak admin` command stays, even where the space is `yak`. */
let causeOf = (row: Row) => {
  let body = privateValues(
    text(row.content, 'body'),
    text(row.tool_refusal, 'tool'),
  )
  // This summary already has its slug removed. A slug like `trash` or
  // `owner` must not replace a word in the fixed guidance.
  if (body.startsWith('<space> is in the trash — ')) return body
  let slug = text(row.tool_refusal, 'slug')
  if (!slug) return body
  // Escaped, so a slug's own punctuation matches only itself.
  let escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let word = `(?<![A-Za-z0-9_-])(?!yak admin )${escaped}(?![A-Za-z0-9_-])`
  return body.replace(new RegExp(word, 'g'), '<space>')
}

/** The report a firing at `at` makes: one eid per firing, so a firing run
 * twice writes the same report. */
export let reportOf = (at: string): string => derivedEid(`refusal_report ${at}`)

/** The query reading every occurrence a report counted. */
export let countedIn = (report: string): ReturnType<typeof line> =>
  line`.counted.report=${report} *`

/** The letter for a report's occurrences, grouped by tool, code and cause,
 * the most refused first. The report's Worker version is context, not a
 * baseline for ranking or dating versions of other Workers. */
export let letter = (
  report: string,
  rows: Row[],
  writer?: string,
): { title: string; body: string } => {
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
      'Placeholders in a cause show what was removed: <value> is a query operand, ' +
      '<query> a query, <path> a file path, <space> a space name, <app> an app name, ' +
      '<hostname> a hostname, <url> a link, <email> an email address, <id> an ID, ' +
      '<token> a token, <n> a number, and “…” quoted text.',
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
  mail: (report: string, words: { title: string; body: string }) => Bundle[],
  most = MOST,
  writer?: string,
): Promise<string | null> => {
  let report = reportOf(at)
  let [held] = await g.get([report])
  if (held && !held.tombstone) return report
  let rows = await g.read(
    line`.tool_refusal !counted * .order=tool_refusal.at .limit=${most}`,
  ) as Row[]
  if (!rows.length) return null
  let [address, mailed] = mail(report, letter(report, rows, writer))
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

/** What a host lends to keep the refusals its tools give, over its
 * environment `E`. */
export type Keeping<E> = {
  /** write rows to the platform store as the host itself */
  apply: (env: E, rows: Bundle[]) => Promise<unknown>
  now: (env: E) => number
  /** the deploy answering */
  release: (env: E) => string | undefined
  /** the code running, where no deploy is known */
  version: string
  /** work behind the answer, never holding it up or failing it */
  behind: (work: Promise<unknown>, tool: string) => void
}

/** Keep each refusal as it is heard, from what a host lends. */
export let keeping = <E>(host: Keeping<E>): {
  /** What hears a boundary's refusals: each one but an app's own error.
   * `where` is asked of each call as it is heard, since a call admits its
   * space as it runs. */
  hearing: (
    env: E,
    where?: (call: Bundle) => Where | Promise<Where>,
  ) => Refused
  /** A model call refused because the space's plan doesn't pay for the model,
   * kept as the tool `model`'s refusal. Its cause names the model, which is
   * the catalogue's word and no value a caller sent. */
  unpaid: (
    env: E,
    said: { call: string; space: string; model: string; plan: string },
  ) => void
} => {
  let stamped = (env: E) => new Date(host.now(env)).toISOString()
  let keep = (env: E, tool: string, row: () => Row | Promise<Row>) =>
    host.behind((async () => host.apply(env, [await row()]))(), tool)
  return {
    hearing: (env, where = () => ({})) => (refusal, call, tool) => {
      if (refusal.code == 'app') return
      let now = stamped(env)
      keep(env, tool ?? '', async () =>
        occurrence(
          refusal,
          call,
          tool,
          {
            release: host.release(env),
            ...await where(call),
          },
          now,
          host.version,
        ))
    },
    unpaid: (env, { call, space, model, plan }) => {
      let said = `${model} is not a model ${plan} pays for`
      let row = occurrence(
        { code: 'limit', said },
        { entity: { eid: call } },
        'model',
        { space, release: host.release(env) },
        stamped(env),
        host.version,
      )
      keep(env, 'model', () => ({ ...row, content: { body: said } }))
    },
  }
}
