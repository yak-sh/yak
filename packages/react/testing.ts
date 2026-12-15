/** Drain a renderer's updates while a test drives a view. @module */

import * as React from 'react'
import { flushSync } from 'react-dom'
// @ts-types="./scheduler.d.ts"
import {
  unstable_IdlePriority as idle,
  unstable_scheduleCallback as schedule,
} from 'scheduler'
import { act as compatible } from '@yaks/preact/test-utils'

// Preact's compatibility layer poses as React 18, and Preact's act settles its
// renders. React's own act is missing from its production build.
let react = parseInt(React.version) >= 19

/** Run one synchronous fixture action and draw before the next assertion. */
export let actNow = <T>(run: () => T): T => {
  if (react) return flushSync(run)
  let value!: T
  compatible(() => void (value = run()))
  return value
}

// What a synchronous draw leaves, React does in Scheduler tasks: an update an
// effect makes renders in one, that render's effects run in another. An idle
// task runs after every task queued before it, and each task takes the next
// id. So once an idle task has run, the next queued after a quiet turn taking
// the very next id means nothing was queued between them: React is settled.
// A turn of the event loop, where a timer's would take milliseconds.
let turn = () =>
  new Promise((next) => {
    let { port1, port2 } = new MessageChannel()
    port1.onmessage = () => next(port1.close())
    port2.postMessage(null)
  })
let quiet = async () => {
  for (let last = NaN;;) {
    await turn()
    let { promise, resolve } = Promise.withResolvers<void>()
    let { id } = schedule(idle, resolve)
    if (id == last + 1) return
    await promise
    last = id
  }
}
// Acts awaited together share one wait: each one's probes would otherwise
// stand between the other's, and neither would see a quiet turn.
let waiting: Promise<void> | undefined
let settle = () => waiting ??= quiet().finally(() => waiting = undefined)

/** Run an action, drawing what it changes at once, and resolve when the
 * renders and effects it scheduled have finished. Works in React's
 * development and production builds. */
export let act: typeof compatible = (run) =>
  react ? Promise.resolve(flushSync(run)).then(settle) : compatible(run)

/** Read mutable fixture state through React's subscription interface. */
export let useValue = <T>(source: {
  value: T
  subscribe: (changed: () => void) => () => void
}): T =>
  React.useSyncExternalStore(
    (changed) => source.subscribe(changed),
    () => source.value,
  )
