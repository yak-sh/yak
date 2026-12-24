// `/api/machine`, the door a machine linked to a space calls out through
// (@yaks/platform/machine-link), over this Worker's directory and egress.
import { machineDoor } from '@yaks/platform/machine-link'
import { adminWho } from './asking.ts'
import { ctxOf, dirOf } from './connections.ts'
import { stamp } from './directory.ts'
import type { Env } from './env.ts'
import { fromMachine } from './outbound.ts'
import { machineSandbox } from './sandbox.ts'

export let fetch = machineDoor<Env>({
  ctxOf,
  directory: dirOf,
  who: (env, req) => adminWho(env, req, () => Promise.resolve(null)),
  write: (env, who, entities) =>
    stamp(env, { entities }, {
      actor: { by: who.actor ?? who.person!, via: who.via },
    }),
  send: (env, link, req) => fromMachine(req, env, link),
  sandbox: machineSandbox,
})
