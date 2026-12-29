// The yaks.app connector of this checkout for the feature trial, served by a
// sitting's own kernel (./feature-space.ts).
import { connect } from '@yaks/mcp-client'
import { type ConnectedDoor, doorOf } from '../../packages/trial/feature-run.ts'
import { furnish } from './feature-furnish.ts'
import { sittingSpace, within } from './feature-space.ts'
let { bearerFor } = await import('../../workers/yak/probe.ts')

let space = (say?: string): Promise<ConnectedDoor> =>
  within(async () => {
    let own = await sittingSpace()
    let { k, cookie } = own
    if (say) await furnish(own, say)
    let bearer = await bearerFor(k, cookie)
    let server = connect({ name: 'door', url: `https://${k.host}/mcp` }, {
      token: () => bearer,
      fetch: async (input, init) => {
        let req = new Request(input, init)
        let { host, pathname, search } = new URL(req.url)
        return await k.at(host, pathname + search, {
          method: req.method,
          headers: Object.fromEntries(req.headers),
          ...req.body ? { body: await req.text() } : {},
        })
      },
    })
    let door = await doorOf(server)
    return {
      ...door,
      call: (name: string, args: Record<string, unknown>) =>
        within(() => door.call(name, args)),
      close: () =>
        within(async () => {
          await door.close()
          await k.stop()
        }),
    }
  })

/** This checkout's connector, with a Plus space for each sitting that
 * holds what its request speaks of. */
export let connector = async (): Promise<ConnectedDoor> => ({
  ...await space(),
  open: space,
})
