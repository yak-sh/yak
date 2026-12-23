// All scope polls share one conditional read. A version is acknowledged by a
// poll only after its bug read succeeds, so a failed read remains due. Where
// the tracker says as its feed moves (./follow.ts), every poll wakes then; the
// interval finds what no line was open to say.
import { failing, type Outage } from '@yaks/effects/outage'
import { type Clock, sleep, system } from '@yaks/fp'
import { OUTAGE } from './outage.ts'
import type { Doors } from './poll.ts'
import { platform, Unavailable } from './remote.ts'

export type Changes = {
  version: (scope?: string) => Promise<string | undefined>
  /** whether the feed says the scope holds no bug, open or closed; false when
   * it does not say */
  empty: (scope?: string) => Promise<boolean>
  scopes: () => Promise<string[]>
  /** called when the tracker says the feed moved, which the next read of it
   * then asks */
  subscribe: (fn: () => void) => () => void
  close: () => void
}

export let changes = (
  doors: Doors,
  { every = 30_000, clock = system, report = () => {} }: {
    every?: number
    clock?: Clock
    /** the tracker's line down for OUTAGE, once: moves wait for the interval */
    report?: (error: unknown) => void
  } = {},
): Changes => {
  let tag: string | undefined, next = -Infinity
  let scopes = new Map<string, string | undefined>()
  let bare = new Set<string>()
  let pending: Promise<void>
  let running = false
  let stop = new AbortController()
  let read = async () => {
    if (!doors.changes) throw Error('Tracker has no change feed')
    let got = await doors.changes(tag, stop.signal)
    if (!got.ok) {
      throw got.status >= 500 ? new Unavailable(got.error) : Error(got.error)
    }
    if (got.unchanged) return
    let legacy = got.value as { scopes?: unknown }
    if (
      !got.tag && Array.isArray(legacy?.scopes) &&
      legacy.scopes.every((scope) => typeof scope == 'string')
    ) {
      scopes = new Map(
        [platform, ...legacy.scopes].map((scope) => [scope, undefined]),
      )
      bare.clear()
      tag = undefined
      return
    }
    let value = got.value as {
      scopes?: { scope: string; tag: string; populated?: boolean }[]
    }
    if (
      !got.tag || !Array.isArray(value?.scopes) ||
      value.scopes.some((s) =>
        typeof s.scope != 'string' || typeof s.tag != 'string'
      )
    ) throw Error('Tracker returned an invalid change feed')
    for (let { scope, tag, populated } of value.scopes) {
      scopes.set(scope, tag)
      if (populated === false) bare.add(scope)
      else bare.delete(scope)
    }
    tag = got.tag
  }
  let fresh = () => {
    if (!running && clock.now() >= next) {
      next = clock.now() + every
      running = true
      pending = read().finally(() => running = false)
    }
    return pending
  }
  let listeners = new Set<() => void>()
  let tell = () => {
    for (let fn of listeners) fn()
  }
  // A read under way may have passed the move already, so it is read again.
  let heard = () => {
    next = -Infinity
    if (running) pending.then(tell, tell)
    else tell()
  }
  let following = async () => {
    let wait = 1000, down: Outage | undefined
    while (!stop.signal.aborted) {
      try {
        await doors.follow!(() => {
          wait = 1000
          down = undefined
          heard()
        }, stop.signal)
      } catch (error) {
        if (stop.signal.aborted) return
        let { outage, stayed } = failing(down, clock.now(), { limit: OUTAGE })
        down = outage
        if (stayed != null) {
          report(
            Error(`The tracker's change line has been down for ${stayed} ms`, {
              cause: error,
            }),
          )
        }
      }
      await sleep(wait, stop.signal, clock)
      wait = Math.min(wait * 2, every)
    }
  }
  if (doors.follow) void following()
  return {
    subscribe: (fn) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    version: async (scope = platform) => {
      await fresh()
      return scopes.get(scope)
    },
    empty: async (scope = platform) => {
      await fresh()
      return bare.has(scope)
    },
    scopes: async () => {
      await fresh()
      return [...scopes.keys()].filter((scope) => scope != platform)
    },
    close: () => stop.abort(),
  }
}
