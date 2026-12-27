// Which config a store composes, and each one's plan once its facets are
// imported. A plan retains only declarations and modules
// (@yaks/durable-object/compose `planned`), one a config and words; each store
// binds its own options, capabilities and observation state to it.
import { type Assembling, planned } from '@yaks/durable-object/compose'
import type { Config, Load } from '@yaks/host'
import type { Words } from '@yaks/host/words'
import type { Shape } from './store-schema.ts'
import type { StoreKind } from './store-words.ts'

/** Which plan a store composes: its kind's, or the one that keeps versions,
 * where its data requires @yaks/journal. */
export type PlanKind = StoreKind | 'versions' | 'directory versions'

/** The plan of a kind of store. */
/// planKind('app', false) -> 'app'
/// planKind('app', true) -> 'versions'
/// planKind('directory', true) -> 'directory versions'
/// planKind('git', true) -> 'git'
export let planKind = (kind: StoreKind, versioned: boolean): PlanKind =>
  !versioned || kind == 'git'
    ? kind
    : kind == 'app'
    ? 'versions'
    : 'directory versions'

// The words a shape's plan is assembled under: its own, read through what its
// storage reads a stored value through.
let shaped = new WeakMap<Shape, Words>()
let wordsOf = (shape: Shape): Words => {
  let words = shaped.get(shape)
  if (!words) {
    shaped.set(shape, words = { ...shape.words, derived: shape.derived })
  }
  return words
}

/** What a store object lends its plans. */
export type StorePlansHost = {
  kind: () => StoreKind
  /** the config each plan is made of */
  config: (kind: PlanKind) => Config
  load: () => Load
}

/** One store object's plans. */
export type StorePlans = {
  /** imports the facets a store composes, which `of(…).plan` needs first */
  prepare: (versioned: boolean) => Promise<void>
  /** what the store composes: its config, and its plan under a shape's words */
  of: (versioned: boolean) => {
    config: Config
    plan: (shape: Shape) => ReturnType<Assembling>
  }
}

export let storePlans = (host: StorePlansHost): StorePlans => {
  let plans = new Map<PlanKind, Assembling>()
  return {
    prepare: (versioned) => {
      let kind = planKind(host.kind(), versioned)
      if (plans.has(kind)) return Promise.resolve()
      // It serves the graph alone: a store owes its effects' runs and rings
      // the workers that have their code.
      return planned(host.config(kind), host.load(), ['graph'])().then(
        (plan) => void plans.set(kind, plan),
      )
    },
    of: (versioned) => {
      let kind = planKind(host.kind(), versioned)
      return {
        config: host.config(kind),
        plan: (shape) => plans.get(kind)!(wordsOf(shape)),
      }
    },
  }
}
