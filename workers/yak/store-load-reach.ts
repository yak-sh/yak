import { said } from '@yaks/api/log'
import type { Loading } from '@yaks/platform/store-load-tool'
import { rejected } from '@yaks/tools/arguments'
import { r2RawObjects } from '@yaks/platform/bucket'
import { applying } from '@yaks/platform/release-seed'
import { byCaller, type Ctx, inApp } from './tool.ts'
import { appDoc, coreDocs } from './vocab.ts'
import { teach, wordsOf } from '@yaks/platform/manifest-words'
import { drafting, draftsOf, guessed } from '@yaks/platform/written'

export let storeLoadReach = (ctx: Ctx): Loading => ({
  loadAt: async (args) => {
    let { space, app, who, store } = await inApp(ctx, args, true)
    return {
      app,
      space,
      draft: async (id) =>
        drafting(
          r2RawObjects(ctx.env.BLOBS),
          ctx.dir,
          app,
          await guessed(ctx.dir, app, await draftsOf(ctx.dir, app), who, id),
        ),
      words: async () => ({
        own: wordsOf(appDoc(
          await store.consume('/vocab', async (r) => {
            if (!r.ok) throw rejected(r.status, await said(r))
            return await r.text()
          }),
        )),
        core: Object.assign({}, ...coreDocs().map(wordsOf)),
        help: teach(ctx.env),
      }),
      apply: async () => applying(store, await byCaller(ctx, who)),
    }
  },
})
