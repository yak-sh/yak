// A store's owed texts embedded by this Worker over the store's door
// (@yaks/embedding/effects): the model and the space's budget are here.
import { effects } from '@yaks/embedding/effects'
import { queueOver } from '@yaks/embedding/door'
import type { Handlers } from '@yaks/effects'
import type { Space } from '@yaks/platform/directory-types'
import type { Go } from '@yaks/tools/over'
import { defect } from '@yaks/workerd/defects'
import { embedder } from './embedding.ts'
import { withheld } from '@yaks/billing/withheld'
import type { Env } from './env.ts'
import { embeddings } from './metered.ts'

/** The handler for the store `store`, which `go` reaches. `space` pays; the
 * directory's own texts are the platform's to pay for. */
export let embedding = (
  env: Env,
  { go, space, store }: { go: Go; space: Space | null; store: string },
): Handlers =>
  effects(null, {
    queue: queueOver(go),
    model: () =>
      embedder({
        ...env,
        AI: env.AI && withheld(
          space ? embeddings(env, () => Promise.resolve(space)) : env.AI,
          () => env.CLOCK?.now() ?? Date.now(),
        ),
      }),
    report: (error, context) =>
      defect(error, { request: 'embedding', store, ...context }),
    log: (line, ...detail) =>
      console.warn(`yak store ${line}`, store, ...detail),
    clock: env.CLOCK,
  })
