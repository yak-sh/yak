// Bind the package's spend counters and model accounting to this Worker's
// directory. The same ledger serves mail, voices, texts and every model.
import type { Namespace } from '@yaks/durable-object/door'
import type { Host } from '@yaks/platform/host'
import type { Model, ModelResults, Price } from '@yaks/model'
import {
  counted as mail,
  countedRealtime as realtime,
  countedSpend as work,
  countedTexts as texts,
  weighed as bytes,
} from '@yaks/platform/counted-spend'
import {
  accounted as account,
  countedMedia as media,
  type Keys,
  type OpenAccount,
  resultOf as resultsFor,
  type Whose,
} from '@yaks/platform/model-accounting'
import type { Space } from '@yaks/platform/directory-types'
import { type Directory, directoryOf, stamp } from './directory.ts'
import { ledger } from './model-spend.ts'

export { mailSpend } from '@yaks/platform/counted-spend'
export { CALL, type Keys, type Whose } from '@yaks/platform/model-accounting'

type Env = { STORE: Namespace }
let write = (env: Env) => (mutation: Parameters<typeof stamp>[1]) =>
  stamp(env, mutation)

export let counted = (env: Env, space: Pick<Space, 'eid'>, now?: Date) =>
  mail(write(env), space, now)

export let weighed = (env: Env, app: string, size: number) =>
  bytes(write(env), app, size)

export let countedSpend = (
  env: Env,
  space: Pick<Space, 'eid'>,
  cost: number,
  seconds: number,
  now?: Date,
  source?: string,
) => work(write(env), space, cost, seconds, now, source)

export let countedMedia = (
  env: Env,
  space: Pick<Space, 'eid'>,
  call: string,
  dollars: number,
  reported?: boolean,
  whose?: Whose & { source?: string },
) => media(ledger(env), space, call, dollars, reported, whose)

export let countedRealtime = (
  env: Env,
  space: Pick<Space, 'eid'>,
  cost: number,
  now?: Date,
) => realtime(write(env), space, cost, now)

export let countedTexts = (
  env: Env,
  space: Pick<Space, 'eid'>,
  cost: number,
  now?: Date,
) => texts(write(env), space, cost, now)

/** The directory and ledger a model's cost is charged through. */
export let accountOf = (bind: Partial<Env>): OpenAccount<Directory> => () => {
  let STORE = bind.STORE
  return STORE
    ? { directory: directoryOf(STORE), ledger: ledger({ STORE }) }
    : undefined
}

export let resultOf = (
  bind: Partial<Env>,
  results: ModelResults,
  providers?: Record<string, Model>,
): NonNullable<Model['result']> =>
  resultsFor(accountOf(bind), results, providers)

export let accounted = (
  bind: Host & Partial<Env>,
  spaceOf: (dir: Directory) => Promise<Space | null>,
  model: Model,
  price?: (name: string) => Promise<Price | undefined>,
  whose?: (req: Parameters<Model>[0]) => Promise<Whose>,
  source?: string,
  results?: ModelResults,
  keys?: Keys,
): Model =>
  account(accountOf(bind), spaceOf, model, price, whose, source, results, keys)
