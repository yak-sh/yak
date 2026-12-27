/**
 * Work filed under an app by its address. A space's Operator store keeps the
 * space as its project and no row for an app, so an app's work is filed on the
 * space's project with the app's slug as its `domain`, which is what the
 * Tasks page lists it under.
 *
 * @module
 */
import type { App, Space } from '@yaks/platform/directory-types'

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

/** Whether `args` file any work on the project `eid`. */
export let filesOn = (args: Args, eid: string): boolean =>
  rowsOf(args).some((row) => row.project == eid)
