// The line a connected agent hears when a space nears a ceiling of its plan,
// beside the reply to whatever it was doing.
import type { Bundle } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { unmeasured } from './budget.ts'
import { monthOf } from './meter.ts'
import { holding } from './space-held.ts'
import { divided, gauged, level } from './standing.ts'

/** What saying a space's standing is read and written through. */
export type CeilingHost<E extends Host> = {
  directory: (env: E) => Directory
  budgets: (env: E) => Directory
  stamp: (env: E, body: { entities: Bundle[] }) => Promise<unknown>
}

/** Where `space` stands against its ceilings, or '' where there is nothing
 * new to say. `roster` is the space's apps out of the trash, where the caller
 * has them. */
export type CeilingLine<E> = (
  env: E,
  space: Space,
  roster?: Promise<App[]>,
) => Promise<string>

// Where the space stands against its ceilings, said once (T-32758), in the
// line app_list says for the space (./standing.ts `gauged`). It rides the
// reply because it is the same kind of news as a break — something the agent
// has to know and nobody said — and it wears the same mark: `notified`, here on
// the space itself, cleared by the hourly sweep when the standing moves
// (workers/yak usage.ts). So the agent hears a line when it is news, and not on
// every reply after. Nothing is said while a space is under 80% of every
// ceiling. Near a stored one, it also says what each app holds of it
// (./space-held.ts), since what to delete is the agent's next question. An app
// in the trash counts against no app ceiling (`app_new`), but its data and
// files count until it is erased. The space's apps out of the trash are read
// unless the caller has them (workers/yak agent.ts `answered`), and not at all
// once it has been told; those in it only when what each app holds is said.
export let ceilingLine = <E extends Host>(
  host: CeilingHost<E>,
): CeilingLine<E> =>
async (env, space, roster) => {
  if (space.told) return ''
  let live = await (roster ?? host.directory(env).live(space))
  let alive = live.filter((a) => !a.trashed).length
  let now = new Date()
  if (level(space, alive, now) == 'ok') return ''
  let apps = await host.directory(env).apps(space)
  let dir = host.budgets(env)
  let [paying, unsure] = await Promise.all([
    dir.withBudget(space),
    unmeasured((q) => dir.read(q), monthOf(now), 'space', [space.eid]),
  ])
  await host.stamp(env, {
    entities: [{ entity: { eid: space.eid }, notified: {} }],
  })
  return [
    `\n\n## ceiling\n${space.slug}: ${
      gauged(paying, alive, now, env, undefined, unsure.get(space.eid))
    }`,
    ...divided(space, alive, holding(space, apps), now),
  ].join('\n')
}
