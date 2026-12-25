// Spaces' tunnels (@yaks/tunnel/space-tunnel), over this Worker's directory,
// app runner, confirmation letters and Operators.
import { rootOf } from '@yaks/operator/operator-root'
import { itsApp } from '@yaks/release/app-worker-grant'
import { script } from '@yaks/release/app-worker-run'
import { spaceTunnels } from '@yaks/tunnel/space-tunnel'
import { adminWho } from './asking.ts'
import * as dirPart from './directory.ts'
import { directory, stamp } from './directory.ts'
import { bound, type Env } from './env.ts'

export let {
  fetch,
  reach,
  machine,
  deliverActivity,
  purgeTunnel,
  trashedTunnel,
} = spaceTunnels<Env>({
  directory: (env) => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  delivering: ({ DIRECTORY, STORE, META, CLOCK }) => {
    let door = DIRECTORY ?? (STORE && {
      fetch: (req: Request) => dirPart.fetch(req, { STORE, META, CLOCK }),
    })
    return door ? directory(door) : null
  },
  caller: (env, req) => adminWho(env, req, () => Promise.resolve(null)),
  stamp: (env, mutation, opts) => stamp(env, mutation, opts),
  requested: async (...asked) =>
    (await import('./confirm.ts')).requested(...asked),
  script: (runner, name, app, who) => script(runner, name, app, who),
  itsApp,
  ready: async (env, space, person) =>
    (await import('./build-door.ts')).operatorReady(
      env,
      space,
      'machine',
      person,
    ),
  conversation: rootOf,
  holds: async (env, space, person, task) => {
    let { storeHistory } = await import('./build-door.ts')
    return await storeHistory(env, space, { person, role: 'owner' }, { task })
      .then(() => true, (e) => {
        if (e?.status == 404) return false
        throw e
      })
  },
  receive: async (env, space, person, request) => {
    let { builderOf, SPACE } = await import('./build-door.ts')
    return await builderOf(env, space.eid)(() =>
      new Request('https://builder/operator/receive', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-yak-kernel': '1',
          'x-yak-person': person,
          [SPACE]: space.eid,
        },
        body: JSON.stringify(request),
      })
    )
  },
})
