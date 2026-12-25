import { ModelError } from '@yaks/model'
import { appAnswer } from '@yaks/feedback/routing'
import type { Space } from '@yaks/platform/directory-types'
import { operatorProviders } from './config.ts'
import type { Env } from './env.ts'
import { accounted } from './meter.ts'
import { operatorChoice } from './operator-lent.ts'
import { keyed } from './platform-keys.ts'
import { platform, served } from './providers.ts'
import type { Thread } from '@yaks/feedback/thread'

/** A short first answer from the Operator. The only context is what the
 * visitor can already read in their own support conversation. */
export let firstAnswer = async (
  env: Env,
  space: Space,
  app: string,
  thread: Thread,
  message: string,
): Promise<string | undefined> => {
  let { instructions, text } = appAnswer(thread, app, message)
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
  try {
    let reply = await ask({
      model: name,
      effort: 'low',
      instructions,
      items: [{ kind: 'user', text }],
      tools: [],
      web: false,
      tokens: 384,
    })
    let words = reply.items.flatMap((item) =>
      item.kind == 'assistant' ? [item.text] : []
    ).join(' ').trim()
    if (!words) throw new Error('The Operator returned an empty feedback reply')
    return words
  } catch (error) {
    if (error instanceof ModelError && error.code == 'limit') return
    throw error
  }
}
