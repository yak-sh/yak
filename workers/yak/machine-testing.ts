// A person's machine behind their space's tunnel: Ada owns the space `adas`
// and is the person whose own acts the machine takes (@yaks/tunnel's
// testing.ts); Bob is an editor there.
import { mint } from '@yaks/graph'
import { machine } from '../../packages/tunnel/testing.ts'
import { platform } from './directory-probe.ts'
import { vaulted } from './testing.ts'
import { directoryOf, stamp } from './directory.ts'
import type { Env } from './env.ts'

/** The machine, opening `tools` to the Operator, and the platform its
 * tunnel's space is on, named `name`. */
export let machineOf = async (name: string, tools: string[]) => {
  let ada = mint(), bob = mint()
  let { box, gateways, person, persona } = await machine(ada, tools)
  let DISPATCH = gateways as unknown as Env['DISPATCH']
  let { env } = platform(name, { DISPATCH, ...vaulted() })
  let dir = directoryOf(env.STORE)
  let eid = await dir.mint(ada, 'adas', 'Ada', {
    'x-yak-person': ada,
    'x-yak-role': 'owner',
  })
  await stamp(env, {
    entities: [{
      entity: { eid },
      tunnel: { id: mint(), service: mint(), adopted: true },
    }, {
      entity: { eid: '$seat' },
      member: { space: eid, person: bob, role: 'editor' },
    }],
  })
  let space = (await dir.at(eid))!
  return { box, env, dir, space, ada, bob, person, persona }
}
