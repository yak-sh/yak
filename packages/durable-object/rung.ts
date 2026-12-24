// The Worker that is one of a stack's workers (@yaks/host `workers`): rung
// for a child stack (./rings.ts), it takes that stack's ready runs through the
// children loan until none is left. Called as a service it answers at once and
// works after; as a Queue's consumer it works while it holds the message.
import { type Clock, system } from '@yaks/fp'
import type { Load } from '@yaks/host'
import type { Children } from '@yaks/host/children'
import { type Config, holding, type Options, revealed } from '@yaks/host/config'
import { type Hired, hired, type Lent } from '@yaks/host/hired'
import type { Ring } from './rings.ts'

/** The runtime lets work after an answer run 30 seconds, then cuts it without
 * a word. A rung Worker takes no more runs past half of that, so each it took
 * has the other half; what is left is rung for again. */
export let TAKING = 15_000

/** A Queue's consumer runs 15 minutes. It takes runs for the first five, so
 * each has at least ten. */
export let CONSUMING = 5 * 60_000

/** How often a busy consumer looks for more runs. A Queue starts another
 * consumer only once a batch has finished, so a ring sent during a long run is
 * not heard until that run ends. */
export let AGAIN = 1_000

/** What a rung Worker is given of its environment. */
export type Rung = Omit<Lent, 'report'> & {
  /** the stacks that ring it (`./children.ts`) */
  children: Children
  /** A failure nobody else hears, by what it was in (default: the console). */
  report?: (error: unknown, entry: string) => unknown
}

/** A Worker's default export, given its environment and context. */
export type Working<Env> = {
  fetch(
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response>
  queue(
    batch: { messages: readonly { body: unknown }[] },
    env: Env,
  ): Promise<void>
}

/**
 * The Worker that is the worker `name` of `config`, or of each of its `stacks`
 * that declares one. Each kind is composed once per environment, its plugins'
 * options read from it. It has no public address: whoever rings it chooses
 * which stack it asks for work, and learns nothing.
 *
 * ```ts ignore
 * export default rung('letters', config, load, (env) => ({
 *   children: children({ binding: env.STORE }),
 *   headers: { 'x-yak-kernel': '1' },
 * }))
 * ```
 */
export let rung = <Env extends object>(
  name: string,
  config: Config,
  load: Load,
  given: (env: Env) => Rung,
): Working<Env> => {
  type Held = Rung & { kinds: Map<string, Hired> }
  let held = new WeakMap<Env, Held>()
  let holds = (env: Env): Held => {
    let it = held.get(env)
    if (!it) held.set(env, it = { ...given(env), kinds: new Map() })
    return it
  }
  // Kept once composed, never as its promise, which belongs to the request
  // that made it.
  let composed = async (env: Env, kind: string): Promise<Hired> => {
    let { kinds, options, report, ...lent } = holds(env)
    let made = kinds.get(kind)
    if (made) return made
    let stack = kind && config.stacks ? config.stacks[kind] : config
    if (!stack) throw new Error(`no stack is of kind ${kind}`)
    made = await hired(stack, name, load, {
      ...lent,
      options: (plugin, said) => {
        let read = revealed(said, holding(env)) as Options
        return options?.(plugin, read) ?? read
      },
      report: (error, { handler }) => told(report)(error, `effect ${handler}`),
    })
    kinds.set(kind, made)
    return made
  }
  let told = (report: Rung['report']) =>
    report ?? ((error: unknown, entry: string) => console.error(entry, error))

  let work = async (env: Env, ring: Ring, taking: number, again?: number) => {
    let { children, report, clock = system } = holds(env)
    try {
      let door = children.child(ring.kind, ring.name)
      await within(
        clock,
        taking,
        async (signal) =>
          await (await composed(env, ring.kind)).work(door, signal, again),
      )
    } catch (error) {
      await told(report)(error, `work ${name}`)
    }
  }
  return {
    fetch: async (request, env, ctx) => {
      if (request.method != 'POST') return new Response(null, { status: 404 })
      let ring = await request.json() as Ring
      ctx.waitUntil(work(env, ring, TAKING))
      return new Response(null, { status: 202 })
    },
    // Always acknowledged: the run is a row, and its store rings again.
    queue: async ({ messages }, env) => {
      await Promise.all(
        messages.map(({ body }) => work(env, body as Ring, CONSUMING, AGAIN)),
      )
    },
  }
}

// `run` under a signal that aborts once the time to take runs is over.
let within = async (
  clock: Clock,
  taking: number,
  run: (signal: AbortSignal) => Promise<unknown>,
) => {
  let over = new AbortController()
  let cancel = clock.after(taking, () => over.abort())
  try {
    await run(over.signal)
  } finally {
    cancel()
  }
}
