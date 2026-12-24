// The `@yaks/durable-object/graph` facet: what this plugin lends its host. The
// children named `durable-object` are a meta-stack's child stacks, each an
// object of the namespace the config names:
//
// ```json
// { "use": "@yaks/durable-object",
//   "with": { "binding": { "binding": "STORE" }, "at": "enam" } }
// ```
import type { Children } from '@yaks/host/children'
import { children as placed, type Placing } from './children.ts'

/** What a config passes to @yaks/durable-object. */
export type Options = Partial<Placing>

/** The `durable-object` children, where the options name a binding. */
export let children = (
  _host: unknown,
  options: Options = {},
): Record<string, Children> =>
  Object.hasOwn(options, 'binding')
    ? { 'durable-object': placed(options as Placing) }
    : {}
