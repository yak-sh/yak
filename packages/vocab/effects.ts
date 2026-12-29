// Effects a vocabulary declares. A `$defs` entry marked `effect: true` names
// what a commit owes: when a component appears, moves or goes, or a query
// comes true over what was committed, the effect of that name is owed a run.
// Like a tool, it is declared here and implemented elsewhere, by name — a
// plugin's `./effects` (@yaks/effects `handle`) — so every process that loads
// the vocabulary knows what a write owes, and only a process that runs effects
// imports the code that runs them.
//
// It is a name and a few lists of strings, so this loader has no dependencies
// and is exported from `mod.ts`, like `rulesIn`.

import { current } from './format.ts'
import type { VocabDoc } from './types.ts'

/**
 * An effect, as a vocabulary declares it.
 *
 * ```ts
 * import { effectsIn } from '@yaks/vocab'
 *
 * effectsIn({
 *   $defs: {
 *     send_mail: { effect: true, created: ['mail'] },
 *   },
 * })
 * // [{ name: 'send_mail', created: ['mail'] }]
 * ```
 */
export type EffectDecl = {
  /** the entry's own name: what a recorded run names, and what the code that
   * runs it is registered under */
  name: string
  /** the declaring plugin's boolean option that must be true before a
   * commit owes this effect; absent means always enabled */
  option?: string
  /** commit triggers owe runs only for subjects matching this query before
   * or after the write, so removals and moves out still reconcile */
  target?: string
  /** a query the subject must match after the write and when dispatched */
  eligible?: string
  /** the components whose appearance on an entity owes a run */
  created?: string[]
  /** `comp` for any patch to that component, `comp.prop` for a patch that
   * carries that property */
  changed?: string[]
  /** the components whose removal owes a run, by their own deletion or with
   * their entity */
  removed?: string[]
  /** a run is owed each time a process starts working the effects, its
   * target that process: start-up work, never owed by a commit */
  start?: boolean
  /** commit triggers owe runs only while this query matches an entity */
  active?: string
  /** a query over what committed: a run is owed wherever a batch made it hold
   * for an entity the batch touched */
  match?: string
  /** True for an operation addressed by call.to; false for a graph-tool match. */
  call?: boolean
  /** The callable effect that this match owes, in place of its own handler. */
  owe?: string
  /** Argument literals and references to values bound by the match ($name). */
  args?: Record<string, unknown>
  /** the most attempts a run gets before it is left `failed` */
  tries?: number
  /** `false` where running it twice is not the same as running it once */
  idempotent?: boolean
  /** One commit owes one run for an entity, however many of the triggers it
   * meets there. Its handler reads the entity, never which trigger it was. */
  merge?: boolean
  /** For commit-triggered effects, work only the oldest pending run, or the
   * one its handler's rank puts first (@yaks/effects `ranked`). */
  fifo?: boolean
  /** The pool gives ready handlers with lower numbers the first slots.
   * Default 0. */
  priority?: number
  /** Maximum concurrent claims on this resource across handlers and workers. */
  resource?: { key: string; slots: number }
  /** what it does, in one line */
  description?: string
}

let strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((s) => typeof s == 'string') && v.length
    ? v
    : undefined

/**
 * The effect declarations one or more vocabulary documents carry. `loadVocab`
 * skips effect entries; this skips everything else.
 */
export let effectsIn = (input: VocabDoc | VocabDoc[]): EffectDecl[] => {
  let docs = current(input)
  let out: EffectDecl[] = []
  let seen = new Set<string>()
  let resources = new Map<string, number>()
  for (let doc of docs) {
    for (let [name, entry] of Object.entries(doc.$defs ?? {})) {
      if (entry?.effect !== true) continue
      if (seen.has(name)) throw new Error(`effect '${name}' is declared twice`)
      seen.add(name)
      let decl: EffectDecl = { name }
      for (let key of ['created', 'changed', 'removed'] as const) {
        let said = strings(entry[key])
        if (said) decl[key] = said
      }
      for (
        let key of [
          'match',
          'active',
          'description',
          'option',
          'target',
          'eligible',
          'owe',
        ] as const
      ) {
        let said = entry[key]
        if (typeof said == 'string') decl[key] = said
      }
      if (typeof entry.call == 'boolean') decl.call = entry.call
      if (
        entry.args && typeof entry.args == 'object' &&
        !Array.isArray(entry.args)
      ) {
        decl.args = entry.args as Record<string, unknown>
      }
      if (entry.resource !== undefined) {
        let { key, slots } = (entry.resource ?? {}) as NonNullable<
          EffectDecl['resource']
        >
        if (
          typeof key != 'string' || !key || !Number.isSafeInteger(slots) ||
          slots < 1
        ) {
          throw new Error(
            `effect '${name}' needs a resource key and positive integer slots`,
          )
        }
        if (resources.has(key) && resources.get(key) != slots) {
          throw new Error(`conflicting slot counts for resource '${key}'`)
        }
        resources.set(key, slots)
        decl.resource = { key, slots }
      }
      if (entry.start === true) decl.start = true
      if (entry.merge === true) decl.merge = true
      if (entry.fifo === true && !decl.start) decl.fifo = true
      if (
        typeof entry.priority == 'number' && Number.isFinite(entry.priority)
      ) {
        decl.priority = entry.priority
      }
      if (typeof entry.tries == 'number') decl.tries = entry.tries
      if (typeof entry.idempotent == 'boolean') {
        decl.idempotent = entry.idempotent
      }
      if (
        !decl.created && !decl.changed && !decl.removed && !decl.match &&
        !decl.start && decl.call !== true
      ) {
        throw new Error(`effect '${name}' is owed by nothing`)
      }
      out.push(decl)
    }
  }
  return out
}
