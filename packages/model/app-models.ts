import { once } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph, Storage } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import {
  type Listed,
  listLabel,
  listPrice,
  MODEL,
  ModelError,
  type Price,
  PROVIDER,
} from './mod.ts'
import { line } from '@yaks/query'
import {
  families,
  modelFamilies,
  type ModelFamily,
} from './app-model-families.ts'

export {
  families,
  modelFamilies,
  type ModelFamily,
} from './app-model-families.ts'

export let modelFamily = (name: unknown): ModelFamily | undefined =>
  typeof name == 'string' && Object.hasOwn(families, name)
    ? name as ModelFamily
    : undefined

export let familyProvider = (family: ModelFamily): string => families[family][0]

/**
 * The provider whose family a model's release is of, by its name.
 *
 * ```ts
 * import { makerOf } from '@yaks/model/app-models'
 * import { equal } from '@yaks/testing'
 *
 * let names = ['claude-haiku-5-5', 'gpt-6.2-sol', 'mine']
 * equal(names.map(makerOf), ['anthropic', 'openai', undefined])
 * ```
 */
export let makerOf = (name: string): string | undefined =>
  Object.values(families).find(([, pattern]) => pattern.test(name))?.[0]

/**
 * Whether a hosted model is of the frontier grade (`model.grade`), by its name:
 * a family, a release of it or a dated snapshot.
 *
 * ```ts
 * import { frontier } from '@yaks/model/app-models'
 * import { equal } from '@yaks/testing'
 *
 * let names = ['astra', 'gpt-6.3-astra', 'claude-fable-5-2', 'gpt-6.2-sol']
 * equal(names.map(frontier), [true, true, true, false])
 * ```
 */
export let frontier = (name: string): boolean =>
  /(^|-)(astra|fable)(-|$)/.test(name)

/** Whether a family's releases answer with text, images or video. */
export let familyOutput = (family: ModelFamily): 'text' | 'image' | 'video' =>
  families[family][2]

// Compare release numbers component by component, including 6.10 after 6.9.
const versions = once(() => new Intl.Collator('en', { numeric: true }))
const variants = ['', '-flash-lite', '-flash', '-pro', '-flare', '-sunburst']

/** The newest priced release a platform catalogue offers for a family. */
export let latestModel = (
  family: ModelFamily,
  rows: readonly Bundle[],
): Bundle | undefined => {
  let [vendor, pattern] = families[family]
  return rows.flatMap((row) => {
    let model = row.model as Comp | undefined
    let found = typeof model?.name == 'string' && model.name.match(pattern)
    if (
      !found || !row.price || row.pending || model?.offered === false ||
      model?.vendor && model.vendor != vendor
    ) return []
    return [{
      row,
      version: found[1],
      variant: variants.indexOf(found[2] ?? ''),
    }]
  }).sort((a, b) =>
    versions().compare(b.version, a.version) || b.variant - a.variant
  )[0]?.row
}

/** Initial text model rows for a new catalogue. Provider-owned image and
 * Vertex listings are supplied by their adapters. */
export let initialTextModels = (): Bundle[] =>
  [
    ['gpt-6.3-astra', 'openai', 1_050_000],
    ['gpt-6.2-sol', 'openai', 1_050_000],
    ['gpt-6.1-terra', 'openai', 1_050_000],
    ['gpt-6-luna', 'openai', 1_050_000],
    ['claude-opus-5-6', 'anthropic', 1_000_000],
    ['claude-sonnet-5-6', 'anthropic', 1_000_000],
    ['claude-haiku-5-5', 'anthropic', 1_000_000],
    ['claude-fable-5-2', 'anthropic', 1_000_000],
  ].map(([release, vendor, context]) => {
    let name = String(release)
    return {
      entity: { eid: identityEid('model', [name]) },
      model: { name, vendor, label: listLabel(name), context, output: 128_000 },
      price: listPrice(name),
    }
  })

let catalogRow = (
  { name, price, ...model }: Listed,
  vendor: string,
): Bundle => ({
  entity: { eid: identityEid('model', [name]) },
  model: { ...model, name, vendor },
  price,
})

let asListing = (row: Bundle): Listed => {
  let { name, label, context, output, modalities, grade } = row
    .model as Listed
  return {
    name,
    label,
    context,
    output,
    modalities,
    grade,
    price: row.price as Listed['price'],
  }
}

type Catalogue = {
  catalog: () => Promise<Bundle[]>
  media: (provider: string) => Promise<Listed[]>
}

let familyIds = new Map(
  modelFamilies.map((name) => [identityEid('model', [name]), name]),
)

/** Resolve a family's next turn against the platform catalogue. A tool
 * continuation or recovery uses the exact release on its original ask. */
export let familyChoice = (
  graph: Pick<Graph, 'get' | 'apply' | 'address'>,
  { catalog, media }: Catalogue,
): (
  using: Comp | undefined,
  model: Bundle,
  prior?: Bundle,
) => Promise<{ provider: Eid; row: Bundle; listing: Listed } | undefined> =>
async (using, model, prior) => {
  let requested = modelFamily((model.model as Comp)?.name)
  let family = requested ?? familyIds.get(String(using?.model))
  if (!family) return
  let vendor = familyProvider(family)
  let provider = (await graph.address([vendor])).get(vendor) ??
    identityEid('provider', [vendor])
  if (using?.provider && using.provider != provider) {
    throw new ModelError('provider', `${family} is served by ${vendor}`)
  }
  let priorUsing = prior?.using as Comp | undefined
  let priorModel = (prior?.ask as Comp | undefined)?.to
  let pinned = requested && priorUsing?.model == model.entity.eid &&
      typeof priorModel == 'string'
    ? (await graph.get([priorModel]))[0]
    : undefined
  if (!requested || pinned?.model) {
    let row = pinned ?? model
    return { provider, row, listing: asListing(row) }
  }
  let [held, defaults] = await Promise.all([
    catalog(),
    familyOutput(family) != 'text' || vendor == 'vertex-ai'
      ? media(vendor).then((models) => models.map((m) => catalogRow(m, vendor)))
      : initialTextModels(),
  ])
  // A directory model can also take a named release out of the catalogue.
  let all = new Map(defaults.map((row) => [(row.model as Comp).name, row]))
  for (let row of held) {
    let name = (row.model as Comp)?.name
    let base = all.get(name)
    all.set(
      name,
      base
        ? {
          ...base,
          ...row,
          model: { ...base.model as Comp, ...row.model as Comp },
        }
        : row,
    )
  }
  let picked = latestModel(family, [...all.values()])
  if (!picked) throw new ModelError('model', `No priced release of ${family}`)
  let listed = asListing(picked)
  let output = familyOutput(family)
  let listing = output == 'text' ? listed : { ...listed, modalities: [output] }
  let row = catalogRow(listing, vendor)
  let applied = await graph.apply([row], { trusted: true })
  let stored = applied.find((b) => (b.model as Comp)?.name == listing.name)
  return {
    provider,
    row: stored ? { ...row, entity: stored.entity } : row,
    listing,
  }
}

/** The persona every Operator is worn on, kept in the directory. */
export let BASE: Eid = derivedEid('operator-persona|base')

/** What reads rows by eid: a graph, or the directory as the Operator reads
 * it. */
export type Rows = Pick<Storage, 'get'>

type Choices = Rows & Partial<Pick<Graph, 'read'>>

/** A model, by its provider's name and its own. */
export type Choice = { provider: string; model: string }

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined | null

/**
 * The model `persona` names in `rows`: the names of the provider and model
 * rows its `using` points at, or none where it names none.
 *
 * ```ts
 * import { BASE, namedBy } from '@yaks/model/app-models'
 * import { equal } from '@yaks/testing'
 *
 * equal(await namedBy({ get: () => [] }, BASE), undefined)
 * ```
 */
export let namedBy = async (
  rows: Choices,
  persona: Eid,
): Promise<Choice | undefined> => {
  let projected = await rows.read?.(
    line`.entity.eid=${persona}&.fields=using,using.provider.provider.name,using.model.model.name`,
  )
  let held = projected
    ? projected.find((row) => row.entity.eid == persona)
    : (await rows.get([persona]))[0]
  let using = comp(held, 'using')
  if (!using?.provider || !using.model) return undefined
  let found = projected ??
    await rows.get([String(using.provider), String(using.model)])
  let at = (eid: unknown) => found.find((b) => b?.entity.eid == eid)
  let provider = comp(at(using.provider), PROVIDER)?.name
  let model = comp(at(using.model), MODEL)?.name
  return provider && model
    ? { provider: String(provider), model: String(model) }
    : undefined
}

/** What a model's own row in `rows` says of it, by its name, as a provider
 * lists a model (`Listed`): its label, price, window and longest reply. */
export let listingOf = async (
  rows: Rows,
  name: string,
): Promise<Listed | undefined> => {
  let [row] = await rows.get([identityEid(MODEL, [name])])
  let model = comp(row, MODEL)
  if (!model) return undefined
  let price = comp(row, 'price') as Price | undefined
  let { label, context, output } = model as {
    label?: string
    context?: number
    output?: number
  }
  return {
    name,
    ...label ? { label } : {},
    ...context ? { context } : {},
    ...output ? { output } : {},
    ...price ? { price } : {},
  }
}
