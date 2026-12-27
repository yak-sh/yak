// A support thread's answers (@yaks/operator/support-reply), over this Worker's
// directory, Builders and models.
import type { Thread } from '@yaks/feedback/thread'
import type { OperatorStore } from '@yaks/operator/operator-store'
import type { Carried } from '@yaks/operator/operator-support'
import { supportReplies } from '@yaks/operator/support-reply'
import type { Space } from '@yaks/platform/directory-types'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import type { Operator } from './operator-lent.ts'

export let { toOperator, carry } = supportReplies<Env>({
  directory: (env) => directoryOf(env.STORE),
  firstAnswer: (...asked) => firstAnswer(...asked),
  recordEvent: async (...told) =>
    (await import('./build-door.ts')).recordEvent(...told),
  deliver: async (env, space, c) =>
    await (await import('./build-door.ts'))
      .kernelOf(env, space)('/operator/support', c),
})

/** The Builder's half (@yaks/operator/operator-support), lent this Worker's
 * directory and channels. */
export let heard = async (
  env: Env,
  store: OperatorStore,
  c: Carried,
  space: string,
  work: () => Promise<Pick<Operator, 'store' | 'listening'>>,
): Promise<{ session: string | null }> => {
  let [{ heard }, { ANSWERED }, { hear }] = await Promise.all([
    import('@yaks/operator/operator-support'),
    import('@yaks/operator/operator-framings'),
    import('./channels-host.ts'),
  ])
  return heard(
    {
      at: (eid) => directoryOf(env.STORE).at(eid),
      answered: ANSWERED,
      hear: async (at, request, words, item) =>
        await hear(await work(), env, at, request, words, item),
    },
    store,
    c,
    space,
  )
}

export let firstAnswer = async (
  env: Env,
  space: Space,
  app: string,
  thread: Thread,
  message: string,
): Promise<string | undefined> => {
  let [
    { firstAnswer: answer },
    { operatorProviders },
    { accounted },
    { operatorChoice },
    { keyed },
    { platform, served },
  ] = await Promise.all([
    import('@yaks/operator/app-feedback'),
    import('./config.ts'),
    import('./meter.ts'),
    import('./operator-lent.ts'),
    import('./platform-keys.ts'),
    import('./providers.ts'),
  ])
  return answer(
    async (thread) => {
      env = await keyed(env)
      let { provider, name } = operatorChoice(env)
      let model = served(env, () => platform(env), operatorProviders)[provider]
      let ask = accounted(
        env,
        () => Promise.resolve(space),
        model,
        undefined,
        () =>
          Promise.resolve({
            visitor: thread.person ?? thread.eid,
            person: thread.person ?? undefined,
          }),
        provider,
      )
      return { ask, name }
    },
    app,
    thread,
    message,
  )
}
