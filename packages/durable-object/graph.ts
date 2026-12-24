// The `@yaks/durable-object/graph` facet: what this plugin lends its host. The
// children named `durable-object` are a meta-stack's child stacks, each an
// object of the namespace the config names:
//
// ```json
// { "use": "@yaks/durable-object",
//   "with": { "binding": { "binding": "STORE" }, "at": "enam" } }
// ```
//
// The workers it lends are a stack's own (config `workers`), each a Worker
// bound to the object's as a service:
//
// ```json
// { "use": "@yaks/durable-object",
//   "with": { "workers": { "letters": { "binding": "LETTERS" } } } }
// ```
import type { Children } from '@yaks/host/children'
import type { Workers } from '@yaks/host/workers'
import { children as placed, type Placing } from './children.ts'
import { type Bells, rings } from './rings.ts'

/** What a config passes to @yaks/durable-object. */
export type Options = Partial<Placing> & {
  /** each worker of the stack, by name: the Worker that is it */
  workers?: Bells
}

/** The `durable-object` children, where the options name a binding. */
export let children = (
  _host: unknown,
  options: Options = {},
): Record<string, Children> =>
  Object.hasOwn(options, 'binding')
    ? { 'durable-object': placed(options as Placing) }
    : {}

/** The bell of the `durable-object` workers, where the options name any. */
export let workers = (
  _host: unknown,
  options: Options = {},
): Record<string, Workers> =>
  Object.hasOwn(options, 'workers')
    ? { 'durable-object': rings(options.workers!) }
    : {}
