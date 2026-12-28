// yaks.app as a remote rows are sent to (@yaks/host/remotes): a space's
// Operator store, written through the platform admin's door onto it, which
// keeps the stamps the rows carry.
import type { Bundle } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Remote } from '@yaks/host/remotes'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import type { VocabDoc } from '@yaks/vocab'
import { account } from './account.ts'
import { operatorGraph, storeQuery } from './api.ts'

/** `<space>/<app>` or a space, as the admin reads the directory and writes
 * that space's Operator store. */
export let remotes = (
  host: Pick<Host, 'vault' | 'config' | 'graph'>,
): Record<string, Remote> => ({
  'yaks.app': async (to) => {
    let [slug, app, ...rest] = to.split('/')
    if (!slug || rest.length) {
      throw new CallError('where', `name <space>/<app> or a space, not ${to}`)
    }
    let { bearer } = await account(host)(ADMIN)
    let found = async (query: string) =>
      (await storeQuery(bearer, PLATFORM_STORE, [query]) as Bundle[])[0]
        ?.entity.eid
    let space = await found(line`.space.slug=${slug}`)
    if (!space) throw new CallError('where', `no space is ${slug}`)
    if (app && !await found(line`.app.space=${space}&.app.slug=${app}`)) {
      throw new CallError('where', `no app is ${to}`)
    }
    return {
      space: slug,
      ...app ? { app } : {},
      // A space's store files its work on the space itself (@yaks/operator
      // /operator-filing).
      project: space,
      member: {
        at: 'yaks.app',
        read: (q) => operatorGraph(bearer, slug, { q }),
        apply: (bundles, check) =>
          operatorGraph(bearer, slug, { bundles, check, carried: true }),
        vocab: async () => {
          let said = await operatorGraph(bearer, slug, {
            words: true,
          }) as unknown as VocabDoc
          // A store on older code reads rows for this, and would stamp what
          // it was sent afresh.
          if (!said?.$defs) {
            throw new CallError(
              'remote',
              `${slug}'s Operator store runs older code; try again once it ` +
                'has the deploy',
            )
          }
          return said
        },
      },
    }
  },
})
