// The effects a store owes and the instants it comes back for. A store runs no
// effect itself: each commit writes its runs as rows, and a worker claims
// them. The host lends its trusted writes, its clock and its alarm.
import { type Effects, effects } from '@yaks/effects'
import type { Vocab } from '@yaks/vocab'
import { defect } from '@yaks/workerd/defects'
import { apart } from '@yaks/workerd/hops'

type Pool = NonNullable<Parameters<typeof effects>[1]>

/** What a store lends its effects. `write` is the kernel's own door, so what a
 * run came to is journaled and cast to every open socket. `free` writes how a
 * run ended while the store is stopped too, so a finished run never repeats. */
export type StoreEffectsHost =
  & Pick<
    Pool,
    'disabled' | 'write' | 'clock' | 'free' | 'nudge' | 'keep' | 'queryTargets'
  >
  & { name: string }

/** The registry that owes a store's runs. A hook that fails after its batch
 * committed is reported and never noted in the store: the note is a write, and
 * a hook failing on every write would answer it with another, forever. */
export let storeEffects = (
  vocab: Vocab,
  { name, ...own }: StoreEffectsHost,
): Effects =>
  effects(vocab, {
    ...own,
    startup: 'manual',
    // Every run is left to a worker: none is claimed by the write that owes it.
    defer: true,
    // A builder output (2) starts a downstream builder call (3). The
    // registered tool then opens its ordinary session through the runner.
    // Keep the chain bounded, but let that owed call run. A chain of builders
    // is not: the runner writes each answer at generation zero, so every step
    // starts the count again.
    depth: 3,
    // No request waits on a ring, so none counts its trips.
    apart,
    // A run given up on says which target it was for, and the claim it held.
    report: (error, { handler, tags }) =>
      defect(error, { ...tags, request: `effect ${handler}`, store: name }),
  })

/** Arm the store for each instant its rows name. A write that moves a wake
 * arms the one alarm, and the tick's own write of the next instant arms it
 * again, so a store holding no schedule sleeps. `directs` also arms for when
 * an undelivered direct message expires, which only the directory holds. */
export let armedBy = (
  fx: Effects,
  arm: (at: unknown) => void | Promise<void>,
  directs: boolean,
): void => {
  fx.on('wake', {
    doc: 'arm this object for the wake a write just moved',
    created: (e) => arm(e.comp?.at),
    changed: { at: (e) => arm(e.comp?.at) },
  })
  fx.on('snoozed', {
    doc: 'arm this object for the time a snooze ends',
    created: (e) => arm(e.comp?.until),
    changed: { until: (e) => arm(e.comp?.until) },
  })
  if (directs) {
    fx.on('chat_dm', {
      created: (e) => arm(e.comp?.until),
      changed: { until: (e) => arm(e.comp?.until) },
    })
  }
}
