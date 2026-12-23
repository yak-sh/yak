// The tools that work on whole stores. `store_attach` (./attached.ts, D-469)
// attaches one app to another app's store, writing the `uses` link the serving
// path reads; `store_merge` is ./store-merge-tool.ts, and the tools that inspect
// a store and retry what it left undone are ./store-log-tools.ts.
import { link, unlink } from '@yaks/edge'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { USES } from '@yaks/connections/identity'
import { refuse, text } from '@yaks/tools/arguments'
import { addressOf, bindingOf, comp, held } from './attached.ts'
import { type Loading, loading } from './store-load-tool.ts'
import { logRuns } from './store-log-tools.ts'
import { merged } from './store-merge-tool.ts'
import { type Reaching, saying } from './tool-reach.ts'

let NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/** The implementations of the tools ./vocab/store-tools.vocab.json
 * declares. */
export let runs = (
  _host: unknown,
  { reach }: { reach: Reaching['reach'] & Loading },
): Runs => ({
  store_attach: async (call) => {
    let args = argsOf(call)
    let { space, app, who } = await reach.app(args)
    let directory = reach.directoryAs(who)
    let slug = text(args.store, 'store')
    let store = await reach.appIn(space, slug)
    if (!store) {
      throw refuse('missing', `${space.slug} has no app ${slug}`)
    }
    if (store.eid == app.eid) {
      throw refuse('conflict', 'An app already reaches its own store')
    }
    let name = `${space.slug}/${app.slug}`
    let [was] = await held(directory, app.eid, store.eid)
    if (args.detach === true) {
      if (was) await directory.apply([unlink(app.eid, USES, store.eid)])
      return saying(`${name} no longer uses the store of ${slug}.`)
    }
    let binding = args.binding == null
      ? String(comp(was, USES).binding ?? bindingOf(slug))
      : text(args.binding, 'binding')
    if (!NAME.test(binding)) {
      throw refuse('binding', 'The binding must be a name code can read')
    }
    await directory.apply([{
      ...link(app.eid, USES, store.eid),
      [USES]: { binding },
    }])
    return saying(
      `${name} uses the store of ${slug}, at ${addressOf(slug)}, ` +
        `read as env.${binding}: store(env.${binding}) in a page. ` +
        'It reads and writes there as whoever uses it, with their own role ' +
        `in ${slug}, sandboxed or not.`,
    )
  },

  store_merge: merged(reach),
  store_load: loading(reach),
  ...logRuns(reach),
})
