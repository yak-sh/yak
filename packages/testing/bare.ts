// `Deno.test` as the runner answers it, so a test declared with the runtime's
// own word is collected as one declared with `test` is.
import type { Options } from './suite.ts'

type Declare = (name: string, body: () => unknown, options?: Options) => void
type Step = { name: string; fn: (t: Context) => unknown; ignore: boolean }

/** What a body is handed: its name, and `step`, which runs a part of it. */
export type Context = {
  name: string
  step: (...args: unknown[]) => Promise<boolean>
}

// Deno takes a name, options and a body in any of its forms, or all in one
// definition; a body's own name is the last resort.
let read = (args: unknown[]): Step => {
  let said: Partial<Step> = {}
  for (let arg of args) {
    if (typeof arg == 'string') said.name = arg
    else if (typeof arg == 'function') said.fn = arg as Step['fn']
    else Object.assign(said, arg)
  }
  let { fn, name = fn?.name, ignore = false } = said
  if (!fn || !name) throw new TypeError('A test needs a name and a body')
  return { name, fn, ignore }
}

let context = (name: string): Context => ({
  name,
  step: async (...args) => {
    let { name, fn, ignore } = read(args)
    if (!ignore) await fn(context(name))
    return !ignore
  },
})

/** A `Deno.test` that hands each test to `declare`. A step that fails throws,
 * failing its test. `only` declares a test like any other: a run picks its
 * tests by path and tag. */
export let bare = (declare: Declare): {
  (...args: unknown[]): void
  ignore: (...args: unknown[]) => void
  only: (...args: unknown[]) => void
} => {
  let add = (args: unknown[], skipped = false) => {
    let { name, fn, ignore } = read(args)
    declare(name, () => fn(context(name)), { skip: skipped || ignore })
  }
  return Object.assign((...args: unknown[]) => add(args), {
    ignore: (...args: unknown[]) => add(args, true),
    only: (...args: unknown[]) => add(args),
  })
}
