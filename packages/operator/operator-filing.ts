/**
 * Work filed under an app by its address. A space's Operator store keeps the
 * space as its project and no row for an app, so an app's work is filed on the
 * space's project with the app's slug as its `domain`, which is what the
 * Tasks page lists it under.
 *
 * @module
 */
import type { App, Space } from '@yaks/platform/directory-types'
import { conjoin, line } from '@yaks/query'
import { scope } from '@yaks/store/query-line'
import { ACCEPTED } from '@yaks/task'
import { refuse } from '@yaks/tools/arguments'

type Args = Record<string, unknown>
type Placed = { space: Space; app: App }

// The tools that file work, and the arguments holding more of it.
let FILES = new Set([
  'task_new',
  'task_update',
  'decision_new',
  'decision_record',
])
let ROWS = ['tasks', 'steps', 'updates']

let isRow = (v: unknown): v is Args =>
  !!v && typeof v == 'object' && !Array.isArray(v)

let rowsOf = (args: Args): Args[] => [
  args,
  ...ROWS.flatMap((key) =>
    Array.isArray(args[key]) ? (args[key] as unknown[]).filter(isRow) : []
  ),
]

let isAddress = (v: unknown): v is string =>
  typeof v == 'string' && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(v)

/** The apps `args` name as a project, by address, among those `reach` answers.
 * It is asked only when a call to `tool` names one that way. */
export let appsNamed = async <P extends Placed>(
  tool: string,
  args: Args,
  reach: () => P[] | Promise<P[]>,
): Promise<Map<string, P>> => {
  let said = FILES.has(tool)
    ? new Set(rowsOf(args).map((row) => row.project).filter(isAddress))
    : new Set<string>()
  if (!said.size) return new Map()
  return new Map(
    (await reach()).map((at) =>
      [`${at.space.slug}/${at.app.slug}`, at] as const
    ).filter(([address]) => said.has(address)),
  )
}

/** `args` with each app they name as a project filed on `home`, the space
 * whose store the call runs in, under the app's slug, or its whole address
 * where it is another space's. A `domain` the caller gave stands, and a name
 * that is no app of `apps` is left for the tool to answer.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let apps = new Map([['ada/shop', { space: { eid: 's' }, app: { slug: 'shop' } }]])
 * let args = { title: 'Add a map', project: 'ada/shop' }
 * equal(filedUnder(args, apps, 's'), {
 *   title: 'Add a map',
 *   project: 's',
 *   domain: 'shop',
 * })
 * ```
 */
export let filedUnder = (
  args: Args,
  apps: Map<
    string,
    { space: Pick<Space, 'eid'>; app: Pick<App, 'slug'> }
  >,
  home: string,
): Args => {
  if (!apps.size) return args
  let filed = (row: Args): Args => {
    let at = apps.get(String(row.project))
    return at
      ? {
        ...row,
        project: home,
        domain: row.domain ??
          (at.space.eid == home ? at.app.slug : row.project),
      }
      : row
  }
  return {
    ...filed(args),
    ...Object.fromEntries(
      ROWS.filter((key) => Array.isArray(args[key])).map((key) => [
        key,
        (args[key] as unknown[]).map((row) => isRow(row) ? filed(row) : row),
      ]),
    ),
  }
}

type Address = {
  space: Pick<Space, 'eid' | 'slug'>
  app: Pick<App, 'slug'>
}

/** What a task_list's query names with `.in=`, or nothing. */
export let listedIn = (tool: string, args: Args): string | undefined =>
  tool == 'task_list' && typeof args.query == 'string' &&
    args.query.includes('.in=')
    ? scope(args.query).said || undefined
    : undefined

/** The apps of `reach` that `said` names, by slug or by address. */
export let appsAt = <A extends Address>(said: string, reach: A[]): A[] =>
  reach.filter(({ space, app }) =>
    said == app.slug || said == `${space.slug}/${app.slug}`
  )

/** A task_list's `args` with the `.in=` of its query said as the store of
 * `home` keeps it: an app is the `domain` its work is filed under
 * (`filedUnder`), and the space itself is the whole store. A query of `.in=`
 * alone lists what a call without a query does, the open tasks.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let home = { eid: 's', slug: 'ada' }
 * let reach = [{ space: home, app: { slug: 'shop' } }]
 * let query = (query: string) =>
 *   listedUnder('task_list', { query }, home, reach).query
 * equal(query('.task.status=done&.in=shop'), '.task.status=done&.filed.domain=shop')
 * equal(query('.task.status=done .in=ada'), '.task.status=done')
 * ```
 */
export let listedUnder = (
  tool: string,
  args: Args,
  home: { eid: string; slug?: string },
  reach: Address[],
): Args => {
  let said = listedIn(tool, args)
  if (!said) return args
  let found = appsAt(said, reach)
  let ours = found.find(({ space }) => space.eid == home.eid)
  if (!ours && said != home.slug && found.length != 1) {
    throw refuse(
      'arguments',
      found.length
        ? `.in=${said} is an app in ${
          found.map(({ space }) => space.slug).join(' and ')
        }: write .in=<space>/${said}.`
        : `.in=${said} is no app you can reach. Leave .in out to list every ` +
          'task of the space.',
    )
  }
  let at = ours ?? (said == home.slug ? undefined : found[0])
  let domain = at && (ours ? at.app.slug : `${at.space.slug}/${at.app.slug}`)
  let rest = scope(String(args.query)).line
  if (!domain) return { ...args, query: rest || undefined }
  return {
    ...args,
    query: conjoin(
      rest || `.task.status=open&${ACCEPTED}`,
      line`.filed.domain=${domain}`,
    ),
  }
}

/** Whether `args` file any work on the project `eid`. */
export let filesOn = (args: Args, eid: string): boolean =>
  rowsOf(args).some((row) => row.project == eid)
