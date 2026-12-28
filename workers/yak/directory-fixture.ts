import type { Ctx } from './tools.ts'
import type { Price } from '@yaks/model'
import { choosing } from '@yaks/operator/operator-model'
import type { Bundle } from '@yaks/graph'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import type { Env } from './env.ts'
import { type Declaration } from '@yaks/store/declaration'
import { keepDeclaration } from './declaration.ts'
import { releaseOf } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'

/** What a deploy keeps beside the release it selects, for a fixture that
 * stamps an app's version instead of deploying: by default no words and no
 * commands. */
export let declared = (
  env: Env,
  space: Space,
  app: App,
  value: Declaration = { vocab: {}, tools: {} },
) => keepDeclaration(env, space, app, releaseOf(app), value)

/** Make `model`, priced at `price` with a window of `context` tokens, the
 * one every Operator runs on, served by `provider`: the rows `yak admin model`
 * writes in the directory. */
export let operatorOn = (
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>,
  provider: string,
  model: string,
  price: Price,
  context = 200_000,
): Promise<Bundle[]> =>
  meta(env).apply(
    choosing(
      { entity: { eid: model }, model: { name: model, context }, price },
      provider,
    ),
    KERNEL,
  )

/** Publish a small app through the same tools as a person using the connector. */
export let released = async (
  ctx: Ctx,
  slug: string,
  title: string,
): Promise<void> => {
  let { call: run } = await import('./tools.ts')
  await run(ctx, 'app_new', { slug, title })
  await run(ctx, 'app_files', {
    app: slug,
    files: [{ path: 'index.html', content: `<h1>${title}</h1>` }],
  })
  await run(ctx, 'app_deploy', {
    app: slug,
    message: 'Publish the app used by this check.',
  })
}
