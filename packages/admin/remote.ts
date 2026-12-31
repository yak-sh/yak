// yaks.app as a remote rows are sent to (@yaks/host/remotes): a space's
// Operator store, written through the platform admin's door onto it, which
// keeps the stamps the rows carry.
import { type Bundle, minted } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Remote } from '@yaks/host/remotes'
import { ADMIN } from '@yaks/platform/bots'
import { slugsOf } from '@yaks/platform/directory-names'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import type { VocabDoc } from '@yaks/vocab'
import { account } from './account.ts'
import { operatorCopies, operatorGraph, storeQuery } from './api.ts'

/** `<space>/<app>` or a space, as the admin reads the directory and writes
 * that space's Operator store. */
export let remotes = (
  host: Pick<Host, 'vault' | 'config' | 'graph' | 'stopping'>,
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
    // A space is named by its address or by its entity.
    let space: string | undefined = minted(slug)
      ? await found(line`.space&.entity.eid=${slug}`)
      : await found(line`.space.slug=${slug}`)
    if (!space) {
      // A rename leaves the old address in `former`. `~=` matches part of a
      // value, so a candidate's addresses are compared whole.
      let left = await storeQuery(bearer, PLATFORM_STORE, [
        line`.space&(.former.slug=${slug}|.former.slugs~=${slug})&.fields=former`,
      ]) as Bundle[]
      space = left.find((b) =>
        slugsOf(b.former as Parameters<typeof slugsOf>[0]).includes(slug)
      )?.entity.eid
    }
    if (!space) throw new CallError('where', `no space is ${slug}`)
    let spaceRow = (await storeQuery(bearer, PLATFORM_STORE, [
      line`.space&.entity.eid=${space}&.fields=space.slug`,
    ]) as Bundle[])[0]?.space as { slug?: string } | undefined
    let name = String(spaceRow?.slug ?? slug)
    if (app && !await found(line`.app.space=${space}&.app.slug=${app}`)) {
      throw new CallError('where', `no app is ${to}`)
    }
    return {
      space: name,
      id: space,
      ...app ? { app } : {},
      // A space's store files its work on the space itself (@yaks/operator
      // /operator-filing).
      project: space,
      member: {
        at: 'yaks.app',
        read: (q) => operatorGraph(bearer, name, { q }),
        apply: operatorCopies(bearer, name, host.stopping),
        vocab: async () => {
          let said = await operatorGraph(bearer, name, {
            words: true,
          }) as unknown as VocabDoc
          // A store on older code reads rows for this, and would stamp what
          // it was sent afresh.
          if (!said?.$defs) {
            throw new CallError(
              'remote',
              `${name}'s Operator store runs older code; try again once it ` +
                'has the deploy',
            )
          }
          return said
        },
      },
    }
  },
})
