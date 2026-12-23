// Lend the budget door this Worker's directory and website identity.
import { budgetDoor } from '@yaks/platform/budget-door'
import { directory, fetch as read, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'
import { adminWho } from './asking.ts'

export { freePlan, standing } from '@yaks/platform/budget-door'

export let fetch = (req: Request, env: Env): Promise<Response> =>
  budgetDoor(req, {
    directory: () => directory(bound(env.DIRECTORY, read, env)),
    who: (req, role) => adminWho(env, req, role),
    now: () => new Date(env.CLOCK?.now() ?? Date.now()),
    write: (eid, bundle, by) =>
      stamp(env, {
        entities: [{ entity: { eid }, ...bundle }],
      }, { actor: { by } }),
  })
