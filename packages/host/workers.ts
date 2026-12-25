// The workers a stack declares (./config.ts `workers`), and the loan it rings
// them through. A plugin that supplies the machine makes each worker and lends
// the bell: a Worker of its own on Cloudflare, a process on Linux or a Mac.
// What a worker composes, on any of them, is ./hired.ts.
import type { EffectDecl } from '@yaks/vocab'
import { CallError } from '@yaks/tools/errors'
import { chosen, type Config, facetsOf, type Plug, used } from './config.ts'

/** What a stack says of itself to a worker it rings: the facts its senders and
 * options turn on, such as the address its letters leave from. */
export type About = Readonly<Record<string, string | null>>

/** The bell of the workers a machine runs. */
export type Workers = {
  /** Say that the child stack `name` of `kind` has ready runs for `worker`,
   * which then claims them through that stack's door: a ring carries none, only
   * what the stack says of itself (`Host.stack.about`). It settles once the
   * worker heard, never waiting for a run. */
  ring(
    worker: string,
    kind: string,
    name: string,
    about?: About,
  ): void | Promise<void>
}

/** Whether a worker's entry brings effects, and not words alone. */
export let working = (plug: Plug): boolean =>
  facetsOf(plug)?.includes('effects') ?? true

/** Whether a worker runs every effect of `plugin`, so the stack's own process
 * loads none of their code. */
export let away = (config: Config, plugin: string): boolean =>
  Object.values(config.workers ?? {}).some((w) =>
    w.plugins.some((p) => used(p) == plugin && working(p) && !chosen(p))
  )

/** The effects each worker of a config runs, by its name: those its plugins
 * declare, as the stack's own entries for them do. `own` are the effects the
 * graph's own documents declare, which a worker takes where its entry's `words`
 * name them.
 *
 * ```ts
 * import { roster } from '@yaks/host/workers'
 * import { equal } from '@yaks/testing'
 *
 * let config = {
 *   plugins: ['@yaks/mail', '@yaks/git'],
 *   workers: { letters: { realtime: true, plugins: ['@yaks/mail'] } },
 * }
 * equal(
 *   roster(config, [
 *     { plugin: '@yaks/mail', effects: [{ name: 'mail_post' }] },
 *     { plugin: '@yaks/git', effects: [{ name: 'git_pack' }] },
 *   ]),
 *   { letters: ['mail_post'] },
 * )
 * ```
 */
export let roster = (
  config: Config,
  declared: { plugin: string; effects: Pick<EffectDecl, 'name'>[] }[],
  own: Pick<EffectDecl, 'name'>[] = [],
): Record<string, string[]> => {
  let by = new Map<string, string>()
  return Object.fromEntries(
    Object.entries(config.workers ?? {}).map(([worker, { plugins }]) => {
      let names = plugins.filter(working).flatMap((plug) => {
        let here = declared.filter((d) => d.plugin == used(plug))
        if (!here.length) {
          throw new CallError(
            'config',
            `the worker ${worker} runs ${used(plug)}, which is not in plugins`,
          )
        }
        return [...here.flatMap((d) => d.effects), ...chosen(plug) ? own : []]
          .map((e) => e.name)
          .filter((name) => chosen(plug)?.includes(name) ?? true)
      })
      for (let name of new Set(names)) {
        let other = by.get(name)
        if (other) {
          throw new CallError(
            'config',
            `${name} is run by both workers ${other} and ${worker}`,
          )
        }
        by.set(name, worker)
      }
      return [worker, [...new Set(names)]]
    }),
  )
}

/** The one bell a stack's workers are rung by. Without one their runs would
 * wait for ever, so a config that declares workers names a machine. */
export let bell = (
  lent: Readonly<Record<string, Workers>> | undefined,
): Workers => {
  let bells = Object.values(lent ?? {})
  if (bells.length == 1) return bells[0]
  throw new CallError(
    'config',
    `this config declares workers, which ${bells.length || 'no'} plugins ` +
      'lend: one machine plugin runs them',
  )
}
