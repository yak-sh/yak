// The objects calls outlast their callers in (@yaks/connector/outlasted-call), held in memory the
// way the runtime holds them: one per name, made on first ask, each over
// storage of its own that a restart keeps and the object made again reads.
import { type Clock, system } from '@yaks/fp'
import { crossed, durable } from '../../packages/durable-object/testing.ts'
import { outlastObject } from './facets/outlast-host.ts'
import type { Env } from './env.ts'
import type { Tool } from './tool.ts'

type Invoke = ReturnType<ReturnType<typeof outlastObject>['invoke']>

export type Options = {
  /** Told each name an object is asked for by. */
  named?: (name: string) => void
  time?: Clock
  /** Stands between the door and an object's `invoke`, to lose its reply. */
  invoke?: (send: () => Invoke, key: string) => Invoke
  /** The tools the objects run, by name; the platform's when unsaid. */
  tool?: (name: string) => Tool | undefined
}

/** Binds `env.OUTLAST` to objects of its own, and answers a restart: the
 * objects `matches` names are dropped, each made again over what its storage
 * had kept. */
export let outlasts = (
  env: Env,
  { named, time, invoke, tool }: Options = {},
) => {
  let objects = new Map<string, ReturnType<typeof outlastObject>>()
  let stores = new Map<string, ReturnType<typeof durable>>()
  env.OUTLAST = {
    idFromName: (name) => (named?.(name), name),
    get: (id) => {
      let name = id as string
      if (!objects.has(name)) {
        let storage = stores.get(name) ?? durable()
        stores.set(name, storage)
        let ctx = {
          storage,
          acceptWebSocket() {},
          getWebSockets: () => [],
        }
        let object = outlastObject(ctx, env, time, tool)
        objects.set(name, object)
        if (name.startsWith('preview:')) {
          let timer = time ?? system
          let set = storage.setAlarm, clear = storage.deleteAlarm
          let ring = async (at: number) => {
            if (objects.get(name) != object || await storage.getAlarm() != at) {
              return
            }
            await clear()
            await object.alarm()
          }
          storage.setAlarm = async (at) => {
            await set(at)
            if (at <= timer.now()) queueMicrotask(() => void ring(at))
            else timer.after(at - timer.now(), () => void ring(at))
          }
        }
      }
      let object = objects.get(name)!
      return {
        call: (asked, key) => object.call(asked, key),
        invokeOperator: (target, key, asked) =>
          object.invokeOperator(target, key, asked),
        recoverOperator: (target, key, asked) =>
          object.recoverOperator(target, key, asked),
        issue: (handle, result) => object.issue(handle, result),
        issued: (handle) => object.issued(handle),
        effect: (attempt) => object.effect(attempt),
        preparePreview: (work, wait, after) =>
          object.preparePreview(work, wait, after),
        invoke: (target, key, asked) => {
          let send = () => object.invoke(target, key, asked)
          return invoke ? invoke(send, key) : send()
        },
      }
    },
  } satisfies Env['OUTLAST']
  return (matches: (name: string) => boolean = () => true) => {
    for (let [name, storage] of stores) {
      if (!matches(name)) continue
      stores.set(name, storage.checkpoint()())
      objects.delete(name)
    }
  }
}

/** What the runtime throws at a caller whose object was replaced. */
export let reset = () =>
  crossed(Object.assign(
    Error('Durable Object reset because its code was updated.'),
    { remote: true, retryable: true },
  ))
