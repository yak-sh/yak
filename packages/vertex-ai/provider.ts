import type { Lent, Model, Native, Spending } from '@yaks/model'
import { TOKEN_HOST } from './auth.ts'
import { catalogue, PROVIDER } from './catalogue.ts'
import { vertex, VERTEX_HOST } from './mod.ts'
import { direct } from './native.ts'

/** A scoped service account's JSON key, resolved by the host's vault. */
export type Options = { key?: string }

/** Where the provider signs in and runs models. */
export let hosts = (): string[] => [TOKEN_HOST, VERTEX_HOST]

/** Whether the configuration supplies a service account key. */
export let available = (options: Options = {}): boolean => !!options.key

/** The Vertex AI provider facet. */
export let providers = (
  lent: Lent,
  options: Options = {},
): Record<string, Model> => ({
  [PROVIDER]: vertex({ ...lent, key: () => options.key }),
})

/** The metered direct text door. Generated images and videos use the model
 * artifact path. */
export let native = (
  lent: Lent,
  options: Options,
  spending: Spending,
): Native =>
  direct(
    providers(lent, options)[PROVIDER],
    catalogue(Date.now()).flatMap((model) =>
      model.modalities ? [] : [model.name]
    ),
    spending,
  )
